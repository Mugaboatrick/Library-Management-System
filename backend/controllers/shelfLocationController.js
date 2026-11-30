const { pool } = require('../config/db');
const { isConfirmedSuperAdmin } = require('../utils/userRoles');
const { adminOwnerId, adminOwnerScope } = require('../utils/dataOwnership');

const normalizeText = (value) => typeof value === 'string' ? value.trim() : '';
const shelfScope = (req) => adminOwnerScope(req.user, 'sl.owner_admin_id');
const bookScope = (req) => adminOwnerScope(req.user, 'b.owner_admin_id');
const ownerSelect = (req) => isConfirmedSuperAdmin(req.user)
  ? `, CONCAT(owner.first_name, ' ', owner.last_name) AS owner_admin_name,
       owner.role AS owner_admin_role`
  : '';
const ownerJoin = (req) => isConfirmedSuperAdmin(req.user)
  ? 'LEFT JOIN users owner ON owner.id = sl.owner_admin_id'
  : '';

exports.listShelfLocations = async (req, res) => {
  try {
    const scope = shelfScope(req);
    const usedByOwner = bookScope(req);
    const [rows] = await pool.query(
      `SELECT sl.id, sl.name, sl.code, sl.description, sl.is_active, sl.created_at, sl.updated_at,
              sl.owner_admin_id,
              (SELECT COUNT(*) FROM books b WHERE b.shelf_location_id = sl.id${usedByOwner.clause ? ` AND ${usedByOwner.clause}` : ''}) AS assigned_book_count
              ${ownerSelect(req)}
       FROM shelf_locations sl
       ${ownerJoin(req)}
       WHERE 1 = 1${scope.clause ? ` AND ${scope.clause}` : ''}
       ORDER BY sl.name, sl.code`
      , [...usedByOwner.params, ...scope.params]
    );
    res.json({ success: true, data: rows });
  } catch (error) {
    console.error('List shelf locations error:', error);
    res.status(500).json({ success: false, message: 'Unable to load shelf locations.' });
  }
};

exports.createShelfLocation = async (req, res) => {
  const name = normalizeText(req.body.name);
  const code = normalizeText(req.body.code).toUpperCase();
  const description = normalizeText(req.body.description);

  if (!name || name.length > 100) {
    return res.status(400).json({ success: false, message: 'Shelf name is required and must be 100 characters or fewer.' });
  }
  if (!code || code.length > 50) {
    return res.status(400).json({ success: false, message: 'Shelf code is required and must be 50 characters or fewer.' });
  }
  if (description.length > 255) {
    return res.status(400).json({ success: false, message: 'Description must be 255 characters or fewer.' });
  }
  if (req.body.is_active !== undefined && ![true, false, 1, 0].includes(req.body.is_active)) {
    return res.status(400).json({ success: false, message: 'Shelf status must be active or inactive.' });
  }

  try {
    const [result] = await pool.query(
      'INSERT INTO shelf_locations (name, code, description, is_active, owner_admin_id) VALUES (?, ?, ?, ?, ?)',
      [name, code, description || null, req.body.is_active === false || req.body.is_active === 0 ? 0 : 1, adminOwnerId(req.user)]
    );
    res.status(201).json({ success: true, message: 'Shelf location created.', id: result.insertId });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ success: false, message: 'A shelf location with that name or code already exists.' });
    }
    console.error('Create shelf location error:', error);
    res.status(500).json({ success: false, message: 'Unable to create shelf location.' });
  }
};

