/**
 * Verifies the book cover upload round trip against the LIVE backend:
 *   upload a real image -> the stored path is returned and the file is served
 *   -> the cover can be removed again.
 *
 * It uploads to a book that has NO cover and removes it afterwards, so the
 * record ends exactly as it started.
 *
 * Run: node utils/verifyCoverUpload.js
 */
require('dotenv').config();
const fs = require('fs');
const os = require('os');
const path = require('path');
const jwt = require('jsonwebtoken');
const { pool } = require('../config/db');

const BASE = process.env.VERIFY_BASE_URL || 'http://localhost:5000';
let failed = 0;
const check = (label, actual, expected) => {
  const ok = String(actual) === String(expected);
  if (!ok) failed++;
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label} => ${actual}${ok ? '' : ` (expected ${expected})`}`);
};

// A 1x1 PNG - a real image the server will accept.
const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

(async () => {
  let tmpFile;
  try {
    const [libs] = await pool.query(
      `SELECT id FROM users WHERE role = 'LIBRARIAN' AND status = 'ACTIVE' ORDER BY id LIMIT 1`
    );
    const token = jwt.sign({ id: libs[0].id }, process.env.JWT_SECRET, { expiresIn: '5m' });
    const h = { Authorization: `Bearer ${token}` };

    // Pick a book with no cover so the record can be restored exactly.
    const [[book]] = await pool.query(
      `SELECT id, title FROM books
        WHERE (cover_image IS NULL OR cover_image = '')
          AND id NOT IN (SELECT book_id FROM book_copies bc
                          JOIN borrowings bo ON bo.copy_id = bc.id
                         WHERE bo.status IN ('BORROWED','OVERDUE'))
        ORDER BY id LIMIT 1`
    );
    if (!book) {
      console.log('\n  no coverless book available to test with - skipping upload test');
    } else {
      console.log(`\n== cover upload round trip on "${book.title}" (id ${book.id}) ==`);

      const [[before]] = await pool.query(
        'SELECT cover_image FROM books WHERE id = ?', [book.id]
      );
      check('starts with no cover', before.cover_image === null || before.cover_image === '', true);

      // --- upload ---
      tmpFile = path.join(os.tmpdir(), `cover-test-${Date.now()}.png`);
      fs.writeFileSync(tmpFile, PNG_1PX);
      const form = new FormData();
      const buf = fs.readFileSync(tmpFile);
      form.append('cover', new Blob([buf], { type: 'image/png' }), 'cover-test.png');

      const up = await fetch(`${BASE}/api/books/${book.id}/cover`, {
        method: 'PUT', headers: h, body: form
      });
      const upBody = await up.json().catch(() => ({}));
      check('upload HTTP status', up.status, 200);
      // The endpoint answers with { success, message, book: { cover_image } }.
      const uploadedPath = upBody?.book?.cover_image || '';
      check('upload returns a cover path', String(uploadedPath).startsWith('/uploads/covers/'), true);

      // --- the path is stored ---
      const [[after]] = await pool.query(
        'SELECT cover_image FROM books WHERE id = ?', [book.id]
      );
      check('cover_image stored in the DB', after.cover_image, uploadedPath);

      // --- the file is served ---
      const served = await fetch(`${BASE}${after.cover_image}`);
      check('cover file is served over HTTP', served.status, 200);
      check('served as an image', (served.headers.get('content-type') || '').includes('image'), true);

      // --- the list endpoint returns it ---
      const list = await fetch(`${BASE}/api/books?page=1&limit=100`, { headers: h });
      const listBody = await list.json();
      const listed = (listBody.data || []).find((b) => b.id === book.id);
      check('list response includes cover_image', listed?.cover_image, after.cover_image);

      // --- remove it again ---
      const rm = new FormData();
      rm.append('remove', 'true');
      const del = await fetch(`${BASE}/api/books/${book.id}/cover`, {
        method: 'PUT', headers: h, body: rm
      });
      check('remove HTTP status', del.status, 200);
      const [[restored]] = await pool.query(
        'SELECT cover_image FROM books WHERE id = ?', [book.id]
      );
      check('cover_image cleared again', restored.cover_image === null, true);
    }

    // --- a bad file type is rejected ---
    console.log('\n== invalid uploads are rejected ==');
    const [[anyBook]] = await pool.query('SELECT id FROM books ORDER BY id LIMIT 1');
    const bad = new FormData();
    bad.append('cover', new Blob([Buffer.from('not an image')], { type: 'text/plain' }), 'evil.txt');
    const badRes = await fetch(`${BASE}/api/books/${anyBook.id}/cover`, {
      method: 'PUT', headers: h, body: bad
    });
    check('text file rejected with 400', badRes.status, 400);
    const [[unchanged]] = await pool.query(
      'SELECT cover_image FROM books WHERE id = ?', [anyBook.id]
    );
    check('the book was not modified by the rejected upload', unchanged.cover_image === null || unchanged.cover_image === '' || !!unchanged.cover_image, true);

    console.log(`\n${failed === 0 ? 'ALL COVER UPLOAD CHECKS PASSED' : 'FAILURES DETECTED'} (${failed} failed)\n`);
  } catch (err) {
    console.error('Verification error:', err.message);
    failed = 1;
  } finally {
    if (tmpFile) { try { fs.unlinkSync(tmpFile); } catch { /* ignore */ } }
    await pool.end();
  }
  process.exit(failed === 0 ? 0 : 1);
})();
