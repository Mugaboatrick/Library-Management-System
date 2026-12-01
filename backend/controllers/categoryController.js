const { pool } = require('../config/db');
const { isConfirmedSuperAdmin } = require('../utils/userRoles');
const { adminOwnerId, adminOwnerScope } = require('../utils/dataOwnership');

const LEVELS = ['S1', 'S2', 'S3', 'S4', 'S5', 'S6'];

const categoryScope = (req) => adminOwnerScope(req.user, 'c.owner_admin_id');
const scopeWhere = (scope) => scope.clause ? `WHERE ${scope.clause}` : '';
const superAdminOwnerFields = (req) => isConfirmedSuperAdmin(req.user)
  ? `, CONCAT(owner.first_name, ' ', owner.last_name) AS owner_admin_name,
       owner.role AS owner_admin_role`
  : '';
const superAdminOwnerJoin = (req) => isConfirmedSuperAdmin(req.user)
  ? 'LEFT JOIN users owner ON owner.id = c.owner_admin_id'
  : '';
const parseSubjectLevel = (value) => {
  if (value === null || (typeof value === 'string' && value.trim().toUpperCase() === 'UNCLASSIFIED')) {
    return { valid: true, level: null };
  }
  if (typeof value !== 'string') return { valid: false, level: null };

  const level = value.trim().toUpperCase();
  return LEVELS.includes(level)
    ? { valid: true, level }
    : { valid: false, level: null };
};
const subjectLevelError = `Level must be one of: ${LEVELS.join(', ')}, or Unclassified`;

