/**
 * Prints a signed JWT for a student/teacher account, for browser testing.
 * Run: node utils/printStudentToken.js
 */
require('dotenv').config();
const jwt = require('jsonwebtoken');
const { pool } = require('../config/db');

(async () => {
  try {
    const [rows] = await pool.query(
      `SELECT id, first_name, last_name, email, role, customer_id, status, profile_image
         FROM users WHERE role IN ('STUDENT','TEACHER') AND status = 'ACTIVE' ORDER BY id LIMIT 1`
    );
    if (rows.length === 0) {
      console.log('NO_STUDENT');
      process.exit(1);
    }
    const u = rows[0];
    const expiresIn = process.argv[2] || '2h';
    console.log('TOKEN=' + jwt.sign({ id: u.id }, process.env.JWT_SECRET, { expiresIn }));
    console.log('USER=' + JSON.stringify({
      id: u.id,
      first_name: u.first_name,
      last_name: u.last_name,
      email: u.email,
      role: u.role,
      customer_id: u.customer_id,
      status: u.status,
      profile_image: u.profile_image
    }));
  } catch (err) {
    console.error('Error:', err.message);
    process.exit(1);
  } finally {
    await pool.end();
  }
})();
