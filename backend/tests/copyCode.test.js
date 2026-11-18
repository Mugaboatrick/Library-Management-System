const test = require('node:test');
const assert = require('node:assert/strict');

const config = require('../config/db');
const pool = config.pool;
const originalPoolQuery = pool.query;
const originalGetConnection = pool.getConnection;

function createMockDatabase({ queryDelayMs = 0 } = {}) {
  const sequences = new Map();
  const existing = new Set();
  let operations = 0;
  const delay = () => queryDelayMs
    ? new Promise((resolve) => setTimeout(resolve, queryDelayMs))
    : Promise.resolve();

  pool.query = async (sql, params = []) => {
    operations += 1;
    await delay();
    if (sql.includes('CREATE TABLE IF NOT EXISTS barcode_sequences')) return [{ affectedRows: 0 }, []];
    if (sql.includes('SELECT last_value FROM barcode_sequences')) {
      const value = sequences.get(params[0]);
      return [value === undefined ? [] : [{ last_value: value }], []];
    }
    if (sql.includes('SELECT copy_code FROM book_copies WHERE copy_code LIKE')) {
      const prefix = String(params[0]).slice(0, -1).toUpperCase();
      return [[...existing]
        .filter((code) => code.startsWith(prefix))
        .map((copy_code) => ({ copy_code })), []];
    }
    if (sql.includes('SELECT copy_code FROM book_copies WHERE copy_code IN')) {
      const codes = Array.isArray(params[0]) ? params[0] : [params[0]];
      return [[...existing]
        .filter((code) => codes.includes(code))
        .map((copy_code) => ({ copy_code })), []];
    }
    throw new Error(`Unexpected mock query: ${sql}`);
  };

  pool.getConnection = async () => {
    let lastInsertId = 0;
    return {
      query: async (sql, params = []) => {
        operations += 1;
        if (sql.includes('INSERT INTO barcode_sequences')) {
          const [prefix, requested] = params;
          const current = sequences.get(prefix);
          if (current === undefined) {
            lastInsertId = requested > 999 ? 1001 : requested;
            sequences.set(prefix, lastInsertId);
          } else if (current < 999 && current + requested <= 999) {
            lastInsertId = current + requested;
            sequences.set(prefix, lastInsertId);
          } else if (current < 1000 && current + requested <= 1000) {
            lastInsertId = 1001;
            sequences.set(prefix, lastInsertId);
          } else {
            lastInsertId = 0;
          }
          await delay();
          return [{ affectedRows: 1 }, []];
        }
        if (sql.includes('SELECT LAST_INSERT_ID() AS value')) {
          await delay();
          return [[{ value: lastInsertId }], []];
        }
        if (sql.includes('SELECT last_value FROM barcode_sequences')) {
          await delay();
          const value = sequences.get(params[0]);
          return [value === undefined ? [] : [{ last_value: value }], []];
        }
        if (sql.includes('SELECT id FROM book_copies')) {
          await delay();
          return [existing.has(params[0]) ? [{ id: 1 }] : [], []];
        }
        if (sql.includes('UPDATE barcode_sequences SET last_value')) {
          await delay();
          const [nextValue, prefix, expectedValue] = params;
          if (sequences.get(prefix) !== expectedValue) return [{ affectedRows: 0 }, []];
          sequences.set(prefix, nextValue);
          return [{ affectedRows: 1 }, []];
        }
        throw new Error(`Unexpected allocator query: ${sql}`);
      },
      release() {}
    };
  };

  return {
    sequences,
    existing,
    operationCount: () => operations,
    resetOperationCount: () => { operations = 0; }
  };
}

function loadService() {
  const modulePath = require.resolve('../utils/copyCode');
  delete require.cache[modulePath];
  return require('../utils/copyCode');
}

test.after(() => {
  pool.query = originalPoolQuery;
  pool.getConnection = originalGetConnection;
  delete require.cache[require.resolve('../utils/copyCode')];
});

test('formats the required HHR category and author-surname barcode', () => {
  const service = loadService();
  assert.equal(service.generateCopyCode({
    categoryCode: 'q c-c',
    author: 'Patrick Mugabo',
    suffix: 1
  }), 'HHRQCCMUG001');
  assert.equal(service.generateCopyCode({
    categoryCode: 'QCC',
    author: 'Li',
    suffix: 0
  }), 'HHRQCCLI X000'.replace(' ', ''));
});

