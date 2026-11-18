const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const http = require('node:http');
const express = require('express');

const { pool } = require('../config/db');
const { auth, requireRole } = require('../middleware/auth');
const userRoutes = require('../routes/userRoutes');
const {
  VALID_ROLES,
  normalizeRole,
  isValidRole,
  resolveUserRole
} = require('../utils/userRoles');

test('configured built-in roles include distinct administrator levels', () => {
  assert.deepEqual(VALID_ROLES, [
    'SUPER_ADMIN', 'SECONDARY_ADMIN', 'TVET_ADMIN', 'LIBRARIAN',
    'STUDENT', 'TEACHER', 'GUEST'
  ]);
  for (const role of VALID_ROLES) assert.equal(isValidRole(role.toLowerCase()), true);
  for (const role of ['ADMIN', 'STAFF', 'OWNER', '', null]) assert.equal(isValidRole(role), false);
  assert.equal(normalizeRole(' teacher '), 'TEACHER');
});

test('resolves legacy role IDs only from a matching role-table row', async () => {
  const queries = [];
  const db = {
    query: async (sql, params) => {
      queries.push({ sql, params });
      if (sql.includes('SELECT id, is_admin, responsibility FROM roles')) return [[{ id: 3, is_admin: 0, responsibility: 'NONE' }], []];
      if (sql.includes('UPDATE users SET role_id')) return [{ affectedRows: 1 }, []];
      if (sql.includes('SELECT r.name')) return [[{ name: 'TEACHER' }], []];
      throw new Error(`Unexpected query: ${sql}`);
    }
  };

  const user = { id: 9, role: 'teacher', role_id: null };
  assert.equal(await resolveUserRole(db, user), 'TEACHER');
  assert.equal(user.is_admin, false);
  assert.equal(queries.length, 3);
  assert.deepEqual(queries[1].params, [3, 9]);
});

test('resolves configured future administrator roles from database metadata', async () => {
  const db = {
    query: async (sql) => {
      if (sql.includes('SELECT id, is_admin, responsibility FROM roles')) {
        return [[{ id: 8, is_admin: 1, responsibility: 'SCIENCE' }], []];
      }
      throw new Error(`Unexpected query: ${sql}`);
    }
  };
  const user = { id: 21, role: 'SCIENCE_ADMIN', role_id: 8 };

  assert.equal(await resolveUserRole(db, user), 'SCIENCE_ADMIN');
  assert.equal(user.is_admin, true);
  assert.equal(user.responsibility, 'SCIENCE');
});

test('rejects unknown roles and inconsistent role foreign keys', async () => {
  const db = {
    query: async (sql) => {
      if (sql.includes('SELECT id, is_admin, responsibility FROM roles')) return [[{ id: 2, is_admin: 0, responsibility: 'NONE' }], []];
      throw new Error(`Unexpected query: ${sql}`);
    }
  };

  assert.equal(await resolveUserRole(db, { id: 1, role: 'ADMIN', role_id: null }), null);
  assert.equal(await resolveUserRole(db, { id: 1, role: 'STUDENT', role_id: 3 }), null);
});

