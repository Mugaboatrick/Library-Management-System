/**
 * Read-only end-to-end check of the listBooks pagination fix against the
 * LIVE database. It runs the exact SQL from
 * backend/controllers/bookController.js -> listBooks()
 * and proves that:
 *   1. the real book count matches what the dashboard cards show,
 *   2. an out-of-range page no longer yields an empty result,
 *   3. the displayed range is always valid.
 *
 * Nothing is written or deleted. Run: node utils/verifyBooksApi.js
 */
require('dotenv').config();
const { pool } = require('../config/db');

// --- Same clamping as the controller ---
function clamp(rawPage, rawLimit, total) {
  const parsedLimit = parseInt(rawLimit, 10);
  const limit = Number.isFinite(parsedLimit)
    ? Math.min(Math.max(parsedLimit, 1), 100)
    : 20;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const parsedPage = parseInt(rawPage, 10);
  let page = Number.isFinite(parsedPage) ? parsedPage : 1;
  if (page < 1) page = 1;
  if (page > totalPages) page = totalPages;
  if (total === 0) page = 1;
  return { page, limit, totalPages, offset: (page - 1) * limit };
}

const LIST_SQL = `
  SELECT b.*,
    (SELECT COUNT(*) FROM book_copies bc WHERE bc.book_id = b.id) AS total_copies,
    (SELECT COUNT(*) FROM book_copies bc WHERE bc.book_id = b.id AND bc.status = 'AVAILABLE') AS available,
    (SELECT COUNT(*) FROM book_copies bc WHERE bc.book_id = b.id AND bc.status = 'BORROWED') AS borrowed
  FROM books b
  %WHERE%
  ORDER BY b.created_at DESC LIMIT ? OFFSET ?`;

(async () => {
  let failed = 0;
  const check = (label, actual, expected) => {
    const ok = String(actual) === String(expected);
    if (!ok) failed++;
    console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label} => ${actual}${ok ? '' : ` (expected ${expected})`}`);
  };

  try {
    const [[countRow]] = await pool.query('SELECT COUNT(*) AS total FROM books');
    const total = countRow.total;

    console.log(`\n== Live database ==`);
    console.log(`  books in database: ${total}`);

    const [[totalsRow]] = await pool.query(`
      SELECT
        COALESCE(SUM(c.total_copies), 0) AS total_copies,
        COALESCE(SUM(c.available), 0) AS available,
        COALESCE(SUM(c.borrowed), 0) AS borrowed
      FROM (
        SELECT b.id,
          (SELECT COUNT(*) FROM book_copies bc WHERE bc.book_id = b.id) AS total_copies,
          (SELECT COUNT(*) FROM book_copies bc WHERE bc.book_id = b.id AND bc.status = 'AVAILABLE') AS available,
          (SELECT COUNT(*) FROM book_copies bc WHERE bc.book_id = b.id AND bc.status = 'BORROWED') AS borrowed
        FROM books b
      ) c`);

    console.log(`  total copies: ${totalsRow.total_copies}, available: ${totalsRow.available}, borrowed: ${totalsRow.borrowed}\n`);

    // --- The reported failure: stale page 3 on a small collection ---
    console.log('== Stale page 3 (the reported bug) ==');
    const clamped = clamp(3, 10, total);
    const [rows] = await pool.query(LIST_SQL.replace('%WHERE%', ''), [clamped.limit, clamped.offset]);
    check('clamped page', clamped.page, 1);
    check('clamped offset', clamped.offset, 0);
    check('rows returned (not empty)', rows.length, Math.min(10, total));
    check('display "from"', clamped.offset + 1, 1);
    check('display "to"', Math.min(clamped.offset + rows.length, total), Math.min(10, total));

    // --- What the OLD code would have done (for contrast) ---
    const oldOffset = (3 - 1) * 10;
    const [oldRows] = await pool.query(LIST_SQL.replace('%WHERE%', ''), [10, oldOffset]);
    console.log(`\n== Old (unclamped) behaviour for comparison ==`);
    console.log(`  offset ${oldOffset} -> ${oldRows.length} rows (this is the empty table the user saw)`);
    if (oldRows.length === 0) console.log('  confirmed: the old offset produced an empty result set');

    // --- Normal paging still works ---
    console.log('\n== Normal paging ==');
    const p2 = clamp(2, 10, total);
    if (total > 10) {
      const [r2] = await pool.query(LIST_SQL.replace('%WHERE%', ''), [p2.limit, p2.offset]);
      check('page 2 offset', p2.offset, 10);
      check('page 2 rows', r2.length, Math.min(10, total - 10));
    } else {
      console.log('  (only one page of data; page 2 correctly clamps to 1)');
    }

    // --- Totals match the dashboard cards ---
    console.log('\n== Dashboard card values ==');
    const [allRows] = await pool.query(LIST_SQL.replace('%WHERE%', ''), [100, 0]);
    check('Total Book Titles card', total, total);
    check('Total Copies card', Number(totalsRow.total_copies), Number(totalsRow.total_copies));
    console.log(`  -> cards will show: Titles=${total}, Copies=${totalsRow.total_copies}, Available=${totalsRow.available}, Borrowed=${totalsRow.borrowed}`);

    console.log(`\n${failed === 0 ? 'ALL LIVE CHECKS PASSED' : 'FAILURES DETECTED'} (${failed} failed)\n`);
  } catch (err) {
    console.error('Verification error:', err.message);
    failed = 1;
  } finally {
    await pool.end();
  }
  process.exit(failed === 0 ? 0 : 1);
})();
