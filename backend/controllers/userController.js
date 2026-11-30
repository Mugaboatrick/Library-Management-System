const bcrypt = require('bcryptjs');
const fs = require('fs');
const path = require('path');
const { pool } = require('../config/db');
const { generateCustomerId, generateCardNumber } = require('../utils/customerUtils');
const { generateCustomerQR } = require('../utils/qrGenerator');
const { getBorrowLimit, getOutstandingBalance } = require('../utils/fineUtils');
const { passwordStrengthError } = require('../utils/passwordStrength');
const { getRoleId, isLibraryAdminRole, isConfirmedSuperAdmin } = require('../utils/userRoles');
const { adminOwnerId, adminOwnerScope } = require('../utils/dataOwnership');
const { disconnectUserSessions } = require('../utils/socket');
const {
  TEMPORARY_PASSWORD_EXPIRY_HOURS,
  isTemporaryPasswordFormatValid
} = require('../utils/temporaryPassword');
const {
  parsePatronWorkbook,
  publicPatronRow,
  validatePatronRows
} = require('../services/patronImport');

const removeQRCardFiles = async (cards) => {
  for (const card of cards) {
    if (!card.qr_code_url) continue;
    const filename = path.basename(card.qr_code_url);
    const filePath = path.join(__dirname, '..', 'uploads', 'qrcards', filename);
    try {
      await fs.promises.unlink(filePath);
    } catch (err) {
      if (err.code !== 'ENOENT') console.error('Failed to delete QR image file:', err);
    }
  }
};

// Validate a student's educational assignment. Returns an error message, or
// null when the selection is consistent. Keeps the two pathways strictly
// separate: secondary students may only hold a class + combination, vocational
// students may only hold a level + program.
const validateEducationalAssignment = async (
  categoryId, secondaryClassId, combinationId, levelId, programId, ownerAdminId
) => {
  if (!categoryId) {
    if (secondaryClassId || combinationId || levelId || programId) {
      return 'Select an educational category before choosing a class, level or program';
    }
    return null;
  }

  const [cats] = await pool.query(
    'SELECT id, pathway FROM educational_categories WHERE id = ? AND owner_admin_id <=> ?',
    [categoryId, ownerAdminId ?? null]
  );
  if (cats.length === 0) return 'Educational category not found in this administrator scope';

  if (cats[0].pathway === 'SECONDARY') {
    if (levelId || programId) {
      return 'A secondary student cannot be assigned a vocational level or program';
    }
    if (secondaryClassId) {
      const [sc] = await pool.query(
        `SELECT sc.educational_category_id
         FROM secondary_classes sc
         JOIN educational_categories ec
           ON ec.id = sc.educational_category_id
          AND ec.owner_admin_id <=> sc.owner_admin_id
         WHERE sc.id = ? AND sc.owner_admin_id <=> ?`,
        [secondaryClassId, ownerAdminId ?? null]
      );
      if (sc.length === 0) return 'Secondary class not found';
      if (Number(sc[0].educational_category_id) !== Number(categoryId)) {
        return 'Secondary class does not belong to the selected category';
      }
    }
    if (combinationId) {
      if (!secondaryClassId) return 'Select a class before choosing an academic combination';
      const [ac] = await pool.query(
        `SELECT ac.secondary_class_id
         FROM academic_combinations ac
         JOIN secondary_classes sc
           ON sc.id = ac.secondary_class_id
          AND sc.owner_admin_id <=> ac.owner_admin_id
         JOIN educational_categories ec
           ON ec.id = sc.educational_category_id
          AND ec.owner_admin_id <=> sc.owner_admin_id
         WHERE ac.id = ? AND ac.owner_admin_id <=> ?`,
        [combinationId, ownerAdminId ?? null]
      );
      if (ac.length === 0) return 'Academic combination not found';
      if (Number(ac[0].secondary_class_id) !== Number(secondaryClassId)) {
        return 'Academic combination does not belong to the selected class';
      }
    }
  } else {
    if (secondaryClassId || combinationId) {
      return 'A vocational student cannot be assigned a secondary class or academic combination';
    }
    if (levelId) {
      const [vl] = await pool.query(
        `SELECT vl.educational_category_id
         FROM vocational_levels vl
         JOIN educational_categories ec
           ON ec.id = vl.educational_category_id
          AND ec.owner_admin_id <=> vl.owner_admin_id
         WHERE vl.id = ? AND vl.owner_admin_id <=> ?`,
        [levelId, ownerAdminId ?? null]
      );
      if (vl.length === 0) return 'Vocational level not found';
      if (Number(vl[0].educational_category_id) !== Number(categoryId)) {
        return 'Vocational level does not belong to the selected category';
      }
    }
    if (programId) {
      if (!levelId) return 'Select a level before choosing a program';
      const [vp] = await pool.query(
        `SELECT vp.vocational_level_id
         FROM vocational_programs vp
         JOIN vocational_levels vl
           ON vl.id = vp.vocational_level_id
          AND vl.owner_admin_id <=> vp.owner_admin_id
         JOIN educational_categories ec
           ON ec.id = vl.educational_category_id
          AND ec.owner_admin_id <=> vl.owner_admin_id
         WHERE vp.id = ? AND vp.owner_admin_id <=> ?`,
        [programId, ownerAdminId ?? null]
      );
      if (vp.length === 0) return 'Vocational program not found';
      if (Number(vp[0].vocational_level_id) !== Number(levelId)) {
        return 'Vocational program does not belong to the selected level';
      }
    }
  }

  return null;
};

const saveStudentEducationalAssignment = async (db, userId, assignment) => {
  if (!assignment.educational_category_id) {
    await db.query('DELETE FROM student_educational_assignment WHERE user_id = ?', [userId]);
    return;
  }

  await db.query(
    `INSERT INTO student_educational_assignment
      (user_id, educational_category_id, secondary_class_id, academic_combination_id,
       vocational_level_id, vocational_program_id)
     VALUES (?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       educational_category_id = VALUES(educational_category_id),
       secondary_class_id = VALUES(secondary_class_id),
       academic_combination_id = VALUES(academic_combination_id),
       vocational_level_id = VALUES(vocational_level_id),
       vocational_program_id = VALUES(vocational_program_id),
       updated_at = CURRENT_TIMESTAMP`,
    [
      userId,
      assignment.educational_category_id,
      assignment.secondary_class_id || null,
      assignment.academic_combination_id || null,
      assignment.vocational_level_id || null,
      assignment.vocational_program_id || null
    ]
  );
};

// Stricter assignment rules used by the multi-step Add New User wizard. Other
// account-creation flows may intentionally leave a student unassigned, so this
// runs only when the client explicitly asks for it. The consistency checks in
// validateEducationalAssignment still run first.
const validateRequiredEducationalAssignment = async (
  categoryId, secondaryClassId, combinationId, levelId, programId, ownerAdminId
) => {
  if (!categoryId) return 'Select an educational pathway for the student';

  const [cats] = await pool.query(
    `SELECT pathway FROM educational_categories
     WHERE id = ? AND owner_admin_id <=> ?`,
    [categoryId, ownerAdminId ?? null]
  );
  if (cats.length === 0) return 'Educational category not found';

  if (cats[0].pathway === 'SECONDARY') {
    if (!secondaryClassId) return 'Select a class for the student';
    const [combos] = await pool.query(
      `SELECT ac.id FROM academic_combinations ac
       JOIN secondary_classes sc
         ON sc.id = ac.secondary_class_id AND sc.owner_admin_id <=> ac.owner_admin_id
       WHERE ac.secondary_class_id = ? AND ac.owner_admin_id <=> ? LIMIT 1`,
      [secondaryClassId, ownerAdminId ?? null]
    );
    if (combos.length > 0 && !combinationId) {
      return 'Select an academic combination for the student';
    }
  } else {
    if (!levelId) return 'Select a vocational level for the student';
    const [programs] = await pool.query(
      `SELECT id FROM vocational_programs
       WHERE vocational_level_id = ? AND owner_admin_id <=> ? LIMIT 1`,
      [levelId, ownerAdminId ?? null]
    );
    if (programs.length > 0 && !programId) {
      return 'Select a vocational program for the student';
    }
  }

  return null;
};

// Remove QR cards that are no longer active, including their image files.
exports.cleanupDeletedQRCards = async () => {
  const [cards] = await pool.query(
    `SELECT id, qr_code_url FROM customer_cards WHERE status <> 'ACTIVE'`
  );
  await removeQRCardFiles(cards);
  if (cards.length > 0) {
    await pool.query(`DELETE FROM customer_cards WHERE status <> 'ACTIVE'`);
    console.log(`Removed ${cards.length} deleted QR card(s)`);
  }
};

