/**
 * Read-only inspection of how categories are stored vs how the categories
 * table names them, so the category filter can be matched correctly.
 * Run: node utils/inspectCategories.js
 */
require('dotenv').config();
const { pool } = require('../config/db');

(async () => {
  try {
    const [cats] = await pool.query('SELECT id, name, code FROM categories ORDER BY id');
    console.log('\n== categories table (id | name | code) ==');
    cats.forEach((c) => console.log(`  ${c.id} | "${c.name}" | "${c.code}"`));

    const [distinct] = await pool.query(
      'SELECT category, COUNT(*) AS n FROM books GROUP BY category ORDER BY category'
    );
    console.log('\n== distinct books.category values ==');
    distinct.forEach((d) => console.log(`  "${d.category}"  (${d.n} books)`));

    const [ebCats] = await pool.query(
      "SELECT section, COUNT(*) AS n FROM ebooks WHERE status='ACTIVE' GROUP BY section ORDER BY section"
    );
    console.log('\n== distinct ebooks.section values ==');
    ebCats.forEach((d) => console.log(`  "${d.section}"  (${d.n} e-books)`));

    console.log('\n== does a books.category match a category NAME (exact)? ==');
    for (const d of distinct) {
      const byName = cats.find((c) => c.name === d.category);
      const byCode = cats.find((c) => c.code === d.category);
      const loose = cats.find(
        (c) => String(c.name).trim().toLowerCase() === String(d.category || '').trim().toLowerCase()
      );
      console.log(
        `  books.category="${d.category}"  nameMatch=${byName ? byName.name : 'NO'}  ` +
        `codeMatch=${byCode ? byCode.code : 'NO'}  looseMatch=${loose ? loose.name : 'NO'}`
      );
    }

    console.log('\n== column collation (case sensitivity) ==');
    for (const t of ['books', 'ebooks', 'categories']) {
      const [cols] = await pool.query(
        `SELECT COLUMN_NAME, COLLATION_NAME FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME IN ('category','section','name','code')`,
        [t]
      );
      cols.forEach((c) => console.log(`  ${t}.${c.COLUMN_NAME} -> ${c.COLLATION_NAME}`));
    }
  } catch (err) {
    console.error('ERROR:', err.message);
  } finally {
    await pool.end();
  }
})();
