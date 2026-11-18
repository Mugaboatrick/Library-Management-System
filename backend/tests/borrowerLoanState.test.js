const test = require('node:test');
const assert = require('node:assert/strict');

const { getUserLoanState, lockBorrowerForLoan } = require('../utils/borrowerLoanState');
const { getBorrowLimit } = require('../utils/fineUtils');

test('loan eligibility counts use the supplied transaction connection', async () => {
  const queries = [];
  const connection = {
    async query(sql, values) {
      queries.push({ sql, values });
      if (sql.includes('AS active_count')) {
        return [[{ active_count: 2, overdue_count: 1 }], []];
      }
      return [[{ requested_count: 3 }], []];
    }
  };

  const state = await getUserLoanState(connection, 17, 'STUDENT');

  assert.deepEqual(state, {
    active_count: 2,
    overdue_count: 1,
    requested_count: 3,
    limit: getBorrowLimit('STUDENT'),
    slots_left: Math.max(0, getBorrowLimit('STUDENT') - 2)
  });
  assert.equal(queries.length, 2);
  assert.deepEqual(queries.map((query) => query.values), [[17], [17]]);
});

test('borrower row locking includes ownership scope when supplied', async () => {
  let captured;
  const connection = {
    async query(sql, values) {
      captured = { sql, values };
      return [[{ id: 17, status: 'ACTIVE', role: 'STUDENT' }], []];
    }
  };

  const borrower = await lockBorrowerForLoan(connection, 17, {
    clause: 'owner_admin_id = ?',
    params: [5]
  });

  assert.equal(borrower.id, 17);
  assert.match(captured.sql, /FOR UPDATE/);
  assert.deepEqual(captured.values, [17, 5]);
});
