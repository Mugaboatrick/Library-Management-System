const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { pool } = require('../config/db');

function response() {
  return {
    statusCode: 200,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
    set(name, value) {
      this.headers = { ...(this.headers || {}), [name]: value };
      return this;
    },
    cookie(name, value, options) {
      this.cookies = [...(this.cookies || []), { name, value, options }];
    }
  };
}

function connection(queryHandler) {
  return {
    inTransaction: false,
    async beginTransaction() { this.inTransaction = true; },
    async commit() { this.inTransaction = false; },
    async rollback() { this.inTransaction = false; },
    release() {},
    async query(sql, values) {
      return queryHandler(sql, values || []);
    }
  };
}

test('creates a manual admin invitation and allows its password token to be used only once', async (t) => {
  let insertedPasswordHash;
  let insertedUserValues;
  let activePasswordHash;
  let storedTokenHash;
  let tokenUsed = false;
  const createConnection = connection(async (sql, values) => {
    if (sql.includes('SELECT name, is_admin, responsibility FROM roles')) {
      return [[{ name: 'TVET_ADMIN', is_admin: 1, responsibility: 'TVET' }], []];
    }
    if (sql.includes('SELECT id FROM users WHERE LOWER(email)')) return [[], []];
    if (sql.includes('SELECT customer_id FROM users')) return [[], []];
    if (sql.includes('INSERT INTO users')) {
      insertedPasswordHash = values[3];
      insertedUserValues = values;
      return [{ insertId: 321 }, []];
    }
    if (sql.includes('INSERT INTO admin_password_tokens')) {
      storedTokenHash = values[1];
      return [{ insertId: 654 }, []];
    }
    if (sql.includes('INSERT INTO audit_logs')) return [{ affectedRows: 1 }, []];
    throw new Error(`Unexpected create query: ${sql}`);
  });
  const setupConnection = connection(async (sql, values) => {
    if (sql.includes('SELECT t.id AS token_id')) {
      return values[0] === storedTokenHash
        ? [[{
          token_id: 654,
          user_id: 321,
          purpose: 'INVITE',
          role: 'TVET_ADMIN',
          status: tokenUsed ? 'ACTIVE' : 'INVITED',
          used_at: tokenUsed ? new Date() : null,
          revoked_at: null,
          is_expired: 0
        }], []]
        : [[], []];
    }
    if (sql.includes('SET password = ?, must_change_password = 0')) {
      assert.equal(await bcrypt.compare('NewAdminPass1', values[0]), true);
      assert.equal(values[1], 'ACTIVE');
      assert.equal(values[2], 321);
      activePasswordHash = values[0];
      return [{ affectedRows: 1 }, []];
    }
    if (sql.includes('UPDATE admin_password_tokens SET used_at')) {
      tokenUsed = true;
      return [{ affectedRows: 1 }, []];
    }
    if (sql.includes('INSERT INTO audit_logs')) return [{ affectedRows: 1 }, []];
    throw new Error(`Unexpected password setup query: ${sql}`);
  });
  const poolConnections = [createConnection, setupConnection, setupConnection];
  t.mock.method(pool, 'execute', async () => [[], []]);
  t.mock.method(pool, 'getConnection', async () => poolConnections.shift());
  t.mock.method(pool, 'query', async (sql, values) => {
    if (sql.includes('FROM admin_password_tokens t') && values[0] === storedTokenHash) {
      return [[{
        first_name: 'Taylor',
        last_name: 'Admin',
        email: 'taylor@example.org',
        role: 'TVET_ADMIN',
        status: 'INVITED',
        responsibility: 'TVET',
        purpose: 'INVITE',
        expires_at: new Date(Date.now() + 60 * 60 * 1000),
        used_at: tokenUsed ? new Date() : null,
        revoked_at: null,
        is_expired: 0
      }], []];
    }
    if (sql.includes('FROM admin_password_tokens t')) return [[], []];
    if (sql.includes('FROM users WHERE email = ?')) {
      return [[{
        id: 321,
        first_name: 'Taylor',
        last_name: 'Admin',
        email: 'taylor@example.org',
        role: 'TVET_ADMIN',
        role_id: 8,
        customer_id: 'ADM0001',
        status: 'ACTIVE',
        password: activePasswordHash,
        must_change_password: 0
      }], []];
    }
    if (sql.includes('SELECT id, is_admin, responsibility FROM roles')) {
      return [[{ id: 8, is_admin: 1, responsibility: 'TVET' }], []];
    }
    if (sql.includes('FROM customer_cards')) return [[], []];
    if (sql.includes('INSERT INTO audit_logs')) return [{ affectedRows: 1 }, []];
    throw new Error(`Unexpected invitation validation query: ${sql}`);
  });

  const originalFrontendUrl = process.env.FRONTEND_URL;
  const originalJwtSecret = process.env.JWT_SECRET;
  process.env.FRONTEND_URL = 'https://library.example.org';
  process.env.JWT_SECRET = 'test-only-secret-for-admin-invitation-flow';
  t.after(() => {
    if (originalFrontendUrl === undefined) delete process.env.FRONTEND_URL;
    else process.env.FRONTEND_URL = originalFrontendUrl;
    if (originalJwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originalJwtSecret;
  });

  const controller = require('../controllers/adminManagementController');
  const createResponse = response();
  await controller.createAdmin({
    body: {
      first_name: 'Taylor',
      last_name: 'Admin',
      email: 'taylor@example.org',
      role: 'TVET_ADMIN',
      role_title: 'Super Admin',
      educational_responsibility: 'All educational programs',
      delivery_method: 'LINK'
    },
    user: { id: 1 }
  }, createResponse);

  assert.equal(createResponse.statusCode, 201);
  assert.equal(createResponse.body.data.status, 'INVITED');
  assert.equal(insertedUserValues[4], 'TVET_ADMIN');
  assert.equal(insertedUserValues[6], 'Super Admin');
  assert.equal(insertedUserValues[7], 'All educational programs');
  assert.equal(createResponse.body.data.role_title, 'Super Admin');
  assert.equal(createResponse.body.data.responsibility, 'All educational programs');
  assert.equal(createResponse.body.email_sent, false);
  assert.match(createResponse.body.data.invitation_url, /^https:\/\/library\.example\.org\/admin\/setup-password#token=/);
  assert.doesNotMatch(createResponse.body.data.invitation_url, /localhost|127\.0\.0\.1/i);
  assert.notEqual(insertedPasswordHash, '');
  const token = new URLSearchParams(new URL(createResponse.body.data.invitation_url).hash.slice(1)).get('token');
  assert.match(token, /^[a-f0-9]{64}$/);
  assert.equal(storedTokenHash, crypto.createHash('sha256').update(token).digest('hex'));
  assert.notEqual(storedTokenHash, token);

  const validationResponse = response();
  await controller.validatePasswordSetup({ body: { token } }, validationResponse);
  assert.equal(validationResponse.statusCode, 200);
  assert.equal(validationResponse.body.data.email, 'taylor@example.org');
  assert.equal(validationResponse.body.data.role, 'TVET_ADMIN');
  assert.equal(validationResponse.body.data.responsibility, 'TVET');
  assert.equal(Object.prototype.hasOwnProperty.call(validationResponse.body.data, 'password'), false);

  const setupResponse = response();
  await controller.completePasswordSetup({ body: { token, password: 'NewAdminPass1' } }, setupResponse);
  assert.equal(setupResponse.statusCode, 200);

  const authController = require('../controllers/authController');
  const loginResponse = response();
  await authController.login({
    body: { email: 'taylor@example.org', password: 'NewAdminPass1' }
  }, loginResponse);
  assert.equal(loginResponse.body.success, true);
  assert.equal(loginResponse.body.user.role, 'TVET_ADMIN');
  assert.equal(loginResponse.body.user.responsibility, 'TVET');
  assert.equal(loginResponse.cookies[0].name, 'hh_session');

  const expiredValidationResponse = response();
  await controller.validatePasswordSetup({ body: { token } }, expiredValidationResponse);
  assert.equal(expiredValidationResponse.statusCode, 400);
  assert.match(expiredValidationResponse.body.message, /already been used/);

  const replayResponse = response();
  await controller.completePasswordSetup({ body: { token, password: 'AnotherPass2' } }, replayResponse);
  assert.equal(replayResponse.statusCode, 400);
  assert.match(replayResponse.body.message, /already been used/);
});

test('rejects duplicate administrator emails without inserting a second account', async (t) => {
  let insertedAccount = false;
  const duplicateConnection = connection(async (sql) => {
    if (sql.includes('SELECT name, is_admin, responsibility FROM roles')) {
      return [[{ name: 'SECONDARY_ADMIN', is_admin: 1, responsibility: 'SECONDARY' }], []];
    }
    if (sql.includes('SELECT id FROM users WHERE LOWER(email)')) return [[{ id: 11 }], []];
    if (sql.includes('INSERT INTO users')) {
      insertedAccount = true;
      return [{ insertId: 12 }, []];
    }
    throw new Error(`Unexpected duplicate test query: ${sql}`);
  });
  t.mock.method(pool, 'getConnection', async () => duplicateConnection);

  const controller = require('../controllers/adminManagementController');
  const result = response();
  await controller.createAdmin({
    body: {
      first_name: 'Sam',
      last_name: 'Admin',
      email: 'existing@example.org',
      role: 'SECONDARY_ADMIN',
      delivery_method: 'LINK'
    },
    user: { id: 1 }
  }, result);

  assert.equal(result.statusCode, 409);
  assert.equal(insertedAccount, false);
  assert.equal(duplicateConnection.inTransaction, false);
});

test('stores a supplied one-time admin password hash and never returns plaintext', async (t) => {
  const temporaryPassword = `Temp!1${crypto.randomBytes(24).toString('hex')}`;
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
  let storedPasswordHash;
  let auditDetails;
  let updateSql;
  const resetConnection = connection(async (sql, values) => {
    if (sql.includes('SELECT u.id, u.email, u.customer_id, u.role, u.status')) {
      return [[{
        id: 321,
        email: 'taylor@example.org',
        customer_id: 'ADM0321',
        role: 'TVET_ADMIN',
        status: 'ACTIVE'
      }], []];
    }
    if (sql.includes('UPDATE users') && sql.includes('temporary_password_expires_at')) {
      updateSql = sql;
      storedPasswordHash = values[0];
      assert.equal(values[1], 321);
      return [{ affectedRows: 1 }, []];
    }
    if (sql.includes('SELECT UNIX_TIMESTAMP(temporary_password_expires_at) AS expires_at_epoch')) {
      return [[{ expires_at_epoch: Math.floor(expiresAt.getTime() / 1000) }], []];
    }
    if (sql.includes('UPDATE admin_password_tokens SET revoked_at')) return [{ affectedRows: 1 }, []];
    if (sql.includes('INSERT INTO audit_logs')) {
      auditDetails = JSON.parse(values[3]);
      return [{ affectedRows: 1 }, []];
    }
    throw new Error(`Unexpected reset query: ${sql}`);
  });
  t.mock.method(pool, 'getConnection', async () => resetConnection);

  const controller = require('../controllers/adminManagementController');
  const result = response();
  await controller.resetAdminPassword({
    params: { id: '321' },
    body: { temporary_password: temporaryPassword },
    user: { id: 1 }
  }, result);

  assert.equal(result.statusCode, 200);
  assert.equal(result.headers['Cache-Control'], 'no-store');
  assert.equal(result.headers.Pragma, 'no-cache');
  assert.equal(result.body.expires_in_hours, 24);
  assert.equal(result.body.expires_at, new Date(Math.floor(expiresAt.getTime() / 1000) * 1000).toISOString());
  assert.equal(Object.prototype.hasOwnProperty.call(result.body, 'temporary_password'), false);
  assert.equal(await bcrypt.compare(temporaryPassword, storedPasswordHash), true);
  assert.match(updateSql, /must_change_password = 1/);
  assert.match(updateSql, /session_version = session_version \+ 1/);
  assert.match(updateSql, /DATE_ADD\(NOW\(\), INTERVAL 24 HOUR\)/);
  assert.doesNotMatch(updateSql, /status\s*=/i);
  assert.equal(auditDetails.customer_id, 'ADM0321');
  assert.equal(auditDetails.expires_in_hours, 24);
  assert.doesNotMatch(JSON.stringify(auditDetails), new RegExp(temporaryPassword));
  assert.equal(resetConnection.inTransaction, false);
});

test('does not issue a temporary password to a non-active administrator', async (t) => {
  const temporaryPassword = `Temp!1${crypto.randomBytes(24).toString('hex')}`;
  const resetConnection = connection(async (sql) => {
    if (sql.includes('SELECT u.id, u.email, u.customer_id, u.role, u.status')) {
      return [[{
        id: 321,
        email: 'taylor@example.org',
        customer_id: 'ADM0321',
        role: 'TVET_ADMIN',
        status: 'SUSPENDED'
      }], []];
    }
    throw new Error(`Unexpected reset query: ${sql}`);
  });
  t.mock.method(pool, 'getConnection', async () => resetConnection);

  const controller = require('../controllers/adminManagementController');
  const result = response();
  await controller.resetAdminPassword({
    params: { id: '321' },
    body: { temporary_password: temporaryPassword },
    user: { id: 1 }
  }, result);

  assert.equal(result.statusCode, 409);
  assert.match(result.body.message, /only active administrator accounts/i);
  assert.equal(Object.prototype.hasOwnProperty.call(result.body, 'temporary_password'), false);
  assert.equal(resetConnection.inTransaction, false);
});

test('temporary admin password authenticates once, then supports a normal password change and login', async (t) => {
  const temporaryPassword = `Temp!1${crypto.randomBytes(24).toString('hex')}`;
  const permanentPassword = `NewStrongPass!${crypto.randomBytes(24).toString('hex')}`;
  const account = {
    id: 321,
    first_name: 'Test',
    last_name: 'Administrator',
    email: 'test-admin@example.org',
    customer_id: 'ADM0321',
    role: 'TVET_ADMIN',
    role_id: 8,
    status: 'ACTIVE',
    session_version: 0
  };
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
  let storedPasswordHash = await bcrypt.hash(
    `InitialTestPass!${crypto.randomBytes(24).toString('hex')}`,
    10
  );
  let mustChangePassword = 0;
  let isExpired = false;
  const resetConnection = connection(async (sql, values) => {
    if (sql.includes('SELECT u.id, u.email, u.customer_id, u.role, u.status')) {
      return [[{ ...account }], []];
    }
    if (sql.includes('UPDATE users') && sql.includes('temporary_password_expires_at')) {
      storedPasswordHash = values[0];
      mustChangePassword = 1;
      return [{ affectedRows: 1 }, []];
    }
    if (sql.includes('SELECT UNIX_TIMESTAMP(temporary_password_expires_at) AS expires_at_epoch')) {
      return [[{ expires_at_epoch: Math.floor(expiresAt.getTime() / 1000) }], []];
    }
    if (sql.includes('UPDATE admin_password_tokens SET revoked_at')) return [{ affectedRows: 1 }, []];
    if (sql.includes('INSERT INTO audit_logs')) return [{ affectedRows: 1 }, []];
    throw new Error(`Unexpected reset query: ${sql}`);
  });
  t.mock.method(pool, 'getConnection', async () => resetConnection);
  t.mock.method(pool, 'query', async (sql, values = []) => {
    if (sql.includes('FROM users WHERE email = ?')) {
      return [[{
        ...account,
        phone: null,
        blocked_reason: null,
        profile_image: null,
        password: storedPasswordHash,
        must_change_password: mustChangePassword,
        temporary_password_expired: isExpired ? 1 : 0
      }], []];
    }
    if (sql.includes('SELECT password, role, email, must_change_password, session_version')) {
      return [[{
        password: storedPasswordHash,
        role: account.role,
        email: account.email,
        must_change_password: mustChangePassword,
        temporary_password_expired: isExpired ? 1 : 0,
        session_version: account.session_version
      }], []];
    }
    if (sql.includes('SELECT id, is_admin, responsibility FROM roles')) {
      return [[{ id: account.role_id, is_admin: 1, responsibility: 'TVET' }], []];
    }
    if (sql.includes('SELECT id, card_number, qr_code_url, status FROM customer_cards')) return [[], []];
    if (sql.includes('UPDATE users SET password = ?, must_change_password = 0')) {
      storedPasswordHash = values[0];
      mustChangePassword = 0;
      return [{ affectedRows: 1 }, []];
    }
    if (sql.includes('INSERT INTO audit_logs')) return [{ affectedRows: 1 }, []];
    throw new Error(`Unexpected account workflow query: ${sql}`);
  });

  const originalJwtSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = crypto.randomBytes(32).toString('hex');
  t.after(() => {
    if (originalJwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originalJwtSecret;
  });

  const adminController = require('../controllers/adminManagementController');
  const resetResult = response();
  await adminController.resetAdminPassword({
    params: { id: String(account.id) },
    body: { temporary_password: temporaryPassword },
    user: { id: 1 }
  }, resetResult);
  assert.equal(resetResult.statusCode, 200);
  assert.equal(Object.prototype.hasOwnProperty.call(resetResult.body, 'temporary_password'), false);
  assert.equal(await bcrypt.compare(temporaryPassword, storedPasswordHash), true);

  const authController = require('../controllers/authController');
  const wrongResult = response();
  await authController.login({
    body: { email: account.email, password: `${temporaryPassword}wrong` }
  }, wrongResult);
  assert.equal(wrongResult.statusCode, 401);

  isExpired = true;
  const expiredResult = response();
  await authController.login({
    body: { email: account.email, password: temporaryPassword }
  }, expiredResult);
  assert.equal(expiredResult.statusCode, 403);
  assert.equal(expiredResult.body.code, 'TEMPORARY_PASSWORD_EXPIRED');

  const expiredChangeResult = response();
  await authController.changePassword({
    body: { old_password: temporaryPassword, new_password: permanentPassword },
    user: { id: account.id }
  }, expiredChangeResult);
  assert.equal(expiredChangeResult.statusCode, 403);
  assert.equal(expiredChangeResult.body.code, 'TEMPORARY_PASSWORD_EXPIRED');

  isExpired = false;
  const temporaryLoginResult = response();
  await authController.login({
    body: { email: account.email, password: temporaryPassword }
  }, temporaryLoginResult);
  assert.equal(temporaryLoginResult.statusCode, 200);
  assert.equal(temporaryLoginResult.body.must_change_password, true);

  const changeResult = response();
  await authController.changePassword({
    body: { old_password: temporaryPassword, new_password: permanentPassword },
    user: { id: account.id }
  }, changeResult);
  assert.equal(changeResult.statusCode, 200);
  assert.equal(changeResult.body.must_change_password, false);
  assert.equal(mustChangePassword, 0);
  assert.equal(await bcrypt.compare(permanentPassword, storedPasswordHash), true);

  const reusedTemporaryLoginResult = response();
  await authController.login({
    body: { email: account.email, password: temporaryPassword }
  }, reusedTemporaryLoginResult);
  assert.equal(reusedTemporaryLoginResult.statusCode, 401);

  const normalLoginResult = response();
  await authController.login({
    body: { email: account.email, password: permanentPassword }
  }, normalLoginResult);
  assert.equal(normalLoginResult.statusCode, 200);
  assert.equal(normalLoginResult.body.must_change_password, false);
});

test('resets an active non-admin account without returning its temporary password', async (t) => {
  const temporaryPassword = `Temp!1${crypto.randomBytes(24).toString('hex')}`;
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
  let storedPasswordHash;
  let updateSql;
  const resetConnection = connection(async (sql, values) => {
    if (sql.includes('SELECT u.id, u.first_name, u.last_name, u.customer_id, u.role, u.status, r.is_admin')) {
      return [[{
        id: 445,
        first_name: 'Test',
        last_name: 'Patron',
        customer_id: 'STU0445',
        role: 'STUDENT',
        status: 'ACTIVE',
        is_admin: 0
      }], []];
    }
    if (sql.includes('UPDATE users') && sql.includes('temporary_password_expires_at')) {
      updateSql = sql;
      storedPasswordHash = values[0];
      assert.equal(values[1], 445);
      return [{ affectedRows: 1 }, []];
    }
    if (sql.includes('SELECT UNIX_TIMESTAMP(temporary_password_expires_at) AS expires_at_epoch')) {
      return [[{ expires_at_epoch: Math.floor(expiresAt.getTime() / 1000) }], []];
    }
    if (sql.includes('INSERT INTO audit_logs')) return [{ affectedRows: 1 }, []];
    throw new Error(`Unexpected user reset query: ${sql}`);
  });
  t.mock.method(pool, 'getConnection', async () => resetConnection);

  const controller = require('../controllers/userController');
  const result = response();
  await controller.resetPassword({
    params: { id: '445' },
    body: { temporary_password: temporaryPassword },
    user: { id: 1 }
  }, result);

  assert.equal(result.statusCode, 200);
  assert.equal(result.headers['Cache-Control'], 'no-store');
  assert.equal(result.headers.Pragma, 'no-cache');
  assert.equal(result.body.expires_in_hours, 24);
  assert.equal(result.body.expires_at, new Date(Math.floor(expiresAt.getTime() / 1000) * 1000).toISOString());
  assert.equal(Object.prototype.hasOwnProperty.call(result.body, 'temporary_password'), false);
  assert.equal(await bcrypt.compare(temporaryPassword, storedPasswordHash), true);
  assert.match(updateSql, /must_change_password = 1/);
  assert.doesNotMatch(updateSql, /status\s*=/i);
  assert.equal(resetConnection.inTransaction, false);
});

test('updates descriptive administrator fields without deriving access from the role title', async (t) => {
  let updateValues;
  const updateConnection = connection(async (sql, values) => {
    if (sql.includes('SELECT u.id, u.role, u.status, u.customer_id')) {
      return [[{ id: 321, role: 'TVET_ADMIN', status: 'ACTIVE', customer_id: 'ADM0001' }], []];
    }
    if (sql.includes('SELECT id, is_admin FROM roles')) {
      return [[{ id: 8, is_admin: 1 }], []];
    }
    if (sql.includes('UPDATE users SET session_version')) {
      updateValues = values;
      return [{ affectedRows: 1 }, []];
    }
    if (sql.includes('INSERT INTO audit_logs')) return [{ affectedRows: 1 }, []];
    throw new Error(`Unexpected update query: ${sql}`);
  });
  t.mock.method(pool, 'getConnection', async () => updateConnection);

  const controller = require('../controllers/adminManagementController');
  const result = response();
  await controller.updateAdmin({
    params: { id: '321' },
    body: {
      role: 'TVET_ADMIN',
      role_title: 'Super Admin',
      educational_responsibility: 'All educational programs'
    },
    user: { id: 1 }
  }, result);

  assert.equal(result.statusCode, 200);
  assert.equal(updateValues[6], 'Super Admin');
  assert.equal(updateValues[7], 'All educational programs');
  assert.equal(updateValues[8], 'TVET_ADMIN');
  assert.equal(updateConnection.inTransaction, false);
});

test('lists saved administrator labels while retaining the configured access profile', async (t) => {
  let listQuery;
  const record = {
    role: 'TVET_ADMIN',
    role_title: 'Program Director',
    educational_responsibility: 'All educational programs',
    responsibility: 'All educational programs'
  };
  t.mock.method(pool, 'query', async (sql) => {
    listQuery = sql;
    return [[record], []];
  });

  const controller = require('../controllers/adminManagementController');
  const result = response();
  await controller.listAdmins({}, result);

  assert.match(listQuery, /u\.role_title, u\.educational_responsibility/);
  assert.match(listQuery, /COALESCE\(u\.educational_responsibility, r\.responsibility\)/);
  assert.equal(result.body.data[0].role, 'TVET_ADMIN');
  assert.equal(result.body.data[0].role_title, 'Program Director');
  assert.equal(result.body.data[0].responsibility, 'All educational programs');
});

test('reports invalid, expired, used, revoked, and unavailable invitation states accurately', async (t) => {
  const record = {
    first_name: 'Taylor',
    last_name: 'Admin',
    email: 'taylor@example.org',
    role: 'TVET_ADMIN',
    status: 'INVITED',
    responsibility: 'TVET',
    purpose: 'INVITE',
    expires_at: new Date(Date.now() + 60 * 60 * 1000),
    used_at: null,
    revoked_at: null,
    is_expired: 0
  };
  let queryError = null;
  t.mock.method(pool, 'query', async () => {
    if (queryError) throw queryError;
    return [[{ ...record }], []];
  });
  const controller = require('../controllers/adminManagementController');
  const token = 'b'.repeat(64);

  const invalid = response();
  await controller.validatePasswordSetup({ body: { token: 'bad' } }, invalid);
  assert.equal(invalid.statusCode, 400);
  assert.match(invalid.body.message, /invalid/);

  for (const [field, value, message] of [
    ['is_expired', 1, /expired/],
    ['used_at', new Date(), /already been used/],
    ['revoked_at', new Date(), /revoked/]
  ]) {
    record[field] = value;
    const result = response();
    await controller.validatePasswordSetup({ body: { token } }, result);
    assert.equal(result.statusCode, 400);
    assert.match(result.body.message, message);
    record[field] = field === 'is_expired' ? 0 : null;
  }

  queryError = Object.assign(new Error('database connection unavailable'), { code: 'ECONNREFUSED' });
  const unavailable = response();
  await controller.validatePasswordSetup({ body: { token } }, unavailable);
  assert.equal(unavailable.statusCode, 503);
  assert.match(unavailable.body.message, /temporarily unavailable/);
});

test('reissues only the invited administrator link and revokes that account’s prior pending invite', async (t) => {
  const originalFrontendUrl = process.env.FRONTEND_URL;
  process.env.FRONTEND_URL = 'https://library.example.org';
  t.after(() => {
    if (originalFrontendUrl === undefined) delete process.env.FRONTEND_URL;
    else process.env.FRONTEND_URL = originalFrontendUrl;
  });

  let revokedForUser;
  let storedTokenHash;
  const reissueConnection = connection(async (sql, values) => {
    if (sql.includes('SELECT u.id, u.first_name, u.last_name, u.email')) {
      return [[{
        id: 321,
        first_name: 'Taylor',
        last_name: 'Admin',
        email: 'taylor@example.org',
        status: 'INVITED',
        must_change_password: 1
      }], []];
    }
    if (sql.includes('UPDATE admin_password_tokens') && sql.includes("purpose = 'INVITE'")) {
      revokedForUser = values[0];
      return [{ affectedRows: 1 }, []];
    }
    if (sql.includes('INSERT INTO admin_password_tokens')) {
      storedTokenHash = values[1];
      return [{ insertId: 655 }, []];
    }
    if (sql.includes('INSERT INTO audit_logs')) return [{ affectedRows: 1 }, []];
    throw new Error(`Unexpected reissue query: ${sql}`);
  });
  t.mock.method(pool, 'getConnection', async () => reissueConnection);

  const controller = require('../controllers/adminManagementController');
  const result = response();
  await controller.reissueAdminInvitation({ params: { id: '321' }, user: { id: 1 } }, result);

  assert.equal(result.statusCode, 200);
  assert.equal(revokedForUser, 321);
  assert.match(result.body.data.invitation_url, /^https:\/\/library\.example\.org\/admin\/setup-password#token=/);
  const token = new URLSearchParams(new URL(result.body.data.invitation_url).hash.slice(1)).get('token');
  assert.equal(storedTokenHash, crypto.createHash('sha256').update(token).digest('hex'));
  assert.equal(reissueConnection.inTransaction, false);
});

test('lists invitation metadata without exposing stored token hashes', async (t) => {
  t.mock.method(pool, 'query', async (sql) => {
    if (sql.includes('JOIN roles r')) return [[{ id: 321 }], []];
    if (sql.includes('FROM admin_password_tokens')) {
      return [[{
        id: 654,
        purpose: 'INVITE',
        status: 'PENDING',
        created_at: new Date(),
        expires_at: new Date(Date.now() + 60 * 60 * 1000)
      }], []];
    }
    throw new Error(`Unexpected invitation list query: ${sql}`);
  });

  const controller = require('../controllers/adminManagementController');
  const result = response();
  await controller.listAdminInvitations({ params: { id: '321' } }, result);

  assert.equal(result.statusCode, 200);
  assert.equal(result.body.data[0].status, 'PENDING');
  assert.equal(Object.prototype.hasOwnProperty.call(result.body.data[0], 'token_hash'), false);
});

test('revokes only a pending invitation belonging to the selected administrator', async (t) => {
  let updatedValues;
  const revokeConnection = connection(async (sql, values) => {
    if (sql.includes('FROM admin_password_tokens') && sql.includes('FOR UPDATE')) {
      return [[{
        id: 654,
        purpose: 'INVITE',
        used_at: null,
        revoked_at: null,
        is_expired: 0
      }], []];
    }
    if (sql.includes('UPDATE admin_password_tokens SET revoked_at')) {
      updatedValues = values;
      return [{ affectedRows: 1 }, []];
    }
    if (sql.includes('INSERT INTO audit_logs')) return [{ affectedRows: 1 }, []];
    throw new Error(`Unexpected revoke query: ${sql}`);
  });
  t.mock.method(pool, 'getConnection', async () => revokeConnection);

  const controller = require('../controllers/adminManagementController');
  const result = response();
  await controller.revokeAdminInvitation({
    params: { id: '321', invitationId: '654' },
    user: { id: 1 }
  }, result);

  assert.equal(result.statusCode, 200);
  assert.deepEqual(updatedValues, [654, 321]);
  assert.equal(revokeConnection.inTransaction, false);
});

test('does not consume an invitation if the account password update fails', async (t) => {
  let tokenConsumed = false;
  let rolledBack = false;
  const brokenConnection = connection(async (sql) => {
    if (sql.includes('SELECT t.id AS token_id')) {
      return [[{
        token_id: 654,
        user_id: 321,
        purpose: 'INVITE',
        status: 'INVITED',
        is_expired: 0,
        used_at: null,
        revoked_at: null
      }], []];
    }
    if (sql.includes('SET password = ?, must_change_password = 0')) throw new Error('simulated database write failure');
    if (sql.includes('UPDATE admin_password_tokens SET used_at')) {
      tokenConsumed = true;
      return [{ affectedRows: 1 }, []];
    }
    throw new Error(`Unexpected setup failure query: ${sql}`);
  });
  brokenConnection.rollback = async () => {
    rolledBack = true;
    brokenConnection.inTransaction = false;
  };
  t.mock.method(pool, 'getConnection', async () => brokenConnection);

  const controller = require('../controllers/adminManagementController');
  const result = response();
  await controller.completePasswordSetup({ body: { token: 'c'.repeat(64), password: 'StrongPass123' } }, result);

  assert.equal(result.statusCode, 503);
  assert.equal(tokenConsumed, false);
  assert.equal(rolledBack, true);
});

test('deactivation requires the customer ID, revokes links, and invalidates sessions', async (t) => {
  const statements = [];
  const deactivateConnection = connection(async (sql, values) => {
    statements.push({ sql, values });
    if (sql.includes('SELECT u.id, u.customer_id, u.role, u.status')) {
      return [[{ id: 321, customer_id: 'ADM0321', role: 'TVET_ADMIN', status: 'ACTIVE' }], []];
    }
    if (sql.includes('UPDATE users') && sql.includes('session_version = session_version + 1')) return [{ affectedRows: 1 }, []];
    if (sql.includes('UPDATE admin_password_tokens') && sql.includes('revoked_at = NOW()')) return [{ affectedRows: 1 }, []];
    if (sql.includes('INSERT INTO audit_logs')) return [{ affectedRows: 1 }, []];
    throw new Error(`Unexpected deactivation query: ${sql}`);
  });
  t.mock.method(pool, 'getConnection', async () => deactivateConnection);

  const controller = require('../controllers/adminManagementController');
  const result = response();
  await controller.deactivateAdmin({
    params: { id: '321' },
    body: { confirmation: 'ADM0321' },
    user: { id: 1 }
  }, result);

  assert.equal(result.statusCode, 200);
  assert.match(result.body.message, /reactivated by a Super Admin/);
  assert.equal(statements.some(({ sql }) => sql.includes('session_version = session_version + 1')), true);
  assert.equal(statements.some(({ sql }) => sql.includes('UPDATE admin_password_tokens') && sql.includes('revoked_at = NOW()')), true);
  assert.equal(deactivateConnection.inTransaction, false);
});

test('permanent administrator removal anonymizes the account and preserves historical records', async (t) => {
  const statements = [];
  let anonymizedValues;
  let auditRedaction;
  const deletionConnection = connection(async (sql, values) => {
    statements.push({ sql, values });
    if (sql.includes('SELECT u.id, u.customer_id, u.role, u.status')) {
      return [[{ id: 321, customer_id: 'ADM0321', role: 'TVET_ADMIN', status: 'INACTIVE' }], []];
    }
    if (sql.includes('FROM information_schema.COLUMNS')) return [[{ 1: 1 }], []];
    if (sql.includes('UPDATE users SET profile_image = NULL')) return [{ affectedRows: 1 }, []];
    if (sql.includes('UPDATE users') && sql.includes("status = 'DELETED'")) {
      anonymizedValues = values;
      return [{ affectedRows: 1 }, []];
    }
    if (sql.includes('UPDATE audit_logs SET details = ?')) {
      auditRedaction = values;
      return [{ affectedRows: 1 }, []];
    }
    if (sql.includes('INSERT INTO audit_logs')) return [{ affectedRows: 1 }, []];
    if (sql.startsWith('DELETE FROM ') || sql.startsWith('UPDATE messages')) return [{ affectedRows: 1 }, []];
    throw new Error(`Unexpected permanent deletion query: ${sql}`);
  });
  t.mock.method(pool, 'getConnection', async () => deletionConnection);

  const controller = require('../controllers/adminManagementController');
  const result = response();
  await controller.deleteAdmin({
    params: { id: '321' },
    body: { confirmation: 'ADM0321' },
    user: { id: 1 }
  }, result);

  assert.equal(result.statusCode, 200);
  assert.match(result.body.message, /historical records were retained/);
  assert.deepEqual(anonymizedValues.slice(0, 1), ['deleted-admin-321@deleted.invalid']);
  assert.match(anonymizedValues[1], /^\$2[aby]\$/);
  assert.equal(anonymizedValues[2], 321);
  assert.equal(statements.some(({ sql }) => /^DELETE FROM users/i.test(sql)), false);
  assert.equal(statements.some(({ sql }) => sql.includes("role = 'DELETED_ADMIN'")), false);
  assert.equal(JSON.parse(auditRedaction[0]).personal_details_anonymized, true);
  assert.equal(auditRedaction[1], 321);
  assert.equal(statements.some(({ sql }) => /borrowings|returns|fines|payments/i.test(sql)), false);
  assert.equal(statements.some(({ sql }) => sql.includes('UPDATE messages SET sender_deleted = 1')), true);
  assert.equal(statements.some(({ sql }) => sql.includes('UPDATE messages SET recipient_deleted = 1')), true);
  assert.equal(deletionConnection.inTransaction, false);
});

test('permanent administrator removal protects LIB0001 before changing records', async (t) => {
  const statements = [];
  const protectedConnection = connection(async (sql) => {
    statements.push(sql);
    if (sql.includes('SELECT u.id, u.customer_id, u.role, u.status')) {
      return [[{ id: 1, customer_id: 'LIB0001', role: 'SUPER_ADMIN', status: 'ACTIVE' }], []];
    }
    throw new Error(`Unexpected protected deletion query: ${sql}`);
  });
  t.mock.method(pool, 'getConnection', async () => protectedConnection);

  const controller = require('../controllers/adminManagementController');
  const result = response();
  await controller.deleteAdmin({
    params: { id: '1' },
    body: { confirmation: 'LIB0001' },
    user: { id: 2 }
  }, result);

  assert.equal(result.statusCode, 400);
  assert.match(result.body.message, /LIB0001.*protected/);
  assert.equal(statements.length, 1);
  assert.equal(protectedConnection.inTransaction, false);
});
