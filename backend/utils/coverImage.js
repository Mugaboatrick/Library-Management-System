// Shared cover-image handling for both hard-copy books and e-books.
//
// One place owns the rules so the two book types behave identically:
//   * ONLY the cover_image column is touched. Title, author, ISBN, category,
//     subject, level, publication year, shelf location, printed barcode
//     payloads and every physical copy record are left exactly as they were.
//   * Files live in uploads/covers (shared with e-book covers) and are served
//     from the existing /uploads/covers static route — no second storage
//     system and no change to the database schema.
const fs = require('fs');
const path = require('path');
const { coversDir } = require('../middleware/upload');

// Only these two tables may be written to by this helper.
const ALLOWED_TABLES = ['books', 'ebooks'];

const isRemovalRequest = (flag) =>
  ['true', '1', 'remove', 'yes'].includes(String(flag === undefined || flag === null ? '' : flag).trim().toLowerCase());

/**
 * Replace or clear the cover of one book/e-book row.
 *
 * @returns {{ status: number, message?: string, coverImage?: string|null }}
 *   status 200 on success, or 400/404 with a message the UI can display.
 */
async function applyCover({ pool, table, id, file, remove, whereClause = '', whereParams = [] }) {
  if (!ALLOWED_TABLES.includes(table)) {
    throw new Error(`applyCover: refusing to update unknown table "${table}"`);
  }

  const [exist] = await pool.query(
    `SELECT id, cover_image FROM ${table} WHERE id = ? ${whereClause}`,
    [id, ...whereParams]
  );
  if (exist.length === 0) return { status: 404, message: 'Not found' };

  const previous = exist[0].cover_image;

  // Nothing uploaded and no removal asked for — the caller sent an empty form.
  if (!file && !isRemovalRequest(remove)) {
    return { status: 400, message: 'Choose an image file to upload' };
  }

  const coverImage = file ? `/uploads/covers/${file.filename}` : null;

  await pool.query(
    `UPDATE ${table} SET cover_image = ? WHERE id = ? ${whereClause}`,
    [coverImage, id, ...whereParams]
  );

  // Delete the replaced file so uploads do not pile up forever. Only ever
  // touch a bare filename inside coversDir: cover_image holds a stored path,
  // and anything else in that folder belongs to another record.
  if (previous && previous !== coverImage) {
    const oldName = path.basename(previous);
    if (oldName && !oldName.includes('..')) {
      try { fs.unlinkSync(path.join(coversDir, oldName)); } catch { /* already gone */ }
    }
  }

  return { status: 200, coverImage };
}

module.exports = { applyCover, isRemovalRequest, COVER_URL_PREFIX: '/uploads/covers/' };