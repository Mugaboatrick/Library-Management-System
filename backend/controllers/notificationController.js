const { pool } = require('../config/db');

// The Notification Center's data layer.
//
// Every notification in the library is written and read through this module, so
// this file is what guarantees a member only ever sees their own messages and
// that "saved" really means saved in the database rather than in the browser.
//
// Two ideas carry most of the weight:
//
//  1. A notification is a PERMANENT record. Nothing here deletes one because a
//     charge was paid or because it was read. Reopening the centre months later,
//     after signing out and back in, returns exactly the same history.
//
//  2. A compensation notification does not store a frozen copy of the amount
//     owed. It stores the charge's id, and the read queries render the CURRENT
//     state. So one message stays correct as money is recorded against it
//     instead of needing to be rewritten (and possibly lost) each time.

// Columns a member is allowed to see and change on their own notifications.
const SELECT_FIELDS = `
  n.id, n.user_id, n.type, n.title, n.message, n.data,
  n.fine_id, n.is_read, n.is_bookmarked, n.created_at, n.updated_at
`;

/**
 * Attach live charge state to the notifications that are about a charge.
 *
 * A compensation message keeps pointing at its fine for its whole life. Reading
 * it a year later must still tell the member what they owe (nothing, if it was
 * paid), so the numbers are resolved here rather than baked into `message` when
 * the message was first written.
 *
 * Missing fine, deleted charge, or one that was waived all resolve to something
 * honest rather than an error: the notification is still returned, just with a
 * note explaining why there is no live figure.
 */
async function attachChargeState(rows) {
  const withCharges = rows.filter((r) => r.fine_id);
  if (withCharges.length === 0) return rows;

  const [fines] = await pool.query(
    `SELECT f.id, f.fine_type, f.amount, f.currency_code, f.status, f.days_overdue, f.created_at,
            bk.title AS book_title, bc.copy_code
     FROM fines f
     LEFT JOIN borrowings bo ON bo.id = f.borrowing_id
     LEFT JOIN book_copies bc ON bc.id = bo.copy_id
     LEFT JOIN books bk ON bk.id = bc.book_id
     WHERE f.id IN (?)`,
    [withCharges.map((r) => r.fine_id)]
  );

  const [paidRows] = await pool.query(
    `SELECT fine_id, SUM(amount) AS paid, MAX(paid_at) AS last_paid_at
     FROM payments WHERE fine_id IN (?) AND status = 'COMPLETED'
     GROUP BY fine_id`,
    [withCharges.map((r) => r.fine_id)]
  );

  const fineById = new Map(fines.map((f) => [f.id, f]));
  const paidById = new Map(paidRows.map((p) => [p.fine_id, p]));

  return rows.map((r) => {
    if (!r.fine_id) return { ...r, charge: null };

    const fine = fineById.get(r.fine_id);
    if (!fine) {
      // The charge was deleted. The message survives; it just cannot show a
      // balance any more, and says so rather than showing a stale one.
      return {
        ...r,
        charge: {
          available: false,
          reason: 'This charge is no longer on file. Please contact the library if you believe this is wrong.'
        }
      };
    }

    const amount = parseFloat(fine.amount || 0);
    const paid = parseFloat(paidById.get(fine.id)?.paid || 0);
    const balance = fine.status === 'WAIVED' ? 0 : Math.max(0, Math.round((amount - paid) * 100) / 100);

    return {
      ...r,
      charge: {
        available: true,
        id: fine.id,
        type: fine.fine_type,
        book_title: fine.book_title,
        copy_code: fine.copy_code,
        amount,
        currency_code: fine.currency_code || 'RWF',
        paid,
        balance,
        status: fine.status,
        paid_out: balance <= 0 || fine.status === 'WAIVED',
        waived: fine.status === 'WAIVED',
        recorded_at: fine.created_at,
        last_payment_at: paidById.get(fine.id)?.last_paid_at || null
      }
    };
  });
}

