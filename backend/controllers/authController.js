const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const path = require('path');
const fs = require('fs');
const { pool } = require('../config/db');
const { generateCustomerId, generateCardNumber } = require('../utils/customerUtils');
const { generateCustomerQR, decryptPayload } = require('../utils/qrGenerator');
const { resolveCustomerIdByExactQr } = require('../utils/qrLoginLookup');
const settingsController = require('./settingsController');
const { passwordStrengthError } = require('../utils/passwordStrength');
const { getOutstandingBalance } = require('../utils/fineUtils');
const { getRoleId, resolveUserRole } = require('../utils/userRoles');
const { adminOwnerId } = require('../utils/dataOwnership');
const { setSessionCookie, clearSessionCookie } = require('../utils/sessionCookie');
const { disconnectUserSessions } = require('../utils/socket');

const isAdministratorRole = (role) => [
  'SUPER_ADMIN', 'SECONDARY_ADMIN', 'TVET_ADMIN', 'LIBRARIAN'
].includes(String(role || '').toUpperCase());

// Register a new user (student/teacher register themselves; guest created by librarian)
exports.register = async (req, res) => {
  try {
    const { first_name, last_name, email, phone, password, role = 'STUDENT', class_name } = req.body;

    if (!first_name || !last_name || !email || !password) {
      return res.status(400).json({ success: false, message: 'Please provide all required fields' });
    }

    const pwError = passwordStrengthError(password);
    if (pwError) {
      return res.status(400).json({ success: false, message: pwError });
    }

    const allowedRole = String(role).toUpperCase();
    if (!['STUDENT', 'TEACHER', 'GUEST'].includes(allowedRole)) {
      return res.status(400).json({ success: false, message: 'Invalid role' });
    }

    // Check if email exists
    const [exist] = await pool.query('SELECT id FROM users WHERE email = ?', [email]);
    if (exist.length > 0) {
      return res.status(409).json({ success: false, message: 'Email already registered' });
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    const customerId = await generateCustomerId(allowedRole);
    const roleId = await getRoleId(pool, allowedRole);

    const [result] = await pool.query(
      `INSERT INTO users (first_name, last_name, email, phone, password, role, role_id, customer_id, status, owner_admin_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?)`,
      [first_name, last_name, email, phone || null, hashedPassword, allowedRole, roleId, customerId, adminOwnerId(req.user)]
    );

    const userId = result.insertId;

    // Generate QR card (with full member info embedded)
    const cardNumber = generateCardNumber(customerId);
    const qr = await generateCustomerQR(customerId, userId, {
      first_name,
      last_name,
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

    // Audit log
    await pool.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'USER_REGISTER', 'USER', ?, ?)`,
      [userId, userId, `Registered as ${allowedRole} with ${customerId}`]
    );

    res.status(201).json({
      success: true,
      message: 'Registration successful',
      user: { id: userId, first_name, last_name, email, role: allowedRole, customer_id: customerId }
    });
  } catch (err) {
    console.error('Register error:', err);
    res.status(500).json({ success: false, message: 'Server error', error: err.message });
  }
};

// Login
exports.login = async (req, res) => {
  try {
    const { email, username, password } = req.body;
    const useUsername = Boolean(username);

    if ((!email && !username) || !password) {
      return res.status(400).json({ success: false, message: 'Username or email and password are required' });
    }

    // Username sign-in accepts any supported account role, not only students:
    // teachers, guests and librarian-issued accounts must be able to sign in
    // with the temporary password they were given.
    const [rows] = useUsername
      ? await pool.query(
        `SELECT id, first_name, last_name, email, phone, role, role_id, customer_id, status, blocked_reason, profile_image, password, must_change_password, session_version,
                (must_change_password = 1 AND temporary_password_expires_at IS NOT NULL AND temporary_password_expires_at <= NOW()) AS temporary_password_expired
         FROM users WHERE customer_id = ? AND role IN ('STUDENT','TEACHER','GUEST')`,
        [String(username).trim().toUpperCase()]
      )
      : await pool.query(
        `SELECT id, first_name, last_name, email, phone, role, role_id, customer_id, status, blocked_reason, profile_image, password, must_change_password, session_version,
                (must_change_password = 1 AND temporary_password_expires_at IS NOT NULL AND temporary_password_expires_at <= NOW()) AS temporary_password_expired
         FROM users WHERE email = ?`,
        [String(email).trim()]
      );

    if (rows.length === 0) {
      return res.status(401).json({ success: false, message: 'Invalid credentials' });
    }

    const user = rows[0];
    const valid = await bcrypt.compare(password, user.password);
    if (!valid) {
      return res.status(401).json({ success: false, message: 'Invalid credentials' });
    }
    if (Number(user.must_change_password) === 1 && Number(user.temporary_password_expired) === 1) {
      return res.status(403).json({
        success: false,
        code: 'TEMPORARY_PASSWORD_EXPIRED',
        message: 'This temporary password has expired. Ask the Super Admin to issue a new one.'
      });
    }

    if (user.status === 'BLOCKED') {
      return res.status(403).json({
        success: false,
        message: `Account blocked: ${user.blocked_reason || 'Outstanding fines'}`
      });
    }

    if (user.status !== 'ACTIVE') {
      return res.status(403).json({ success: false, message: 'This account is not active. Contact the librarian.' });
    }

    const resolvedRole = await resolveUserRole(pool, user);
    if (!resolvedRole) {
      return res.status(403).json({
        success: false,
        message: 'This account has an invalid or inconsistent role assignment. Please contact the librarian.'
      });
    }
    user.role = resolvedRole;

    // Email & password sign-in for members is only allowed when the library
    // manager has granted it (librarians always have email login).
    if (!useUsername && !isAdministratorRole(user.role) && !settingsController.isEmailLoginAllowed()) {
      return res.status(403).json({
        success: false,
        message: 'Email & password login is disabled. Sign in by scanning your QR card.'
      });
    }

    // Generate token
    const token = jwt.sign(
      { id: user.id, email: user.email, role: user.role, session_version: Number(user.session_version || 0) },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
    );
    setSessionCookie(res, token);

    // Fetch QR card
    const [cards] = await pool.query(
      `SELECT id, card_number, qr_code_url, status FROM customer_cards WHERE user_id = ? ORDER BY id DESC LIMIT 1`,
      [user.id]
    );

    await pool.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'USER_LOGIN', 'USER', ?, 'Login successful')`,
      [user.id, user.id]
    );

    res.json({
      success: true,
      // The client sends the member straight to the mandatory change-password
      // page instead of the dashboard; the backend gate blocks everything else
      // until the password is replaced.
      must_change_password: Boolean(user.must_change_password),
      message: user.must_change_password
        ? 'Welcome! For your security, please create a new password before continuing.'
        : 'Login successful',
      user: {
        id: user.id,
        first_name: user.first_name,
        last_name: user.last_name,
        email: user.email,
        phone: user.phone,
        role: user.role,
        is_admin: Boolean(user.is_admin),
        responsibility: user.responsibility || null,
        customer_id: user.customer_id,
        status: user.status,
        profile_image: user.profile_image,
        must_change_password: Boolean(user.must_change_password),
        card: cards[0] || null
      }
    });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// Login via QR code scan (primary method)
exports.loginWithQR = async (req, res) => {
  try {
    const qr_code = req.body.qr_code || req.body.qr_data;
    if (!qr_code) {
      return res.status(400).json({ success: false, message: 'QR code data is required' });
    }

    // Strip non-printable characters a camera can inject (BOM, ZWSP, etc.)
    // without flattening the label/value structure of the printed member card.
    const rawQr = String(qr_code)
      .replace(/[\uFEFF\u200B-\u200D\u2060]/g, '')
      .replace(/\r\n?/g, '\n')
      .trim();
    if (rawQr.length > 2048) {
      return res.status(400).json({ success: false, message: 'QR code data is invalid' });
    }
    const payload = decryptPayload(rawQr);
    let customerId = payload ? payload.customer_id : null;

    // Older cards are accepted only when their complete QR value exactly
    // matches a registered ID/card record; partial serial matches are unsafe.
    if (!customerId) {
      customerId = await resolveCustomerIdByExactQr(pool, rawQr);
    }

    if (!customerId) {
      return res.status(400).json({
        success: false,
        message: 'Invalid or unrecognized QR code'
      });
    }

    // Lookup user by customer_id
    const [rows] = await pool.query(
      `SELECT id, first_name, last_name, email, phone, role, role_id, customer_id, status, profile_image, must_change_password, temporary_password_expires_at, session_version
       FROM users WHERE customer_id = ?`,
      [customerId]
    );

    if (rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Customer not found' });
    }

    const user = rows[0];

    if (user.status !== 'ACTIVE') {
      return res.status(403).json({
        success: false,
        message: user.status === 'BLOCKED'
          ? `Account blocked: ${user.blocked_reason || 'Outstanding fines'}`
          : 'This account is not active. Contact the librarian.'
      });
    }

    const resolvedRole = await resolveUserRole(pool, user);
    if (!resolvedRole) {
      return res.status(403).json({
        success: false,
        message: 'This account has an invalid or inconsistent role assignment. Please contact the librarian.'
      });
    }
    user.role = resolvedRole;

    if (Number(user.must_change_password) === 1 && user.temporary_password_expires_at) {
      return res.status(403).json({
        success: false,
        code: 'TEMPORARY_PASSWORD_REQUIRED',
        message: 'Sign in with the temporary password before setting a new password.'
      });
    }

    // Generate token
    const token = jwt.sign(
      { id: user.id, email: user.email, role: user.role, session_version: Number(user.session_version || 0) },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
    );
    setSessionCookie(res, token);

    // Fetch QR card
    const [cards] = await pool.query(
      `SELECT id, card_number, qr_code_url, status FROM customer_cards WHERE user_id = ? ORDER BY id DESC LIMIT 1`,
      [user.id]
    );

    await pool.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'USER_LOGIN_QR', 'USER', ?, 'Logged in via QR code')`,
      [user.id, user.id]
    );

    res.json({
      success: true,
      must_change_password: Boolean(user.must_change_password),
      message: user.must_change_password
        ? 'Welcome! For your security, please create a new password before continuing.'
        : 'Login successful (QR code)',
      user: {
        id: user.id,
        first_name: user.first_name,
        last_name: user.last_name,
        email: user.email,
        phone: user.phone,
        role: user.role,
        is_admin: Boolean(user.is_admin),
        responsibility: user.responsibility || null,
        customer_id: user.customer_id,
        status: user.status,
        profile_image: user.profile_image,
        must_change_password: Boolean(user.must_change_password),
        card: cards[0] || null
      }
    });
  } catch (err) {
    console.error('QR login error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// Regenerate the logged-in user's own QR card (self-service)
exports.regenerateMyQR = async (req, res) => {
  try {
    const userId = req.user.id;
    const [userRows] = await pool.query(
      'SELECT customer_id, first_name, last_name, email, phone, status, class_name, role, created_at FROM users WHERE id = ?', [userId]
    );
    if (userRows.length === 0) return res.status(404).json({ success: false, message: 'User not found' });
    const usr = userRows[0];

    // Generate fresh QR card with full member info
    const cardNumber = generateCardNumber(usr.customer_id);
    const qr = await generateCustomerQR(usr.customer_id, userId, {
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
      [userId, cardNumber, qr.url, qr.data]
    );

    // Deactivate old cards
    await pool.query(
      `UPDATE customer_cards SET status = 'REPLACED'
       WHERE user_id = ? AND id != ?`, [userId, result.insertId]
    );

    await pool.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'QR_REGENERATED_SELF', 'CARD', ?, 'User regenerated own QR card')`,
      [userId, result.insertId]
    );

    res.status(201).json({
      success: true,
      message: 'QR card regenerated',
      card: { id: result.insertId, card_number: cardNumber, qr_code_url: qr.url, qr_code_data: qr.data }
    });
  } catch (err) {
    console.error('Regenerate QR error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// Get current user profile
exports.getMe = async (req, res) => {
  try {
    const userId = req.user.id;

    const [rows] = await pool.query(
`SELECT id, first_name, last_name, email, phone, profile_image, role, role_id, customer_id, status, class_name,
blocked_reason, created_at, must_change_password
       FROM users WHERE id = ?`,
      [userId]
    );

    if (rows.length === 0) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    rows[0].role = req.user.role;
    rows[0].is_super_admin = req.user.role === 'SUPER_ADMIN';
    rows[0].is_admin = Boolean(req.user.is_admin);
    rows[0].responsibility = req.user.responsibility || null;

    const [cards] = await pool.query(
      `SELECT id, card_number, qr_code_url, qr_code_data, status, issued_at
       FROM customer_cards WHERE user_id = ? ORDER BY id DESC LIMIT 1`,
      [userId]
    );

    // Current borrowing count
    const [[borrowCount]] = await pool.query(
      `SELECT COUNT(*) AS count FROM borrowings WHERE user_id = ? AND status IN ('BORROWED','OVERDUE')`,
      [userId]
    );

    // Counts PARTIAL fines and subtracts payments, so the figure a member is shown
    // is what they still owe.
    const outstanding = await getOutstandingBalance(userId);

    res.json({
      success: true,
      user: rows[0],
      card: cards[0] || null,
      activeBorrowings: borrowCount?.count || 0,
      unpaidFines: outstanding.total,
      unpaidFinesByCurrency: outstanding.byCurrency
    });
  } catch (err) {
    console.error('Get me error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// Upload / update profile image
exports.uploadProfileImage = async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'No image file provided' });
    }

    const userId = req.user.id;
    const urlPath = `/uploads/profiles/${req.file.filename}`;

    // Remove previous profile image file if any
    const [prev] = await pool.query('SELECT profile_image FROM users WHERE id = ?', [userId]);
    const oldImage = prev[0]?.profile_image || null;
    if (oldImage) {
      try {
        const oldFile = path.join(__dirname, '..', oldImage.replace(/^\/uploads/, 'uploads'));
        if (fs.existsSync(oldFile)) {
          fs.unlink(oldFile, () => {});
        }
      } catch (e) {
        // ignore file deletion errors
      }
    }

    await pool.query('UPDATE users SET profile_image = ? WHERE id = ?', [urlPath, userId]);
    try {
      await pool.query(
        `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
         VALUES (?, 'PROFILE_PHOTO_UPDATED', 'USER', ?, ?)`,
        [userId, userId, JSON.stringify({ from: oldImage, to: urlPath })]
      );
    } catch (e) {
      // ignore audit log errors
    }

    res.json({ success: true, message: 'Profile image updated', profile_image: urlPath });
  } catch (err) {
    console.error('Upload profile image error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// Remove profile image
exports.removeProfileImage = async (req, res) => {
  try {
    const userId = req.user.id;
    const [prev] = await pool.query('SELECT profile_image FROM users WHERE id = ?', [userId]);

    if (!prev[0]?.profile_image) {
      return res.json({ success: true, message: 'No profile image set' });
    }

    const oldImage = prev[0].profile_image;
    try {
      const oldFile = path.join(__dirname, '..', oldImage.replace(/^\/uploads/, 'uploads'));
      if (fs.existsSync(oldFile)) {
        fs.unlink(oldFile, () => {});
      }
    } catch (e) {
      // ignore
    }

    await pool.query('UPDATE users SET profile_image = NULL WHERE id = ?', [userId]);
    try {
      await pool.query(
        `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
         VALUES (?, 'PROFILE_PHOTO_REMOVED', 'USER', ?, ?)`,
        [userId, userId, JSON.stringify({ from: oldImage, to: null })]
      );
    } catch (e) {
      // ignore
    }
    res.json({ success: true, message: 'Profile image removed' });
  } catch (err) {
    console.error('Remove profile image error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// Change password
exports.changePassword = async (req, res) => {
  try {
    const { old_password, new_password } = req.body;
    const userId = req.user.id;

    if (!old_password || !new_password) {
      return res.status(400).json({ success: false, message: 'Old and new password required' });
    }

    const pwError = passwordStrengthError(new_password);
    if (pwError) {
      return res.status(400).json({ success: false, message: pwError });
    }

    const [rows] = await pool.query(
      `SELECT password, role, email, must_change_password, session_version,
              (must_change_password = 1 AND temporary_password_expires_at IS NOT NULL
                AND temporary_password_expires_at <= NOW()) AS temporary_password_expired
       FROM users WHERE id = ?`,
      [userId]
    );
    if (rows.length === 0) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }
    if (Number(rows[0].temporary_password_expired) === 1) {
      return res.status(403).json({
        success: false,
        code: 'TEMPORARY_PASSWORD_EXPIRED',
        message: 'This temporary password has expired. Ask the Super Admin to issue a new one.'
      });
    }

    const valid = await bcrypt.compare(old_password, rows[0].password);
    if (!valid) {
      return res.status(400).json({ success: false, message: 'Old password is incorrect' });
    }

    // Never accept the temporary password as the permanent one — that would
    // leave the account on a password the librarian knows.
    if (await bcrypt.compare(new_password, rows[0].password)) {
      return res.status(400).json({
        success: false,
        message: 'Your new password must be different from your current temporary password.'
      });
    }

    const hashed = await bcrypt.hash(new_password, 10);
    // Clearing the flag is what actually releases the account from the gate in
    // the auth middleware.
    await pool.query(
      'UPDATE users SET password = ?, must_change_password = 0, temporary_password_expires_at = NULL, session_version = session_version + 1 WHERE id = ?',
      [hashed, userId]
    );
    disconnectUserSessions(userId);

    await pool.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'PASSWORD_CHANGED', 'USER', ?, ?)`,
      [userId, userId, rows[0].must_change_password ? 'Temporary password replaced (first login)' : 'Password changed by user']
    );

    // Re-issue the token so the session is not left carrying the pre-change
    // credential, and report the state the client should now hold.
    const token = jwt.sign(
      { id: userId, role: rows[0].role, email: rows[0].email, session_version: Number(rows[0].session_version || 0) + 1 },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
    );
    setSessionCookie(res, token);

    res.json({
      success: true,
      message: 'Password changed successfully',
      must_change_password: false
    });
  } catch (err) {
    console.error('Change password error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

exports.logout = (req, res) => {
  clearSessionCookie(res);
  res.json({ success: true, message: 'Logged out successfully' });
};
