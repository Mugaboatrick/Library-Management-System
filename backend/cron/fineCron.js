const cron = require('node-cron');
const { pool } = require('../config/db');
const {
  overdueDetail,
  upsertOverdueFine,
  updateUserBlockStatus,
  DAILY_RATE,
  REMINDER_LEAD_DAYS
} = require('../utils/fineUtils');
const { createNotification } = require('../controllers/notificationController');

// ---------------------------------------------------------------------------
// Return reminders — one the day before the deadline
// ---------------------------------------------------------------------------
//
// This is a BACKEND job on purpose. A reminder is only worth sending if it
// arrives whether or not the borrower happens to be looking at the app, so it
// cannot be driven by a page being open. The job writes to the notifications
// table like every other notification in the system: a member who is offline
// finds it waiting in their notification list next time they sign in, and a
// member who is online also receives it live over the socket.

// Friendly wording for the borrowed item — a digital loan is not a paper book.
function itemEmoji(copyCode) {
  return String(copyCode || '').toUpperCase().startsWith('EBK') ? '🖥️' : '📗';
}

function longDate(value) {
  return new Date(value).toLocaleDateString('en-GB', {
    weekday: 'long', month: 'long', day: 'numeric', year: 'numeric'
  });
}

/**
 * Insert a reminder unless this loan already has one.
 *
 * The once-per-loan guarantee lives in createNotification's atomic
 * INSERT ... WHERE NOT EXISTS against the unique `dedupe_key` index, so a
 * repeated job run cannot produce a second reminder. It returns null when the
 * loan was already reminded about.
 */
async function insertReminderOnce(loan) {
  const dedupeKey = `REMINDER:${loan.id}`;
  return createNotification({
    userId: loan.user_id,
    type: 'REMINDER',
    title: 'Book Return Reminder',
    message: `${itemEmoji(loan.copy_code)} "${loan.title}" is due tomorrow, `
      + `${longDate(loan.due_date)}. Please return it on time to avoid overdue fines.`,
    data: {
      borrowing_id: loan.id,
      book_id: loan.book_id,
      copy_code: loan.copy_code,
      title: loan.title,
      due_date: loan.due_date
    },
    emitEvent: 'borrow_due_reminder',
    payload: {
      borrowing_id: loan.id,
      title: loan.title,
      copy_code: loan.copy_code,
      due_date: loan.due_date
    },
    dedupeKey
  });
}

async function sendDueDateReminders() {
  try {
    // Loans whose deadline is exactly REMINDER_LEAD_DAYS calendar days away and
    // that are still BORROWED. A loan already marked OVERDUE is past its
    // deadline, so the reminder would be wrong for it.
    const [loans] = await pool.query(
      `SELECT b.id, b.user_id, b.due_date, bc.copy_code, bc.book_id, bk.title
       FROM borrowings b
       JOIN book_copies bc ON bc.id = b.copy_id
       JOIN books bk ON bk.id = bc.book_id
       WHERE b.status = 'BORROWED'
         AND DATEDIFF(DATE(b.due_date), CURDATE()) = ?`,
      [REMINDER_LEAD_DAYS]
    );

    if (loans.length === 0) {
      console.log(`[cron] ${new Date().toISOString()} - No loans due tomorrow, no reminders to send`);
      return { scanned: 0, sent: 0 };
    }

    let sent = 0;
    for (const loan of loans) {
      // insertReminderOnce returns null when this loan already has a reminder,
      // which is what makes re-running this job a no-op rather than a flood.
      const insertId = await insertReminderOnce(loan);
      if (insertId !== null) sent += 1;
    }

    console.log(
      `[cron] ${new Date().toISOString()} - Due-tomorrow reminders: `
      + `${sent} sent for ${loans.length} loan(s)`
    );
    return { scanned: loans.length, sent };
  } catch (err) {
    console.error('[cron] Due date reminder error:', err.message);
    return { scanned: 0, sent: 0 };
  }
}

// ---------------------------------------------------------------------------
// Overdue detection and fines
// ---------------------------------------------------------------------------

/**
 * Mark late loans OVERDUE and keep their fine up to date.
 *
 * Both the overdue test and the day count come from DATEDIFF on the database
 * clock, so this job, the return handler and the desk can never disagree about
 * whether a book is late.
 */
