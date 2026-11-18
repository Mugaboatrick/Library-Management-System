const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { pool } = require('../config/db');
const { generateCustomerId } = require('../utils/customerUtils');
const { passwordStrengthError } = require('../utils/passwordStrength');
const {
  invitationTtlMinutes,
  createInvitationToken,
  invitationTokenHash,
  createSetupLink
} = require('../utils/adminInvitation');
const {
  TEMPORARY_PASSWORD_EXPIRY_HOURS,
  isTemporaryPasswordFormatValid
} = require('../utils/temporaryPassword');
const { isConfirmedSuperAdmin } = require('../utils/userRoles');
const { disconnectUserSessions } = require('../utils/socket');
const {
  getSmtpConfigStatus,
  sendSmtpTestEmail,
  sendTransactionalEmail,
  verifySmtpConnection
} = require('../utils/emailService');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const escapeHtml = (value) => String(value || '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

async function sendPasswordSetupEmail({ email, name, token, purpose, expiresInMinutes }) {
  const link = createSetupLink(token);
  const isInvite = purpose === 'INVITE';
  const subject = isInvite ? 'Set up your Hope Haven administrator account' : 'Reset your Hope Haven administrator password';
  const action = isInvite ? 'set up your administrator account' : 'reset your administrator password';
  const expiry = `The link expires in ${expiresInMinutes} minutes.`;
  const text = `Hello ${name},\n\nUse this secure, one-time link to ${action}:\n${link}\n\n${expiry} If you did not expect this message, contact the Super Admin.`;
  await sendTransactionalEmail({
    to: email,
    subject,
    text,
    html: `<p>Hello ${escapeHtml(name)},</p><p>Use this secure, one-time link to ${escapeHtml(action)}:</p><p><a href="${escapeHtml(link)}">Continue securely</a></p><p>${expiry} If you did not expect this message, contact the Super Admin.</p>`
  });
}

const writeAudit = async (db, actorId, action, targetId, details) => {
  await db.query(
    `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
     VALUES (?, ?, 'ADMIN', ?, ?)`,
    [actorId, action, targetId, JSON.stringify(details)]
  );
};

const randomInitialPassword = () => crypto.randomBytes(48).toString('hex');

exports.listRoles = async (req, res) => {
  try {
    const [roles] = await pool.query(
      `SELECT name, description, responsibility
       FROM roles WHERE is_admin = 1 ORDER BY CASE name
         WHEN 'SUPER_ADMIN' THEN 0
         WHEN 'SECONDARY_ADMIN' THEN 1
         WHEN 'TVET_ADMIN' THEN 2
         ELSE 3 END, name`
    );
    res.json({ success: true, data: roles });
  } catch (err) {
    console.error('List admin roles error:', err);
    res.status(500).json({ success: false, message: 'Could not load administrator roles' });
  }
};

exports.smtpStatus = (req, res) => {
  res.json({ success: true, data: getSmtpConfigStatus() });
};

exports.testSmtp = async (req, res) => {
  const email = String(req.user.email || '').trim();
  if (!EMAIL_RE.test(email)) {
    return res.status(400).json({ success: false, message: 'Your Super Admin account needs a valid email address to receive the test message' });
  }
  try {
    await sendSmtpTestEmail(email);
  } catch (error) {
    console.error('Super Admin SMTP test failed:', error.message);
    try {
      await writeAudit(pool, req.user.id, 'ADMIN_SMTP_TEST_FAILED', req.user.id, { recipient: email });
    } catch (auditError) {
      console.error('Could not record SMTP test failure:', auditError.message);
    }
    return res.status(502).json({
      success: false,
      message: error.code === 'SMTP_NOT_CONFIGURED'
        ? 'SMTP is not configured. Set the backend SMTP environment variables and restart the service.'
        : 'SMTP verification or test delivery failed. Check the backend mail settings and provider logs.'
    });
  }
  try {
    await writeAudit(pool, req.user.id, 'ADMIN_SMTP_TEST_SENT', req.user.id, { recipient: email });
  } catch (auditError) {
    console.error('Could not record successful SMTP test:', auditError.message);
  }
  return res.json({ success: true, message: `SMTP test email delivered to ${email}` });
};

exports.listAdmins = async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT u.id, u.first_name, u.last_name, u.email, u.customer_id, u.role,
              u.role_title, u.educational_responsibility,
              u.status, u.must_change_password, u.created_at, u.updated_at,
              r.description AS role_description,
              COALESCE(u.educational_responsibility, r.responsibility) AS responsibility
       FROM users u
       JOIN roles r ON r.name = u.role AND r.is_admin = 1
       WHERE u.status <> 'DELETED'
       ORDER BY CASE WHEN u.role = 'SUPER_ADMIN' THEN 0 ELSE 1 END, u.created_at, u.id`
    );
    res.json({ success: true, data: rows });
  } catch (err) {
    console.error('List administrators error:', err);
    res.status(500).json({ success: false, message: 'Could not load administrator accounts' });
  }
};

exports.listAuditLogs = async (req, res) => {
  try {
    const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 100, 1), 250);
    const [rows] = await pool.query(
      `SELECT a.id, a.action, a.entity_type, a.entity_id, a.details, a.ip_address, a.created_at,
              u.first_name AS actor_first_name, u.last_name AS actor_last_name, u.customer_id AS actor_customer_id
       FROM audit_logs a
       LEFT JOIN users u ON u.id = a.user_id
       LEFT JOIN roles r ON r.name = u.role
       WHERE a.entity_type = 'ADMIN'
          OR a.action = 'SUPER_ADMIN_ASSIGNED'
          OR (a.action = 'USER_LOGIN' AND a.entity_type = 'USER' AND r.is_admin = 1)
       ORDER BY a.created_at DESC, a.id DESC LIMIT ?`,
      [limit]
    );
    res.json({ success: true, data: rows });
  } catch (err) {
    console.error('List administrator audit logs error:', err);
    res.status(500).json({ success: false, message: 'Could not load administrator audit logs' });
  }
};

exports.createAdmin = async (req, res) => {
  const firstName = String(req.body.first_name || '').trim();
  const lastName = String(req.body.last_name || '').trim();
  const email = String(req.body.email || '').trim().toLowerCase();
  const role = String(req.body.role || '').trim().toUpperCase();
  const roleTitle = req.body.role_title === undefined
    ? null
    : String(req.body.role_title ?? '').trim();
  const requestedResponsibility = req.body.educational_responsibility;
  if (!firstName || !lastName || !EMAIL_RE.test(email) || !role) {
    return res.status(400).json({ success: false, message: 'Provide a full name, valid email address, and administrator role' });
  }
  if (roleTitle !== null && (!roleTitle || roleTitle.length > 100)) {
    return res.status(400).json({ success: false, message: 'Administrator role must be between 1 and 100 characters' });
  }
  if (requestedResponsibility !== undefined &&
      (!String(requestedResponsibility ?? '').trim() || String(requestedResponsibility ?? '').trim().length > 255)) {
    return res.status(400).json({ success: false, message: 'Educational responsibility must be between 1 and 255 characters' });
  }
  if (role === 'LIBRARIAN') {
    return res.status(400).json({ success: false, message: 'The legacy Librarian role cannot be assigned to new administrator accounts' });
  }
  if (role === 'SUPER_ADMIN') {
    return res.status(403).json({ success: false, message: 'The confirmed Super Admin account cannot be recreated through administrator management' });
  }
  if (firstName.length > 100 || lastName.length > 100 || email.length > 150) {
    return res.status(400).json({ success: false, message: 'Names must be 100 characters or fewer and email must be 150 characters or fewer' });
  }
  const deliveryMethod = String(req.body.delivery_method || 'EMAIL').trim().toUpperCase();
  if (!['EMAIL', 'LINK'].includes(deliveryMethod)) {
    return res.status(400).json({ success: false, message: 'Choose email delivery or a manual invitation link' });
  }
  let expiresInMinutes;
  try {
    expiresInMinutes = invitationTtlMinutes();
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
  try {
    createSetupLink('0'.repeat(64));
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
  if (deliveryMethod === 'EMAIL') {
    const configStatus = getSmtpConfigStatus();
    if (!configStatus.configured) {
      return res.status(503).json({
        success: false,
        message: 'SMTP is not configured. Use “Create and Copy Invitation Link” or configure the backend SMTP settings.',
        missing: configStatus.missing,
        invalid: configStatus.invalid
      });
    }
    const verification = await verifySmtpConnection();
    if (!verification.verified) {
      console.error('Administrator invitation SMTP verification failed:', verification.error?.message || verification.invalid);
      return res.status(503).json({
        success: false,
        message: 'SMTP connection or authentication failed. Verify the backend mail settings before sending invitations.'
      });
    }
  }

  let conn;
  try {
    conn = await pool.getConnection();
  } catch (err) {
    console.error('Create administrator database connection error:', err);
    return res.status(503).json({ success: false, message: 'Administrator service is temporarily unavailable' });
  }
  let created;
  let invitationToken;
  let invitationUrl;
  try {
    await conn.beginTransaction();
    const [roleRows] = await conn.query(
      'SELECT name, is_admin, responsibility FROM roles WHERE name = ? LIMIT 1 FOR UPDATE', [role]
    );
    if (roleRows.length !== 1 || Number(roleRows[0].is_admin) !== 1) {
      await conn.rollback();
      return res.status(400).json({ success: false, message: 'Choose a configured administrator role' });
    }
    const responsibility = requestedResponsibility === undefined
      ? roleRows[0].responsibility || null
      : String(requestedResponsibility ?? '').trim();
    const [existing] = await conn.query(
      'SELECT id FROM users WHERE LOWER(email) = LOWER(?) FOR UPDATE', [email]
    );
    if (existing.length) {
      await conn.rollback();
      return res.status(409).json({ success: false, message: 'That email address is already assigned to an account' });
    }

    const customerId = await generateCustomerId(role, conn);
    const passwordHash = await bcrypt.hash(randomInitialPassword(), 12);
    const [inserted] = await conn.query(
      `INSERT INTO users (first_name, last_name, email, password, role, role_id, role_title, educational_responsibility, customer_id, status, must_change_password)
       VALUES (?, ?, ?, ?, ?, (SELECT id FROM roles WHERE name = ?), ?, ?, ?, 'INVITED', 1)`,
      [firstName, lastName, email, passwordHash, role, role, roleTitle, responsibility, customerId]
    );
    const { token: rawToken, tokenHash } = createInvitationToken();
    invitationToken = rawToken;
    await conn.query(
      `INSERT INTO admin_password_tokens (user_id, token_hash, purpose, expires_at, created_by)
       VALUES (?, ?, 'INVITE', DATE_ADD(NOW(), INTERVAL ${expiresInMinutes} MINUTE), ?)`,
      [inserted.insertId, tokenHash, req.user.id]
    );
    invitationUrl = createSetupLink(rawToken);
    await writeAudit(conn, req.user.id, 'ADMIN_CREATED', inserted.insertId, {
      customer_id: customerId,
      email,
      role,
      role_title: roleTitle,
      educational_responsibility: responsibility,
      delivery_method: deliveryMethod
    });
    await conn.commit();
    created = {
      id: inserted.insertId,
      first_name: firstName,
      last_name: lastName,
      email,
      customer_id: customerId,
      role,
      role_title: roleTitle,
      responsibility,
      status: 'INVITED',
      invitation_url: invitationUrl,
      expires_in_minutes: expiresInMinutes
    };
  } catch (err) {
    try { await conn.rollback(); } catch (rollbackError) {
      console.error('Create administrator rollback error:', rollbackError.message);
    }
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ success: false, message: 'The email or customer ID is already in use' });
    }
    console.error('Create administrator error:', err.message);
    return res.status(500).json({ success: false, message: 'Administrator invitation could not be completed' });
  } finally {
    conn.release();
  }

  if (deliveryMethod === 'LINK') {
    return res.status(201).json({
      success: true,
      email_sent: false,
      message: 'Administrator account created. Share this single-use invitation link securely.',
      data: created
    });
  }

  try {
    await sendPasswordSetupEmail({
      email,
      name: `${firstName} ${lastName}`,
      token: invitationToken,
      purpose: 'INVITE',
      expiresInMinutes
    });
    try {
      await writeAudit(pool, req.user.id, 'ADMIN_INVITATION_EMAIL_SENT', created.id, { email });
    } catch (auditError) {
      console.error('Could not record administrator invitation delivery:', auditError.message);
    }
    const { invitation_url, ...publicAdmin } = created;
    return res.status(201).json({
      success: true,
      email_sent: true,
      message: 'Administrator invitation email delivered. The account activates after password setup.',
      data: publicAdmin
    });
  } catch (error) {
    console.error('Administrator invitation email delivery failed:', error.message);
    try {
      await writeAudit(pool, req.user.id, 'ADMIN_INVITATION_EMAIL_FAILED', created.id, { email });
    } catch (auditError) {
      console.error('Could not record administrator invitation delivery failure:', auditError.message);
    }
    return res.status(502).json({
      success: false,
      created: true,
      email_sent: false,
      message: 'The administrator account was created, but SMTP could not confirm delivery. Share this single-use invitation link manually.',
      data: created
    });
  }
};

exports.updateAdmin = async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const {
    first_name,
    last_name,
    email,
    role,
    role_title,
    educational_responsibility,
    status,
    permissions
  } = req.body;
  if (!Number.isInteger(id) || id < 1) {
    return res.status(400).json({ success: false, message: 'Invalid administrator ID' });
  }
  if (permissions !== undefined) {
    return res.status(400).json({
      success: false,
      message: 'Administrator permissions are inherited from the assigned role and cannot be granted individually'
    });
  }
  const normalizedEmail = email === undefined ? undefined : String(email).trim().toLowerCase();
  if (normalizedEmail !== undefined && !EMAIL_RE.test(normalizedEmail)) {
    return res.status(400).json({ success: false, message: 'Enter a valid email address' });
  }
  const normalizedRoleTitle = role_title === undefined ? undefined : String(role_title ?? '').trim();
  if (normalizedRoleTitle !== undefined && (!normalizedRoleTitle || normalizedRoleTitle.length > 100)) {
    return res.status(400).json({ success: false, message: 'Administrator role must be between 1 and 100 characters' });
  }
  const normalizedResponsibility = educational_responsibility === undefined
    ? undefined
    : String(educational_responsibility ?? '').trim();
  if (normalizedResponsibility !== undefined && (!normalizedResponsibility || normalizedResponsibility.length > 255)) {
    return res.status(400).json({ success: false, message: 'Educational responsibility must be between 1 and 255 characters' });
  }
  const normalizedStatus = status === undefined ? undefined : String(status).trim().toUpperCase();
  if (normalizedStatus !== undefined && !['ACTIVE', 'INVITED', 'SUSPENDED', 'INACTIVE'].includes(normalizedStatus)) {
    return res.status(400).json({ success: false, message: 'Invalid administrator account status' });
  }

  let conn;
  try {
    conn = await pool.getConnection();
  } catch (err) {
    console.error('Update administrator database connection error:', err);
    return res.status(503).json({ success: false, message: 'Administrator service is temporarily unavailable' });
  }
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query(
      `SELECT u.id, u.role, u.status, u.customer_id, u.email
       FROM users u JOIN roles r ON r.name = u.role AND r.is_admin = 1
       WHERE u.id = ? FOR UPDATE`,
      [id]
    );
    if (!rows.length) {
      await conn.rollback();
      return res.status(404).json({ success: false, message: 'Administrator account not found' });
    }
    const current = rows[0];
    if (current.role === 'SUPER_ADMIN' && !isConfirmedSuperAdmin(current)) {
      await conn.rollback();
      return res.status(409).json({ success: false, message: 'Only the confirmed Super Admin account may hold this access profile' });
    }
    if (current.status === 'DELETED') {
      await conn.rollback();
      return res.status(409).json({ success: false, message: 'Deleted administrator accounts cannot be changed' });
    }
    if (id === Number(req.user.id) && normalizedStatus && normalizedStatus !== 'ACTIVE') {
      await conn.rollback();
      return res.status(400).json({ success: false, message: 'You cannot deactivate or suspend your own signed-in account' });
    }

    let nextRole = current.role;
    if (role !== undefined) {
      nextRole = String(role).trim().toUpperCase();
      if (nextRole === 'LIBRARIAN' && current.role !== 'LIBRARIAN') {
        await conn.rollback();
        return res.status(400).json({ success: false, message: 'The legacy Librarian role cannot be assigned to another account' });
      }
      const [roleRows] = await conn.query(
        'SELECT id, is_admin FROM roles WHERE name = ? LIMIT 1', [nextRole]
      );
      if (roleRows.length !== 1 || Number(roleRows[0].is_admin) !== 1) {
        await conn.rollback();
        return res.status(400).json({ success: false, message: 'Choose a configured administrator role' });
      }
    }
    if (nextRole === 'SUPER_ADMIN' && !isConfirmedSuperAdmin(current)) {
      await conn.rollback();
      return res.status(403).json({ success: false, message: 'The Super Admin access profile is reserved for the confirmed account' });
    }
    const nextStatus = normalizedStatus || current.status;
    if (isConfirmedSuperAdmin(current) && (
      nextRole !== 'SUPER_ADMIN' ||
      nextStatus !== 'ACTIVE' ||
      (normalizedEmail !== undefined && normalizedEmail !== current.email.toLowerCase())
    )) {
      await conn.rollback();
      return res.status(400).json({ success: false, message: 'The confirmed Super Admin identity and active status must be preserved' });
    }
    if (current.role === 'SUPER_ADMIN' && (nextRole !== 'SUPER_ADMIN' || nextStatus !== 'ACTIVE')) {
      const [activeSuperAdmins] = await conn.query(
        `SELECT id FROM users WHERE role = 'SUPER_ADMIN' AND status = 'ACTIVE' FOR UPDATE`
      );
      if (activeSuperAdmins.length <= 1) {
        await conn.rollback();
        return res.status(400).json({ success: false, message: 'At least one active Super Admin must remain' });
      }
    }

    const nextFirstName = first_name === undefined ? null : String(first_name).trim();
    const nextLastName = last_name === undefined ? null : String(last_name).trim();
    if (nextFirstName !== null && !nextFirstName || nextLastName !== null && !nextLastName) {
      await conn.rollback();
      return res.status(400).json({ success: false, message: 'Administrator names cannot be blank' });
    }
    await conn.query(
      `UPDATE users SET session_version = CASE
           WHEN status <> ? OR role <> ? OR email <> COALESCE(?, email)
           THEN session_version + 1 ELSE session_version END,
         first_name = COALESCE(?, first_name),
         last_name = COALESCE(?, last_name),
         email = COALESCE(?, email),
         role_title = COALESCE(?, role_title),
         educational_responsibility = COALESCE(?, educational_responsibility),
         role = ?,
         role_id = (SELECT id FROM roles WHERE name = ?),
         status = ?
       WHERE id = ?`,
      [
        nextStatus,
        nextRole,
        normalizedEmail ?? null,
        nextFirstName,
        nextLastName,
        normalizedEmail ?? null,
        normalizedRoleTitle ?? null,
        normalizedResponsibility ?? null,
        nextRole,
        nextRole,
        nextStatus,
        id
      ]
    );

    await writeAudit(conn, req.user.id, 'ADMIN_UPDATED', id, {
      customer_id: current.customer_id,
      role: nextRole,
      role_title: normalizedRoleTitle,
      educational_responsibility: normalizedResponsibility,
      status: nextStatus
    });
    await conn.commit();
    res.json({ success: true, message: 'Administrator account updated' });
  } catch (err) {
    await conn.rollback();
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ success: false, message: 'That email address is already assigned to another account' });
    }
    console.error('Update administrator error:', err);
    res.status(500).json({ success: false, message: 'Administrator account could not be updated' });
  } finally {
    conn.release();
  }
};

exports.resetAdminPassword = async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  if (!Number.isInteger(id) || id < 1) {
    return res.status(400).json({ success: false, message: 'Invalid administrator ID' });
  }
  const temporaryPassword = req.body?.temporary_password;
  if (!isTemporaryPasswordFormatValid(temporaryPassword)) {
    return res.status(400).json({ success: false, message: 'A valid one-time temporary password is required' });
  }
  let conn;
  try {
    conn = await pool.getConnection();
  } catch (err) {
    console.error('Password reset database connection error:', err);
    return res.status(503).json({ success: false, message: 'Administrator service is temporarily unavailable' });
  }
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query(
      `SELECT u.id, u.email, u.customer_id, u.role, u.status
       FROM users u JOIN roles r ON r.name = u.role AND r.is_admin = 1
       WHERE u.id = ? FOR UPDATE`,
      [id]
    );
    if (!rows.length) {
      await conn.rollback();
      return res.status(404).json({ success: false, message: 'Administrator account not found' });
    }
    if (rows[0].status === 'DELETED') {
      await conn.rollback();
      return res.status(400).json({ success: false, message: 'Deleted administrator accounts cannot reset passwords' });
    }
    if (rows[0].role === 'SUPER_ADMIN' && !isConfirmedSuperAdmin(rows[0])) {
      await conn.rollback();
      return res.status(409).json({ success: false, message: 'Only the confirmed account may hold the Super Admin access profile' });
    }
    if (rows[0].status === 'INVITED') {
      await conn.rollback();
      return res.status(409).json({ success: false, message: 'Complete administrator invitation setup before resetting its password' });
    }
    if (rows[0].status !== 'ACTIVE') {
      await conn.rollback();
      return res.status(409).json({
        success: false,
        message: 'Only active administrator accounts can receive a temporary password'
      });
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
      `UPDATE admin_password_tokens SET revoked_at = NOW()
       WHERE user_id = ? AND used_at IS NULL AND revoked_at IS NULL`,
      [id]
    );
    await writeAudit(conn, req.user.id, 'ADMIN_PASSWORD_RESET', id, {
      customer_id: rows[0].customer_id || null,
      email: rows[0].email,
      expires_in_hours: TEMPORARY_PASSWORD_EXPIRY_HOURS
    });
    await conn.commit();
    disconnectUserSessions(id);
    res.set('Cache-Control', 'no-store');
    res.set('Pragma', 'no-cache');
    return res.json({
      success: true,
      message: 'Temporary password issued. The administrator must change it before accessing the system.',
      expires_at: expiresAt,
      expires_in_hours: TEMPORARY_PASSWORD_EXPIRY_HOURS
    });
  } catch (err) {
    try { await conn.rollback(); } catch (rollbackError) {
      console.error('Administrator password reset rollback error:', rollbackError.message);
    }
    console.error('Administrator temporary password reset error:', err);
    res.status(500).json({ success: false, message: 'Temporary password could not be generated' });
  } finally {
    conn.release();
  }
};

exports.deactivateAdmin = async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const confirmation = String(req.body.confirmation || '').trim();
  if (!Number.isInteger(id) || id < 1) {
    return res.status(400).json({ success: false, message: 'Invalid administrator ID' });
  }
  let conn;
  try {
    conn = await pool.getConnection();
  } catch (error) {
    console.error('Deactivate administrator database connection error:', error.message);
    return res.status(503).json({ success: false, message: 'Administrator service is temporarily unavailable' });
  }
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query(
      `SELECT u.id, u.customer_id, u.role, u.status
       FROM users u JOIN roles r ON r.name = u.role AND r.is_admin = 1
       WHERE u.id = ? FOR UPDATE`,
      [id]
    );
    if (!rows.length) {
      await conn.rollback();
      return res.status(404).json({ success: false, message: 'Administrator account not found' });
    }
    const target = rows[0];
    if (target.status === 'DELETED') {
      await conn.rollback();
      return res.status(409).json({ success: false, message: 'Deleted administrator accounts cannot be deactivated' });
    }
    if (target.customer_id === 'LIB0001') {
      await conn.rollback();
      return res.status(400).json({ success: false, message: 'The LIB0001 Super Admin account is protected from deactivation' });
    }
    if (id === Number(req.user.id)) {
      await conn.rollback();
      return res.status(400).json({ success: false, message: 'You cannot deactivate your own signed-in account' });
    }
    if (confirmation !== target.customer_id) {
      await conn.rollback();
      return res.status(400).json({ success: false, message: 'Enter the administrator Customer ID to confirm deactivation' });
    }
    if (target.role === 'SUPER_ADMIN' && target.status === 'ACTIVE') {
      const [activeSuperAdmins] = await conn.query(
        `SELECT id FROM users WHERE role = 'SUPER_ADMIN' AND status = 'ACTIVE' FOR UPDATE`
      );
      if (activeSuperAdmins.length <= 1) {
        await conn.rollback();
        return res.status(400).json({ success: false, message: 'At least one active Super Admin must remain' });
      }
    }
    await conn.query(
      `UPDATE users
       SET status = 'INACTIVE', must_change_password = 1,
           session_version = session_version + 1
       WHERE id = ?`,
      [id]
    );
    await conn.query(
      `UPDATE admin_password_tokens
       SET revoked_at = NOW()
       WHERE user_id = ? AND used_at IS NULL AND revoked_at IS NULL`,
      [id]
    );
    await writeAudit(conn, req.user.id, 'ADMIN_DEACTIVATED', id, {
      customer_id: target.customer_id,
      role: target.role,
      history_retained: true
    });
    await conn.commit();
    return res.json({
      success: true,
      message: 'Administrator deactivated. The account can be reactivated by a Super Admin; account records and history are retained.'
    });
  } catch (error) {
    try { await conn.rollback(); } catch (rollbackError) {
      console.error('Deactivate administrator rollback error:', rollbackError.message);
    }
    console.error('Deactivate administrator error:', error.message);
    return res.status(500).json({ success: false, message: 'Administrator could not be deactivated' });
  } finally {
    conn.release();
  }
};

exports.deleteAdmin = async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  const confirmation = String(req.body.confirmation || '').trim();
  if (!Number.isInteger(id) || id < 1) {
    return res.status(400).json({ success: false, message: 'Invalid administrator ID' });
  }
  let conn;
  try {
    conn = await pool.getConnection();
  } catch (err) {
    console.error('Delete administrator database connection error:', err);
    return res.status(503).json({ success: false, message: 'Administrator service is temporarily unavailable' });
  }
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query(
      `SELECT u.id, u.customer_id, u.role, u.status
       FROM users u JOIN roles r ON r.name = u.role AND r.is_admin = 1
       WHERE u.id = ? FOR UPDATE`,
      [id]
    );
    if (!rows.length) {
      await conn.rollback();
      return res.status(404).json({ success: false, message: 'Administrator account not found' });
    }
    const target = rows[0];
    if (target.customer_id === 'LIB0001') {
      await conn.rollback();
      return res.status(400).json({ success: false, message: 'The LIB0001 Super Admin account is protected from permanent deletion' });
    }
    if (id === Number(req.user.id)) {
      await conn.rollback();
      return res.status(400).json({ success: false, message: 'You cannot permanently delete your own signed-in account' });
    }
    if (confirmation !== target.customer_id) {
      await conn.rollback();
      return res.status(400).json({ success: false, message: 'Enter the administrator Customer ID to confirm permanent deletion' });
    }
    if (target.status === 'DELETED') {
      await conn.rollback();
      return res.status(409).json({ success: false, message: 'This administrator has already been permanently removed' });
    }
    if (target.role === 'SUPER_ADMIN' && target.status === 'ACTIVE') {
      const [activeSuperAdmins] = await conn.query(
        `SELECT id FROM users WHERE role = 'SUPER_ADMIN' AND status = 'ACTIVE' FOR UPDATE`
      );
      if (activeSuperAdmins.length <= 1) {
        await conn.rollback();
        return res.status(400).json({ success: false, message: 'At least one active Super Admin must remain' });
      }
    }

    const tombstonePassword = await bcrypt.hash(randomInitialPassword(), 12);
    await conn.query('DELETE FROM admin_password_tokens WHERE user_id = ?', [id]);
    await conn.query('DELETE FROM admin_permissions WHERE user_id = ?', [id]);
    await conn.query('DELETE FROM user_sidebar_preferences WHERE user_id = ?', [id]);
    await conn.query('DELETE FROM notifications WHERE user_id = ?', [id]);
    await conn.query('DELETE FROM bookmarks WHERE user_id = ?', [id]);
    await conn.query('DELETE FROM customer_cards WHERE user_id = ?', [id]);
    await conn.query('UPDATE messages SET sender_deleted = 1 WHERE sender_id = ?', [id]);
    await conn.query('UPDATE messages SET recipient_deleted = 1 WHERE recipient_id = ?', [id]);
    const [profileImageColumns] = await conn.query(
      `SELECT 1 FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'profile_image'`
    );
    if (profileImageColumns.length) {
      await conn.query('UPDATE users SET profile_image = NULL WHERE id = ?', [id]);
    }
    await conn.query(
      `UPDATE users
       SET first_name = 'Deleted', last_name = 'Administrator',
           email = ?, phone = NULL, password = ?,
           status = 'DELETED', must_change_password = 1,
           session_version = session_version + 1
       WHERE id = ?`,
      [`deleted-admin-${id}@deleted.invalid`, tombstonePassword, id]
    );
    await conn.query(
      `UPDATE audit_logs SET details = ?
       WHERE entity_type = 'ADMIN' AND entity_id = ?`,
      [JSON.stringify({
        account_reference: target.customer_id,
        former_role: target.role,
        personal_details_anonymized: true
      }), id]
    );
    await writeAudit(conn, req.user.id, 'ADMIN_PERMANENTLY_DELETED', id, {
      customer_id: target.customer_id,
      former_role: target.role,
      personal_account_data_anonymized: true,
      historical_records_retained: true
    });
    await conn.commit();
    res.json({
      success: true,
      message: 'Administrator account permanently removed. Sign-in details were anonymized, active sessions were invalidated, and historical records were retained.'
    });
  } catch (err) {
    try { await conn.rollback(); } catch (rollbackError) {
      console.error('Permanent administrator deletion rollback error:', rollbackError.message);
    }
    console.error('Permanent administrator deletion error:', err.message);
    res.status(500).json({ success: false, message: 'Administrator account could not be permanently deleted' });
  } finally {
    conn.release();
  }
};

exports.listAdminInvitations = async (req, res) => {
  const userId = Number.parseInt(req.params.id, 10);
  if (!Number.isInteger(userId) || userId < 1) {
    return res.status(400).json({ success: false, message: 'Invalid administrator ID' });
  }
  try {
    const [adminRows] = await pool.query(
      `SELECT u.id
       FROM users u JOIN roles r ON r.name = u.role AND r.is_admin = 1
       WHERE u.id = ? AND u.status <> 'DELETED'`,
      [userId]
    );
    if (!adminRows.length) {
      return res.status(404).json({ success: false, message: 'Administrator account not found' });
    }
    const [rows] = await pool.query(
      `SELECT id, purpose, created_at, expires_at, used_at, revoked_at,
              CASE
                WHEN revoked_at IS NOT NULL THEN 'REVOKED'
                WHEN used_at IS NOT NULL THEN 'ACCEPTED'
                WHEN expires_at <= NOW() THEN 'EXPIRED'
                ELSE 'PENDING'
              END AS status
       FROM admin_password_tokens
       WHERE user_id = ?
       ORDER BY created_at DESC, id DESC`,
      [userId]
    );
    return res.json({ success: true, data: rows });
  } catch (error) {
    console.error('List administrator invitations error:', error.message);
    return res.status(503).json({ success: false, message: 'Invitation history is temporarily unavailable' });
  }
};

exports.revokeAdminInvitation = async (req, res) => {
  const userId = Number.parseInt(req.params.id, 10);
  const invitationId = Number.parseInt(req.params.invitationId, 10);
  if (!Number.isInteger(userId) || userId < 1 || !Number.isInteger(invitationId) || invitationId < 1) {
    return res.status(400).json({ success: false, message: 'Invalid administrator or invitation ID' });
  }
  let conn;
  try {
    conn = await pool.getConnection();
  } catch (error) {
    console.error('Revoke administrator invitation database connection error:', error.message);
    return res.status(503).json({ success: false, message: 'Invitation management is temporarily unavailable' });
  }
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query(
      `SELECT id, purpose, used_at, revoked_at, expires_at,
              (expires_at <= NOW()) AS is_expired
       FROM admin_password_tokens
       WHERE id = ? AND user_id = ? FOR UPDATE`,
      [invitationId, userId]
    );
    if (!rows.length || rows[0].purpose !== 'INVITE') {
      await conn.rollback();
      return res.status(404).json({ success: false, message: 'Invitation not found' });
    }
    if (rows[0].revoked_at) {
      await conn.rollback();
      return res.status(409).json({ success: false, message: 'This invitation has already been revoked' });
    }
    if (rows[0].used_at) {
      await conn.rollback();
      return res.status(409).json({ success: false, message: 'This invitation has already been accepted' });
    }
    if (Number(rows[0].is_expired)) {
      await conn.rollback();
      return res.status(409).json({ success: false, message: 'This invitation has expired and cannot be revoked' });
    }
    await conn.query(
      'UPDATE admin_password_tokens SET revoked_at = NOW() WHERE id = ? AND user_id = ? AND used_at IS NULL AND revoked_at IS NULL',
      [invitationId, userId]
    );
    await writeAudit(conn, req.user.id, 'ADMIN_INVITATION_REVOKED', userId, { invitation_id: invitationId });
    await conn.commit();
    return res.json({ success: true, message: 'Invitation revoked' });
  } catch (error) {
    try { await conn.rollback(); } catch (rollbackError) {
      console.error('Revoke invitation rollback error:', rollbackError.message);
    }
    console.error('Revoke administrator invitation error:', error.message);
    return res.status(503).json({ success: false, message: 'Invitation could not be revoked; try again later' });
  } finally {
    conn.release();
  }
};

exports.reissueAdminInvitation = async (req, res) => {
  const userId = Number.parseInt(req.params.id, 10);
  if (!Number.isInteger(userId) || userId < 1) {
    return res.status(400).json({ success: false, message: 'Invalid administrator ID' });
  }
  let expiresInMinutes;
  try {
    expiresInMinutes = invitationTtlMinutes();
    createSetupLink('0'.repeat(64));
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
  let conn;
  try {
    conn = await pool.getConnection();
  } catch (error) {
    console.error('Reissue administrator invitation database connection error:', error.message);
    return res.status(503).json({ success: false, message: 'Invitation management is temporarily unavailable' });
  }
  let invitationUrl;
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query(
      `SELECT u.id, u.first_name, u.last_name, u.email, u.status, u.must_change_password
       FROM users u JOIN roles r ON r.name = u.role AND r.is_admin = 1
       WHERE u.id = ? AND u.status <> 'DELETED' FOR UPDATE`,
      [userId]
    );
    if (!rows.length) {
      await conn.rollback();
      return res.status(404).json({ success: false, message: 'Administrator account not found' });
    }
    const admin = rows[0];
    if (admin.status !== 'INVITED' || Number(admin.must_change_password) !== 1) {
      await conn.rollback();
      return res.status(409).json({ success: false, message: 'A new invitation can only be issued before the administrator completes password setup' });
    }

    await conn.query(
      `UPDATE admin_password_tokens
       SET revoked_at = NOW()
       WHERE user_id = ? AND purpose = 'INVITE' AND used_at IS NULL
         AND revoked_at IS NULL AND expires_at > NOW()`,
      [userId]
    );
    const { token, tokenHash } = createInvitationToken();
    await conn.query(
      `INSERT INTO admin_password_tokens (user_id, token_hash, purpose, expires_at, created_by)
       VALUES (?, ?, 'INVITE', DATE_ADD(NOW(), INTERVAL ${expiresInMinutes} MINUTE), ?)`,
      [userId, tokenHash, req.user.id]
    );
    invitationUrl = createSetupLink(token);
    await writeAudit(conn, req.user.id, 'ADMIN_INVITATION_REISSUED', userId, { email: admin.email });
    await conn.commit();
    return res.json({
      success: true,
      message: 'A replacement invitation was created. Previous pending links for this administrator were revoked.',
      data: { invitation_url: invitationUrl, expires_in_minutes: expiresInMinutes }
    });
  } catch (error) {
    try { await conn.rollback(); } catch (rollbackError) {
      console.error('Reissue invitation rollback error:', rollbackError.message);
    }
    console.error('Reissue administrator invitation error:', error.message);
    return res.status(503).json({ success: false, message: 'A replacement invitation could not be created; try again later' });
  } finally {
    conn.release();
  }
};

exports.validatePasswordSetup = async (req, res) => {
  const token = String(req.body.token || '').trim();
  if (!/^[a-f0-9]{64}$/i.test(token)) {
    return res.status(400).json({ success: false, message: 'This invitation link is invalid' });
  }
  try {
    const [rows] = await pool.query(
      `SELECT u.first_name, u.last_name, u.email, u.role, u.status,
              r.responsibility, t.purpose, t.expires_at, t.used_at, t.revoked_at,
              (t.expires_at <= NOW()) AS is_expired
       FROM admin_password_tokens t
       JOIN users u ON u.id = t.user_id
       JOIN roles r ON r.name = u.role AND r.is_admin = 1
       WHERE t.token_hash = ?
       LIMIT 1`,
      [invitationTokenHash(token)]
    );
    if (!rows.length) {
      return res.status(400).json({ success: false, message: 'This invitation link is invalid' });
    }
    if (rows[0].revoked_at) {
      return res.status(400).json({ success: false, message: 'This invitation has been revoked' });
    }
    if (rows[0].used_at) {
      return res.status(400).json({ success: false, message: 'This invitation has already been used' });
    }
    if (Number(rows[0].is_expired)) {
      return res.status(400).json({ success: false, message: 'This invitation has expired' });
    }
    if (!['INVITED', 'ACTIVE', 'SUSPENDED', 'INACTIVE'].includes(rows[0].status)) {
      return res.status(400).json({ success: false, message: 'This invitation is no longer active' });
    }
    return res.json({
      success: true,
      data: {
        first_name: rows[0].first_name,
        last_name: rows[0].last_name,
        email: rows[0].email,
        role: rows[0].role,
        status: rows[0].status,
        responsibility: rows[0].responsibility,
        purpose: rows[0].purpose,
        expires_at: rows[0].expires_at
      }
    });
  } catch (error) {
    console.error('Validate administrator password setup link error:', error.message);
    return res.status(503).json({ success: false, message: 'Password setup service is temporarily unavailable. Please try again later.' });
  }
};

exports.completePasswordSetup = async (req, res) => {
  const token = String(req.body.token || '').trim();
  const password = String(req.body.password || '');
  if (!/^[a-f0-9]{64}$/i.test(token)) {
    return res.status(400).json({ success: false, message: 'This password setup link is invalid or expired' });
  }
  const passwordError = passwordStrengthError(password);
  if (passwordError) {
    return res.status(400).json({ success: false, message: passwordError });
  }

  let conn;
  try {
    conn = await pool.getConnection();
  } catch (err) {
    console.error('Complete password setup database connection error:', err);
    return res.status(503).json({ success: false, message: 'Password setup is temporarily unavailable' });
  }
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query(
      `SELECT t.id AS token_id, t.user_id, t.purpose, t.used_at, t.revoked_at,
              (t.expires_at <= NOW()) AS is_expired, u.role, u.status
       FROM admin_password_tokens t
       JOIN users u ON u.id = t.user_id
       JOIN roles r ON r.name = u.role AND r.is_admin = 1
       WHERE t.token_hash = ?
       FOR UPDATE`,
      [invitationTokenHash(token)]
    );
    if (!rows.length) {
      await conn.rollback();
      return res.status(400).json({ success: false, message: 'This invitation link is invalid' });
    }
    if (rows[0].revoked_at) {
      await conn.rollback();
      return res.status(400).json({ success: false, message: 'This invitation has been revoked' });
    }
    if (rows[0].used_at) {
      await conn.rollback();
      return res.status(400).json({ success: false, message: 'This invitation has already been used' });
    }
    if (Number(rows[0].is_expired)) {
      await conn.rollback();
      return res.status(400).json({ success: false, message: 'This invitation has expired' });
    }
    if (!['INVITED', 'ACTIVE', 'SUSPENDED', 'INACTIVE'].includes(rows[0].status)) {
      await conn.rollback();
      return res.status(400).json({ success: false, message: 'This invitation is no longer active' });
    }
    const passwordHash = await bcrypt.hash(password, 12);
    const nextStatus = rows[0].status === 'INVITED' ? 'ACTIVE' : rows[0].status;
    await conn.query(
      `UPDATE users
       SET password = ?, must_change_password = 0, temporary_password_expires_at = NULL, status = ?,
           session_version = session_version + 1
       WHERE id = ?`,
      [passwordHash, nextStatus, rows[0].user_id]
    );
    const [tokenUpdate] = await conn.query(
      'UPDATE admin_password_tokens SET used_at = NOW() WHERE id = ? AND used_at IS NULL AND revoked_at IS NULL',
      [rows[0].token_id]
    );
    if (tokenUpdate.affectedRows !== 1) {
      await conn.rollback();
      return res.status(409).json({ success: false, message: 'This invitation is no longer available' });
    }
    await writeAudit(conn, rows[0].user_id, 'ADMIN_PASSWORD_SETUP_COMPLETED', rows[0].user_id, {
      purpose: rows[0].purpose
    });
    await conn.commit();
    res.json({ success: true, message: 'Password set successfully. You can now sign in.' });
  } catch (err) {
    try { await conn.rollback(); } catch (rollbackError) {
      console.error('Complete password setup rollback error:', rollbackError.message);
    }
    console.error('Complete administrator password setup error:', err.message);
    res.status(503).json({ success: false, message: 'Password setup could not be completed because the service is temporarily unavailable. Please try again.' });
  } finally {
    conn.release();
  }
};
