const test = require('node:test');
const assert = require('node:assert/strict');
const { pool } = require('../config/db');
const {
  CLUB_CATEGORIES,
  resolveClubCategory,
  parseMembershipDate
} = require('../utils/dearBookClub');
const controller = require('../controllers/dearBookClubController');

const originalPoolQuery = pool.query;
const originalGetConnection = pool.getConnection;

function response() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    }
  };
}

test.after(() => {
  pool.query = originalPoolQuery;
  pool.getConnection = originalGetConnection;
});

test('exposes only the four fixed DEAR club categories', () => {
  assert.deepEqual(CLUB_CATEGORIES.map(({ key, value }) => [key, value]), [
    ['reading', 'READING'],
    ['writing', 'WRITING'],
    ['chess', 'CHESS'],
    ['scrabble', 'SCRABBLE']
  ]);
  assert.equal(resolveClubCategory('READING').key, 'reading');
  assert.equal(resolveClubCategory('scrabble').value, 'SCRABBLE');
  assert.equal(resolveClubCategory('debate'), null);
});

test('validates membership dates without accepting impossible calendar days', () => {
  assert.deepEqual(parseMembershipDate('2026-02-28', 'Date joined'), {
    valid: true,
    value: '2026-02-28'
  });
  assert.equal(parseMembershipDate('2026-02-30', 'Date joined').valid, false);
  assert.equal(parseMembershipDate('yesterday', 'Date joined').valid, false);
});

test('lists all four categories and counts only stored membership records', async () => {
  pool.query = async () => [[
    { category: 'READING', status: 'ACTIVE', count: 2 },
    { category: 'READING', status: 'COMPLETED', count: 1 },
    { category: 'CHESS', status: 'TRANSFERRED', count: 3 }
  ], []];
  const res = response();
  await controller.listCategories({}, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.data.map(({ key, active, completed, transferred }) => (
    [key, active, completed, transferred]
  )), [
    ['reading', 2, 1, 0],
    ['writing', 0, 0, 0],
    ['chess', 0, 0, 3],
    ['scrabble', 0, 0, 0]
  ]);
});

test('scopes club members by administrator and exposes creator identity to Super Admin', async () => {
  const queries = [];
  pool.query = async (sql, params = []) => {
    queries.push({ sql: String(sql), params });
    if (String(sql).includes('COUNT(*) AS total')) return [[{ total: 0 }], []];
    return [[], []];
  };

  const adminResponse = response();
  await controller.listMembers({
    params: { category: 'reading' },
    query: {},
    user: { id: 211, role: 'SECONDARY_ADMIN', is_admin: true }
  }, adminResponse);

  assert.equal(adminResponse.statusCode, 200);
  assert.match(queries[0].sql, /m\.created_by = \?/);
  assert.match(queries[0].sql, /u\.owner_admin_id = \?/);
  assert.deepEqual(queries[0].params, ['READING', 211, 211]);
  assert.ok(!queries[1].sql.includes('creator.first_name'));

  queries.length = 0;
  const superAdminResponse = response();
  await controller.listMembers({
    params: { category: 'reading' },
    query: {},
    user: {
      id: 1,
      role: 'SUPER_ADMIN',
      customer_id: 'LIB0001',
      email: 'librarian@hopehavenschool.org',
      is_admin: true
    }
  }, superAdminResponse);

  assert.equal(superAdminResponse.statusCode, 200);
  assert.ok(!queries[0].sql.includes('m.created_by = ?'));
  assert.match(queries[1].sql, /m\.created_by AS owner_admin_id/);
  assert.match(queries[1].sql, /creator\.first_name/);
});