test('authorization uses the database role, not the role claim in a token', async () => {
  const originalQuery = pool.query;
  const originalSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'user-role-tests-secret';
  pool.query = async (sql) => {
    if (sql.includes('FROM users u WHERE u.id = ?')) {
      return [[{
        id: 42,
        first_name: 'Member',
        role: 'STUDENT',
        role_id: 2,
        status: 'ACTIVE',
        must_change_password: 0
      }], []];
    }
    if (sql.includes('SELECT id, is_admin, responsibility FROM roles')) return [[{ id: 2, is_admin: 0, responsibility: 'NONE' }], []];
    throw new Error(`Unexpected query: ${sql}`);
  };

  try {
    const token = jwt.sign({ id: 42, role: 'LIBRARIAN' }, process.env.JWT_SECRET);
    const req = {
      headers: { authorization: `Bearer ${token}` },
      originalUrl: '/api/users',
      query: {}
    };
    const result = { statusCode: null, body: null, nextCalled: false };
    const res = {
      status(code) { result.statusCode = code; return this; },
      json(body) { result.body = body; return this; }
    };

    await auth(req, res, () => { result.nextCalled = true; });
    assert.equal(result.nextCalled, true);
    assert.equal(req.user.role, 'STUDENT');

    const denied = requireRole('LIBRARIAN')(req, res, () => {
      result.nextCalled = 'admin';
    });
    assert.equal(denied, res);
    assert.equal(result.statusCode, 403);
    assert.notEqual(result.nextCalled, 'admin');
  } finally {
    pool.query = originalQuery;
    if (originalSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originalSecret;
  }
});

test('protected role middleware rejects unauthenticated and cross-role requests', () => {
  const result = { statusCode: null, body: null, nextCalled: false };
  const res = {
    status(code) { result.statusCode = code; return this; },
    json(body) { result.body = body; return this; }
  };

  requireRole('LIBRARIAN')({}, res, () => { result.nextCalled = true; });
  assert.equal(result.statusCode, 401);
  assert.equal(result.nextCalled, false);

  requireRole('STUDENT')({ user: { role: 'GUEST' } }, res, () => {
    result.nextCalled = true;
  });
  assert.equal(result.statusCode, 403);
  assert.equal(result.nextCalled, false);
});

test('database-authorized administrator roles satisfy librarian-level permissions', () => {
  for (const role of ['SUPER_ADMIN', 'SECONDARY_ADMIN', 'TVET_ADMIN']) {
    let nextCalled = false;
    const req = { user: { role, is_admin: true } };
    const res = {
      status(code) { this.statusCode = code; return this; },
      json() { return this; }
    };

    requireRole('LIBRARIAN')(req, res, () => { nextCalled = true; });
    assert.equal(nextCalled, true, `${role} should have ordinary administrator permissions`);
  }
});

test('ordinary roles cannot manage users and administrator roles cannot reset passwords', async () => {
  const originalQuery = pool.query;
  const originalSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'user-role-route-tests-secret';
  let activeRole = 'STUDENT';
  const roleIds = {
    LIBRARIAN: 1,
    STUDENT: 2,
    TEACHER: 3,
    GUEST: 4,
    SECONDARY_ADMIN: 5,
    TVET_ADMIN: 6
  };
  pool.query = async (sql) => {
    if (sql.includes('FROM users u WHERE u.id = ?')) {
      return [[{
        id: 42,
        email: 'admin@example.org',
        customer_id: 'ADM0042',
        role: activeRole,
        role_id: roleIds[activeRole],
        status: 'ACTIVE',
        must_change_password: 0,
        session_version: 0
      }], []];
    }
    if (sql.includes('SELECT id, is_admin, responsibility FROM roles')) {
      const isAdmin = ['SUPER_ADMIN', 'SECONDARY_ADMIN', 'TVET_ADMIN', 'LIBRARIAN'].includes(activeRole);
      return [[{ id: roleIds[activeRole], is_admin: isAdmin ? 1 : 0, responsibility: 'NONE' }], []];
    }
    return [[], []];
  };

  const app = express();
  app.use(express.json());
  app.use('/api/users', userRoutes);
  const server = app.listen(0);

  try {
    const port = server.address().port;
    for (const role of ['STUDENT', 'TEACHER', 'GUEST']) {
      activeRole = role;
      const token = jwt.sign({ id: 42, role: 'LIBRARIAN' }, process.env.JWT_SECRET);
      for (const [method, path] of [
        ['POST', '/api/users'],
        ['POST', '/api/users/bulk-import/preview'],
        ['POST', '/api/users/bulk-import'],
        ['PUT', '/api/users/7'],
        ['GET', '/api/users/7']
      ]) {
        const response = await new Promise((resolve, reject) => {
          const request = http.request({
            host: '127.0.0.1',
            port,
            path,
            method,
            headers: {
              authorization: `Bearer ${token}`,
              'content-type': 'application/json'
            }
          }, resolve);
          request.on('error', reject);
          if (method === 'GET') {
            request.end();
          } else {
            request.end(JSON.stringify({
              first_name: 'Forged',
              last_name: 'Librarian',
              role: 'LIBRARIAN'
            }));
          }
        });

        assert.equal(response.statusCode, 403, `${role} must not call ${method} ${path}`);
      }
    }

    for (const role of ['SECONDARY_ADMIN', 'TVET_ADMIN']) {
      activeRole = role;
      const token = jwt.sign({ id: 42, role: 'STUDENT' }, process.env.JWT_SECRET);
      const response = await new Promise((resolve, reject) => {
        const request = http.request({
          host: '127.0.0.1',
          port,
          path: '/api/users',
          method: 'GET',
          headers: { authorization: `Bearer ${token}` }
        }, resolve);
        request.on('error', reject);
        request.end();
      });
      assert.equal(response.statusCode, 200, `${role} should reach ordinary user-management routes`);

      const resetResponse = await new Promise((resolve, reject) => {
        const request = http.request({
          host: '127.0.0.1',
          port,
          path: '/api/users/7/reset-password',
          method: 'PUT',
          headers: { authorization: `Bearer ${token}` }
        }, resolve);
        request.on('error', reject);
        request.end();
      });
      assert.equal(resetResponse.statusCode, 403, `${role} must not reset passwords`);
    }

    const result = { statusCode: null, nextCalled: false };
    const res = {
      status(code) { result.statusCode = code; return this; },
      json() { return this; }
    };
    requireRole('SUPER_ADMIN')({ user: { role: 'SECONDARY_ADMIN', is_admin: true } }, res, () => {
      result.nextCalled = true;
    });
    assert.equal(result.statusCode, 403);
    assert.equal(result.nextCalled, false);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    pool.query = originalQuery;
    if (originalSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originalSecret;
  }
});
