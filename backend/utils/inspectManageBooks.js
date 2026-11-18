/**
 * Read-only inspection of the live books + ebooks tables so the Manage Books
 * page can be built against the REAL data model (no guessing).
 * Run: node utils/inspectManageBooks.js
 */
require('dotenv').config();
const { pool } = require('../config/db');

(async () => {
  try {
    const [booksCols] = await pool.query('SHOW COLUMNS FROM books');
    console.log('\n== books columns ==');
    console.log(booksCols.map((c) => `${c.Field} ${c.Type}`).join('\n'));

    const [ebooksCols] = await pool.query('SHOW COLUMNS FROM ebooks');
    console.log('\n== ebooks columns ==');
    console.log(ebooksCols.map((c) => `${c.Field} ${c.Type}`).join('\n'));

    const [[bCount]] = await pool.query('SELECT COUNT(*) AS n FROM books');
    const [[eCount]] = await pool.query("SELECT COUNT(*) AS n FROM ebooks WHERE status = 'ACTIVE'");
    console.log(`\n== counts ==\nbooks: ${bCount.n}   active ebooks: ${eCount.n}`);

    const [ebooks] = await pool.query(
      `SELECT id, title, author, isbn, format, access_mode, section, grade_level, publish_year
       FROM ebooks WHERE status = 'ACTIVE' ORDER BY id LIMIT 5`
    );
    console.log('\n== sample ebooks ==');
    console.log(ebooks.length ? JSON.stringify(ebooks, null, 2) : '(none)');

    const [books] = await pool.query(
      `SELECT id, title, author, category, isbn, status, grade_level, publish_year
       FROM books ORDER BY id LIMIT 5`
    );
    console.log('\n== sample books ==');
    console.log(JSON.stringify(books, null, 2));

    const [cats] = await pool.query('SELECT id, name, code FROM categories ORDER BY name');
    console.log('\n== categories ==');
    console.log(JSON.stringify(cats, null, 2));
  } catch (err) {
    console.error('ERROR:', err.message);
  } finally {
    await pool.end();
  }
})();
