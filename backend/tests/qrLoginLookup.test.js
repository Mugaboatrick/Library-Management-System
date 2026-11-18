const assert = require('node:assert/strict');
const test = require('node:test');
const { resolveCustomerIdByExactQr } = require('../utils/qrLoginLookup');

test('resolves registered customer and card values only by exact database match', async () => {
  let executedQuery = '';
  let parameters;
  const db = {
    async query(query, values) {
      executedQuery = query;
      parameters = values;
      return [[{ customer_id: 'STU0001' }], []];
    },
  };

  assert.equal(await resolveCustomerIdByExactQr(db, 'STU0001'), 'STU0001');
  assert.match(executedQuery, /customer_id IN \(\?\)/);
  assert.match(executedQuery, /physical_card_no IN \(\?\)/);
  assert.doesNotMatch(executedQuery, /\bLIKE\b/);
  assert.deepEqual(parameters[0], ['STU0001', 'stu0001']);
});

test('rejects ambiguous exact matches instead of authenticating the first user', async () => {
  const db = {
    async query() {
      return [[{ customer_id: 'STU0001' }, { customer_id: 'TCH0001' }], []];
    },
  };

  assert.equal(await resolveCustomerIdByExactQr(db, '0001'), null);
});

test('does not query for empty or oversized QR values', async () => {
  let queryCount = 0;
  const db = {
    async query() {
      queryCount += 1;
      return [[], []];
    },
  };

  assert.equal(await resolveCustomerIdByExactQr(db, ''), null);
  assert.equal(await resolveCustomerIdByExactQr(db, 'x'.repeat(2049)), null);
  assert.equal(queryCount, 0);
});
