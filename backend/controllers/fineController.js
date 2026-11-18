const { pool } = require('../config/db');
const { adminOwnerFilters } = require('../utils/dataOwnership');
const {
  updateUserBlockStatus,
  DAILY_RATE,
  BLOCK_THRESHOLD,
  CONDITIONS,
  OVERDUE_DAYS_THRESHOLD,
  resolvePaymentStatus,
  normalisePaymentAmount,
  getOutstandingBalance,
  formatCurrencyTotals
} = require('../utils/fineUtils');
const { createNotification } = require('./notificationController');
const {
  compensationPaidNotice,
  compensationWaivedNotice,
  compensationAmendedNotice,
  NOTIFIABLE_TYPES
} = require('../utils/compensationNotice');

const formatAmount = (amount, currencyCode = 'RWF') => {
  const value = Number(amount || 0).toLocaleString('en-US', {
    minimumFractionDigits: currencyCode === 'USD' ? 2 : 0,
    maximumFractionDigits: 2
  });
  return currencyCode === 'USD' ? `$${value} USD` : `${value} ${currencyCode}`;
};

// ---------------------------------------------------------------------------
// Compensation notices
// ---------------------------------------------------------------------------
// Every notice about a compensation charge goes through here, so "who gets told,
// about what, and with what wording" is decided in one place rather than being
// re-derived in three separate handlers.

/** The charge, its book, and the account that owes it — in one query. */
async function loadChargeContext(fineId, user = null) {
  const ownerFilter = adminOwnerFilters(user, ['bk.owner_admin_id', 'u.owner_admin_id']);
  const [[row]] = await pool.query(
    `SELECT f.id, f.user_id, f.fine_type, f.amount, f.currency_code, f.status, f.days_overdue,
            u.first_name, u.last_name, u.customer_id, u.role AS user_role,
            bk.title AS book_title, bc.copy_code
     FROM fines f
     JOIN users u ON u.id = f.user_id
     LEFT JOIN borrowings b ON b.id = f.borrowing_id
     LEFT JOIN book_copies bc ON bc.id = b.copy_id
     LEFT JOIN books bk ON bk.id = bc.book_id
     WHERE f.id = ? ${ownerFilter.clause ? `AND ${ownerFilter.clause}` : ''}`,
    [fineId, ...ownerFilter.params]
  );
  return row || null;
}

const isCompensation = (type) => NOTIFIABLE_TYPES.includes(String(type || '').toUpperCase());

/** Money already collected against a charge. */
async function paidSoFar(fineId) {
  const [[row]] = await pool.query(
    `SELECT COALESCE(SUM(amount),0) AS paid FROM payments
     WHERE fine_id = ? AND status = 'COMPLETED'`,
    [fineId]
  );
  return parseFloat(row?.paid || 0);
}

/**
 * Tell the borrower their payment was received.
 *
 * Silently does nothing for a charge that is not a compensation (a late-return
 * fine still gets its existing BOOK_RETURNED notification), and for a charge
 * that has already been notified about this exact payment — the dedupe key
 * includes the amount, so a double-submitted payment cannot post twice.
 */
async function notifyCompensationPayment({ fineId, userId, paidNow, method, balance, status }) {
  const charge = await loadChargeContext(fineId);
  if (!charge || charge.user_id !== userId || !isCompensation(charge.fine_type)) return null;

  const notice = compensationPaidNotice({
    fineId: charge.id,
    user: charge,
    bookTitle: charge.book_title || 'a borrowed book',
    amount: charge.amount,
    currencyCode: charge.currency_code || 'RWF',
    paidNow,
    method,
    balance,
    status,
    paidAt: new Date()
  });

  return createNotification({
    userId: charge.user_id,
    type: 'COMPENSATION_PAID',
    title: notice.title,
    message: notice.message,
    data: { ...notice.data, fine_id: charge.id, customer_id: charge.customer_id },
    fineId: charge.id,
    dedupeKey: notice.dedupeKey,
    emitEvent: 'compensation_paid',
    payload: { fine_id: charge.id, balance, status }
  });
}