async function calculateDailyFines() {
  try {
    // Loans still out whose deadline calendar date has passed. Comparing DATE()
    // rather than the raw datetime is what makes a book due yesterday count,
    // and a book due today not.
    const [loans] = await pool.query(
      `SELECT b.id, b.user_id, b.due_date, bc.copy_code, bc.book_id, bk.title
       FROM borrowings b
       JOIN book_copies bc ON bc.id = b.copy_id
       JOIN books bk ON bk.id = bc.book_id
       WHERE b.status IN ('BORROWED','OVERDUE')
         AND DATEDIFF(CURDATE(), DATE(b.due_date)) > 0`
    );

    if (loans.length === 0) {
      console.log(`[cron] ${new Date().toISOString()} - No overdue loans to process`);
      return { processed: 0, notified: 0 };
    }

    const overdueUserIds = new Set();
    let notified = 0;

    for (const loan of loans) {
      const { daysOverdue, amount } = await overdueDetail(loan.due_date);
      if (daysOverdue <= 0) continue;

      // Mark borrowing as OVERDUE
      await pool.query(
        `UPDATE borrowings SET status = 'OVERDUE' WHERE id = ?`,
        [loan.id]
      );

      // One overdue fine row per loan: this job updates it in place rather than
      // charging again, so running it repeatedly is safe. A fine that has
      // already been PAID or WAIVED is left alone.
      const fine = await upsertOverdueFine(loan.id, loan.user_id, daysOverdue, amount);

      overdueUserIds.add(loan.user_id);

      // Tell the borrower the book is now late, but only on the day it first
      // goes overdue. Checking the fine row distinguishes "just created" from
      // "already existed and was merely updated".
      if (fine.created) {
        notified += 1;
        await createNotification({
          userId: loan.user_id,
          type: 'OVERDUE',
          title: 'Book overdue — please return it',
          message: `${itemEmoji(loan.copy_code)} "${loan.title}" was due on ${new Date(loan.due_date).toLocaleDateString()} (${daysOverdue} day${daysOverdue > 1 ? 's' : ''} overdue). Please return it to the library as soon as possible.`,
          data: {
            borrowing_id: loan.id,
            book_id: loan.book_id,
            copy_code: loan.copy_code,
            title: loan.title,
            days_overdue: daysOverdue,
            fine: amount,
            due_date: loan.due_date
          },
          emitEvent: 'borrow_overdue',
          payload: {
            borrowing_id: loan.id,
            title: loan.title,
            copy_code: loan.copy_code,
            days_overdue: daysOverdue,
            fine: amount,
            due_date: loan.due_date
          }
        });
      }
    }

    // Update blocked status for affected users
    for (const userId of overdueUserIds) {
      await updateUserBlockStatus(userId);
    }

    await pool.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (NULL, 'CRON_FINE_CALC', 'SYSTEM', NULL, ?)`,
      [JSON.stringify({ processed: loans.length, users: overdueUserIds.size, daily_rate: DAILY_RATE })]
    );

    console.log(
      `[cron] ${new Date().toISOString()} - Processed ${loans.length} overdue loans, `
      + `${overdueUserIds.size} users`
    );
    return { processed: loans.length, notified };
  } catch (err) {
    console.error('[cron] Fine calculation error:', err.message, '\n', err.stack);
    return { processed: 0, notified: 0 };
  }
}

// ---------------------------------------------------------------------------
// Scheduling
// ---------------------------------------------------------------------------

function startCronJobs() {
  // Both sweeps run in the same daily tick. At 00:00 a loan due "tomorrow" is
  // exactly one day out, which is the point at which the reminder is useful.
  cron.schedule('0 0 * * *', async () => {
    await sendDueDateReminders();
    await calculateDailyFines();
  });

  // Catch-up on start-up. If the machine was off (or the server was down) at
  // midnight, the daily tick never happened and those reminders would be lost.
  // Both jobs are idempotent, so running them again on a normal start-up adds
  // nothing and simply covers the missed window.
  setTimeout(async () => {
    await sendDueDateReminders();
    await calculateDailyFines();
  }, 5000);

  console.log('✔ Cron jobs scheduled (daily reminders + fine calculation at 00:00)');
}

module.exports = {
  startCronJobs,
  calculateDailyFines,
  sendDueDateReminders
};