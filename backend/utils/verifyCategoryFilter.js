/**
 * Regression test for the category filter.
 *
 * Bug: the category dropdowns send the categories table CODE (CCB/NOV/REF/BIB)
 * while books.category / ebooks.section store the display NAME
 * ("Biblical Books"), so ?category=BIB matched nothing and the list came back
 * empty even though the books existed.
 *
 * This asserts that BOTH forms resolve to the same rows, that matching ignores
 * case and stray whitespace, and that an unknown category still returns an
 * empty set instead of everything.
 *
 * Run: node utils/verifyCategoryFilter.js
 */
require('dotenv').config();
const jwt = require('jsonwebtoken');
const { pool } = require('../config/db');

const BASE = process.env.VERIFY_BASE_URL || 'http://localhost:5000';
let failed = 0;
const check = (label, actual, expected) => {
  const ok = String(actual) === String(expected);
  if (!ok) failed++;
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label} => ${actual}${ok ? '' : ` (expected ${expected})`}`);
};

(async () => {
  try {
    const [libs] = await pool.query(
      `SELECT id FROM users WHERE role = 'LIBRARIAN' AND status = 'ACTIVE' ORDER BY id LIMIT 1`
    );
    const token = jwt.sign({ id: libs[0].id }, process.env.JWT_SECRET, { expiresIn: '5m' });
    const get = async (path) => {
      const r = await fetch(`${BASE}${path}`, { headers: { Authorization: `Bearer ${token}` } });
      const b = await r.json();
      if (r.status !== 200) throw new Error(`HTTP ${r.status} for ${path}`);
      return b;
    };

    const [cats] = await pool.query('SELECT id, name, code FROM categories ORDER BY id');
    const [counts] = await pool.query(
      'SELECT category, COUNT(*) AS n FROM books GROUP BY category'
    );
    const countFor = (name) => {
      const hit = counts.find((c) => String(c.category).trim().toLowerCase() === name.toLowerCase());
      return hit ? hit.n : 0;
    };

    console.log('\n== books: category code and name must match the same rows ==');
    for (const c of cats) {
      const expected = countFor(c.name);
      if (expected === 0) {
        console.log(`  SKIP  "${c.name}" - no books in this category yet`);
        continue;
      }
      const byName = await get(`/api/books?page=1&limit=100&category=${encodeURIComponent(c.name)}`);
      const byCode = await get(`/api/books?page=1&limit=100&category=${encodeURIComponent(c.code)}`);
      check(`"${c.name}" by name -> rows`, byName.data.length, expected);
      check(`"${c.code}" (code) -> rows`, byCode.data.length, expected);
    }

    console.log('\n== books: matching ignores case and stray whitespace ==');
    const [firstCat] = await pool.query(
      'SELECT category FROM books WHERE category IS NOT NULL LIMIT 1'
    );
    const raw = firstCat[0].category;
    const variants = [raw, raw.toUpperCase(), raw.toLowerCase(), `  ${raw}  `, raw.toLowerCase()];
    for (const v of variants) {
      const r = await get(`/api/books?page=1&limit=100&category=${encodeURIComponent(v)}`);
      check(`"${v}" -> rows`, r.data.length, countFor(raw));
    }

    console.log('\n== books: an unknown category returns nothing (not everything) ==');
    const unknown = await get('/api/books?page=1&limit=100&category=ZZZ_NOT_A_CATEGORY');
    check('unknown category -> rows', unknown.data.length, 0);

    console.log('\n== books: an empty category is ignored (no filter applied) ==');
    const all = await get('/api/books?page=1&limit=100&category=');
    check('empty category -> rows', all.data.length, all.pagination.total);

    console.log('\n== ebooks: section accepts the code and the name ==');
    const [ebCounts] = await pool.query(
      "SELECT section, COUNT(*) AS n FROM ebooks WHERE status='ACTIVE' GROUP BY section"
    );
    for (const e of ebCounts) {
      const cat = cats.find((c) => String(c.name).toLowerCase() === String(e.section).toLowerCase());
      if (!cat) {
        console.log(`  SKIP  "${e.section}" - not a managed category`);
        continue;
      }
      const byName = await get(`/api/ebooks?limit=300&section=${encodeURIComponent(e.section)}`);
      const byCode = await get(`/api/ebooks?limit=300&section=${encodeURIComponent(cat.code)}`);
      check(`"${e.section}" by name -> rows`, byName.data.length, e.n);
      check(`"${cat.code}" (code) -> rows`, byCode.data.length, e.n);
    }

    console.log('\n== public catalog: code and name must match the same rows ==');
    for (const c of cats) {
      const expected = countFor(c.name);
      const byName = await get(`/api/books/public-catalog?category=${encodeURIComponent(c.name)}`);
      const byCode = await get(`/api/books/public-catalog?category=${encodeURIComponent(c.code)}`);
      const lower = await get(`/api/books/public-catalog?category=${encodeURIComponent(c.code.toLowerCase())}`);
      const padded = await get(`/api/books/public-catalog?category=${encodeURIComponent(`  ${c.code}  `)}`);
      check(`"${c.name}" by name -> books`, byName.data.books.length, expected);
      check(`"${c.code}" (code) -> books`, byCode.data.books.length, expected);
      check(`"${c.code.toLowerCase()}" (lower) -> books`, lower.data.books.length, expected);
      check(`"  ${c.code}  " (padded) -> books`, padded.data.books.length, expected);
    }

    console.log('\n== public catalog: an unknown category returns nothing ==');
    const unknownCat = await get('/api/books/public-catalog?category=ZZZ_NOT_A_CATEGORY');
    check('unknown category -> books', unknownCat.data.books.length, 0);
    check('unknown category -> ebooks', unknownCat.data.ebooks.length, 0);

    console.log(`\n${failed === 0 ? 'ALL CATEGORY CHECKS PASSED' : 'FAILURES DETECTED'} (${failed} failed)\n`);
  } catch (err) {
    console.error('Verification error:', err.message);
    failed = 1;
  } finally {
    await pool.end();
  }
  process.exit(failed === 0 ? 0 : 1);
})();
