const { pool } = require('../config/db');
const { isConfirmedSuperAdmin } = require('../utils/userRoles');
const { adminOwnerId, adminOwnerScope } = require('../utils/dataOwnership');
const { isLibraryAdminRole } = require('../utils/userRoles');
const fs = require('fs');
const path = require('path');
const jwt = require('jsonwebtoken');
const { applyCover } = require('../utils/coverImage');
const { categoryMatchers } = require('../utils/categoryFilter');
const { isValidISBN } = require('../utils/isbn');

const READ_TOKEN_EXPIRY = '30m';

const clean = (value) => (typeof value === 'string' ? value.trim() : '');

// Resolve whichever value a client sends (display name or short code) to the
// managed category record. E-book rows store the display name in `section`.
async function resolveCategory(value, user, ownerAdminId) {
  const raw = clean(value);
  if (!raw) return null;
  const ownerScope = ownerAdminId === undefined
    ? adminOwnerScope(user, 'c.owner_admin_id')
    : { clause: 'c.owner_admin_id <=> ?', params: [ownerAdminId] };
  const [rows] = await pool.query(
    `SELECT c.id, c.name, c.code FROM categories c
     WHERE (LOWER(TRIM(c.name)) = LOWER(?) OR UPPER(TRIM(c.code)) = UPPER(?))
     ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''}
     LIMIT 1`,
    [raw, raw, ...ownerScope.params]
  );
  return rows[0] || null;
}

// The Subject dropdown is driven by the chosen Category, so the API must
// enforce the same relationship. An empty subject stays allowed for legacy
// rows and categories that do not have subjects configured yet.
async function validateCategorySubject(section, subject, user, ownerAdminId) {
  const subjectName = clean(subject);
  const sectionName = clean(section);
  if (!sectionName) {
    return subjectName ? { message: 'Select a category before choosing a subject.' } : null;
  }

  const category = await resolveCategory(sectionName, user, ownerAdminId);
  if (!category) {
    return { message: `The category "${sectionName}" does not exist.` };
  }
  if (!subjectName) return null;

  const [rows] = await pool.query(
    `SELECT id FROM subjects
     WHERE category_id = ? AND LOWER(TRIM(name)) = LOWER(?)
     LIMIT 1`,
    [category.id, subjectName]
  );
  if (!rows.length) {
    return {
      message: `The subject "${subjectName}" does not belong to the category "${category.name}". Choose a subject from that category.`
    };
  }
  return null;
}

function parseOptionalId(value) {
  if (value === undefined || value === null || value === '') return { value: null };
  if (typeof value !== 'string' && typeof value !== 'number') return { error: true };
  const raw = String(value).trim();
  if (!/^[1-9]\d*$/.test(raw)) return { error: true };
  return { value: Number(raw) };
}

