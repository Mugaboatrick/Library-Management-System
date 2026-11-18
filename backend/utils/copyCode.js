const { pool } = require('../config/db');

// ---------------------------------------------------------------------------
// Shared physical-copy barcode service.
//
// Format:  HHR + CATEGORY_CODE + AUTHOR_SURNAME + 3-DIGIT SUFFIX
//
//   HHR             permanent library prefix
//   CATEGORY_CODE   the configured category code (categories.code), e.g. CCB,
//                   NOV, REF, BIB. Falls back deterministically to the first
//                   four letters of the category name when no code is set.
//   AUTHOR_SURNAME  first three alphabetic characters of the author's surname
//                   (the last name for a multi-part name), uppercased and
//                   stripped of spaces/punctuation. Four examples:
//                     Patrick Mugabo -> MUG
//                     John Smith     -> SMI
//                     Alice Uwimana  -> UWI
//                     Li             -> LIX (padded consistently)
//   SUFFIX          three digits, 001-999 then 000, unique across the whole barcode
//                   namespace for that HHR+category+surname prefix.
//
// Example: HHRQCCMUG001
//
// Uniqueness and concurrency
// --------------------------
// The suffix is NOT random. A whole contiguous range is allocated from the
// `barcode_sequences` table with one atomic statement:
//
//   INSERT ... ON DUPLICATE KEY UPDATE last_value = LAST_INSERT_ID(last_value + count)
//
// MySQL serialises that statement on the primary-key row, so two simultaneous
// requests can never receive the same suffix. The allocator runs on its own
// pooled connection, so it works whether the caller is inside a transaction or
// not. `book_copies.copy_code` also carries a UNIQUE index as the final guard.
//
// When all 1,000 suffixes for a prefix are used, the allocation throws
// BARCODE_SUFFIX_EXHAUSTED with a clear message. The format is never silently
// expanded to four digits.
//
// Manual barcodes are never regenerated: callers pass a typed/scanned value as
// `preferredCodes`, and the service keeps it when it is valid and unused.
//
// This is the ONLY place physical-copy barcodes are generated. Add Copies,
// Add New Book and the Excel bulk import all call these helpers.
// ---------------------------------------------------------------------------

const PREFIX = 'HHR';
const MAX_BARCODE_LENGTH = 30; // book_copies.copy_code column width
const MAX_CATEGORY_CODE = 4;
const AUTHOR_CODE_LENGTH = 3;
const SUFFIX_DIGITS = 3;
const MIN_SUFFIX = 0;
const MAX_SUFFIX = 999;
const MAX_SEQUENCE_VALUE = MAX_SUFFIX + 1;
const SEQUENCE_EXHAUSTED = MAX_SEQUENCE_VALUE + 1;

// Characters a printed Code128 label and a keyboard can both handle. Manual
// codes outside this set are still not silently discarded by the caller, but
// the service will not reuse them as a preferred generated label.
const BARCODE_PATTERN = /^[A-Z0-9._-]+$/;

const sanitizePart = (value) => String(value === null || value === undefined ? '' : value)
  .toUpperCase()
  .replace(/[^A-Z0-9]/g, '');

// Category code from the configured `categories.code` first; fall back to the
// category name (e.g. "Reference Books" -> REFE) when no code is configured.
// The fallback is deterministic: the same category always yields the same code.
function categoryCodePart(categoryCode, categoryName) {
  let cleaned = sanitizePart(categoryCode);
  if (cleaned.length < 2) cleaned = sanitizePart(categoryName);
  if (!cleaned) cleaned = 'GEN';
  return cleaned.slice(0, MAX_CATEGORY_CODE);
}

// The surname is the family name. For "First Last" that is the second word;
// for "First Middle Last" it is the last word. A comma form such as
// "Mugabo, Patrick" is also understood. Common name suffixes are ignored.
const NAME_SUFFIXES = new Set(['JR', 'SR', 'II', 'III', 'IV', 'V', 'PHD', 'MD', 'DR']);

