const path = require('path');
const { pool } = require('../config/db');
const { isLibraryAdminRole, isConfirmedSuperAdmin } = require('../utils/userRoles');
const { adminOwnerId, adminOwnerScope } = require('../utils/dataOwnership');
const { normalizeISBN, isValidISBN } = require('../utils/isbn');
const barcodePayload = require('../utils/barcodePayload');
const {
  generateUniqueCopyCodes,
  previewUniqueCopyCodes,
  ensureUniqueCopyCodes,
  resolveCategoryCode,
  normalizeBarcode,
  isWellFormedBarcode
} = require('../utils/copyCode');
const { emitToAll } = require('../utils/socket');
const { applyCover } = require('../utils/coverImage');
const { categoryMatchers } = require('../utils/categoryFilter');
const { isValidBookPrice } = require('../utils/bookPrice');
const {
  normalizeBookTitle,
  scoreBookTitleMatch,
} = require('../utils/bookTitleMatch');

// The condition a physical copy can be in. Condition belongs to the COPY, not
// to the book title - two copies of the same title can differ. A copy with no
// recorded condition is "not assessed", which is different from "Good".
const COPY_CONDITIONS = ['GOOD', 'FAIR', 'DAMAGED', 'SEVERELY_DAMAGED', 'NEEDS_REPAIR'];
const COPY_CONDITION_RANK = { GOOD: 0, FAIR: 1, DAMAGED: 2, SEVERELY_DAMAGED: 3, NEEDS_REPAIR: 4 };

// The barcode service raises a specific error when all 1,000 suffixes for one
// HHR + category + surname prefix are used. Surface that message instead of
// hiding it behind a generic 500, so the librarian knows an administrator must
// resolve the combination manually.
const sendBarcodeError = (res, error) => {
  if (error?.code === 'BARCODE_SUFFIX_EXHAUSTED') {
    return res.status(409).json({
      success: false,
      code: error.code,
      message: error.message
    });
  }
  return false;
};

const barcodeExclusions = (value) => {
  const values = Array.isArray(value) ? value : [value];
  return new Set(values
    .flatMap((item) => String(item || '').split(','))
    .map((item) => normalizeBarcode(item))
    .filter(Boolean));
};

const getShelfLocation = async (id, allowInactive = false, user = null) => {
  const ownerScope = adminOwnerScope(user, 'owner_admin_id');
  const [rows] = await pool.query(
    `SELECT id, name, code, is_active FROM shelf_locations WHERE id = ?
     ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''}`,
    [id, ...ownerScope.params]
  );
  const location = rows[0];
  if (!location || (!allowInactive && Number(location.is_active) !== 1)) return null;
  return location;
};

// A language is optional on legacy book rows but required for new books. New
// assignments must point at an ACTIVE language; an already-assigned inactive
// language is preserved when editing that same book.
const getLanguage = async (id, allowInactive = false, user = null) => {
  if (id === undefined || id === null || String(id).trim() === '') return null;
  if (!/^[1-9]\d*$/.test(String(id))) return null;
  const ownerScope = adminOwnerScope(user, 'owner_admin_id');
  const [rows] = await pool.query(
    `SELECT id, name, code, is_active FROM languages WHERE id = ?
     ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''}`,
    [id, ...ownerScope.params]
  );
  const language = rows[0];
  if (!language || (!allowInactive && Number(language.is_active) !== 1)) return null;
  return language;
};

const getBookCategory = async (categoryName, user, connection = pool, ownerAdminId) => {
  const name = typeof categoryName === 'string' ? categoryName.trim() : '';
  if (!name) return null;
  const ownerScope = ownerAdminId === undefined
    ? adminOwnerScope(user, 'c.owner_admin_id')
    : { clause: 'c.owner_admin_id <=> ?', params: [ownerAdminId] };
  const [rows] = await connection.query(
    `SELECT c.id, c.name, c.code FROM categories c
     WHERE LOWER(TRIM(c.name)) = LOWER(TRIM(?))
     ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''}
     LIMIT 1`,
    [name, ...ownerScope.params]
  );
  return rows[0] || null;
};

// Every page a user has open (catalog, inventory, desk) reloads on this
// event, so a change made anywhere shows up everywhere without a refresh.
const broadcastBooksChanged = (scope, extra = {}) => {
  try { emitToAll('library:changed', { scope, ...extra }); } catch { /* socket not initialised */ }
};

exports.suggestBookMetadata = async (req, res) => {
  const title = typeof req.query.title === 'string' ? req.query.title.trim() : '';
  const requestedIsbn = isValidISBN(req.query.isbn) ? normalizeISBN(req.query.isbn) : '';
  if (title.length < 3 || title.length > 255) {
    return res.status(400).json({ success: false, message: 'Enter a title between 3 and 255 characters.' });
  }

  const text = (value, max = 255) => String(value || '').trim().slice(0, max);
  const normalizeTitle = normalizeBookTitle;
  const requestedTitle = normalizeTitle(title);

  try {
    // Existing library records are still useful when Google Books is
    // unreachable, and they are the best source for a title this library
    // already catalogued.
    let libraryRecords = [];
    let libraryUnavailable = false;
    try {
      const [rows] = await pool.query(
        `SELECT title, author, publisher, isbn
         FROM books
         WHERE ${adminOwnerScope(req.user, 'owner_admin_id').clause
           ? `${adminOwnerScope(req.user, 'owner_admin_id').clause} AND `
           : ''}(title LIKE ? OR (? <> '' AND REPLACE(REPLACE(UPPER(isbn), '-', ''), ' ', '') = ?))
           AND (author IS NOT NULL OR publisher IS NOT NULL)
         ORDER BY CASE
           WHEN ? <> '' AND REPLACE(REPLACE(UPPER(isbn), '-', ''), ' ', '') = ? THEN 0
           WHEN LOWER(TRIM(title)) = LOWER(TRIM(?)) THEN 1
           ELSE 2
         END, created_at DESC
         LIMIT 20`,
        [...adminOwnerScope(req.user, 'owner_admin_id').params, `%${title}%`, requestedIsbn, requestedIsbn, requestedIsbn, requestedIsbn, title]
      );
      libraryRecords = rows;
    } catch (error) {
      libraryUnavailable = true;
      console.error('Library metadata lookup failed:', error.code || error.name || 'UNKNOWN');
    }

    let externalRecords = [];
    let externalUnavailable = false;
    try {
      // The browser never talks to Google directly and the optional API key
      // stays on the server, so it is never exposed in the frontend bundle.
      const url = new URL('https://www.googleapis.com/books/v1/volumes');
      url.searchParams.set('q', `intitle:${title}`);
      url.searchParams.set('maxResults', '20');
      url.searchParams.set('printType', 'books');
      url.searchParams.set(
        'fields',
        'items(id,volumeInfo(title,authors,publisher,publishedDate,industryIdentifiers))'
      );
      if (process.env.GOOGLE_BOOKS_API_KEY) {
        url.searchParams.set('key', process.env.GOOGLE_BOOKS_API_KEY);
      }
      const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
      if (!response.ok) throw new Error(`Google Books returned ${response.status}`);
      const result = await response.json();
      externalRecords = (result.items || []).map(({ id, volumeInfo = {} }) => ({
        source: 'google',
        external_id: id || null,
        title: text(volumeInfo.title),
        authors: (volumeInfo.authors || []).map((author) => text(author)).filter(Boolean),
        publisher: text(volumeInfo.publisher, 150),
        published_date: text(volumeInfo.publishedDate, 20),
        year: text(volumeInfo.publishedDate, 4),
        isbn: (volumeInfo.industryIdentifiers || [])
          .map((identifier) => text(identifier?.identifier, 20))
          .filter(Boolean)
      }));
    } catch (error) {
      externalUnavailable = true;
      console.warn('Google Books metadata lookup failed:', error.message);
    }

    const rankedRecords = [
      ...libraryRecords.map((record) => ({
        ...record,
        source: 'library',
        authors: record.author ? [text(record.author)] : [],
        publisher: text(record.publisher, 150),
        published_date: '',
        year: '',
        isbn: record.isbn ? [text(record.isbn, 20)] : []
      })),
      ...externalRecords
    ]
      .filter((record) => record.title)
      .map((record) => {
        let score = scoreBookTitleMatch(record.title, requestedTitle);
        if (requestedIsbn && (record.isbn || []).some((value) => normalizeISBN(value) === requestedIsbn)) score = -1;
        return { ...record, score };
      })
      .sort((a, b) => a.score - b.score || (a.source === 'library' ? -1 : 1) - (b.source === 'library' ? -1 : 1));

    // Suggest authors from the closest title group first. This is what keeps
    // authors of unrelated titles that merely contain the typed words from
    // being presented with the same priority as the exact/closest match.
    const closestScore = rankedRecords.length ? rankedRecords[0].score : 0;
    const authorRecords = rankedRecords.filter((record) => record.score <= closestScore + 0.35);

    // Keep the first spelling we see for a value. Map#set would otherwise
    // replace the value of a duplicate key, so "John Smith" could be shown as
    // "john smith" if Google returns the same author in a later record.
    const uniqueValues = (values, limit = 12) => {
      const unique = new Map();
      for (const raw of values) {
        if (!raw) continue;
        const value = String(raw).trim();
        if (!value) continue;
        const key = value.toLowerCase();
        if (!unique.has(key)) unique.set(key, value);
      }
      return [...unique.values()].slice(0, limit);
    };

    const authorSuggestions = uniqueValues(authorRecords.flatMap((record) => record.authors));
    const authorMatches = [];
    const authorTitles = new Map();
    const authorGroups = [];
    const seenAuthorGroups = new Set();
    for (const record of authorRecords) {
      for (const author of record.authors || []) {
        const key = String(author || '').trim().toLowerCase();
        if (!key) continue;
        if (!authorTitles.has(key)) authorTitles.set(key, { name: author, titles: [] });
        const match = authorTitles.get(key);
        if (!match.titles.includes(record.title)) match.titles.push(record.title);
      }
      const groupKey = (record.authors || []).map((author) => author.toLowerCase()).join('|');
      if (record.authors?.length > 1 && !seenAuthorGroups.has(groupKey)) {
        seenAuthorGroups.add(groupKey);
        authorGroups.push({ authors: record.authors, title: record.title });
      }
    }
    for (const match of authorTitles.values()) {
      authorMatches.push({ name: match.name, titles: match.titles.slice(0, 3) });
    }
    const publisherSuggestions = uniqueValues(rankedRecords.map((record) => record.publisher), 8);

    const uniqueBooks = [];
    const seenBooks = new Set();
    for (const record of rankedRecords) {
      const authors = uniqueValues(record.authors, 6);
      const key = [
        normalizeTitle(record.title),
        authors.map((author) => author.toLowerCase()).join('|'),
        String(record.publisher || '').toLowerCase()
      ].join('::');
      if (seenBooks.has(key)) continue;
      seenBooks.add(key);
      uniqueBooks.push({
        title: record.title,
        authors,
        author: authors.join(', '),
        publisher: record.publisher || '',
        year: record.year || '',
        published_date: record.published_date || '',
        isbn: record.isbn || [],
        source: record.source,
        external_id: record.external_id || null
      });
      if (uniqueBooks.length >= 12) break;
    }

    res.json({
      success: true,
      data: {
        books: uniqueBooks,
        authors: authorSuggestions,
        author_matches: authorMatches,
        author_groups: authorGroups,
        publishers: publisherSuggestions,
        external_unavailable: externalUnavailable,
        library_unavailable: libraryUnavailable
      }
    });
  } catch (error) {
    console.error('Book metadata suggestions error:', error);
    res.status(500).json({ success: false, message: 'Unable to search book metadata right now.' });
  }
};

// Add a new book with copies
exports.addBook = async (req, res) => {
  let connection;
  let transactionStarted = false;
  try {
    const {
      title, author, category = 'General', subject = null, language_id = null, isbn = null,
      grade_level = null, publisher, publish_year, price = null, shelf_location, shelf_location_id,
      damaged_charge = null, severe_damaged_charge = null, lost_book_charge = null,
      copies = 0, description, first_copy_code, barcode_payload: incomingPayload
    } = req.body;

    if (!title) {
      return res.status(400).json({ success: false, message: 'Title is required' });
    }
    const selectedCategory = await getBookCategory(category, req.user);
    if (!selectedCategory) {
      return res.status(400).json({ success: false, message: 'Choose a category registered in Categories & Subjects.' });
    }
    if (!isValidBookPrice(price)) {
      return res.status(400).json({ success: false, message: 'Book price must be a non-negative amount with no more than two decimal places.' });
    }

    let selectedShelfLocation = null;
    if (shelf_location_id !== undefined && shelf_location_id !== null && shelf_location_id !== '') {
      if (!/^[1-9]\d*$/.test(String(shelf_location_id))) {
        return res.status(400).json({ success: false, message: 'Select a valid shelf location.' });
      }
      selectedShelfLocation = await getShelfLocation(shelf_location_id, false, req.user);
      if (!selectedShelfLocation) {
        return res.status(400).json({ success: false, message: 'Select an active shelf location.' });
      }
    }

    // Language comes from Categories & Subjects → Languages. It is required for
    // every new book and must still be active at the moment of saving; the
    // client cannot invent an id or fall back to a hardcoded default.
    if (language_id === null || language_id === undefined || String(language_id).trim() === '') {
      return res.status(400).json({
        success: false,
        message: 'Language is required. Choose a language registered in Categories & Subjects → Languages.'
      });
    }
    const selectedLanguage = await getLanguage(language_id, false, req.user);
    if (!selectedLanguage) {
      return res.status(400).json({ success: false, message: 'Choose an active language registered in Categories & Subjects.' });
    }

    // The book record and its physical copies are managed separately: adding a
    // book creates the bibliographic record only (copies: 0 by default), and
    // copies are registered one at a time through POST /:id/copies.
    const totalCopies = Math.max(parseInt(copies) || 0, 0);

    const requestedIsbn = isbn !== undefined && isbn !== null ? isbn : null;
    if (requestedIsbn !== null && requestedIsbn !== undefined && String(requestedIsbn).trim() !== '' && !isValidISBN(requestedIsbn)) {
      return res.status(400).json({ success: false, message: 'Enter a valid ISBN-10 or ISBN-13.' });
    }
    const normalizedIsbn = requestedIsbn !== null && String(requestedIsbn).trim() !== ''
      ? normalizeISBN(requestedIsbn)
      : null;

    connection = await pool.getConnection();
    await connection.beginTransaction();
    transactionStarted = true;

    if (normalizedIsbn) {
      const bookOwnerScope = adminOwnerScope(req.user, 'owner_admin_id');
      const [matches] = await connection.query(
        `SELECT id, title FROM books
         WHERE isbn IS NOT NULL AND REPLACE(REPLACE(UPPER(isbn), '-', ''), ' ', '') = ?
         ${bookOwnerScope.clause ? `AND ${bookOwnerScope.clause}` : ''}
         LIMIT 1`,
        [normalizedIsbn, ...bookOwnerScope.params]
      );
      if (matches.length > 0) {
        await connection.rollback();
        transactionStarted = false;
        return res.status(409).json({ success: false, message: 'ISBN ' + normalizedIsbn + ' is already used by ' + JSON.stringify(matches[0].title) + '.' });
      }
    }

    const savedShelfLocation = selectedShelfLocation?.code || shelf_location || null;

    const [result] = await connection.query(
      `INSERT INTO books (title, author, category, subject, language_id, isbn, grade_level, publisher, publish_year, price, currency_code, book_barcode, damaged_charge, severe_damaged_charge, lost_book_charge, shelf_location, shelf_location_id, total_copies, available_copies, description, owner_admin_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'USD', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        title, author || null, selectedCategory.name,
        subject || null, selectedLanguage.id, normalizedIsbn, grade_level || null,
        publisher || null, publish_year || null,
        (price !== null && price !== undefined && price !== '') ? price : null,
        (incomingPayload !== null && incomingPayload !== undefined && incomingPayload !== '') ? incomingPayload : null,
        (damaged_charge !== null && damaged_charge !== undefined && damaged_charge !== '') ? damaged_charge : null,
        (severe_damaged_charge !== null && severe_damaged_charge !== undefined && severe_damaged_charge !== '') ? severe_damaged_charge : null,
        (lost_book_charge !== null && lost_book_charge !== undefined && lost_book_charge !== '') ? lost_book_charge : null,
        savedShelfLocation,
        selectedShelfLocation?.id || null,
        totalCopies, totalCopies, description || null, adminOwnerId(req.user)
      ]
    );

    const bookId = result.insertId;

    // Copies only when the caller explicitly asked for them (totalCopies > 0).
    // The first copy carries the printed label, so it owns the barcode payload.
    // Every other copy of the same book shares the same metadata, so a scan of
    // any copy resolves to the same book.
    const copyParams = [];
    let firstPayload = null;

    // Barcodes for copies created through this legacy endpoint follow the same
    // HHR + category + author-surname + 3-digit suffix rule. A scanned first
    // copy code is kept when it is free; every other copy is generated by the
    // shared service.
    const categoryCode = selectedCategory.code || await resolveCategoryCode(connection, selectedCategory.name);
    const manualFirstCode = first_copy_code && String(first_copy_code).trim()
      ? normalizeBarcode(first_copy_code)
      : null;
    let retainedFirstCode = null;
    if (manualFirstCode) {
      if (!isWellFormedBarcode(manualFirstCode)) {
        await connection.rollback();
        transactionStarted = false;
        return res.status(400).json({ success: false, message: 'The supplied first-copy barcode is invalid.' });
      }
      const [exists] = await connection.query('SELECT id FROM book_copies WHERE copy_code = ?', [manualFirstCode]);
      if (exists.length) {
        await connection.rollback();
        transactionStarted = false;
        return res.status(409).json({
          success: false,
          message: `Barcode "${manualFirstCode}" already belongs to another copy.`
        });
      }
      retainedFirstCode = manualFirstCode;
    }
    const generatedCodes = await generateUniqueCopyCodes(connection, {
      categoryCode,
      category: selectedCategory.name,
      author,
      count: Math.max(totalCopies - (retainedFirstCode ? 1 : 0), 0),
      reserved: retainedFirstCode ? new Set([retainedFirstCode.toUpperCase()]) : new Set()
    });
    const allCodes = totalCopies <= 0
      ? []
      : (retainedFirstCode ? [retainedFirstCode, ...generatedCodes] : generatedCodes)
        .slice(0, totalCopies);

    for (const [i, code] of allCodes.entries()) {
      if (i === 0) {
        // Rebuild the payload server-side from the values actually saved, so the
        // label can never disagree with the database. A client-supplied payload
        // is accepted only if it parses and its copy code matches.
        const { payload } = barcodePayload.encode({
          copy_code: code,
          title,
          author,
          category: selectedCategory.name,
          subject,
          grade_level,
          shelf_location: savedShelfLocation,
          publish_year
        });
        firstPayload = payload;

        const parsedIncoming = incomingPayload ? barcodePayload.parse(incomingPayload) : null;
        if (
          parsedIncoming &&
          parsedIncoming.copy_code.toUpperCase() === code.toUpperCase()
        ) {
          firstPayload = String(incomingPayload).slice(0, barcodePayload.MAX_PAYLOAD);
        }
      } else {
        const { payload } = barcodePayload.encode({
          copy_code: code,
          title,
          author,
          category: selectedCategory.name,
          subject,
          grade_level,
          shelf_location,
          publish_year
        });
        copyParams.push([bookId, code, 'AVAILABLE', payload]);
        continue;
      }
      copyParams.push([bookId, code, 'AVAILABLE', firstPayload]);
    }
    let firstCopyId = null;
    if (copyParams.length) {
      const [insertRes] = await connection.query(
        'INSERT INTO book_copies (book_id, copy_code, status, barcode_payload) VALUES ?',
        [copyParams]
      );
      // The client re-labels the first copy after saving when the librarian
      // scans the publisher's own barcode, so it needs the row id to target
      // that update. InnoDB keeps INSERT ... VALUES ? ordered, so the first
      // generated id belongs to the first value in copyParams.
      firstCopyId = insertRes.insertId ?? null;
    }

    await connection.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'BOOK_ADDED', 'BOOK', ?, ?)`,
      [req.user.id, bookId, `${title}, ${copies} copies`]
    );

    await connection.commit();
    transactionStarted = false;
    broadcastBooksChanged('books', { book_id: bookId, action: 'added' });

    res.status(201).json({
      success: true,
      message: 'Book added successfully',
      book_id: bookId,
      first_copy_code: copyParams.length ? copyParams[0][1] : null,
      codes: copyParams.map((copy) => copy[1]),
      first_copy_id: firstCopyId,
      barcode_payload: firstPayload
    });
  } catch (err) {
    if (transactionStarted && connection) await connection.rollback().catch(() => {});
    if (sendBarcodeError(res, err)) return undefined;
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ success: false, message: 'A book ISBN or copy barcode is already in use.' });
    }
    console.error('Add book error:', err);
    res.status(500).json({ success: false, message: 'Server error', error: err.message });
  } finally {
    if (connection) connection.release();
  }
};

