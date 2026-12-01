const { test } = require('node:test');
const assert = require('node:assert/strict');
const { pool } = require('../config/db');
const categoryController = require('../controllers/categoryController');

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

test('adding an Unclassified subject stores NULL and labels it in the audit record', async (t) => {
  const inserts = [];
  t.mock.method(pool, 'query', async (sql, params = []) => {
    const text = String(sql);
    if (text.includes('SELECT c.id, c.name FROM categories c')) return [[{ id: 7, name: 'Fiction' }], []];
    if (text.includes('SELECT s.id FROM subjects s JOIN categories c')) return [[], []];
    if (text.includes('INSERT INTO subjects')) {
      inserts.push(params);
      return [{ insertId: 81 }, []];
    }
    if (text.includes('INSERT INTO audit_logs')) {
      inserts.push(params);
      return [{ affectedRows: 1 }, []];
    }
    throw new Error(`Unexpected query: ${text}`);
  });

  const res = response();
  await categoryController.addSubject({
    params: { categoryId: '7' },
    body: { name: 'Creative Writing', level: null },
    user: admin
  }, res);

  assert.equal(res.statusCode, 201);
  assert.deepEqual(inserts[0], ['7', 'Creative Writing', null]);
  assert.match(inserts[1][2], /Creative Writing \(Unclassified\)/);
});

test('adding a subject without an explicit level is rejected instead of defaulting to S1', async (t) => {
  const queries = [];
  t.mock.method(pool, 'query', async (sql) => {
    queries.push(String(sql));
    throw new Error('Database should not be queried for invalid input');
  });

  const res = response();
  await categoryController.addSubject({
    params: { categoryId: '7' },
    body: { name: 'Creative Writing' },
    user: admin
  }, res);

  assert.equal(res.statusCode, 400);
  assert.equal(queries.length, 0);
});

test('editing a subject to Unclassified writes NULL to the level column', async (t) => {
  let update;
  t.mock.method(pool, 'query', async (sql, params = []) => {
    const text = String(sql);
    if (text.includes('SELECT s.id, s.name FROM subjects s')) return [[{ id: 81, name: 'Creative Writing' }], []];
    if (text.includes('SELECT s.id FROM subjects s JOIN categories c')) return [[], []];
    if (text.includes('UPDATE subjects s')) {
      update = { text, params };
      return [{ affectedRows: 1 }, []];
    }
    if (text.includes('INSERT INTO audit_logs')) return [{ affectedRows: 1 }, []];
    throw new Error(`Unexpected query: ${text}`);
  });

  const res = response();
  await categoryController.updateSubject({
    params: { categoryId: '7', subjectId: '81' },
    body: { level: null },
    user: admin
  }, res);

  assert.equal(res.statusCode, 200);
  assert.match(update.text, /s\.level = \?/);
  assert.equal(update.params[1], null);
});

test('editing a subject without a level change preserves its existing level', async (t) => {
  let update;
  t.mock.method(pool, 'query', async (sql, params = []) => {
    const text = String(sql);
    if (text.includes('SELECT s.id, s.name FROM subjects s')) return [[{ id: 81, name: 'Creative Writing' }], []];
    if (text.includes('UPDATE subjects s')) {
      update = { text, params };
      return [{ affectedRows: 1 }, []];
    }
    if (text.includes('INSERT INTO audit_logs')) return [{ affectedRows: 1 }, []];
    throw new Error(`Unexpected query: ${text}`);
  });

  const res = response();
  await categoryController.updateSubject({
    params: { categoryId: '7', subjectId: '81' },
    body: { name: 'Creative Writing Updated' },
    user: admin
  }, res);

  assert.equal(res.statusCode, 200);
  assert.doesNotMatch(update.text, /s\.level = \?/);
  assert.deepEqual(update.params.slice(0, 3), ['Creative Writing Updated', '81', '7']);
});

test('duplicate Unclassified subjects are rejected', async (t) => {
  let inserted = false;
  t.mock.method(pool, 'query', async (sql) => {
    const text = String(sql);
    if (text.includes('SELECT c.id, c.name FROM categories c')) return [[{ id: 7, name: 'Fiction' }], []];
    if (text.includes('SELECT s.id FROM subjects s JOIN categories c')) return [[{ id: 81 }], []];
    if (text.includes('INSERT INTO subjects')) inserted = true;
    throw new Error(`Unexpected query: ${text}`);
  });

  const res = response();
  await categoryController.addSubject({
    params: { categoryId: '7' },
    body: { name: 'Creative Writing', level: 'UNCLASSIFIED' },
    user: admin
  }, res);

  assert.equal(res.statusCode, 400);
  assert.equal(inserted, false);
});
