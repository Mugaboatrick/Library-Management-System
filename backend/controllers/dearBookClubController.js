const { pool } = require('../config/db');
const { adminOwnerScope } = require('../utils/dataOwnership');
const { isConfirmedSuperAdmin } = require('../utils/userRoles');
const {
  CLUB_CATEGORIES,
  MEMBERSHIP_STATUSES,
  resolveClubCategory,
  parseMembershipDate,
  parsePage,
  parseLimit
} = require('../utils/dearBookClub');

const memberSelect = (user) => `
  SELECT m.id, m.student_user_id, m.category, m.status, m.joined_at,
         m.completed_at, m.transferred_at, m.destination_category,
         m.transfer_reason, m.favorite_genre, m.notes, m.transferred_from_membership_id,
         previous.category AS previous_category,
         ${isConfirmedSuperAdmin(user)
           ? `m.created_by AS owner_admin_id,
              CONCAT(creator.first_name, ' ', creator.last_name) AS owner_admin_name,
              creator.role AS owner_admin_role,`
           : ''}
         u.customer_id, u.first_name, u.last_name, u.email, u.class_name,
         COALESCE(sc.name, vl.name, u.class_name, '') AS class_or_level,
         COALESCE(ac.name, vp.name, '') AS combination_or_program,
         u.educational_category_id, ec.name AS educational_category_name,
         m.created_at, m.updated_at
  FROM dear_book_club_memberships m
  JOIN users u ON u.id = m.student_user_id
  LEFT JOIN secondary_classes sc ON sc.id = u.secondary_class_id
  LEFT JOIN academic_combinations ac ON ac.id = u.academic_combination_id
  LEFT JOIN vocational_levels vl ON vl.id = u.vocational_level_id
  LEFT JOIN vocational_programs vp ON vp.id = u.vocational_program_id
  LEFT JOIN educational_categories ec ON ec.id = u.educational_category_id
  ${isConfirmedSuperAdmin(user) ? 'LEFT JOIN users creator ON creator.id = m.created_by' : ''}
  LEFT JOIN dear_book_club_memberships previous ON previous.id = m.transferred_from_membership_id`;

function sendError(res, error, operation) {
  if (error.code === 'ER_DUP_ENTRY') {
    return res.status(409).json({
      success: false,
      code: 'ACTIVE_MEMBERSHIP_EXISTS',
      message: 'This student already has an active membership in this category.'
    });
  }
  console.error(`${operation}:`, error);
  return res.status(500).json({
    success: false,
    message: 'Unable to complete the DEAR Book Club request right now.'
  });
}

function categoryFromRequest(req, res) {
  const category = resolveClubCategory(req.params.category);
  if (!category) {
    res.status(404).json({ success: false, message: 'DEAR Book Club category not found.' });
    return null;
  }
  return category;
}

function hasOwnProperty(target, key) {
  return Object.prototype.hasOwnProperty.call(target || {}, key);
}

function validateStatus(value) {
  if (!value) return { valid: true, value: null };
  const status = String(value).trim().toUpperCase();
  return MEMBERSHIP_STATUSES.includes(status)
    ? { valid: true, value: status }
    : { valid: false };
}