// List the signed-in user's notifications.
//
// Every filter is ANDed onto `user_id = req.user.id`, so a caller can only ever
// reach their own rows no matter what they put in the query string.
async function getMyNotifications(req, res) {
  try {
    const userId = req.user.id;
    const { search, status, bookmarked, type } = req.query;
    const parsedPage = parseInt(req.query.page, 10);
    const page = Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1;
    const parsedLimit = parseInt(req.query.limit, 10);
    const limit = Number.isFinite(parsedLimit) ? Math.min(Math.max(parsedLimit, 1), 500) : 100;
    const offset = (page - 1) * limit;

    let where = 'n.user_id = ?';
    const params = [userId];

    if (search) {
      where += ' AND (n.title LIKE ? OR n.message LIKE ? OR n.type LIKE ?)';
      const s = `%${search}%`;
      params.push(s, s, s);
    }
    if (status === 'unread') where += ' AND n.is_read = 0';
    else if (status === 'read') where += ' AND n.is_read = 1';
    if (bookmarked === 'true' || bookmarked === true) where += ' AND n.is_bookmarked = 1';
    if (type) { where += ' AND n.type = ?'; params.push(String(type).toUpperCase()); }

    const [[count]] = await pool.query(
      `SELECT COUNT(*) AS total FROM notifications n WHERE ${where}`,
      params
    );
    const [rows] = await pool.query(
      `SELECT ${SELECT_FIELDS}
       FROM notifications n
       WHERE ${where}
       ORDER BY n.created_at DESC, n.id DESC
       LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );

    const data = await attachChargeState(rows);

    const [[unreadRow]] = await pool.query(
      'SELECT COUNT(*) AS unread FROM notifications WHERE user_id = ? AND is_read = 0',
      [userId]
    );
    const [[bookmarkRow]] = await pool.query(
      'SELECT COUNT(*) AS saved FROM notifications WHERE user_id = ? AND is_bookmarked = 1',
      [userId]
    );

    res.json({
      success: true,
      data,
      unread: unreadRow?.unread || 0,
      bookmarked: bookmarkRow?.saved || 0,
      pagination: { total: count?.total || 0, page, limit }
    });
  } catch (err) {
    console.error('Get notifications error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
}

// One notification, for opening it later.
//
// Scoped by user_id in the WHERE clause: another member's notification id simply
// does not match, and the caller gets a 404 rather than a hint that it exists.
async function getNotification(req, res) {
  try {
    const [rows] = await pool.query(
      `SELECT ${SELECT_FIELDS}
       FROM notifications n
       WHERE n.id = ? AND n.user_id = ?`,
      [req.params.id, req.user.id]
    );
    if (rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Notification not found' });
    }
    const [data] = await attachChargeState(rows);
    res.json({ success: true, data });
  } catch (err) {
    console.error('Get notification error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
}

// Mark one notification as read
async function markRead(req, res) {
  try {
    await pool.query(
      'UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?',
      [req.params.id, req.user.id]
    );
    res.json({ success: true, message: 'Notification marked as read' });
  } catch (err) {
    console.error('Mark notification read error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
}

// Put it back to unread. Reading and un-reading are both allowed: a member may
// want to flag something they still need to deal with.
async function markUnread(req, res) {
  try {
    await pool.query(
      'UPDATE notifications SET is_read = 0 WHERE id = ? AND user_id = ?',
      [req.params.id, req.user.id]
    );
    res.json({ success: true, message: 'Notification marked as unread' });
  } catch (err) {
    console.error('Mark notification unread error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
}

// Mark all notifications as read
async function markAllRead(req, res) {
  try {
    const [r] = await pool.query(
      'UPDATE notifications SET is_read = 1 WHERE user_id = ? AND is_read = 0',
      [req.user.id]
    );
    res.json({ success: true, message: 'All notifications marked as read', updated: r.affectedRows });
  } catch (err) {
    console.error('Mark all notifications read error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
}

// Bookmark / un-bookmark ("save this one for later").
async function toggleBookmark(req, res) {
  try {
    const bookmarked = req.body?.bookmarked === undefined
      ? null
      : Boolean(req.body.bookmarked);

    let next;
    if (bookmarked === null) {
      // No preference given: flip whatever it currently is.
      const [rows] = await pool.query(
        'SELECT is_bookmarked FROM notifications WHERE id = ? AND user_id = ?',
        [req.params.id, req.user.id]
      );
      if (rows.length === 0) {
        return res.status(404).json({ success: false, message: 'Notification not found' });
      }
      next = rows[0].is_bookmarked ? 0 : 1;
    } else {
      next = bookmarked ? 1 : 0;
    }

    await pool.query(
      'UPDATE notifications SET is_bookmarked = ? WHERE id = ? AND user_id = ?',
      [next, req.params.id, req.user.id]
    );

    res.json({
      success: true,
      is_bookmarked: Boolean(next),
      message: next ? 'Notification saved' : 'Notification removed from saved'
    });
  } catch (err) {
    console.error('Toggle bookmark error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
}

/**
 * Helper used by other controllers (cron, borrow, fine, message) to persist a
 * notification and optionally push it live.
 *
 * Every notification in the system is written here, so this stays the single
 * insert path.
 *
 * `dedupeKey` makes the write AT MOST ONCE per event, e.g.
 *
 *   dedupeKey: `COMPENSATION:${fineId}`
 *   dedupeKey: `REMINDER:${borrowingId}`
 *
 * The check and the insert are ONE statement against a unique index, so a page
 * refresh, a repeated job run, or the same event being processed twice can never
 * produce a second copy. When a key is already present the function returns null
 * and emits no socket event, so the borrower is neither shown nor messaged
 * twice.
 *
 * A key may carry a suffix for a genuinely separate later event, such as
 * `COMPENSATION:57:PAID` — the first message is kept untouched and the payment
 * confirmation is its own record.
 *
 * `fineId` links the notification to a charge so the centre can render that
 * charge's current balance whenever the message is read.
 *
 * Returns the new notification id, or null if nothing was written.
 */
async function createNotification({
  userId, type, title, message, data, emitEvent, payload, dedupeKey, fineId
}) {
  try {
    const store = { ...(data || {}), ...(dedupeKey ? { dedupe_key: dedupeKey } : {}) };
    let result;

    if (dedupeKey) {
      const [deduped] = await pool.query(
        `INSERT INTO notifications (user_id, type, title, message, data, fine_id)
         SELECT ?, ?, ?, ?, ?, ?
         FROM DUAL
         WHERE NOT EXISTS (SELECT 1 FROM notifications WHERE dedupe_key = ?)`,
        [userId, type, title, message, JSON.stringify(store), fineId || null, dedupeKey]
      );
      // 0 affected rows means this event has already been notified about.
      if (deduped.affectedRows === 0) return null;
      result = deduped;
    } else {
      [result] = await pool.query(
        `INSERT INTO notifications (user_id, type, title, message, data, fine_id)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [userId, type, title, message, JSON.stringify(store), fineId || null]
      );
    }

    if (emitEvent) {
      const { emitToUser } = require('../utils/socket');
      emitToUser(userId, emitEvent, payload || { title, message });
    }

    // Dual delivery: the in-system record is already saved above, so email is
    // attempted afterwards and can never undo it. Send asynchronously so a
    // slow or unavailable SMTP server cannot block borrowing/return actions.
    const notificationId = result.insertId || null;
    if (notificationId) {
      const { sendNotificationEmail } = require('../utils/emailService');
      sendNotificationEmail({ userId, notificationId, title, message }).catch((err) => {
        console.error('[notification] Email delivery failed:', err?.message || err);
      });
    }

    return notificationId;
  } catch (err) {
    console.error('Create notification error:', err);
    return null;
  }
}

module.exports = {
  getMyNotifications,
  getNotification,
  markRead,
  markUnread,
  markAllRead,
  toggleBookmark,
  createNotification,
  attachChargeState
};