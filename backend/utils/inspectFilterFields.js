/**
 * Read-only inspection of the fields the Manage Books filters run on, so the
 * frontend compares against the right column and value shapes.
 * Run: node utils/inspectFilterFields.js
 */
require('dotenv').config();
const { pool } = require('../config/db');

(async () => {
  try {
    const [b] = await pool.query(
      `SELECT id, title, author, category, isbn, subject, grade_level, publish_year
       FROM books ORDER BY id`
    );
    console.log('\n== books (title | author | category | isbn | subject | grade_level | year) ==');
    b.forEach((r) => console.log(
      `  ${r.title} | ${r.author} | ${r.category} | ${r.isbn} | ${r.subject} | ` +
      `grade_level=${JSON.stringify(r.grade_level)} | year=${JSON.stringify(r.publish_year)}`
    ));

    console.log('\n== distinct grade_level (books) ==');
    const [gl] = await pool.query(
      'SELECT grade_level, COUNT(*) n FROM books GROUP BY grade_level ORDER BY grade_level'
    );
    gl.forEach((r) => console.log(`  ${JSON.stringify(r.grade_level)} -> ${r.n}`));

    console.log('\n== distinct publish_year (books) ==');
    const [py] = await pool.query(
      'SELECT publish_year, COUNT(*) n FROM books GROUP BY publish_year ORDER BY publish_year'
    );
    py.forEach((r) => console.log(`  ${JSON.stringify(r.publish_year)} -> ${r.n}`));

    console.log('\n== distinct grade_level / publish_year (ebooks) ==');
    const [e] = await pool.query(
      "SELECT grade_level, publish_year, COUNT(*) n FROM ebooks WHERE status='ACTIVE' GROUP BY grade_level, publish_year"
    );
    e.forEach((r) => console.log(`  grade_level=${JSON.stringify(r.grade_level)} year=${JSON.stringify(r.publish_year)} -> ${r.n}`));

    console.log('\n== authors (books) ==');
    const [au] = await pool.query('SELECT author, COUNT(*) n FROM books GROUP BY author ORDER BY author');
    au.forEach((r) => console.log(`  ${JSON.stringify(r.author)} -> ${r.n}`));

    console.log('\n== copy status distribution ==');
    const [cs] = await pool.query(
      'SELECT bc.status, COUNT(*) n FROM book_copies bc GROUP BY bc.status'
    );
    cs.forEach((r) => console.log(`  ${r.status} -> ${r.n}`));

    console.log('\n== overdue borrowings ==');
    const [od] = await pool.query(
      "SELECT COUNT(*) n FROM borrowings WHERE status = 'OVERDUE'"
    );
    console.log(`  ${od[0].n}`);
  } catch (err) {
    console.error('ERROR:', err.message);
  } finally {
    await pool.end();
  }
})();