function buildMemberFilters(category, query, user) {
  const where = ['m.category = ?'];
  const params = [category.value];
  const ownerFilters = [
    adminOwnerScope(user, 'm.created_by'),
    adminOwnerScope(user, 'u.owner_admin_id')
  ].filter((scope) => scope.clause);
  if (ownerFilters.length) {
    where.push(ownerFilters.map((scope) => scope.clause).join(' AND '));
    params.push(...ownerFilters.flatMap((scope) => scope.params));
  }
  const status = validateStatus(query.status);
  if (!status.valid) return { error: 'Choose Active, Completed, or Transferred status.' };
  if (status.value) {
    where.push('m.status = ?');
    params.push(status.value);
  }
  const search = String(query.search || '').trim();
  if (search) {
    where.push(`(
      u.customer_id LIKE ? OR u.first_name LIKE ? OR u.last_name LIKE ? OR
      CONCAT_WS(' ', u.first_name, u.last_name) LIKE ? OR u.email LIKE ? OR
      COALESCE(sc.name, vl.name, u.class_name, '') LIKE ? OR
      COALESCE(ac.name, vp.name, '') LIKE ?
    )`);
    const term = `%${search}%`;
    params.push(term, term, term, term, term, term, term);
  }
  const className = String(query.class_name || '').trim();
  if (className) {
    where.push(`COALESCE(sc.name, vl.name, u.class_name, '') = ?`);
    params.push(className);
  }
  for (const [field, operator, label] of [
    ['joined_from', '>=', 'Join start date'],
    ['joined_to', '<=', 'Join end date']
  ]) {
    if (query[field]) {
      const parsed = parseMembershipDate(query[field], label);
      if (!parsed.valid) return { error: parsed.message };
      where.push(`m.joined_at ${operator} ?`);
      params.push(parsed.value);
    }
  }
  return { where, params };
}

exports.listCategories = async (req, res) => {
  try {
    const ownerFilters = [
      adminOwnerScope(req.user, 'm.created_by'),
      adminOwnerScope(req.user, 'u.owner_admin_id')
    ].filter((scope) => scope.clause);
    const ownerClause = ownerFilters.map((scope) => scope.clause).join(' AND ');
    const ownerParams = ownerFilters.flatMap((scope) => scope.params);
    const [rows] = await pool.query(
      `SELECT m.category, m.status, COUNT(*) AS count
       FROM dear_book_club_memberships m
       JOIN users u ON u.id = m.student_user_id
       ${ownerClause ? `WHERE ${ownerClause}` : ''}
       GROUP BY m.category, m.status`,
      ownerParams
    );
    const categories = CLUB_CATEGORIES.map((category) => {
      const counts = { active: 0, completed: 0, transferred: 0 };
      rows
        .filter((row) => row.category === category.value)
        .forEach((row) => { counts[row.status.toLowerCase()] = Number(row.count); });
      return { ...category, ...counts };
    });
    return res.json({ success: true, data: categories });
  } catch (error) {
    return sendError(res, error, 'List DEAR Book Club categories error');
  }
};

exports.searchStudents = async (req, res) => {
  try {
    const search = String(req.query.search || '').trim();
    if (search.length < 2) {
      return res.json({ success: true, data: [] });
    }
    const term = `%${search}%`;
    const ownerScope = adminOwnerScope(req.user, 'u.owner_admin_id');
    const [rows] = await pool.query(
      `SELECT u.id, u.customer_id, u.first_name, u.last_name, u.email,
              u.class_name, u.status, u.educational_category_id,
              COALESCE(sc.name, vl.name, u.class_name, '') AS class_or_level,
              COALESCE(ac.name, vp.name, '') AS combination_or_program
       FROM users u
       LEFT JOIN secondary_classes sc ON sc.id = u.secondary_class_id
       LEFT JOIN academic_combinations ac ON ac.id = u.academic_combination_id
       LEFT JOIN vocational_levels vl ON vl.id = u.vocational_level_id
       LEFT JOIN vocational_programs vp ON vp.id = u.vocational_program_id
       WHERE u.role = 'STUDENT' AND u.status = 'ACTIVE'
         ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''}
         AND (u.customer_id LIKE ? OR u.first_name LIKE ? OR u.last_name LIKE ?
              OR CONCAT_WS(' ', u.first_name, u.last_name) LIKE ? OR u.email LIKE ?
              OR COALESCE(sc.name, vl.name, u.class_name, '') LIKE ?)
       ORDER BY u.first_name, u.last_name LIMIT 25`,
      [...ownerScope.params, term, term, term, term, term, term]
    );
    return res.json({ success: true, data: rows });
  } catch (error) {
    return sendError(res, error, 'Search DEAR Book Club students error');
  }
};