exports.createBookWithCopies = async (req, res) => {
  const {
    title, author, category, subject = null, language_id = null, isbn = null, grade_level = null,
    publisher = null, publish_year = null, price = null, shelf_location_id = null,
    description = null, copies: requestedCopies
  } = req.body;

  if (typeof title !== 'string' || !title.trim() || title.length > 255) {
    return res.status(400).json({ success: false, message: 'Title is required and must be 255 characters or fewer.' });
  }
  if (typeof category !== 'string' || !category.trim() || category.length > 100) {
    return res.status(400).json({ success: false, message: 'Choose a valid book category.' });
  }
  const selectedCategory = await getBookCategory(category, req.user);
  if (!selectedCategory) {
    return res.status(400).json({ success: false, message: 'Choose a category registered in Categories & Subjects.' });
  }
  if (author != null && (typeof author !== 'string' || author.length > 255)) {
    return res.status(400).json({ success: false, message: 'Author must be 255 characters or fewer.' });
  }
  if (subject != null && (typeof subject !== 'string' || subject.length > 150)) {
    return res.status(400).json({ success: false, message: 'Subject must be 150 characters or fewer.' });
  }
  if (publisher != null && (typeof publisher !== 'string' || publisher.length > 150)) {
    return res.status(400).json({ success: false, message: 'Publisher must be 150 characters or fewer.' });
  }
  if (grade_level != null && (typeof grade_level !== 'string' || grade_level.length > 50)) {
    return res.status(400).json({ success: false, message: 'Class or level must be 50 characters or fewer.' });
  }
  if (description != null && (typeof description !== 'string' || description.length > 65535)) {
    return res.status(400).json({ success: false, message: 'Description is too long.' });
  }
  if (publish_year !== null && publish_year !== '' && !/^\d{1,4}$/.test(String(publish_year))) {
    return res.status(400).json({ success: false, message: 'Enter a valid publication year.' });
  }
  if (!isValidBookPrice(price)) {
    return res.status(400).json({ success: false, message: 'Book price must be a non-negative amount with no more than two decimal places.' });
  }
  if (isbn != null && String(isbn).trim() !== '' && !isValidISBN(isbn)) {
    return res.status(400).json({ success: false, message: 'Enter a valid ISBN-10 or ISBN-13.' });
  }
  if (language_id === null || language_id === undefined || String(language_id).trim() === '') {
    return res.status(400).json({
      success: false,
      message: 'Language is required. Choose a language registered in Categories & Subjects → Languages.'
    });
  }
  const selectedLanguage = await getLanguage(language_id, false, req.user);
  if (!selectedLanguage) {
    return res.status(400).json({ success: false, message: 'Choose an active language registered in Categories & Subjects.' });
  }
  if (!Array.isArray(requestedCopies) || requestedCopies.length === 0 || requestedCopies.length > 20) {
    return res.status(400).json({ success: false, message: 'Add between 1 and 20 physical copies.' });
  }

  const copies = [];
  for (const [index, item] of requestedCopies.entries()) {
    const code = String(item?.copy_code || '').trim();
    const condition = String(item?.initial_condition || 'GOOD').toUpperCase();
    const damageDescription = String(item?.initial_damage_description || '').trim();
    if (code.length > 30) {
      return res.status(400).json({ success: false, message: `Copy ${index + 1} barcode must be 30 characters or fewer.` });
    }
    if (!COPY_CONDITIONS.includes(condition)) {
      return res.status(400).json({ success: false, message: `Copy ${index + 1} condition must be one of: ${COPY_CONDITIONS.join(', ')}.` });
    }
    if (['DAMAGED', 'SEVERELY_DAMAGED', 'NEEDS_REPAIR'].includes(condition) && !damageDescription) {
      return res.status(400).json({ success: false, message: `Describe the pre-existing damage for copy ${index + 1}.` });
    }
    copies.push({ code, condition, damageDescription: damageDescription || null });
  }

  const providedCodes = copies.map((copy) => copy.code).filter(Boolean).map((code) => code.toUpperCase());
  if (new Set(providedCodes).size !== providedCodes.length) {
    return res.status(400).json({ success: false, message: 'Each physical copy must have a unique barcode.' });
  }

  const normalizedIsbn = isbn != null && String(isbn).trim() !== '' ? normalizeISBN(isbn) : null;
  let connection;
  let committed = false;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();

    if (normalizedIsbn) {
      const bookOwnerScope = adminOwnerScope(req.user, 'owner_admin_id');
      const [matches] = await connection.query(
        `SELECT id, title FROM books
         WHERE isbn IS NOT NULL AND REPLACE(REPLACE(UPPER(isbn), '-', ''), ' ', '') = ?
         ${bookOwnerScope.clause ? `AND ${bookOwnerScope.clause}` : ''}
         LIMIT 1 FOR UPDATE`,
        [normalizedIsbn, ...bookOwnerScope.params]
      );
      if (matches.length) {
        await connection.rollback();
        return res.status(409).json({
          success: false,
          message: `ISBN ${normalizedIsbn} is already used by ${JSON.stringify(matches[0].title)}.`
        });
      }
    }

    let shelfLocation = null;
    if (shelf_location_id !== null && shelf_location_id !== '') {
      if (!/^[1-9]\d*$/.test(String(shelf_location_id))) {
        await connection.rollback();
        return res.status(400).json({ success: false, message: 'Select a valid shelf location.' });
      }
      const shelfOwnerScope = adminOwnerScope(req.user, 'owner_admin_id');
      const [locations] = await connection.query(
        `SELECT id, code FROM shelf_locations WHERE id = ? AND is_active = 1
         ${shelfOwnerScope.clause ? `AND ${shelfOwnerScope.clause}` : ''}
         FOR UPDATE`,
        [shelf_location_id, ...shelfOwnerScope.params]
      );
      if (!locations.length) {
        await connection.rollback();
        return res.status(400).json({ success: false, message: 'Select an active shelf location.' });
      }
      shelfLocation = locations[0];
    }

    // Fill every copy that arrived without a barcode using the shared service,
    // then reject any collision before the book is created. Manual/scanned
    // codes supplied by the librarian are kept exactly as entered.
    const categoryCode = selectedCategory.code || await resolveCategoryCode(connection, selectedCategory.name);
    const providedForReservation = copies.map((copy) => copy.code).filter(Boolean);
    const missingCount = copies.filter((copy) => !copy.code).length;
    const generatedCodes = await generateUniqueCopyCodes(connection, {
      categoryCode,
      category: selectedCategory.name,
      author: author?.trim() || null,
      count: missingCount,
      reserved: new Set(providedForReservation.map((code) => normalizeBarcode(code)))
    });
    let generatedIndex = 0;
    copies.forEach((copy) => {
      if (!copy.code) {
        copy.code = generatedCodes[generatedIndex];
        generatedIndex += 1;
      }
    });

    const [existingCodes] = await connection.query(
      'SELECT copy_code FROM book_copies WHERE copy_code IN (?) FOR UPDATE',
      [copies.map((copy) => copy.code)]
    );
    if (existingCodes.length) {
      await connection.rollback();
      return res.status(409).json({
        success: false,
        message: `Barcode already used by another copy: ${existingCodes.map((copy) => copy.copy_code).join(', ')}`
      });
    }

    const [bookResult] = await connection.query(
      `INSERT INTO books
        (title, author, category, subject, language_id, isbn, grade_level, publisher, publish_year,
         price, currency_code, shelf_location, shelf_location_id, total_copies, available_copies, description, owner_admin_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'USD', ?, ?, ?, ?, ?, ?)`,
      [
        title.trim(), author?.trim() || null, selectedCategory.name, subject?.trim() || null,
        selectedLanguage.id, normalizedIsbn, grade_level?.trim() || null, publisher?.trim() || null,
        publish_year || null, price || null, shelfLocation?.code || null,
        shelfLocation?.id || null, copies.length, copies.length,         description,
        adminOwnerId(req.user)
      ]
    );
    const bookId = bookResult.insertId;

    const copyRows = copies.map((copy) => {
      const { payload } = barcodePayload.encode({
        copy_code: copy.code,
        title: title.trim(),
        author,
        category: selectedCategory.name,
        subject,
        grade_level,
        shelf_location: shelfLocation?.code || null,
        publish_year
      });
      return [
        bookId, copy.code, 'AVAILABLE', payload,
        copy.condition, copy.condition,
        copy.damageDescription, new Date()
      ];
    });
    await connection.query(
      `INSERT INTO book_copies
        (book_id, copy_code, status, barcode_payload, initial_condition, current_condition,
         initial_damage_description, initial_condition_date)
       VALUES ?`,
      [copyRows]
    );

    const [insertedCopies] = await connection.query(
      'SELECT id, copy_code FROM book_copies WHERE book_id = ? AND copy_code IN (?) ORDER BY id',
      [bookId, copies.map((copy) => copy.code)]
    );
    const historyRows = insertedCopies.map((copy) => {
      const entry = copies.find((item) => item.code === copy.copy_code);
      return [copy.id, null, entry.condition, 'ASSESSMENT', entry.damageDescription, entry.damageDescription, req.user.id];
    });
    await connection.query(
      'INSERT INTO copy_condition_history (copy_id, previous_condition, `condition`, action, description, reason, changed_by) VALUES ?',
      [historyRows]
    );
    await connection.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'BOOK_ADDED', 'BOOK', ?, ?)`,
      [req.user.id, bookId, `${title.trim()}, ${copies.length} cop${copies.length === 1 ? 'y' : 'ies'}`]
    );

    await connection.commit();
    committed = true;
    broadcastBooksChanged('books', { book_id: bookId, action: 'added' });
    return res.status(201).json({
      success: true,
      message: `Book and ${copies.length} cop${copies.length === 1 ? 'y' : 'ies'} added successfully.`,
      book_id: bookId,
      first_copy_code: copies[0].code,
      first_copy_id: insertedCopies[0]?.id || null,
      codes: copies.map((copy) => copy.code)
    });
  } catch (error) {
    if (!committed && connection) await connection.rollback().catch(() => {});
    if (sendBarcodeError(res, error)) return undefined;
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ success: false, message: 'A book ISBN or copy barcode is already in use.' });
    }
    console.error('Create book with copies error:', error);
    return res.status(500).json({ success: false, message: 'Unable to save the book and its copies.' });
  } finally {
    if (connection) connection.release();
  }
};

// Bulk Book / Book Copy Import — Excel or JSON preview + transactional import.
//
// The librarian supplies one row per bibliographic title and a positive whole
// number of physical copies. The backend owns the authoritative validation, so
// a client cannot bypass the rules used by the Add Book form. A dry run returns
// the validation report without touching the database; a real run validates and
// then inserts every selected book and its physical copies in one transaction.
exports.bulkImportBooks = async (req, res) => {
  const rows = Array.isArray(req.body?.books) ? req.body.books : [];
  const duplicateHandling = req.body?.duplicate_handling === 'skip' ? 'skip' : 'block';
  const dryRun = req.body?.dryRun === true;

  if (rows.length === 0) {
    return res.status(400).json({ success: false, message: 'No book rows were provided for bulk import.' });
  }
  if (rows.length > 200) {
    return res.status(400).json({ success: false, message: 'Bulk import accepts at most 200 book rows at a time.' });
  }

  const categoryScope = adminOwnerScope(req.user, 'c.owner_admin_id');
  const categoryWhere = categoryScope.clause ? `WHERE ${categoryScope.clause}` : '';
  const [categoryRows] = await pool.query(
    `SELECT c.id, c.name, c.code FROM categories c ${categoryWhere}`,
    categoryScope.params
  );
  const categoryByName = new Map(categoryRows.map((category) => [String(category.name).trim().toLowerCase(), category]));
  const [subjectRows] = await pool.query(
    `SELECT LOWER(c.name) AS category_name, s.name AS subject_name
     FROM subjects s JOIN categories c ON c.id = s.category_id
     ${categoryWhere}`,
    categoryScope.params
  );
  const subjectsByCategory = new Map();
  subjectRows.forEach((row) => {
    const key = row.category_name;
    if (!subjectsByCategory.has(key)) subjectsByCategory.set(key, new Set());
    subjectsByCategory.get(key).add(String(row.subject_name).trim().toLowerCase());
  });
  const shelfScope = adminOwnerScope(req.user, 'owner_admin_id');
  const languageScope = adminOwnerScope(req.user, 'owner_admin_id');
  const educationCategoryScope = adminOwnerScope(req.user, 'ec.owner_admin_id');
  const classScope = adminOwnerScope(req.user, 'sc.owner_admin_id');
  const vocationalLevelScope = adminOwnerScope(req.user, 'vl.owner_admin_id');
  const [shelfRows] = await pool.query(
    `SELECT id, name, code, is_active FROM shelf_locations
     ${shelfScope.clause ? `WHERE ${shelfScope.clause}` : ''}`,
    shelfScope.params
  );
  const [languageRows] = await pool.query(
    `SELECT id, name, code, is_active FROM languages
     ${languageScope.clause ? `WHERE ${languageScope.clause}` : ''}`,
    languageScope.params
  );
  const [eduCategoryRows] = await pool.query(
    `SELECT ec.id, ec.name, ec.pathway FROM educational_categories ec
     ${educationCategoryScope.clause ? `WHERE ${educationCategoryScope.clause}` : ''}`,
    educationCategoryScope.params
  );
  const [secondaryClassRows] = await pool.query(
    `SELECT sc.id, sc.name, sc.educational_category_id FROM secondary_classes sc
     ${classScope.clause ? `WHERE ${classScope.clause}` : ''}`,
    classScope.params
  );
  const [vocationalLevelRows] = await pool.query(
    `SELECT vl.id, vl.name, vl.educational_category_id FROM vocational_levels vl
     ${vocationalLevelScope.clause ? `WHERE ${vocationalLevelScope.clause}` : ''}`,
    vocationalLevelScope.params
  );
  const errors = [];
  const validRows = [];

  const normalizeKeyPart = (value) => String(value ?? '').trim().toLowerCase();
  const findShelf = (rawId, rawText) => {
    if (rawId !== null && rawId !== undefined && String(rawId).trim() !== '') {
      const location = shelfRows.find((item) => String(item.id) === String(rawId) && Number(item.is_active) === 1);
      return location || { invalid: true, reason: 'id' };
    }
    const textValue = String(rawText ?? '').trim();
    if (!textValue) return null;
    const normalized = textValue.toLowerCase();
    const labelMatch = textValue.match(/^(.*)\(([^)]+)\)\s*$/);
    const location = shelfRows.find((item) => {
      if (Number(item.is_active) !== 1) return false;
      if (String(item.code ?? '').toLowerCase() === normalized) return true;
      if (String(item.name ?? '').toLowerCase() === normalized) return true;
      if (`${item.name} (${item.code})`.toLowerCase() === normalized) return true;
      if (labelMatch) {
        return String(item.name ?? '').toLowerCase() === labelMatch[1].trim().toLowerCase()
          || String(item.code ?? '').toLowerCase() === labelMatch[2].trim().toLowerCase();
      }
      return false;
    });
    return location || { invalid: true, reason: 'text' };
  };

  for (const [index, rawRow] of rows.entries()) {
    const rowNumber = Number(rawRow?.row) > 0 ? Number(rawRow.row) : index + 2;
    const rowErrors = [];
    const addError = (field, problem, correction) => rowErrors.push({ row: rowNumber, field, problem, correction });

    const text = (value) => {
      if (value === null || value === undefined) return '';
      return String(value).trim();
    };

    const title = text(rawRow?.title);
    const author = text(rawRow?.author);
    const category = text(rawRow?.category);
    const subject = text(rawRow?.subject);
    const languageName = text(rawRow?.language ?? rawRow?.language_name);
    const isbn = text(rawRow?.isbn);
    const publisher = text(rawRow?.publisher);
    const description = text(rawRow?.description);
    const copies = Number(rawRow?.copies);
    const price = rawRow?.price === null || rawRow?.price === undefined || rawRow?.price === ''
      ? null
      : Number(rawRow?.price);
    const suppliedCurrency = rawRow?.currency_code || rawRow?.price_currency;
    const currencyCode = String(suppliedCurrency || (price === null ? 'USD' : 'RWF')).trim().toUpperCase();

    if (!title) addError('title', 'Title is required.', 'Enter a book title before importing.');
    else if (title.length > 255) addError('title', 'Title must be 255 characters or fewer.', 'Shorten the book title.');

    const matchedCategory = categoryByName.get(category.toLowerCase());
    if (!category) addError('category', 'Category is required.', 'Choose a configured book category.');
    else if (!matchedCategory) {
      addError('category', `Category "${category}" is not configured.`, 'Choose a category that exists in the library catalog.');
    }

    if (subject) {
      const allowedSubjects = subjectsByCategory.get(category.toLowerCase());
      if (!matchedCategory) {
        addError('subject', 'Subject cannot be checked until Category is valid.', 'Choose a valid Category, then a Subject that belongs to it.');
      } else if (!allowedSubjects || !allowedSubjects.has(subject.toLowerCase())) {
        addError('subject', `Subject "${subject}" does not belong to Category "${category}".`, 'Choose a Subject configured for the selected Category, or leave Subject blank.');
      }
    }

    // Language is resolved from the same languages table as Add New Book.
    // Names are matched case-insensitively after trimming; an id is accepted
    // too, but an unknown or inactive language is rejected per row.
    let selectedLanguage = null;
    const languageIdInput = text(rawRow?.language_id);
    if (languageIdInput) {
      selectedLanguage = languageRows.find(
        (item) => String(item.id) === languageIdInput && Number(item.is_active) === 1
      ) || null;
      if (!selectedLanguage) {
        addError('language', 'Language is not registered or is inactive.', 'Choose a language from Categories & Subjects → Languages.');
      }
    } else if (languageName) {
      selectedLanguage = languageRows.find(
        (item) => String(item.name ?? '').trim().toLowerCase() === languageName.toLowerCase() && Number(item.is_active) === 1
      ) || null;
      if (!selectedLanguage) {
        addError(
          'language',
          `Language "${languageName}" is not registered or is inactive.`,
          'Choose a language from Categories & Subjects → Languages.'
        );
      }
    } else {
      addError('language', 'Language is required.', 'Choose a language registered in Categories & Subjects → Languages.');
    }

    if (!Number.isInteger(copies) || copies <= 0) {
      addError('copies', 'Number of Copies must be a positive whole number.', 'Enter a whole number greater than zero.');
    } else if (copies > 1000) {
      addError('copies', 'Number of Copies must be 1000 or fewer for one book row.', 'Split this title into multiple book rows or reduce the quantity.');
    }

    if (isbn && !isValidISBN(isbn)) addError('isbn', 'ISBN must be a valid ISBN-10 or ISBN-13.', 'Correct the ISBN or leave it blank for an uncataloged title.');

    const publishYear = text(rawRow?.publish_year);
    if (publishYear && !/^\d{4}$/.test(publishYear)) {
      addError('publish_year', 'Publication Year must be a four-digit year.', 'Enter a valid year such as 2024.');
    }

    if (!['USD', 'RWF'].includes(currencyCode)) {
      addError('price', 'Book Price currency must be USD or RWF.', 'Use a USD template or explicitly identify an older RWF price column.');
    } else if (!isValidBookPrice(rawRow?.price)) {
      addError('price', 'Book Price must be non-negative with no more than two decimal places.', 'Enter an amount with up to two decimal places, or leave it blank.');
    }

    const shelfLookup = findShelf(rawRow?.shelf_location_id, rawRow?.shelf_location);
    let shelfLocationId = null;
    let shelfLocationCode = null;
    if (shelfLookup?.invalid) {
      addError('shelf_location', 'Shelf Location does not match an existing location.', 'Choose a configured shelf location or leave the cell blank. A new shelf will not be created from Excel.');
    } else if (shelfLookup) {
      shelfLocationId = shelfLookup.id;
      shelfLocationCode = shelfLookup.code;
    }

    const educationalCategoryName = text(rawRow?.educational_category);
    const classLevelName = text(rawRow?.class_level || rawRow?.grade_level);
    let educationalCategory = null;
    if (rawRow?.educational_category_id) {
      educationalCategory = eduCategoryRows.find((item) => String(item.id) === String(rawRow.educational_category_id)) || null;
      if (!educationalCategory) {
        addError('educational_category', 'Educational Category is not configured.', 'Choose a configured educational category.');
      }
    } else if (educationalCategoryName) {
      educationalCategory = eduCategoryRows.find((item) => String(item.name).toLowerCase() === educationalCategoryName.toLowerCase()) || null;
      if (!educationalCategory) {
        addError('educational_category', `Educational Category "${educationalCategoryName}" is not configured.`, 'Choose a configured educational category.');
      }
    }

    let educationalClassId = rawRow?.educational_class_id ? Number(rawRow.educational_class_id) : null;
    let vocationalLevelId = rawRow?.vocational_level_id ? Number(rawRow.vocational_level_id) : null;
    let finalGradeLevel = null;

    if (classLevelName && !educationalCategory) {
      addError('class_level', 'Class / Level requires a valid Educational Category.', 'Select the Educational Category first, then a Class / Level that belongs to it.');
    } else if (educationalCategory) {
      if (educationalCategory.pathway === 'SECONDARY') {
        const selectedClass = educationalClassId
          ? secondaryClassRows.find((item) => Number(item.id) === Number(educationalClassId) && Number(item.educational_category_id) === Number(educationalCategory.id))
          : secondaryClassRows.find((item) =>
              Number(item.educational_category_id) === Number(educationalCategory.id)
              && String(item.name).toLowerCase() === classLevelName.toLowerCase()
            );
        if (classLevelName || educationalClassId) {
          if (!selectedClass) {
            addError('class_level', 'Class / Level does not belong to the selected Educational Category.', 'Choose a Secondary class such as S1–S6 that is configured for that category.');
          } else {
            educationalClassId = selectedClass.id;
            vocationalLevelId = null;
            finalGradeLevel = selectedClass.name;
          }
        }
      } else if (educationalCategory.pathway === 'VOCATIONAL') {
        const selectedLevel = vocationalLevelId
          ? vocationalLevelRows.find((item) => Number(item.id) === Number(vocationalLevelId) && Number(item.educational_category_id) === Number(educationalCategory.id))
          : vocationalLevelRows.find((item) =>
              Number(item.educational_category_id) === Number(educationalCategory.id)
              && String(item.name).toLowerCase() === classLevelName.toLowerCase()
            );
        if (classLevelName || vocationalLevelId) {
          if (!selectedLevel) {
            addError('class_level', 'Class / Level does not belong to the selected Educational Category.', 'Choose a Vocational level such as Level 3–Level 5 that is configured for that category.');
          } else {
            vocationalLevelId = selectedLevel.id;
            educationalClassId = null;
            finalGradeLevel = selectedLevel.name;
          }
        }
      }
    }

    if (rowErrors.length > 0) {
      errors.push(...rowErrors);
      continue;
    }

    validRows.push({
      row: rowNumber,
      title,
      author: author || null,
      category: matchedCategory.name,
      category_code: matchedCategory.code,
      subject: subject || null,
      language: selectedLanguage?.name || null,
      language_id: selectedLanguage?.id || null,
      isbn: isbn ? normalizeISBN(isbn) : null,
      grade_level: finalGradeLevel,
      publisher: publisher || null,
      publish_year: publishYear || null,
      price,
      currency_code: currencyCode,
      shelf_location: shelfLocationCode,
      shelf_location_id: shelfLocationId,
      description: description || null,
      condition: 'GOOD',
      copies,
      educational_category: educationalCategory?.name || null,
      educational_category_id: educationalCategory?.id || null,
      educational_class_id: educationalClassId,
      vocational_level_id: vocationalLevelId
    });
  }

  const duplicates = [];
  const seenDuplicateKeys = new Set();
  for (const row of validRows) {
    const duplicateKey = row.isbn
      ? `isbn:${row.isbn.toUpperCase()}`
      : `book:${normalizeKeyPart(row.title)}|${normalizeKeyPart(row.author)}|${normalizeKeyPart(row.category)}|${normalizeKeyPart(row.grade_level)}`;
    if (seenDuplicateKeys.has(duplicateKey)) {
      duplicates.push({
        row: row.row,
        field: row.isbn ? 'isbn' : 'title',
        problem: `Duplicate book information detected${row.isbn ? ` for ISBN ${row.isbn}` : ' for this title and classification'}.`,
        correction: 'Remove or rename this row before importing.'
      });
      continue;
    }
    seenDuplicateKeys.add(duplicateKey);
  }

  for (const row of validRows) {
    if (!row.isbn) continue;
    const bookOwnerScope = adminOwnerScope(req.user, 'owner_admin_id');
    const [existingBooks] = await pool.query(
      `SELECT id, title FROM books
       WHERE REPLACE(REPLACE(UPPER(isbn), '-', ''), ' ', '') = ?
       ${bookOwnerScope.clause ? `AND ${bookOwnerScope.clause}` : ''}
       LIMIT 1`,
      [row.isbn, ...bookOwnerScope.params]
    );
    if (existingBooks.length) {
      duplicates.push({
        row: row.row,
        field: 'isbn',
        problem: `ISBN ${row.isbn} is already used by "${existingBooks[0].title}".`,
        correction: 'Remove this row or use a different ISBN before importing.'
      });
    }
  }

  const validationSummary = {
    totalRows: rows.length,
    validRows: validRows.length,
    invalidRows: new Set(errors.map((error) => error.row)).size,
    totalCopies: validRows.reduce((sum, row) => sum + (Number(row.copies) || 0), 0),
    valid: validRows,
    errors,
    duplicates
  };

  // Preview barcodes for the rows that passed validation, so the librarian can
  // review the exact labels before confirming the import. The same shared
  // service is used by the real import and by Add Copies; the preview codes are
  // reused when they are still free, and regenerated if a collision occurred.
  // Very large imports skip the preview list (the final import still assigns
  // every barcode) so the validation response stays small and fast.
  if (dryRun && validationSummary.totalCopies > 0 && validationSummary.totalCopies <= 500) {
    const previewReserved = new Set();
    for (const row of validRows) {
      const categoryCode = row.category_code || await resolveCategoryCode(pool, row.category);
      row.category_code = categoryCode;
      row.preview_codes = await previewUniqueCopyCodes(pool, {
        categoryCode,
        category: row.category,
        author: row.author,
        count: Number(row.copies) || 0,
        reserved: previewReserved
      });
    }
    validationSummary.preview_available = true;
  } else {
    validationSummary.preview_available = false;
  }

  if (dryRun) {
    return res.json({
      success: true,
      message: 'Bulk book import validation completed.',
      dry_run: true,
      validation: validationSummary
    });
  }

  if (errors.length > 0) {
    return res.status(400).json({
      success: false,
      message: 'Bulk book import validation failed.',
      validation: validationSummary
    });
  }

  if (duplicates.length > 0 && duplicateHandling !== 'skip') {
    return res.status(409).json({
      success: false,
      message: 'Bulk book import blocked because duplicate book information was found.',
      duplicates
    });
  }

  const duplicateRowNumbers = new Set(duplicates.map((duplicate) => Number(duplicate.row)));
  const rowsToImport = validRows.filter((row) => !duplicateRowNumbers.has(Number(row.row)));
  if (rowsToImport.length === 0) {
    return res.status(400).json({ success: false, message: 'No valid book rows remain after duplicate handling.' });
  }

  let connection;
  let committed = false;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();

    const createdBooks = [];
    let createdCopies = 0;
    const usedCopyCodes = new Set();

    for (const row of rowsToImport) {
      const [bookResult] = await connection.query(
        `INSERT INTO books
          (title, author, category, subject, language_id, isbn, grade_level, publisher, publish_year, price, currency_code, shelf_location, shelf_location_id, total_copies, available_copies, description, owner_admin_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          row.title,
          row.author,
          row.category,
          row.subject,
          row.language_id,
          row.isbn,
          row.grade_level,
          row.publisher,
          row.publish_year ? Number(row.publish_year) : null,
          row.price,
          row.currency_code,
          row.shelf_location,
          row.shelf_location_id,
          row.copies,
          row.copies,
          row.description,
          adminOwnerId(req.user)
        ]
      );
      const bookId = bookResult.insertId;

      const copyCodes = await ensureUniqueCopyCodes(connection, {
        categoryCode: row.category_code || await resolveCategoryCode(connection, row.category),
        category: row.category,
        author: row.author,
        count: row.copies,
        reserved: usedCopyCodes
      });
      copyCodes.forEach((code) => usedCopyCodes.add(code.toUpperCase()));
      const copyRows = copyCodes.map((copyCode) => {
        const { payload } = barcodePayload.encode({
          copy_code: copyCode,
          title: row.title,
          author: row.author || '',
          category: row.category,
          subject: row.subject || '',
          grade_level: row.grade_level || '',
          shelf_location: row.shelf_location || '',
          publish_year: row.publish_year || ''
        });
        return [
          bookId,
          copyCode,
          'AVAILABLE',
          payload,
          'GOOD',
          'GOOD',
          null,
          new Date()
        ];
      });

      await connection.query(
        `INSERT INTO book_copies
          (book_id, copy_code, status, barcode_payload, initial_condition, current_condition, initial_damage_description, initial_condition_date)
         VALUES ?`,
        [copyRows]
      );

      const [insertedCopies] = await connection.query(
        'SELECT id, copy_code, barcode_payload FROM book_copies WHERE book_id = ? ORDER BY id',
        [bookId]
      );
      const historyRows = insertedCopies.map((copy) => [
        copy.id,
        null,
        'GOOD',
        'ASSESSMENT',
        null,
        null,
        req.user.id
      ]);
      if (historyRows.length > 0) {
        await connection.query(
          'INSERT INTO copy_condition_history (copy_id, previous_condition, `condition`, action, description, reason, changed_by) VALUES ?',
          [historyRows]
        );
      }

      createdBooks.push({
        book_id: bookId,
        title: row.title,
        author: row.author,
        category: row.category,
        isbn: row.isbn,
        copies: insertedCopies
      });
      createdCopies += insertedCopies.length;

      await connection.query(
        `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
         VALUES (?, 'BOOK_BULK_IMPORTED', 'BOOK', ?, ?)`,
        [req.user.id, bookId, `${row.title}, ${row.copies} cop${row.copies === 1 ? 'y' : 'ies'}`]
      );
    }

    await connection.commit();
    committed = true;

    broadcastBooksChanged('books', { action: 'bulk_import' });

    return res.status(201).json({
      success: true,
      message: `Imported ${createdBooks.length} book(s) and created ${createdCopies} physical copy(s).`,
      summary: {
        requested: rows.length,
        valid: rowsToImport.length,
        createdBooks: createdBooks.length,
        createdCopies,
        barcodesGenerated: createdCopies,
        skippedDuplicates: duplicates.length,
        invalid: errors.length
      },
      books: createdBooks
    });
  } catch (error) {
    if (!committed && connection) await connection.rollback().catch(() => {});
    if (sendBarcodeError(res, error)) return undefined;
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ success: false, message: 'A book ISBN or copy barcode is already in use.' });
    }
    console.error('Bulk book import error:', error);
    return res.status(500).json({ success: false, message: 'Unable to complete the bulk book import.' });
  } finally {
    if (connection) connection.release();
  }
};