function surnameOf(author) {
  const raw = String(author === null || author === undefined ? '' : author).trim();
  if (!raw) return '';

  // "Mugabo, Patrick" -> take the part before the comma.
  const commaIndex = raw.indexOf(',');
  if (commaIndex > 0) return raw.slice(0, commaIndex).trim();

  const tokens = raw.split(/\s+/).filter(Boolean);
  while (tokens.length > 1 && NAME_SUFFIXES.has(tokens[tokens.length - 1].replace(/[^A-Za-z]/g, '').toUpperCase())) {
    tokens.pop();
  }
  return tokens.length ? tokens[tokens.length - 1] : '';
}

function authorSurnameInitials(author) {
  const letters = surnameOf(author).toUpperCase().replace(/[^A-Z]/g, '').slice(0, AUTHOR_CODE_LENGTH);
  return letters.padEnd(AUTHOR_CODE_LENGTH, 'X');
}

// Backwards-compatible name used by older callers/tests.
const authorInitials = authorSurnameInitials;

function formatSuffix(value) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < MIN_SUFFIX || number > MAX_SUFFIX) {
    const error = new Error(`Barcode suffix must be a whole number between 000 and ${MAX_SUFFIX}.`);
    error.code = 'BARCODE_SUFFIX_OUT_OF_RANGE';
    throw error;
  }
  return String(number).padStart(SUFFIX_DIGITS, '0');
}

function buildBarcodePrefix({ categoryCode, category, author } = {}) {
  return `${PREFIX}${categoryCodePart(categoryCode, category)}${authorSurnameInitials(author)}`;
}

// Pure formatter: useful for tests and for rendering a known suffix. The real
// allocation path uses allocateSuffix() below.
function generateCopyCode({ categoryCode, category, author, suffix } = {}) {
  return `${buildBarcodePrefix({ categoryCode, category, author })}${formatSuffix(suffix)}`;
}

function normalizeBarcode(value) {
  return String(value === null || value === undefined ? '' : value).trim().toUpperCase();
}

// A value this service may keep as a preferred/manual barcode: non-empty,
// within the column width, and printable/encodable.
function isWellFormedBarcode(value) {
  const code = normalizeBarcode(value);
  return code.length >= 1
    && code.length <= MAX_BARCODE_LENGTH
    && BARCODE_PATTERN.test(code);
}

// A barcode in the HHR + category + surname + 3-digit format.
function isGeneratedBarcode(value) {
  const code = normalizeBarcode(value);
  return isWellFormedBarcode(code)
    && code.startsWith(PREFIX)
    && /^\d{3}$/.test(code.slice(-SUFFIX_DIGITS));
}

// Resolve a category's configured code from the database. Prefer an explicit
// code supplied by the caller, then `categories.code`, then the category name.
async function resolveCategoryCode(connection, categoryName, explicitCode = null) {
  if (explicitCode && sanitizePart(explicitCode)) return explicitCode;
  const name = String(categoryName || '').trim();
  if (!name) return null;
  const [rows] = await connection.query(
    'SELECT code FROM categories WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) LIMIT 1',
    [name]
  );
  return rows[0]?.code || null;
}

// ---------------------------------------------------------------------------
// Atomic suffix allocation
// ---------------------------------------------------------------------------

let sequenceTableReady = null;

// Create the allocator table once. Done on the module pool so it never commits
// a caller's transaction as a side effect of DDL.
function ensureSequenceTable() {
  if (!sequenceTableReady) {
    sequenceTableReady = pool.query(
      `CREATE TABLE IF NOT EXISTS barcode_sequences (
         prefix VARCHAR(32) NOT NULL,
         last_value INT UNSIGNED NOT NULL DEFAULT 0,
         PRIMARY KEY (prefix)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`
    ).catch((error) => {
      sequenceTableReady = null;
      throw error;
    });
  }
  return sequenceTableReady;
}

function suffixExhaustedError(prefix) {
  const error = new Error(
    `Barcode sequence exhausted for ${prefix}: all 1,000 three-digit suffixes are already in use. `
    + 'Ask an administrator to assign a barcode manually or archive unused copies for this category/author combination.'
  );
  error.code = 'BARCODE_SUFFIX_EXHAUSTED';
  error.status = 409;
  error.prefix = prefix;
  return error;
}