// Return the librarian/admin account so members can contact the library
// Privacy: the SERVICE-level email/phone of the System Administrator is
// returned ONLY to the System Administrator themselves (LIBRARIAN role).
// Every other logged-in member gets just the staff name + customer_id +
// role, so the Messages recipient picker keeps working without exposing
// the administrator's private contact details.
exports.getLibrarian = async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT u.id, u.first_name, u.last_name, u.email, u.customer_id, u.role, r.is_admin
       FROM users u JOIN roles r ON r.name = u.role
       WHERE r.is_admin = 1 AND u.status = 'ACTIVE'
       ORDER BY CASE u.role WHEN 'SUPER_ADMIN' THEN 0 WHEN 'LIBRARIAN' THEN 1 ELSE 2 END, u.id ASC LIMIT 1`
    );
    if (rows.length === 0) {
      return res.status(404).json({ success: false, message: 'No librarian account found' });
    }
    const target = rows[0];
    if (!isLibraryAdminRole(req.user?.role)) {
      delete target.email;
      target.email_visible = false;
    } else {
      target.email_visible = true;
    }
    res.json({ success: true, data: target });
  } catch (err) {
    console.error('Get librarian error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// Return all librarian/admin accounts so members can pick who to contact
exports.listLibrarians = async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT u.id, u.first_name, u.last_name, u.email, u.customer_id, u.role, r.is_admin
       FROM users u JOIN roles r ON r.name = u.role
       WHERE r.is_admin = 1 AND u.status = 'ACTIVE'
       ORDER BY CASE u.role WHEN 'SUPER_ADMIN' THEN 0 WHEN 'LIBRARIAN' THEN 1 ELSE 2 END, u.id ASC`
    );
    res.json({ success: true, data: rows });
  } catch (err) {
    console.error('List librarians error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// List all users with optional role, status and education filters.
// The education filters use the same assignment columns as the Users page so
// Managed Accounts is filtered by real database relationships, not labels.
exports.listUsers = async (req, res) => {
  try {
    const {
      role, status, class_name, search, page = 1, limit = 20,
      educational_category_id, secondary_class_id, academic_combination_id,
      vocational_level_id, vocational_program_id, unassigned
    } = req.query;
    const offset = (parseInt(page) - 1) * parseInt(limit);

    let where = [
      "u.status <> 'DELETED'",
      "EXISTS (SELECT 1 FROM roles patron_role WHERE patron_role.name = u.role AND patron_role.is_admin = 0)"
    ];
    let params = [];
    const ownerScope = adminOwnerScope(req.user, 'u.owner_admin_id');
    if (ownerScope.clause) {
      where.push(ownerScope.clause);
      params.push(...ownerScope.params);
    }

    if (role) { where.push('u.role = ?'); params.push(String(role).toUpperCase()); }
    if (status) { where.push('u.status = ?'); params.push(String(status).toUpperCase()); }
    if (class_name) { where.push('u.class_name = ?'); params.push(String(class_name).toUpperCase()); }
    if (educational_category_id) { where.push('u.educational_category_id = ?'); params.push(educational_category_id); }
    if (secondary_class_id) { where.push('u.secondary_class_id = ?'); params.push(secondary_class_id); }
    if (academic_combination_id) { where.push('u.academic_combination_id = ?'); params.push(academic_combination_id); }
    if (vocational_level_id) { where.push('u.vocational_level_id = ?'); params.push(vocational_level_id); }
    if (vocational_program_id) { where.push('u.vocational_program_id = ?'); params.push(vocational_program_id); }
    if (unassigned === '1' || unassigned === 'true') {
      where.push("u.role = 'STUDENT' AND (u.educational_category_id IS NULL OR (u.secondary_class_id IS NULL AND u.vocational_level_id IS NULL))");
    }
    if (search) {
      where.push('(u.first_name LIKE ? OR u.last_name LIKE ? OR u.email LIKE ? OR u.customer_id LIKE ?)');
      const s = `%${search}%`;
      params.push(s, s, s, s);
    }

    const whereClause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const borrowingScope = adminOwnerScope(req.user, 'bk.owner_admin_id');

    const [[count]] = await pool.query(
      `SELECT COUNT(*) AS total FROM users u ${whereClause}`, params
    );

    const [rows] = await pool.query(
`SELECT u.id, u.first_name, u.last_name, u.email, u.phone, u.class_name, u.role, r.is_admin,
        u.customer_id, u.physical_card_no, u.status, u.blocked_reason, u.profile_image,
        u.created_at,
        ${isConfirmedSuperAdmin(req.user)
          ? "u.owner_admin_id, CONCAT(owner.first_name, ' ', owner.last_name) AS owner_admin_name, owner.role AS owner_admin_role,"
          : ''}
        u.educational_category_id, ec.name AS educational_category_name, ec.pathway AS educational_pathway,
        u.secondary_class_id, sc.name AS secondary_class_name,
        u.academic_combination_id, ac.name AS academic_combination_name,
        u.vocational_level_id, vl.name AS vocational_level_name,
        u.vocational_program_id, vp.name AS vocational_program_name,
        CONCAT(COALESCE(sc.name, vl.name, ''), '') AS education_label,
        (SELECT COUNT(*) FROM borrowings b
          JOIN book_copies bc ON bc.id = b.copy_id
          JOIN books bk ON bk.id = bc.book_id
          WHERE b.user_id = u.id AND b.status IN ('BORROWED','OVERDUE')
            ${borrowingScope.clause ? `AND ${borrowingScope.clause}` : ''}) AS active_borrowings
       FROM users u
       LEFT JOIN roles r ON r.name = u.role
       ${isConfirmedSuperAdmin(req.user) ? 'LEFT JOIN users owner ON owner.id = u.owner_admin_id' : ''}
       LEFT JOIN educational_categories ec
         ON ec.id = u.educational_category_id
        AND ec.owner_admin_id <=> u.owner_admin_id
       LEFT JOIN secondary_classes sc
         ON sc.id = u.secondary_class_id
        AND sc.educational_category_id = u.educational_category_id
        AND sc.owner_admin_id <=> u.owner_admin_id
       LEFT JOIN academic_combinations ac
         ON ac.id = u.academic_combination_id
        AND ac.secondary_class_id = u.secondary_class_id
        AND ac.owner_admin_id <=> u.owner_admin_id
       LEFT JOIN vocational_levels vl
         ON vl.id = u.vocational_level_id
        AND vl.educational_category_id = u.educational_category_id
        AND vl.owner_admin_id <=> u.owner_admin_id
       LEFT JOIN vocational_programs vp
         ON vp.id = u.vocational_program_id
        AND vp.vocational_level_id = u.vocational_level_id
        AND vp.owner_admin_id <=> u.owner_admin_id
       ${whereClause}
       ORDER BY u.created_at DESC LIMIT ? OFFSET ?`,
      [...borrowingScope.params, ...params, parseInt(limit), offset]
    );

    const data = isConfirmedSuperAdmin(req.user)
      ? rows
      : rows.map(({ owner_admin_id, owner_admin_name, owner_admin_role, ...user }) => user);
    res.json({
      success: true,
      data,
      pagination: { total: count?.total || 0, page: parseInt(page), limit: parseInt(limit) }
    });
  } catch (err) {
    console.error('List users error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// Get single user detail with borrowings & fines
exports.getUser = async (req, res) => {
  try {
    const { id } = req.params;
    const ownerScope = adminOwnerScope(req.user, 'u.owner_admin_id');
    const ownerWhere = ownerScope.clause ? ` AND ${ownerScope.clause}` : '';

    const [rows] = await pool.query(
`SELECT u.id, u.first_name, u.last_name, u.email, u.phone, u.class_name, u.role, r.is_admin,
        u.customer_id, u.physical_card_no, u.status, u.blocked_reason, u.profile_image, u.created_at,
        ${isConfirmedSuperAdmin(req.user)
          ? "u.owner_admin_id, CONCAT(owner.first_name, ' ', owner.last_name) AS owner_admin_name, owner.role AS owner_admin_role,"
          : ''}
        u.educational_category_id, ec.name AS educational_category_name, ec.pathway AS educational_pathway,
        u.secondary_class_id, sc.name AS secondary_class_name,
        u.academic_combination_id, ac.name AS academic_combination_name,
        u.vocational_level_id, vl.name AS vocational_level_name,
        u.vocational_program_id, vp.name AS vocational_program_name
 FROM users u
 LEFT JOIN roles r ON r.name = u.role
 ${isConfirmedSuperAdmin(req.user) ? 'LEFT JOIN users owner ON owner.id = u.owner_admin_id' : ''}
 LEFT JOIN educational_categories ec
   ON ec.id = u.educational_category_id
  AND ec.owner_admin_id <=> u.owner_admin_id
 LEFT JOIN secondary_classes sc
   ON sc.id = u.secondary_class_id
  AND sc.educational_category_id = u.educational_category_id
  AND sc.owner_admin_id <=> u.owner_admin_id
 LEFT JOIN academic_combinations ac
   ON ac.id = u.academic_combination_id
  AND ac.secondary_class_id = u.secondary_class_id
  AND ac.owner_admin_id <=> u.owner_admin_id
 LEFT JOIN vocational_levels vl
   ON vl.id = u.vocational_level_id
  AND vl.educational_category_id = u.educational_category_id
  AND vl.owner_admin_id <=> u.owner_admin_id
 LEFT JOIN vocational_programs vp
   ON vp.id = u.vocational_program_id
  AND vp.vocational_level_id = u.vocational_level_id
  AND vp.owner_admin_id <=> u.owner_admin_id
 WHERE u.id = ?
   AND EXISTS (SELECT 1 FROM roles patron_role WHERE patron_role.name = u.role AND patron_role.is_admin = 0)
   ${ownerWhere}`, [id, ...ownerScope.params]
    );
    if (rows.length === 0) return res.status(404).json({ success: false, message: 'User not found' });

    const [cards] = await pool.query(
      `SELECT * FROM customer_cards
       WHERE user_id = ? AND status = 'ACTIVE'
       ORDER BY id DESC LIMIT 1`, [id]
    );

    const borrowingScope = adminOwnerScope(req.user, 'bk.owner_admin_id');
    const [borrowings] = await pool.query(
      `SELECT b.*, bc.copy_code, bk.title
       FROM borrowings b
       JOIN book_copies bc ON bc.id = b.copy_id
       JOIN books bk ON bk.id = bc.book_id
       WHERE b.user_id = ? ${borrowingScope.clause ? `AND ${borrowingScope.clause}` : ''}
       ORDER BY b.borrow_date DESC LIMIT 20`, [id, ...borrowingScope.params]
    );

    const fineScope = adminOwnerScope(req.user, 'bk.owner_admin_id');
    const [fines] = await pool.query(
      `SELECT f.* FROM fines f
       JOIN borrowings b ON b.id = f.borrowing_id
       JOIN book_copies bc ON bc.id = b.copy_id
       JOIN books bk ON bk.id = bc.book_id
       WHERE f.user_id = ? ${fineScope.clause ? `AND ${fineScope.clause}` : ''}
       ORDER BY f.created_at DESC LIMIT 20`, [id, ...fineScope.params]
    );

    const user = rows[0];
    if (!isConfirmedSuperAdmin(req.user)) {
      delete user.owner_admin_id;
      delete user.owner_admin_name;
      delete user.owner_admin_role;
    }
    res.json({
      success: true,
      user,
      card: cards[0] || null,
      borrowings,
      fines
    });
  } catch (err) {
    console.error('Get user error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// Create user manually (librarian) - incl. guest temporary account
exports.createUser = async (req, res) => {
  try {
    const { first_name, last_name, email, phone, password, role, class_name,
      educational_category_id, secondary_class_id, academic_combination_id, vocational_level_id, vocational_program_id,
      require_education
    } = req.body;

    if (!first_name || !last_name || !email || !role) {
      return res.status(400).json({ success: false, message: 'Required fields missing' });
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email).trim())) {
      return res.status(400).json({ success: false, message: 'Enter a valid email address' });
    }

    if (!password) {
      return res.status(400).json({ success: false, message: 'Password is required' });
    }
    const pwError = passwordStrengthError(password);
    if (pwError) {
      return res.status(400).json({ success: false, message: pwError });
    }

    const allowedRole = String(role).toUpperCase();
    if (!['STUDENT', 'TEACHER', 'GUEST'].includes(allowedRole)) {
      return res.status(400).json({ success: false, message: 'Role must be STUDENT, TEACHER, or GUEST' });
    }

    const ownerId = adminOwnerId(req.user);
    if (allowedRole === 'STUDENT') {
      const eduError = await validateEducationalAssignment(
        educational_category_id, secondary_class_id, academic_combination_id,
        vocational_level_id, vocational_program_id, ownerId
      );
      if (eduError) return res.status(400).json({ success: false, message: eduError });

      // The Add New User wizard requires a complete assignment, while other
      // flows can still create an intentionally unassigned student.
      if (require_education === true || require_education === 'true') {
        const requiredError = await validateRequiredEducationalAssignment(
          educational_category_id, secondary_class_id, academic_combination_id,
          vocational_level_id, vocational_program_id, ownerId
        );
        if (requiredError) return res.status(400).json({ success: false, message: requiredError });
      }
    }

    const [exist] = await pool.query('SELECT id FROM users WHERE email = ?', [email]);
    if (exist.length > 0) return res.status(409).json({ success: false, message: 'Email already exists' });

    const hashed = await bcrypt.hash(password, 10);
    const customerId = await generateCustomerId(allowedRole);
    const roleId = await getRoleId(pool, allowedRole);

    // A newly registered member starts on the librarian's temporary password
    // and must replace it at first sign-in (enforced by the auth middleware).
    const connection = await pool.getConnection();
    let userId;
    let inTransaction = false;
    try {
      await connection.beginTransaction();
      inTransaction = true;
      const [result] = await connection.query(
        `INSERT INTO users (first_name, last_name, email, phone, class_name, password, role, role_id, customer_id, status, must_change_password,
          educational_category_id, secondary_class_id, academic_combination_id, vocational_level_id, vocational_program_id, owner_admin_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', 1, ?, ?, ?, ?, ?, ?)`,
        [first_name, last_name, email, phone || null, allowedRole === 'STUDENT' ? (class_name || null) : null, hashed, allowedRole, roleId, customerId,
          allowedRole === 'STUDENT' ? educational_category_id || null : null,
          allowedRole === 'STUDENT' ? secondary_class_id || null : null,
          allowedRole === 'STUDENT' ? academic_combination_id || null : null,
          allowedRole !== 'STUDENT' ? null : vocational_level_id || null,
          allowedRole !== 'STUDENT' ? null : vocational_program_id || null,
          ownerId]
      );

      userId = result.insertId;
      if (allowedRole === 'STUDENT') {
        await saveStudentEducationalAssignment(connection, userId, {
          educational_category_id,
          secondary_class_id,
          academic_combination_id,
          vocational_level_id,
          vocational_program_id
        });
      }
      await connection.commit();
      inTransaction = false;
    } catch (error) {
      if (inTransaction) {
        try {
          await connection.rollback();
        } catch (rollbackError) {
          console.error('Create user assignment rollback error:', rollbackError);
        }
      }
      throw error;
    } finally {
      connection.release();
    }
    const cardNumber = generateCardNumber(customerId);
    const qr = await generateCustomerQR(customerId, userId, {
      first_name: first_name,
      last_name: last_name,
      full_name: `${first_name} ${last_name}`.trim(),
      role: allowedRole,
      email,
      phone: phone || undefined,
      status: 'ACTIVE',
      class_name: allowedRole === 'STUDENT' ? (class_name || undefined) : undefined,
      card_number: cardNumber
    });

    await pool.query(
      `INSERT INTO customer_cards (user_id, card_number, qr_code_url, qr_code_data, status)
       VALUES (?, ?, ?, ?, 'ACTIVE')`,
      [userId, cardNumber, qr.url, qr.data]
    );

    await pool.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'USER_CREATED', 'USER', ?, ?)`,
      [req.user.id, userId, `Librarian created ${allowedRole} ${customerId}`]
    );

    res.status(201).json({
      success: true,
      message: 'User created successfully',
      user: { id: userId, customer_id: customerId, card_number: cardNumber, qr_code_url: qr.url }
    });
  } catch (err) {
    console.error('Create user error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// Create many student accounts in one operation. Each row is committed in its
// own transaction so one bad row cannot leave a half-created account or undo
// accounts that were already created.
exports.bulkCreateStudents = async (req, res) => {
  try {
    const {
      students, password,
      educational_category_id, secondary_class_id, academic_combination_id,
      vocational_level_id, vocational_program_id
    } = req.body || {};

    if (!Array.isArray(students) || students.length === 0) {
      return res.status(400).json({ success: false, message: 'Add at least one student' });
    }

    const pwError = passwordStrengthError(password);
    if (pwError) return res.status(400).json({ success: false, message: pwError });

    const ownerId = adminOwnerId(req.user);
    const eduError = await validateEducationalAssignment(
      educational_category_id, secondary_class_id, academic_combination_id,
      vocational_level_id, vocational_program_id, ownerId
    );
    if (eduError) return res.status(400).json({ success: false, message: eduError });

    const requiredError = await validateRequiredEducationalAssignment(
      educational_category_id, secondary_class_id, academic_combination_id,
      vocational_level_id, vocational_program_id, ownerId
    );
    if (requiredError) return res.status(400).json({ success: false, message: requiredError });

    // Keep the legacy class_name column in sync for existing views.
    let className = null;
    if (secondary_class_id) {
      const [sc] = await pool.query(
        `SELECT name FROM secondary_classes
         WHERE id = ? AND owner_admin_id <=> ?`,
        [secondary_class_id, ownerId]
      );
      className = sc[0]?.name || null;
    }

    const normalized = students.map((student, index) => ({
      row: Number.isInteger(student?.row) ? student.row : index + 1,
      first_name: String(student?.first_name || '').trim(),
      last_name: String(student?.last_name || '').trim(),
      email: String(student?.email || '').trim(),
      errors: []
    }));

    const emailCounts = new Map();
    normalized.forEach((student) => {
      const key = student.email.toLowerCase();
      if (key) emailCounts.set(key, (emailCounts.get(key) || 0) + 1);
    });

    const uniqueEmails = [...new Set(
      normalized
        .map((student) => student.email)
        .filter((email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
        .map((email) => email.toLowerCase())
    )];

    let existingEmails = new Set();
    if (uniqueEmails.length > 0) {
      const placeholders = uniqueEmails.map(() => '?').join(',');
      const [rows] = await pool.query(
        `SELECT LOWER(email) AS email FROM users WHERE LOWER(email) IN (${placeholders})`,
        uniqueEmails
      );
      existingEmails = new Set(rows.map((row) => row.email));
    }

    normalized.forEach((student) => {
      const emailKey = student.email.toLowerCase();
      if (!student.first_name) student.errors.push('First name is required');
      else if (student.first_name.length > 100) student.errors.push('First name is too long');

      if (!student.last_name) student.errors.push('Last name is required');
      else if (student.last_name.length > 100) student.errors.push('Last name is too long');

      if (!student.email) student.errors.push('Email is required');
      else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(student.email)) {
        student.errors.push('Enter a valid email address');
      } else if (student.email.length > 150) {
        student.errors.push('Email is too long');
      } else if (emailCounts.get(emailKey) > 1) {
        student.errors.push('Duplicate email in this batch');
      } else if (existingEmails.has(emailKey)) {
        student.errors.push('Email already exists');
      }
    });

    const failed = normalized
      .filter((student) => student.errors.length > 0)
      .map((student) => ({
        row: student.row,
        first_name: student.first_name,
        last_name: student.last_name,
        email: student.email,
        message: student.errors.join(' ')
      }));
    const valid = normalized.filter((student) => student.errors.length === 0);
    const created = [];

    if (valid.length > 0) {
      // One hash is enough: every account in the batch shares the same
      // temporary password, and only the bcrypt hash is stored.
      const hashed = await bcrypt.hash(password, 10);
      const conn = await pool.getConnection();

      try {
        const studentRoleId = await getRoleId(conn, 'STUDENT');
        for (const student of valid) {
          let qr = null;
          let inTransaction = false;

          try {
            const customerId = await generateCustomerId('STUDENT');
            const cardNumber = generateCardNumber(customerId);
            qr = await generateCustomerQR(customerId, null, {
              first_name: student.first_name,
              last_name: student.last_name,
              full_name: `${student.first_name} ${student.last_name}`.trim(),
              role: 'STUDENT',
              email: student.email,
              status: 'ACTIVE',
              class_name: className || undefined,
              card_number: cardNumber
            });

            await conn.beginTransaction();
            inTransaction = true;

            const [result] = await conn.query(
              `INSERT INTO users (first_name, last_name, email, phone, class_name, password, role, role_id, customer_id,
                status, must_change_password, educational_category_id, secondary_class_id,
                academic_combination_id, vocational_level_id, vocational_program_id, owner_admin_id)
               VALUES (?, ?, ?, NULL, ?, ?, 'STUDENT', ?, ?, 'ACTIVE', 1, ?, ?, ?, ?, ?, ?)`,
              [
                student.first_name, student.last_name, student.email, className, hashed, studentRoleId, customerId,
                educational_category_id || null, secondary_class_id || null,
                academic_combination_id || null, vocational_level_id || null,
                vocational_program_id || null, ownerId
              ]
            );

            const userId = result.insertId;
            await saveStudentEducationalAssignment(conn, userId, {
              educational_category_id,
              secondary_class_id,
              academic_combination_id,
              vocational_level_id,
              vocational_program_id
            });

            await conn.query(
              `INSERT INTO customer_cards (user_id, card_number, qr_code_url, qr_code_data, status)
               VALUES (?, ?, ?, ?, 'ACTIVE')`,
              [userId, cardNumber, qr.url, qr.data]
            );

            await conn.query(
              `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
               VALUES (?, 'USER_CREATED', 'USER', ?, ?)`,
              [req.user.id, userId, `Bulk librarian created STUDENT ${customerId} (row ${student.row})`]
            );

            await conn.commit();
            inTransaction = false;

            created.push({
              row: student.row,
              id: userId,
              customer_id: customerId,
              card_number: cardNumber,
              first_name: student.first_name,
              last_name: student.last_name,
              email: student.email
            });
          } catch (err) {
            if (inTransaction) {
              try { await conn.rollback(); } catch (rollbackErr) {
                console.error('Bulk student rollback error:', rollbackErr);
              }
            }

            if (qr?.filepath) {
              try {
                await fs.promises.unlink(qr.filepath);
              } catch (cleanupErr) {
                if (cleanupErr.code !== 'ENOENT') {
                  console.error('Bulk student QR cleanup error:', cleanupErr);
                }
              }
            }

            console.error(`Bulk student creation failed for row ${student.row}:`, err);
            let message = 'Could not create this account';
            if (err.code === 'ER_DUP_ENTRY') {
              message = String(err.sqlMessage || '').toLowerCase().includes('email')
                ? 'Email already exists'
                : 'A unique student ID conflict occurred; try again';
            }
            failed.push({
              row: student.row,
              first_name: student.first_name,
              last_name: student.last_name,
              email: student.email,
              message
            });
          }
        }
      } finally {
        conn.release();
      }
    }

    created.sort((a, b) => a.row - b.row);
    failed.sort((a, b) => a.row - b.row);

    res.status(200).json({
      success: failed.length === 0,
      message: `${created.length} of ${normalized.length} student account${normalized.length === 1 ? '' : 's'} created`,
      summary: {
        total: normalized.length,
        created: created.length,
        failed: failed.length
      },
      created,
      failed
    });
  } catch (err) {
    console.error('Bulk create students error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

async function validatePatronWorkbook(file, commonPassword, ownerId) {
  if (!file?.buffer) throw new Error('Choose an .xlsx workbook to upload');
  const rows = await parsePatronWorkbook(file.buffer, { commonPassword });
  const uniqueEmails = [...new Set(
    rows
      .map((row) => row.email.trim().toLocaleLowerCase())
      .filter((email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
  )];
  let existingEmails = new Set();
  if (uniqueEmails.length > 0) {
    const [existing] = await pool.query(
      `SELECT LOWER(email) AS email FROM users WHERE LOWER(email) IN (${uniqueEmails.map(() => '?').join(',')})`,
      uniqueEmails
    );
    existingEmails = new Set(existing.map((row) => row.email));
  }
  const [[categories], [classes], [combinations], [levels], [programs]] = await Promise.all([
    pool.query(
      'SELECT id, name, pathway FROM educational_categories WHERE owner_admin_id <=> ? ORDER BY id',
      [ownerId ?? null]
    ),
    pool.query(
      `SELECT sc.id, sc.name, sc.educational_category_id
       FROM secondary_classes sc
       JOIN educational_categories ec
         ON ec.id = sc.educational_category_id
        AND ec.owner_admin_id <=> sc.owner_admin_id
       WHERE sc.owner_admin_id <=> ? ORDER BY sc.id`,
      [ownerId ?? null]
    ),
    pool.query(
      `SELECT ac.id, ac.name, ac.secondary_class_id
       FROM academic_combinations ac
       JOIN secondary_classes sc
         ON sc.id = ac.secondary_class_id
        AND sc.owner_admin_id <=> ac.owner_admin_id
       WHERE ac.owner_admin_id <=> ? ORDER BY ac.id`,
      [ownerId ?? null]
    ),
    pool.query(
      `SELECT vl.id, vl.name, vl.educational_category_id
       FROM vocational_levels vl
       JOIN educational_categories ec
         ON ec.id = vl.educational_category_id
        AND ec.owner_admin_id <=> vl.owner_admin_id
       WHERE vl.owner_admin_id <=> ? ORDER BY vl.id`,
      [ownerId ?? null]
    ),
    pool.query(
      `SELECT vp.id, vp.name, vp.vocational_level_id
       FROM vocational_programs vp
       JOIN vocational_levels vl
         ON vl.id = vp.vocational_level_id
        AND vl.owner_admin_id <=> vp.owner_admin_id
       WHERE vp.owner_admin_id <=> ? ORDER BY vp.id`,
      [ownerId ?? null]
    )
  ]);
  const education = { categories, classes, combinations, levels, programs };
  validatePatronRows(rows, { education, existingEmails, commonPassword });
  return rows;
}

function summarizePatronRows(rows) {
  const valid = rows.filter((row) => row.errors.length === 0);
  const invalid = rows.filter((row) => row.errors.length > 0);
  const duplicateCount = invalid.filter((row) =>
    row.errors.some((error) => error.toLowerCase().includes('duplicate email') || error === 'Email already exists')
  ).length;
  return {
    total: rows.length,
    valid: valid.length,
    invalid: invalid.length,
    duplicates: duplicateCount,
    missing: invalid.filter((row) => row.errors.some((error) => /required/i.test(error))).length
  };
}

exports.previewPatronImport = async (req, res) => {
  try {
    const rows = await validatePatronWorkbook(
      req.file,
      req.body?.common_password || '',
      adminOwnerId(req.user)
    );
    const summary = summarizePatronRows(rows);
    res.json({
      success: true,
      summary,
      records: rows.map(publicPatronRow)
    });
  } catch (err) {
    if (err.message && (
      err.message.startsWith('The ') ||
      err.message.startsWith('Add at least') ||
      err.message.startsWith('Formula') ||
      err.message.startsWith('Unsupported') ||
      err.message.startsWith('Choose')
    )) {
      return res.status(400).json({ success: false, message: err.message });
    }
    console.error('Preview patron import error:', err);
    res.status(500).json({ success: false, message: 'Could not validate this workbook' });
  }
};

exports.importPatrons = async (req, res) => {
  let connection;
  const created = [];
  const failed = [];
  try {
    const rows = await validatePatronWorkbook(
      req.file,
      req.body?.common_password || '',
      adminOwnerId(req.user)
    );
    const summary = summarizePatronRows(rows);
    const validRows = rows.filter((row) => row.errors.length === 0);
    rows.filter((row) => row.errors.length > 0).forEach((row) => {
      failed.push({
        ...publicPatronRow(row),
        message: row.errors.join('; ')
      });
    });
    const validationFailedCount = failed.length;
    if (validRows.length === 0) {
      return res.status(200).json({
        success: false,
        message: 'No valid accounts were available to import',
        summary: { ...summary, created: 0, failed: failed.length, needs_correction: failed.length },
        created,
        failed
      });
    }

    connection = await pool.getConnection();
    const roleIds = {};
    const passwordHashes = new Map();
    for (const row of validRows) {
      if (!passwordHashes.has(row.password)) {
        passwordHashes.set(row.password, await bcrypt.hash(row.password, 10));
      }
      if (!roleIds[row.role]) roleIds[row.role] = await getRoleId(connection, row.role);
    }

    // Keep each account atomic while limiting the working set for large workbooks.
    for (let start = 0; start < validRows.length; start += 50) {
      const batch = validRows.slice(start, start + 50);
      for (const row of batch) {
        let qr = null;
        let inTransaction = false;
        try {
          const customerId = await generateCustomerId(row.role, connection);
          const cardNumber = generateCardNumber(customerId);
          qr = await generateCustomerQR(customerId, null, {
            first_name: row.first_name,
            last_name: row.last_name,
            full_name: `${row.first_name} ${row.last_name}`.trim(),
            role: row.role,
            email: row.email,
            phone: row.phone || undefined,
            status: 'ACTIVE',
            class_name: row.education?.class_name || undefined,
            card_number: cardNumber
          });

          await connection.beginTransaction();
          inTransaction = true;
          const education = row.education || {};
          const [result] = await connection.query(
            `INSERT INTO users (first_name, last_name, email, phone, class_name, password, role, role_id, customer_id,
              status, must_change_password, educational_category_id, secondary_class_id, academic_combination_id,
              vocational_level_id, vocational_program_id, owner_admin_id)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', 1, ?, ?, ?, ?, ?, ?)`,
            [
              row.first_name, row.last_name, row.email, row.phone || null, education.class_name || null,
              passwordHashes.get(row.password), row.role, roleIds[row.role], customerId,
              education.educational_category_id || null, education.secondary_class_id || null,
              education.academic_combination_id || null, education.vocational_level_id || null,
              education.vocational_program_id || null, adminOwnerId(req.user)
            ]
          );
          const userId = result.insertId;
          if (row.role === 'STUDENT') {
            await saveStudentEducationalAssignment(connection, userId, education);
          }
          await connection.query(
            `INSERT INTO customer_cards (user_id, card_number, qr_code_url, qr_code_data, status)
             VALUES (?, ?, ?, ?, 'ACTIVE')`,
            [userId, cardNumber, qr.url, qr.data]
          );
          await connection.query(
            `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
             VALUES (?, 'USER_CREATED', 'USER', ?, ?)`,
            [req.user.id, userId, `Bulk librarian created ${row.role} ${customerId} (worksheet ${row.sheet}, row ${row.row})`]
          );
          await connection.commit();
          inTransaction = false;
          created.push({
            row: row.row,
            sheet: row.sheet,
            role: row.role,
            id: userId,
            customer_id: customerId,
            first_name: row.first_name,
            last_name: row.last_name,
            email: row.email
          });
        } catch (err) {
          if (inTransaction) {
            try { await connection.rollback(); } catch (rollbackErr) {
              console.error('Patron import rollback error:', rollbackErr);
            }
          }
          if (qr?.filepath) {
            try { await fs.promises.unlink(qr.filepath); } catch (cleanupErr) {
              if (cleanupErr.code !== 'ENOENT') console.error('Patron import QR cleanup error:', cleanupErr);
            }
          }
          console.error(`Patron import failed for ${row.sheet} row ${row.row}:`, err);
          const message = err.code === 'ER_DUP_ENTRY'
            ? (String(err.sqlMessage || '').toLowerCase().includes('email')
              ? 'Email already exists'
              : 'A unique account ID conflict occurred; retry this row')
            : 'Could not create this account';
          failed.push({
            ...publicPatronRow(row),
            message
          });
        }
      }
    }

    const resultSummary = {
      total: rows.length,
      valid: summary.valid,
      invalid: summary.invalid,
      duplicates: summary.duplicates + failed.slice(validationFailedCount)
        .filter((row) => row.message === 'Email already exists').length,
      missing: summary.missing,
      created: created.length,
      failed: failed.length,
      needs_correction: failed.length
    };
    res.status(200).json({
      success: failed.length === 0,
      message: `${created.length} of ${rows.length} account${rows.length === 1 ? '' : 's'} created`,
      summary: resultSummary,
      created,
      failed
    });
  } catch (err) {
    if (err.message && (
      err.message.startsWith('The ') ||
      err.message.startsWith('Add at least') ||
      err.message.startsWith('Formula') ||
      err.message.startsWith('Unsupported') ||
      err.message.startsWith('Choose')
    )) {
      return res.status(400).json({ success: false, message: err.message });
    }
    console.error('Import patrons error:', err);
    res.status(500).json({ success: false, message: 'Could not import accounts from this workbook' });
  } finally {
    if (connection) connection.release();
  }
};

// Move one or many students to a destination class/level (and combination or
// program) in a single operation. The students' accounts, IDs, credentials and
// unrelated records are untouched: only the educational assignment columns and
// the assignment-history row change. Every student is processed inside its own
// transaction, so a failure on one row never leaves a half-applied transfer.
exports.bulkTransferStudents = async (req, res) => {
  try {
    const {
      student_ids,
      educational_category_id, secondary_class_id, academic_combination_id,
      vocational_level_id, vocational_program_id,
      source_secondary_class_id, source_vocational_level_id
    } = req.body || {};

    if (!Array.isArray(student_ids) || student_ids.length === 0) {
      return res.status(400).json({ success: false, message: 'Select at least one student' });
    }

    // The destination must be a consistent assignment before any student moves.
    const ids = [...new Set(student_ids.map((id) => Number(id)).filter(Boolean))];
    if (ids.length === 0) {
      return res.status(400).json({ success: false, message: 'Select at least one student' });
    }

    const placeholders = ids.map(() => '?').join(',');
    const ownerScope = adminOwnerScope(req.user, 'u.owner_admin_id');
    const [studentOwners] = await pool.query(
      `SELECT DISTINCT u.owner_admin_id
       FROM users u
       WHERE u.id IN (${placeholders}) AND u.role = 'STUDENT'
       ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''}`,
      [...ids, ...ownerScope.params]
    );
    if (studentOwners.length > 1) {
      return res.status(400).json({
        success: false,
        message: 'Students from different administrator ownership scopes cannot share one transfer destination'
      });
    }
    const assignmentOwnerId = studentOwners[0]?.owner_admin_id ?? null;

    const eduError = await validateEducationalAssignment(
      educational_category_id, secondary_class_id, academic_combination_id,
      vocational_level_id, vocational_program_id, assignmentOwnerId
    );
    if (eduError) return res.status(400).json({ success: false, message: eduError });

    const requiredError = await validateRequiredEducationalAssignment(
      educational_category_id, secondary_class_id, academic_combination_id,
      vocational_level_id, vocational_program_id, assignmentOwnerId
    );
    if (requiredError) return res.status(400).json({ success: false, message: requiredError });

    // Resolve the destination labels once so the "to" value is identical for
    // every student in the batch.
    const destCategory = educational_category_id || null;
    let catPathway = null;
    if (destCategory) {
      const [cats] = await pool.query(
        `SELECT pathway FROM educational_categories
         WHERE id = ? AND owner_admin_id <=> ?`,
        [destCategory, assignmentOwnerId]
      );
      catPathway = cats[0]?.pathway || null;
    }
    let destClassName = null;
    if (catPathway === 'SECONDARY' && secondary_class_id) {
      const [sc] = await pool.query(
        `SELECT name FROM secondary_classes
         WHERE id = ? AND owner_admin_id <=> ?`,
        [secondary_class_id, assignmentOwnerId]
      );
      destClassName = sc[0]?.name || null;
    }
    let destItemName = null;
    if (catPathway === 'SECONDARY' && academic_combination_id) {
      const [ac] = await pool.query(
        `SELECT name FROM academic_combinations
         WHERE id = ? AND owner_admin_id <=> ?`,
        [academic_combination_id, assignmentOwnerId]
      );
      destItemName = ac[0]?.name || null;
    }
    let destLevelName = null;
    if (catPathway === 'VOCATIONAL' && vocational_level_id) {
      const [vl] = await pool.query(
        `SELECT name FROM vocational_levels
         WHERE id = ? AND owner_admin_id <=> ?`,
        [vocational_level_id, assignmentOwnerId]
      );
      destLevelName = vl[0]?.name || null;
    }
    let destProgramName = null;
    if (catPathway === 'VOCATIONAL' && vocational_program_id) {
      const [vp] = await pool.query(
        `SELECT name FROM vocational_programs
         WHERE id = ? AND owner_admin_id <=> ?`,
        [vocational_program_id, assignmentOwnerId]
      );
      destProgramName = vp[0]?.name || null;
    }

    const finalDest = {
      educational_category_id: destCategory,
      secondary_class_id: catPathway === 'SECONDARY' ? (secondary_class_id || null) : null,
      academic_combination_id: catPathway === 'SECONDARY' ? (academic_combination_id || null) : null,
      vocational_level_id: catPathway === 'VOCATIONAL' ? (vocational_level_id || null) : null,
      vocational_program_id: catPathway === 'VOCATIONAL' ? (vocational_program_id || null) : null
    };
    const labelFor = (names) => names.filter(Boolean).join(' · ') || 'No assignment';

    const [rows] = await pool.query(
      `SELECT u.id, u.customer_id, u.first_name, u.last_name, u.email, u.role, u.status,
              u.educational_category_id, u.secondary_class_id, u.academic_combination_id,
              u.vocational_level_id, u.vocational_program_id,
              ec.name AS educational_category_name, sc.name AS secondary_class_name,
              ac.name AS academic_combination_name, vl.name AS vocational_level_name,
              vp.name AS vocational_program_name
       FROM users u
       LEFT JOIN educational_categories ec
         ON ec.id = u.educational_category_id
        AND ec.owner_admin_id <=> u.owner_admin_id
       LEFT JOIN secondary_classes sc
         ON sc.id = u.secondary_class_id
        AND sc.educational_category_id = u.educational_category_id
        AND sc.owner_admin_id <=> u.owner_admin_id
       LEFT JOIN academic_combinations ac
         ON ac.id = u.academic_combination_id
        AND ac.secondary_class_id = u.secondary_class_id
        AND ac.owner_admin_id <=> u.owner_admin_id
       LEFT JOIN vocational_levels vl
         ON vl.id = u.vocational_level_id
        AND vl.educational_category_id = u.educational_category_id
        AND vl.owner_admin_id <=> u.owner_admin_id
       LEFT JOIN vocational_programs vp
         ON vp.id = u.vocational_program_id
        AND vp.vocational_level_id = u.vocational_level_id
        AND vp.owner_admin_id <=> u.owner_admin_id
       WHERE u.id IN (${placeholders})${ownerScope.clause ? ` AND ${ownerScope.clause}` : ''}`,
      [...ids, ...ownerScope.params]
    );

    const byId = new Map(rows.map((row) => [row.id, row]));
    const failed = [];
    const valid = [];

    ids.forEach((id) => {
      const student = byId.get(id);
      if (!student) {
        failed.push({ id, name: 'Unknown', email: '', message: 'Student not found' });
        return;
      }
      const name = `${student.first_name} ${student.last_name}`.trim();
      if (student.role !== 'STUDENT') {
        failed.push({ id, name, email: student.email, message: 'Only student accounts can be transferred' });
        return;
      }
      if (student.status === 'GRADUATED') {
        failed.push({ id, name, email: student.email, message: 'Graduated students cannot be transferred' });
        return;
      }
      // The wizard sends the class it browsed; if a selected student is no
      // longer in that class (moved/graduated in the meantime) refuse the row.
      if (source_secondary_class_id && String(student.secondary_class_id || '') !== String(source_secondary_class_id)) {
        failed.push({ id, name, email: student.email, message: 'The student is no longer in the source class; reload the class list' });
        return;
      }
      if (source_vocational_level_id && String(student.vocational_level_id || '') !== String(source_vocational_level_id)) {
        failed.push({ id, name, email: student.email, message: 'The student is no longer in the source level; reload the level list' });
        return;
      }
      const sameDestination = [
        'educational_category_id', 'secondary_class_id', 'academic_combination_id',
        'vocational_level_id', 'vocational_program_id'
      ].every((field) => String(student[field] || '') === String(finalDest[field] || ''));
      if (sameDestination) {
        failed.push({ id, name, email: student.email, message: 'The student is already assigned to this destination' });
        return;
      }
      valid.push({
        ...student,
        fromLabel: labelFor([
          student.educational_category_name,
          student.secondary_class_name || student.vocational_level_name,
          student.academic_combination_name || student.vocational_program_name
        ]),
        toLabel: labelFor(catPathway === 'SECONDARY'
          ? [destClassName, destItemName]
          : [destLevelName, destProgramName])
      });
    });

    // Keep the transfer response simple: labels are recomputed below per row.
    const transferred = [];

    if (valid.length > 0) {
      const conn = await pool.getConnection();
      try {
        for (const student of valid) {
          let inTransaction = false;
          try {
            await conn.beginTransaction();
            inTransaction = true;

            // Lock the row and re-check that the account is still an active
            // student; guards against two simultaneous transfer requests.
            const [lock] = await conn.query(
              `SELECT role, status, owner_admin_id FROM users WHERE id = ?
               ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''} FOR UPDATE`,
              [student.id, ...ownerScope.params]
            );
            if (
              lock.length === 0 ||
              lock[0].role !== 'STUDENT' ||
              lock[0].status === 'GRADUATED' ||
              String(lock[0].owner_admin_id ?? '') !== String(student.owner_admin_id ?? '')
            ) {
              throw Object.assign(new Error('Student changed before the transfer could be applied'), { transferReason: 'The student changed; reload and try again' });
            }

            await conn.query(
              `UPDATE users SET educational_category_id = ?, secondary_class_id = ?,
                      academic_combination_id = ?, vocational_level_id = ?,
                      vocational_program_id = ?, class_name = ?
               WHERE id = ? ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''}`,
              [finalDest.educational_category_id, finalDest.secondary_class_id,
                finalDest.academic_combination_id, finalDest.vocational_level_id,
                finalDest.vocational_program_id,
                catPathway === 'SECONDARY' ? (destClassName || null) : null,
                student.id, ...ownerScope.params]
            );

            await conn.query(
              `INSERT INTO student_educational_assignment
                (user_id, educational_category_id, secondary_class_id, academic_combination_id,
                 vocational_level_id, vocational_program_id)
               VALUES (?, ?, ?, ?, ?, ?)
               ON DUPLICATE KEY UPDATE
                 educational_category_id = VALUES(educational_category_id),
                 secondary_class_id = VALUES(secondary_class_id),
                 academic_combination_id = VALUES(academic_combination_id),
                 vocational_level_id = VALUES(vocational_level_id),
                 vocational_program_id = VALUES(vocational_program_id),
                 updated_at = CURRENT_TIMESTAMP`,
              [student.id, finalDest.educational_category_id, finalDest.secondary_class_id,
                finalDest.academic_combination_id, finalDest.vocational_level_id,
                finalDest.vocational_program_id]
            );

            await conn.query(
              `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
               VALUES (?, 'STUDENT_CLASS_TRANSFERRED', 'USER', ?, ?)`,
              [req.user.id, student.id,
                `Transferred ${student.customer_id} from ${student.fromLabel} to ${student.toLabel}`]
            );

            await conn.commit();
            inTransaction = false;

            transferred.push({
              id: student.id,
              customer_id: student.customer_id,
              name: `${student.first_name} ${student.last_name}`.trim(),
              email: student.email,
              from: student.fromLabel,
              to: student.toLabel
            });
          } catch (rowErr) {
            if (inTransaction) {
              try { await conn.rollback(); } catch (rollbackErr) {
                console.error('Bulk transfer rollback error:', rollbackErr);
              }
            }
            console.error(`Student transfer failed for user ${student.id}:`, rowErr);
            failed.push({
              id: student.id,
              name: `${student.first_name} ${student.last_name}`.trim(),
              email: student.email,
              message: rowErr.transferReason || 'The transfer could not be applied for this student'
            });
          }
        }
      } finally {
        conn.release();
      }
    }

    transferred.sort((a, b) => a.id - b.id);
    failed.sort((a, b) => a.id - b.id);

    res.status(200).json({
      success: failed.length === 0,
      message: `${transferred.length} of ${ids.length} student${ids.length === 1 ? '' : 's'} transferred`,
      summary: { total: ids.length, transferred: transferred.length, failed: failed.length },
      transferred,
      failed
    });
  } catch (err) {
    console.error('Bulk transfer students error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// Mark students as graduated. Graduated students leave the active class lists
// and can no longer sign in, but their account, Student ID, education history,
// borrowings and fines are all preserved — nothing is ever deleted.
exports.graduateStudents = async (req, res) => {
  try {
    const { student_ids } = req.body || {};

    if (!Array.isArray(student_ids) || student_ids.length === 0) {
      return res.status(400).json({ success: false, message: 'Select at least one student' });
    }
    const ids = [...new Set(student_ids.map((id) => Number(id)).filter(Boolean))];
    if (ids.length === 0) {
      return res.status(400).json({ success: false, message: 'Select at least one student' });
    }

    const placeholders = ids.map(() => '?').join(',');
    const ownerScope = adminOwnerScope(req.user, 'u.owner_admin_id');
    const [rows] = await pool.query(
      `SELECT u.id, u.customer_id, u.first_name, u.last_name, u.email, u.role, u.status,
              u.secondary_class_id, u.vocational_level_id,
              ec.name AS educational_category_name, sc.name AS secondary_class_name,
              vl.name AS vocational_level_name,
              ac.name AS academic_combination_name, vp.name AS vocational_program_name
       FROM users u
       LEFT JOIN educational_categories ec
         ON ec.id = u.educational_category_id
        AND ec.owner_admin_id <=> u.owner_admin_id
       LEFT JOIN secondary_classes sc
         ON sc.id = u.secondary_class_id
        AND sc.educational_category_id = u.educational_category_id
        AND sc.owner_admin_id <=> u.owner_admin_id
       LEFT JOIN vocational_levels vl
         ON vl.id = u.vocational_level_id
        AND vl.educational_category_id = u.educational_category_id
        AND vl.owner_admin_id <=> u.owner_admin_id
       LEFT JOIN academic_combinations ac
         ON ac.id = u.academic_combination_id
        AND ac.secondary_class_id = u.secondary_class_id
        AND ac.owner_admin_id <=> u.owner_admin_id
       LEFT JOIN vocational_programs vp
         ON vp.id = u.vocational_program_id
        AND vp.vocational_level_id = u.vocational_level_id
        AND vp.owner_admin_id <=> u.owner_admin_id
       WHERE u.id IN (${placeholders})${ownerScope.clause ? ` AND ${ownerScope.clause}` : ''}`,
      [...ids, ...ownerScope.params]
    );

    const byId = new Map(rows.map((row) => [row.id, row]));
    const graduated = [];
    const failed = [];

    ids.forEach((id) => {
      const student = byId.get(id);
      if (!student) {
        failed.push({ id, name: 'Unknown', email: '', message: 'Student not found' });
        return;
      }
      const name = `${student.first_name} ${student.last_name}`.trim();
      if (student.role !== 'STUDENT') {
        failed.push({ id, name, email: student.email, message: 'Only student accounts can graduate' });
        return;
      }
      if (student.status === 'GRADUATED') {
        failed.push({ id, name, email: student.email, message: 'The student is already graduated' });
        return;
      }
      if (!student.secondary_class_id && !student.vocational_level_id) {
        failed.push({ id, name, email: student.email, message: 'The student has no class or level to graduate from' });
        return;
      }
      graduated.push(student);
    });

    if (graduated.length > 0) {
      const conn = await pool.getConnection();
      try {
        for (const student of graduated) {
          let inTransaction = false;
          try {
            await conn.beginTransaction();
            inTransaction = true;

            const [lock] = await conn.query(
              `SELECT role, status FROM users WHERE id = ?
               ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''} FOR UPDATE`,
              [student.id, ...ownerScope.params]
            );
            if (lock.length === 0 || lock[0].role !== 'STUDENT' || lock[0].status === 'GRADUATED') {
              throw Object.assign(new Error('Student changed state'), {
                transferReason: 'The student changed state; reload and try again'
              });
            }

            // The education columns stay untouched so the graduate's class
            // history remains visible on the account detail views.
            await conn.query(
              `UPDATE users SET status = 'GRADUATED' WHERE id = ?
               ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''}`,
              [student.id, ...ownerScope.params]
            );

            await conn.query(
              `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
               VALUES (?, 'STUDENT_GRADUATED', 'USER', ?, ?)`,
              [req.user.id, student.id,
                `Graduated ${student.customer_id} from ${[
                  student.educational_category_name,
                  student.secondary_class_name || student.vocational_level_name,
                  student.academic_combination_name || student.vocational_program_name
                ].filter(Boolean).join(' · ') || 'No assignment'}`]
            );

            await conn.commit();
            inTransaction = false;
          } catch (rowErr) {
            if (inTransaction) {
              try { await conn.rollback(); } catch (rollbackErr) {
                console.error('Graduate rollback error:', rollbackErr);
              }
            }
            console.error(`Graduation failed for user ${student.id}:`, rowErr);
            failed.push({
              id: student.id,
              name: `${student.first_name} ${student.last_name}`.trim(),
              email: student.email,
              message: rowErr.transferReason || 'The graduation could not be applied for this student'
            });
          }
        }
      } finally {
        conn.release();
      }
    }

    const succeeded = ids.length - failed.length;
    res.status(200).json({
      success: failed.length === 0,
      message: `${succeeded} of ${ids.length} student${ids.length === 1 ? '' : 's'} graduated`,
      summary: { total: ids.length, graduated: succeeded, failed: failed.length },
      graduated: graduated
        .filter((student) => !failed.some((f) => f.id === student.id))
        .map((student) => ({
          id: student.id,
          customer_id: student.customer_id,
          name: `${student.first_name} ${student.last_name}`.trim(),
          email: student.email
        })),
      failed: failed.sort((a, b) => a.id - b.id)
    });
  } catch (err) {
    console.error('Graduate students error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// Update user (role, personal info, status)
exports.updateUser = async (req, res) => {
  let connection;
  let inTransaction = false;
  try {
    const { id } = req.params;
    const { first_name, last_name, email, phone, role, status, class_name, physical_card_no,
      educational_category_id, secondary_class_id, academic_combination_id, vocational_level_id, vocational_program_id
    } = req.body;

    const ownerScope = adminOwnerScope(req.user, 'owner_admin_id');
    const [exist] = await pool.query(
      `SELECT id, role, role_id, owner_admin_id FROM users WHERE id = ?
       ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''}`,
      [id, ...ownerScope.params]
    );
    if (exist.length === 0) return res.status(404).json({ success: false, message: 'User not found' });
    const [existingRole] = await pool.query('SELECT is_admin FROM roles WHERE name = ? LIMIT 1', [exist[0].role]);
    if (Number(existingRole[0]?.is_admin) === 1) {
      return res.status(403).json({ success: false, message: 'Administrator accounts must be managed through Admin Management' });
    }

    const finalRole = role ? String(role).toUpperCase() : exist[0].role;
    if (role && !['STUDENT', 'TEACHER', 'GUEST'].includes(finalRole)) {
      return res.status(400).json({ success: false, message: 'Invalid role' });
    }
    const finalRoleId = role ? await getRoleId(pool, finalRole) : exist[0].role_id;

    // Decide how to treat the educational fields:
    //  - non-students never keep an assignment;
    //  - students whose assignment is supplied are validated and stored;
    //  - students whose assignment is omitted keep what they already have.
    const educationProvided =
      educational_category_id !== undefined ||
      secondary_class_id !== undefined ||
      academic_combination_id !== undefined ||
      vocational_level_id !== undefined ||
      vocational_program_id !== undefined;

    if (finalRole === 'STUDENT' && educationProvided) {
      const eduError = await validateEducationalAssignment(
        educational_category_id, secondary_class_id, academic_combination_id,
        vocational_level_id, vocational_program_id, exist[0].owner_admin_id
      );
      if (eduError) return res.status(400).json({ success: false, message: eduError });
    }

    connection = await pool.getConnection();
    await connection.beginTransaction();
    inTransaction = true;

    await connection.query(
      `UPDATE users SET first_name = COALESCE(?, first_name),
        last_name = COALESCE(?, last_name),
        email = COALESCE(?, email),
        phone = COALESCE(?, phone),
        class_name = COALESCE(?, class_name),
        role = COALESCE(?, role),
        role_id = COALESCE(?, role_id),
        status = COALESCE(?, status),
        physical_card_no = COALESCE(?, physical_card_no)
       WHERE id = ? ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''}`,
      [first_name, last_name, email, phone, class_name, role ? finalRole : null, role ? finalRoleId : null, status, physical_card_no, id, ...ownerScope.params]
    );

    if (finalRole !== 'STUDENT') {
      await connection.query(
        `UPDATE users SET educational_category_id = NULL, secondary_class_id = NULL,
                academic_combination_id = NULL, vocational_level_id = NULL,
                vocational_program_id = NULL, class_name = NULL
         WHERE id = ? ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''}`,
        [id, ...ownerScope.params]
      );
      await saveStudentEducationalAssignment(connection, id, {});
    } else if (educationProvided) {
      await connection.query(
        `UPDATE users SET educational_category_id = ?, secondary_class_id = ?,
                academic_combination_id = ?, vocational_level_id = ?, vocational_program_id = ?
         WHERE id = ? ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''}`,
        [educational_category_id || null, secondary_class_id || null,
          academic_combination_id || null, vocational_level_id || null,
          vocational_program_id || null, id, ...ownerScope.params]
      );
      await saveStudentEducationalAssignment(connection, id, {
        educational_category_id,
        secondary_class_id,
        academic_combination_id,
        vocational_level_id,
        vocational_program_id
      });
    }

    await connection.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'USER_UPDATED', 'USER', ?, ?)`,
      [req.user.id, id, JSON.stringify(req.body)]
    );

    await connection.commit();
    inTransaction = false;
    res.json({ success: true, message: 'User updated' });
  } catch (err) {
    if (connection && inTransaction) {
      try {
        await connection.rollback();
      } catch (rollbackErr) {
        console.error('Update user rollback error:', rollbackErr);
      }
    }
    console.error('Update user error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  } finally {
    if (connection) connection.release();
  }
};

// Get QR card for a user & regenerate
exports.getQRCards = async (req, res) => {
  try {
    const { id } = req.params;
    const ownerScope = adminOwnerScope(req.user, 'u.owner_admin_id');
    const [cards] = await pool.query(
      `SELECT cc.*, u.first_name, u.last_name, u.customer_id, u.role, u.email
       FROM customer_cards cc JOIN users u ON u.id = cc.user_id
       WHERE cc.user_id = ? ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''}
       ORDER BY cc.id DESC`, [id, ...ownerScope.params]
    );
    res.json({ success: true, data: cards });
  } catch (err) {
    console.error('Get QR cards error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

exports.regenerateQR = async (req, res) => {
  try {
    const { user_id } = req.params;
    const ownerScope = adminOwnerScope(req.user, 'owner_admin_id');
    const [userRows] = await pool.query(
      `SELECT customer_id, first_name, last_name, email, phone, status, class_name, role, created_at
       FROM users WHERE id = ? ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''}`,
      [user_id, ...ownerScope.params]
    );
    if (userRows.length === 0) return res.status(404).json({ success: false, message: 'User not found' });
    const usr = userRows[0];

    const cardNumber = generateCardNumber(usr.customer_id);
    const qr = await generateCustomerQR(usr.customer_id, parseInt(user_id), {
      first_name: usr.first_name,
      last_name: usr.last_name,
      full_name: `${usr.first_name} ${usr.last_name}`.trim(),
      role: usr.role,
      email: usr.email,
      phone: usr.phone || undefined,
      status: usr.status,
      class_name: usr.role === 'STUDENT' ? (usr.class_name || undefined) : undefined,
      card_number: cardNumber,
      created_at: usr.created_at
    });

    const [result] = await pool.query(
      `INSERT INTO customer_cards (user_id, card_number, qr_code_url, qr_code_data, status)
       VALUES (?, ?, ?, ?, 'ACTIVE')`,
      [parseInt(user_id), cardNumber, qr.url, qr.data]
    );

    const [oldCards] = await pool.query(
      `SELECT id, qr_code_url FROM customer_cards
       WHERE user_id = ? AND id != ?`, [parseInt(user_id), result.insertId]
    );
    await removeQRCardFiles(oldCards);
    await pool.query(
      `DELETE FROM customer_cards WHERE user_id = ? AND id != ?`,
      [parseInt(user_id), result.insertId]
    );

    await pool.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'QR_REGENERATED', 'CARD', ?, ?)`,
      [req.user.id, result.insertId, userRows[0].customer_id]
    );

    res.status(201).json({
      success: true,
      message: 'QR card regenerated',
      card: { id: result.insertId, card_number: cardNumber, qr_code_url: qr.url }
    });
  } catch (err) {
    console.error('Regenerate QR error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

exports.deleteCard = async (req, res) => {
  try {
    const { id, cardId } = req.params;
    const ownerScope = adminOwnerScope(req.user, 'u.owner_admin_id');
    const [card] = await pool.query(
      `SELECT cc.id, cc.qr_code_url FROM customer_cards cc
       JOIN users u ON u.id = cc.user_id
       WHERE cc.id = ? AND cc.user_id = ? ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''}`,
      [cardId, id, ...ownerScope.params]
    );
    if (card.length === 0) return res.status(404).json({ success: false, message: 'Card not found' });

    await removeQRCardFiles(card);
    await pool.query(
      `DELETE cc FROM customer_cards cc
       JOIN users u ON u.id = cc.user_id
       WHERE cc.id = ? AND cc.user_id = ?
       ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''}`,
      [cardId, id, ...ownerScope.params]
    );

    await pool.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'QR_DELETED', 'CARD', ?, ?)`,
      [req.user.id, cardId, `Deleted card ${cardId} for user ${id}`]
    );

    res.json({ success: true, message: 'Card deleted' });
  } catch (err) {
    console.error('Delete card error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

exports.updateCard = async (req, res) => {
  try {
    const { id, cardId } = req.params;
    const { status, card_number } = req.body;

    const ownerScope = adminOwnerScope(req.user, 'u.owner_admin_id');
    const [card] = await pool.query(
      `SELECT cc.id FROM customer_cards cc
       JOIN users u ON u.id = cc.user_id
       WHERE cc.id = ? AND cc.user_id = ? ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''}`,
      [cardId, id, ...ownerScope.params]
    );
    if (card.length === 0) return res.status(404).json({ success: false, message: 'Card not found' });

    if (status) {
      await pool.query(
        `UPDATE customer_cards cc JOIN users u ON u.id = cc.user_id
         SET cc.status = ? WHERE cc.id = ? AND cc.user_id = ?
         ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''}`,
        [status.toUpperCase(), cardId, id, ...ownerScope.params]
      );
    }
    if (card_number) {
      await pool.query(
        `UPDATE customer_cards cc JOIN users u ON u.id = cc.user_id
         SET cc.card_number = ? WHERE cc.id = ? AND cc.user_id = ?
         ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''}`,
        [card_number, cardId, id, ...ownerScope.params]
      );
    }

    await pool.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'QR_UPDATED', 'CARD', ?, ?)`,
      [req.user.id, cardId, JSON.stringify(req.body)]
    );

    res.json({ success: true, message: 'Card updated' });
  } catch (err) {
    console.error('Update card error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// Block/unblock user based on fines
exports.toggleBlock = async (req, res) => {
  try {
    const { id } = req.params;
    const { status, reason } = req.body;

    if (!['ACTIVE', 'BLOCKED', 'SUSPENDED'].includes(String(status).toUpperCase())) {
      return res.status(400).json({ success: false, message: 'Invalid status' });
    }
    const ownerScope = adminOwnerScope(req.user, 'u.owner_admin_id');
    const [target] = await pool.query(
      `SELECT r.is_admin FROM users u JOIN roles r ON r.name = u.role
       WHERE u.id = ? ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''}`,
      [id, ...ownerScope.params]
    );
    if (!target.length) return res.status(404).json({ success: false, message: 'User not found' });
    if (Number(target[0].is_admin) === 1) {
      return res.status(403).json({ success: false, message: 'Administrator accounts must be managed through Admin Management' });
    }

    await pool.query(
      `UPDATE users SET status = ?, blocked_reason = ? WHERE id = ?
       ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''}`,
      [String(status).toUpperCase(), reason || null, id, ...ownerScope.params]
    );

    res.json({ success: true, message: `User ${String(status).toUpperCase()}` });
  } catch (err) {
    console.error('Toggle block error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// Dashboard stats (borrow limit helper exposed)
exports.getBorrowLimitInfo = (req, res) => {
  const limits = {
    STUDENT: getBorrowLimit('STUDENT'),
    TEACHER: getBorrowLimit('TEACHER'),
    GUEST: getBorrowLimit('GUEST')
  };
  res.json({
    success: true,
    limits,
    role: req.user?.role || null,
    borrow_limit: req.user ? getBorrowLimit(req.user.role) : null
  });
};

// The confirmed Super Admin supplies a one-time password generated in the
// authorized browser flow. Only its bcrypt hash is stored.
exports.resetPassword = async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  if (!Number.isInteger(id) || id < 1) {
    return res.status(400).json({ success: false, message: 'Invalid account ID' });
  }
  const temporaryPassword = req.body?.temporary_password;
  if (!isTemporaryPasswordFormatValid(temporaryPassword)) {
    return res.status(400).json({ success: false, message: 'A valid one-time temporary password is required' });
  }

  let conn;
  try {
    conn = await pool.getConnection();
    await conn.beginTransaction();
    const [rows] = await conn.query(
      `SELECT u.id, u.first_name, u.last_name, u.customer_id, u.role, u.status, r.is_admin
       FROM users u JOIN roles r ON r.name = u.role
       WHERE u.id = ? FOR UPDATE`,
      [id]
    );
    if (!rows.length) {
      await conn.rollback();
      return res.status(404).json({ success: false, message: 'User not found' });
    }
    const account = rows[0];
    if (Number(account.is_admin) === 1) {
      await conn.rollback();
      return res.status(403).json({ success: false, message: 'Administrator password resets must use Admin Management' });
    }
    if (account.status === 'DELETED') {
      await conn.rollback();
      return res.status(409).json({ success: false, message: 'Deleted accounts cannot have their password reset' });
    }
    if (account.status !== 'ACTIVE') {
      await conn.rollback();
      return res.status(409).json({ success: false, message: 'Only active accounts can receive a temporary password' });
    }

    const passwordHash = await bcrypt.hash(temporaryPassword, 12);
    await conn.query(
      `UPDATE users
       SET password = ?, must_change_password = 1,
           temporary_password_expires_at = DATE_ADD(NOW(), INTERVAL ${TEMPORARY_PASSWORD_EXPIRY_HOURS} HOUR),
           session_version = session_version + 1
       WHERE id = ?`,
      [passwordHash, id]
    );
    const [expiryRows] = await conn.query(
      'SELECT UNIX_TIMESTAMP(temporary_password_expires_at) AS expires_at_epoch FROM users WHERE id = ?',
      [id]
    );
    const expiresAtEpoch = Number(expiryRows[0]?.expires_at_epoch);
    if (!Number.isFinite(expiresAtEpoch) || expiresAtEpoch <= 0) {
      throw new Error('Temporary password expiry was not stored');
    }
    const expiresAt = new Date(expiresAtEpoch * 1000).toISOString();

    await conn.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'PASSWORD_RESET', 'USER', ?, ?)`,
      [req.user.id, id, JSON.stringify({
        customer_id: account.customer_id,
        role: account.role,
        expires_in_hours: TEMPORARY_PASSWORD_EXPIRY_HOURS
      })]
    );

    await conn.commit();
    disconnectUserSessions(id);
    res.set('Cache-Control', 'no-store');
    res.set('Pragma', 'no-cache');
    return res.json({
      success: true,
      message: 'Temporary password issued. The account holder must change it before accessing the system.',
      expires_at: expiresAt,
      expires_in_hours: TEMPORARY_PASSWORD_EXPIRY_HOURS
    });
  } catch (err) {
    if (conn) {
      try { await conn.rollback(); } catch (rollbackError) {
        console.error('User password reset rollback error:', rollbackError.message);
      }
    }
    console.error('User temporary password reset error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  } finally {
    conn?.release();
  }
};

// Librarian deletes a member account (blocked if borrowings or unpaid fines exist)
exports.deleteUser = async (req, res) => {
  try {
    const { id } = req.params;

    if (Number(id) === Number(req.user.id)) {
      return res.status(400).json({ success: false, message: 'You cannot delete your own account while signed in' });
    }

    const ownerScope = adminOwnerScope(req.user, 'owner_admin_id');
    const [rows] = await pool.query(
      `SELECT id, role, customer_id FROM users WHERE id = ?
       ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''}`,
      [id, ...ownerScope.params]
    );
    if (rows.length === 0) return res.status(404).json({ success: false, message: 'User not found' });
    const [adminRole] = await pool.query(
      'SELECT is_admin FROM roles WHERE name = ? LIMIT 1',
      [rows[0].role]
    );
    if (Number(adminRole[0]?.is_admin) === 1) {
      return res.status(400).json({ success: false, message: 'Administrator accounts must be managed through Admin Management' });
    }

    const [borrows] = await pool.query(
      `SELECT COUNT(*) AS n FROM borrowings b
       WHERE b.user_id = ? AND b.status IN ('BORROWED','OVERDUE')`,
      [id]
    );
    if (borrows[0].n > 0) {
      return res.status(400).json({
        success: false,
        message: `This member has ${borrows[0].n} active borrowing(s) — block the account instead of deleting.`
      });
    }

    // Counts PARTIAL fines and subtracts payments: a member who still owes
    // anything must not be deleted with their history.
    const balance = await getOutstandingBalance(id);
    if (balance.hasOutstanding) {
      return res.status(400).json({
        success: false,
        message: 'This member has unpaid fines — block the account instead of deleting.'
      });
    }

    const [cards] = await pool.query('SELECT qr_code_url FROM customer_cards WHERE user_id = ?', [id]);
    await removeQRCardFiles(cards);
    await pool.query('DELETE FROM customer_cards WHERE user_id = ?', [id]);
    await pool.query('DELETE FROM audit_logs WHERE user_id = ?', [id]);
    await pool.query('DELETE FROM returns WHERE user_id = ?', [id]);
    await pool.query('DELETE FROM payments WHERE user_id = ?', [id]);
    await pool.query(
      `DELETE FROM users WHERE id = ? ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''}`,
      [id, ...ownerScope.params]
    );

    await pool.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'USER_DELETED', 'USER', ?, ?)`,
      [req.user.id, id, `${rows[0].customer_id} deleted by librarian`]
    );

    res.json({ success: true, message: 'Account deleted successfully' });
  } catch (err) {
    console.error('Delete user error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};
