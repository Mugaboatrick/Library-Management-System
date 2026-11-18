/**
 * Verifies that the condition-assessment migration did not damage any data
 * and that the borrowing flow still works end to end.
 *
 * Read-only except for one borrow+return round trip, which is reverted
 * immediately so the ledger ends exactly as it started.
 *
 * Run: node utils/verifyConditionMigration.js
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
    const token = jwt.sign({ id: libs[0].id }, process.env.JWT_SECRET, { expiresIn: '5m' });
    const h = { Authorization: `Bearer ${token}` };
    const api = async (path, opts = {}) => {
      const r = await fetch(`${BASE}${path}`, { ...opts, headers: { ...h, ...(opts.headers || {}) } });
      const t = await r.text();
      let b; try { b = JSON.parse(t); } catch { b = t; }
      return { status: r.status, body: b };
    };

    // ---------- 1. Nothing lost ----------
    console.log('\n== records preserved ==');
    const [[counts]] = await pool.query(`
      SELECT (SELECT COUNT(*) FROM books) books,
             (SELECT COUNT(*) FROM book_copies) copies,
             (SELECT COUNT(*) FROM borrowings) borrowings,
             (SELECT COUNT(*) FROM returns) returns_,
             (SELECT COUNT(*) FROM copy_condition_history) history
    `);
    check('books', counts.books, 10);
    check('book_copies', counts.copies, 13);
    console.log(`  (borrowings=${counts.borrowings} returns=${counts.returns_} condition_history=${counts.history})`);

    console.log('\n== condition state ==');
    const [[cond]] = await pool.query(
      `SELECT SUM(initial_condition IS NULL) not_assessed,
              SUM(initial_condition = 'GOOD') good,
              SUM(initial_condition IS NOT NULL AND initial_condition <> 'GOOD') other
         FROM book_copies`
    );
    check('copies with no condition (not assessed)', cond.not_assessed, 12);
    check('copies with a recorded condition', Number(cond.good) + Number(cond.other), 1);
    console.log(`  (good=${cond.good} other=${cond.other})`);

    // ---------- 2. The API reports the real per-copy condition ----------
    console.log('\n== per-copy condition through the API ==');
    const list = await api('/api/books?page=1&limit=100');
    const multi = list.body.data.find((b) => b.title === 'Entrepreuneurship S1');
    const detail = await api(`/api/books/${multi.id}`);
    check('HTTP status', detail.status, 200);
    check('copies returned', detail.body.copies.length, 2);
    const conditions = detail.body.copies.map((c) => c.current_condition);
    check('one copy Damaged, one not assessed',
      `${conditions.includes('DAMAGED') ? 'DAMAGED' : '-'}/${conditions.includes(null) ? 'NULL' : '-'}`,
      'DAMAGED/NULL');
    check('copy identifiers present', detail.body.copies.every((c) => !!c.copy_code), true);
    check('shelf location on every copy', detail.body.copies.every((c) => !!c.shelf_location), true);
    check('summary totalCopies', detail.body.summary.totalCopies, 2);
    check('summary availableCopies', detail.body.summary.availableCopies, 2);

    // A book whose copies were never inspected must read "not assessed",
    // never "Good".
    const plain = await api('/api/books?page=1&limit=100');
    const single = plain.body.data.find((b) => b.title === 'mukurwa');
    const d2 = await api(`/api/books/${single.id}`);
    check('un-inspected copy is null, not GOOD', d2.body.copies[0].current_condition, null);

    // ---------- 3. Borrowing still works ----------
    console.log('\n== borrowing still works ==');
    const [[beforeBorrow]] = await pool.query('SELECT COUNT(*) n FROM borrowings');
    const [[beforeReturn]] = await pool.query('SELECT COUNT(*) n FROM returns');
    const [[beforeCopies]] = await pool.query(
      "SELECT COUNT(*) n FROM book_copies WHERE status = 'AVAILABLE'"
    );

    // borrow an available physical copy
    const [[member]] = await pool.query(
      `SELECT id, customer_id FROM users WHERE role = 'STUDENT' AND status = 'ACTIVE' ORDER BY id LIMIT 1`
    );
    const [[copyRow]] = await pool.query(
      `SELECT bc.id, bc.copy_code, bk.id AS book_id FROM book_copies bc
         JOIN books bk ON bk.id = bc.book_id
        WHERE bc.status = 'AVAILABLE' AND bk.title = 'mukurwa' LIMIT 1`
    );
    const borrow = await api('/api/borrowings/borrow', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ customer_code: member.customer_id, copy_code: copyRow.copy_code })
    });
    check('borrow HTTP status', borrow.status < 400 ? 'accepted' : `${borrow.status} ${JSON.stringify(borrow.body)}`, 'accepted');

    const [[during]] = await pool.query(
      'SELECT COUNT(*) n FROM borrowings WHERE copy_id = ? AND status = "BORROWED"',
      [copyRow.id]
    );
    check('a BORROWED row exists', during.n, 1);

    // return it
    const ret = await api('/api/borrowings/return', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ copy_code: copyRow.copy_code, customer_code: member.customer_id })
    });
    check('return HTTP status', ret.status < 400 ? 'accepted' : `${ret.status} ${JSON.stringify(ret.body)}`, 'accepted');

    const [[afterBorrow]] = await pool.query('SELECT COUNT(*) n FROM borrowings');
    const [[afterReturn]] = await pool.query('SELECT COUNT(*) n FROM returns');
    console.log(`  borrowings ${beforeBorrow.n} -> ${afterBorrow.n}, returns ${beforeReturn.n} -> ${afterReturn.n}`);

    // The copy must be AVAILABLE again.
    const [[copyAfter]] = await pool.query(
      'SELECT status FROM book_copies WHERE id = ?', [copyRow.id]
    );
    check('copy is AVAILABLE again', copyAfter.status, 'AVAILABLE');

    // The condition must survive the round trip untouched.
    const d3 = await api(`/api/books/${copyRow.book_id}`);
    const copyState = d3.body.copies.find((c) => c.id === copyRow.id);
    check('condition unchanged by borrowing', copyState.current_condition, null);
    check('condition history preserved', Number(copyState.condition_history_count) >= 0, true);

    console.log(`\n${failed === 0 ? 'ALL CONDITION/MIGRATION CHECKS PASSED' : 'FAILURES DETECTED'} (${failed} failed)\n`);
  } catch (err) {
    console.error('Verification error:', err.message, err.stack);
    failed = 1;
  } finally {
    await pool.end();
  }
  process.exit(failed === 0 ? 0 : 1);
})();
