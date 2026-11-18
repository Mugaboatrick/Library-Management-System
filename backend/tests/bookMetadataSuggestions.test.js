const assert = require('node:assert/strict');
const { after, before, test } = require('node:test');
const { pool } = require('../config/db');
const { suggestBookMetadata } = require('../controllers/bookController');
const { scoreBookTitleMatch } = require('../utils/bookTitleMatch');

const originalQuery = pool.query;
const originalFetch = global.fetch;
const originalApiKey = process.env.GOOGLE_BOOKS_API_KEY;

before(() => {
  delete process.env.GOOGLE_BOOKS_API_KEY;
  pool.query = async () => [[], []];
});

after(() => {
  pool.query = originalQuery;
  global.fetch = originalFetch;
  if (originalApiKey === undefined) delete process.env.GOOGLE_BOOKS_API_KEY;
  else process.env.GOOGLE_BOOKS_API_KEY = originalApiKey;
});

const invokeSuggestions = async (title) => {
  const res = {
    statusCode: 200,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.payload = payload;
      return this;
    },
  };
  await suggestBookMetadata({ query: { title } }, res);
  return res;
};

test('ranks exact and close title matches ahead of unrelated titles', () => {
  const exact = scoreBookTitleMatch('Introduction to Physics', 'Introduction to Physics');
  const edition = scoreBookTitleMatch('Introduction to Physics: Third Edition', 'Introduction to Physics');
  const partial = scoreBookTitleMatch('Physics for Engineers', 'Introduction to Physics');
  assert.equal(exact, 0);
  assert.ok(edition < partial);
});

test('Google Books author suggestions retain title associations and coauthor groups', async () => {
  let requestedUrl;
  global.fetch = async (url) => {
    requestedUrl = new URL(url);
    return {
      ok: true,
      json: async () => ({
        items: [
          {
            id: 'exact',
            volumeInfo: {
              title: 'Introduction to Physics',
              authors: ['Ada Author', 'Ben Author'],
            },
          },
          {
            id: 'edition',
            volumeInfo: {
              title: 'Introduction to Physics: Third Edition',
              authors: ['Editor Name'],
            },
          },
          {
            id: 'unrelated',
            volumeInfo: {
              title: 'Physics for Engineers',
              authors: ['Unrelated Author'],
            },
          },
        ],
      }),
    };
  };

  const result = await invokeSuggestions('Introduction to Physics');
  const data = result.payload.data;
  assert.equal(result.statusCode, 200);
  assert.equal(requestedUrl.origin + requestedUrl.pathname, 'https://www.googleapis.com/books/v1/volumes');
  assert.equal(requestedUrl.searchParams.get('q'), 'intitle:Introduction to Physics');
  assert.deepEqual(data.books[0].authors, ['Ada Author', 'Ben Author']);
  assert.deepEqual(data.authors, ['Ada Author', 'Ben Author']);
  assert.deepEqual(data.author_groups[0], {
    authors: ['Ada Author', 'Ben Author'],
    title: 'Introduction to Physics',
  });
  assert.equal(data.author_matches[0].titles[0], 'Introduction to Physics');
  assert.ok(data.books.some((book) => book.title === 'Introduction to Physics: Third Edition'));
  assert.ok(!data.authors.includes('Unrelated Author'));
});

test('Google Books results without authors allow manual entry', async () => {
  global.fetch = async () => ({
    ok: true,
    json: async () => ({
      items: [{ id: 'anonymous', volumeInfo: { title: 'Introduction to Physics' } }],
    }),
  });

  const result = await invokeSuggestions('Introduction to Physics');
  assert.deepEqual(result.payload.data.books[0].authors, []);
  assert.deepEqual(result.payload.data.authors, []);
  assert.deepEqual(result.payload.data.author_groups, []);
});

test('Google Books suggestions remain available when the library lookup fails', async () => {
  const originalConsoleError = console.error;
  pool.query = async () => {
    throw Object.assign(new Error('database unavailable'), { code: 'TEST_DB_FAILURE' });
  };
  console.error = () => {};
  global.fetch = async () => ({
    ok: true,
    json: async () => ({
      items: [{
        id: 'google-result',
        volumeInfo: { title: 'Introduction to Physics', authors: ['Ada Author'] },
      }],
    }),
  });

  try {
    const result = await invokeSuggestions('Introduction to Physics');
    assert.equal(result.statusCode, 200);
    assert.equal(result.payload.data.library_unavailable, true);
    assert.equal(result.payload.data.books[0].title, 'Introduction to Physics');
  } finally {
    console.error = originalConsoleError;
  }
});