exports.listMembers = async (req, res) => {
  const category = categoryFromRequest(req, res);
  if (!category) return undefined;
  const filters = buildMemberFilters(category, req.query, req.user);
  if (filters.error) {
    return res.status(400).json({ success: false, message: filters.error });
  }
  const page = parsePage(req.query.page);
  const limit = parseLimit(req.query.limit);
  const offset = (page - 1) * limit;
  const whereClause = `WHERE ${filters.where.join(' AND ')}`;
  try {
    const [[count]] = await pool.query(
      `SELECT COUNT(*) AS total
       FROM dear_book_club_memberships m
       JOIN users u ON u.id = m.student_user_id
       LEFT JOIN secondary_classes sc ON sc.id = u.secondary_class_id
       LEFT JOIN academic_combinations ac ON ac.id = u.academic_combination_id
       LEFT JOIN vocational_levels vl ON vl.id = u.vocational_level_id
       LEFT JOIN vocational_programs vp ON vp.id = u.vocational_program_id
       ${whereClause}`,
      filters.params
    );
    const [rows] = await pool.query(
      `${memberSelect(req.user)}
       ${whereClause}
       ORDER BY m.joined_at DESC, u.last_name, u.first_name, m.id DESC
       LIMIT ? OFFSET ?`,
      [...filters.params, limit, offset]
    );
    return res.json({
      success: true,
      data: rows,
      pagination: { total: Number(count?.total || 0), page, limit }
    });
  } catch (error) {
    return sendError(res, error, 'List DEAR Book Club members error');
  }
};

exports.getStudentHistory = async (req, res) => {
  const studentId = Number(req.params.studentId);
  if (!Number.isInteger(studentId) || studentId < 1) {
    return res.status(400).json({ success: false, message: 'Invalid student ID.' });
  }
  try {
    const ownerFilters = [
      adminOwnerScope(req.user, 'm.created_by'),
      adminOwnerScope(req.user, 'u.owner_admin_id')
    ].filter((scope) => scope.clause);
    const ownerClause = ownerFilters.map((scope) => scope.clause).join(' AND ');
    const ownerParams = ownerFilters.flatMap((scope) => scope.params);
    const [rows] = await pool.query(
      `${memberSelect(req.user)}
       WHERE m.student_user_id = ? ${ownerClause ? `AND ${ownerClause}` : ''}
       ORDER BY m.created_at DESC, m.id DESC`,
      [studentId, ...ownerParams]
    );
    return res.json({ success: true, data: rows });
  } catch (error) {
    return sendError(res, error, 'Get DEAR Book Club student history error');
  }
};

