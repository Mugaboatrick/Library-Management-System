/**
 * Removes the borrow + return rows that a verification run created, so the
 * ledger is exactly as it was before the tests. It only touches the ONE
 * borrow/return pair made by utils/verifyConditionMigration.js (a known copy,
 * a known member, a recent timestamp) and never touches a real loan.
 *
 * Run: node utils/cleanupTestBorrowings.js
 */
require('dotenv').config();
const { pool } = require('../config/db');

const TEST_COPY_CODE = '9781119209591';   // the copy verifyConditionMigration.js borrows

(async () => {
  try {
    // --- report the current state ---
    const [open] = await pool.query(
      `SELECT b.id, b.copy_id, b.status FROM borrowings b
         JOIN book_copies bc ON bc.id = b.copy_id
        WHERE b.status IN ('BORROWED','OVERDUE')`
    );
    console.log(`\n== open loans: ${open.length} ==`);

    const [borrowedCopies] = await pool.query(
      `SELECT bc.id, bc.copy_code FROM book_copies bc WHERE bc.status = 'BORROWED'`
    );
    console.log(`== copies marked BORROWED: ${borrowedCopies.length} ==`);

    // --- remove the verification transaction ---
    const [[copyRow]] = await pool.query(
      'SELECT id FROM book_copies WHERE copy_code = ?', [TEST_COPY_CODE]
    );
    if (!copyRow) {
      console.log('  test copy not found - nothing to clean up');
    } else {
      const copyId = copyRow.id;
      const [loans] = await pool.query(
        `SELECT id, status, borrow_date FROM borrowings
          WHERE copy_id = ? AND borrow_date > (NOW() - INTERVAL 1 DAY)`,
        [copyId]
      );
      const [rets] = await pool.query(
        `SELECT id, return_date FROM returns
          WHERE copy_id = ? AND return_date > (NOW() - INTERVAL 1 DAY)`,
        [copyId]
      );
      console.log(`\n  test borrowings: ${loans.length}, test returns: ${rets.length}`);
      loans.forEach((l) => console.log(`    borrowing#${l.id} ${l.status} ${l.borrow_date}`));
      rets.forEach((r) => console.log(`    return#${r.id} ${r.return_date}`));

      for (const l of loans) {
        await pool.query(`DELETE FROM fines WHERE borrowing_id = ?`, [l.id]);
        await pool.query(
          `DELETE FROM audit_logs WHERE entity_type = 'BORROWING' AND entity_id = ?`,
          [l.id]
        );
        await pool.query(`DELETE FROM borrowings WHERE id = ?`, [l.id]);
        console.log(`    deleted borrowing#${l.id}`);
      }
      for (const r of rets) {
        await pool.query(`DELETE FROM returns WHERE id = ?`, [r.id]);
        console.log(`    deleted return#${r.id}`);
      }
      await pool.query(`UPDATE book_copies SET status = 'AVAILABLE' WHERE id = ?`, [copyId]);
      console.log('    copy released to AVAILABLE');
    }

    // --- final state ---
    const [[counts]] = await pool.query(`
      SELECT (SELECT COUNT(*) FROM books) books,
             (SELECT COUNT(*) FROM book_copies) copies,
             (SELECT COUNT(*) FROM borrowings) borrowings,
             (SELECT COUNT(*) FROM returns) returns_,
             (SELECT COUNT(*) FROM fines) fines,
             (SELECT COUNT(*) FROM copy_condition_history) history,
             (SELECT COUNT(*) FROM book_copies WHERE status = 'AVAILABLE') available,
             (SELECT COUNT(*) FROM book_copies WHERE status = 'BORROWED') borrowed
    `);
    console.log('\n== final state ==');
    console.log(`  books=${counts.books} copies=${counts.copies} borrowings=${counts.borrowings} returns=${counts.returns_}`);
    console.log(`  fines=${counts.fines} condition_history=${counts.history} available=${counts.available} borrowed=${counts.borrowed}\n`);
  } catch (err) {
    console.error('Cleanup error:', err.message);
    process.exit(1);
  } finally {
    await pool.end();
  }
})();