async function validateEbookEducationClass(
  educationalCategoryId,
  secondaryClassId,
  vocationalLevelId,
  user,
  ebookOwnerId
) {
  const parsedCategoryId = parseOptionalId(educationalCategoryId);
  const parsedSecondaryClassId = parseOptionalId(secondaryClassId);
  const parsedVocationalLevelId = parseOptionalId(vocationalLevelId);
  if (parsedCategoryId.error || parsedSecondaryClassId.error || parsedVocationalLevelId.error) {
    return { message: 'Education category and class IDs must be positive integers.' };
  }

  if (!parsedCategoryId.value) {
    if (parsedSecondaryClassId.value || parsedVocationalLevelId.value) {
      return { message: 'Select an education category before choosing a class.' };
    }
    return {
      educational_category_id: null,
      secondary_class_id: null,
      vocational_level_id: null,
      class_name: null
    };
  }

  const categoryScope = ebookOwnerId !== undefined && ebookOwnerId !== null
    ? { clause: 'ec.owner_admin_id <=> ?', params: [ebookOwnerId] }
    : adminOwnerScope(user, 'ec.owner_admin_id');
  const [categories] = await pool.query(
    `SELECT ec.id, ec.pathway, ec.owner_admin_id
     FROM educational_categories ec
     WHERE ec.id = ?${categoryScope.clause ? ` AND ${categoryScope.clause}` : ''}
     LIMIT 1`,
    [parsedCategoryId.value, ...categoryScope.params]
  );
  const category = categories[0];
  if (!category) return { message: 'The selected education category is unavailable.' };

  const isVocational = category.pathway === 'VOCATIONAL';
  const classId = isVocational ? parsedVocationalLevelId.value : parsedSecondaryClassId.value;
  const wrongPathClassId = isVocational ? parsedSecondaryClassId.value : parsedVocationalLevelId.value;
  if (wrongPathClassId) {
    return { message: 'The selected class does not belong to this education category.' };
  }

  let className = null;
  if (classId) {
    const table = isVocational ? 'vocational_levels' : 'secondary_classes';
    const [classes] = await pool.query(
      `SELECT edu_class.id, edu_class.name
       FROM ${table} edu_class
       WHERE edu_class.id = ?
         AND edu_class.educational_category_id = ?
         AND edu_class.owner_admin_id <=> ?`,
      [classId, category.id, category.owner_admin_id]
    );
    if (!classes.length) {
      return { message: 'The selected class does not belong to this education category.' };
    }
    className = classes[0].name;
  }

  return {
    educational_category_id: category.id,
    secondary_class_id: isVocational ? null : classId,
    vocational_level_id: isVocational ? classId : null,
    class_name: className
  };
}

function makeReadToken(userId, ebookId) {
  return jwt.sign(
    { purpose: 'ebook_read', user: Number(userId), ebook: Number(ebookId) },
    process.env.JWT_SECRET,
    { expiresIn: READ_TOKEN_EXPIRY }
  );
}

function verifyReadToken(token, userId, ebookId) {
  try {
    const d = jwt.verify(token, process.env.JWT_SECRET);
    if (d.purpose !== 'ebook_read') return false;
    if (Number(d.user) !== Number(userId)) return false;
    if (Number(d.ebook) !== Number(ebookId)) return false;
    return true;
  } catch (e) {
    return false;
  }
}

// Determines whether a user is allowed to read a given e-book online, based on
// its access mode and the user's borrow state. Librarians are always allowed.
async function canReadEbook(ebook, userId, userRole) {
  if (!ebook) return false;
  if (userRole === 'LIBRARIAN') return true;
  if (ebook.access_mode === 'READ_ONLY' || ebook.access_mode === 'READ_BORROW') return true;
  if (ebook.access_mode === 'BORROW_ONLY') {
    const virtualCode = `EBK${String(ebook.id).padStart(3, '0')}-D1`;
    const [[bc]] = await pool.query(
      `SELECT COUNT(*) AS count FROM borrowings b JOIN book_copies c ON c.id = b.copy_id
       WHERE c.copy_code = ? AND b.user_id = ? AND b.status IN ('BORROWED','OVERDUE')`,
      [virtualCode, userId]
    );
    return Number(bc?.count) > 0;
  }
  return false;
}

