const { pool } = require('../config/db');
const { adminOwnerId, adminOwnerScope } = require('../utils/dataOwnership');
const { isConfirmedSuperAdmin } = require('../utils/userRoles');

const ownerScope = (req, ownerColumn) => adminOwnerScope(req.user, ownerColumn);
const ownerSelect = (req) => isConfirmedSuperAdmin(req.user)
  ? `, CONCAT(owner.first_name, ' ', owner.last_name) AS owner_admin_name,
       owner.role AS owner_admin_role`
  : '';
const ownerJoin = (req, ownerColumn) => isConfirmedSuperAdmin(req.user)
  ? `LEFT JOIN users owner ON owner.id = ${ownerColumn}`
  : '';
const sameOwner = (first, second) => (
  first == null ? second == null : second != null && Number(first) === Number(second)
);

const getAssignedStudentCount = async (column, id, ownerId, db = pool) => {
  const [rows] = await db.query(
    `SELECT COUNT(DISTINCT assigned.user_id) AS cnt
     FROM (
       SELECT assignment.user_id
       FROM student_educational_assignment assignment
       JOIN users assigned_user ON assigned_user.id = assignment.user_id
       WHERE assignment.${column} = ? AND assigned_user.owner_admin_id <=> ?
       UNION ALL
       SELECT id AS user_id FROM users WHERE ${column} = ? AND owner_admin_id <=> ?
     ) assigned`,
    [id, ownerId, id, ownerId]
  );
  return Number(rows[0]?.cnt || 0);
};

/* ============================================================
   Educational Categories
   ============================================================ */

