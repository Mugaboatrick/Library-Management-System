const { test } = require('node:test');
const assert = require('node:assert/strict');
const { pool } = require('../config/db');
const educationController = require('../controllers/educationController');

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

const admin = { id: 42, role: 'SECONDARY_ADMIN', is_admin: true };

test('creating an education category does not create default classes or levels', async (t) => {
  const queries = [];
  t.mock.method(pool, 'query', async (sql, params = []) => {
    const text = String(sql);
    queries.push({ text, params });
    if (text.includes('SELECT id FROM educational_categories')) return [[], []];
    if (text.includes('INSERT INTO educational_categories')) return [{ insertId: 71 }, []];
    if (text.includes('INSERT INTO audit_logs')) return [{ affectedRows: 1 }, []];
    throw new Error(`Unexpected query: ${text}`);
  });

  const res = response();
  await educationController.addEducationalCategory({
    body: { name: 'Optional Classes', pathway: 'SECONDARY' },
    user: admin
  }, res);

  assert.equal(res.statusCode, 201);
  assert.ok(queries.some(({ text }) => text.includes('INSERT INTO educational_categories')));
  assert.ok(queries.every(({ text }) => !/INSERT INTO (secondary_classes|vocational_levels|academic_combinations)/i.test(text)));
});

test('adding a class assigns it to the selected owned category', async (t) => {
  let insertedClass;
  t.mock.method(pool, 'query', async (sql, params = []) => {
    const text = String(sql);
    if (text.includes('SELECT id, pathway, owner_admin_id FROM educational_categories')) {
      return [[{ id: 71, pathway: 'SECONDARY', owner_admin_id: admin.id }], []];
    }
    if (text.includes('SELECT id FROM secondary_classes WHERE educational_category_id')) return [[], []];
    if (text.includes('INSERT INTO secondary_classes')) {
      insertedClass = params;
      return [{ insertId: 88 }, []];
    }
    if (text.includes('INSERT INTO audit_logs')) return [{ affectedRows: 1 }, []];
    throw new Error(`Unexpected query: ${text}`);
  });

  const res = response();
  await educationController.addSecondaryClass({
    body: { educational_category_id: '71', name: 'S1 Blue' },
    user: admin
  }, res);

  assert.equal(res.statusCode, 201);
  assert.deepEqual(insertedClass, ['71', 'S1 Blue', null, admin.id]);
});

test('listing a category returns all its registered classes within the owner scope', async (t) => {
  let listQuery;
  const registeredClasses = [
    { id: 88, educational_category_id: 71, name: 'S1 Blue' },
    { id: 89, educational_category_id: 71, name: 'S1 Green' }
  ];
  t.mock.method(pool, 'query', async (sql, params = []) => {
    listQuery = { sql: String(sql), params };
    return [registeredClasses, []];
  });

  const res = response();
  await educationController.listSecondaryClasses({
    query: { educational_category_id: '71' },
    user: admin
  }, res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.data, registeredClasses);
  assert.match(listQuery.sql, /sc\.educational_category_id = \?/);
  assert.match(listQuery.sql, /sc\.owner_admin_id = \?/);
  assert.deepEqual(listQuery.params, [admin.id, 71]);
});

test('Super Admin can add a class globally while preserving its category owner', async (t) => {
  let insertedClass;
  const superAdmin = {
    id: 1,
    role: 'SUPER_ADMIN',
    customer_id: 'LIB0001',
    email: 'librarian@hopehavenschool.org',
    is_admin: true
  };
  t.mock.method(pool, 'query', async (sql, params = []) => {
    const text = String(sql);
    if (text.includes('SELECT id, pathway, owner_admin_id FROM educational_categories')) {
      return [[{ id: 71, pathway: 'SECONDARY', owner_admin_id: 99 }], []];
    }
    if (text.includes('SELECT id FROM secondary_classes WHERE educational_category_id')) return [[], []];
    if (text.includes('INSERT INTO secondary_classes')) {
      insertedClass = params;
      return [{ insertId: 88 }, []];
    }
    if (text.includes('INSERT INTO audit_logs')) return [{ affectedRows: 1 }, []];
    throw new Error(`Unexpected query: ${text}`);
  });

  const res = response();
  await educationController.addSecondaryClass({
    body: { educational_category_id: '71', name: 'S1 Blue' },
    user: superAdmin
  }, res);

  assert.equal(res.statusCode, 201);
  assert.deepEqual(insertedClass, ['71', 'S1 Blue', null, 99]);
});

test('adding a class rejects another administrator’s category and duplicates', async (t) => {
  let categoryOwner = 99;
  let duplicate = false;
  const statements = [];
  t.mock.method(pool, 'query', async (sql, params = []) => {
    const text = String(sql);
    statements.push(text);
    if (text.includes('SELECT id, pathway, owner_admin_id FROM educational_categories')) {
      return [[{ id: 71, pathway: 'SECONDARY', owner_admin_id: categoryOwner }], []];
    }
    if (text.includes('SELECT id FROM secondary_classes WHERE educational_category_id')) {
      return [duplicate ? [{ id: 90 }] : [], []];
    }
    if (text.includes('INSERT INTO secondary_classes')) return [{ insertId: 88 }, []];
    if (text.includes('INSERT INTO audit_logs')) return [{ affectedRows: 1 }, []];
    throw new Error(`Unexpected query: ${text}`);
  });

  const foreignCategory = response();
  await educationController.addSecondaryClass({
    body: { educational_category_id: '71', name: 'S1 Blue' },
    user: admin
  }, foreignCategory);
  assert.equal(foreignCategory.statusCode, 404);
  assert.ok(statements.every((text) => !text.includes('INSERT INTO secondary_classes')));

  categoryOwner = admin.id;
  duplicate = true;
  const duplicateClass = response();
  await educationController.addSecondaryClass({
    body: { educational_category_id: '71', name: 'S1 Blue' },
    user: admin
  }, duplicateClass);
  assert.equal(duplicateClass.statusCode, 400);
  assert.ok(statements.every((text) => !text.includes('INSERT INTO secondary_classes')));
});