// Upload a new e-book (librarian) - accepts file + optional cover image
exports.uploadEbook = async (req, res) => {
  try {
    const file = req.files?.file?.[0] || req.file;
    if (!file) {
      return res.status(400).json({ success: false, message: 'No file uploaded' });
    }

    // Multer turns a repeated multipart field into an array. Take the first
    // value so a duplicated field can never shift the INSERT parameter list.
    const field = (name) => {
      const v = req.body[name];
      if (Array.isArray(v)) return v.length ? v[0] : undefined;
      return v;
    };

    const {
      title,
      author,
      subject,
      section,
      grade_level,
      educational_category_id,
      secondary_class_id,
      vocational_level_id,
      isbn,
      qr_code
    } = {
      title: field('title'),
      author: field('author'),
      subject: field('subject'),
      section: field('section'),
      grade_level: field('grade_level'),
      educational_category_id: field('educational_category_id'),
      secondary_class_id: field('secondary_class_id'),
      vocational_level_id: field('vocational_level_id'),
      isbn: field('isbn'),
      qr_code: field('qr_code')
    };
    if (!title) {
      return res.status(400).json({ success: false, message: 'Title is required' });
    }

    const sectionName = clean(section);
    const subjectName = clean(subject);
    const relationError = await validateCategorySubject(sectionName, subjectName, req.user);
    if (relationError) {
      return res.status(400).json({ success: false, message: relationError.message });
    }
    const educationRelation = await validateEbookEducationClass(
      educational_category_id,
      secondary_class_id,
      vocational_level_id,
      req.user
    );
    if (educationRelation.message) {
      return res.status(400).json({ success: false, message: educationRelation.message });
    }

    const cover = req.files?.cover?.[0];
    const format = path.extname(file.originalname).toLowerCase().replace('.', '').toUpperCase();
    const coverPath = cover ? `/uploads/covers/${cover.filename}` : null;

    // Access mode decides what the user may do with the book:
    //  READ_ONLY   -> read online, borrow/download disabled
    //  READ_BORROW -> read online AND borrow (download to device once borrowed)
    //  BORROW_ONLY -> must borrow before reading online
    const accessMode = ['READ_ONLY', 'READ_BORROW', 'BORROW_ONLY'].includes(field('access_mode'))
      ? field('access_mode')
      : 'READ_ONLY';
    const isProtected = accessMode === 'READ_BORROW' ? 0 : 1;

    const [result] = await pool.query(
      `INSERT INTO ebooks (title, author, subject, section, grade_level, educational_category_id, secondary_class_id, vocational_level_id, isbn, qr_code, file_path, file_size, format, is_protected, access_mode, cover_image, uploaded_by, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE')`,
      [title, author || null, subjectName || null, sectionName || null,
       educationRelation.class_name ? null : (grade_level || null),
       educationRelation.educational_category_id,
       educationRelation.secondary_class_id,
       educationRelation.vocational_level_id,
       isbn || null, qr_code || null,
       file.filename, file.size, format, isProtected, accessMode, coverPath, adminOwnerId(req.user)]
    );

    await pool.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'EBOOK_UPLOADED', 'EBOOK', ?, ?)`,
      [req.user.id, result.insertId, title]
    );

    res.status(201).json({
      success: true,
      message: 'E-book uploaded successfully',
      ebook: { id: result.insertId, title, format }
    });
  } catch (err) {
    console.error('Upload ebook error:', err);
    try {
      require('fs').appendFileSync(
        path.join(__dirname, '..', 'error-diag.log'),
        `${new Date().toISOString()} [UPLOAD-ERR] ${err.message} | sql=${(err.sql || '').slice(0, 400)}\n`
      );
    } catch (e) {}
    res.status(500).json({ success: false, message: 'Server error', error: err.message });
  }
};

// List e-books (protected - only metadata, not file path)
exports.listEbooks = async (req, res) => {
  try {
    const { search, subject, section, grade_level, page = 1, limit = 20 } = req.query;
    const offset = (parseInt(page) - 1) * parseInt(limit);
    const includeInactive = req.query.include_inactive === 'true' && isLibraryAdminRole(req.user?.role);
    const ownerScope = adminOwnerScope(req.user, 'e.uploaded_by');

    let where = [];
    let params = [];
    if (ownerScope.clause) {
      where.push(ownerScope.clause);
      params.push(...ownerScope.params);
    }
    if (!includeInactive) {
      where.push('e.status = ?');
      params.push('ACTIVE');
    }
    if (search) {
      where.push('(e.title LIKE ? OR e.author LIKE ?)');
      const s = `%${search}%`;
      params.push(s, s);
    }
    if (subject) { where.push('e.subject = ?'); params.push(subject); }
    if (section) {
      // Same rule as the books list: the dropdown may send the category code
      // or the display name, while ebooks.section stores the name.
      const matchers = await categoryMatchers(section);
      if (matchers.length) {
        where.push('LOWER(TRIM(e.section)) IN (?)');
        params.push(matchers);
      }
    }
    if (grade_level) { where.push('e.grade_level = ?'); params.push(grade_level); }

    const whereClause = where.length ? `WHERE ${where.join(' AND ')}` : '';

    const [[count]] = await pool.query(`SELECT COUNT(*) AS total FROM ebooks e ${whereClause}`, params);
    const educationOwnerMatch = isConfirmedSuperAdmin(req.user)
      ? ''
      : 'AND education_category.owner_admin_id <=> e.uploaded_by';
    const classOwnerMatch = isConfirmedSuperAdmin(req.user)
      ? ''
      : 'AND edu_class.owner_admin_id <=> e.uploaded_by';
    const levelOwnerMatch = isConfirmedSuperAdmin(req.user)
      ? ''
      : 'AND vocational_level.owner_admin_id <=> e.uploaded_by';

    const [rows] = await pool.query(
      `SELECT e.id, e.title, e.author, e.subject, e.section, e.grade_level,
              e.educational_category_id, education_category.name AS educational_category_name,
              e.secondary_class_id, e.vocational_level_id,
              COALESCE(edu_class.name, vocational_level.name, e.grade_level) AS class_name,
              e.isbn, e.qr_code, e.publish_year, e.file_size, e.format, e.is_protected, e.access_mode, e.cover_image, e.status, e.created_at
              ${isConfirmedSuperAdmin(req.user)
                ? ", e.uploaded_by AS owner_admin_id, CONCAT(owner.first_name, ' ', owner.last_name) AS owner_admin_name, owner.role AS owner_admin_role"
                : ''}
       FROM ebooks e
       LEFT JOIN educational_categories education_category
         ON education_category.id = e.educational_category_id ${educationOwnerMatch}
       LEFT JOIN secondary_classes edu_class
         ON edu_class.id = e.secondary_class_id
        AND edu_class.educational_category_id = e.educational_category_id
        ${classOwnerMatch}
       LEFT JOIN vocational_levels vocational_level
         ON vocational_level.id = e.vocational_level_id
        AND vocational_level.educational_category_id = e.educational_category_id
        ${levelOwnerMatch}
       ${isConfirmedSuperAdmin(req.user) ? 'LEFT JOIN users owner ON owner.id = e.uploaded_by' : ''}
       ${whereClause} ORDER BY e.created_at DESC LIMIT ? OFFSET ?`,
      [...params, parseInt(limit), offset]
    );

    res.json({ success: true, data: rows, pagination: { total: count?.total || 0 } });
  } catch (err) {
    console.error('List ebooks error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// Stream a protected e-book file (requires auth + a short-lived read token issued
// only from the My E-books page, so that the content cannot be fetched by simply
// requesting this URL or entering it manually).
exports.readEbook = async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;
    const userRole = req.user.role;
    if (userRole !== 'LIBRARIAN' && req.user.status !== 'ACTIVE') {
      return res.status(403).json({ success: false, message: 'Library Access Restricted. You cannot borrow physical books or read e-books online because a book associated with your account has been reported lost or severely damaged, or because of outstanding fines. Please settle them with the librarian to restore your access.' });
    }
    const readToken = req.query.rt || req.get('x-read-token');

    const ownerScope = adminOwnerScope(req.user, 'uploaded_by');
    const [rows] = await pool.query(
      `SELECT * FROM ebooks WHERE id = ? AND status = 'ACTIVE'
       ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''}`,
      [id, ...ownerScope.params]
    );
    if (rows.length === 0) return res.status(404).json({ success: false, message: 'E-book not found' });

    const ebook = rows[0];

    // The read token is issued only from the My E-books page flow. Without a
    // valid token this request is a bypass attempt: refuse.
    if (!readToken || !verifyReadToken(readToken, userId, ebook.id)) {
      return res.status(403).json({
        success: false,
        message: 'Reading must be started from the My E-books page.'
      });
    }

    // Access-mode enforcement (permission check on the server).
    const allowed = await canReadEbook(ebook, userId, userRole);
    if (!allowed) {
      if (ebook.access_mode === 'BORROW_ONLY') {
        return res.status(403).json({
          success: false,
          message: 'This digital book is borrow-only. Borrow it first to read online.'
        });
      }
      return res.status(403).json({
        success: false,
        message: 'You are not authorized to read this e-book.'
      });
    }

    // Check access: librarian + all authenticated users (students/teachers/guests)
    // (Could restrict guests, but requirement says students & teachers read; we allow all authenticated)

    const filePath = path.join(__dirname, '..', 'uploads', 'ebooks', path.basename(ebook.file_path));
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ success: false, message: 'File not found on server' });
    }

    const stat = fs.statSync(filePath);
    const range = req.headers.range;

    await pool.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'EBOOK_READ', 'EBOOK', ?, ?)`,
      [userId, id, ebook.title]
    );

    const contentType = ebook.format === 'PDF' ? 'application/pdf' : 'application/epub+zip';

    if (range) {
      const parts = range.replace(/bytes=/, '').split('-');
      const start = parseInt(parts[0], 10);
      const end = parts[1] ? parseInt(parts[1], 10) : stat.size - 1;
      const chunkSize = (end - start) + 1;
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${stat.size}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': chunkSize,
        'Content-Type': contentType,
        'Content-Disposition': `inline; filename="${ebook.title}"`,
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'SAMEORIGIN'
      });
      fs.createReadStream(filePath, { start, end }).pipe(res);
    } else {
      res.writeHead(200, {
        'Content-Length': stat.size,
        'Content-Type': contentType,
        'Content-Disposition': `inline; filename="${ebook.title}"`,
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'SAMEORIGIN'
      });
      fs.createReadStream(filePath).pipe(res);
    }
  } catch (err) {
    console.error('Read ebook error:', err);
    if (!res.headersSent) res.status(500).json({ success: false, message: 'Server error' });
  }
};