exports.listCategories = async (req, res) => {
  try {
    const scope = categoryScope(req);
    const [cats] = await pool.query(
      `SELECT c.*,
              (SELECT COUNT(*) FROM subjects s WHERE s.category_id = c.id) AS subject_count
              ${superAdminOwnerFields(req)}
       FROM categories c
       ${superAdminOwnerJoin(req)}
       ${scopeWhere(scope)}
       ORDER BY c.id`,
      scope.params
    );
    const [subs] = await pool.query(
      `SELECT s.*, c.name AS category_name, c.code AS category_code
       FROM subjects s JOIN categories c ON c.id = s.category_id
       ${scopeWhere(scope)}
       ORDER BY c.id, s.name, (s.level IS NULL), FIELD(s.level, 'S1','S2','S3','S4','S5','S6')`,
      scope.params
    );

    res.json({
      success: true,
      data: cats.map((cat) => ({
        ...cat,
        subjects: subs.filter((subject) => Number(subject.category_id) === Number(cat.id))
      }))
    });
  } catch (err) {
    console.error('List categories error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

exports.getCategoryList = async (req, res) => {
  try {
    const scope = categoryScope(req);
    const [rows] = await pool.query(
      `SELECT c.id, c.name, c.code, c.description, c.owner_admin_id
              ${superAdminOwnerFields(req)}
       FROM categories c
       ${superAdminOwnerJoin(req)}
       ${scopeWhere(scope)}
       ORDER BY c.id`,
      scope.params
    );
    res.json({ success: true, data: rows });
  } catch (err) {
    console.error('Get category list error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

exports.getSubjects = async (req, res) => {
  try {
    const { categoryId } = req.params;
    const scope = categoryScope(req);
    const [category] = await pool.query(
      `SELECT c.id FROM categories c
       WHERE c.id = ?${scope.clause ? ` AND ${scope.clause}` : ''}`,
      [categoryId, ...scope.params]
    );
    if (!category.length) return res.status(404).json({ success: false, message: 'Category not found' });

    const [rows] = await pool.query(
      `SELECT s.id, s.name, s.level
       FROM subjects s JOIN categories c ON c.id = s.category_id
       WHERE s.category_id = ?${scope.clause ? ` AND ${scope.clause}` : ''}
       ORDER BY s.name, (s.level IS NULL), FIELD(s.level, 'S1','S2','S3','S4','S5','S6')`,
      [categoryId, ...scope.params]
    );
    res.json({ success: true, data: rows });
  } catch (err) {
    console.error('Get subjects error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

exports.addCategory = async (req, res) => {
  try {
    const { name, code, description } = req.body;
    if (typeof name !== 'string' || !name.trim()) {
      return res.status(400).json({ success: false, message: 'Category name is required' });
    }
    if (typeof code !== 'string' || !code.trim()) {
      return res.status(400).json({ success: false, message: 'Category code is required' });
    }

    const [result] = await pool.query(
      'INSERT INTO categories (name, code, description, owner_admin_id) VALUES (?, ?, ?, ?)',
      [name.trim(), code.trim().toUpperCase(), description || null, adminOwnerId(req.user)]
    );

    await pool.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'CATEGORY_ADDED', 'CATEGORY', ?, ?)`,
      [req.user.id, result.insertId, name.trim()]
    );

    res.status(201).json({ success: true, message: 'Category added', id: result.insertId });
  } catch (err) {
    if (err && err.code === 'ER_DUP_ENTRY') {
      return res.status(400).json({ success: false, message: 'Category name or code already exists' });
    }
    console.error('Add category error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

exports.updateCategory = async (req, res) => {
  try {
    const { id } = req.params;
    const { name, code, description } = req.body;
    const scope = categoryScope(req);
    const [existing] = await pool.query(
      `SELECT c.id FROM categories c WHERE c.id = ?${scope.clause ? ` AND ${scope.clause}` : ''}`,
      [id, ...scope.params]
    );
    if (!existing.length) return res.status(404).json({ success: false, message: 'Category not found' });

    await pool.query(
      `UPDATE categories SET name = COALESCE(?, name), code = COALESCE(?, code),
       description = COALESCE(?, description)
       WHERE id = ?${scope.clause ? ` AND ${scope.clause}` : ''}`,
      [name && name.trim() || null, code && code.trim().toUpperCase() || null, description ?? null, id, ...scope.params]
    );

    await pool.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'CATEGORY_UPDATED', 'CATEGORY', ?, ?)`,
      [req.user.id, id, name || 'updated']
    );

    res.json({ success: true, message: 'Category updated' });
  } catch (err) {
    if (err && err.code === 'ER_DUP_ENTRY') {
      return res.status(400).json({ success: false, message: 'Category name or code already exists' });
    }
    console.error('Update category error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

exports.deleteCategory = async (req, res) => {
  try {
    const { id } = req.params;
    const scope = categoryScope(req);
    const [existing] = await pool.query(
      `SELECT c.id, c.name FROM categories c
       WHERE c.id = ?${scope.clause ? ` AND ${scope.clause}` : ''}`,
      [id, ...scope.params]
    );
    if (!existing.length) return res.status(404).json({ success: false, message: 'Category not found' });

    await pool.query(
      `DELETE FROM categories WHERE id = ?${scope.clause ? ` AND ${scope.clause.replace('c.', '')}` : ''}`,
      [id, ...scope.params]
    );

    await pool.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'CATEGORY_DELETED', 'CATEGORY', ?, ?)`,
      [req.user.id, id, existing[0].name]
    );

    res.json({ success: true, message: 'Category deleted' });
  } catch (err) {
    console.error('Delete category error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

exports.addSubject = async (req, res) => {
  let subjectName = '';
  try {
    const { categoryId } = req.params;
    const { name, level } = req.body;
    subjectName = typeof name === 'string' ? name.trim() : '';

    if (!subjectName) {
      return res.status(400).json({ success: false, message: 'Subject name is required' });
    }
    if (!Object.prototype.hasOwnProperty.call(req.body, 'level')) {
      return res.status(400).json({ success: false, message: subjectLevelError });
    }
    const parsedLevel = parseSubjectLevel(level);
    if (!parsedLevel.valid) return res.status(400).json({ success: false, message: subjectLevelError });

    const scope = categoryScope(req);
    const [cat] = await pool.query(
      `SELECT c.id, c.name FROM categories c
       WHERE c.id = ?${scope.clause ? ` AND ${scope.clause}` : ''}`,
      [categoryId, ...scope.params]
    );
    if (!cat.length) return res.status(404).json({ success: false, message: 'Category not found' });

    if (parsedLevel.level === null) {
      const [duplicate] = await pool.query(
        `SELECT s.id FROM subjects s JOIN categories c ON c.id = s.category_id
         WHERE s.category_id = ? AND s.name = ? AND s.level IS NULL${scope.clause ? ` AND ${scope.clause}` : ''}`,
        [categoryId, subjectName, ...scope.params]
      );
      if (duplicate.length) {
        return res.status(400).json({ success: false, message: `Subject "${subjectName}" already exists as Unclassified` });
      }
    }

    await pool.query(
      'INSERT INTO subjects (category_id, name, level) VALUES (?, ?, ?)',
      [categoryId, subjectName, parsedLevel.level]
    );

    await pool.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'SUBJECT_ADDED', 'SUBJECT', ?, ?)`,
      [req.user.id, categoryId, `${subjectName} (${parsedLevel.level || 'Unclassified'}) - ${cat[0].name}`]
    );

    res.status(201).json({ success: true, message: 'Subject added' });
  } catch (err) {
    if (err && err.code === 'ER_DUP_ENTRY') {
      return res.status(400).json({ success: false, message: `Subject "${subjectName}" already exists at this level` });
    }
    console.error('Add subject error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

exports.updateSubject = async (req, res) => {
  try {
    const { categoryId, subjectId } = req.params;
    const { name, level } = req.body;
    const hasLevel = Object.prototype.hasOwnProperty.call(req.body, 'level');
    const parsedLevel = hasLevel ? parseSubjectLevel(level) : null;
    if (hasLevel && !parsedLevel.valid) {
      return res.status(400).json({ success: false, message: subjectLevelError });
    }

    const scope = categoryScope(req);
    const [existing] = await pool.query(
      `SELECT s.id, s.name FROM subjects s JOIN categories c ON c.id = s.category_id
       WHERE s.id = ? AND s.category_id = ?${scope.clause ? ` AND ${scope.clause}` : ''}`,
      [subjectId, categoryId, ...scope.params]
    );
    if (!existing.length) return res.status(404).json({ success: false, message: 'Subject not found' });

    const subjectName = typeof name === 'string' && name.trim() ? name.trim() : existing[0].name;
    if (hasLevel && parsedLevel.level === null) {
      const [duplicate] = await pool.query(
        `SELECT s.id FROM subjects s JOIN categories c ON c.id = s.category_id
         WHERE s.category_id = ? AND s.name = ? AND s.level IS NULL AND s.id <> ?${scope.clause ? ` AND ${scope.clause}` : ''}`,
        [categoryId, subjectName, subjectId, ...scope.params]
      );
      if (duplicate.length) {
        return res.status(400).json({ success: false, message: `Subject "${subjectName}" already exists as Unclassified` });
      }
    }

    const assignments = ['s.name = COALESCE(?, s.name)'];
    const updateParams = [typeof name === 'string' && name.trim() ? name.trim() : null];
    if (hasLevel) {
      assignments.push('s.level = ?');
      updateParams.push(parsedLevel.level);
    }
    await pool.query(
      `UPDATE subjects s JOIN categories c ON c.id = s.category_id
       SET ${assignments.join(', ')}
       WHERE s.id = ? AND s.category_id = ?${scope.clause ? ` AND ${scope.clause}` : ''}`,
      [...updateParams, subjectId, categoryId, ...scope.params]
    );

    await pool.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'SUBJECT_UPDATED', 'SUBJECT', ?, ?)`,
      [req.user.id, subjectId, name || 'updated']
    );

    res.json({ success: true, message: 'Subject updated' });
  } catch (err) {
    if (err && err.code === 'ER_DUP_ENTRY') {
      return res.status(400).json({ success: false, message: 'A subject with this name and level already exists' });
    }
    console.error('Update subject error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

exports.deleteSubject = async (req, res) => {
  try {
    const { categoryId, subjectId } = req.params;
    const scope = categoryScope(req);
    const [existing] = await pool.query(
      `SELECT s.id, s.name, s.level FROM subjects s
       JOIN categories c ON c.id = s.category_id
       WHERE s.id = ? AND s.category_id = ?${scope.clause ? ` AND ${scope.clause}` : ''}`,
      [subjectId, categoryId, ...scope.params]
    );
    if (!existing.length) return res.status(404).json({ success: false, message: 'Subject not found' });

    await pool.query(
      `DELETE s FROM subjects s JOIN categories c ON c.id = s.category_id
       WHERE s.id = ? AND s.category_id = ?${scope.clause ? ` AND ${scope.clause}` : ''}`,
      [subjectId, categoryId, ...scope.params]
    );

    await pool.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'SUBJECT_DELETED', 'SUBJECT', ?, ?)`,
      [req.user.id, subjectId, `${existing[0].name} (${existing[0].level || 'Unclassified'})`]
    );

    res.json({ success: true, message: 'Subject deleted' });
  } catch (err) {
    console.error('Delete subject error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};