// Reserve a contiguous suffix range with one atomic row update. A dedicated
// connection keeps LAST_INSERT_ID() on the same session as the statement.
async function allocateSuffixes(prefix, count) {
  const requested = Number(count);
  if (!Number.isInteger(requested) || requested < 1 || requested > MAX_SEQUENCE_VALUE) {
    throw suffixExhaustedError(prefix);
  }
  await ensureSequenceTable();
  const connection = await pool.getConnection();
  try {
    await connection.query(
      `INSERT INTO barcode_sequences (prefix, last_value)
       VALUES (?, IF(? <= ${MAX_SUFFIX}, LAST_INSERT_ID(?), LAST_INSERT_ID(${SEQUENCE_EXHAUSTED})))
       ON DUPLICATE KEY UPDATE
         last_value = IF(
           last_value < ${MAX_SUFFIX} AND last_value + ? <= ${MAX_SUFFIX},
           LAST_INSERT_ID(last_value + ?),
           IF(
             last_value < ${MAX_SEQUENCE_VALUE} AND last_value + ? <= ${MAX_SEQUENCE_VALUE},
             LAST_INSERT_ID(${SEQUENCE_EXHAUSTED}),
             last_value + LAST_INSERT_ID(0)
           )
         )`,
      [prefix, requested, requested, requested, requested, requested]
    );
    const [rows] = await connection.query('SELECT LAST_INSERT_ID() AS value');
    const last = Number(rows?.[0]?.value);
    if (!Number.isInteger(last) || last < requested) {
      if (last === 0 && requested === 1) {
        const [sequenceRows] = await connection.query(
          'SELECT last_value FROM barcode_sequences WHERE prefix = ?',
          [prefix]
        );
        if (Number(sequenceRows?.[0]?.last_value) === MAX_SEQUENCE_VALUE) {
          const zeroCode = `${prefix}${formatSuffix(0)}`;
          const [existingZero] = await connection.query(
            'SELECT id FROM book_copies WHERE copy_code = ? LIMIT 1',
            [zeroCode]
          );
          if (!existingZero.length) {
            const [claim] = await connection.query(
              'UPDATE barcode_sequences SET last_value = ? WHERE prefix = ? AND last_value = ?',
              [SEQUENCE_EXHAUSTED, prefix, MAX_SEQUENCE_VALUE]
            );
            if (claim.affectedRows === 1) return [0];
          }
        }
      }
      throw suffixExhaustedError(prefix);
    }
    const first = (last === SEQUENCE_EXHAUSTED ? MAX_SEQUENCE_VALUE : last) - requested + 1;
    if (first < 1 || last > SEQUENCE_EXHAUSTED) {
      const error = new Error('Unable to allocate a barcode suffix.');
      error.code = 'BARCODE_SUFFIX_ALLOCATION_FAILED';
      throw error;
    }
    return Array.from({ length: requested }, (_, index) => (first + index) % MAX_SEQUENCE_VALUE);
  } finally {
    connection.release();
  }
}

async function findTakenCodes(connection, codes) {
  if (!codes.length) return new Set();
  const [rows] = await connection.query(
    'SELECT copy_code FROM book_copies WHERE copy_code IN (?)',
    [codes]
  );
  return new Set(rows.map((row) => normalizeBarcode(row.copy_code)));
}