// Issue a short-lived read token for an e-book the user is authorized to read.
// This is the only gateway into the reader endpoint: the My E-books page must
// request it before opening the reader, so the content cannot be fetched by
// manually submitting a reader URL or calling the read endpoint directly.
exports.issueReadSession = async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;
    const userRole = req.user.role;
    if (userRole !== 'LIBRARIAN' && req.user.status !== 'ACTIVE') {
      return res.status(403).json({ success: false, message: 'Library Access Restricted. You cannot borrow physical books or read e-books online because a book associated with your account has been reported lost or severely damaged, or because of outstanding fines. Please settle them with the librarian to restore your access.' });
    }

    const ownerScope = adminOwnerScope(req.user, 'uploaded_by');
    const [rows] = await pool.query(
      `SELECT * FROM ebooks WHERE id = ? AND status = 'ACTIVE'
       ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''}`,
      [id, ...ownerScope.params]
    );
    if (rows.length === 0) return res.status(404).json({ success: false, message: 'E-book not found' });

    const ebook = rows[0];
    const allowed = await canReadEbook(ebook, userId, userRole);
    if (!allowed) {
      if (ebook.access_mode === 'BORROW_ONLY') {
        return res.status(403).json({ success: false, message: 'This digital book is borrow-only. Borrow it first to read online.' });
      }
      return res.status(403).json({ success: false, message: 'You are not authorized to read this e-book.' });
    }

    const token = makeReadToken(userId, ebook.id);
    res.json({ success: true, token, expires_in: READ_TOKEN_EXPIRY });
  } catch (err) {
    console.error('Issue read session error:', err);
    if (!res.headersSent) res.status(500).json({ success: false, message: 'Server error' });
  }
};

