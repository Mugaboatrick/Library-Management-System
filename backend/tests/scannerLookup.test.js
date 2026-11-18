// Scanner lookup regression:
// - exact, index-usable equality for scanned copy barcodes
// - case-insensitive scans still resolve (utf8mb4_general_ci)
// - unknown alphanumeric scans return 404 without a full-table match
// - repeated scans are stateless and identical
// - add-copy validation still reports duplicate and already-taken codes
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { pool } = require('../config/db');
const bookController = require('../controllers/bookController');
const borrowController = require('../controllers/borrowController');

const originalQuery = pool.query;
const TAKEN = ['HHQR1YJRE5Z', 'HHR1377278225'];

const makeRes = () => ({
  statusCode: 200,
  status(code) { this.statusCode = code; return this; },
  json(payload) { this.payload = payload; return this; }
});

const sqlCalls = [];
const mockQuery = async (sql, params = []) => {
  sqlCalls.push({ sql, params });
  if (sql.includes('FROM book_copies bc') && sql.includes('bc.copy_code = ?')) {
    const code = String(params[0] || '').trim().toUpperCase();
    if (TAKEN.includes(code)) {
      return [[{
        id: 11,
        book_id: 150,
        copy_code: code,
        status: code === 'HHQR1YJRE5Z' ? 'AVAILABLE' : 'BORROWED',
        current_condition: 'GOOD',
        initial_condition: 'GOOD',
        title: 'my name is kagarara',
        author: 'Kagarara',
        category: 'Fiction',
        subject: null,
        grade_level: null,
        shelf_location: null,
        publish_year: 2020
      }], []];
    }
    return [[], []];
  }
  if (sql.includes('book_barcode = ?')) return [[], []];
  if (sql.includes('FROM ebooks')) return [[], []];
  if (sql.includes('SELECT copy_code FROM book_copies WHERE copy_code IN')) {
    const requested = Array.isArray(params[0]) ? params[0] : [params[0]];
    return [[...new Set(requested.filter((code) => TAKEN.includes(code)))].map((copy_code) => ({ copy_code })), []];
  }
  throw new Error(`Unexpected query in scanner test: ${sql}`);
};

test.before(() => {
  pool.query = mockQuery;
});

test.after(() => {
  pool.query = originalQuery;
});

test.beforeEach(() => {
  sqlCalls.length = 0;
});

const resolve = async (code) => {
  const res = makeRes();
  await bookController.resolveScan({ query: { code } }, res);
  return res;
};

test('a scanned copy barcode resolves with one index-usable exact lookup', async () => {
  const res = await resolve('HHQR1YJRE5Z');
  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.kind, 'copy');
  assert.equal(res.payload.copy_code, 'HHQR1YJRE5Z');
  assert.equal(sqlCalls.length, 1);
  assert.match(sqlCalls[0].sql, /bc\.copy_code = \?/);
  assert.doesNotMatch(sqlCalls[0].sql, /UPPER\s*\(/i);
  assert.deepEqual(sqlCalls[0].params, ['HHQR1YJRE5Z']);
});

test('a lowercase scan resolves through the case-insensitive column collation', async () => {
  const res = await resolve('hhqr1yjre5z');
  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.copy_code, 'HHQR1YJRE5Z');
  assert.equal(sqlCalls.length, 1, 'case handling must not add a second lookup');
  assert.deepEqual(sqlCalls[0].params, ['hhqr1yjre5z']);
});

test('an unknown alphanumeric scan reports 404 without any function-wrapped scan', async () => {
  const res = await resolve('NOPE000000000');
  assert.equal(res.statusCode, 404);
  assert.equal(res.payload.success, false);
  sqlCalls.forEach(({ sql }) => assert.doesNotMatch(sql, /UPPER\s*\(\s*(bc\.)?copy_code/i));
  sqlCalls.forEach(({ sql }) => assert.doesNotMatch(sql, /UPPER\s*\(\s*book_barcode/i));
});

test('repeated scans return the same result and stay one query per scan', async () => {
  const results = [];
  for (let i = 0; i < 5; i += 1) {
    sqlCalls.length = 0;
    const res = await resolve('HHR1377278225');
    assert.equal(res.statusCode, 200);
    assert.equal(sqlCalls.length, 1);
    results.push(res.payload.copy_code);
  }
  assert.deepEqual(results, Array(5).fill('HHR1377278225'));
});

test('return lookup by copy uses exact equality and accepts a lowercase scan', async () => {
  pool.query = async (sql, params = []) => {
    sqlCalls.push({ sql, params });
    if (sql.includes('FROM book_copies bc') && sql.includes('bc.copy_code = ?')) {
      return [[{
        borrowing_id: 77,
        borrowing_status: 'BORROWED',
        borrow_date: '2026-11-01',
        due_date: '2026-11-15',
        loan_days: 14,
        condition_at_issue: 'GOOD',
        copy_id: 11,
        copy_code: 'HHR1377278225',
        copy_status: 'BORROWED',
        current_condition: 'GOOD',
        initial_condition: 'GOOD',
        latest_condition: 'GOOD',
        book_id: 150,
        title: 'my name is kagarara',
        author: 'Kagarara',
        category: 'Fiction',
        book_price: 5000,
        user_id: 30,
        customer_id: 'STU0001',
        first_name: 'Mugabo',
        last_name: 'Patrick',
        email: 'student@example.test',
        user_role: 'STUDENT',
        user_status: 'ACTIVE',
        class_name: 'S1'
      }], []];
    }
    if (sql.includes('SELECT DATEDIFF')) return [[{ days: 5 }], []];
    throw new Error(`Unexpected return lookup query: ${sql}`);
  };
  try {
    const res = makeRes();
    await borrowController.lookupReturnByCopy({ query: { copy_code: 'hhr1377278225' } }, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.payload.loan.copy_code, 'HHR1377278225');
    assert.match(sqlCalls[0].sql, /bc\.copy_code = \?/);
    assert.doesNotMatch(sqlCalls[0].sql, /UPPER\s*\(/i);
    assert.deepEqual(sqlCalls[0].params, ['hhr1377278225']);
  } finally {
    pool.query = mockQuery;
  }
});

test('add-copy validation reports batch duplicates and already-taken barcodes', async () => {
  const res = makeRes();
  await bookController.checkCopyCodes({ body: { codes: ['HHQR1YJRE5Z', 'HHQR1YJRE5Z', 'FRESH001'] } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.valid, false);
  const reasons = res.payload.problems.map((problem) => problem.index);
  assert.deepEqual(reasons, [0, 1]);
  const lookup = sqlCalls.find(({ sql }) => sql.includes('copy_code IN'));
  assert.ok(lookup, 'expected one batched existence check');
  assert.match(lookup.sql, /copy_code IN \(\?\)/);
  assert.doesNotMatch(lookup.sql, /UPPER\s*\(/i);
});

test('no scanner controller still wraps copy code or book barcode in UPPER()', () => {
  const controllers = [
    path.join(__dirname, '..', 'controllers', 'bookController.js'),
    path.join(__dirname, '..', 'controllers', 'borrowController.js'),
    path.join(__dirname, '..', 'services', 'aiService.js')
  ];
  controllers.forEach((file) => {
    const source = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(source, /UPPER\s*\(\s*(bc\.)?copy_code\s*\)/i, file);
    assert.doesNotMatch(source, /UPPER\s*\(\s*book_barcode\s*\)/i, file);
  });
});