// Produce `count` unique codes. `preferredCodes` (the barcodes shown in the UI
// preview or typed/scanned by the librarian) are kept when they are valid and
// unused; otherwise fresh codes are allocated. Manual codes are never
// overwritten.
async function ensureUniqueCopyCodes(connection, {
  categoryCode = null,
  category = null,
  author = null,
  count = 0,
  preferredCodes = [],
  reserved = null
} = {}) {
  const target = Math.max(0, Number(count) || 0);
  const used = reserved instanceof Set ? reserved : new Set();
  const codes = [];
  const prefix = buildBarcodePrefix({ categoryCode, category, author });

  const preferred = [];
  const preferredSeen = new Set();
  for (const raw of Array.isArray(preferredCodes) ? preferredCodes : []) {
    if (preferred.length >= target) break;
    const code = normalizeBarcode(raw);
    if (!isWellFormedBarcode(code) || preferredSeen.has(code) || used.has(code)) continue;
    preferredSeen.add(code);
    preferred.push(code);
  }
  const takenPreferred = await findTakenCodes(connection, preferred);
  preferred.forEach((code) => {
    if (!takenPreferred.has(code)) codes.push(code);
  });

  // One atomic range update and one indexed collision query allocate a whole
  // batch. If a manually assigned barcode occupies part of the range, allocate
  // only the shortfall in another range.
  while (codes.length < target) {
    const suffixes = await allocateSuffixes(prefix, target - codes.length);
    const candidates = suffixes.map((suffix) => `${prefix}${formatSuffix(suffix)}`);
    const taken = await findTakenCodes(connection, candidates);
    candidates.forEach((code) => {
      if (!taken.has(code) && !used.has(code) && !codes.includes(code) && codes.length < target) {
        codes.push(code);
      }
    });
  }

  codes.forEach((code) => used.add(code));
  return codes;
}

// Preview values are not reservations: repeated previews and Regenerate clicks
// must not consume the finite suffix space. The final transactional save always
// allocates fresh authoritative codes and returns the saved values.
async function previewUniqueCopyCodes(connection, {
  categoryCode = null,
  category = null,
  author = null,
  count = 0,
  reserved = null
} = {}) {
  const target = Math.max(0, Number(count) || 0);
  if (!target) return [];
  if (target > MAX_SEQUENCE_VALUE) throw suffixExhaustedError(buildBarcodePrefix({ categoryCode, category, author }));
  await ensureSequenceTable();
  const prefix = buildBarcodePrefix({ categoryCode, category, author });
  const [sequenceRows] = await connection.query(
    'SELECT last_value FROM barcode_sequences WHERE prefix = ?',
    [prefix]
  );
  const [existingRows] = await connection.query(
    'SELECT copy_code FROM book_copies WHERE copy_code LIKE ?',
    [`${prefix}%`]
  );
  const existing = new Set(existingRows.map((row) => normalizeBarcode(row.copy_code)));
  const used = reserved instanceof Set ? reserved : new Set();
  const current = Number(sequenceRows[0]?.last_value) || 0;
  if (current >= SEQUENCE_EXHAUSTED) throw suffixExhaustedError(prefix);
  const cursor = current === MAX_SEQUENCE_VALUE ? MAX_SEQUENCE_VALUE - 1 : current;
  const candidates = [];
  for (let offset = 1; offset <= MAX_SEQUENCE_VALUE && candidates.length < target; offset += 1) {
    const sequenceValue = ((cursor + offset - 1) % MAX_SEQUENCE_VALUE) + 1;
    const suffix = sequenceValue % MAX_SEQUENCE_VALUE;
    const code = `${prefix}${formatSuffix(suffix)}`;
    if (!existing.has(code) && !used.has(code) && !candidates.includes(code)) candidates.push(code);
  }
  if (candidates.length !== target) throw suffixExhaustedError(prefix);
  candidates.forEach((code) => used.add(code));
  return candidates;
}

async function generateUniqueCopyCodes(connection, options = {}) {
  return ensureUniqueCopyCodes(connection, { ...options, preferredCodes: [] });
}

module.exports = {
  PREFIX,
  MAX_BARCODE_LENGTH,
  MAX_CATEGORY_CODE,
  AUTHOR_CODE_LENGTH,
  SUFFIX_DIGITS,
  MIN_SUFFIX,
  MAX_SUFFIX,
  MAX_SEQUENCE_VALUE,
  categoryCodePart,
  surnameOf,
  authorSurnameInitials,
  authorInitials,
  formatSuffix,
  buildBarcodePrefix,
  generateCopyCode,
  generateUniqueCopyCodes,
  previewUniqueCopyCodes,
  ensureUniqueCopyCodes,
  allocateSuffix: async (prefix) => (await allocateSuffixes(prefix, 1))[0],
  allocateSuffixes,
  resolveCategoryCode,
  normalizeBarcode,
  isWellFormedBarcode,
  isGeneratedBarcode
};
