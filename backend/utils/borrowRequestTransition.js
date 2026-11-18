const PENDING_BORROW_TRANSITIONS = new Set(['BORROWED', 'REJECTED']);

async function transitionPendingBorrow(db, id, nextStatus) {
  if (!PENDING_BORROW_TRANSITIONS.has(nextStatus)) {
    throw new TypeError('Invalid pending borrow transition');
  }

  const [result] = await db.query(
    `UPDATE borrowings
     SET status = ?
     WHERE id = ? AND status = 'REQUESTED'`,
    [nextStatus, id]
  );
  return result.affectedRows === 1;
}

module.exports = { transitionPendingBorrow };
