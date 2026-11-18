const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { pool } = require('../config/db');
const { searchTeachers } = require('../controllers/borrowController');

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

test('teacher search finds actual teacher accounts by name, ID, and email', async (t) => {
  let teachers;
  try {
    [teachers] = await pool.query(
      `SELECT u.id, u.first_name, u.last_name, u.email, u.customer_id, u.role,
              u.role_id, r.name AS linked_role
       FROM users u
       LEFT JOIN roles r ON r.id = u.role_id
       WHERE u.role = 'TEACHER'
       ORDER BY u.id
       LIMIT 1`
    );
  } catch {
    t.skip('The configured database is unavailable for the read-only integration test.');
    return;
  }

  if (!teachers.length) {
    t.skip('No registered teacher account is available for the integration test.');
    return;
  }

  const teacher = teachers[0];
  assert.equal(teacher.linked_role, 'TEACHER');
  assert.ok(teacher.role_id);

  const searches = [
    teacher.first_name,
    teacher.last_name,
    `${teacher.first_name} ${teacher.last_name}`,
    teacher.customer_id
  ];
  if (teacher.email) searches.push(teacher.email);
  searches.push(`${teacher.first_name} ${teacher.last_name}`.toUpperCase());

  for (const q of searches) {
    const res = response();
    await searchTeachers({ query: { q } }, res);

    assert.equal(res.statusCode, 200, `Search should succeed for ${q}`);
    assert.equal(res.body.success, true);
    assert.ok(res.body.data.some((row) => row.id === teacher.id), `Actual teacher should match ${q}`);
    assert.equal(new Set(res.body.data.map((row) => row.id)).size, res.body.data.length);
  }
});

test('an empty teacher query does not reach the database', async () => {
  const originalQuery = pool.query;
  pool.query = async () => {
    throw new Error('Empty searches must not query the database.');
  };

  try {
    const res = response();
    await searchTeachers({ query: { q: '  ' } }, res);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, { success: true, data: [] });
  } finally {
    pool.query = originalQuery;
  }
});