/** Tell the borrower the charge was written off. */
async function notifyCompensationWaived({ fineId, userId, reason, status }) {
  const charge = await loadChargeContext(fineId);
  if (!charge || charge.user_id !== userId || !isCompensation(charge.fine_type)) return null;

  const notice = compensationWaivedNotice({
    fineId: charge.id,
    user: charge,
    bookTitle: charge.book_title || 'a borrowed book',
    amount: charge.amount,
    currencyCode: charge.currency_code || 'RWF',
    reason,
    status
  });

  return createNotification({
    userId: charge.user_id,
    type: 'COMPENSATION_WAIVED',
    title: notice.title,
    message: notice.message,
    data: { ...notice.data, fine_id: charge.id, customer_id: charge.customer_id },
    fineId: charge.id,
    dedupeKey: notice.dedupeKey,
    emitEvent: 'compensation_waived',
    payload: { fine_id: charge.id }
  });
}

/**
 * Correct the amount on a compensation charge.
 *
 * Only for charges that are still open: money already collected is never undone,
 * and a settled charge is part of the audit history rather than something to edit
 * after the fact.
 */
exports.amendCompensation = async function amendCompensation(req, res) {
  try {
    const { fine_id } = req.params;
    const { amount, reason } = req.body || {};

    const charge = await loadChargeContext(fine_id, req.user);
    if (!charge) return res.status(404).json({ success: false, message: 'Charge not found' });

    if (!isCompensation(charge.fine_type)) {
      return res.status(400).json({
        success: false,
        message: 'Only a Lost or Severely Damaged compensation can be corrected here.'
      });
    }

    if (charge.status === 'PAID') {
      return res.status(400).json({
        success: false,
        message: 'This charge is already settled. Payments made against it are kept as part of the record and cannot be amended.'
      });
    }
    if (charge.status === 'WAIVED') {
      return res.status(400).json({ success: false, message: 'This charge has been written off.' });
    }

    const paid = await paidSoFar(fine_id);
    const next = normalisePaymentAmount(amount);
    if (Number.isNaN(next)) {
      return res.status(400).json({ success: false, message: 'Enter a compensation amount above 0.' });
    }

    const previous = parseFloat(charge.amount || 0);
    if (Math.round(next * 100) === Math.round(previous * 100)) {
      return res.status(400).json({
        success: false,
        message: `The amount is already ${formatAmount(previous, charge.currency_code || 'RWF')}. Nothing to change.`
      });
    }

    // A correction may not leave the charge smaller than what has already been
    // collected — that would silently forgive money the library has taken.
    if (next < paid) {
      return res.status(400).json({
        success: false,
        message: `${formatAmount(paid, charge.currency_code || 'RWF')} has already been paid against this charge, so the amount cannot be reduced below that.`
      });
    }

    const balance = Math.round((next - paid) * 100) / 100;
    const newStatus = resolvePaymentStatus(next, paid, charge.status);

    await pool.query(
      'UPDATE fines SET amount = ?, status = ? WHERE id = ?',
      [next, newStatus, fine_id]
    );

    await pool.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'COMPENSATION_AMENDED', 'FINE', ?, ?)`,
      [req.user.id, fine_id, JSON.stringify({
        previous_amount: previous,
        new_amount: next,
        paid_to_date: paid,
        balance,
        reason: reason || null
      })]
    );

    const notice = compensationAmendedNotice({
      fineId: charge.id,
      user: charge,
      bookTitle: charge.book_title || 'a borrowed book',
      previousAmount: previous,
      amount: next,
      currencyCode: charge.currency_code || 'RWF',
      reason,
      status: newStatus,
      balance
    });

    const notificationId = await createNotification({
      userId: charge.user_id,
      type: 'COMPENSATION_AMENDED',
      title: notice.title,
      message: notice.message,
      data: { ...notice.data, fine_id: charge.id, customer_id: charge.customer_id },
      fineId: charge.id,
      dedupeKey: notice.dedupeKey,
      emitEvent: 'compensation_amended',
      payload: { fine_id: charge.id, amount: next, balance }
    });

    res.json({
      success: true,
      message: `Compensation for ${charge.book_title || 'the book'} updated to ${formatAmount(next, charge.currency_code || 'RWF')}.`,
      charge: {
        fine_id: charge.id,
        previous_amount: previous,
        amount: next,
        paid_to_date: paid,
        balance,
        currency_code: charge.currency_code || 'RWF',
        status: newStatus,
        notification_id: notificationId || null
      }
    });
  } catch (err) {
    console.error('Amend compensation error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
}

// List all fines (admin)
exports.listFines = async (req, res) => {
  try {
    const { status, user_id, page = 1, limit = 20 } = req.query;
    const offset = (parseInt(page) - 1) * parseInt(limit);

    let where = [];
    let params = [];
    const ownerFilter = adminOwnerFilters(req.user, ['bk.owner_admin_id', 'u.owner_admin_id']);
    if (status) { where.push('f.status = ?'); params.push(String(status).toUpperCase()); }
    if (user_id) { where.push('f.user_id = ?'); params.push(user_id); }
    if (ownerFilter.clause) {
      where.push(ownerFilter.clause);
      params.push(...ownerFilter.params);
    }
    const whereClause = where.length ? `WHERE ${where.join(' AND ')}` : '';

    const [[count]] = await pool.query(
      `SELECT COUNT(*) AS total
       FROM fines f
       LEFT JOIN users u ON u.id = f.user_id
       LEFT JOIN borrowings b ON b.id = f.borrowing_id
       LEFT JOIN book_copies bc ON bc.id = b.copy_id
       LEFT JOIN books bk ON bk.id = bc.book_id
       ${whereClause}`,
      params
    );

    const [rows] = await pool.query(
      `SELECT f.*, u.first_name, u.last_name, u.customer_id, u.email, bk.title, bc.copy_code,
              COALESCE(p.paid, 0) AS amount_paid,
              -- A WAIVED fine is written off, not owed: it must not read as a
              -- balance the member still has to pay.
              CASE WHEN f.status = 'WAIVED' THEN 0
                   ELSE GREATEST(f.amount - COALESCE(p.paid, 0), 0) END AS balance
       FROM fines f
       LEFT JOIN users u ON u.id = f.user_id
       LEFT JOIN borrowings b ON b.id = f.borrowing_id
       LEFT JOIN book_copies bc ON bc.id = b.copy_id
       LEFT JOIN books bk ON bk.id = bc.book_id
       LEFT JOIN (
         SELECT fine_id, SUM(amount) AS paid FROM payments
         WHERE status = 'COMPLETED' GROUP BY fine_id
       ) p ON p.fine_id = f.id
       ${whereClause}
       ORDER BY f.created_at DESC LIMIT ? OFFSET ?`,
      [...params, parseInt(limit), offset]
    );

    res.json({ success: true, data: rows, pagination: { total: count?.total || 0 } });
  } catch (err) {
    console.error('List fines error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// Get my fines
exports.myFines = async (req, res) => {
  try {
    const userId = req.user.id;
    const [rows] = await pool.query(
      `SELECT f.*, bk.title, bc.copy_code,
              COALESCE(p.paid, 0) AS amount_paid,
              CASE WHEN f.status = 'WAIVED' THEN 0
                   ELSE GREATEST(f.amount - COALESCE(p.paid, 0), 0) END AS balance
       FROM fines f
       LEFT JOIN borrowings b ON b.id = f.borrowing_id
       LEFT JOIN book_copies bc ON bc.id = b.copy_id
       LEFT JOIN books bk ON bk.id = bc.book_id
       LEFT JOIN (
         SELECT fine_id, SUM(amount) AS paid FROM payments
         WHERE status = 'COMPLETED' GROUP BY fine_id
       ) p ON p.fine_id = f.id
       WHERE f.user_id = ?
       ORDER BY f.created_at DESC`, [userId]
    );

    // `outstanding` counts PARTIAL as still owed and subtracts what has been paid,
    // so it is the figure a member is actually responsible for right now.
    const [totalRows] = await pool.query(
      `SELECT f.currency_code,
        COALESCE(SUM(f.amount),0) AS total,
        COALESCE(SUM(CASE WHEN f.status = 'WAIVED' THEN 0 ELSE COALESCE(p.paid, 0) END),0) AS paid,
        COALESCE(SUM(CASE WHEN f.status IN ('UNPAID','PARTIAL')
                          THEN GREATEST(f.amount - COALESCE(p.paid, 0), 0) ELSE 0 END),0) AS unpaid
       FROM fines f
       LEFT JOIN (
         SELECT fine_id, SUM(amount) AS paid FROM payments
         WHERE status = 'COMPLETED' GROUP BY fine_id
       ) p ON p.fine_id = f.id
       WHERE f.user_id = ? GROUP BY f.currency_code`, [userId]
    );
    const totals = totalRows.reduce((result, row) => {
      result[row.currency_code || 'RWF'] = {
        total: parseFloat(row.total || 0),
        paid: parseFloat(row.paid || 0),
        unpaid: parseFloat(row.unpaid || 0)
      };
      return result;
    }, {});
    const balance = await getOutstandingBalance(userId);

    res.json({ success: true, data: rows, totals, outstanding: balance.total, outstanding_by_currency: balance.byCurrency });
  } catch (err) {
    console.error('My fines error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// Pay a fine — in full or in part.
//
// A fine is a debt, so recording a charge never settles it. Only money recorded
// here moves the status, and the new status is DERIVED from how much has been
// collected against the fine so far:
//
//   part of it   -> PARTIAL
//   all of it    -> PAID
//
// Previously any payment flipped the whole fine to PAID, which quietly forgave
// whatever was left owing. Overpaying is also refused: it would otherwise leave
// the fine reading PAID with no record of where the surplus went.
exports.payFine = async (req, res) => {
  try {
    const { fine_id } = req.params;
    const { amount, method = 'CASH', reference } = req.body;

    const ownerFilter = adminOwnerFilters(req.user, ['bk.owner_admin_id', 'u.owner_admin_id']);
    const [fineRows] = await pool.query(
      `SELECT f.* FROM fines f
       JOIN users u ON u.id = f.user_id
       LEFT JOIN borrowings b ON b.id = f.borrowing_id
       LEFT JOIN book_copies bc ON bc.id = b.copy_id
       LEFT JOIN books bk ON bk.id = bc.book_id
       WHERE f.id = ? ${ownerFilter.clause ? `AND ${ownerFilter.clause}` : ''}`,
      [fine_id, ...ownerFilter.params]
    );
    if (fineRows.length === 0) return res.status(404).json({ success: false, message: 'Fine not found' });
    const fine = fineRows[0];

    if (fine.status === 'PAID') return res.status(400).json({ success: false, message: 'Fine already paid' });
    if (fine.status === 'WAIVED') {
      return res.status(400).json({ success: false, message: 'This fine has been waived and cannot be paid.' });
    }

    const validMethods = ['CASH', 'MOBILE_MONEY', 'BANK_TRANSFER'];
    if (!validMethods.includes(String(method).toUpperCase())) {
      return res.status(400).json({ success: false, message: 'Method must be CASH, MOBILE_MONEY, or BANK_TRANSFER' });
    }

    // What is still owed: the charge less everything already collected.
    const [[paidSoFar]] = await pool.query(
      `SELECT COALESCE(SUM(amount), 0) AS paid FROM payments WHERE fine_id = ? AND status = 'COMPLETED'`,
      [fine.id]
    );
    const due = parseFloat(fine.amount || 0);
    const alreadyPaid = parseFloat(paidSoFar?.paid || 0);
    const outstanding = Math.round((due - alreadyPaid) * 100) / 100;

    if (outstanding <= 0) {
      return res.status(400).json({ success: false, message: 'This fine has nothing left to pay.' });
    }

    // No amount means "settle it in full"; otherwise it must be a real amount
    // that does not exceed the balance.
    const paying = normalisePaymentAmount(amount, { max: outstanding });
    if (Number.isNaN(paying)) {
      return res.status(400).json({
        success: false,
        message: amount === undefined || amount === null || amount === ''
          ? 'Enter a payment amount.'
          : `Enter an amount above 0 and no more than the ${formatAmount(outstanding, fine.currency_code || 'RWF')} still owed.`
      });
    }
    const payAmount = paying === null ? outstanding : paying;

    // Record the payment first — it is the source of truth for what was paid.
    await pool.query(
      `INSERT INTO payments (user_id, fine_id, amount, method, reference, status, recorded_by)
       VALUES (?, ?, ?, ?, ?, 'COMPLETED', ?)`,
      [fine.user_id, fine.id, payAmount, String(method).toUpperCase(), reference || null, req.user.id]
    );

    // Now derive the status from the money actually recorded.
    const newStatus = resolvePaymentStatus(due, alreadyPaid + payAmount, fine.status);
    await pool.query(`UPDATE fines SET status = ?, updated_at = NOW() WHERE id = ?`, [newStatus, fine_id]);

    const stillOwed = Math.max(0, Math.round((due - (alreadyPaid + payAmount)) * 100) / 100);

    // Refresh user block status
    await updateUserBlockStatus(fine.user_id);

    // A compensation charge tells the member their money was received. This is a
    // SEPARATE saved notification, so the original "compensation required"
    // notice stays exactly as it was and the two together form the full record.
    const paymentNotice = await notifyCompensationPayment({
      fineId: fine.id,
      userId: fine.user_id,
      paidNow: payAmount,
      method: String(method).toUpperCase(),
      balance: stillOwed,
      status: newStatus
    });

    await pool.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'FINE_PAID', 'FINE', ?, ?)`,
      [req.user.id, fine_id, JSON.stringify({
        amount: payAmount,
        method: String(method).toUpperCase(),
        previous_status: fine.status,
        new_status: newStatus,
        still_owed: stillOwed
      })]
    );

    res.json({
      success: true,
      message: newStatus === 'PAID'
        ? `Fine paid in full (${formatAmount(payAmount, fine.currency_code || 'RWF')}).`
        : `Payment of ${formatAmount(payAmount, fine.currency_code || 'RWF')} recorded. ${formatAmount(stillOwed, fine.currency_code || 'RWF')} still owed.`,
      payment: {
        fine_id: fine.id,
        amount: payAmount,
        method: String(method).toUpperCase(),
        status: newStatus,
        amount_paid: Math.round((alreadyPaid + payAmount) * 100) / 100,
        balance: stillOwed,
        currency_code: fine.currency_code || 'RWF'
      }
    });
  } catch (err) {
    console.error('Pay fine error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// Pay all my unpaid fines (bulk)
exports.payAllMyFines = async (req, res) => {
  try {
    const { method = 'CASH', reference } = req.body;
    const userId = req.user.id;

    // Settle every outstanding fine in one go (member-facing).
    //
    // Includes PARTIAL fines and charges only what is LEFT on each, so settling
    // "everything" never pays the same money twice.
    const [fines] = await pool.query(
      `SELECT f.id, f.amount, f.currency_code, f.status,
              COALESCE((SELECT SUM(p.amount) FROM payments p
                        WHERE p.fine_id = f.id AND p.status = 'COMPLETED'), 0) AS paid
       FROM fines f
       WHERE f.user_id = ? AND f.status IN ('UNPAID','PARTIAL')`, [userId]
    );

    const balances = fines
      .map((f) => ({
        id: f.id,
        currencyCode: f.currency_code || 'RWF',
        due: parseFloat(f.amount || 0),
        alreadyPaid: parseFloat(f.paid || 0),
        balance: Math.max(0, Math.round((parseFloat(f.amount || 0) - parseFloat(f.paid || 0)) * 100) / 100)
      }))
      .filter((f) => f.balance > 0);

    if (balances.length === 0) {
      return res.status(400).json({ success: false, message: 'No outstanding fines' });
    }

    const totalByCurrency = balances.reduce((totals, fine) => {
      totals[fine.currencyCode] = (totals[fine.currencyCode] || 0) + fine.balance;
      return totals;
    }, {});

    // One payment row per fine, so each fine's own history stays accurate.
    for (const f of balances) {
      await pool.query(
        `INSERT INTO payments (user_id, fine_id, amount, method, reference, status, recorded_by)
         VALUES (?, ?, ?, ?, ?, 'COMPLETED', ?)`,
        [userId, f.id, f.balance, String(method).toUpperCase(), reference || null, userId]
      );
      const newStatus = resolvePaymentStatus(f.due, f.alreadyPaid + f.balance, 'UNPAID');
      await pool.query(
        `UPDATE fines SET status = ?, updated_at = NOW() WHERE id = ?`, [newStatus, f.id]
      );
      // A compensation charge settled this way still gets its confirmation, so
      // paying "everything" never leaves a member without the notice that their
      // debt is closed.
      await notifyCompensationPayment({
        fineId: f.id,
        userId,
        paidNow: f.balance,
        method: String(method).toUpperCase(),
        balance: 0,
        status: newStatus
      });
    }

    await updateUserBlockStatus(userId);

    await pool.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'BULK_FINE_PAID', 'FINE', NULL, ?)`,
      [userId, `Paid ${balances.length} outstanding fine(s): ${formatCurrencyTotals(totalByCurrency)}`]
    );

    res.json({ success: true, message: `Paid ${balances.length} fine(s) (${formatCurrencyTotals(totalByCurrency)})` });
  } catch (err) {
    console.error('Pay all fines error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// Waive a fine (librarian)
exports.waiveFine = async (req, res) => {
  try {
    const { fine_id } = req.params;
    const { reason } = req.body;

    const ownerFilter = adminOwnerFilters(req.user, ['bk.owner_admin_id', 'u.owner_admin_id']);
    const [fineRows] = await pool.query(
      `SELECT f.* FROM fines f
       JOIN users u ON u.id = f.user_id
       LEFT JOIN borrowings b ON b.id = f.borrowing_id
       LEFT JOIN book_copies bc ON bc.id = b.copy_id
       LEFT JOIN books bk ON bk.id = bc.book_id
       WHERE f.id = ? ${ownerFilter.clause ? `AND ${ownerFilter.clause}` : ''}`,
      [fine_id, ...ownerFilter.params]
    );
    if (fineRows.length === 0) return res.status(404).json({ success: false, message: 'Fine not found' });
    if (fineRows[0].status === 'PAID') return res.status(400).json({ success: false, message: 'Fine already paid' });

    await pool.query(`UPDATE fines SET status = 'WAIVED', updated_at = NOW() WHERE id = ?`, [fine_id]);
    await updateUserBlockStatus(fineRows[0].user_id);

    await pool.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'FINE_WAIVED', 'FINE', ?, ?)`,
      [req.user.id, fine_id, reason || 'No reason given']
    );

    // A written-off compensation tells the member they now owe nothing. Their
    // original notice stays in place — this is an addition to the record.
    await notifyCompensationWaived({
      fineId: fineRows[0].id,
      userId: fineRows[0].user_id,
      reason,
      status: 'WAIVED'
    });

    res.json({ success: true, message: 'Fine waived' });
  } catch (err) {
    console.error('Waive fine error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// Payment history
exports.listPayments = async (req, res) => {
  try {
    const parsedPage = parseInt(req.query.page, 10);
    const page = Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1;
    const parsedLimit = parseInt(req.query.limit, 10);
    const limit = Number.isFinite(parsedLimit) ? Math.min(Math.max(parsedLimit, 1), 100) : 100;
    const offset = (page - 1) * limit;
    const ownerFilter = adminOwnerFilters(req.user, ['bk.owner_admin_id', 'u.owner_admin_id']);
    const joins = `
       FROM payments p
       LEFT JOIN users u ON u.id = p.user_id
       LEFT JOIN fines f ON f.id = p.fine_id
       LEFT JOIN borrowings b ON b.id = f.borrowing_id
       LEFT JOIN book_copies bc ON bc.id = b.copy_id
       LEFT JOIN books bk ON bk.id = bc.book_id`;
    const whereClause = ownerFilter.clause ? `WHERE ${ownerFilter.clause}` : '';
    const [[count]] = await pool.query(
      `SELECT COUNT(*) AS total ${joins} ${whereClause}`,
      ownerFilter.params
    );
    const [rows] = await pool.query(
      `SELECT p.*, f.currency_code, u.first_name, u.last_name, u.customer_id
       ${joins}
       ${whereClause}
       ORDER BY p.paid_at DESC, p.id DESC LIMIT ? OFFSET ?`,
      [...ownerFilter.params, limit, offset]
    );
    res.json({ success: true, data: rows, pagination: { total: count?.total || 0, page, limit } });
  } catch (err) {
    console.error('List payments error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// Get fine settings
//
// Reports the live policy rather than a flat amount. Damage and loss are not
// fixed sums — they are percentages of the one value configured on each book,
// so the percentages are what belongs here. (This used to report DAMAGE_RATE /
// LOSS_RATE, which fineUtils has never exported, so both keys silently came back
// undefined and the endpoint claimed the library had no damage or loss rate.)
exports.getSettings = (req, res) => {
  res.json({
    success: true,
    daily_rate: DAILY_RATE,
    block_threshold: BLOCK_THRESHOLD,
    overdue_days_threshold: OVERDUE_DAYS_THRESHOLD,
    // Percent of the book's configured value charged for each condition.
    damage_rate: CONDITIONS.DAMAGED.percent,
    loss_rate: CONDITIONS.LOST.percent,
    conditions: CONDITIONS
  });
};