// Download a copy of an e-book to the user's device.
// Access rules tied to access_mode:
//  READ_ONLY   -> copying/downloading is permanently disabled (read online only)
//  READ_BORROW -> a copy may be saved once the user has an active borrow
//  BORROW_ONLY -> a copy may be saved once the user has an active borrow (this is how they take the book)
exports.downloadEbook = async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;

    const ownerScope = adminOwnerScope(req.user, 'uploaded_by');
    const [rows] = await pool.query(
      `SELECT * FROM ebooks WHERE id = ? AND status = 'ACTIVE'
       ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''}`,
      [id, ...ownerScope.params]
    );
    if (rows.length === 0) return res.status(404).json({ success: false, message: 'E-book not found' });
    const ebook = rows[0];

    if (ebook.access_mode === 'READ_ONLY') {
      return res.status(403).json({
        success: false,
        message: `"${ebook.title}" is protected (read-only) — you can read it online but copying and downloading are not allowed.`
      });
    }

    // Read-and-borrow / borrow-only books: downloading is the way to take a copy,
    // so an active borrow is required.
    const virtualCode = `EBK${String(id).padStart(3, '0')}-D1`;
    const [[borrowCount]] = await pool.query(
      `SELECT COUNT(*) AS count FROM borrowings b
       JOIN book_copies c ON c.id = b.copy_id
       WHERE c.copy_code = ? AND b.user_id = ? AND b.status IN ('BORROWED','OVERDUE')`,
      [virtualCode, userId]
    );
    if (!(borrowCount?.count > 0)) {
      return res.status(403).json({
        success: false,
        message: `Borrow "${ebook.title}" first, then you can download your copy to this device.`
      });
    }

    const filePath = path.join(__dirname, '..', 'uploads', 'ebooks', path.basename(ebook.file_path));
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ success: false, message: 'File not found on server' });
    }

    await pool.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'EBOOK_DOWNLOADED', 'EBOOK', ?, ?)`,
      [userId, id, ebook.title]
    );

    const contentType = ebook.format === 'PDF' ? 'application/pdf' : 'application/epub+zip';
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${ebook.title}.${ebook.format.toLowerCase()}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    fs.createReadStream(filePath).pipe(res);
  } catch (err) {
    console.error('Download ebook error:', err);
    if (!res.headersSent) res.status(500).json({ success: false, message: 'Server error' });
  }
};

// Update e-book metadata (librarian)
exports.updateEbook = async (req, res) => {
  try {
    const { id } = req.params;
    const {
      title,
      author,
      subject,
      section,
      grade_level,
      educational_category_id,
      secondary_class_id,
      vocational_level_id,
      isbn,
      qr_code,
      publish_year
    } = req.body;

    if (!/^[1-9]\d*$/.test(String(id))) {
      return res.status(404).json({ success: false, message: 'E-book not found' });
    }
    if (title !== undefined && (typeof title !== 'string' || !title.trim() || title.length > 255)) {
      return res.status(400).json({ success: false, message: 'Title is required and must be 255 characters or fewer.' });
    }
    const fieldLimits = [
      ['author', author, 255],
      ['subject', subject, 150],
      ['category', section, 100],
      ['grade level', grade_level, 50]
    ];
    for (const [label, value, maxLength] of fieldLimits) {
      if (value !== undefined && value !== null && (typeof value !== 'string' || value.length > maxLength)) {
        return res.status(400).json({ success: false, message: `${label} must be ${maxLength} characters or fewer.` });
      }
    }
    if (isbn !== undefined && isbn !== null && String(isbn).trim() !== '' && !isValidISBN(isbn)) {
      return res.status(400).json({ success: false, message: 'Enter a valid ISBN-10 or ISBN-13.' });
    }
    if (publish_year !== undefined && publish_year !== null && publish_year !== '' && (!/^\d{1,4}$/.test(String(publish_year)) || Number(publish_year) > new Date().getFullYear() + 1)) {
      return res.status(400).json({ success: false, message: 'Enter a valid publication year.' });
    }

    const ownerScope = adminOwnerScope(req.user, 'uploaded_by');
    const [exist] = await pool.query(
      `SELECT id, section, subject, uploaded_by, grade_level,
              educational_category_id, secondary_class_id, vocational_level_id
       FROM ebooks WHERE id = ?
       ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''}`,
      [id, ...ownerScope.params]
    );
    if (exist.length === 0) return res.status(404).json({ success: false, message: 'E-book not found' });

    const current = exist[0];
    const educationFieldsProvided = [
      'educational_category_id',
      'secondary_class_id',
      'vocational_level_id'
    ].some((key) => Object.prototype.hasOwnProperty.call(req.body, key));
    let educationRelation = null;
    if (educationFieldsProvided) {
      educationRelation = await validateEbookEducationClass(
        educational_category_id !== undefined ? educational_category_id : current.educational_category_id,
        secondary_class_id !== undefined ? secondary_class_id : current.secondary_class_id,
        vocational_level_id !== undefined ? vocational_level_id : current.vocational_level_id,
        req.user,
        current.uploaded_by
      );
      if (educationRelation.message) {
        return res.status(400).json({ success: false, message: educationRelation.message });
      }
    }
    const nextSection = section !== undefined ? clean(section) : clean(current.section);
    const nextSubject = subject !== undefined ? clean(subject) : clean(current.subject);

    // Keep editing a legacy row possible when its existing pair is untouched,
    // but every new/changed pair must respect the managed relationship.
    const pairUnchanged =
      clean(current.section).toLowerCase() === nextSection.toLowerCase()
      && clean(current.subject).toLowerCase() === nextSubject.toLowerCase();
    if (!pairUnchanged) {
      const relationError = await validateCategorySubject(
        nextSection,
        nextSubject,
        req.user,
        current.uploaded_by
      );
      if (relationError) {
        return res.status(400).json({ success: false, message: relationError.message });
      }
    }

    const subjectProvided = subject !== undefined ? 1 : 0;
    const sectionProvided = section !== undefined ? 1 : 0;

    await pool.query(
      `UPDATE ebooks SET title = COALESCE(?, title),
        author = COALESCE(?, author),
        subject = IF(?, ?, subject),
        section = IF(?, ?, section),
        educational_category_id = IF(?, ?, educational_category_id),
        secondary_class_id = IF(?, ?, secondary_class_id),
        vocational_level_id = IF(?, ?, vocational_level_id),
        grade_level = IF(?, ?, grade_level), isbn = COALESCE(?, isbn),
        qr_code = COALESCE(?, qr_code),
        publish_year = CASE
          WHEN ? IS NULL THEN publish_year
          ELSE CAST(? AS UNSIGNED)
        END
       WHERE id = ? ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''}`,
      [
        title,
        author,
        subjectProvided,
        nextSubject || null,
        sectionProvided,
        nextSection || null,
        educationFieldsProvided ? 1 : 0,
        educationRelation?.educational_category_id ?? null,
        educationFieldsProvided ? 1 : 0,
        educationRelation?.secondary_class_id ?? null,
        educationFieldsProvided ? 1 : 0,
        educationRelation?.vocational_level_id ?? null,
        educationFieldsProvided || grade_level !== undefined ? 1 : 0,
        educationFieldsProvided ? null : grade_level,
        isbn,
        qr_code ?? null,
        publish_year,
        publish_year,
        id, ...ownerScope.params
      ]
    );

    res.json({ success: true, message: 'E-book updated' });
  } catch (err) {
    console.error('Update ebook error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// Update an e-book's access mode (librarian)
exports.updateAccessMode = async (req, res) => {
  try {
    const { id } = req.params;
    const { access_mode } = req.body;
    if (!['READ_ONLY', 'READ_BORROW', 'BORROW_ONLY'].includes(access_mode)) {
      return res.status(400).json({ success: false, message: 'access_mode must be READ_ONLY, READ_BORROW, or BORROW_ONLY' });
    }
    const isProtected = access_mode === 'READ_BORROW' ? 0 : 1;
    const ownerScope = adminOwnerScope(req.user, 'uploaded_by');
    const [result] = await pool.query(
      `UPDATE ebooks SET access_mode = ?, is_protected = ? WHERE id = ?
       ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''}`,
      [access_mode, isProtected, id, ...ownerScope.params]
    );
    if (result.affectedRows === 0) {
      return res.status(404).json({ success: false, message: 'E-book not found' });
    }
    await pool.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'EBOOK_ACCESS_MODE', 'EBOOK', ?, ?)`,
      [req.user.id, id, access_mode]
    );
    res.json({ success: true, message: `Access mode updated to ${access_mode}`, access_mode });
  } catch (err) {
    console.error('Update ebook access mode error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// Replace or remove an e-book's cover image.
//
// The mirror of the hard-copy cover endpoint and deliberately separate from
// updateEbook: uploading a picture must never re-send (or risk) the title,
// ISBN, QR code or access mode. The shared helper updates cover_image only, so
// an e-book keeps everything else exactly as it was.
exports.updateEbookCover = async (req, res) => {
  try {
    const { id } = req.params;
    const ownerScope = adminOwnerScope(req.user, 'uploaded_by');
    const result = await applyCover({
      pool,
      table: 'ebooks',
      id,
      file: req.file,
      remove: req.body.remove,
      whereClause: ownerScope.clause ? `AND ${ownerScope.clause}` : '',
      whereParams: ownerScope.params
    });

    if (result.status !== 200) {
      return res.status(result.status).json({
        success: false,
        message: result.status === 404 ? 'E-book not found' : result.message
      });
    }

    const [[ebook]] = await pool.query(
      `SELECT id, title, author, cover_image FROM ebooks WHERE id = ?
       ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''}`,
      [id, ...ownerScope.params]
    );

    res.json({
      success: true,
      message: result.coverImage ? 'E-book cover updated' : 'E-book cover removed',
      ebook
    });
  } catch (err) {
    console.error('Update ebook cover error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// Delete e-book (librarian)
exports.deleteEbook = async (req, res) => {
  try {
    const { id } = req.params;
    const ownerScope = adminOwnerScope(req.user, 'uploaded_by');
    const [rows] = await pool.query(
      `SELECT * FROM ebooks WHERE id = ?
       ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''}`,
      [id, ...ownerScope.params]
    );
    if (rows.length === 0) return res.status(404).json({ success: false, message: 'E-book not found' });

    const ebook = rows[0];
    const filePath = path.join(__dirname, '..', 'uploads', 'ebooks', path.basename(ebook.file_path));
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);

    await pool.query(
      `DELETE FROM ebooks WHERE id = ? ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''}`,
      [id, ...ownerScope.params]
    );

    await pool.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'EBOOK_DELETED', 'EBOOK', ?, ?)`,
      [req.user.id, id, ebook.title]
    );

    res.json({ success: true, message: 'E-book deleted' });
  } catch (err) {
    console.error('Delete ebook error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// Bookmark management (e-reader)
exports.addBookmark = async (req, res) => {
  try {
    const { ebook_id, page_number, note } = req.body;
    const userId = req.user.id;

    if (!ebook_id || !page_number) {
      return res.status(400).json({ success: false, message: 'ebook_id and page_number required' });
    }

    const [result] = await pool.query(
      `INSERT INTO bookmarks (user_id, ebook_id, page_number, note) VALUES (?, ?, ?, ?)`,
      [userId, ebook_id, page_number, note || null]
    );

    res.status(201).json({ success: true, message: 'Bookmark added', bookmark: { id: result.insertId } });
  } catch (err) {
    console.error('Add bookmark error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

exports.myBookmarks = async (req, res) => {
  try {
    const userId = req.user.id;
    const [rows] = await pool.query(
      `SELECT bm.*, eb.title FROM bookmarks bm JOIN ebooks eb ON eb.id = bm.ebook_id
       WHERE bm.user_id = ? ORDER BY bm.created_at DESC`, [userId]
    );
    res.json({ success: true, data: rows });
  } catch (err) {
    console.error('My bookmarks error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

exports.deleteBookmark = async (req, res) => {
  try {
    const { id } = req.params;
    await pool.query('DELETE FROM bookmarks WHERE id = ? AND user_id = ?', [id, req.user.id]);
    res.json({ success: true, message: 'Bookmark deleted' });
  } catch (err) {
    console.error('Delete bookmark error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};
