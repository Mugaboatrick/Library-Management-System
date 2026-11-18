/**
 * Prints a short-lived JWT + user payload for an existing active librarian
 * so a browser session can be seeded for manual/automated verification.
 * Read-only: it performs a SELECT and nothing else.
 *
 * Run: node utils/printDevToken.js
 */
require('dotenv').config();
const jwt = require('jsonwebtoken');
const { pool } = require('../config/db');

(async () => {
  const [rows] = await pool.query(
    `SELECT id, first_name, last_name, email, role, customer_id, status, profile_image
     FROM users WHERE role = 'LIBRARIAN' AND status = 'ACTIVE' ORDER BY id LIMIT 1`
  );
  if (rows.length === 0) {
    console.log('NO_LIBRARIAN');
    await pool.end();
    process.exit(1);
  }
  const u = rows[0];
  // Optional expiry so a long verification run does not expire mid-way.
  const expiresIn = process.argv[2] || '30m';
  const token = jwt.sign({ id: u.id }, process.env.JWT_SECRET, { expiresIn });
  console.log('TOKEN=' + token);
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
  await pool.end();
})();