test('allocates 1, 4, 20, and 50 copies in bounded database operations', async () => {
  const db = createMockDatabase();
  const service = loadService();
  for (const [index, count] of [1, 4, 20, 50].entries()) {
    db.resetOperationCount();
    const codes = await service.generateUniqueCopyCodes(pool, {
      categoryCode: 'QCC',
      author: 'Patrick Mugabo',
      count
    });
    assert.equal(codes.length, count);
    assert.equal(new Set(codes).size, count);
    assert.ok(codes.every((code) => /^HHRQCCMUG\d{3}$/.test(code)));
    assert.equal(db.operationCount(), index === 0 ? 4 : 3);
  }
});

test('allocates disjoint ranges for concurrent barcode requests', async () => {
  createMockDatabase();
  const service = loadService();
  const batches = await Promise.all(Array.from({ length: 10 }, () => (
    service.generateUniqueCopyCodes(pool, {
      categoryCode: 'QCC',
      author: 'Patrick Mugabo',
      count: 5
    })
  )));
  const codes = batches.flat();
  assert.equal(codes.length, 50);
  assert.equal(new Set(codes).size, 50);
});

test('skips manually occupied generated values and can allocate suffix 000', async () => {
  const db = createMockDatabase();
  const service = loadService();
  db.existing.add('HHRQCCMUG001');
  const codes = await service.generateUniqueCopyCodes(pool, {
    categoryCode: 'QCC',
    author: 'Patrick Mugabo',
    count: 2
  });
  assert.deepEqual(codes, ['HHRQCCMUG002', 'HHRQCCMUG003']);

  db.sequences.set('HHRQCCMUG', 999);
  const zeroCode = await service.generateUniqueCopyCodes(pool, {
    categoryCode: 'QCC',
    author: 'Patrick Mugabo',
    count: 1
  });
  assert.deepEqual(zeroCode, ['HHRQCCMUG000']);
  assert.equal(db.sequences.get('HHRQCCMUG'), 1001);
});

test('recovers the unissued zero suffix left by the former 999-value allocator', async () => {
  const db = createMockDatabase();
  const service = loadService();
  db.sequences.set('HHRQCCMUG', 1000);
  const codes = await service.generateUniqueCopyCodes(pool, {
    categoryCode: 'QCC',
    author: 'Patrick Mugabo',
    count: 1
  });
  assert.deepEqual(codes, ['HHRQCCMUG000']);
  assert.equal(db.sequences.get('HHRQCCMUG'), 1001);
});

test('previews are repeatable and do not consume suffixes', async () => {
  const db = createMockDatabase();
  const service = loadService();
  const options = { categoryCode: 'QCC', author: 'Patrick Mugabo', count: 4 };
  const first = await service.previewUniqueCopyCodes(pool, options);
  const second = await service.previewUniqueCopyCodes(pool, options);
  assert.deepEqual(second, first);
  assert.equal(db.sequences.size, 0);
});

test('previews exclude already displayed codes when a copy batch grows', async () => {
  const db = createMockDatabase();
  const service = loadService();
  const first = await service.previewUniqueCopyCodes(pool, {
    categoryCode: 'QCC',
    author: 'Patrick Mugabo',
    count: 1
  });
  const remaining = await service.previewUniqueCopyCodes(pool, {
    categoryCode: 'QCC',
    author: 'Patrick Mugabo',
    count: 3,
    reserved: new Set(first)
  });
  assert.deepEqual(first, ['HHRQCCMUG001']);
  assert.deepEqual(remaining, ['HHRQCCMUG002', 'HHRQCCMUG003', 'HHRQCCMUG004']);
  assert.equal(db.sequences.size, 0);
});

test('reports suffix exhaustion without changing the saved sequence', async () => {
  const db = createMockDatabase();
  const service = loadService();
  db.sequences.set('HHRQCCMUG', 1000);
  db.existing.add('HHRQCCMUG000');
  await assert.rejects(
    service.generateUniqueCopyCodes(pool, {
      categoryCode: 'QCC',
      author: 'Patrick Mugabo',
      count: 1
    }),
    { code: 'BARCODE_SUFFIX_EXHAUSTED' }
  );
  assert.equal(db.sequences.get('HHRQCCMUG'), 1000);
});
