const { pool } = require('../config/db');

const normalizeName = (value) => String(value ?? '').trim().replace(/\s+/g, ' ');
const normalizeCode = (value) => String(value ?? '').trim().toUpperCase().replace(/\s+/g, '');

const parseActive = (value, fallback = 1) => {
  if (value === undefined || value === null || value === '') return fallback;
  if (value === true || value === 1 || value === '1' || value === 'true') return 1;
  if (value === false || value === 0 || value === '0' || value === 'false') return 0;
  return null;
};

// Validate and normalize one language payload. Returns { error } or the
// normalized values ready for insert/update.
const validateLanguage = (body, { existingId = null } = {}) => {
  const id = existingId === null ? null : Number(existingId);
  const name = normalizeName(body?.name);
  const code = normalizeCode(body?.code);
  const description = String(body?.description ?? '').trim();
  const isActive = parseActive(body?.is_active, 1);

  if (!name) return { error: 'Language name is required.' };
  if (name.length > 100) return { error: 'Language name must be 100 characters or fewer.' };
  if (code && code.length > 20) return { error: 'Language code must be 20 characters or fewer.' };
  if (description.length > 255) return { error: 'Description must be 255 characters or fewer.' };
  if (isActive === null) return { error: 'Status must be Active or Inactive.' };

  return { id, name, code: code || null, description: description || null, isActive };
};

const findDuplicate = async (connection, { name, code, id }) => {
  const [nameRows] = await connection.query(
    `SELECT id, name FROM languages WHERE LOWER(TRIM(name)) = LOWER(?) AND id <> ? LIMIT 1`,
    [name, id || 0]
  );
  if (nameRows.length) return { field: 'name', message: `A language named "${name}" already exists.` };

  if (code) {
    const [codeRows] = await connection.query(
      `SELECT id, code FROM languages WHERE LOWER(TRIM(code)) = LOWER(?) AND id <> ? LIMIT 1`,
      [code, id || 0]
    );
    if (codeRows.length) return { field: 'code', message: `A language with code "${code}" already exists.` };
  }
  return null;
};

// Full list for Categories & Subjects → Languages, including how many books
// currently use each language so the UI can explain why deletion is blocked.
exports.listLanguages = async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT l.*,
              (SELECT COUNT(*) FROM books b WHERE b.language_id = l.id) AS book_count
       FROM languages l
       ORDER BY l.is_active DESC, l.name ASC`
    );
    res.json({ success: true, data: rows });
  } catch (err) {
    console.error('List languages error:', err);
    res.status(500).json({ success: false, message: 'Unable to load languages.' });
  }
};

// Active languages only, for the Add New Book / Edit Book dropdown.
exports.listActiveLanguages = async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT id, name, code, description
       FROM languages
       WHERE is_active = 1
       ORDER BY name ASC`
    );
    res.json({ success: true, data: rows });
  } catch (err) {
    console.error('List active languages error:', err);
    res.status(500).json({ success: false, message: 'Unable to load active languages.' });
  }
};

exports.addLanguage = async (req, res) => {
  try {
    const validated = validateLanguage(req.body);
    if (validated.error) {
      return res.status(400).json({ success: false, message: validated.error });
    }

    const duplicate = await findDuplicate(pool, validated);
    if (duplicate) {
      return res.status(409).json({ success: false, message: duplicate.message, field: duplicate.field });
    }

    const [result] = await pool.query(
      `INSERT INTO languages (name, code, description, is_active) VALUES (?, ?, ?, ?)`,
      [validated.name, validated.code, validated.description, validated.isActive]
    );
    const [rows] = await pool.query('SELECT * FROM languages WHERE id = ?', [result.insertId]);
    res.status(201).json({
      success: true,
      message: 'Language added successfully.',
      data: { ...rows[0], book_count: 0 }
    });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ success: false, message: 'That language name or code is already in use.' });
    }
    console.error('Add language error:', err);
    res.status(500).json({ success: false, message: 'Unable to add the language.' });
  }
};

exports.updateLanguage = async (req, res) => {
  try {
    const { id } = req.params;
    if (!/^[1-9]\d*$/.test(String(id))) {
      return res.status(404).json({ success: false, message: 'Language not found.' });
    }

    const [existingRows] = await pool.query('SELECT * FROM languages WHERE id = ?', [id]);
    if (!existingRows.length) {
      return res.status(404).json({ success: false, message: 'Language not found.' });
    }
    const existing = existingRows[0];

    // Partial updates are supported by the shared manager (for example a
    // status toggle), so fall back to the stored values for omitted fields.
    const payload = {
      name: req.body?.name !== undefined ? req.body.name : existing.name,
      code: req.body?.code !== undefined ? req.body.code : existing.code,
      description: req.body?.description !== undefined ? req.body.description : existing.description,
      is_active: req.body?.is_active !== undefined ? req.body.is_active : existing.is_active
    };
    const validated = validateLanguage(payload, { existingId: id });
    if (validated.error) {
      return res.status(400).json({ success: false, message: validated.error });
    }

    const duplicate = await findDuplicate(pool, validated);
    if (duplicate) {
      return res.status(409).json({ success: false, message: duplicate.message, field: duplicate.field });
    }

    await pool.query(
      `UPDATE languages SET name = ?, code = ?, description = ?, is_active = ? WHERE id = ?`,
      [validated.name, validated.code, validated.description, validated.isActive, id]
    );
    const [rows] = await pool.query(
      `SELECT l.*, (SELECT COUNT(*) FROM books b WHERE b.language_id = l.id) AS book_count
       FROM languages l WHERE l.id = ?`,
      [id]
    );
    res.json({ success: true, message: 'Language updated successfully.', data: rows[0] });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ success: false, message: 'That language name or code is already in use.' });
    }
    console.error('Update language error:', err);
    res.status(500).json({ success: false, message: 'Unable to update the language.' });
  }
};

exports.deleteLanguage = async (req, res) => {
  try {
    const { id } = req.params;
    if (!/^[1-9]\d*$/.test(String(id))) {
      return res.status(404).json({ success: false, message: 'Language not found.' });
    }

    const [rows] = await pool.query(
      `SELECT l.*, (SELECT COUNT(*) FROM books b WHERE b.language_id = l.id) AS book_count
       FROM languages l WHERE l.id = ?`,
      [id]
    );
    if (!rows.length) {
      return res.status(404).json({ success: false, message: 'Language not found.' });
    }
    if (Number(rows[0].book_count) > 0) {
      return res.status(409).json({
        success: false,
        message: `"${rows[0].name}" is assigned to ${rows[0].book_count} book(s) and cannot be deleted. Deactivate it instead to keep those records valid.`,
        book_count: Number(rows[0].book_count)
      });
    }

    await pool.query('DELETE FROM languages WHERE id = ?', [id]);
    res.json({ success: true, message: 'Language deleted successfully.' });
  } catch (err) {
    if (err.code === 'ER_ROW_IS_REFERENCED_2') {
      return res.status(409).json({
        success: false,
        message: 'This language is assigned to existing books and cannot be deleted. Deactivate it instead.'
      });
    }
    console.error('Delete language error:', err);
    res.status(500).json({ success: false, message: 'Unable to delete the language.' });
  }
};