// List books with filters + search
//
// Pagination is clamped here so a stale/out-of-range page can never push the
// OFFSET past the end of the result set. Without this, requesting page 3 of a
// 10-row collection produced OFFSET 20, the query matched nothing, and the
// client rendered an empty table with an impossible "21 of 10" range.
exports.listBooks = async (req, res) => {
  try {
    const { search, category, status } = req.query;
    const includeRetired = req.query.include_retired === 'true' && isLibraryAdminRole(req.user?.role);
    const ownerScope = adminOwnerScope(req.user, 'b.owner_admin_id');

    // --- SAFE LIMIT ---
    // Guard against NaN, zero, negative and absurdly large limits.
    const parsedLimit = parseInt(req.query.limit, 10);
    const limit = Number.isFinite(parsedLimit)
      ? Math.min(Math.max(parsedLimit, 1), 100)
      : 20;

    let where = [];
    let params = [];
    if (ownerScope.clause) {
      where.push(ownerScope.clause);
      params.push(...ownerScope.params);
    }

    if (search) {
      const normalizedSearch = normalizeISBN(search);
      where.push('(b.title LIKE ? OR b.author LIKE ? OR b.isbn LIKE ? OR REPLACE(REPLACE(UPPER(b.isbn), \'-\', \'\'), \' \', \'\') LIKE ?)');
      const s = `%${search}%`;
      params.push(s, s, s, `%${normalizedSearch === '' ? search : normalizedSearch}%`);
    }
    if (category) {
      // The dropdowns send the category CODE (CCB/NOV/REF/BIB) or the display
      // NAME ("Biblical Books"), but books.category stores the NAME. Match
      // either form, ignoring case and stray whitespace.
      const matchers = await categoryMatchers(category);
      if (matchers.length) {
        where.push('LOWER(TRIM(b.category)) IN (?)');
        params.push(matchers);
      }
    }
    if (!includeRetired) {
      where.push(`(
        NOT EXISTS (SELECT 1 FROM book_copies retired_copy WHERE retired_copy.book_id = b.id)
        OR EXISTS (
          SELECT 1 FROM book_copies active_copy
          WHERE active_copy.book_id = b.id AND active_copy.status <> 'RETIRED'
        )
      )`);
    }
    // The books table has no `status` column - a book's status is derived from
    // its actual book_copies rows (and the borrowings behind them). Filtering
    // on b.status used to raise "Unknown column 'status'" and 500 the request.
    if (status) {
      const wanted = String(status).toUpperCase();
      if (wanted === 'AVAILABLE') {
        where.push("(SELECT COUNT(*) FROM book_copies bc WHERE bc.book_id = b.id AND bc.status = 'AVAILABLE') > 0");
      } else if (wanted === 'BORROWED') {
        where.push("(SELECT COUNT(*) FROM book_copies bc WHERE bc.book_id = b.id AND bc.status = 'BORROWED') > 0");
      } else if (wanted === 'OVERDUE') {
        where.push(`EXISTS (SELECT 1 FROM book_copies bc
                             JOIN borrowings bo ON bo.copy_id = bc.id
                             WHERE bc.book_id = b.id AND bo.status = 'OVERDUE')`);
      } else if (wanted === 'RETIRED') {
        where.push("(SELECT COUNT(*) FROM book_copies bc WHERE bc.book_id = b.id AND bc.status = 'RETIRED') > 0");
      }
    }

    const whereClause = where.length ? `WHERE ${where.join(' AND ')}` : '';

    const [[count]] = await pool.query(`SELECT COUNT(*) AS total FROM books b ${whereClause}`, params);
    const total = count?.total || 0;

    // --- SAFE PAGE / OFFSET ---
    // The row count must be known BEFORE the offset is computed, otherwise the
    // offset can point past the last row and the query returns nothing.
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const parsedPage = parseInt(req.query.page, 10);
    let page = Number.isFinite(parsedPage) ? parsedPage : 1;
    if (page < 1) page = 1;
    if (page > totalPages) page = totalPages;   // out of bounds -> last valid page
    if (total === 0) page = 1;

    // Offset is now guaranteed to be within [0, total).
    const offset = (page - 1) * limit;

    const [rows] = await pool.query(
      `SELECT b.*, sl.name AS shelf_location_name, sl.code AS shelf_location_code,
              sl.is_active AS shelf_location_active,
              lg.name AS language_name, lg.code AS language_code,
              lg.is_active AS language_is_active,
              ${isConfirmedSuperAdmin(req.user)
                ? "CONCAT(owner.first_name, ' ', owner.last_name) AS owner_admin_name, owner.role AS owner_admin_role,"
                : ''}
              (SELECT COUNT(*) FROM book_copies bc WHERE bc.book_id = b.id) AS total_copies,
              (SELECT COUNT(*) FROM book_copies bc WHERE bc.book_id = b.id AND bc.status = 'AVAILABLE') AS available,
              (SELECT COUNT(*) FROM book_copies bc WHERE bc.book_id = b.id AND bc.status = 'BORROWED') AS borrowed,
              (SELECT COUNT(*) FROM book_copies bc WHERE bc.book_id = b.id AND bc.status = 'RETIRED') AS retired,
              -- Copies currently out on an overdue loan. Needed so the
              -- availability filter can offer OVERDUE as a real option.
              (SELECT COUNT(*) FROM book_copies bc
                 JOIN borrowings bo ON bo.copy_id = bc.id AND bo.status = 'OVERDUE'
                WHERE bc.book_id = b.id) AS overdue,
              -- A book that has never been borrowed can be deleted outright;
              -- one that has been borrowed is kept as the lending record.
              (CASE WHEN (
                  (SELECT COUNT(*) FROM book_copies bc WHERE bc.book_id = b.id AND bc.status IN ('BORROWED','RETIRED')) > 0
                  OR (SELECT COUNT(*) FROM borrowings bo JOIN book_copies bc ON bc.id = bo.copy_id WHERE bc.book_id = b.id) > 0
                  OR (SELECT COUNT(*) FROM returns r WHERE r.book_id = b.id) > 0
                ) THEN 1 ELSE 0 END) AS has_loan_history
       FROM books b
       LEFT JOIN shelf_locations sl ON sl.id = b.shelf_location_id
       LEFT JOIN languages lg ON lg.id = b.language_id
       ${isConfirmedSuperAdmin(req.user) ? 'LEFT JOIN users owner ON owner.id = b.owner_admin_id' : ''}
       ${whereClause}
       ORDER BY b.created_at DESC LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );

    // Aggregate copy counts across the WHOLE filtered set (not just this
    // page), so the dashboard summary cards reflect the real collection.
    const [[copyTotals]] = await pool.query(
      `SELECT
         COALESCE(SUM(c.total_copies), 0) AS total_copies,
         COALESCE(SUM(c.available), 0) AS available,
         COALESCE(SUM(c.borrowed), 0) AS borrowed
       FROM (
         SELECT b.id,
           (SELECT COUNT(*) FROM book_copies bc WHERE bc.book_id = b.id) AS total_copies,
           (SELECT COUNT(*) FROM book_copies bc WHERE bc.book_id = b.id AND bc.status = 'AVAILABLE') AS available,
           (SELECT COUNT(*) FROM book_copies bc WHERE bc.book_id = b.id AND bc.status = 'BORROWED') AS borrowed
         FROM books b
         LEFT JOIN shelf_locations sl ON sl.id = b.shelf_location_id
         ${whereClause}
       ) c`,
      params
    );

    const data = isConfirmedSuperAdmin(req.user)
      ? rows
      : rows.map(({ owner_admin_id, owner_admin_name, owner_admin_role, ...book }) => book);
    res.json({
      success: true,
      data,
      totals: {
        total_copies: Number(copyTotals?.total_copies || 0),
        available: Number(copyTotals?.available || 0),
        borrowed: Number(copyTotals?.borrowed || 0)
      },
      pagination: {
        total,
        page,
        limit,
        totalPages,
        // First and last row index on this page (1-based), 0 when empty.
        from: rows.length ? offset + 1 : 0,
        to: rows.length ? offset + rows.length : 0
      }
    });
  } catch (err) {
    console.error('List books error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// Resolve a scanned label to a concrete book copy or e-book.
//
// The client used to guess with regexes that only understood auto-generated
// copy codes (BOOK003-C2) and an `isbn` column the books table does not have,
// so real labels (custom copy codes, printed EAN/ISBN, e-book QR) never
// resolved. Resolution lives here so every label the system can print works.
exports.resolveScan = async (req, res) => {
  try {
    const raw = String(req.query.code || '').trim();
    const bookScope = adminOwnerScope(req.user, 'bk.owner_admin_id');
    const plainBookScope = adminOwnerScope(req.user, 'owner_admin_id');
    const ebookScope = adminOwnerScope(req.user, 'uploaded_by');
    if (!raw) {
      return res.status(400).json({ success: false, message: 'code is required' });
    }

    // 0. A generated book barcode: HH1|<copyCode>|<title>|<author>|...
    //    Parse it out of the scanned text and resolve the copy code it carries,
    //    so the label needs no server-side payload lookup to be useful.
    const parsed = barcodePayload.parse(raw);
    if (parsed) {
      const [p] = await pool.query(
        `SELECT bc.id, bc.book_id, bc.copy_code, bc.status, bc.barcode_payload,
                bc.current_condition, bc.initial_condition, bk.title
         FROM book_copies bc JOIN books bk ON bk.id = bc.book_id
         -- Plain equality (not UPPER(column)) so the UNIQUE copy_code index
         -- serves the scan. The column collation is case-insensitive.
         WHERE bc.copy_code = ? ${bookScope.clause ? `AND ${bookScope.clause}` : ''}`,
        [parsed.copy_code.toUpperCase(), ...bookScope.params]
      );
      if (p.length > 0) {
        const c = p[0];
        return res.json({
          success: true,
          kind: 'copy',
          book_id: c.book_id,
          copy_code: c.copy_code,
          copy_status: c.status,
          current_condition: c.current_condition,
          initial_condition: c.initial_condition,
          title: c.title,
          // What the printed label said, so the operator can confirm the right
          // book was scanned before issuing it.
          label: {
            title: parsed.title,
            author: parsed.author,
            category: parsed.category,
            subject: parsed.subject,
            grade_level: parsed.grade_level,
            shelf_location: parsed.shelf_location,
            publish_year: parsed.publish_year
          },
          source: 'payload'
        });
      }
    }

    // 1. Exact copy code (covers BOOK003-C2 and custom codes like BK-BIOL-S1).
    //
    // This is the path the printed label actually takes, because the symbol
    // carries only the copy code. It must therefore return the complete book
    // record, read from `books` so the values are whole rather than the
    // character-capped snapshot held in barcode_payload.
    const [copies] = await pool.query(
      `SELECT bc.id, bc.book_id, bc.copy_code, bc.status,
              bc.current_condition, bc.initial_condition, bk.title,
              bk.author, bk.category, bk.subject, bk.grade_level, bk.shelf_location, bk.publish_year
       FROM book_copies bc JOIN books bk ON bk.id = bc.book_id
       -- Index-usable exact match; utf8mb4_general_ci keeps it case-insensitive.
       WHERE bc.copy_code = ? ${bookScope.clause ? `AND ${bookScope.clause}` : ''}`,
      [raw, ...bookScope.params]
    );
    if (copies.length > 0) {
      const c = copies[0];
      return res.json({
        success: true,
        kind: 'copy',
        book_id: c.book_id,
        copy_code: c.copy_code,
        copy_status: c.status,
        current_condition: c.current_condition,
        initial_condition: c.initial_condition,
        title: c.title,
        author: c.author,
        category: c.category,
        subject: c.subject,
        grade_level: c.grade_level,
        shelf_location: c.shelf_location,
        publish_year: c.publish_year
      });
    }

    // 1a. A book-level barcode stored on the book record itself.
    const [byBookBarcode] = await pool.query(
      `SELECT id, title, author, category, subject, grade_level, shelf_location, publish_year, book_barcode
       FROM books WHERE book_barcode IS NOT NULL AND book_barcode <> '' AND book_barcode = ?
       ${plainBookScope.clause ? `AND ${plainBookScope.clause}` : ''}`,
      [raw, ...plainBookScope.params]
    );
    if (byBookBarcode.length > 0) {
      const b = byBookBarcode[0];
      return res.json({
        success: true,
        kind: 'book',
        book_id: b.id,
        title: b.title,
        author: b.author,
        category: b.category,
        subject: b.subject,
        grade_level: b.grade_level,
        shelf_location: b.shelf_location,
        publish_year: b.publish_year,
        barcode: b.book_barcode
      });
    }

    // 2. Printed numeric label (EAN-13 / UPC / ISBN, optionally hyphenated).
    //    Only an all-numeric value takes this path. Stripping the digits out of
    //    an alphanumeric library barcode like HHHR1377278225 used to fabricate
    //    1377278225 and could match an unrelated ISBN/copy.
    const numericOnly = /^[\d\s-]+$/.test(raw);
    const digits = numericOnly ? raw.replace(/\D+/g, '') : '';
    if (digits.length >= 8) {
      const stripped = digits.replace(/^97[89]/, '');

      // 2a. The ISBN stored on the main book record — identifies the book
      // itself rather than one specific copy (used by the add-a-copy flow).
      const [byIsbn] = await pool.query(
        `SELECT id, title, author, category, subject, grade_level, shelf_location, publish_year, isbn
         FROM books
         WHERE isbn IS NOT NULL AND isbn <> ''
           AND (REPLACE(REPLACE(UPPER(isbn), '-', ''), ' ', '') = ?
             OR REPLACE(REPLACE(UPPER(isbn), '-', ''), ' ', '') = ?
             OR REPLACE(REPLACE(UPPER(isbn), '-', ''), ' ', '') = ?)
             ${plainBookScope.clause ? `AND ${plainBookScope.clause}` : ''}`,
        [digits, stripped, `978${stripped}`, ...plainBookScope.params]
      );
      if (byIsbn.length > 0) {
        const b = byIsbn[0];
        return res.json({
          success: true,
          kind: 'book',
          book_id: b.id,
          title: b.title,
          author: b.author,
          category: b.category,
          subject: b.subject,
          grade_level: b.grade_level,
          shelf_location: b.shelf_location,
          publish_year: b.publish_year,
          isbn: b.isbn
        });
      }

      const [byDigits] = await pool.query(
        `SELECT bc.id, bc.book_id, bc.copy_code, bc.status, bk.title,
                bk.author, bk.category, bk.subject, bk.grade_level, bk.shelf_location, bk.publish_year
         FROM book_copies bc JOIN books bk ON bk.id = bc.book_id
         WHERE (REPLACE(REPLACE(bc.copy_code, '-', ''), '_', '') = ?
            OR REPLACE(REPLACE(bc.copy_code, '-', ''), '_', '') = ?)
            ${bookScope.clause ? `AND ${bookScope.clause}` : ''}`,
        [digits, stripped, ...bookScope.params]
      );
      if (byDigits.length > 0) {
        const c = byDigits[0];
        return res.json({
          success: true,
          kind: 'copy',
          book_id: c.book_id,
          copy_code: c.copy_code,
          copy_status: c.status,
          title: c.title,
          author: c.author,
          category: c.category,
          subject: c.subject,
          grade_level: c.grade_level,
          shelf_location: c.shelf_location,
          publish_year: c.publish_year
        });
      }

      // 3. E-book by ISBN (only ebooks carry an isbn column).
      const [ebooks] = await pool.query(
        `SELECT id, title, qr_code, isbn FROM ebooks
         WHERE isbn IS NOT NULL AND isbn <> ''
           AND (REPLACE(REPLACE(UPPER(isbn), '-', ''), ' ', '') = ?
             OR REPLACE(REPLACE(UPPER(isbn), '-', ''), ' ', '') = ?
             OR REPLACE(REPLACE(UPPER(isbn), '-', ''), ' ', '') = ?)
           ${ebookScope.clause ? `AND ${ebookScope.clause}` : ''}`,
        [digits, stripped, `978${stripped}`, ...ebookScope.params]
      );
      if (ebooks.length > 0) {
        const e = ebooks[0];
        return res.json({
          success: true,
          kind: 'ebook',
          id: e.id,
          title: e.title,
          code: e.qr_code || e.isbn,
          ebook: { id: e.id, title: e.title, qr_code: e.qr_code, isbn: e.isbn }
        });
      }
    }

    // 4. E-book by stored QR value, tolerant of JSON wrappers and prefix noise.
    const flat = raw.replace(/\s+/g, ' ').trim();
    const [qrRows] = await pool.query(
      `SELECT id, title, qr_code, isbn FROM ebooks
       WHERE qr_code IS NOT NULL AND qr_code <> ''
         AND (UPPER(REPLACE(REPLACE(qr_code, ' ', ''), '\\n', '')) = ?
              OR UPPER(qr_code) = ?
              OR UPPER(REPLACE(qr_code, 'BOOK-ISBN-', '')) = ?)
         ${ebookScope.clause ? `AND ${ebookScope.clause}` : ''}`,
      [flat.replace(/\s+/g, '').toUpperCase(), flat.toUpperCase(), flat.toUpperCase(), ...ebookScope.params]
    );
    if (qrRows.length > 0) {
      const e = qrRows[0];
      return res.json({
        success: true,
        kind: 'ebook',
        id: e.id,
        title: e.title,
        code: e.qr_code,
        ebook: { id: e.id, title: e.title, qr_code: e.qr_code, isbn: e.isbn }
      });
    }

    return res.status(404).json({ success: false, message: 'No book, copy or e-book matches that code' });
  } catch (err) {
    console.error('Resolve scan error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// Get single book with copies (detailed for View Book Details)
exports.getBook = async (req, res) => {
  try {
    const { id } = req.params;
    const bookScope = adminOwnerScope(req.user, 'b.owner_admin_id');
    const borrowerScope = adminOwnerScope(req.user, 'loan_owner.owner_admin_id');
    const pendingScope = adminOwnerScope(req.user, 'pending_user.owner_admin_id');
    const [rows] = await pool.query(
      `SELECT b.*, sl.name AS shelf_location_name, sl.code AS shelf_location_code,
              sl.is_active AS shelf_location_active,
              lg.name AS language_name, lg.code AS language_code,
              lg.is_active AS language_is_active
              ${isConfirmedSuperAdmin(req.user)
                ? ", CONCAT(owner.first_name, ' ', owner.last_name) AS owner_admin_name, owner.role AS owner_admin_role"
                : ''}
       FROM books b
       LEFT JOIN shelf_locations sl ON sl.id = b.shelf_location_id
       LEFT JOIN languages lg ON lg.id = b.language_id
       ${isConfirmedSuperAdmin(req.user) ? 'LEFT JOIN users owner ON owner.id = b.owner_admin_id' : ''}
       WHERE b.id = ? ${bookScope.clause ? `AND ${bookScope.clause}` : ''}`,
      [id, ...bookScope.params]
    );
    if (rows.length === 0) return res.status(404).json({ success: false, message: 'Book not found' });

    const [copies] = await pool.query(
      `SELECT bc.*,
              -- The copy's CURRENT condition - the resettable assessment the
              -- librarian sees and edits. NULL means nobody has assessed it
              -- ("Not assessed"), which is NOT the same as "Good".
              bc.current_condition,
              -- The note and date of the newest assessment, for the history.
              (SELECT cch.description FROM copy_condition_history cch
                WHERE cch.copy_id = bc.id ORDER BY cch.changed_at DESC, cch.id DESC LIMIT 1
              ) AS current_condition_description,
              (SELECT cch.changed_at FROM copy_condition_history cch
                WHERE cch.copy_id = bc.id ORDER BY cch.changed_at DESC, cch.id DESC LIMIT 1
              ) AS current_condition_date,
              -- Current loan info if borrowed
              b.id AS loan_id,
              b.user_id AS loan_user_id,
              b.due_date AS loan_due_date,
              b.status AS loan_status,
              u.first_name AS borrower_first_name,
              u.last_name AS borrower_last_name,
              u.customer_id AS borrower_customer_id,
              -- Pending request info
              (SELECT r.id FROM borrowings r
                JOIN users pending_user ON pending_user.id = r.user_id
                WHERE r.copy_id = bc.id AND r.status = 'REQUESTED'
                  ${pendingScope.clause ? `AND ${pendingScope.clause}` : ''}
              ) AS pending_request_id,
              -- Condition history count
              (SELECT COUNT(*) FROM copy_condition_history cch WHERE cch.copy_id = bc.id) AS condition_history_count,
              -- The newest return assessment recorded for THIS copy. This is
              -- what the librarian selected at the last return, independent of
              -- any later manual assessment.
              (SELECT r.condition_at_return FROM returns r
                WHERE r.copy_id = bc.id AND r.condition_at_return IS NOT NULL
                ORDER BY r.return_date DESC, r.id DESC LIMIT 1
              ) AS last_return_condition,
              (SELECT r.return_date FROM returns r
                WHERE r.copy_id = bc.id AND r.condition_at_return IS NOT NULL
                ORDER BY r.return_date DESC, r.id DESC LIMIT 1
              ) AS last_return_date
       FROM book_copies bc
       LEFT JOIN borrowings b ON b.copy_id = bc.id AND b.status IN ('BORROWED', 'OVERDUE')
         ${borrowerScope.clause
           ? `AND EXISTS (SELECT 1 FROM users loan_owner WHERE loan_owner.id = b.user_id AND ${borrowerScope.clause})`
           : ''}
       LEFT JOIN users u ON u.id = b.user_id
       WHERE bc.book_id = ?`, [...pendingScope.params, ...borrowerScope.params, id]
    );

    // The shelf lives on the book record, so every copy points at the same
    // shelf unless its own barcode payload names another one.
    const bookShelf = rows[0].shelf_location || null;
    const copiesWithShelf = copies.map((c) => ({
      ...c,
      shelf_location: c.shelf_location || bookShelf
    }));

    // Load the permanent condition history for these copies in one query and
    // attach it to the copy it belongs to. Grouping in SQL would flatten the
    // rows; keeping them separate preserves the date and note of each change.
    const copyIds = copiesWithShelf.map((c) => c.id);
    const historyByCopy = new Map();
    if (copyIds.length > 0) {
      const [historyRows] = await pool.query(
        `SELECT cch.copy_id, cch.previous_condition, cch.\`condition\`, cch.action,
                cch.description, cch.reason, cch.changed_by, cch.changed_at,
                u.first_name AS changed_by_first_name, u.last_name AS changed_by_last_name,
                u.customer_id AS changed_by_customer_id
           FROM copy_condition_history cch
           LEFT JOIN users u ON u.id = cch.changed_by
          WHERE cch.copy_id IN (?)
          ORDER BY cch.changed_at DESC, cch.id DESC`,
        [copyIds]
      );
      for (const row of historyRows) {
        const list = historyByCopy.get(row.copy_id) || [];
        list.push(row);
        historyByCopy.set(row.copy_id, list);
      }
    }
    const copiesWithHistory = copiesWithShelf.map((c) => {
      const history = historyByCopy.get(c.id) || [];
      return {
        ...c,
        current_condition: c.current_condition ?? history[0]?.condition ?? c.initial_condition ?? null,
        condition_history: history
      };
    });

    // Calculate summary counts. Physical condition is reported from the
    // CURRENT assessment (falling back to the registration condition for
    // legacy rows), never from a stale initial value.
    const totalCopies = copiesWithHistory.length;
    const availableCopies = copiesWithHistory.filter(c => c.status === 'AVAILABLE').length;
    const borrowedCopies = copiesWithHistory.filter(c => c.status === 'BORROWED' || c.status === 'OVERDUE').length;
    const effectiveCondition = (copy) => copy.current_condition ?? copy.initial_condition ?? null;
    const damagedCopies = copiesWithHistory.filter(c => effectiveCondition(c) === 'DAMAGED').length;
    const severelyDamagedCopies = copiesWithHistory.filter(c => effectiveCondition(c) === 'SEVERELY_DAMAGED').length;
    const lostCopies = copiesWithHistory.filter(c => effectiveCondition(c) === 'LOST').length;
    const book = rows[0];
    if (!isConfirmedSuperAdmin(req.user)) {
      delete book.owner_admin_id;
      delete book.owner_admin_name;
      delete book.owner_admin_role;
    }
    const responseCopies = isConfirmedSuperAdmin(req.user)
      ? copiesWithHistory
      : copiesWithHistory.map((copy) => {
        const {
          loan_id, loan_user_id, pending_request_id,
          borrower_first_name, borrower_last_name, borrower_customer_id,
          ...safeCopy
        } = copy;
        if (req.user?.is_admin) {
          safeCopy.condition_history = safeCopy.condition_history.map((event) => {
            const {
              changed_by, changed_by_first_name, changed_by_last_name, changed_by_customer_id,
              ...safeEvent
            } = event;
            return safeEvent;
          });
          return safeCopy;
        }
        delete safeCopy.condition_history;
        delete safeCopy.condition_history_count;
        return safeCopy;
      });

    res.json({
      success: true,
      book,
      copies: responseCopies,
      summary: {
        totalCopies,
        availableCopies,
        borrowedCopies,
        damagedCopies,
        severelyDamagedCopies,
        lostCopies
      }
    });
  } catch (err) {
    console.error('Get book error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

exports.updateBook = async (req, res) => {
  try {
    const { id } = req.params;
    const ownerScope = adminOwnerScope(req.user, 'owner_admin_id');
    const { title, author, category, subject, language_id, isbn, grade_level, publisher, publish_year, price, barcode, damaged_charge, severe_damaged_charge, lost_book_charge, shelf_location, shelf_location_id, description } = req.body;

    if (!/^[1-9]\d*$/.test(String(id))) {
      return res.status(404).json({ success: false, message: 'Book not found' });
    }
    if (title !== undefined && (typeof title !== 'string' || !title.trim() || title.length > 255)) {
      return res.status(400).json({ success: false, message: 'Title is required and must be 255 characters or fewer.' });
    }
    if (category !== undefined && (typeof category !== 'string' || !category.trim())) {
      return res.status(400).json({ success: false, message: 'Category is required.' });
    }
    const fieldLimits = [
      ['author', author, 255],
      ['category', category, 100],
      ['subject', subject, 150],
      ['grade level', grade_level, 50],
      ['publisher', publisher, 150],
      ['shelf location', shelf_location, 50]
    ];
    for (const [label, value, maxLength] of fieldLimits) {
      if (value !== undefined && value !== null && (typeof value !== 'string' || value.length > maxLength)) {
        return res.status(400).json({ success: false, message: `${label} must be ${maxLength} characters or fewer.` });
      }
    }
    if (publish_year !== undefined && publish_year !== '' && (!/^\d{1,4}$/.test(String(publish_year)) || Number(publish_year) > new Date().getFullYear() + 1)) {
      return res.status(400).json({ success: false, message: 'Enter a valid publication year.' });
    }
    if (price !== undefined && !isValidBookPrice(price)) {
      return res.status(400).json({ success: false, message: 'Book price must be a non-negative amount with no more than two decimal places.' });
    }

    const [exist] = await pool.query(
      `SELECT id, shelf_location_id, language_id FROM books WHERE id = ?
       ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''}`,
      [id, ...ownerScope.params]
    );
    if (exist.length === 0) return res.status(404).json({ success: false, message: 'Book not found' });

    let selectedCategory = null;
    if (category !== undefined) {
      selectedCategory = await getBookCategory(category, req.user);
      if (!selectedCategory) {
        return res.status(400).json({ success: false, message: 'Choose a category registered in Categories & Subjects.' });
      }
    }

    // Language is only changed when the client sends the field. A deactivated
    // language already assigned to this book stays valid; switching to another
    // inactive language is refused so dropdowns never offer a retired option.
    const languageWasSubmitted = language_id !== undefined;
    let nextLanguageId = null;
    if (languageWasSubmitted) {
      if (language_id === null || String(language_id).trim() === '') {
        nextLanguageId = null;
      } else {
        const selectedLanguage = await getLanguage(language_id, true, req.user);
        if (!selectedLanguage) {
          return res.status(400).json({
            success: false,
            message: 'Choose a language registered in Categories & Subjects → Languages.'
          });
        }
        const isCurrentLanguage = Number(exist[0].language_id) === Number(selectedLanguage.id);
        if (Number(selectedLanguage.is_active) !== 1 && !isCurrentLanguage) {
          return res.status(400).json({ success: false, message: 'Choose an active language.' });
        }
        nextLanguageId = selectedLanguage.id;
      }
    }

    let selectedShelfLocation;
    if (shelf_location_id !== undefined) {
      selectedShelfLocation = null;
      if (shelf_location_id !== null && shelf_location_id !== '') {
        if (!/^[1-9]\d*$/.test(String(shelf_location_id))) {
          return res.status(400).json({ success: false, message: 'Select a valid shelf location.' });
        }
        selectedShelfLocation = await getShelfLocation(
          shelf_location_id,
          Number(exist[0].shelf_location_id) === Number(shelf_location_id),
          req.user
        );
        if (!selectedShelfLocation) {
          return res.status(400).json({ success: false, message: 'Select an active shelf location.' });
        }
      }
    }

    if (isbn !== undefined && String(isbn).trim() !== '' && !isValidISBN(isbn)) {
      return res.status(400).json({ success: false, message: 'Enter a valid ISBN-10 or ISBN-13.' });
    }
    if (isbn !== undefined && String(isbn).trim() !== '') {
      const normalizedIsbn = normalizeISBN(isbn);
      const bookOwnerScope = adminOwnerScope(req.user, 'owner_admin_id');
      const [duplicate] = await pool.query(
        `SELECT id FROM books
         WHERE id <> ? AND isbn IS NOT NULL AND REPLACE(REPLACE(UPPER(isbn), '-', ''), ' ', '') = ?
         ${bookOwnerScope.clause ? `AND ${bookOwnerScope.clause}` : ''}
         LIMIT 1`,
        [id, normalizedIsbn, ...bookOwnerScope.params]
      );
      if (duplicate.length > 0) {
        return res.status(409).json({ success: false, message: 'ISBN ' + normalizedIsbn + ' is already used by another book.' });
      }
    }
    const isbnParam = isbn === undefined ? null : (String(isbn).trim() === '' ? '' : normalizeISBN(isbn));
    const priceValue = price === undefined ? null : price;
    const shelfLocationWasSubmitted = shelf_location_id !== undefined || shelf_location !== undefined;
    const nextShelfLocationCode = shelf_location_id !== undefined
      ? (selectedShelfLocation?.code || null)
      : (shelf_location || null);
    const nextShelfLocationId = shelf_location_id !== undefined
      ? (selectedShelfLocation?.id || null)
      : null;

    await pool.query(
      `UPDATE books SET title = COALESCE(?, title),
        author = COALESCE(?, author), category = COALESCE(?, category),
        subject = COALESCE(?, subject),
        language_id = CASE WHEN ? = 1 THEN ? ELSE language_id END,
        -- Like publish_year: an explicit empty string clears the ISBN, a value
        -- sets it, omitting it keeps the stored one.
        isbn = CASE
          WHEN ? IS NULL THEN isbn
          WHEN ? = '' THEN NULL
          ELSE COALESCE(NULLIF(?, ''), isbn)
        END,
        grade_level = COALESCE(?, grade_level),
        publisher = COALESCE(?, publisher),
        -- Book Price drives the damage/loss fines at return time; '' clears it.
        price = CASE
          WHEN ? = '' THEN NULL
          ELSE COALESCE(NULLIF(?, ''), price)
        END,
        currency_code = CASE WHEN ? IS NULL THEN currency_code ELSE 'USD' END,
        -- A scanned/generated book barcode: '' clears it.
        book_barcode = CASE
          WHEN ? = '' THEN NULL
          ELSE COALESCE(NULLIF(?, ''), book_barcode)
        END,
        -- Manual compensation amounts from the Add/Edit Book form. An
        -- explicit empty string clears them; omitting keeps stored values.
        damaged_charge = CASE
          WHEN ? = '' THEN NULL
          ELSE COALESCE(NULLIF(?, ''), damaged_charge)
        END,
        severe_damaged_charge = CASE
          WHEN ? = '' THEN NULL
          ELSE COALESCE(NULLIF(?, ''), severe_damaged_charge)
        END,
        lost_book_charge = CASE
          WHEN ? = '' THEN NULL
          ELSE COALESCE(NULLIF(?, ''), lost_book_charge)
        END,
        -- publish_year is numeric, so COALESCE alone could never clear it:
        -- an explicit empty string means "no year", a year sets it, and
        -- omitting the field (NULL) keeps the stored value.
        publish_year = CASE
          WHEN ? = '' THEN NULL
          ELSE COALESCE(CAST(NULLIF(?, '') AS UNSIGNED), publish_year)
        END,
        shelf_location = CASE WHEN ? = 1 THEN ? ELSE shelf_location END,
        shelf_location_id = CASE WHEN ? = 1 THEN ? ELSE shelf_location_id END,
        description = COALESCE(?, description)
       WHERE id = ? ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''}`,
      [
        title, author, selectedCategory?.name ?? null, subject,
        languageWasSubmitted ? 1 : 0, nextLanguageId,
        isbnParam, isbnParam, isbnParam, grade_level, publisher,
        priceValue, priceValue, priceValue, barcode, barcode, damaged_charge, damaged_charge, severe_damaged_charge,
        severe_damaged_charge, lost_book_charge, lost_book_charge, publish_year, publish_year,
        shelfLocationWasSubmitted ? 1 : 0,
        nextShelfLocationCode,
        shelfLocationWasSubmitted ? 1 : 0,
        nextShelfLocationId,
        description, id, ...ownerScope.params
      ]
    );

    const [[updatedBook]] = await pool.query(
      `SELECT title, author, category, subject, grade_level, shelf_location, publish_year, price, currency_code, book_barcode, damaged_charge, severe_damaged_charge, lost_book_charge FROM books WHERE id = ?
       ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''}`,
      [id, ...ownerScope.params]
    );
    const [copies] = await pool.query(
      'SELECT id, copy_code FROM book_copies WHERE book_id = ?',
      [id]
    );
    for (const copy of copies) {
      const { payload } = barcodePayload.encode({
        copy_code: copy.copy_code,
        ...updatedBook
      });
      await pool.query('UPDATE book_copies SET barcode_payload = ? WHERE id = ?', [payload, copy.id]);
    }

    broadcastBooksChanged('books', { book_id: parseInt(id), action: 'updated' });

    res.json({ success: true, message: 'Book updated' });
  } catch (err) {
    console.error('Update book error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// Replace or remove a book's cover image.
//
// This is deliberately its own endpoint rather than a field on updateBook:
// the editor's Save button already sends the bibliographic fields, and folding
// a binary upload into it would mean re-sending (and risking) title, ISBN,
// category and the copy records on every picture change. The shared helper
// updates cover_image and nothing else, so a book's details, its ISBN, its
// printed barcode payloads and all of its copies are untouched by construction.
exports.updateBookCover = async (req, res) => {
  try {
    const { id } = req.params;
    const ownerScope = adminOwnerScope(req.user, 'owner_admin_id');
    const result = await applyCover({
      pool,
      table: 'books',
      id,
      file: req.file,
      remove: req.body.remove,
      whereClause: ownerScope.clause ? `AND ${ownerScope.clause}` : '',
      whereParams: ownerScope.params
    });

    if (result.status !== 200) {
      return res.status(result.status).json({
        success: false,
        message: result.status === 404 ? 'Book not found' : result.message
      });
    }

    broadcastBooksChanged('books', { book_id: parseInt(id), action: 'cover_updated' });

    const [[book]] = await pool.query(
      `SELECT id, title, author, cover_image FROM books WHERE id = ?
       ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''}`,
      [id, ...ownerScope.params]
    );

    res.json({
      success: true,
      message: result.coverImage ? 'Book cover updated' : 'Book cover removed',
      book
    });
  } catch (err) {
    console.error('Update book cover error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// Replace a copy's barcode with one read off the book itself.
//
// The librarian adds a book that already carries the publisher's own barcode,
// so instead of issuing a generated BOOK###-C# label they can scan what is
// printed on the spine. The stored barcode_payload is rebuilt from the values
// actually in the database, so the re-issued label can never disagree with the
// record, and a legacy label printed with the OLD code still resolves because
// resolveScan matches on copy_code.
exports.setCopyCode = async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const copyId = parseInt(req.params.copyId, 10);
    if (!Number.isInteger(copyId) || copyId <= 0) {
      return res.status(400).json({ success: false, message: 'Invalid copy id' });
    }

    const requested = String(req.body?.copy_code || '').trim();
    if (!requested) {
      return res.status(400).json({ success: false, message: 'copy_code is required' });
    }
    // copy_code is VARCHAR(30); a longer value would be silently truncated on
    // some MySQL configurations, leaving the printed label unable to resolve.
    if (requested.length > 30) {
      return res.status(400).json({
        success: false,
        message: 'Barcode must be 30 characters or fewer'
      });
    }

    await conn.beginTransaction();
    const ownerScope = adminOwnerScope(req.user, 'bk.owner_admin_id');

    const [rows] = await conn.query(
      `SELECT bc.id, bc.copy_code, bc.status, bc.book_id,
              bk.title, bk.author, bk.category, bk.subject, bk.grade_level, bk.shelf_location, bk.publish_year
       FROM book_copies bc JOIN books bk ON bk.id = bc.book_id
       WHERE bc.id = ? ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''} FOR UPDATE`,
      [copyId, ...ownerScope.params]
    );
    if (rows.length === 0) {
      await conn.rollback();
      return res.status(404).json({ success: false, message: 'Copy not found' });
    }

    const copy = rows[0];

    // A returned scan looks the copy up by copy_code, so relabelling a copy
    // that is out on loan would leave the librarian unable to check it back in.
    if (copy.status === 'BORROWED' || copy.status === 'OVERDUE') {
      await conn.rollback();
      return res.status(409).json({
        success: false,
        message: 'This copy is currently borrowed. Return it before changing its barcode.'
      });
    }
    if (copy.status === 'RETIRED') {
      await conn.rollback();
      return res.status(409).json({
        success: false,
        message: 'This copy is retired and can no longer be relabelled.'
      });
    }

    if (copy.copy_code.toUpperCase() === requested.toUpperCase()) {
      await conn.rollback();
      return res.status(200).json({
        success: true,
        unchanged: true,
        copy_id: copy.id,
        copy_code: copy.copy_code,
        message: 'Barcode unchanged'
      });
    }

    const [clash] = await conn.query(
      'SELECT id FROM book_copies WHERE copy_code = ? AND id <> ?',
      [requested, copyId]
    );
    if (clash.length > 0) {
      await conn.rollback();
      return res.status(409).json({
        success: false,
        message: `Barcode "${requested}" is already used by another copy`
      });
    }

    // Rebuild the payload from the saved book row so the printed label always
    // matches the record.
    const { payload } = barcodePayload.encode({
      copy_code: requested,
      title: copy.title,
      author: copy.author,
      category: copy.category,
      subject: copy.subject,
      grade_level: copy.grade_level,
      shelf_location: copy.shelf_location,
      publish_year: copy.publish_year
    });

    await conn.query(
      `UPDATE book_copies bc
       JOIN books bk ON bk.id = bc.book_id
       SET bc.copy_code = ?, bc.barcode_payload = ?
       WHERE bc.id = ? ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''}`,
      [requested, payload, copyId, ...ownerScope.params]
    );

    await conn.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'BOOK_COPY_RELABELLED', 'BOOK_COPY', ?, ?)`,
      [req.user.id, copyId, `${copy.copy_code} -> ${requested}`]
    );

    await conn.commit();

    broadcastBooksChanged('books', { book_id: copy.book_id, action: 'relabelled' });

    res.json({
      success: true,
      message: 'Barcode updated',
      copy_id: copy.id,
      book_id: copy.book_id,
      copy_code: requested,
      previous_copy_code: copy.copy_code,
      barcode_payload: payload
    });
  } catch (err) {
    await conn.rollback().catch(() => {});
    console.error('Set copy code error:', err);
    res.status(500).json({ success: false, message: 'Server error', error: err.message });
  } finally {
    conn.release();
  }
};

// Record or clear the condition assessment of ONE physical copy.
//
// Condition belongs to the copy, not to the book title: two copies of the
// same title can be in different condition, so this endpoint touches exactly
// one copy and never the others.
//
//   condition  GOOD | FAIR | DAMAGED | NEEDS_REPAIR  -> that assessment
//   action     REPAIR + explicit confirmation       -> audited improvement to GOOD
//
// The assessment is stored in book_copies.current_condition (NULL = nobody has
// assessed it) and appended to copy_condition_history, which keeps the
// permanent record of every assessment. The condition the copy was REGISTERED
// with (initial_condition) is left alone - it is the baseline the
// compensation logic compares a return against.
exports.setCopyCondition = async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const copyId = parseInt(req.params.copyId, 10);
    if (!Number.isInteger(copyId) || copyId <= 0) {
      return res.status(400).json({ success: false, message: 'Invalid copy id' });
    }

    // Assessments may not be cleared; doing so could hide a condition that has
    // already been recorded in the copy's permanent history.
    const raw = String(req.body?.condition ?? '').trim().toUpperCase();
    const condition = raw === '' ? null : raw;
    if (!condition || !COPY_CONDITIONS.includes(condition)) {
      return res.status(400).json({
        success: false,
        message: `A condition assessment is required. Choose one of: ${COPY_CONDITIONS.join(', ')}`
      });
    }
    const note = String(req.body?.reason ?? req.body?.note ?? '').trim() || null;
    const action = String(req.body?.action ?? 'ASSESSMENT').trim().toUpperCase();
    const repairConfirmed = req.body?.repair_confirmed === true;
    if (!['ASSESSMENT', 'REPAIR'].includes(action)) {
      return res.status(400).json({ success: false, message: 'Action must be ASSESSMENT or REPAIR.' });
    }
    if (!note) {
      return res.status(400).json({ success: false, message: 'A reason is required for a condition assessment.' });
    }
    if (action === 'REPAIR' && (condition !== 'GOOD' || !repairConfirmed)) {
      return res.status(400).json({
        success: false,
        message: 'Confirm the repair and assess the copy as GOOD to record a repair.'
      });
    }

    await conn.beginTransaction();
    const ownerScope = adminOwnerScope(req.user, 'bk.owner_admin_id');

    const [rows] = await conn.query(
      `SELECT bc.id, bc.copy_code, bc.status, bc.book_id, bc.current_condition,
              bc.initial_condition,
              (SELECT cch.\`condition\` FROM copy_condition_history cch
                WHERE cch.copy_id = bc.id
                ORDER BY cch.changed_at DESC, cch.id DESC LIMIT 1) AS latest_condition,
              bk.title
         FROM book_copies bc JOIN books bk ON bk.id = bc.book_id
        WHERE bc.id = ? ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''} FOR UPDATE`,
      [copyId, ...ownerScope.params]
    );
    if (rows.length === 0) {
      await conn.rollback();
      return res.status(404).json({ success: false, message: 'Copy not found' });
    }
    const copy = rows[0];

    if (copy.status === 'RETIRED') {
      await conn.rollback();
      return res.status(409).json({
        success: false,
        message: 'This copy is retired and can no longer be assessed.'
      });
    }

    if (copy.status === 'BORROWED') {
      await conn.rollback();
      return res.status(409).json({
        success: false,
        message: 'A borrowed copy must be assessed when it is returned.'
      });
    }
    const storedPrevious = copy.current_condition ?? copy.latest_condition ?? copy.initial_condition ?? null;
    const previous = storedPrevious ? String(storedPrevious).toUpperCase() : null;
    if (['DAMAGED', 'SEVERELY_DAMAGED', 'NEEDS_REPAIR'].includes(previous) && condition !== null
      && (COPY_CONDITION_RANK[condition] < COPY_CONDITION_RANK[previous])) {
      if (action !== 'REPAIR') {
        await conn.rollback();
        return res.status(409).json({
          success: false,
          code: 'REPAIR_ASSESSMENT_REQUIRED',
          message: `This copy is recorded as ${previous.replace(/_/g, ' ')}. Use the explicit repair assessment to improve its condition.`
        });
      }
      if (!repairConfirmed || !['DAMAGED', 'SEVERELY_DAMAGED', 'NEEDS_REPAIR'].includes(previous)) {
        await conn.rollback();
        return res.status(409).json({
          success: false,
          message: 'A repair can only be recorded for a copy currently marked DAMAGED, SEVERELY_DAMAGED or NEEDS_REPAIR.'
        });
      }
    } else if (action === 'REPAIR') {
      await conn.rollback();
      return res.status(409).json({
        success: false,
        message: 'A repair can only be recorded for a copy currently marked DAMAGED, SEVERELY_DAMAGED or NEEDS_REPAIR.'
      });
    }
    await conn.query(
      `UPDATE book_copies bc JOIN books bk ON bk.id = bc.book_id
       SET bc.current_condition = ? WHERE bc.id = ?
       ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''}`,
      [condition, copyId, ...ownerScope.params]
    );

    // A repair restores circulation only after the explicit repair action.
    let updatedStatus = copy.status;
    if (action === 'REPAIR' && copy.status === 'UNAVAILABLE') {
      await conn.query(
        `UPDATE book_copies bc JOIN books bk ON bk.id = bc.book_id
         SET bc.status = 'AVAILABLE' WHERE bc.id = ?
         ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''}`,
        [copyId, ...ownerScope.params]
      );
      await conn.query(
        'UPDATE books SET available_copies = available_copies + 1 WHERE id = ?',
        [copy.book_id]
      );
      updatedStatus = 'AVAILABLE';
    }
    if (['SEVERELY_DAMAGED', 'NEEDS_REPAIR'].includes(condition) && copy.status === 'AVAILABLE') {
      await conn.query(
        `UPDATE book_copies bc JOIN books bk ON bk.id = bc.book_id
         SET bc.status = 'UNAVAILABLE' WHERE bc.id = ?
         ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''}`,
        [copyId, ...ownerScope.params]
      );
      await conn.query(
        'UPDATE books SET available_copies = GREATEST(0, available_copies - 1) WHERE id = ?',
        [copy.book_id]
      );
      updatedStatus = 'UNAVAILABLE';
    }

    // Each recorded assessment is append-only, including a repeated condition.
    // This captures the librarian, timestamp, previous/new state, and reason.
    if (condition) {
      await conn.query(
        `INSERT INTO copy_condition_history
           (copy_id, previous_condition, \`condition\`, action, description, reason, changed_by)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [copyId, previous, condition, action, note, note, req.user.id]
      );
    }

    await conn.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'BOOK_COPY_CONDITION_SET', 'BOOK_COPY', ?, ?)`,
      [req.user.id, copyId, `${previous || 'NOT_ASSESSED'} -> ${condition || 'NOT_ASSESSED'} (${action}): ${note}`]
    );

    await conn.commit();

    broadcastBooksChanged('books', { book_id: copy.book_id, action: 'condition_updated' });

    res.json({
      success: true,
      message: action === 'REPAIR'
        ? 'Repair recorded and the copy assessed as GOOD'
        : 'Condition assessment saved',
      copy_id: copy.id,
      book_id: copy.book_id,
      copy_code: copy.copy_code,
      condition,
      previous_condition: previous,
      action,
      reason: note,
      status: updatedStatus
    });
  } catch (err) {
    await conn.rollback().catch(() => {});
    console.error('Set copy condition error:', err);
    res.status(500).json({ success: false, message: 'Server error', error: err.message });
  } finally {
    conn.release();
  }
};

// Preview the barcodes that will be assigned to new copies of an existing book.
//
// The librarian sees exactly which labels will be printed before saving. The
// same shared service is used by the real save, so the preview and the stored
// copy codes follow identical rules.
exports.previewCopyBarcodes = async (req, res) => {
  try {
    const { id } = req.params;
    const count = Math.min(Math.max(parseInt(req.query.count, 10) || 1, 1), 20);
    const ownerScope = adminOwnerScope(req.user, 'owner_admin_id');
    const [bookRows] = await pool.query(
      `SELECT id, title, author, category, owner_admin_id FROM books WHERE id = ?
       ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''}`,
      [id, ...ownerScope.params]
    );
    if (!bookRows.length) {
      return res.status(404).json({ success: false, message: 'Book not found' });
    }
    const book = bookRows[0];
    const category = await getBookCategory(book.category, req.user, pool, book.owner_admin_id);
    const categoryCode = category?.code || null;
    const codes = await previewUniqueCopyCodes(pool, {
      categoryCode,
      category: book.category,
      author: book.author,
      count,
      reserved: barcodeExclusions(req.query.exclude)
    });
    return res.json({
      success: true,
      book_id: book.id,
      title: book.title,
      author: book.author,
      category: book.category,
      category_code: categoryCode,
      count,
      codes
    });
  } catch (err) {
    if (sendBarcodeError(res, err)) return undefined;
    console.error('Preview copy barcodes error:', err);
    return res.status(500).json({ success: false, message: 'Unable to generate copy barcodes right now.' });
  }
};

// Preview barcodes for a book that has not been saved yet (Add New Book).
// Category + author are enough to build the same HHR prefix the save uses, so
// the librarian can review the labels before the book id exists.
exports.previewNewCopyCodes = async (req, res) => {
  try {
    const category = String(req.query.category || '').trim();
    const author = String(req.query.author || '').trim();
    const count = Math.min(Math.max(parseInt(req.query.count, 10) || 1, 1), 20);
    if (!category) {
      return res.status(400).json({ success: false, message: 'Choose a category before generating barcodes.' });
    }
    const selectedCategory = await getBookCategory(category, req.user);
    if (!selectedCategory) {
      return res.status(400).json({ success: false, message: 'Choose a category registered in Categories & Subjects.' });
    }
    const categoryCode = selectedCategory.code || null;
    const codes = await previewUniqueCopyCodes(pool, {
      categoryCode,
      category: selectedCategory.name,
      author,
      count,
      reserved: barcodeExclusions(req.query.exclude)
    });
    return res.json({
      success: true,
      category: selectedCategory.name,
      author,
      category_code: categoryCode,
      count,
      codes
    });
  } catch (err) {
    if (sendBarcodeError(res, err)) return undefined;
    console.error('Preview new copy barcodes error:', err);
    return res.status(500).json({ success: false, message: 'Unable to generate copy barcodes right now.' });
  }
};

// Validate manually typed or scanned barcodes BEFORE a save.
//
// Both Add Copies of Book and Add New Book -> Add Copies use this endpoint when
// the librarian chooses "Enter Existing Barcode Manually". It reports the exact
// value and reason for each problem, so a duplicate is never silently replaced
// by an automatically generated code. The same checks run again inside
// addCopies, and the database UNIQUE index remains the final guard.
exports.checkCopyCodes = async (req, res) => {
  try {
    const submitted = Array.isArray(req.body?.codes) ? req.body.codes : [];
    if (submitted.length === 0) {
      return res.status(400).json({ success: false, message: 'Provide at least one barcode to check.' });
    }
    if (submitted.length > 20) {
      return res.status(400).json({ success: false, message: 'Check at most 20 barcodes at a time.' });
    }

    const problems = [];
    const seen = new Map();
    const candidates = [];

    submitted.forEach((raw, index) => {
      const code = normalizeBarcode(raw);
      if (!code) {
        problems.push({ index, code: '', reason: 'Barcode is required.' });
        return;
      }
      if (!isWellFormedBarcode(code)) {
        problems.push({
          index,
          code,
          reason: `Barcode "${code}" is invalid. Use up to 30 characters: A-Z, 0-9, dot, dash or underscore.`
        });
        return;
      }
      if (seen.has(code)) {
        problems.push({
          index,
          code,
          reason: `Barcode "${code}" is duplicated in this batch (also copy ${seen.get(code) + 1}).`
        });
        return;
      }
      seen.set(code, index);
      candidates.push({ index, code });
    });

    if (candidates.length > 0) {
      const [rows] = await pool.query(
        'SELECT copy_code FROM book_copies WHERE copy_code IN (?)',
        [candidates.map((item) => item.code)]
      );
      const taken = new Map(rows.map((row) => [normalizeBarcode(row.copy_code), row.copy_code]));
      candidates.forEach(({ index, code }) => {
        if (taken.has(code)) {
          problems.push({
            index,
            code: taken.get(code),
            reason: `Barcode "${taken.get(code)}" already belongs to another copy. Enter a different barcode.`
          });
        }
      });
    }

    problems.sort((a, b) => a.index - b.index);
    return res.json({
      success: true,
      valid: problems.length === 0,
      problems
    });
  } catch (err) {
    console.error('Check copy barcodes error:', err);
    return res.status(500).json({ success: false, message: 'Unable to check barcodes right now.' });
  }
};

// Add more copies to an EXISTING book.
//
// This is the "add a book copy" flow: the book record already exists, so the
// librarian only supplies copy-level data — the barcode for each new copy
// (or a count, and codes are generated) and optionally a shelf location.
exports.addCopies = async (req, res) => {
  let connection;
  let transactionStarted = false;
  try {
    const { id } = req.params;
    const body = req.body || {};
    const entryItems = Array.isArray(body)
      ? body
      : (Array.isArray(body.entries) ? body.entries : null);
    const isEntryArray = Array.isArray(entryItems);
    const automaticEntries = !Array.isArray(body) && body.barcode_mode === 'auto';
    const bookId = parseInt(id, 10);
    if (!Number.isInteger(bookId) || bookId <= 0) {
      return res.status(400).json({ success: false, message: 'Invalid book id' });
    }

    connection = await pool.getConnection();
    await connection.beginTransaction();
    transactionStarted = true;

    const ownerScope = adminOwnerScope(req.user, 'owner_admin_id');
    const [bookRows] = await connection.query(
      `SELECT * FROM books WHERE id = ? ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''} FOR UPDATE`,
      [bookId, ...ownerScope.params]
    );
    if (bookRows.length === 0) {
      await connection.rollback();
      transactionStarted = false;
      return res.status(404).json({ success: false, message: 'Book not found' });
    }
    const book = bookRows[0];

    // Every accepted payload is normalised into `entries` — one item per new
    // copy carrying its own barcode, shelf, initial condition and damage note:
    //   * Array — manual/scan mode:
    //       [{ copy_code, shelf_location, initial_condition, initial_damage_description }]
    //   * Object — generated-barcode mode:
    //       { copies, codes, shelf_location, initial_condition, initial_damage_description }
    //     When `codes` is omitted the shared barcode service generates one per
    //     copy from the book's category and author.
    let entries = [];

    if (isEntryArray) {
      if (entryItems.length === 0) {
        await connection.rollback();
        transactionStarted = false;
        return res.status(400).json({ success: false, message: 'Add at least one copy' });
      }
      if (entryItems.length > 20) {
        await connection.rollback();
        transactionStarted = false;
        return res.status(400).json({ success: false, message: 'Add at most 20 copies at a time' });
      }
      for (const item of entryItems) {
        const code = String(item?.copy_code || '').trim();
        if (!automaticEntries && !code) {
          await connection.rollback();
          transactionStarted = false;
          return res.status(400).json({ success: false, message: 'Every copy needs a barcode' });
        }
        if (!automaticEntries && code.length > 30) {
          await connection.rollback();
          transactionStarted = false;
          return res.status(400).json({ success: false, message: `Barcode "${code}" is longer than 30 characters` });
        }
        if (!automaticEntries && !isWellFormedBarcode(code)) {
          await connection.rollback();
          transactionStarted = false;
          return res.status(400).json({
            success: false,
            message: `Barcode "${code}" is invalid. Use up to 30 characters: A-Z, 0-9, dot, dash or underscore.`
          });
        }
        const condition = String(item?.initial_condition || 'GOOD').toUpperCase();
        if (!COPY_CONDITIONS.includes(condition)) {
          await connection.rollback();
          transactionStarted = false;
          return res.status(400).json({
            success: false,
            message: `Initial condition must be one of: ${COPY_CONDITIONS.join(', ')}`
          });
        }
        const damageNote = ['DAMAGED', 'SEVERELY_DAMAGED', 'NEEDS_REPAIR'].includes(condition)
          ? String(item?.initial_damage_description || '').trim() : '';
        if (['DAMAGED', 'SEVERELY_DAMAGED', 'NEEDS_REPAIR'].includes(condition) && !damageNote) {
          await connection.rollback();
          transactionStarted = false;
          return res.status(400).json({ success: false, message: 'A damage description is required when the initial condition is Damaged or Needs Repair' });
        }
        entries.push({
          code,
          shelf: String(item?.shelf_location || '').trim(),
          condition,
          description: damageNote || null
        });
      }

      if (automaticEntries) {
        const category = await getBookCategory(book.category, req.user, connection, book.owner_admin_id);
        const categoryCode = category?.code || null;
        const generatedCodes = await generateUniqueCopyCodes(connection, {
          categoryCode,
          category: book.category,
          author: book.author,
          count: entries.length
        });
        entries = entries.map((entry, index) => ({ ...entry, code: generatedCodes[index] }));
      } else {
        const seen = new Set();
        const dupeInBatch = entries.find((entry) => {
          const key = entry.code.toUpperCase();
          if (seen.has(key)) return true;
          seen.add(key);
          return false;
        });
        if (dupeInBatch) {
          await connection.rollback();
          transactionStarted = false;
          return res.status(400).json({ success: false, message: `Duplicate barcode in this batch: ${dupeInBatch.code}` });
        }
        const [clashes] = await connection.query(
          'SELECT copy_code FROM book_copies WHERE copy_code IN (?)',
          [entries.map((entry) => entry.code)]
        );
        if (clashes.length > 0) {
          await connection.rollback();
          transactionStarted = false;
          return res.status(409).json({
            success: false,
            message: `Barcode already used by another copy: ${clashes.map((copy) => copy.copy_code).join(', ')}`
          });
        }
      }
    } else {
      const { copies = 1, codes = [], shelf_location, initial_condition = 'GOOD', initial_damage_description } = body;
      const condition = String(initial_condition || 'GOOD').toUpperCase();
      if (!COPY_CONDITIONS.includes(condition)) {
        await connection.rollback();
        transactionStarted = false;
        return res.status(400).json({
          success: false,
          message: `Initial condition must be one of: ${COPY_CONDITIONS.join(', ')}`
        });
      }
      if (['DAMAGED', 'SEVERELY_DAMAGED', 'NEEDS_REPAIR'].includes(condition)
          && (!initial_damage_description || !initial_damage_description.trim())) {
        await connection.rollback();
        transactionStarted = false;
        return res.status(400).json({
          success: false,
          message: 'A damage description is required when the initial condition is Damaged or Needs Repair'
        });
      }

      // Barcodes come from the shared copy-code service:
      //   HHR + category code + author surname + 3-digit suffix.
      // Preview codes shown in the UI are reused when they are still valid and
      // unused; otherwise fresh codes are allocated. The old BOOK<id>-C<n>
      // and HH...random patterns are no longer produced.
      const submittedCodes = Array.isArray(codes)
        ? codes.map((code) => normalizeBarcode(code))
        : [];
      const customCodes = submittedCodes
        .filter(Boolean)
        .slice(0, 20);
      const count = Number(copies ?? customCodes.length ?? 1);
      if (!Number.isInteger(count) || count < 1 || count > 20) {
        await connection.rollback();
        transactionStarted = false;
        return res.status(400).json({ success: false, message: 'Add between 1 and 20 copies at a time.' });
      }
      const category = await getBookCategory(book.category, req.user, connection, book.owner_admin_id);
      const categoryCode = category?.code || null;
      let newCodes;
      if (body.barcode_mode === 'manual') {
        if (submittedCodes.length !== count
            || submittedCodes.some((code) => !isWellFormedBarcode(code))) {
          await connection.rollback();
          transactionStarted = false;
          return res.status(400).json({
            success: false,
            message: 'Enter one valid barcode for every copy. Manual barcodes are never replaced.'
          });
        }
        const seen = new Set();
        const duplicate = customCodes.find((code) => {
          if (seen.has(code)) return true;
          seen.add(code);
          return false;
        });
        if (duplicate) {
          await connection.rollback();
          transactionStarted = false;
          return res.status(400).json({ success: false, message: `Duplicate barcode in this batch: ${duplicate}` });
        }
        const [clashes] = await connection.query(
          'SELECT copy_code FROM book_copies WHERE copy_code IN (?)',
          [customCodes]
        );
        if (clashes.length) {
          await connection.rollback();
          transactionStarted = false;
          return res.status(409).json({
            success: false,
            message: `Barcode already used by another copy: ${clashes.map((copy) => copy.copy_code).join(', ')}`
          });
        }
        newCodes = customCodes;
      } else {
        newCodes = await ensureUniqueCopyCodes(connection, {
          categoryCode,
          category: book.category,
          author: book.author,
          count,
          preferredCodes: body.barcode_mode === 'auto' ? [] : customCodes
        });
      }

      // A shelf location sent with the copies updates the shared book record so
      // every copy (and its label) points at the same shelf.
      const shelf = typeof shelf_location === 'string' && shelf_location.trim()
        ? shelf_location.trim()
        : book.shelf_location;
      if (shelf !== book.shelf_location) {
        await connection.query(
          `UPDATE books SET shelf_location = ? WHERE id = ?
           ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''}`,
          [shelf, bookId, ...ownerScope.params]
        );
      }
      entries = newCodes.map((code) => ({
        code,
        shelf,
        condition,
        description: ['DAMAGED', 'SEVERELY_DAMAGED', 'NEEDS_REPAIR'].includes(condition)
          ? (initial_damage_description || null) : null
      }));
    }

    // When every copy in a batch shares one shelf, keep the book-level shelf in
    // step so the label and the catalogue agree; per-copy shelves only live in
    // each copy's barcode payload.
    const shelves = [...new Set(entries.map((entry) => entry.shelf).filter(Boolean))];
    if (shelves.length === 1 && shelves[0] !== book.shelf_location) {
      await connection.query(
        `UPDATE books SET shelf_location = ? WHERE id = ?
         ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''}`,
        [shelves[0], bookId, ...ownerScope.params]
      );
    }

    // Each new copy gets its own record and its own label payload, built from
    // the shared book record so the barcode always resolves the full details.
    const copyParams = entries.map((entry) => {
      const { payload } = barcodePayload.encode({
        copy_code: entry.code,
        title: book.title,
        author: book.author,
        category: book.category,
        subject: book.subject,
        grade_level: book.grade_level,
        shelf_location: entry.shelf || book.shelf_location,
        publish_year: book.publish_year
      });
      return [
        bookId, entry.code, 'AVAILABLE', payload,
        entry.condition,
        entry.condition,
        entry.condition === 'DAMAGED' || entry.condition === 'NEEDS_REPAIR' ? entry.description : null,
        new Date()
      ];
    });

    await connection.query(
      'INSERT INTO book_copies (book_id, copy_code, status, barcode_payload, initial_condition, current_condition, initial_damage_description, initial_condition_date) VALUES ?',
      [copyParams]
    );

    // Every copy is registered with the condition the librarian recorded, and
    // that assessment is written to the condition history straight away - so
    // the copy's current condition is the one the librarian actually saw, and
    // the "pre-existing damage" record survives forever.
    const [copyInsert] = await connection.query(
      'SELECT id, copy_code FROM book_copies WHERE book_id = ? AND copy_code IN (?) ORDER BY id',
      [bookId, entries.map((entry) => entry.code)]
    );
    const historyParams = copyInsert.map((copy) => {
      const entry = entries.find((item) => item.code === copy.copy_code);
      return [copy.id, null, entry?.condition || 'GOOD', 'ASSESSMENT', entry?.description || null, entry?.description || null, req.user.id];
    });
    if (historyParams.length > 0) {
      await connection.query(
        'INSERT INTO copy_condition_history (copy_id, previous_condition, `condition`, action, description, reason, changed_by) VALUES ?',
        [historyParams]
      );
    }

    await connection.query(
      'UPDATE books SET total_copies = total_copies + ?, available_copies = available_copies + ? WHERE id = ?',
      [entries.length, entries.length, bookId]
    );

    await connection.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'BOOK_COPIES_ADDED', 'BOOK', ?, ?)`,
      [req.user.id, bookId, JSON.stringify({ title: book.title, copies: entries.length, codes: entries.map((entry) => entry.code) })]
    );

    await connection.commit();
    transactionStarted = false;
    broadcastBooksChanged('books', { book_id: bookId, action: 'copies_added' });

    res.json({
      success: true,
      message: `${entries.length} cop${entries.length === 1 ? 'y' : 'ies'} added`,
      codes: entries.map((entry) => entry.code),
      conditions: entries.map((entry) => entry.condition),
      initial_condition: isEntryArray ? null : entries[0]?.condition
    });
  } catch (err) {
    if (transactionStarted && connection) await connection.rollback().catch(() => {});
    if (sendBarcodeError(res, err)) return undefined;
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({
        success: false,
        message: 'That barcode was just assigned to another copy. Generate the barcodes again and retry.'
      });
    }
    console.error('Add copies error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  } finally {
    if (connection) connection.release();
  }
};

// Retire a book copy
// Retire every copy of a book in one call.
//
// Once a book has been borrowed its loan/return rows are the audit trail, so it
// can no longer be deleted. Retiring all of its copies is the supported way to
// take it out of circulation while keeping that history.
exports.retireAllCopies = async (req, res) => {
  let conn;
  let transactionStarted = false;
  try {
    const { id } = req.params;
    const { reason = 'DECOMMISSIONED', notes } = req.body;

    const normalizedReason = String(reason).toUpperCase();
    const allowedReasons = ['DAMAGED', 'LOST', 'DECOMMISSIONED'];
    if (!allowedReasons.includes(normalizedReason)) {
      return res.status(400).json({ success: false, message: 'Reason must be DAMAGED, LOST, or DECOMMISSIONED' });
    }

    conn = await pool.getConnection();
    await conn.beginTransaction();
    transactionStarted = true;
    const ownerScope = adminOwnerScope(req.user, 'owner_admin_id');
    const [books] = await conn.query(
      `SELECT id, title FROM books WHERE id = ?
       ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''} FOR UPDATE`,
      [id, ...ownerScope.params]
    );
    if (books.length === 0) {
      await conn.rollback();
      transactionStarted = false;
      return res.status(404).json({ success: false, message: 'Book not found' });
    }
    const book = books[0];

    const [copies] = await conn.query(
      'SELECT id, copy_code, status FROM book_copies WHERE book_id = ? FOR UPDATE',
      [id]
    );
    const activeCopies = copies.filter((copy) => copy.status !== 'RETIRED');
    const activeLoans = copies.length
      ? (await conn.query(
        `SELECT copy_id, status FROM borrowings
         WHERE copy_id IN (?) AND status IN ('REQUESTED', 'BORROWED', 'OVERDUE')
         FOR UPDATE`,
        [copies.map((copy) => copy.id)]
      ))[0]
      : [];
    const blockedCopyIds = new Set([
      ...copies.filter((copy) => copy.status === 'BORROWED').map((copy) => copy.id),
      ...activeLoans.map((loan) => loan.copy_id)
    ]);
    if (blockedCopyIds.size > 0) {
      await conn.rollback();
      transactionStarted = false;
      return res.status(409).json({
        success: false,
        message: `Cannot retire "${book.title}" yet - ${blockedCopyIds.size} cop${blockedCopyIds.size === 1 ? 'y has' : 'ies have'} an active borrowing or unresolved request. Complete the return or request workflow first.`
      });
    }
    if (activeCopies.length === 0) {
      await conn.rollback();
      transactionStarted = false;
      return res.status(400).json({ success: false, message: `All copies of "${book.title}" are already retired` });
    }

    const copyIds = activeCopies.map((copy) => copy.id);
    await conn.query(
      `UPDATE book_copies SET status = 'RETIRED', retired_reason = ? WHERE id IN (?) AND status <> 'RETIRED'`,
      [normalizedReason, copyIds]
    );
    const history = copyIds.map((copyId) => [book.id, copyId, normalizedReason, req.user.id, notes || null]);
    await conn.query(
      'INSERT INTO retired_books (book_id, copy_id, reason, retired_by, notes) VALUES ?',
      [history]
    );
    await conn.query('UPDATE books SET available_copies = 0 WHERE id = ?', [id]);
    await conn.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'BOOK_RETIRED', 'BOOK', ?, ?)`,
      [req.user.id, id, `${book.title} - ${copyIds.length} copies retired (${normalizedReason})`]
    );
    await conn.commit();
    transactionStarted = false;

    broadcastBooksChanged('books', { book_id: Number(id), action: 'retired' });

    res.json({
      success: true,
      message: `"${book.title}" retired - all ${copyIds.length} cop${copyIds.length === 1 ? 'y' : 'ies'} taken out of circulation. Lending history kept.`
    });
  } catch (err) {
    if (transactionStarted && conn) await conn.rollback();
    console.error('Retire all copies error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  } finally {
    if (conn) conn.release();
  }
};

exports.retireBook = async (req, res) => {
  try {
    const { id } = req.params;  // copy_id
    const { reason = 'DAMAGED', notes } = req.body;

    const allowedReasons = ['DAMAGED', 'LOST', 'DECOMMISSIONED'];
    if (!allowedReasons.includes(String(reason).toUpperCase())) {
      return res.status(400).json({ success: false, message: 'Reason must be DAMAGED, LOST, or DECOMMISSIONED' });
    }

    const ownerScope = adminOwnerScope(req.user, 'bk.owner_admin_id');
    const [copyRows] = await pool.query(
      `SELECT bc.* FROM book_copies bc
       JOIN books bk ON bk.id = bc.book_id
       WHERE bc.id = ? ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''}`,
      [id, ...ownerScope.params]
    );
    if (copyRows.length === 0) return res.status(404).json({ success: false, message: 'Copy not found' });

    const copy = copyRows[0];
    if (copy.status === 'BORROWED') {
      return res.status(400).json({ success: false, message: 'Cannot retire a borrowed copy' });
    }
    if (copy.status === 'RETIRED') {
      return res.status(400).json({ success: false, message: 'Copy already retired' });
    }

    await pool.query(
      `UPDATE book_copies SET status = 'RETIRED', retired_reason = ? WHERE id = ?`,
      [String(reason).toUpperCase(), id]
    );

    // Insert into retired_books history
    await pool.query(
      `INSERT INTO retired_books (book_id, copy_id, reason, retired_by, notes)
       VALUES (?, ?, ?, ?, ?)`,
      [copy.book_id, copy.id, String(reason).toUpperCase(), req.user.id, notes || null]
    );

    // Update book available counts
    await pool.query(
      `UPDATE books SET available_copies = available_copies - 1 WHERE id = ?`,
      [copy.book_id]
    );

    await pool.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'BOOK_RETIRED', 'BOOK_COPY', ?, ?)`,
      [req.user.id, id, `${copy.copy_code} - ${reason}`]
    );

    broadcastBooksChanged('books', { book_id: copy.book_id, action: 'copy_retired' });

    res.json({ success: true, message: `Copy ${copy.copy_code} retired (${reason})` });
  } catch (err) {
    console.error('Retire book error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// Delete a book and all of its copies.
// Guarded: a book cannot be removed while a copy is on loan, or once it has
// return history, because the DB cascades copies -> borrowings and would
// silently destroy the loan record. retired_books keeps book_id via SET NULL.
exports.deleteBook = async (req, res) => {
  let conn;
  try {
    const { id } = req.params;
    conn = await pool.getConnection();

    const ownerScope = adminOwnerScope(req.user, 'owner_admin_id');
    const [bookRows] = await conn.query(
      `SELECT * FROM books WHERE id = ? ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''}`,
      [id, ...ownerScope.params]
    );
    if (bookRows.length === 0) {
      return res.status(404).json({ success: false, message: 'Book not found' });
    }
    const book = bookRows[0];

    // A hard book that has never been borrowed is a plain catalogue mistake
    // and must be removable. Once it has ever been borrowed, its loan and
    // return rows are the audit trail that proves what was lent to whom, so
    // the record is kept and the copies are retired instead.
    const [borrowedEver] = await conn.query(
      `SELECT
         (SELECT COUNT(*) FROM book_copies WHERE book_id = ? AND status IN ('BORROWED','RETIRED')) AS copies_unavailable,
         (SELECT COUNT(*) FROM borrowings bo
            JOIN book_copies bc ON bc.id = bo.copy_id
            WHERE bc.book_id = ?) AS borrowing_records,
         (SELECT COUNT(*) FROM returns WHERE book_id = ?) AS return_records`,
      [id, id, id]
    );
    const { copies_unavailable: unavailable, borrowing_records: loans, return_records: returns } = borrowedEver[0];

    if (unavailable > 0 || loans > 0 || returns > 0) {
      const because = [];
      if (unavailable > 0) because.push(`${unavailable} cop${unavailable === 1 ? 'y is' : 'ies are'} borrowed or retired`);
      if (loans > 0) because.push(`${loans} borrowing record${loans === 1 ? '' : 's'}`);
      if (returns > 0) because.push(`${returns} return record${returns === 1 ? '' : 's'}`);
      return res.status(409).json({
        success: false,
        has_history: true,
        message: `Cannot delete "${book.title}" - it has been borrowed (${because.join(', ')}). `
          + 'Retire the copies instead so the lending history is kept.'
      });
    }

    await conn.beginTransaction();
    const [copies] = await conn.query('SELECT id FROM book_copies WHERE book_id = ?', [id]);
    const copyIds = copies.map((c) => c.id);
    if (copyIds.length) {
      await conn.query('DELETE FROM retired_books WHERE copy_id IN (?)', [copyIds]);
    }
    await conn.query('DELETE FROM book_copies WHERE book_id = ?', [id]);
    await conn.query(
      `DELETE FROM books WHERE id = ? ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''}`,
      [id, ...ownerScope.params]
    );
    await conn.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'BOOK_DELETED', 'BOOK', ?, ?)`,
      [req.user.id, id, `${book.title} - ${copies.length} cop${copies.length === 1 ? 'y' : 'ies'} deleted`]
    );
    await conn.commit();

    broadcastBooksChanged('books', { book_id: parseInt(id), action: 'deleted' });

    res.json({
      success: true,
      message: `"${book.title}" deleted (${copies.length} cop${copies.length === 1 ? 'y' : 'ies'})`
    });
  } catch (err) {
    try { if (conn) await conn.rollback(); } catch { /* connection already gone */ }
    if (err.code === 'ER_ROW_IS_REFERENCED_2') {
      return res.status(409).json({
        success: false,
        message: 'Cannot delete this book - it is referenced by other records.'
      });
    }
    console.error('Delete book error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  } finally {
    if (conn) conn.release();
  }
};

// List retired books
exports.listRetired = async (req, res) => {
  try {
    const search = String(req.query.search || '').trim();
    const parsedPage = parseInt(req.query.page, 10);
    const requestedPage = Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1;
    const parsedLimit = parseInt(req.query.limit, 10);
    const limit = Number.isFinite(parsedLimit) ? Math.min(Math.max(parsedLimit, 1), 100) : 100;
    const where = ["bc.status = 'RETIRED'"];
    const params = [];
    const ownerScope = adminOwnerScope(req.user, 'bk.owner_admin_id');
    if (ownerScope.clause) {
      where.push(ownerScope.clause);
      params.push(...ownerScope.params);
    }
    if (search) {
      where.push('(bk.title LIKE ? OR bk.author LIKE ? OR bk.isbn LIKE ? OR bc.copy_code LIKE ? OR rb.reason LIKE ?)');
      const like = `%${search}%`;
      params.push(like, like, like, like, like);
    }
    const whereClause = where.join(' AND ');
    const [[count]] = await pool.query(
      `SELECT COUNT(*) AS total
       FROM book_copies bc
       JOIN books bk ON bk.id = bc.book_id
       LEFT JOIN retired_books rb
         ON rb.id = (SELECT MAX(latest.id) FROM retired_books latest WHERE latest.copy_id = bc.id)
       WHERE ${whereClause}`,
      params
    );
    const total = Number(count?.total || 0);
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const page = Math.min(requestedPage, totalPages);
    const offset = (page - 1) * limit;
    const [rows] = await pool.query(
      `SELECT rb.id AS retirement_id, bk.id AS book_id, bc.id AS copy_id, bk.title, bk.author,
              bk.isbn, bk.category, bk.subject, bk.publisher, bk.publish_year, bk.cover_image,
              ${isConfirmedSuperAdmin(req.user)
                ? "bk.owner_admin_id, CONCAT(owner.first_name, ' ', owner.last_name) AS owner_admin_name, owner.role AS owner_admin_role,"
                : ''}
              bc.copy_code, bc.status AS copy_status, rb.reason, rb.notes, rb.retired_at,
              rb.retired_by, CONCAT(u.first_name, ' ', u.last_name) AS retired_by_name
       FROM book_copies bc
       JOIN books bk ON bk.id = bc.book_id
       LEFT JOIN retired_books rb
         ON rb.id = (SELECT MAX(latest.id) FROM retired_books latest WHERE latest.copy_id = bc.id)
       LEFT JOIN users u ON u.id = rb.retired_by
       ${isConfirmedSuperAdmin(req.user) ? 'LEFT JOIN users owner ON owner.id = bk.owner_admin_id' : ''}
       WHERE ${whereClause}
       ORDER BY rb.retired_at DESC, rb.id DESC, bk.title, bc.copy_code
       LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );
    res.json({ success: true, data: rows, pagination: { total, page, limit, totalPages } });
  } catch (err) {
    console.error('List retired error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

exports.restoreRetiredBook = async (req, res) => {
  let conn;
  let transactionStarted = false;
  try {
    const { id } = req.params;
    conn = await pool.getConnection();
    await conn.beginTransaction();
    transactionStarted = true;

    const ownerScope = adminOwnerScope(req.user, 'owner_admin_id');
    const [books] = await conn.query(
      `SELECT id, title FROM books WHERE id = ?
       ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''} FOR UPDATE`,
      [id, ...ownerScope.params]
    );
    if (!books.length) {
      await conn.rollback();
      transactionStarted = false;
      return res.status(404).json({ success: false, message: 'Book not found' });
    }
    const book = books[0];
    const [copies] = await conn.query(
      "SELECT id, status FROM book_copies WHERE book_id = ? AND status = 'RETIRED' FOR UPDATE",
      [id]
    );
    if (!copies.length) {
      await conn.rollback();
      transactionStarted = false;
      return res.status(409).json({ success: false, message: 'This book has no retired copies to restore.' });
    }

    const copyIds = copies.map((copy) => copy.id);
    const [activeLoans] = await conn.query(
      `SELECT copy_id FROM borrowings
       WHERE copy_id IN (?) AND status IN ('REQUESTED', 'BORROWED', 'OVERDUE')
       FOR UPDATE`,
      [copyIds]
    );
    if (activeLoans.length) {
      await conn.rollback();
      transactionStarted = false;
      return res.status(409).json({
        success: false,
        message: `Cannot restore "${book.title}" while one or more copies have an unresolved borrowing record.`
      });
    }

    await conn.query(
      `UPDATE book_copies SET status = 'AVAILABLE', retired_reason = NULL WHERE id IN (?) AND status = 'RETIRED'`,
      [copyIds]
    );
    const [[available]] = await conn.query(
      "SELECT COUNT(*) AS total FROM book_copies WHERE book_id = ? AND status = 'AVAILABLE'",
      [id]
    );
    await conn.query('UPDATE books SET available_copies = ? WHERE id = ?', [available.total, id]);
    await conn.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'BOOK_RESTORED', 'BOOK', ?, ?)`,
      [req.user.id, id, `${book.title} - ${copyIds.length} copy/copies restored; retirement history preserved`]
    );
    await conn.commit();
    transactionStarted = false;

    broadcastBooksChanged('books', { book_id: Number(id), action: 'restored' });
    return res.json({
      success: true,
      message: `"${book.title}" restored to the active catalogue. Retirement history has been preserved.`
    });
  } catch (err) {
    if (transactionStarted && conn) await conn.rollback();
    console.error('Restore retired book error:', err);
    return res.status(500).json({ success: false, message: 'Server error' });
  } finally {
    if (conn) conn.release();
  }
};

