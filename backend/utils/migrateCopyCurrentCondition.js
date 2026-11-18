/**
 * Applies the "current condition per copy" migration.
 *
 * Safe to run more than once: the column is only added when it is missing and
 * the backfill only fills rows that have no current condition yet, so an
 * assessment made after the migration is never overwritten.
 *
 * Run: node utils/migrateCopyCurrentCondition.js
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { pool } = require('../config/db');

const MIGRATION = path.join(
  __dirname, '..', '..', 'database', 'migrations', '2026-10-22_copy_current_condition.sql'
);

(async () => {
  try {
    console.log('\n== before ==');
    const [cols] = await pool.query('SHOW COLUMNS FROM book_copies LIKE "current_condition"');
    console.log('  current_condition column:', cols.length ? 'present' : 'missing');
    const [[before]] = await pool.query(
      `SELECT COUNT(*) copies,
              SUM(initial_condition IS NULL) initial_null,
              SUM(initial_condition IS NOT NULL) initial_set
         FROM book_copies`
    );
    const [[beforeBooks]] = await pool.query('SELECT COUNT(*) n FROM books');
    const [[beforeBorrow]] = await pool.query('SELECT COUNT(*) n FROM borrowings');
    const [[beforeHist]] = await pool.query('SELECT COUNT(*) n FROM copy_condition_history');
    console.log(`  copies=${before.copies} (initial null=${before.initial_null}, set=${before.initial_set}) books=${beforeBooks.n} borrowings=${beforeBorrow.n} history=${beforeHist.n}`);

    // --- ALTER: add the column when it is missing ---
    if (cols.length === 0) {
      console.log('\n  applying: ADD COLUMN current_condition');
      await pool.query(
        'ALTER TABLE book_copies ADD COLUMN current_condition VARCHAR(20) NULL AFTER initial_condition'
      );
    } else {
      console.log('\n  column already present, skipping ALTER');
    }

    // --- backfill: only rows that have no current condition yet ---
    const sql = fs.readFileSync(MIGRATION, 'utf-8');
    const withoutComments = sql.split('\n').map((l) => l.replace(/--.*$/, '')).join('\n');
    const updateSql = withoutComments
      .split(';')
      .map((s) => s.trim())
      .filter((s) => /^UPDATE/i.test(s))
      .join(';');
    if (!updateSql) throw new Error('Could not read the UPDATE statement from the migration file');

    const [res] = await pool.query(updateSql);
    console.log(`  backfilled ${res.affectedRows} copies`);

    console.log('\n== after ==');
    const [[after]] = await pool.query(
      `SELECT COUNT(*) copies,
              SUM(current_condition IS NULL) not_assessed,
              SUM(current_condition = 'GOOD') good,
              SUM(current_condition = 'DAMAGED') damaged,
              SUM(current_condition IS NOT NULL AND current_condition NOT IN ('GOOD','DAMAGED')) other
         FROM book_copies`
    );
    const [[afterBooks]] = await pool.query('SELECT COUNT(*) n FROM books');
    const [[afterBorrow]] = await pool.query('SELECT COUNT(*) n FROM borrowings');
    const [[afterHist]] = await pool.query('SELECT COUNT(*) n FROM copy_condition_history');
    console.log(`  copies=${after.copies} (not assessed=${after.not_assessed}, good=${after.good}, damaged=${after.damaged}, other=${after.other})`);
    console.log(`  books=${afterBooks.n} borrowings=${afterBorrow.n} history=${afterHist.n}`);

    const ok =
      before.copies === after.copies
      && beforeBooks.n === afterBooks.n
      && beforeBorrow.n === afterBorrow.n
      && beforeHist.n === afterHist.n;
    console.log(`\n  records preserved: ${ok ? 'YES' : 'NO - INVESTIGATE'}`);
    if (!ok) process.exit(1);
    console.log('  migration applied successfully\n');
  } catch (err) {
    console.error('Migration failed:', err.message);
    process.exit(1);
  } finally {
    await pool.end();
  }
})();
