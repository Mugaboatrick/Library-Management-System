/**
 * Verifies the per-copy Condition Assessment field end to end:
 *   - the current condition of each copy is loaded and returned
 *   - changing one copy's condition does not touch the other copies
 *   - an un-assessed copy reads "not assessed" (null), never "Good"
 *   - a copy can be reset back to "not assessed"
 *   - an invalid condition is rejected
 *   - a non-librarian cannot change a condition
 *
 * Run: node utils/verifyCopyCondition.js
 */
require('dotenv').config();
const jwt = require('jsonwebtoken');
const { pool } = require('../config/db');

const BASE = process.env.VERIFY_BASE_URL || 'http://localhost:5000';
let failed = 0;
const check = (label, actual, expected) => {
  const ok = String(actual) === String(expected);
  if (!ok) failed++;
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label} => ${actual}${ok ? '' : ` (expected ${expected})`}`);
};

(async () => {
  try {
    const [libs] = await pool.query(
      `SELECT id FROM users WHERE role = 'LIBRARIAN' AND status = 'ACTIVE' ORDER BY id LIMIT 1`
    );
    const libToken = jwt.sign({ id: libs[0].id }, process.env.JWT_SECRET, { expiresIn: '5m' });
    const libH = { Authorization: `Bearer ${libToken}` };
    const api = async (path, opts = {}) => {
      const r = await fetch(`${BASE}${path}`, { ...opts, headers: { ...libH, ...(opts.headers || {}) } });
      const t = await r.text();
      let b; try { b = JSON.parse(t); } catch { b = t; }
      return { status: r.status, body: b };
    };

    // ---- 1. the current condition is loaded per copy ----
    console.log('\n== the saved condition is loaded for every copy ==');
    const list = await api('/api/books?page=1&limit=100');
    const multi = list.body.data.find((b) => b.title === 'Entrepreuneurship S1');
    const detail = await api(`/api/books/${multi.id}`);
    check('HTTP status', detail.status, 200);
    check('two copies returned', detail.body.copies.length, 2);
    const byCode = Object.fromEntries(detail.body.copies.map((c) => [c.copy_code, c.current_condition]));
    check('the assessed copy reads DAMAGED', byCode.HHQYGV4D6GF, 'DAMAGED');
    check('the never-assessed copy reads null (not assessed)', byCode.HHZHV5KBMV1, null);

    const single = list.body.data.find((b) => b.title === 'mukurwa');
    const d2 = await api(`/api/books/${single.id}`);
    check('a single un-assessed copy reads null', d2.body.copies[0].current_condition, null);

    // ---- 2. changing ONE copy leaves the others alone ----
    console.log('\n== assessing one copy does not touch the others ==');
    const target = detail.body.copies.find((c) => c.copy_code === 'HHZHV5KBMV1');
    const other = detail.body.copies.find((c) => c.copy_code === 'HHQYGV4D6GF');

    const set = await api(`/api/books/copies/${target.id}/condition`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ condition: 'GOOD' })
    });
    check('saving the condition -> HTTP 200', set.status, 200);
    check('response confirms the condition', set.body.condition, 'GOOD');

    const after = await api(`/api/books/${multi.id}`);
    const afterByCode = Object.fromEntries(after.body.copies.map((c) => [c.copy_code, c.current_condition]));
    check('the assessed copy is now GOOD', afterByCode.HHZHV5KBMV1, 'GOOD');
    check('the OTHER copy is untouched (still DAMAGED)', afterByCode.HHQYGV4D6GF, other.current_condition);

    // The database agrees with the API.
    const [[dbRow]] = await pool.query(
      'SELECT current_condition, initial_condition FROM book_copies WHERE id = ?', [target.id]
    );
    check('stored in the database', dbRow.current_condition, 'GOOD');
    check('the registration condition is NOT overwritten', dbRow.initial_condition, null);

    // ---- 3. reset back to "not assessed" ----
    console.log('\n== a copy can be reset to "not assessed" ==');
    const reset = await api(`/api/books/copies/${target.id}/condition`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ condition: '' })
    });
    check('reset -> HTTP 200', reset.status, 200);
    check('response condition is null', reset.body.condition, null);
    const [[dbAfterReset]] = await pool.query(
      'SELECT current_condition FROM book_copies WHERE id = ?', [target.id]
    );
    check('database reads null again', dbAfterReset.current_condition, null);

    // The other copy is still exactly as it was.
    const afterReset = await api(`/api/books/${multi.id}`);
    const resetByCode = Object.fromEntries(afterReset.body.copies.map((c) => [c.copy_code, c.current_condition]));
    check('the OTHER copy is still untouched', resetByCode.HHQYGV4D6GF, 'DAMAGED');

    // ---- 4. invalid values are rejected ----
    console.log('\n== invalid input is rejected ==');
    const bad = await api(`/api/books/copies/${target.id}/condition`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ condition: 'MELTED' })
    });
    check('an unknown condition -> HTTP 400', bad.status, 400);
    const [[unchanged]] = await pool.query(
      'SELECT current_condition FROM book_copies WHERE id = ?', [target.id]
    );
    check('the copy was not modified', unchanged.current_condition, null);

    const missing = await api('/api/books/copies/999999/condition', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ condition: 'GOOD' })
    });
    check('an unknown copy -> HTTP 404', missing.status, 404);

    // ---- 5. authorization ----
    console.log('\n== authorization ==');
    const noAuth = await fetch(`${BASE}/api/books/copies/${target.id}/condition`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ condition: 'GOOD' })
    });
    check('without a token -> HTTP 401', noAuth.status, 401);

    const [members] = await pool.query(
      `SELECT id FROM users WHERE role IN ('STUDENT','TEACHER') AND status = 'ACTIVE' ORDER BY id LIMIT 1`
    );
    if (members.length) {
      const memberToken = jwt.sign({ id: members[0].id }, process.env.JWT_SECRET, { expiresIn: '5m' });
      const asMember = await fetch(`${BASE}/api/books/copies/${target.id}/condition`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${memberToken}` },
        body: JSON.stringify({ condition: 'GOOD' })
      });
      check('a member -> HTTP 403', asMember.status, 403);
    }

    // ---- 6. the audit trail kept every assessment ----
    console.log('\n== the assessment history is kept ==');
    const [[hist]] = await pool.query(
      'SELECT COUNT(*) n FROM copy_condition_history WHERE copy_id = ?', [target.id]
    );
    check('a history row was written for the GOOD assessment', hist.n >= 1, true);

    console.log(`\n${failed === 0 ? 'ALL COPY CONDITION CHECKS PASSED' : 'FAILURES DETECTED'} (${failed} failed)\n`);
  } catch (err) {
    console.error('Verification error:', err.message);
    failed = 1;
  } finally {
    await pool.end();
  }
  process.exit(failed === 0 ? 0 : 1);
})();
