/**
 * Read-only end-to-end verification of GET /api/books against the LIVE
 * backend. Signs a JWT with the backend's own secret for an existing
 * librarian account so the real HTTP path (auth middleware -> route ->
 * controller -> SQL -> JSON) is exercised without modifying any data.
 *
 * Run: node utils/verifyBooksEndpoint.js
 */
require('dotenv').config();
const jwt = require('jsonwebtoken');
const { pool } = require('../config/db');

const BASE = process.env.VERIFY_BASE_URL || 'http://localhost:5000';

async function api(path, token) {
  const res = await fetch(`${BASE}${path}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  const text = await res.text();
  let body;
  try { body = JSON.parse(text); } catch { body = text; }
  return { status: res.status, body };
}

let failed = 0;
const check = (label, actual, expected) => {
  const ok = String(actual) === String(expected);
  if (!ok) failed++;
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label} => ${actual}${ok ? '' : ` (expected ${expected})`}`);
};

(async () => {
  try {
    const [librarians] = await pool.query(
      `SELECT id, email FROM users WHERE role = 'LIBRARIAN' AND status = 'ACTIVE' ORDER BY id LIMIT 1`
    );
    if (librarians.length === 0) {
      console.log('No active librarian account found - cannot verify.');
      process.exit(1);
    }
    const token = jwt.sign({ id: librarians[0].id }, process.env.JWT_SECRET, { expiresIn: '5m' });
    console.log(`\n== Verifying GET /api/books as librarian id ${librarians[0].id} ==\n`);

    // --- Normal page 1 ---
    const p1 = await api('/api/books?page=1&limit=10', token);
    check('HTTP status', p1.status, 200);
    check('success flag', p1.body.success, true);
    check('rows returned', p1.body.data.length, 10);
    check('pagination.total', p1.body.pagination.total, 10);
    check('pagination.page', p1.body.pagination.page, 1);
    check('pagination.limit', p1.body.pagination.limit, 10);
    check('pagination.totalPages', p1.body.pagination.totalPages, 1);
    check('pagination.from', p1.body.pagination.from, 1);
    check('pagination.to', p1.body.pagination.to, 10);
    check('totals.total_copies', p1.body.totals.total_copies, 13);
    check('totals.available', p1.body.totals.available, 13);
    check('totals.borrowed', p1.body.totals.borrowed, 0);
    console.log('  books returned:');
    p1.body.data.forEach((b) => {
      console.log(`    - "${b.title}" by ${b.author || '—'} | copies=${b.total_copies} avail=${b.available} borrowed=${b.borrowed}`);
    });

    // --- THE BUG: stale page 3 must clamp, not return an empty array ---
    console.log('\n== Out-of-range page 3 (the reported bug) ==');
    const p3 = await api('/api/books?page=3&limit=10', token);
    check('HTTP status', p3.status, 200);
    check('rows returned (not empty!)', p3.body.data.length, 10);
    check('page clamped to', p3.body.pagination.page, 1);
    check('from', p3.body.pagination.from, 1);
    check('to', p3.body.pagination.to, 10);

    // --- Hostile inputs must not 500 ---
    console.log('\n== Hostile inputs ==');
    for (const q of ['page=0', 'page=-5', 'page=99999', 'page=abc', 'limit=0', 'limit=99999', 'page=1&limit=abc']) {
      const r = await api(`/api/books?${q}`, token);
      check(`${q} -> status 200 & clamped page 1`, `${r.status}/${r.body?.pagination?.page}`, '200/1');
    }

    // --- Search still works ---
    console.log('\n== Search ==');
    const firstTitle = p1.body.data[0].title;
    const s = await api(`/api/books?search=${encodeURIComponent(firstTitle)}`, token);
    check('HTTP status', s.status, 200);
    check('search matched the title', s.body.data.length > 0 ? true : false, true);
    check('every result contains the term',
      s.body.data.every((b) => (b.title || '').toLowerCase().includes(firstTitle.slice(0, 4).toLowerCase())), true);

    console.log(`\n${failed === 0 ? 'ALL ENDPOINT CHECKS PASSED' : 'FAILURES DETECTED'} (${failed} failed)\n`);
  } catch (err) {
    console.error('Verification error:', err.message);
    failed = 1;
  } finally {
    await pool.end();
  }
  process.exit(failed === 0 ? 0 : 1);
})();
