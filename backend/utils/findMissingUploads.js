/**
 * Finds every stored file path that no longer exists on disk.
 *
 * The database keeps paths like "/uploads/profiles/profile_30_xxx.png", but
 * the file itself can be missing (deleted, moved, or never written). The
 * browser then requests it and the static route answers 404 - which is the
 * classic "Failed to load resource: 404" in the console.
 *
 * Read-only. Run: node utils/findMissingUploads.js
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { pool } = require('../config/db');

const BACKEND = path.join(__dirname, '..');
const STATIC_DIRS = ['uploads/profiles', 'uploads/qrcards', 'uploads/covers', 'uploads/ebooks'];

// Every column that stores an uploaded file path.
const SOURCES = [
  ['users', 'profile_image', 'profile image'],
  ['users', 'qr_code_url', 'QR card'],
  ['books', 'cover_image', 'book cover'],
  ['ebooks', 'cover_image', 'e-book cover'],
  ['ebooks', 'file_path', 'e-book file'],
  ['ebooks', 'qr_code', 'e-book QR'],
  ['customer_cards', 'qr_code_url', 'customer card']
];

(async () => {
  try {
    let missing = 0;
    let checked = 0;

    for (const [table, column, label] of SOURCES) {
      let rows = [];
      try {
        [rows] = await pool.query(
          `SELECT id, ${column} AS p FROM ${table} WHERE ${column} IS NOT NULL AND ${column} <> ''`
        );
      } catch (e) {
        console.log(`\n  (${table}.${column} not available: ${e.message})`);
        continue;
      }
      if (rows.length === 0) continue;

      console.log(`\n== ${table}.${column} (${label}) — ${rows.length} row(s) ==`);
      for (const r of rows) {
        const p = String(r.p);
        if (!p.startsWith('/uploads/')) {
          console.log(`  #${r.id} "${p}" — not an uploads path, skipped`);
          continue;
        }
        checked++;
        const onDisk = path.join(BACKEND, p.replace(/^\/+/, ''));
        const exists = fs.existsSync(onDisk);
        if (!exists) {
          missing++;
          console.log(`  MISSING  #${r.id} -> ${p}`);
          // Which folder does it look like it belongs to?
          const folder = p.split('/')[2] || '?';
          const dir = path.join(BACKEND, 'uploads', folder);
          const siblings = fs.existsSync(dir)
            ? fs.readdirSync(dir).filter((f) => f.startsWith(path.basename(p).split('_').slice(0, 2).join('_')))
            : [];
          if (siblings.length) {
            console.log(`          similar files in uploads/${folder}: ${siblings.slice(0, 4).join(', ')}`);
          }
        }
      }
    }

    console.log(`\n== summary ==`);
    console.log(`  paths checked: ${checked}`);
    console.log(`  missing files: ${missing}`);
    if (missing > 0) {
      console.log('\n  The browser requests each missing file and the static route answers 404.');
      console.log('  Fix by either restoring the file or clearing the stale path in the database.');
    }
    console.log('');
  } catch (err) {
    console.error('Error:', err.message);
  } finally {
    await pool.end();
  }
})();
