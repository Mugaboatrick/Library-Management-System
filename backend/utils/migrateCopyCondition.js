/**
 * Applies the "per-copy condition assessment" migration.
 *
 * Safe to run more than once: it checks the current column definition and
 * skips the ALTER when it is already in place. It never deletes a book, a
 * copy, a borrowing or a return - it only makes the condition column
 * nullable and clears the condition DEFAULT that was never a real assessment.
 *
 * Run: node utils/migrateCopyCondition.js
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { pool } = require('../config/db');

const MIGRATION = path.join(
  __dirname, '..', '..', 'database', 'migrations', '2026-10-22_copy_condition_assessment.sql'
);

(async () => {
  try {
    console.log('\n== before ==');
    const [cols] = await pool.query('SHOW COLUMNS FROM book_copies LIKE "initial_condition"');
    console.log('  initial_condition:', cols[0]?.Type, cols[0]?.Null, 'default=', JSON.stringify(cols[0]?.Default));

    const [[beforeCounts]] = await pool.query(
      `SELECT COUNT(*) total,
              SUM(initial_condition IS NULL) nulls,
              SUM(initial_condition = 'GOOD') goods
         FROM book_copies`
    );
    const [[beforeBooks]] = await pool.query('SELECT COUNT(*) n FROM books');
    const [[beforeBorrow]] = await pool.query('SELECT COUNT(*) n FROM borrowings');
    console.log(`  copies=${beforeCounts.total} (null=${beforeCounts.nulls}, good=${beforeCounts.goods}) books=${beforeBooks.n} borrowings=${beforeBorrow.n}`);

    // --- ALTER: make the column nullable so an un-inspected copy is not
    //     forced to claim a condition nobody recorded.
    const isNullable = cols[0]?.Null === 'YES';
    if (!isNullable) {
      console.log('\n  applying: initial_condition -> VARCHAR(20) NULL DEFAULT NULL');
      await pool.query(
        'ALTER TABLE book_copies MODIFY COLUMN initial_condition VARCHAR(20) NULL DEFAULT NULL'
      );
    } else {
      console.log('\n  already nullable, skipping ALTER');
    }

    // --- UPDATE: reset the copies that only carry the column DEFAULT.
    const sql = fs.readFileSync(MIGRATION, 'utf-8');
    // Strip "--" line comments first: a semicolon inside a comment would
    // otherwise split the statement in the wrong place.
    const withoutComments = sql
      .split('\n')
      .map((line) => line.replace(/--.*$/, ''))
      .join('\n');
    const updateSql = withoutComments
      .split(';')
      .map((s) => s.trim())
      .filter((s) => /^UPDATE/i.test(s))
      .join(';');
    if (!updateSql) throw new Error('Could not read the UPDATE statement from the migration file');

    const [result] = await pool.query(updateSql);
    console.log(`  reset ${result.affectedRows} default-GOOD copies to "not assessed"`);

    console.log('\n== after ==');
    const [afterCols] = await pool.query('SHOW COLUMNS FROM book_copies LIKE "initial_condition"');
    console.log('  initial_condition:', afterCols[0]?.Type, afterCols[0]?.Null, 'default=', JSON.stringify(afterCols[0]?.Default));

    const [[afterCounts]] = await pool.query(
      `SELECT COUNT(*) total,
              SUM(initial_condition IS NULL) nulls,
              SUM(initial_condition = 'GOOD') goods
         FROM book_copies`
    );
    const [[afterBooks]] = await pool.query('SELECT COUNT(*) n FROM books');
    const [[afterBorrow]] = await pool.query('SELECT COUNT(*) n FROM borrowings');
    console.log(`  copies=${afterCounts.total} (null=${afterCounts.nulls}, good=${afterCounts.goods}) books=${afterBooks.n} borrowings=${afterBorrow.n}`);

    // --- integrity check: nothing may be lost.
    const ok =
      beforeCounts.total === afterCounts.total
      && beforeBooks.n === afterBooks.n
      && beforeBorrow.n === afterBorrow.n;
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