exports.addMember = async (req, res) => {
  const category = categoryFromRequest(req, res);
  if (!category) return undefined;
  const studentId = Number(req.body?.student_user_id);
  if (!Number.isInteger(studentId) || studentId < 1) {
    return res.status(400).json({ success: false, message: 'Select a registered student.' });
  }
  const joinedAt = req.body?.joined_at
    ? parseMembershipDate(req.body.joined_at, 'Date joined')
    : { valid: true, value: new Date().toISOString().slice(0, 10) };
  if (!joinedAt.valid) {
    return res.status(400).json({ success: false, message: joinedAt.message });
  }
  const notes = req.body?.notes == null ? null : String(req.body.notes).trim();
  if (notes && notes.length > 5000) {
    return res.status(400).json({ success: false, message: 'Notes cannot exceed 5,000 characters.' });
  }
  const favoriteGenre = req.body?.favorite_genre == null ? null : String(req.body.favorite_genre).trim();
  if (favoriteGenre && favoriteGenre.length > 100) {
    return res.status(400).json({ success: false, message: 'Favorite genre cannot exceed 100 characters.' });
  }

  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const ownerScope = adminOwnerScope(req.user, 'owner_admin_id');
    const [students] = await connection.query(
      `SELECT id, role, status FROM users WHERE id = ?
       ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''} FOR UPDATE`,
      [studentId, ...ownerScope.params]
    );
    if (!students.length || students[0].role !== 'STUDENT') {
      await connection.rollback();
      return res.status(404).json({ success: false, message: 'The selected student account was not found.' });
    }
    if (students[0].status !== 'ACTIVE') {
      await connection.rollback();
      return res.status(409).json({ success: false, message: 'Only active student accounts can be enrolled.' });
    }
    const [existing] = await connection.query(
      `SELECT id FROM dear_book_club_memberships
       WHERE student_user_id = ? AND category = ? AND status = 'ACTIVE'
       LIMIT 1 FOR UPDATE`,
      [studentId, category.value]
    );
    if (existing.length) {
      await connection.rollback();
      return res.status(409).json({
        success: false,
        code: 'ACTIVE_MEMBERSHIP_EXISTS',
        message: 'This student already has an active membership in this category.'
      });
    }
    const [result] = await connection.query(
      `INSERT INTO dear_book_club_memberships
         (student_user_id, category, status, joined_at, favorite_genre, notes, created_by, updated_by)
       VALUES (?, ?, 'ACTIVE', ?, ?, ?, ?, ?)`,
      [studentId, category.value, joinedAt.value, favoriteGenre || null, notes || null, req.user.id, req.user.id]
    );
    await connection.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'DEAR_CLUB_MEMBER_ADDED', 'DEAR_CLUB_MEMBERSHIP', ?, ?)`,
      [req.user.id, result.insertId, `${category.name}; student user ${studentId}`]
    );
    await connection.commit();
    return res.status(201).json({
      success: true,
      message: `Student added to ${category.name} Club.`,
      id: result.insertId
    });
  } catch (error) {
    if (connection) await connection.rollback().catch(() => {});
    return sendError(res, error, 'Add DEAR Book Club member error');
  } finally {
    connection?.release();
  }
};

exports.updateMember = async (req, res) => {
  const category = categoryFromRequest(req, res);
  if (!category) return undefined;
  const membershipId = Number(req.params.id);
  if (!Number.isInteger(membershipId) || membershipId < 1) {
    return res.status(400).json({ success: false, message: 'Invalid membership ID.' });
  }
  const fields = [];
  const values = [];
  if (hasOwnProperty(req.body, 'joined_at')) {
    const joinedAt = parseMembershipDate(req.body.joined_at, 'Date joined');
    if (!joinedAt.valid) return res.status(400).json({ success: false, message: joinedAt.message });
    fields.push('joined_at = ?');
    values.push(joinedAt.value);
  }
  if (hasOwnProperty(req.body, 'notes')) {
    const notes = req.body.notes == null ? '' : String(req.body.notes).trim();
    if (notes.length > 5000) {
      return res.status(400).json({ success: false, message: 'Notes cannot exceed 5,000 characters.' });
    }
    fields.push('notes = ?');
    values.push(notes || null);
  }
  if (hasOwnProperty(req.body, 'favorite_genre')) {
    const favoriteGenre = req.body.favorite_genre == null ? '' : String(req.body.favorite_genre).trim();
    if (favoriteGenre.length > 100) {
      return res.status(400).json({ success: false, message: 'Favorite genre cannot exceed 100 characters.' });
    }
    fields.push('favorite_genre = ?');
    values.push(favoriteGenre || null);
  }
  if (!fields.length) {
    return res.status(400).json({ success: false, message: 'Provide a join date, membership note, or favorite genre to update.' });
  }
  fields.push('updated_by = ?');
  values.push(req.user.id);
  values.push(membershipId, category.value);
  const ownerScope = adminOwnerScope(req.user, 'created_by');
  const ownerWhere = ownerScope.clause ? ` AND ${ownerScope.clause}` : '';
  values.push(...ownerScope.params);
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [rows] = await connection.query(
      `SELECT id FROM dear_book_club_memberships
       WHERE id = ? AND category = ?${ownerWhere} FOR UPDATE`,
      [membershipId, category.value, ...ownerScope.params]
    );
    if (!rows.length) {
      await connection.rollback();
      return res.status(404).json({ success: false, message: 'Membership not found in this category.' });
    }
    await connection.query(
      `UPDATE dear_book_club_memberships
       SET ${fields.join(', ')}
       WHERE id = ? AND category = ?${ownerWhere}`,
      values
    );
    await connection.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'DEAR_CLUB_MEMBERSHIP_UPDATED', 'DEAR_CLUB_MEMBERSHIP', ?, ?)`,
      [req.user.id, membershipId, category.name]
    );
    await connection.commit();
    return res.json({ success: true, message: 'Club membership updated.' });
  } catch (error) {
    if (connection) await connection.rollback().catch(() => {});
    return sendError(res, error, 'Update DEAR Book Club member error');
  } finally {
    connection?.release();
  }
};

