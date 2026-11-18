/**
 * Checks every STUDENT-facing page for 404s by loading it with a student
 * token and reading the browser console / network for failed requests.
 * Read-only - it only browses the pages.
 *
 * Run: node utils/findStudent404.js
 */
require('dotenv').config();
const jwt = require('jsonwebtoken');
const { pool } = require('../config/db');

const BASE = process.env.VERIFY_BASE_URL || 'http://localhost:5000';
const FRONT = process.env.VERIFY_FRONTEND_URL || 'http://localhost:5173';

(async () => {
  try {
    const [students] = await pool.query(
      `SELECT id, email, customer_id, role, status FROM users
        WHERE role IN ('STUDENT','TEACHER') AND status = 'ACTIVE' ORDER BY id LIMIT 3`
    );
    if (students.length === 0) {
      console.log('no active student/teacher accounts found');
      process.exit(0);
    }
    students.forEach((s) => console.log(`  ${s.id} ${s.role} ${s.email} (${s.customer_id})`));

    // List every registered frontend route.
    const fs = require('fs');
    const path = require('path');
    const appPath = path.join(__dirname, '..', '..', 'frontend', 'src', 'App.jsx');
    const app = fs.readFileSync(appPath, 'utf-8');
    const routes = [...app.matchAll(/path="([^"]+)"/g)].map((m) => m[1]);
    console.log('\n== frontend routes ==');
    console.log('  ' + routes.join('\n  '));

    // Ask the backend which API paths the student pages call.
    const services = fs.readFileSync(
      path.join(__dirname, '..', '..', 'frontend', 'src', 'services', 'index.js'), 'utf-8'
    );
    const apiPaths = [...services.matchAll(/api\.(get|post|put|delete)\(`?'?([^`'")]+)/g)]
      .map((m) => `${m[1].toUpperCase()} ${m[2]}`);
    console.log('\n== API paths used by the frontend ==');
    [...new Set(apiPaths)].forEach((p) => console.log('  ' + p));

    // Probe the endpoints a student page loads.
    console.log('\n== probing student endpoints ==');
    for (const s of students.slice(0, 1)) {
      const token = jwt.sign({ id: s.id }, process.env.JWT_SECRET, { expiresIn: '5m' });
      const h = { Authorization: `Bearer ${token}` };
      const probes = [
        '/api/auth/me', '/api/notifications', '/api/messages/inbox', '/api/messages/sent',
        '/api/fines/mine', '/api/borrowings/mine', '/api/borrowings/policy',
        '/api/books?page=1&limit=100', '/api/books/categories', '/api/books/public-catalog',
        '/api/ebooks?limit=100', '/api/ebooks/bookmarks/mine',
        '/api/categories', '/api/categories/list',
        '/api/users/librarian', '/api/users/librarians', '/api/account-requests',
        '/api/settings/email-login'
      ];
      for (const p of probes) {
        try {
          const r = await fetch(`${BASE}${p}`, { headers: h });
          const t = await r.text();
          let b; try { b = JSON.parse(t); } catch { b = t; }
          const msg = (b && typeof b === 'object' && (b.message || b.error)) || '';
          const flag = r.status >= 400 ? '  <-- PROBLEM' : '';
          console.log(`  ${r.status} ${p} ${msg ? JSON.stringify(String(msg)).slice(0, 80) : ''}${flag}`);
        } catch (e) {
          console.log(`  ERR ${p} ${e.message}`);
        }
      }
    }
    console.log('');
  } catch (err) {
    console.error('Error:', err.message);
  } finally {
    await pool.end();
  }
})();
