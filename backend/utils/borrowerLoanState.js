const { getBorrowLimit } = require('./fineUtils');

async function getUserLoanState(db, userId, role) {
  const [[active]] = await db.query(
    `SELECT COUNT(*) AS active_count,
            SUM(CASE WHEN status = 'OVERDUE'
                       OR DATEDIFF(CURDATE(), DATE(due_date)) > 0
                     THEN 1 ELSE 0 END) AS overdue_count
     FROM borrowings
     WHERE user_id = ? AND status IN ('BORROWED','OVERDUE')`,
    [userId]
  );
  const [[pending]] = await db.query(
    `SELECT COUNT(*) AS requested_count
     FROM borrowings
     WHERE user_id = ? AND status = 'REQUESTED'`,
    [userId]
  );

  const limit = getBorrowLimit(role);
  const activeCount = Number(active?.active_count || 0);

  return {
    active_count: activeCount,
    overdue_count: Number(active?.overdue_count || 0),
    requested_count: Number(pending?.requested_count || 0),
    limit,
    slots_left: Math.max(0, limit - activeCount)
  };
}

async function lockBorrowerForLoan(connection, userId, ownerScope = { clause: '', params: [] }) {
  const [rows] = await connection.query(
    `SELECT id, status, role FROM users WHERE id = ?
     ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''} FOR UPDATE`,
    [userId, ...ownerScope.params]
  );
  return rows[0] || null;
}

module.exports = { getUserLoanState, lockBorrowerForLoan };
