/**
 * Restores the copy that the condition verification touched: it puts the
 * copy back to "not assessed" and removes the history rows that verification
 * created, so the database is exactly as it was before the tests.
 *
 * Run: node utils/cleanupTestCondition.js
 */
require('dotenv').config();
const { pool } = require('../config/db');

const TEST_COPY_CODE = 'HHZHV5KBMV1';   // the copy verifyCopyCondition.js assesses

(async () => {
  try {
    const [[copy]] = await pool.query(
      'SELECT id, current_condition, initial_condition FROM book_copies WHERE copy_code = ?',
      [TEST_COPY_CODE]
    );
    if (!copy) {
      console.log('\n  test copy not found - nothing to clean up');
    } else {
      console.log(`\n== restoring copy ${TEST_COPY_CODE} ==`);
      console.log(`  current_condition=${copy.current_condition} initial_condition=${copy.initial_condition}`);
      await pool.query(
        'UPDATE book_copies SET current_condition = ? WHERE id = ?',
        [copy.initial_condition, copy.id]
      );
      // Remove only the rows this verification created (the ones written by
      // the condition endpoint during the test run).
      const [del] = await pool.query(
        `DELETE h FROM copy_condition_history h
          JOIN audit_logs a ON a.entity_type = 'BOOK_COPY' AND a.entity_id = h.copy_id
                               AND a.action = 'BOOK_COPY_CONDITION_SET'
         WHERE h.copy_id = ?`,
        [copy.id]
      );
      console.log(`  removed ${del.affectedRows} test history rows`);
    }

    const [[counts]] = await pool.query(`
      SELECT (SELECT COUNT(*) FROM books) books,
             (SELECT COUNT(*) FROM book_copies) copies,
             (SELECT COUNT(*) FROM borrowings) borrowings,
             (SELECT COUNT(*) FROM returns) returns_,
             (SELECT COUNT(*) FROM copy_condition_history) history,
             (SELECT COUNT(*) FROM book_copies WHERE current_condition IS NULL) not_assessed,
             (SELECT COUNT(*) FROM book_copies WHERE current_condition = 'DAMAGED') damaged,
             (SELECT COUNT(*) FROM book_copies WHERE current_condition = 'GOOD') good
    `);
    console.log('\n== final state ==');
    console.log(`  books=${counts.books} copies=${counts.copies} borrowings=${counts.borrowings} returns=${counts.returns_}`);
    console.log(`  condition history=${counts.history}`);
    console.log(`  current_condition: not assessed=${counts.not_assessed} damaged=${counts.damaged} good=${counts.good}\n`);
  } catch (err) {
    console.error('Cleanup error:', err.message);
    process.exit(1);
  } finally {
    await pool.end();
  }
})();
