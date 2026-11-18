const test = require('node:test');
const assert = require('node:assert/strict');

const { transitionPendingBorrow } = require('../utils/borrowRequestTransition');

function createPendingRequestDatabase() {
  let status = 'REQUESTED';
  return {
    get status() {
      return status;
    },
    async query(sql, values) {
      assert.match(sql, /WHERE id = \? AND status = 'REQUESTED'/);
      assert.equal(values[1], 42);
      if (status !== 'REQUESTED') return [{ affectedRows: 0 }, []];
      status = values[0];
      return [{ affectedRows: 1 }, []];
    }
  };
}

test('only one concurrent approval can transition a pending request', async () => {
  const db = createPendingRequestDatabase();
  const outcomes = await Promise.all([
    transitionPendingBorrow(db, 42, 'BORROWED'),
    transitionPendingBorrow(db, 42, 'BORROWED')
  ]);

  assert.deepEqual(outcomes.sort(), [false, true]);
  assert.equal(db.status, 'BORROWED');
});

test('approval and rejection cannot both win the same pending request', async () => {
  const db = createPendingRequestDatabase();
  const outcomes = await Promise.all([
    transitionPendingBorrow(db, 42, 'BORROWED'),
    transitionPendingBorrow(db, 42, 'REJECTED')
  ]);

  assert.deepEqual(outcomes.sort(), [false, true]);
  assert.ok(['BORROWED', 'REJECTED'].includes(db.status));
});

test('pending requests reject unsupported terminal transitions', async () => {
  const db = createPendingRequestDatabase();
  await assert.rejects(transitionPendingBorrow(db, 42, 'REQUESTED'), TypeError);
  assert.equal(db.status, 'REQUESTED');
});