// Get book categories for filter
exports.getCategories = async (req, res) => {
  try {
    const ownerScope = adminOwnerScope(req.user, 'owner_admin_id');
    const [rows] = await pool.query(
      `SELECT DISTINCT category FROM books
       WHERE category IS NOT NULL AND category != ''
       ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''}
       ORDER BY category`,
      ownerScope.params
    );
    res.json({ success: true, data: rows.map(r => r.category) });
  } catch (err) {
    console.error('Get categories error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// Public catalog for the Welcome page — reachable WITHOUT a login so any
// visitor can browse the collection. Deliberately limited to catalog and
// availability data only: no prices, no loan history, no member info.
//
//   ?search=        free text over title / author / isbn / subject
//   ?category=      category code (CCB/NOV/REF/BIB) or exact category name
//   ?level=         grade level S1..S6
//   ?availability=  available | borrowed  (driven by real book_copies rows)
//   ?type=          all (default) | book | ebook
exports.publicCatalog = async (req, res) => {
  try {
    const { search = '', category = '', level = '', availability = '' } = req.query;
    const type = String(req.query.type || 'all').toLowerCase();
    if (!['all', 'book', 'ebook'].includes(type)) {
      return res.status(400).json({ success: false, message: 'type must be all, book, or ebook.' });
    }
    const parsedPage = parseInt(req.query.page, 10);
    const requestedPage = Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1;
    const parsedLimit = parseInt(req.query.limit, 10);
    const limit = Number.isFinite(parsedLimit) ? Math.min(Math.max(parsedLimit, 1), 100) : 48;
    const s = `%${String(search || '').trim()}%`;

    // Category buttons use the categories table codes (CCB, NOV, REF, BIB);
    // books store the category NAME. The code -> name translation used to be a
    // case-sensitive object lookup, so "?category=ccb" or "?category=ref" fell
    // through to the raw value and matched nothing at all. categoryMatchers
    // accepts the code OR the name, ignoring case and stray whitespace.
    const [catRows] = await pool.query('SELECT code, name FROM categories ORDER BY id');
    const catMatchers = category ? await categoryMatchers(category) : [];

    const bookWhere = [
      `(
        NOT EXISTS (SELECT 1 FROM book_copies retired_copy WHERE retired_copy.book_id = b.id)
        OR EXISTS (
          SELECT 1 FROM book_copies active_copy
          WHERE active_copy.book_id = b.id AND active_copy.status <> 'RETIRED'
        )
      )`
    ];
    const bookParams = [];
    if (search) {
      bookWhere.push('(b.title LIKE ? OR b.author LIKE ? OR b.isbn LIKE ? OR b.subject LIKE ?)');
      bookParams.push(s, s, s, s);
    }
    if (catMatchers.length) {
      bookWhere.push('LOWER(TRIM(b.category)) IN (?)');
      bookParams.push(catMatchers);
    }
    if (level) { bookWhere.push('b.grade_level = ?'); bookParams.push(String(level).toUpperCase()); }
    if (availability === 'available') {
      bookWhere.push("(SELECT COUNT(*) FROM book_copies bc WHERE bc.book_id = b.id AND bc.status = 'AVAILABLE') > 0");
    } else if (availability === 'borrowed') {
      bookWhere.push("(SELECT COUNT(*) FROM book_copies bc WHERE bc.book_id = b.id) > 0");
      bookWhere.push("(SELECT COUNT(*) FROM book_copies bc WHERE bc.book_id = b.id AND bc.status = 'AVAILABLE') = 0");
    }
    const bookWhereClause = bookWhere.length ? `WHERE ${bookWhere.join(' AND ')}` : '';

    const ebookWhere = [];
    const ebookParams = [];
    if (search) {
      ebookWhere.push('(e.title LIKE ? OR e.author LIKE ? OR e.isbn LIKE ? OR e.subject LIKE ?)');
      ebookParams.push(s, s, s, s);
    }
    if (catMatchers.length) {
      ebookWhere.push('LOWER(TRIM(e.section)) IN (?)');
      ebookParams.push(catMatchers);
    }
    if (level) { ebookWhere.push('e.grade_level = ?'); ebookParams.push(String(level).toUpperCase()); }
    const ebookWhereClause = ebookWhere.length ? `WHERE e.status = 'ACTIVE' AND ${ebookWhere.join(' AND ')}` : "WHERE e.status = 'ACTIVE'";

    const [[bookCount]] = type !== 'ebook'
      ? await pool.query(`SELECT COUNT(*) AS total FROM books b ${bookWhereClause}`, bookParams)
      : [[{ total: 0 }]];
    const [[ebookCount]] = type !== 'book'
      ? await pool.query(`SELECT COUNT(*) AS total FROM ebooks e ${ebookWhereClause}`, ebookParams)
      : [[{ total: 0 }]];
    const totalBooks = Number(bookCount?.total || 0);
    const totalEbooks = Number(ebookCount?.total || 0);
    const bookPages = Math.max(1, Math.ceil(totalBooks / limit));
    const ebookPages = Math.max(1, Math.ceil(totalEbooks / limit));
    const totalPages = type === 'book' ? bookPages
      : type === 'ebook' ? ebookPages
        : Math.max(bookPages, ebookPages);
    const page = Math.min(requestedPage, totalPages);
    const offset = (page - 1) * limit;

    const [books = []] = type !== 'ebook'
      ? await pool.query(
          `SELECT b.id, b.title, b.author, b.category, b.subject, b.grade_level,
                  b.publisher, b.publish_year, b.shelf_location, b.isbn, b.description, b.cover_image,
                  lg.name AS language,
                  (SELECT COUNT(*) FROM book_copies bc WHERE bc.book_id = b.id) AS total_copies,
                  (SELECT COUNT(*) FROM book_copies bc WHERE bc.book_id = b.id AND bc.status = 'AVAILABLE') AS available_copies
           FROM books b
           LEFT JOIN languages lg ON lg.id = b.language_id
           ${bookWhereClause}
           ORDER BY b.created_at DESC LIMIT ? OFFSET ?`,
          [...bookParams, limit, offset]
        )
      : [[]];
    const [ebooks = []] = type !== 'book'
      ? await pool.query(
          // publish_year is selected here too: the public catalog renders the same
          // title / author / year trio for e-books as it does for hard copies.
          `SELECT e.id, e.title, e.author, e.subject, e.section, e.grade_level,
                  e.cover_image, e.access_mode, e.format, e.publish_year
           FROM ebooks e ${ebookWhereClause}
           ORDER BY e.created_at DESC LIMIT ? OFFSET ?`,
          [...ebookParams, limit, offset]
        )
      : [[]];

    // Attach the real physical copies (code + status) to each book so the
    // View Details panel can show per-copy availability.
    const bookIds = books.map((b) => b.id);
    if (bookIds.length) {
      const [copyRows] = await pool.query(
        'SELECT id, book_id, copy_code, status FROM book_copies WHERE book_id IN (?)',
        [bookIds]
      );
      const byBook = {};
      copyRows.forEach((c) => { (byBook[c.book_id] = byBook[c.book_id] || []).push({ id: c.id, copy_code: c.copy_code, status: c.status }); });
      books.forEach((b) => { b.copies = byBook[b.id] || []; });
    }

    res.json({
      success: true,
      data: {
        books,
        ebooks,
        categories: catRows.map((c) => ({ code: c.code, name: c.name })),
        pagination: {
          page,
          limit,
          books: { total: totalBooks, totalPages: bookPages },
          ebooks: { total: totalEbooks, totalPages: ebookPages }
        }
      }
    });
  } catch (err) {
    console.error('Public catalog error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};
