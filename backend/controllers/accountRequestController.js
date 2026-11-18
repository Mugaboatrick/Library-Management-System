const { pool } = require('../config/db');
const crypto = require('crypto');

// Public — a member (student, teacher or guest) requests an account because
// they need another way to enter the library.
exports.createRequest = async (req, res) => {
  try {
    let { first_name, last_name, email, phone, role = 'STUDENT', message, email_verified, verification_code } = req.body;

    if (!first_name || !last_name || !email) {
      return res.status(400).json({ success: false, message: 'First name, last name and email are required' });
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(normalizedEmail)) {
      return res.status(400).json({ success: false, message: 'Please provide a valid email address' });
    }

    const allowedRoles = ['STUDENT', 'TEACHER', 'GUEST'];
    const reqRole = String(role).toUpperCase();
    if (!allowedRoles.includes(reqRole)) {
      return res.status(400).json({ success: false, message: 'Invalid account type' });
    }

    // Check if email already belongs to an existing account
    const [existingUsers] = await pool.query(
      'SELECT id, email FROM users WHERE LOWER(TRIM(email)) = ?',
      [normalizedEmail]
    );
    if (existingUsers.length > 0) {
      return res.status(400).json({
        success: false,
        message: 'An account with this email already exists. Please login or use account recovery.'
      });
    }

    // Check for pending requests with this email
    const [exist] = await pool.query(
      'SELECT id FROM account_requests WHERE LOWER(TRIM(email)) = ? AND status = ?',
      [normalizedEmail, 'PENDING']
    );
    if (exist.length > 0) {
      return res.status(400).json({ success: false, message: 'A request for this email is already waiting for the librarian.' });
    }

    // If verification is required (frontend sends verification), check it
    if (email_verified || verification_code) {
      // Basic check - in production this would verify against stored code
      // For now, accept if explicitly marked as verified
      if (email_verified !== true && email_verified !== 'true') {
        return res.status(400).json({ success: false, message: 'Please verify your email ownership before submitting the request.' });
      }
    } else {
      // Require verification for email ownership
      return res.status(400).json({ success: false, message: 'Email verification required. Please verify your email before submitting the request.' });
    }

    const [result] = await pool.query(
      `INSERT INTO account_requests (first_name, last_name, email, phone, role, message, status)
       VALUES (?, ?, ?, ?, ?, ?, 'PENDING')`,
      [first_name.trim(), last_name.trim(), normalizedEmail, phone || null, reqRole, message || null]
    );

    res.status(201).json({
      success: true,
      message: 'Request sent. The librarian will review it and create your account.',
      request: { id: result.insertId, status: 'PENDING' }
    });
  } catch (err) {
    console.error('Create account request error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// Librarian-only — list account requests (default PENDING)
exports.listRequests = async (req, res) => {
  try {
    const { status } = req.query;
    let sql = 'SELECT * FROM account_requests';
    const params = [];
    if (status && ['PENDING', 'APPROVED', 'REJECTED'].includes(String(status).toUpperCase())) {
      sql += ' WHERE status = ?';
      params.push(String(status).toUpperCase());
    }
    sql += ' ORDER BY created_at DESC';
    const [rows] = await pool.query(sql, params);
    res.json({ success: true, requests: rows });
  } catch (err) {
    console.error('List account requests error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// Librarian-only — update status (PENDING / APPROVED / REJECTED) or restore
exports.updateRequestStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;
    const newStatus = String(status || '').toUpperCase();
    if (!['PENDING', 'APPROVED', 'REJECTED'].includes(newStatus)) {
      return res.status(400).json({ success: false, message: 'Invalid status' });
    }
    const [result] = await pool.query(
      'UPDATE account_requests SET status = ? WHERE id = ?',
      [newStatus, id]
    );
    if (result.affectedRows === 0) {
      return res.status(404).json({ success: false, message: 'Request not found' });
    }
    res.json({ success: true, message: `Request marked ${newStatus}`, id: Number(id), status: newStatus });
  } catch (err) {
    console.error('Update account request error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// Librarian-only — delete a request
exports.deleteRequest = async (req, res) => {
  try {
    const { id } = req.params;
    const [result] = await pool.query('DELETE FROM account_requests WHERE id = ?', [id]);
    if (result.affectedRows === 0) {
      return res.status(404).json({ success: false, message: 'Request not found' });
    }
    res.json({ success: true, message: 'Request removed' });
  } catch (err) {
    console.error('Delete account request error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};