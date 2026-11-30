const { test } = require('node:test');
const assert = require('node:assert/strict');
const { pool } = require('../config/db');
const { adminOwnerFilters, adminOwnerId, isScopedAdmin } = require('../utils/dataOwnership');
const { listUsers } = require('../controllers/userController');
const bookController = require('../controllers/bookController');
const categoryController = require('../controllers/categoryController');
const languageController = require('../controllers/languageController');
const shelfLocationController = require('../controllers/shelfLocationController');

const response = () => ({
  statusCode: 200,
  body: null,
  status(code) {
    this.statusCode = code;
    return this;
  },
  json(body) {
    this.body = body;
    return this;
  }
});

test('ordinary administrators receive a strict owner filter while Super Admin remains global', () => {
  const librarian = { id: 42, role: 'LIBRARIAN', is_admin: true };
  assert.equal(isScopedAdmin(librarian), true);
  assert.equal(adminOwnerId(librarian), 42);
  assert.deepEqual(
    adminOwnerFilters(librarian, ['bk.owner_admin_id', 'u.owner_admin_id']),
    {
      clause: 'bk.owner_admin_id = ? AND u.owner_admin_id = ?',
      params: [42, 42]
    }
  );

  const superAdmin = {
    id: 1,
    role: 'SUPER_ADMIN',
    customer_id: 'LIB0001',
    email: 'librarian@hopehavenschool.org',
    is_admin: true
  };
  assert.equal(isScopedAdmin(superAdmin), false);
  assert.deepEqual(adminOwnerFilters(superAdmin, ['bk.owner_admin_id']), { clause: '', params: [] });
});

test('patron lists and borrowing totals are scoped to the signed-in administrator', async (t) => {
  const queries = [];
  t.mock.method(pool, 'query', async (sql, params = []) => {
    queries.push({ sql: String(sql), params });
    return String(sql).includes('COUNT(*) AS total')
      ? [[{ total: 0 }], []]
      : [[], []];
  });

  const res = response();
  await listUsers(
    { query: {}, user: { id: 42, role: 'LIBRARIAN', is_admin: true } },
    res
  );

  assert.equal(res.statusCode, 200);
  assert.match(queries[0].sql, /u\.owner_admin_id = \?/);
  assert.deepEqual(queries[0].params, [42]);
  assert.match(queries[1].sql, /bk\.owner_admin_id = \?/);
  assert.match(queries[1].sql, /u\.owner_admin_id = \?/);
  assert.deepEqual(queries[1].params, [42, 42, 20, 0]);
});

test('public catalog returns paginated global records without owner fields', async (t) => {
  const queries = [];
  t.mock.method(pool, 'query', async (sql, params = []) => {
    const text = String(sql);
    queries.push({ sql: text, params });
    if (text.includes('SELECT code, name FROM categories')) {
      return [[{ code: 'NOV', name: 'Novels' }], []];
    }
    if (text.includes('COUNT(*) AS total FROM books')) return [[{ total: 51 }], []];
    if (text.includes('COUNT(*) AS total FROM ebooks')) return [[{ total: 4 }], []];
    if (text.includes('FROM books b') && text.includes('LIMIT ? OFFSET ?')) {
      return [[{ id: 5, title: 'Public title' }], []];
    }
    if (text.includes('FROM ebooks e') && text.includes('LIMIT ? OFFSET ?')) {
      return [[{ id: 9, title: 'Public e-book' }], []];
    }
    return [[], []];
  });

  const res = response();
  await bookController.publicCatalog({ query: { page: '2', limit: '25' } }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.pagination.page, 2);
  assert.equal(res.body.data.pagination.books.total, 51);
  assert.equal(res.body.data.pagination.ebooks.total, 4);
  assert.deepEqual(
    queries.filter(({ sql }) => sql.includes('LIMIT ? OFFSET ?')).map(({ params }) => params.slice(-2)),
    [[25, 25], [25, 25]]
  );
  assert.ok(queries.every(({ sql }) => !sql.includes('owner_admin_id')));
});

test('configuration detail and mutation endpoints reject another administrator’s IDs', async (t) => {
  const queries = [];
  t.mock.method(pool, 'query', async (sql, params = []) => {
    queries.push({ sql: String(sql), params });
    return [[], []];
  });

  const admin = { id: 42, role: 'LIBRARIAN', is_admin: true };
  const calls = [
    [categoryController.getSubjects, { params: { categoryId: '51' } }],
    [categoryController.updateCategory, { params: { id: '51' }, body: { name: 'Changed' } }],
    [languageController.updateLanguage, { params: { id: '52' }, body: { name: 'Changed' } }],
    [shelfLocationController.deleteShelfLocation, { params: { id: '53' } }]
  ];

  for (const [handler, request] of calls) {
    const res = response();
    await handler({ ...request, user: admin }, res);
    assert.equal(res.statusCode, 404);
  }

  assert.equal(queries.length, calls.length);
  assert.ok(queries.every(({ sql }) => /owner_admin_id\s*=\s*\?/.test(sql)));
  assert.deepEqual(queries.map(({ params }) => params.slice(-1)), [[42], [42], [42], [42]]);
});

test('book creation rejects a shelf or language ID not owned by the signed-in administrator', async (t) => {
  const queries = [];
  t.mock.method(pool, 'query', async (sql, params = []) => {
    const text = String(sql);
    queries.push({ sql: text, params });
    if (text.includes('FROM categories c')) return [[{ id: 5, name: 'Admin Category', code: 'ADM' }], []];
    return [[], []];
  });

  const admin = { id: 42, role: 'LIBRARIAN', is_admin: true };
  const shelfRes = response();
  await bookController.addBook({
    user: admin,
    body: { title: 'Scoped book', category: 'Admin Category', shelf_location_id: '53', language_id: '52' }
  }, shelfRes);
  assert.equal(shelfRes.statusCode, 400);
  assert.match(queries[1].sql, /owner_admin_id\s*=\s*\?/);
  assert.deepEqual(queries[1].params, ['53', 42]);

  queries.length = 0;
  const languageRes = response();
  await bookController.addBook({
    user: admin,
    body: { title: 'Scoped book', category: 'Admin Category', language_id: '52' }
  }, languageRes);
  assert.equal(languageRes.statusCode, 400);
  assert.match(queries[1].sql, /owner_admin_id\s*=\s*\?/);
  assert.deepEqual(queries[1].params, ['52', 42]);
});

test('Super Admin configuration lists remain global and include creator identity', async (t) => {
  const queries = [];
  t.mock.method(pool, 'query', async (sql, params = []) => {
    const text = String(sql);
    queries.push({ sql: text, params });
    if (text.includes('FROM categories c')) {
      return [[{
        id: 5, name: 'Admin Category', code: 'ADM', owner_admin_id: 42,
        owner_admin_name: 'Admin Example', owner_admin_role: 'LIBRARIAN'
      }], []];
    }
    return [[], []];
  });

  const res = response();
  await categoryController.listCategories({
    user: {
      id: 1,
      role: 'SUPER_ADMIN',
      customer_id: 'LIB0001',
      email: 'librarian@hopehavenschool.org',
      is_admin: true
    }
  }, res);

  assert.equal(res.statusCode, 200);
  assert.match(queries[0].sql, /owner_admin_name/);
  assert.doesNotMatch(queries[0].sql, /WHERE c\.owner_admin_id = \?/);
  assert.equal(res.body.data[0].owner_admin_name, 'Admin Example');
});