exports.completeMember = async (req, res) => {
  const category = categoryFromRequest(req, res);
  if (!category) return undefined;
  const membershipId = Number(req.params.id);
  if (!Number.isInteger(membershipId) || membershipId < 1) {
    return res.status(400).json({ success: false, message: 'Invalid membership ID.' });
  }
  const ownerScope = adminOwnerScope(req.user, 'created_by');
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [rows] = await connection.query(
      `SELECT id FROM dear_book_club_memberships
       WHERE id = ? AND category = ? AND status = 'ACTIVE'
       ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''} FOR UPDATE`,
      [membershipId, category.value, ...ownerScope.params]
    );
    if (!rows.length) {
      await connection.rollback();
      return res.status(409).json({ success: false, message: 'Only an active membership can be completed.' });
    }
    await connection.query(
      `UPDATE dear_book_club_memberships
       SET status = 'COMPLETED', completed_at = CURRENT_DATE, updated_by = ?
       WHERE id = ? ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''}`,
      [req.user.id, membershipId, ...ownerScope.params]
    );
    await connection.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'DEAR_CLUB_MEMBER_COMPLETED', 'DEAR_CLUB_MEMBERSHIP', ?, ?)`,
      [req.user.id, membershipId, category.name]
    );
    await connection.commit();
    return res.json({ success: true, message: 'Student marked as completed.' });
  } catch (error) {
    if (connection) await connection.rollback().catch(() => {});
    return sendError(res, error, 'Complete DEAR Book Club membership error');
  } finally {
    connection?.release();
  }
};

exports.transferMember = async (req, res) => {
  const category = categoryFromRequest(req, res);
  if (!category) return undefined;
  const membershipId = Number(req.params.id);
  if (!Number.isInteger(membershipId) || membershipId < 1) {
    return res.status(400).json({ success: false, message: 'Invalid membership ID.' });
  }
  const destination = req.body?.destination_category
    ? resolveClubCategory(req.body.destination_category)
    : null;
  if (req.body?.destination_category && !destination) {
    return res.status(400).json({ success: false, message: 'Choose a valid destination club category.' });
  }
  if (destination?.value === category.value) {
    return res.status(400).json({ success: false, message: 'Choose a different destination category.' });
  }
  const reason = req.body?.transfer_reason == null ? null : String(req.body.transfer_reason).trim();
  if (reason && reason.length > 2000) {
    return res.status(400).json({ success: false, message: 'Transfer reason cannot exceed 2,000 characters.' });
  }

  const ownerScope = adminOwnerScope(req.user, 'created_by');
  const studentOwnerScope = adminOwnerScope(req.user, 'owner_admin_id');
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [memberships] = await connection.query(
      `SELECT id, student_user_id, favorite_genre FROM dear_book_club_memberships
       WHERE id = ? AND category = ? AND status = 'ACTIVE'
       ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''} FOR UPDATE`,
      [membershipId, category.value, ...ownerScope.params]
    );
    if (!memberships.length) {
      await connection.rollback();
      return res.status(409).json({ success: false, message: 'Only an active membership can be transferred.' });
    }
    const member = memberships[0];
    const [students] = await connection.query(
      `SELECT id FROM users WHERE id = ?
       ${studentOwnerScope.clause ? `AND ${studentOwnerScope.clause}` : ''} FOR UPDATE`,
      [member.student_user_id, ...studentOwnerScope.params]
    );
    if (!students.length) {
      await connection.rollback();
      return res.status(404).json({ success: false, message: 'Student account not found.' });
    }
    if (destination) {
      const [existing] = await connection.query(
        `SELECT id FROM dear_book_club_memberships
         WHERE student_user_id = ? AND category = ? AND status = 'ACTIVE'
         LIMIT 1 FOR UPDATE`,
        [member.student_user_id, destination.value]
      );
      if (existing.length) {
        await connection.rollback();
        return res.status(409).json({
          success: false,
          code: 'ACTIVE_MEMBERSHIP_EXISTS',
          message: `This student already has an active ${destination.name} membership.`
        });
      }
    }
    await connection.query(
      `UPDATE dear_book_club_memberships
       SET status = 'TRANSFERRED', transferred_at = CURRENT_DATE,
           destination_category = ?, transfer_reason = ?, updated_by = ?
       WHERE id = ? ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''}`,
      [destination?.value || null, reason || null, req.user.id, membershipId, ...ownerScope.params]
    );
    let destinationMembershipId = null;
    if (destination) {
      const [result] = await connection.query(
        `INSERT INTO dear_book_club_memberships
           (student_user_id, category, status, joined_at, favorite_genre, notes,
            transferred_from_membership_id, created_by, updated_by)
         VALUES (?, ?, 'ACTIVE', CURRENT_DATE, ?, ?, ?, ?, ?)`,
        [
          member.student_user_id,
          destination.value,
          member.favorite_genre || null,
          reason ? `Transferred from ${category.name}: ${reason}` : `Transferred from ${category.name}.`,
          membershipId,
          req.user.id,
          req.user.id
        ]
      );
      destinationMembershipId = result.insertId;
    }
    await connection.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'DEAR_CLUB_MEMBER_TRANSFERRED', 'DEAR_CLUB_MEMBERSHIP', ?, ?)`,
      [req.user.id, membershipId, `${category.name} -> ${destination?.name || 'outside DEAR Book Club'}${reason ? `: ${reason}` : ''}`]
    );
    await connection.commit();
    return res.json({
      success: true,
      message: destination
        ? `Student transferred from ${category.name} to ${destination.name}.`
        : `Student transferred out of ${category.name}.`,
      destination_membership_id: destinationMembershipId
    });
  } catch (error) {
    if (connection) await connection.rollback().catch(() => {});
    return sendError(res, error, 'Transfer DEAR Book Club member error');
  } finally {
    connection?.release();
  }
};

