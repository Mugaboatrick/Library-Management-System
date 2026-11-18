const test = require('node:test');
const assert = require('node:assert/strict');
const { pool } = require('../config/db');
const bookController = require('../controllers/bookController');

const originalGetConnection = pool.getConnection;

const createConnection = ({ copies = [], activeLoans = [], availableCount = 0 } = {}) => {
  const calls = [];
  const connection = {
    committed: false,
    rolledBack: false,
    released: false,
    async beginTransaction() {
      calls.push('BEGIN');
    },
    async commit() {
      this.committed = true;
      calls.push('COMMIT');
    },
    async rollback() {
      this.rolledBack = true;
      calls.push('ROLLBACK');
    },
    release() {
      this.released = true;
    },
    async query(sql) {
      calls.push(sql);
      if (sql.includes('SELECT id, title FROM books')) return [[{ id: 8, title: 'The Example Book' }], []];
      if (sql.includes('SELECT id, copy_code, status FROM book_copies')) return [copies, []];
      if (sql.includes('SELECT id, status FROM book_copies')) return [copies, []];
      if (sql.includes('SELECT copy_id, status FROM borrowings')) return [activeLoans, []];
      if (sql.includes('SELECT copy_id FROM borrowings')) return [activeLoans, []];
      if (sql.includes('SELECT COUNT(*) AS total FROM book_copies')) return [[{ total: availableCount }], []];
      return [{ affectedRows: 1 }, []];
    },
    calls
  };
  return connection;
};

const invoke = async (handler, connection, { id = '8', body = {} } = {}) => {
  pool.getConnection = async () => connection;
  const response = {
    statusCode: 200,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.payload = payload;
      return this;
    }
  };
  await handler({ params: { id }, body, user: { id: 3 } }, response);
  return response;
};

test.afterEach(() => {
  pool.getConnection = originalGetConnection;
});

test('retires available copies and records history in one transaction', async () => {
  const connection = createConnection({
    copies: [
      { id: 12, copy_code: 'HH001', status: 'AVAILABLE' },
      { id: 13, copy_code: 'HH002', status: 'UNAVAILABLE' }
    ]
  });

  const response = await invoke(bookController.retireAllCopies, connection);

  assert.equal(response.statusCode, 200);
  assert.equal(response.payload.success, true);
  assert.equal(connection.committed, true);
  assert.equal(connection.rolledBack, false);
  assert.equal(connection.released, true);
  assert.ok(connection.calls.some((sql) => typeof sql === 'string' && sql.includes('INSERT INTO retired_books')));
  assert.ok(connection.calls.some((sql) => typeof sql === 'string' && sql.includes('UPDATE book_copies SET status = \'RETIRED\'')));
});

test('refuses retirement when a copy has an active borrowing or unresolved request', async () => {
  const connection = createConnection({
    copies: [{ id: 12, copy_code: 'HH001', status: 'AVAILABLE' }],
    activeLoans: [{ copy_id: 12, status: 'REQUESTED' }]
  });

  const response = await invoke(bookController.retireAllCopies, connection);

  assert.equal(response.statusCode, 409);
  assert.match(response.payload.message, /unresolved request/i);
  assert.equal(connection.committed, false);
  assert.equal(connection.rolledBack, true);
  assert.equal(connection.calls.some((sql) => typeof sql === 'string' && sql.includes('UPDATE book_copies SET status')), false);
});

test('restores retired copies without deleting retirement history', async () => {
  const connection = createConnection({
    copies: [
      { id: 12, status: 'RETIRED' },
      { id: 13, status: 'RETIRED' }
    ],
    availableCount: 2
  });

  const response = await invoke(bookController.restoreRetiredBook, connection);

  assert.equal(response.statusCode, 200);
  assert.equal(response.payload.success, true);
  assert.equal(connection.committed, true);
  assert.ok(connection.calls.some((sql) => typeof sql === 'string' && sql.includes("SET status = 'AVAILABLE'")));
  assert.ok(connection.calls.some((sql) => typeof sql === 'string' && sql.includes("action, entity_type, entity_id, details")));
  assert.equal(connection.calls.some((sql) => typeof sql === 'string' && sql.includes('DELETE FROM retired_books')), false);
});