test('enrolls an existing student account without changing the user record', async () => {
  const queries = [];
  let committed = false;
  pool.getConnection = async () => ({
    beginTransaction: async () => {},
    commit: async () => { committed = true; },
    rollback: async () => {},
    release: () => {},
    query: async (sql, params = []) => {
      queries.push({ sql, params });
      if (sql.includes('FROM users WHERE id = ?')) {
        return [[{ id: 8, role: 'STUDENT', status: 'ACTIVE' }], []];
      }
      if (sql.includes('FROM dear_book_club_memberships') && sql.includes("status = 'ACTIVE'")) {
        return [[], []];
      }
      if (sql.includes('INSERT INTO dear_book_club_memberships')) {
        return [{ insertId: 31, affectedRows: 1 }, []];
      }
      if (sql.includes('INSERT INTO audit_logs')) return [{ affectedRows: 1 }, []];
      throw new Error(`Unexpected query: ${sql}`);
    }
  });
  const res = response();
  await controller.addMember({
    params: { category: 'reading' },
    body: {
      student_user_id: 8,
      joined_at: '2026-11-09',
      notes: 'Weekly reading circle',
      favorite_genre: 'Mystery'
    },
    user: { id: 2, role: 'LIBRARIAN', is_admin: true }
  }, res);

  assert.equal(res.statusCode, 201);
  assert.equal(res.body.id, 31);
  assert.equal(committed, true);
  assert.equal(queries.some(({ sql }) => /^UPDATE users/i.test(sql.trim())), false);
  const studentLookup = queries.find(({ sql }) => sql.includes('FROM users WHERE id = ?'));
  assert.match(studentLookup.sql, /owner_admin_id = \?/);
  assert.deepEqual(studentLookup.params, [8, 2]);
  const insert = queries.find(({ sql }) => sql.includes('INSERT INTO dear_book_club_memberships'));
  assert.deepEqual(insert.params, [8, 'READING', '2026-11-09', 'Mystery', 'Weekly reading circle', 2, 2]);
});

test('rejects a non-student account and rolls back enrollment', async () => {
  let inserted = false;
  let rolledBack = false;
  pool.getConnection = async () => ({
    beginTransaction: async () => {},
    commit: async () => {},
    rollback: async () => { rolledBack = true; },
    release: () => {},
    query: async (sql) => {
      if (sql.includes('FROM users WHERE id = ?')) {
        return [[{ id: 8, role: 'TEACHER', status: 'ACTIVE' }], []];
      }
      if (sql.includes('INSERT INTO dear_book_club_memberships')) inserted = true;
      throw new Error(`Unexpected query: ${sql}`);
    }
  });
  const res = response();
  await controller.addMember({
    params: { category: 'chess' },
    body: { student_user_id: 8 },
    user: { id: 2, role: 'LIBRARIAN', is_admin: true }
  }, res);
  assert.equal(res.statusCode, 404);
  assert.equal(inserted, false);
  assert.equal(rolledBack, true);
});

