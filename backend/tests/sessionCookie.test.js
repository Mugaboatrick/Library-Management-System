const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');

const { pool } = require('../config/db');
const { auth, requireRole, requireConfirmedSuperAdmin } = require('../middleware/auth');
const {
  SESSION_COOKIE,
  setSessionCookie,
  clearSessionCookie,
  readSessionCookie
} = require('../utils/sessionCookie');

test('session cookie is HttpOnly, SameSite protected, and clears with matching attributes', () => {
  const calls = [];
  const response = {
    cookie(...args) { calls.push(['set', ...args]); },
    clearCookie(...args) { calls.push(['clear', ...args]); }
  };
  const token = jwt.sign({ id: 1 }, 'cookie-test-secret', { expiresIn: '1h' });
  setSessionCookie(response, token);
  clearSessionCookie(response);

  assert.equal(calls[0][1], SESSION_COOKIE);
  assert.equal(calls[0][3].httpOnly, true);
  assert.equal(calls[0][3].sameSite, 'lax');
  assert.equal(calls[0][3].path, '/');
  assert.equal(calls[1][1], SESSION_COOKIE);
  assert.equal(calls[1][2].path, '/');
  assert.equal(calls[1][2].httpOnly, true);
});

test('session cookie parser reads only the named cookie and safely decodes it', () => {
  const req = { headers: { cookie: 'other=abc; hh_session=jwt%2Fvalue; last=xyz' } };
  assert.equal(readSessionCookie(req), 'jwt/value');
  assert.equal(readSessionCookie({ headers: { cookie: 'not_hh_session=abc' } }), null);
});

test('cookie-authenticated Super Admin is resolved from the database role and authorized', async () => {
  const originalQuery = pool.query;
  const originalSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'cookie-auth-tests-secret';
  pool.query = async (sql) => {
    if (sql.includes('FROM users u WHERE u.id = ?')) {
      return [[{
        id: 1,
        first_name: 'System',
        last_name: 'Administrator',
        email: 'librarian@hopehavenschool.org',
        customer_id: 'LIB0001',
        role: 'SUPER_ADMIN',
        role_id: 5,
        status: 'ACTIVE',
        must_change_password: 0
      }], []];
    }
    if (sql.includes('SELECT id, is_admin, responsibility FROM roles')) {
      return [[{ id: 5, is_admin: 1, responsibility: 'ALL' }], []];
    }
    throw new Error(`Unexpected query: ${sql}`);
  };

  try {
    const token = jwt.sign({ id: 1, role: 'STUDENT' }, process.env.JWT_SECRET);
    const req = {
      headers: { cookie: `${SESSION_COOKIE}=${token}` },
      originalUrl: '/api/admin-management/admins',
      query: {}
    };
    const result = { statusCode: null, body: null, nextCalled: false };
    const res = {
      status(code) { result.statusCode = code; return this; },
      json(body) { result.body = body; return this; },
      clearCookie() { return this; }
    };

    await auth(req, res, () => { result.nextCalled = true; });
    assert.equal(result.nextCalled, true);
    assert.equal(req.user.role, 'SUPER_ADMIN');
    requireRole('SUPER_ADMIN')(req, res, () => { result.adminAllowed = true; });
    assert.equal(result.adminAllowed, true);
  } finally {
    pool.query = originalQuery;
    if (originalSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originalSecret;
  }
});

test('invalidates existing sessions when a user session version changes', async () => {
  const originalQuery = pool.query;
  const originalSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'session-version-tests-secret';
  pool.query = async (sql) => {
    if (sql.includes('FROM users u WHERE u.id = ?')) {
      return [[{
        id: 21,
        role: 'TVET_ADMIN',
        role_id: 8,
        status: 'ACTIVE',
        must_change_password: 0,
        session_version: 2
      }], []];
    }
    throw new Error(`Unexpected query: ${sql}`);
  };

  try {
    const token = jwt.sign({ id: 21, session_version: 1 }, process.env.JWT_SECRET);
    const result = { statusCode: null, body: null, cookieCleared: false, nextCalled: false };
    const req = {
      headers: { cookie: `${SESSION_COOKIE}=${token}` },
      originalUrl: '/api/admin-management/admins',
      query: {}
    };
    const res = {
      status(code) { result.statusCode = code; return this; },
      json(body) { result.body = body; return this; },
      clearCookie() { result.cookieCleared = true; return this; }
    };

    await auth(req, res, () => { result.nextCalled = true; });
    assert.equal(result.statusCode, 401);
    assert.equal(result.body.code, 'SESSION_INVALIDATED');
    assert.equal(result.cookieCleared, true);
    assert.equal(result.nextCalled, false);
  } finally {
    pool.query = originalQuery;
    if (originalSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originalSecret;
  }
});

test('administrator-management authorization rejects standard administrators and legacy Librarians', () => {
  for (const role of ['SECONDARY_ADMIN', 'TVET_ADMIN', 'LIBRARIAN']) {
    const result = { statusCode: null, nextCalled: false };
    const res = {
      status(code) { result.statusCode = code; return this; },
      json() { return this; }
    };

    requireRole('SUPER_ADMIN')({ user: { role } }, res, () => { result.nextCalled = true; });
    assert.equal(result.statusCode, 403, `${role} must not access Super Admin operations`);
    assert.equal(result.nextCalled, false);
  }
});

test('only the confirmed account passes the Super Admin middleware', () => {
  for (const user of [
    { role: 'SUPER_ADMIN', customer_id: 'LIB0002', email: 'librarian@hopehavenschool.org' },
    { role: 'SUPER_ADMIN', customer_id: 'LIB0001', email: 'other@example.org' },
    { role: 'SECONDARY_ADMIN', customer_id: 'LIB0001', email: 'librarian@hopehavenschool.org' }
  ]) {
    const result = { statusCode: null, nextCalled: false };
    const res = {
      status(code) { result.statusCode = code; return this; },
      json() { return this; }
    };

    requireConfirmedSuperAdmin({ user }, res, () => { result.nextCalled = true; });
    assert.equal(result.statusCode, 403);
    assert.equal(result.nextCalled, false);
  }

  const result = { nextCalled: false };
  requireConfirmedSuperAdmin({
    user: {
      role: 'SUPER_ADMIN',
      customer_id: 'LIB0001',
      email: ' LIBRARIAN@HOPEHAVENSCHOOL.ORG '
    }
  }, { status() { return this; }, json() { return this; } }, () => {
    result.nextCalled = true;
  });
  assert.equal(result.nextCalled, true);
});

