const test = require('node:test');
const assert = require('node:assert/strict');
const { pool } = require('../config/db');
const settingsController = require('../controllers/settingsController');

const originalQuery = pool.query;

const invoke = async (handler, { userId = 11, body = {}, rows = [] } = {}) => {
  const calls = [];
  pool.query = async (sql, params) => {
    calls.push({ sql, params });
    return [rows, []];
  };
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
  await handler({ user: { id: userId }, body }, response);
  return { response, calls };
};

test.afterEach(() => {
  pool.query = originalQuery;
});

test('reads saved sidebar links for the authenticated librarian only', async () => {
  const { response, calls } = await invoke(settingsController.getSidebarNavigation, {
    userId: 21,
    rows: [{ sidebar_links: ['books', 'reports', 'unknown'] }]
  });

  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.payload.links, ['books', 'reports']);
  assert.deepEqual(calls[0].params, [21]);
});

test('upserts validated sidebar links for the authenticated librarian', async () => {
  const links = ['books', 'dear-book-club', 'retired-books', 'ebooks', 'catalog'];
  const { response, calls } = await invoke(settingsController.setSidebarNavigation, {
    userId: 22,
    body: { links }
  });

  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.payload.links, links);
  assert.match(calls[0].sql, /ON DUPLICATE KEY UPDATE sidebar_links/);
  assert.deepEqual(calls[0].params, [22, JSON.stringify(links)]);
});

test('rejects duplicate or unknown sidebar links without touching the database', async () => {
  const { response, calls } = await invoke(settingsController.setSidebarNavigation, {
    body: { links: ['books', 'books', 'admin'] }
  });

  assert.equal(response.statusCode, 400);
  assert.equal(calls.length, 0);
});

test('accepts every restored existing dashboard destination as a sidebar preference', async () => {
  const links = [
    'users', 'dear-book-club', 'education', 'qr-cards', 'books', 'retired-books',
    'categories', 'borrow', 'borrowings', 'fines', 'notifications', 'ebooks',
    'reports', 'settings', 'contact', 'help', 'home', 'catalog',
    'about', 'features'
  ];
  const { response } = await invoke(settingsController.setSidebarNavigation, {
    body: { links }
  });

  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.payload.links, links);
});