test('transfers archive the original membership and link a new active membership', async () => {
  const queries = [];
  let committed = false;
  pool.getConnection = async () => ({
    beginTransaction: async () => {},
    commit: async () => { committed = true; },
    rollback: async () => {},
    release: () => {},
    query: async (sql, params = []) => {
      queries.push({ sql, params });
      if (sql.includes('SELECT id, student_user_id, favorite_genre FROM dear_book_club_memberships')) {
        return [[{ id: 41, student_user_id: 8, favorite_genre: 'Science Fiction' }], []];
      }
      if (sql.includes('SELECT id FROM users WHERE id = ?')) return [[{ id: 8 }], []];
      if (sql.includes("status = 'ACTIVE'")) return [[], []];
      if (sql.includes("SET status = 'TRANSFERRED'")) return [{ affectedRows: 1 }, []];
      if (sql.includes('INSERT INTO dear_book_club_memberships')) return [{ insertId: 42 }, []];
      if (sql.includes('INSERT INTO audit_logs')) return [{ affectedRows: 1 }, []];
      throw new Error(`Unexpected query: ${sql}`);
    }
  });
  const res = response();
  await controller.transferMember({
    params: { category: 'reading', id: '41' },
    body: { destination_category: 'chess', transfer_reason: 'Student requested a new activity' },
    user: { id: 2, role: 'LIBRARIAN', is_admin: true }
  }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(committed, true);
  assert.equal(res.body.destination_membership_id, 42);
  const memberLookup = queries.find(({ sql }) => sql.includes('SELECT id, student_user_id, favorite_genre FROM dear_book_club_memberships'));
  assert.match(memberLookup.sql, /created_by = \?/);
  assert.deepEqual(memberLookup.params, [41, 'READING', 2]);
  const studentLookup = queries.find(({ sql }) => sql.includes('SELECT id FROM users WHERE id = ?'));
  assert.match(studentLookup.sql, /owner_admin_id = \?/);
  assert.deepEqual(studentLookup.params, [8, 2]);
  const archive = queries.find(({ sql }) => sql.includes("SET status = 'TRANSFERRED'"));
  assert.match(archive.sql, /created_by = \?/);
  assert.deepEqual(archive.params, ['CHESS', 'Student requested a new activity', 2, 41, 2]);
  const destination = queries.find(({ sql }) => sql.includes('INSERT INTO dear_book_club_memberships'));
  assert.deepEqual(destination.params, [
    8,
    'CHESS',
    'Science Fiction',
    'Transferred from Reading: Student requested a new activity',
    41,
    2,
    2
  ]);
});

test('updates an unchanged membership successfully and commits its audit record', async () => {
  const queries = [];
  let committed = false;
  pool.getConnection = async () => ({
    beginTransaction: async () => {},
    commit: async () => { committed = true; },
    rollback: async () => {},
    release: () => {},
    query: async (sql, params = []) => {
      queries.push({ sql, params });
      if (sql.includes('SELECT id FROM dear_book_club_memberships')) {
        return [[{ id: 31 }], []];
      }
      if (sql.includes('UPDATE dear_book_club_memberships')) {
        return [{ affectedRows: 0 }, []];
      }
      if (sql.includes('INSERT INTO audit_logs')) return [{ affectedRows: 1 }, []];
      throw new Error(`Unexpected query: ${sql}`);
    }
  });
  const res = response();
  await controller.updateMember({
    params: { category: 'reading', id: '31' },
    body: { joined_at: '2026-11-09', favorite_genre: 'History' },
    user: { id: 2 }
  }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(committed, true);
  assert.equal(queries.some(({ sql }) => sql.includes('INSERT INTO audit_logs')), true);
  const update = queries.find(({ sql }) => sql.includes('UPDATE dear_book_club_memberships'));
  assert.match(update.sql, /favorite_genre = \?/);
  assert.deepEqual(update.params, ['2026-11-09', 'History', 2, 31, 'READING']);
});

test('updateMember works when Object.hasOwn is unavailable', async () => {
  const originalHasOwn = Object.hasOwn;
  Object.hasOwn = undefined;
  try {
    const queries = [];
    pool.getConnection = async () => ({
      beginTransaction: async () => {},
      commit: async () => {},
      rollback: async () => {},
      release: () => {},
      query: async (sql, params = []) => {
        queries.push({ sql, params });
        if (sql.includes('SELECT id FROM dear_book_club_memberships')) {
          return [[{ id: 31 }], []];
        }
        if (sql.includes('UPDATE dear_book_club_memberships')) {
          return [{ affectedRows: 1 }, []];
        }
        if (sql.includes('INSERT INTO audit_logs')) return [{ affectedRows: 1 }, []];
        throw new Error(`Unexpected query: ${sql}`);
      }
    });

    const res = response();
    await controller.updateMember({
      params: { category: 'reading', id: '31' },
      body: { favorite_genre: 'Historical fiction' },
      user: { id: 2 }
    }, res);

    assert.equal(res.statusCode, 200);
    assert.equal(queries.some(({ sql }) => sql.includes('UPDATE dear_book_club_memberships')), true);
  } finally {
    Object.hasOwn = originalHasOwn;
  }
});