exports.updateShelfLocation = async (req, res) => {
  const { id } = req.params;
  const { name, code, description, is_active: isActive } = req.body;

  if (!/^[1-9]\d*$/.test(String(id))) {
    return res.status(404).json({ success: false, message: 'Shelf location not found.' });
  }

  const nextName = name === undefined ? undefined : normalizeText(name);
  const nextCode = code === undefined ? undefined : normalizeText(code).toUpperCase();
  const nextDescription = description === undefined ? undefined : normalizeText(description);

  if (nextName !== undefined && (!nextName || nextName.length > 100)) {
    return res.status(400).json({ success: false, message: 'Shelf name is required and must be 100 characters or fewer.' });
  }
  if (nextCode !== undefined && (!nextCode || nextCode.length > 50)) {
    return res.status(400).json({ success: false, message: 'Shelf code is required and must be 50 characters or fewer.' });
  }
  if (nextDescription !== undefined && nextDescription.length > 255) {
    return res.status(400).json({ success: false, message: 'Description must be 255 characters or fewer.' });
  }
  if (isActive !== undefined && ![true, false, 1, 0].includes(isActive)) {
    return res.status(400).json({ success: false, message: 'Shelf status must be active or inactive.' });
  }

  try {
    const scope = shelfScope(req);
    const [existing] = await pool.query(
      `SELECT sl.id FROM shelf_locations sl
       WHERE sl.id = ?${scope.clause ? ` AND ${scope.clause}` : ''}`,
      [id, ...scope.params]
    );
    if (!existing.length) return res.status(404).json({ success: false, message: 'Shelf location not found.' });

    await pool.query(
      `UPDATE shelf_locations
       SET name = COALESCE(?, name),
           code = COALESCE(?, code),
           description = CASE WHEN ? = 1 THEN ? ELSE description END,
           is_active = COALESCE(?, is_active)
       WHERE id = ?${scope.clause ? ` AND ${scope.clause.replace('sl.', '')}` : ''}`,
      [
        nextName ?? null,
        nextCode ?? null,
        nextDescription === undefined ? 0 : 1,
        nextDescription || null,
        isActive === undefined ? null : (isActive === true || isActive === 1 ? 1 : 0),
        id,
        ...scope.params
      ]
    );
    res.json({ success: true, message: 'Shelf location updated.' });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ success: false, message: 'A shelf location with that name or code already exists.' });
    }
    console.error('Update shelf location error:', error);
    res.status(500).json({ success: false, message: 'Unable to update shelf location.' });
  }
};

exports.deleteShelfLocation = async (req, res) => {
  const { id } = req.params;
  if (!/^[1-9]\d*$/.test(String(id))) {
    return res.status(404).json({ success: false, message: 'Shelf location not found.' });
  }

  try {
    const scope = shelfScope(req);
    const usedByOwner = bookScope(req);
    const [locations] = await pool.query(
      `SELECT sl.id FROM shelf_locations sl
       WHERE sl.id = ?${scope.clause ? ` AND ${scope.clause}` : ''}`,
      [id, ...scope.params]
    );
    if (!locations.length) return res.status(404).json({ success: false, message: 'Shelf location not found.' });

    const [[usage]] = await pool.query(
      `SELECT COUNT(*) AS assigned_book_count FROM books b
       WHERE b.shelf_location_id = ?${usedByOwner.clause ? ` AND ${usedByOwner.clause}` : ''}`,
      [id, ...usedByOwner.params]
    );
    if (Number(usage.assigned_book_count) > 0) {
      return res.status(409).json({
        success: false,
        message: 'This shelf location is assigned to books. Reassign those books before deleting the location.'
      });
    }

    await pool.query(
      `DELETE FROM shelf_locations WHERE id = ?${scope.clause ? ` AND ${scope.clause.replace('sl.', '')}` : ''}`,
      [id, ...scope.params]
    );
    res.json({ success: true, message: 'Shelf location deleted.' });
  } catch (error) {
    if (error.code === 'ER_ROW_IS_REFERENCED_2' || error.code === 'ER_NO_REFERENCED_ROW_2') {
      return res.status(409).json({
        success: false,
        message: 'This shelf location is assigned to books. Reassign those books before deleting the location.'
      });
    }
    console.error('Delete shelf location error:', error);
    res.status(500).json({ success: false, message: 'Unable to delete shelf location.' });
  }
};