exports.listEducationalCategories = async (req, res) => {
  try {
    const scope = ownerScope(req, 'ec.owner_admin_id');
    const [rows] = await pool.query(
      `SELECT ec.id, ec.name, ec.pathway, ec.description, ec.created_at, ec.owner_admin_id
              ${ownerSelect(req)},
              (SELECT COUNT(*) FROM users u
               WHERE u.role = 'STUDENT' AND u.status <> 'GRADUATED'
                 AND u.educational_category_id = ec.id
                 AND u.owner_admin_id <=> ec.owner_admin_id) AS student_count
       FROM educational_categories ec
       ${ownerJoin(req, 'ec.owner_admin_id')}
       ${scope.clause ? `WHERE ${scope.clause}` : ''}
       ORDER BY ec.id`,
      scope.params
    );
    res.json({ success: true, data: rows });
  } catch (err) {
    console.error('List educational categories error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

exports.addEducationalCategory = async (req, res) => {
  try {
    const { name, pathway, description } = req.body;
    const ownerId = adminOwnerId(req.user);

    if (!ownerId) {
      return res.status(403).json({ success: false, message: 'Administrator ownership is required' });
    }

    if (!name || !name.trim()) {
      return res.status(400).json({ success: false, message: 'Category name is required' });
    }
    if (!pathway || !['SECONDARY', 'VOCATIONAL'].includes(pathway)) {
      return res.status(400).json({ success: false, message: 'Pathway must be SECONDARY or VOCATIONAL' });
    }

    const [existing] = await pool.query(
      'SELECT id FROM educational_categories WHERE name = ? AND owner_admin_id = ?',
      [name.trim(), ownerId]
    );
    if (existing.length > 0) {
      return res.status(400).json({ success: false, message: 'Category name already exists' });
    }

    const [result] = await pool.query(
      `INSERT INTO educational_categories (name, pathway, description, owner_admin_id)
       VALUES (?, ?, ?, ?)`,
      [name.trim(), pathway, description || null, ownerId]
    );

    await pool.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'EDUCATION_CATEGORY_ADDED', 'EDUCATIONAL_CATEGORY', ?, ?)`,
      [req.user.id, result.insertId, name.trim()]
    );

    res.status(201).json({ success: true, message: 'Educational category added', id: result.insertId });
  } catch (err) {
    console.error('Add educational category error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

exports.updateEducationalCategory = async (req, res) => {
  try {
    const { id } = req.params;
    const { name, pathway, description } = req.body;
    const scope = ownerScope(req, 'owner_admin_id');

    const [exist] = await pool.query(
      `SELECT id, name, pathway, owner_admin_id
       FROM educational_categories WHERE id = ? ${scope.clause ? `AND ${scope.clause}` : ''}`,
      [id, ...scope.params]
    );
    if (exist.length === 0) {
      return res.status(404).json({ success: false, message: 'Educational category not found' });
    }

    if (name && name.trim()) {
      const [duplicate] = await pool.query(
        `SELECT id FROM educational_categories
         WHERE name = ? AND id <> ? AND owner_admin_id <=> ?`,
        [name.trim(), id, exist[0].owner_admin_id]
      );
      if (duplicate.length > 0) {
        return res.status(409).json({ success: false, message: 'Category name already exists for this administrator' });
      }
    }

    if (pathway && !['SECONDARY', 'VOCATIONAL'].includes(pathway)) {
      return res.status(400).json({ success: false, message: 'Pathway must be SECONDARY or VOCATIONAL' });
    }

    // A pathway change would leave its classes/levels pointing at the wrong
    // kind of category and strand student assignments, so refuse it while any
    // structure or student still depends on this category.
    if (pathway) {
      if (exist[0].pathway !== pathway) {
        const [classCount] = await pool.query(
          `SELECT COUNT(*) AS cnt FROM secondary_classes
           WHERE educational_category_id = ? AND owner_admin_id <=> ?`,
          [id, exist[0].owner_admin_id]
        );
        const [levelCount] = await pool.query(
          `SELECT COUNT(*) AS cnt FROM vocational_levels
           WHERE educational_category_id = ? AND owner_admin_id <=> ?`,
          [id, exist[0].owner_admin_id]
        );
        const assignedCount = await getAssignedStudentCount('educational_category_id', id, exist[0].owner_admin_id);
        if (classCount[0].cnt || levelCount[0].cnt || assignedCount) {
          return res.status(400).json({
            success: false,
            message: 'Cannot change the pathway while classes, levels or student assignments still reference this category'
          });
        }
      }
    }

    await pool.query(
      `UPDATE educational_categories
       SET name = COALESCE(?, name),
           pathway = COALESCE(?, pathway),
           description = COALESCE(?, description)
       WHERE id = ? ${scope.clause ? `AND ${scope.clause}` : ''}`,
      [name && name.trim() || null, pathway, description ?? null, id, ...scope.params]
    );

    await pool.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'EDUCATION_CATEGORY_UPDATED', 'EDUCATIONAL_CATEGORY', ?, ?)`,
      [req.user.id, id, name || 'updated']
    );

    res.json({ success: true, message: 'Educational category updated' });
  } catch (err) {
    console.error('Update educational category error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

exports.deleteEducationalCategory = async (req, res) => {
  try {
    const { id } = req.params;
    const scope = ownerScope(req, 'owner_admin_id');

    const [exist] = await pool.query(
      `SELECT id, name, owner_admin_id FROM educational_categories
       WHERE id = ? ${scope.clause ? `AND ${scope.clause}` : ''}`,
      [id, ...scope.params]
    );
    if (exist.length === 0) {
      return res.status(404).json({ success: false, message: 'Educational category not found' });
    }

    const [classCount] = await pool.query(
      `SELECT COUNT(*) AS cnt FROM secondary_classes
       WHERE educational_category_id = ? AND owner_admin_id <=> ?`,
      [id, exist[0].owner_admin_id]
    );
    const [levelCount] = await pool.query(
      `SELECT COUNT(*) AS cnt FROM vocational_levels
       WHERE educational_category_id = ? AND owner_admin_id <=> ?`,
      [id, exist[0].owner_admin_id]
    );
    if (Number(classCount[0].cnt) + Number(levelCount[0].cnt) > 0) {
      return res.status(400).json({
        success: false,
        message: 'Cannot delete: remove the category classes or levels first'
      });
    }

    const assignedCount = await getAssignedStudentCount('educational_category_id', id, exist[0].owner_admin_id);
    if (assignedCount > 0) {
      return res.status(400).json({
        success: false,
        message: `Cannot delete: ${assignedCount} student(s) are assigned to this category`
      });
    }

    await pool.query(
      `DELETE FROM educational_categories WHERE id = ?
       ${scope.clause ? `AND ${scope.clause}` : ''}`,
      [id, ...scope.params]
    );

    await pool.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'EDUCATION_CATEGORY_DELETED', 'EDUCATIONAL_CATEGORY', ?, ?)`,
      [req.user.id, id, exist[0].name]
    );

    res.json({ success: true, message: 'Educational category deleted' });
  } catch (err) {
    console.error('Delete educational category error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

/* ============================================================
   Secondary Classes
   ============================================================ */

exports.listSecondaryClasses = async (req, res) => {
  try {
    const scope = ownerScope(req, 'sc.owner_admin_id');
    const categoryId = req.query.educational_category_id;
    if (categoryId !== undefined && !/^[1-9]\d*$/.test(String(categoryId))) {
      return res.status(400).json({ success: false, message: 'Invalid education category ID.' });
    }
    const filters = [];
    const params = [];
    if (scope.clause) {
      filters.push(scope.clause);
      params.push(...scope.params);
    }
    if (categoryId !== undefined) {
      filters.push('sc.educational_category_id = ?');
      params.push(Number(categoryId));
    }
    const [rows] = await pool.query(
      `SELECT sc.id, sc.educational_category_id, sc.name, sc.description, ec.name AS category_name,
              sc.owner_admin_id${ownerSelect(req)},
              (SELECT COUNT(*) FROM users u
               WHERE u.role = 'STUDENT' AND u.status <> 'GRADUATED'
                 AND u.secondary_class_id = sc.id
                 AND u.owner_admin_id <=> sc.owner_admin_id) AS student_count
       FROM secondary_classes sc
       JOIN educational_categories ec
         ON sc.educational_category_id = ec.id
        AND ec.owner_admin_id <=> sc.owner_admin_id
        ${ownerJoin(req, 'sc.owner_admin_id')}
       ${filters.length ? `WHERE ${filters.join(' AND ')}` : ''}
       ORDER BY sc.name`,
      params
    );
    res.json({ success: true, data: rows });
  } catch (err) {
    console.error('List secondary classes error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

exports.addSecondaryClass = async (req, res) => {
  try {
    const { educational_category_id, name, description } = req.body;
    const className = typeof name === 'string' ? name.trim() : '';
    const ownerId = adminOwnerId(req.user);

    if (!ownerId) {
      return res.status(403).json({ success: false, message: 'Administrator ownership is required' });
    }

    if (!educational_category_id) {
      return res.status(400).json({ success: false, message: 'Educational category is required' });
    }
    if (!className) {
      return res.status(400).json({ success: false, message: 'Class name is required' });
    }
    if (className.length > 100) {
      return res.status(400).json({ success: false, message: 'Class name must be 100 characters or fewer' });
    }

    const [cat] = await pool.query(
      'SELECT id, pathway, owner_admin_id FROM educational_categories WHERE id = ?',
      [educational_category_id]
    );
    if (cat.length === 0) {
      return res.status(404).json({ success: false, message: 'Educational category not found' });
    }
    const superAdmin = isConfirmedSuperAdmin(req.user);
    if (!superAdmin && !sameOwner(cat[0].owner_admin_id, ownerId)) {
      return res.status(404).json({ success: false, message: 'Educational category not found' });
    }
    if (cat[0].pathway !== 'SECONDARY') {
      return res.status(400).json({ success: false, message: 'Secondary classes only belong to Secondary Education category' });
    }
    const classOwnerId = superAdmin ? cat[0].owner_admin_id : ownerId;

    const [existing] = await pool.query(
      'SELECT id FROM secondary_classes WHERE educational_category_id = ? AND name = ?',
      [educational_category_id, className]
    );
    if (existing.length > 0) {
      return res.status(400).json({ success: false, message: 'Class name already exists' });
    }

    const [result] = await pool.query(
      `INSERT INTO secondary_classes (educational_category_id, name, description, owner_admin_id)
       VALUES (?, ?, ?, ?)`,
      [educational_category_id, className, description || null, classOwnerId]
    );

    await pool.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'SECONDARY_CLASS_ADDED', 'SECONDARY_CLASS', ?, ?)`,
      [req.user.id, result.insertId, className]
    );

    res.status(201).json({ success: true, message: 'Secondary class added', id: result.insertId });
  } catch (err) {
    console.error('Add secondary class error:', err);
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ success: false, message: 'A class with this name already exists' });
    }
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

exports.updateSecondaryClass = async (req, res) => {
  try {
    const { id } = req.params;
    const { educational_category_id, name, description } = req.body;
    const className = typeof name === 'string' ? name.trim() : '';
    const scope = ownerScope(req, 'owner_admin_id');

    if (className.length > 100) {
      return res.status(400).json({ success: false, message: 'Class name must be 100 characters or fewer' });
    }

    const [exist] = await pool.query(
      `SELECT id, educational_category_id, owner_admin_id
       FROM secondary_classes WHERE id = ? ${scope.clause ? `AND ${scope.clause}` : ''}`,
      [id, ...scope.params]
    );
    if (exist.length === 0) {
      return res.status(404).json({ success: false, message: 'Secondary class not found' });
    }

    const nextCategoryId = educational_category_id || exist[0].educational_category_id;
    if (educational_category_id) {
      const [cat] = await pool.query(
        'SELECT pathway, owner_admin_id FROM educational_categories WHERE id = ?',
        [educational_category_id]
      );
      if (cat.length === 0) {
        return res.status(404).json({ success: false, message: 'Educational category not found' });
      }
      if (!sameOwner(cat[0].owner_admin_id, exist[0].owner_admin_id)) {
        return res.status(404).json({ success: false, message: 'Educational category not found' });
      }
      if (cat[0].pathway !== 'SECONDARY') {
        return res.status(400).json({ success: false, message: 'Secondary classes only belong to Secondary Education category' });
      }
    }
    if (className) {
      const [duplicate] = await pool.query(
        `SELECT id FROM secondary_classes
         WHERE educational_category_id = ? AND name = ? AND id <> ?
           AND owner_admin_id <=> ?`,
        [nextCategoryId, className, id, exist[0].owner_admin_id]
      );
      if (duplicate.length > 0) {
        return res.status(409).json({ success: false, message: 'A class with this name already exists' });
      }
    }

    await pool.query(
      `UPDATE secondary_classes
       SET educational_category_id = COALESCE(?, educational_category_id),
           name = COALESCE(?, name),
           description = COALESCE(?, description)
       WHERE id = ? ${scope.clause ? `AND ${scope.clause}` : ''}`,
      [educational_category_id, className || null, description ?? null, id, ...scope.params]
    );

    await pool.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'SECONDARY_CLASS_UPDATED', 'SECONDARY_CLASS', ?, ?)`,
      [req.user.id, id, className || 'updated']
    );

    res.json({ success: true, message: 'Secondary class updated' });
  } catch (err) {
    console.error('Update secondary class error:', err);
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ success: false, message: 'A class with this name already exists' });
    }
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

exports.deleteSecondaryClass = async (req, res) => {
  try {
    const { id } = req.params;
    const scope = ownerScope(req, 'owner_admin_id');

    const [exist] = await pool.query(
      `SELECT id, name, owner_admin_id FROM secondary_classes
       WHERE id = ? ${scope.clause ? `AND ${scope.clause}` : ''}`,
      [id, ...scope.params]
    );
    if (exist.length === 0) {
      return res.status(404).json({ success: false, message: 'Secondary class not found' });
    }

    // Check if any academic combinations or student assignments exist
    const [combos] = await pool.query(
      `SELECT COUNT(*) AS cnt FROM academic_combinations
       WHERE secondary_class_id = ? AND owner_admin_id <=> ?`,
      [id, exist[0].owner_admin_id]
    );
    if (combos[0].cnt > 0) {
      return res.status(400).json({
        success: false,
        message: `Cannot delete: ${combos[0].cnt} academic combination(s) are assigned to this class`
      });
    }
    const assignedCount = await getAssignedStudentCount('secondary_class_id', id, exist[0].owner_admin_id);
    if (assignedCount > 0) {
      return res.status(400).json({
        success: false,
        message: `Cannot delete: ${assignedCount} student(s) are assigned to this class`
      });
    }

    await pool.query(
      `DELETE FROM secondary_classes WHERE id = ?
       ${scope.clause ? `AND ${scope.clause}` : ''}`,
      [id, ...scope.params]
    );

    await pool.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'SECONDARY_CLASS_DELETED', 'SECONDARY_CLASS', ?, ?)`,
      [req.user.id, id, exist[0].name]
    );

    res.json({ success: true, message: 'Secondary class deleted' });
  } catch (err) {
    console.error('Delete secondary class error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

/* ============================================================
   Academic Combinations
   ============================================================ */

exports.listAcademicCombinations = async (req, res) => {
  try {
    const { secondary_class_id } = req.query;
    const scope = ownerScope(req, 'ac.owner_admin_id');

    let query = `
      SELECT ac.id, ac.secondary_class_id, ac.name, ac.description, ac.owner_admin_id
             ${ownerSelect(req)},
             sc.name AS class_name, ec.name AS category_name,
             (SELECT COUNT(*) FROM users u
              WHERE u.role = 'STUDENT' AND u.status <> 'GRADUATED'
                AND u.academic_combination_id = ac.id
                AND u.owner_admin_id <=> ac.owner_admin_id) AS student_count
      FROM academic_combinations ac
      JOIN secondary_classes sc
        ON ac.secondary_class_id = sc.id
       AND sc.owner_admin_id <=> ac.owner_admin_id
      JOIN educational_categories ec
        ON sc.educational_category_id = ec.id
       AND ec.owner_admin_id <=> sc.owner_admin_id
      ${ownerJoin(req, 'ac.owner_admin_id')}
    `;
    const filters = [];
    const params = [...scope.params];
    if (scope.clause) filters.push(scope.clause);
    if (secondary_class_id) {
      filters.push('ac.secondary_class_id = ?');
      params.push(secondary_class_id);
    }
    if (filters.length) query += ` WHERE ${filters.join(' AND ')}`;
    query += ' ORDER BY sc.name, ac.name';

    const [rows] = await pool.query(query, params);
    res.json({ success: true, data: rows });
  } catch (err) {
    console.error('List academic combinations error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

exports.addAcademicCombination = async (req, res) => {
  try {
    const { secondary_class_id, name, description } = req.body;
    const ownerId = adminOwnerId(req.user);

    if (!ownerId) {
      return res.status(403).json({ success: false, message: 'Administrator ownership is required' });
    }

    if (!secondary_class_id) {
      return res.status(400).json({ success: false, message: 'Secondary class is required' });
    }
    if (!name || !name.trim()) {
      return res.status(400).json({ success: false, message: 'Combination name is required' });
    }

    const [sc] = await pool.query(
      `SELECT sc.id, sc.owner_admin_id, ec.pathway
       FROM secondary_classes sc
       JOIN educational_categories ec
         ON ec.id = sc.educational_category_id
        AND ec.owner_admin_id <=> sc.owner_admin_id
       WHERE sc.id = ?`,
      [secondary_class_id]
    );
    if (sc.length === 0) {
      return res.status(404).json({ success: false, message: 'Secondary class not found' });
    }
    if (!sameOwner(sc[0].owner_admin_id, ownerId)) {
      return res.status(404).json({ success: false, message: 'Secondary class not found' });
    }
    if (sc[0].pathway !== 'SECONDARY') {
      return res.status(400).json({ success: false, message: 'Academic combinations only belong to Secondary classes' });
    }

    const [existing] = await pool.query(
      'SELECT id FROM academic_combinations WHERE secondary_class_id = ? AND name = ?',
      [secondary_class_id, name.trim()]
    );
    if (existing.length > 0) {
      return res.status(400).json({ success: false, message: 'Academic combination already exists for this class' });
    }

    const [result] = await pool.query(
      `INSERT INTO academic_combinations (secondary_class_id, name, description, owner_admin_id)
       VALUES (?, ?, ?, ?)`,
      [secondary_class_id, name.trim(), description || null, ownerId]
    );

    await pool.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'ACADEMIC_COMBINATION_ADDED', 'ACADEMIC_COMBINATION', ?, ?)`,
      [req.user.id, result.insertId, name.trim()]
    );

    res.status(201).json({ success: true, message: 'Academic combination added', id: result.insertId });
  } catch (err) {
    console.error('Add academic combination error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

exports.updateAcademicCombination = async (req, res) => {
  try {
    const { id } = req.params;
    const { secondary_class_id, name, description } = req.body;
    const scope = ownerScope(req, 'owner_admin_id');

    const [exist] = await pool.query(
      `SELECT id, secondary_class_id, owner_admin_id
       FROM academic_combinations WHERE id = ? ${scope.clause ? `AND ${scope.clause}` : ''}`,
      [id, ...scope.params]
    );
    if (exist.length === 0) {
      return res.status(404).json({ success: false, message: 'Academic combination not found' });
    }

    if (secondary_class_id) {
      const [sc] = await pool.query(
        `SELECT sc.id, sc.owner_admin_id, ec.pathway
         FROM secondary_classes sc
         JOIN educational_categories ec
           ON ec.id = sc.educational_category_id
          AND ec.owner_admin_id <=> sc.owner_admin_id
         WHERE sc.id = ?`,
        [secondary_class_id]
      );
      if (sc.length === 0) {
        return res.status(404).json({ success: false, message: 'Secondary class not found' });
      }
      if (!sameOwner(sc[0].owner_admin_id, exist[0].owner_admin_id)) {
        return res.status(404).json({ success: false, message: 'Secondary class not found' });
      }
      if (sc[0].pathway !== 'SECONDARY') {
        return res.status(400).json({ success: false, message: 'Academic combinations only belong to Secondary classes' });
      }
    }

    if (name && name.trim()) {
      const [duplicate] = await pool.query(
        `SELECT id FROM academic_combinations
         WHERE secondary_class_id = ? AND name = ? AND id <> ?`,
        [secondary_class_id || exist[0].secondary_class_id, name.trim(), id]
      );
      if (duplicate.length > 0) {
        return res.status(409).json({ success: false, message: 'Academic combination already exists for this class' });
      }
    }

    await pool.query(
      `UPDATE academic_combinations
       SET secondary_class_id = COALESCE(?, secondary_class_id),
           name = COALESCE(?, name),
           description = COALESCE(?, description)
       WHERE id = ? ${scope.clause ? `AND ${scope.clause}` : ''}`,
      [secondary_class_id, name && name.trim() || null, description ?? null, id, ...scope.params]
    );

    await pool.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'ACADEMIC_COMBINATION_UPDATED', 'ACADEMIC_COMBINATION', ?, ?)`,
      [req.user.id, id, name || 'updated']
    );

    res.json({ success: true, message: 'Academic combination updated' });
  } catch (err) {
    console.error('Update academic combination error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

exports.deleteAcademicCombination = async (req, res) => {
  try {
    const { id } = req.params;
    const scope = ownerScope(req, 'owner_admin_id');

    const [exist] = await pool.query(
      `SELECT id, name, owner_admin_id FROM academic_combinations
       WHERE id = ? ${scope.clause ? `AND ${scope.clause}` : ''}`,
      [id, ...scope.params]
    );
    if (exist.length === 0) {
      return res.status(404).json({ success: false, message: 'Academic combination not found' });
    }

    // Check if any students are assigned this combination
    const assignedCount = await getAssignedStudentCount('academic_combination_id', id, exist[0].owner_admin_id);
    if (assignedCount > 0) {
      return res.status(400).json({
        success: false,
        message: `Cannot delete: ${assignedCount} student(s) are assigned to this combination`
      });
    }

    await pool.query(
      `DELETE FROM academic_combinations WHERE id = ?
       ${scope.clause ? `AND ${scope.clause}` : ''}`,
      [id, ...scope.params]
    );

    await pool.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'ACADEMIC_COMBINATION_DELETED', 'ACADEMIC_COMBINATION', ?, ?)`,
      [req.user.id, id, exist[0].name]
    );

    res.json({ success: true, message: 'Academic combination deleted' });
  } catch (err) {
    console.error('Delete academic combination error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

/* ============================================================
   Vocational Levels
   ============================================================ */

exports.listVocationalLevels = async (req, res) => {
  try {
    const scope = ownerScope(req, 'vl.owner_admin_id');
    const categoryId = req.query.educational_category_id;
    if (categoryId !== undefined && !/^[1-9]\d*$/.test(String(categoryId))) {
      return res.status(400).json({ success: false, message: 'Invalid education category ID.' });
    }
    const filters = [];
    const params = [];
    if (scope.clause) {
      filters.push(scope.clause);
      params.push(...scope.params);
    }
    if (categoryId !== undefined) {
      filters.push('vl.educational_category_id = ?');
      params.push(Number(categoryId));
    }
    const [rows] = await pool.query(
      `SELECT vl.id, vl.educational_category_id, vl.name, vl.description, ec.name AS category_name,
              vl.owner_admin_id${ownerSelect(req)},
              (SELECT COUNT(*) FROM users u
               WHERE u.role = 'STUDENT' AND u.status <> 'GRADUATED'
                 AND u.vocational_level_id = vl.id
                 AND u.owner_admin_id <=> vl.owner_admin_id) AS student_count
       FROM vocational_levels vl
       JOIN educational_categories ec
         ON vl.educational_category_id = ec.id
        AND ec.owner_admin_id <=> vl.owner_admin_id
        ${ownerJoin(req, 'vl.owner_admin_id')}
       ${filters.length ? `WHERE ${filters.join(' AND ')}` : ''}
       ORDER BY vl.name`,
      params
    );
    res.json({ success: true, data: rows });
  } catch (err) {
    console.error('List vocational levels error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

exports.addVocationalLevel = async (req, res) => {
  try {
    const { educational_category_id, name, description } = req.body;
    const ownerId = adminOwnerId(req.user);

    if (!ownerId) {
      return res.status(403).json({ success: false, message: 'Administrator ownership is required' });
    }

    if (!educational_category_id) {
      return res.status(400).json({ success: false, message: 'Educational category is required' });
    }
    if (!name || !name.trim()) {
      return res.status(400).json({ success: false, message: 'Level name is required' });
    }

    const [cat] = await pool.query(
      'SELECT id, pathway, owner_admin_id FROM educational_categories WHERE id = ?',
      [educational_category_id]
    );
    if (cat.length === 0) {
      return res.status(404).json({ success: false, message: 'Educational category not found' });
    }
    if (!sameOwner(cat[0].owner_admin_id, ownerId)) {
      return res.status(404).json({ success: false, message: 'Educational category not found' });
    }
    if (cat[0].pathway !== 'VOCATIONAL') {
      return res.status(400).json({ success: false, message: 'Vocational levels only belong to Technical & Vocational Education category' });
    }

    const [existing] = await pool.query(
      'SELECT id FROM vocational_levels WHERE educational_category_id = ? AND name = ?',
      [educational_category_id, name.trim()]
    );
    if (existing.length > 0) {
      return res.status(400).json({ success: false, message: 'Vocational level name already exists' });
    }

    const [result] = await pool.query(
      `INSERT INTO vocational_levels (educational_category_id, name, description, owner_admin_id)
       VALUES (?, ?, ?, ?)`,
      [educational_category_id, name.trim(), description || null, ownerId]
    );

    await pool.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'VOCATIONAL_LEVEL_ADDED', 'VOCATIONAL_LEVEL', ?, ?)`,
      [req.user.id, result.insertId, name.trim()]
    );

    res.status(201).json({ success: true, message: 'Vocational level added', id: result.insertId });
  } catch (err) {
    console.error('Add vocational level error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

exports.updateVocationalLevel = async (req, res) => {
  try {
    const { id } = req.params;
    const { educational_category_id, name, description } = req.body;
    const scope = ownerScope(req, 'owner_admin_id');

    const [exist] = await pool.query(
      `SELECT id, educational_category_id, owner_admin_id
       FROM vocational_levels WHERE id = ? ${scope.clause ? `AND ${scope.clause}` : ''}`,
      [id, ...scope.params]
    );
    if (exist.length === 0) {
      return res.status(404).json({ success: false, message: 'Vocational level not found' });
    }

    const nextCategoryId = educational_category_id || exist[0].educational_category_id;
    if (educational_category_id) {
      const [cat] = await pool.query(
        'SELECT pathway, owner_admin_id FROM educational_categories WHERE id = ?',
        [educational_category_id]
      );
      if (cat.length === 0) {
        return res.status(404).json({ success: false, message: 'Educational category not found' });
      }
      if (!sameOwner(cat[0].owner_admin_id, exist[0].owner_admin_id)) {
        return res.status(404).json({ success: false, message: 'Educational category not found' });
      }
      if (cat[0].pathway !== 'VOCATIONAL') {
        return res.status(400).json({ success: false, message: 'Vocational levels only belong to Technical & Vocational Education category' });
      }
    }
    if (name && name.trim()) {
      const [duplicate] = await pool.query(
        `SELECT id FROM vocational_levels
         WHERE educational_category_id = ? AND name = ? AND id <> ?`,
        [nextCategoryId, name.trim(), id]
      );
      if (duplicate.length > 0) {
        return res.status(409).json({ success: false, message: 'Vocational level name already exists in this category' });
      }
    }

    await pool.query(
      `UPDATE vocational_levels
       SET educational_category_id = COALESCE(?, educational_category_id),
           name = COALESCE(?, name),
           description = COALESCE(?, description)
       WHERE id = ? ${scope.clause ? `AND ${scope.clause}` : ''}`,
      [educational_category_id, name && name.trim() || null, description ?? null, id, ...scope.params]
    );

    await pool.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'VOCATIONAL_LEVEL_UPDATED', 'VOCATIONAL_LEVEL', ?, ?)`,
      [req.user.id, id, name || 'updated']
    );

    res.json({ success: true, message: 'Vocational level updated' });
  } catch (err) {
    console.error('Update vocational level error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

exports.deleteVocationalLevel = async (req, res) => {
  try {
    const { id } = req.params;
    const scope = ownerScope(req, 'owner_admin_id');

    const [exist] = await pool.query(
      `SELECT id, name, owner_admin_id FROM vocational_levels
       WHERE id = ? ${scope.clause ? `AND ${scope.clause}` : ''}`,
      [id, ...scope.params]
    );
    if (exist.length === 0) {
      return res.status(404).json({ success: false, message: 'Vocational level not found' });
    }

    // Check if any programs or student assignments exist
    const [programs] = await pool.query(
      `SELECT COUNT(*) AS cnt FROM vocational_programs
       WHERE vocational_level_id = ? AND owner_admin_id <=> ?`,
      [id, exist[0].owner_admin_id]
    );
    if (programs[0].cnt > 0) {
      return res.status(400).json({
        success: false,
        message: `Cannot delete: ${programs[0].cnt} program(s) are assigned to this level`
      });
    }
    const assignedCount = await getAssignedStudentCount('vocational_level_id', id, exist[0].owner_admin_id);
    if (assignedCount > 0) {
      return res.status(400).json({
        success: false,
        message: `Cannot delete: ${assignedCount} student(s) are assigned to this level`
      });
    }

    await pool.query(
      `DELETE FROM vocational_levels WHERE id = ?
       ${scope.clause ? `AND ${scope.clause}` : ''}`,
      [id, ...scope.params]
    );

    await pool.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'VOCATIONAL_LEVEL_DELETED', 'VOCATIONAL_LEVEL', ?, ?)`,
      [req.user.id, id, exist[0].name]
    );

    res.json({ success: true, message: 'Vocational level deleted' });
  } catch (err) {
    console.error('Delete vocational level error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

/* ============================================================
   Vocational Programs
   ============================================================ */

exports.listVocationalPrograms = async (req, res) => {
  try {
    const { vocational_level_id } = req.query;
    const scope = ownerScope(req, 'vp.owner_admin_id');

    let query = `
      SELECT vp.id, vp.vocational_level_id, vp.name, vp.code, vp.description, vp.owner_admin_id
             ${ownerSelect(req)},
             vl.name AS level_name, ec.name AS category_name,
             (SELECT COUNT(*) FROM users u
              WHERE u.role = 'STUDENT' AND u.status <> 'GRADUATED'
                AND u.vocational_program_id = vp.id
                AND u.owner_admin_id <=> vp.owner_admin_id) AS student_count
      FROM vocational_programs vp
      JOIN vocational_levels vl
        ON vp.vocational_level_id = vl.id
       AND vl.owner_admin_id <=> vp.owner_admin_id
      JOIN educational_categories ec
        ON vl.educational_category_id = ec.id
       AND ec.owner_admin_id <=> vl.owner_admin_id
      ${ownerJoin(req, 'vp.owner_admin_id')}
    `;
    const filters = [];
    const params = [...scope.params];
    if (scope.clause) filters.push(scope.clause);
    if (vocational_level_id) {
      filters.push('vp.vocational_level_id = ?');
      params.push(vocational_level_id);
    }
    if (filters.length) query += ` WHERE ${filters.join(' AND ')}`;
    query += ' ORDER BY vl.name, vp.name';

    const [rows] = await pool.query(query, params);
    res.json({ success: true, data: rows });
  } catch (err) {
    console.error('List vocational programs error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

exports.addVocationalProgram = async (req, res) => {
  try {
    const { vocational_level_id, name, code, description } = req.body;
    const ownerId = adminOwnerId(req.user);

    if (!ownerId) {
      return res.status(403).json({ success: false, message: 'Administrator ownership is required' });
    }

    if (!vocational_level_id) {
      return res.status(400).json({ success: false, message: 'Vocational level is required' });
    }
    if (!name || !name.trim()) {
      return res.status(400).json({ success: false, message: 'Program name is required' });
    }

    const [vl] = await pool.query(
      `SELECT vl.id, vl.owner_admin_id, ec.pathway
       FROM vocational_levels vl
       JOIN educational_categories ec
         ON ec.id = vl.educational_category_id
        AND ec.owner_admin_id <=> vl.owner_admin_id
       WHERE vl.id = ?`,
      [vocational_level_id]
    );
    if (vl.length === 0) {
      return res.status(404).json({ success: false, message: 'Vocational level not found' });
    }
    if (!sameOwner(vl[0].owner_admin_id, ownerId)) {
      return res.status(404).json({ success: false, message: 'Vocational level not found' });
    }
    if (vl[0].pathway !== 'VOCATIONAL') {
      return res.status(400).json({ success: false, message: 'Vocational programs only belong to vocational levels' });
    }

    const [existing] = await pool.query(
      'SELECT id FROM vocational_programs WHERE vocational_level_id = ? AND name = ?',
      [vocational_level_id, name.trim()]
    );
    if (existing.length > 0) {
      return res.status(400).json({ success: false, message: 'Program already exists for this level' });
    }

    const [result] = await pool.query(
      `INSERT INTO vocational_programs (vocational_level_id, name, code, description, owner_admin_id)
       VALUES (?, ?, ?, ?, ?)`,
      [vocational_level_id, name.trim(), code || null, description || null, ownerId]
    );

    await pool.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'VOCATIONAL_PROGRAM_ADDED', 'VOCATIONAL_PROGRAM', ?, ?)`,
      [req.user.id, result.insertId, name.trim()]
    );

    res.status(201).json({ success: true, message: 'Vocational program added', id: result.insertId });
  } catch (err) {
    console.error('Add vocational program error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

exports.updateVocationalProgram = async (req, res) => {
  try {
    const { id } = req.params;
    const { vocational_level_id, name, code, description } = req.body;
    const scope = ownerScope(req, 'owner_admin_id');

    const [exist] = await pool.query(
      `SELECT id, vocational_level_id, owner_admin_id
       FROM vocational_programs WHERE id = ? ${scope.clause ? `AND ${scope.clause}` : ''}`,
      [id, ...scope.params]
    );
    if (exist.length === 0) {
      return res.status(404).json({ success: false, message: 'Vocational program not found' });
    }

    if (vocational_level_id) {
      const [vl] = await pool.query(
        `SELECT vl.id, vl.owner_admin_id, ec.pathway
         FROM vocational_levels vl
         JOIN educational_categories ec
           ON ec.id = vl.educational_category_id
          AND ec.owner_admin_id <=> vl.owner_admin_id
         WHERE vl.id = ?`,
        [vocational_level_id]
      );
      if (vl.length === 0) {
        return res.status(404).json({ success: false, message: 'Vocational level not found' });
      }
      if (!sameOwner(vl[0].owner_admin_id, exist[0].owner_admin_id)) {
        return res.status(404).json({ success: false, message: 'Vocational level not found' });
      }
      if (vl[0].pathway !== 'VOCATIONAL') {
        return res.status(400).json({ success: false, message: 'Vocational programs only belong to vocational levels' });
      }
    }

    if (name && name.trim()) {
      const [duplicate] = await pool.query(
        `SELECT id FROM vocational_programs
         WHERE vocational_level_id = ? AND name = ? AND id <> ?`,
        [vocational_level_id || exist[0].vocational_level_id, name.trim(), id]
      );
      if (duplicate.length > 0) {
        return res.status(409).json({ success: false, message: 'Program already exists for this level' });
      }
    }

    await pool.query(
      `UPDATE vocational_programs
       SET vocational_level_id = COALESCE(?, vocational_level_id),
           name = COALESCE(?, name),
           code = COALESCE(?, code),
           description = COALESCE(?, description)
       WHERE id = ? ${scope.clause ? `AND ${scope.clause}` : ''}`,
      [vocational_level_id, name && name.trim() || null, code ?? null, description ?? null, id, ...scope.params]
    );

    await pool.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'VOCATIONAL_PROGRAM_UPDATED', 'VOCATIONAL_PROGRAM', ?, ?)`,
      [req.user.id, id, name || 'updated']
    );

    res.json({ success: true, message: 'Vocational program updated' });
  } catch (err) {
    console.error('Update vocational program error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

exports.deleteVocationalProgram = async (req, res) => {
  try {
    const { id } = req.params;
    const scope = ownerScope(req, 'owner_admin_id');

    const [exist] = await pool.query(
      `SELECT id, name, owner_admin_id FROM vocational_programs
       WHERE id = ? ${scope.clause ? `AND ${scope.clause}` : ''}`,
      [id, ...scope.params]
    );
    if (exist.length === 0) {
      return res.status(404).json({ success: false, message: 'Vocational program not found' });
    }

    // Check if any students are assigned this program
    const assignedCount = await getAssignedStudentCount('vocational_program_id', id, exist[0].owner_admin_id);
    if (assignedCount > 0) {
      return res.status(400).json({
        success: false,
        message: `Cannot delete: ${assignedCount} student(s) are assigned to this program`
      });
    }

    await pool.query(
      `DELETE FROM vocational_programs WHERE id = ?
       ${scope.clause ? `AND ${scope.clause}` : ''}`,
      [id, ...scope.params]
    );

    await pool.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'VOCATIONAL_PROGRAM_DELETED', 'VOCATIONAL_PROGRAM', ?, ?)`,
      [req.user.id, id, exist[0].name]
    );

    res.json({ success: true, message: 'Vocational program deleted' });
  } catch (err) {
    console.error('Delete vocational program error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

/* ============================================================
   Student Educational Assignment
   ============================================================ */

exports.getStudentEducationalAssignment = async (req, res) => {
  try {
    const { user_id } = req.params;
    const scope = ownerScope(req, 'u.owner_admin_id');

    const [rows] = await pool.query(
      `SELECT sea.id, u.id AS user_id, u.educational_category_id,
              u.secondary_class_id, sc.name AS secondary_class_name,
              u.academic_combination_id, ac.name AS academic_combination_name,
              u.vocational_level_id, vl.name AS vocational_level_name,
              u.vocational_program_id, vp.name AS vocational_program_name,
              ec.name AS category_name, ec.pathway
       FROM users u
       LEFT JOIN student_educational_assignment sea ON sea.user_id = u.id
       LEFT JOIN educational_categories ec
         ON ec.id = u.educational_category_id
        AND ec.owner_admin_id <=> u.owner_admin_id
       LEFT JOIN secondary_classes sc
         ON sc.id = u.secondary_class_id
        AND sc.owner_admin_id <=> u.owner_admin_id
       LEFT JOIN academic_combinations ac
         ON ac.id = u.academic_combination_id
        AND ac.secondary_class_id = u.secondary_class_id
        AND ac.owner_admin_id <=> u.owner_admin_id
       LEFT JOIN vocational_levels vl
         ON vl.id = u.vocational_level_id
        AND vl.owner_admin_id <=> u.owner_admin_id
       LEFT JOIN vocational_programs vp
         ON vp.id = u.vocational_program_id
        AND vp.vocational_level_id = u.vocational_level_id
        AND vp.owner_admin_id <=> u.owner_admin_id
       WHERE u.id = ? AND u.role = 'STUDENT'
       ${scope.clause ? `AND ${scope.clause}` : ''}`,
      [user_id, ...scope.params]
    );
    if (rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Student not found' });
    }

    const assignment = rows[0];
    if (!assignment.educational_category_id) {
      return res.json({ success: true, data: null });
    }
    if (
      !assignment.category_name ||
      (assignment.secondary_class_id && !assignment.secondary_class_name) ||
      (assignment.academic_combination_id && !assignment.academic_combination_name) ||
      (assignment.vocational_level_id && !assignment.vocational_level_name) ||
      (assignment.vocational_program_id && !assignment.vocational_program_name)
    ) {
      return res.status(409).json({
        success: false,
        message: 'The student has an inconsistent education assignment; contact the Super Admin'
      });
    }
    res.json({ success: true, data: assignment });
  } catch (err) {
    console.error('Get student educational assignment error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

exports.setStudentEducationalAssignment = async (req, res) => {
  let connection;
  let inTransaction = false;
  try {
    const { user_id } = req.params;
    const {
      educational_category_id,
      secondary_class_id,
      academic_combination_id,
      vocational_level_id,
      vocational_program_id
    } = req.body;

    const categoryId = Number(educational_category_id);
    const secondaryClassId = secondary_class_id ? Number(secondary_class_id) : null;
    const combinationId = academic_combination_id ? Number(academic_combination_id) : null;
    const levelId = vocational_level_id ? Number(vocational_level_id) : null;
    const programId = vocational_program_id ? Number(vocational_program_id) : null;
    if (!Number.isInteger(categoryId) || categoryId <= 0) {
      return res.status(400).json({ success: false, message: 'Educational category is required' });
    }
    if ([secondaryClassId, combinationId, levelId, programId].some((value) => (
      value !== null && (!Number.isInteger(value) || value <= 0)
    ))) {
      return res.status(400).json({ success: false, message: 'Educational structure IDs must be positive integers' });
    }

    connection = await pool.getConnection();
    await connection.beginTransaction();
    inTransaction = true;

    const scope = ownerScope(req, 'u.owner_admin_id');
    const [students] = await connection.query(
      `SELECT u.id, u.owner_admin_id
       FROM users u
       WHERE u.id = ? AND u.role = 'STUDENT'
       ${scope.clause ? `AND ${scope.clause}` : ''}
       FOR UPDATE`,
      [user_id, ...scope.params]
    );
    if (students.length === 0) {
      await connection.rollback();
      inTransaction = false;
      return res.status(404).json({ success: false, message: 'Student not found' });
    }
    const studentOwnerId = students[0].owner_admin_id;

    const [categories] = await connection.query(
      `SELECT id, pathway, owner_admin_id FROM educational_categories
       WHERE id = ? AND owner_admin_id <=> ?`,
      [categoryId, studentOwnerId]
    );
    if (categories.length === 0) {
      await connection.rollback();
      inTransaction = false;
      return res.status(404).json({ success: false, message: 'Educational category not found for this student' });
    }
    const category = categories[0];

    let secondaryClass = null;
    if (secondaryClassId) {
      const [classes] = await connection.query(
        `SELECT sc.educational_category_id, sc.owner_admin_id, sc.name, ec.pathway
         FROM secondary_classes sc
         JOIN educational_categories ec
           ON ec.id = sc.educational_category_id
          AND ec.owner_admin_id <=> sc.owner_admin_id
         WHERE sc.id = ? AND sc.owner_admin_id <=> ?`,
        [secondaryClassId, studentOwnerId]
      );
      if (classes.length === 0) {
        await connection.rollback();
        inTransaction = false;
        return res.status(404).json({ success: false, message: 'Secondary class not found for this student' });
      }
      secondaryClass = classes[0];
      if (
        category.pathway !== 'SECONDARY' ||
        Number(secondaryClass.educational_category_id) !== categoryId ||
        !sameOwner(secondaryClass.owner_admin_id, studentOwnerId)
      ) {
        await connection.rollback();
        inTransaction = false;
        return res.status(400).json({ success: false, message: 'Secondary class does not belong to the selected category' });
      }
    }

    if (combinationId) {
      if (!secondaryClassId || category.pathway !== 'SECONDARY') {
        await connection.rollback();
        inTransaction = false;
        return res.status(400).json({ success: false, message: 'Select a secondary class before choosing a combination' });
      }
      const [combinations] = await connection.query(
        `SELECT ac.secondary_class_id, ac.owner_admin_id
         FROM academic_combinations ac
         JOIN secondary_classes sc
           ON sc.id = ac.secondary_class_id
          AND sc.owner_admin_id <=> ac.owner_admin_id
         JOIN educational_categories ec
           ON ec.id = sc.educational_category_id
          AND ec.owner_admin_id <=> sc.owner_admin_id
         WHERE ac.id = ? AND ac.owner_admin_id <=> ?`,
        [combinationId, studentOwnerId]
      );
      if (combinations.length === 0) {
        await connection.rollback();
        inTransaction = false;
        return res.status(404).json({ success: false, message: 'Academic combination not found for this student' });
      }
      if (Number(combinations[0].secondary_class_id) !== secondaryClassId) {
        await connection.rollback();
        inTransaction = false;
        return res.status(400).json({ success: false, message: 'Academic combination does not belong to the selected class' });
      }
    }

    let vocationalLevel = null;
    if (levelId) {
      const [levels] = await connection.query(
        `SELECT vl.educational_category_id, vl.owner_admin_id, ec.pathway
         FROM vocational_levels vl
         JOIN educational_categories ec
           ON ec.id = vl.educational_category_id
          AND ec.owner_admin_id <=> vl.owner_admin_id
         WHERE vl.id = ? AND vl.owner_admin_id <=> ?`,
        [levelId, studentOwnerId]
      );
      if (levels.length === 0) {
        await connection.rollback();
        inTransaction = false;
        return res.status(404).json({ success: false, message: 'Vocational level not found for this student' });
      }
      vocationalLevel = levels[0];
      if (
        category.pathway !== 'VOCATIONAL' ||
        Number(vocationalLevel.educational_category_id) !== categoryId ||
        !sameOwner(vocationalLevel.owner_admin_id, studentOwnerId)
      ) {
        await connection.rollback();
        inTransaction = false;
        return res.status(400).json({ success: false, message: 'Vocational level does not belong to the selected category' });
      }
    }

    if (programId) {
      if (!levelId || category.pathway !== 'VOCATIONAL') {
        await connection.rollback();
        inTransaction = false;
        return res.status(400).json({ success: false, message: 'Select a vocational level before choosing a program' });
      }
      const [programs] = await connection.query(
        `SELECT vp.vocational_level_id, vp.owner_admin_id
         FROM vocational_programs vp
         JOIN vocational_levels vl
           ON vl.id = vp.vocational_level_id
          AND vl.owner_admin_id <=> vp.owner_admin_id
         JOIN educational_categories ec
           ON ec.id = vl.educational_category_id
          AND ec.owner_admin_id <=> vl.owner_admin_id
         WHERE vp.id = ? AND vp.owner_admin_id <=> ?`,
        [programId, studentOwnerId]
      );
      if (programs.length === 0) {
        await connection.rollback();
        inTransaction = false;
        return res.status(404).json({ success: false, message: 'Vocational program not found for this student' });
      }
      if (Number(programs[0].vocational_level_id) !== levelId) {
        await connection.rollback();
        inTransaction = false;
        return res.status(400).json({ success: false, message: 'Vocational program does not belong to the selected level' });
      }
    }

    if (
      (category.pathway === 'SECONDARY' && (levelId || programId)) ||
      (category.pathway === 'VOCATIONAL' && (secondaryClassId || combinationId))
    ) {
      await connection.rollback();
      inTransaction = false;
      return res.status(400).json({ success: false, message: 'The assignment fields do not match the selected pathway' });
    }

    const finalSecondaryClassId = category.pathway === 'SECONDARY' ? secondaryClassId : null;
    const finalAcademicComboId = category.pathway === 'SECONDARY' ? combinationId : null;
    const finalVocationalLevelId = category.pathway === 'VOCATIONAL' ? levelId : null;
    const finalVocationalProgramId = category.pathway === 'VOCATIONAL' ? programId : null;
    const finalClassName = category.pathway === 'SECONDARY' ? secondaryClass?.name || null : null;

    await connection.query(
      `UPDATE users
       SET educational_category_id = ?, secondary_class_id = ?, academic_combination_id = ?,
           vocational_level_id = ?, vocational_program_id = ?, class_name = ?
       WHERE id = ? AND owner_admin_id <=> ?`,
      [categoryId, finalSecondaryClassId, finalAcademicComboId, finalVocationalLevelId,
        finalVocationalProgramId, finalClassName, user_id, studentOwnerId]
    );

    await connection.query(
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
      [user_id, categoryId, finalSecondaryClassId, finalAcademicComboId,
        finalVocationalLevelId, finalVocationalProgramId]
    );

    await connection.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'STUDENT_EDUCATION_ASSIGNED', 'USER', ?, ?)`,
      [req.user.id, user_id, `Educational category ID ${categoryId}`]
    );

    await connection.commit();
    inTransaction = false;
    res.json({ success: true, message: 'Student educational assignment updated' });
  } catch (err) {
    if (connection && inTransaction) {
      try { await connection.rollback(); } catch (rollbackErr) {
        console.error('Set student assignment rollback error:', rollbackErr);
      }
    }
    console.error('Set student educational assignment error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  } finally {
    if (connection) connection.release();
  }
};

exports.deleteStudentEducationalAssignment = async (req, res) => {
  let connection;
  let inTransaction = false;
  try {
    const { user_id } = req.params;

    connection = await pool.getConnection();
    await connection.beginTransaction();
    inTransaction = true;

    const scope = ownerScope(req, 'u.owner_admin_id');
    const [students] = await connection.query(
      `SELECT u.id, u.owner_admin_id, u.educational_category_id, u.secondary_class_id,
              u.academic_combination_id, u.vocational_level_id, u.vocational_program_id
       FROM users u
       WHERE u.id = ? AND u.role = 'STUDENT'
       ${scope.clause ? `AND ${scope.clause}` : ''}
       FOR UPDATE`,
      [user_id, ...scope.params]
    );
    if (students.length === 0) {
      await connection.rollback();
      inTransaction = false;
      return res.status(404).json({ success: false, message: 'Student not found' });
    }
    const student = students[0];
    const [assignmentRows] = await connection.query(
      'SELECT id FROM student_educational_assignment WHERE user_id = ?', [user_id]
    );
    const hasUserAssignment = [
      student.educational_category_id,
      student.secondary_class_id,
      student.academic_combination_id,
      student.vocational_level_id,
      student.vocational_program_id
    ].some((value) => value !== null);
    if (assignmentRows.length === 0 && !hasUserAssignment) {
      await connection.rollback();
      inTransaction = false;
      return res.status(404).json({ success: false, message: 'No educational assignment found for this user' });
    }

    await connection.query(
      'DELETE FROM student_educational_assignment WHERE user_id = ?', [user_id]
    );
    await connection.query(
      `UPDATE users
       SET educational_category_id = NULL, secondary_class_id = NULL,
           academic_combination_id = NULL, vocational_level_id = NULL,
           vocational_program_id = NULL, class_name = NULL
       WHERE id = ? AND owner_admin_id <=> ?`,
      [user_id, student.owner_admin_id]
    );

    await connection.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'STUDENT_EDUCATION_REMOVED', 'USER', ?, ?)`,
      [req.user.id, user_id, 'Educational assignment removed']
    );

    await connection.commit();
    inTransaction = false;
    res.json({ success: true, message: 'Educational assignment removed' });
  } catch (err) {
    if (connection && inTransaction) {
      try { await connection.rollback(); } catch (rollbackErr) {
        console.error('Delete student assignment rollback error:', rollbackErr);
      }
    }
    console.error('Delete student educational assignment error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  } finally {
    if (connection) connection.release();
  }
};
