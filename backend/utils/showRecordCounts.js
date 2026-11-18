/**
 * Final integrity snapshot: record counts and how many covers are stored, so
 * a change (or a test) that touched a record is visible at a glance.
 * Run: node utils/showRecordCounts.js
 */
require('dotenv').config();
const { pool } = require('../config/db');

(async () => {
  try {
    const [[r]] = await pool.query(`
      SELECT (SELECT COUNT(*) FROM books) books,
             (SELECT COUNT(*) FROM book_copies) copies,
             (SELECT COUNT(*) FROM borrowings) borrowings,
             (SELECT COUNT(*) FROM returns) returns_,
             (SELECT COUNT(*) FROM fines) fines,
             (SELECT COUNT(*) FROM users) users,
             (SELECT COUNT(*) FROM categories) categories,
             (SELECT COUNT(*) FROM copy_condition_history) condition_history,
             (SELECT COUNT(*) FROM books WHERE cover_image IS NOT NULL AND cover_image <> '') books_with_cover,
             (SELECT COUNT(*) FROM ebooks WHERE cover_image IS NOT NULL AND cover_image <> '') ebooks_with_cover
    `);
    console.log('\n== record counts ==');
    console.log(`  books=${r.books} copies=${r.copies} borrowings=${r.borrowings} returns=${r.returns_}`);
    console.log(`  fines=${r.fines} users=${r.users} categories=${r.categories} condition_history=${r.condition_history}`);
    console.log(`\n== stored covers ==`);
    console.log(`  books=${r.books_with_cover} ebooks=${r.ebooks_with_cover}\n`);
  } catch (err) {
    console.error('Error:', err.message);
  } finally {
    await pool.end();
  }
})();
