const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { pool } = require('../config/db');
const { searchStudents } = require('../controllers/borrowController');

after(() => pool.end());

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

test('student search finds registered students by name, ID, email, and partial name', async (t) => {
  let students;
  try {
    [students] = await pool.query(
      `SELECT id, first_name, last_name, email, customer_id
       FROM users WHERE role = 'STUDENT' ORDER BY id LIMIT 1`
    );
  } catch {
    t.skip('The configured database is unavailable for the read-only integration test.');
    return;
  }

  if (!students.length) {
    t.skip('No registered student account is available for the integration test.');
    return;
  }

  const student = students[0];
  const searches = [
    student.first_name,
    student.last_name,
    `${student.first_name} ${student.last_name}`,
    String(student.customer_id || ''),
    String(student.email || '')
  ].filter((value) => value.trim().length >= 2);

  for (const q of searches) {
    const res = response();
    await searchStudents({ query: { q } }, res);

    assert.equal(res.statusCode, 200, `Search should succeed for ${q}`);
    assert.equal(res.body.success, true);
    assert.ok(res.body.data.some((row) => row.id === student.id), `Actual student should match ${q}`);
    assert.ok(res.body.data.every((row) => row.role === 'STUDENT'), 'Only student accounts may be returned');
    assert.equal(new Set(res.body.data.map((row) => row.id)).size, res.body.data.length);
    assert.ok(res.body.data.every((row) => 'education_label' in row && 'combination_label' in row));
  }
});

test('student search is case-insensitive and accepts a partial full name', async (t) => {
  let students;
  try {
    [students] = await pool.query(
      `SELECT id, first_name, last_name FROM users WHERE role = 'STUDENT' ORDER BY id LIMIT 1`
    );
  } catch {
    t.skip('The configured database is unavailable for the read-only integration test.');
    return;
  }
  if (!students.length) {
    t.skip('No registered student account is available for the integration test.');
    return;
  }

  const student = students[0];
  const fullName = `${student.first_name} ${student.last_name}`.trim();
  const start = Math.max(0, String(student.first_name).length - 2);
  const partial = fullName.slice(start, start + 4).trim();
  const res = response();
  await searchStudents({ query: { q: partial.toUpperCase() } }, res);

  assert.equal(res.statusCode, 200);
  assert.ok(res.body.data.some((row) => row.id === student.id));
});

test('student search never returns teacher or librarian accounts', async (t) => {
  let nonStudents;
  try {
    [nonStudents] = await pool.query(
      `SELECT id, customer_id, first_name, last_name FROM users
       WHERE role IN ('TEACHER','LIBRARIAN') ORDER BY id LIMIT 1`
    );
  } catch {
    t.skip('The configured database is unavailable for the read-only integration test.');
    return;
  }
  if (!nonStudents.length) {
    t.skip('No teacher or librarian account is available for the read-only integration test.');
    return;
  }

  const person = nonStudents[0];
  const res = response();
  await searchStudents({ query: { q: person.customer_id || `${person.first_name} ${person.last_name}` } }, res);

  assert.equal(res.statusCode, 200);
  assert.ok(res.body.data.every((row) => row.role === 'STUDENT'));
  assert.ok(!res.body.data.some((row) => row.id === person.id));
});

test('an empty student query does not reach the database', async () => {
  const originalQuery = pool.query;
  pool.query = async () => {
    throw new Error('Empty searches must not query the database.');
  };

  try {
    const res = response();
    await searchStudents({ query: { q: '  ' } }, res);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, { success: true, data: [] });
  } finally {
    pool.query = originalQuery;
  }
});
