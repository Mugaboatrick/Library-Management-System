/**
 * Read-only inspection of the per-copy condition model so the Book Details
 * view can show the REAL stored condition per physical copy.
 * Run: node utils/inspectConditions.js
 */
require('dotenv').config();
const { pool } = require('../config/db');

(async () => {
  try {
    console.log('\n== book_copies columns ==');
    const [cols] = await pool.query('SHOW COLUMNS FROM book_copies');
    console.log(cols.map((c) => `${c.Field} ${c.Type}${c.Null === 'YES' ? ' NULL' : ' NOT NULL'}${c.Default !== null ? ` DEFAULT '${c.Default}'` : ''}`).join('\n'));

    console.log('\n== distinct initial_condition + how many copies ==');
    const [dist] = await pool.query(
      'SELECT initial_condition, COUNT(*) n, SUM(initial_condition_date IS NULL) undated FROM book_copies GROUP BY initial_condition'
    );
    dist.forEach((r) => console.log(`  ${JSON.stringify(r.initial_condition)} -> ${r.n} copies (${r.undated} with no condition_date)`));

    console.log('\n== every copy ==');
    const [copies] = await pool.query(
      `SELECT bc.id, bc.copy_code, bc.status, bc.initial_condition, bc.initial_condition_date,
              bc.initial_damage_description, bk.shelf_location, bk.title
         FROM book_copies bc JOIN books bk ON bk.id = bc.book_id ORDER BY bc.book_id, bc.id`
    );
    copies.forEach((c) => console.log(
      `  copy#${c.id} "${c.copy_code}" ${c.status} | condition=${JSON.stringify(c.initial_condition)}` +
      ` date=${c.initial_condition_date ? 'set' : 'NULL'} shelf=${JSON.stringify(c.shelf_location)} | ${c.title}`
    ));

    console.log('\n== copy_condition_history ==');
    const [hist] = await pool.query(
      'SELECT copy_id, `condition`, description, changed_at FROM copy_condition_history ORDER BY copy_id, id'
    );
    console.log(hist.length ? JSON.stringify(hist, null, 2) : '  (no history rows)');

    console.log('\n== books.cover_image availability ==');
    const [cov] = await pool.query(
      'SELECT id, title, cover_image FROM books WHERE cover_image IS NOT NULL AND cover_image <> ""'
    );
    console.log(cov.length ? JSON.stringify(cov, null, 2) : '  (no books have a cover image)');

    console.log('\n== does borrowings/returns carry condition? ==');
    const [bCols] = await pool.query('SHOW COLUMNS FROM borrowings');
    console.log('  borrowings:', bCols.map((c) => c.Field).filter((f) => /condition/i.test(f)).join(', ') || '(none)');
    const [rCols] = await pool.query('SHOW COLUMNS FROM returns');
    console.log('  returns:   ', rCols.map((c) => c.Field).filter((f) => /condition/i.test(f)).join(', ') || '(none)');
  } catch (err) {
    console.error('ERROR:', err.message);
  } finally {
    await pool.end();
  }
})();