exports.removeMember = async (req, res) => {
  const category = categoryFromRequest(req, res);
  if (!category) return undefined;
  const membershipId = Number(req.params.id);
  if (!Number.isInteger(membershipId) || membershipId < 1) {
    return res.status(400).json({ success: false, message: 'Invalid membership ID.' });
  }
  const ownerScope = adminOwnerScope(req.user, 'created_by');
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [rows] = await connection.query(
      `SELECT id, student_user_id, status FROM dear_book_club_memberships
       WHERE id = ? AND category = ? ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''} FOR UPDATE`,
      [membershipId, category.value, ...ownerScope.params]
    );
    if (!rows.length) {
      await connection.rollback();
      return res.status(404).json({ success: false, message: 'Membership not found in this category.' });
    }
    await connection.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'DEAR_CLUB_MEMBERSHIP_REMOVED', 'DEAR_CLUB_MEMBERSHIP', ?, ?)`,
      [req.user.id, membershipId, `${category.name}; student user ${rows[0].student_user_id}; status ${rows[0].status}`]
    );
    await connection.query(
      `DELETE FROM dear_book_club_memberships WHERE id = ?
       ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''}`,
      [membershipId, ...ownerScope.params]
    );
    await connection.commit();
    return res.json({ success: true, message: 'Membership removed. The student account was not changed.' });
  } catch (error) {
    if (connection) await connection.rollback().catch(() => {});
    return sendError(res, error, 'Remove DEAR Book Club membership error');
  } finally {
    connection?.release();
  }
};
