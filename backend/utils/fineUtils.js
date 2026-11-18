const { pool } = require('../config/db');

// Official lost / damaged book charge.
//
// The charge is derived from the BOOK RECORD ONLY — never from anything the
// browser sent. The librarian sets a replacement value when the book is
// registered; at return time this module turns that stored value into the
// amount actually charged.
//
// Policy (library-defined, configurable through the environment):
//   LOST            -> the full official replacement value (100%)
//   DAMAGED         -> DAMAGE_CHARGE_PERCENT% of the official value
//
// Both are percentages of the ONE configured value on the book, so no amount
// is ever hardcoded anywhere in the system.
//
// A book with no replacement value has no official charge. The desk must not
// invent one: the caller is told to configure it and the charge is refused.

const DAILY_RATE = parseFloat(process.env.DAILY_FINE_RATE) || 100;
const BLOCK_THRESHOLD = parseFloat(process.env.FINE_BLOCK_THRESHOLD) || 5000;
const OVERDUE_DAYS_THRESHOLD = parseInt(process.env.OVERDUE_DAYS_THRESHOLD) || 30;

const DAMAGE_CHARGE_PERCENT = 50;

const SEVERE_DAMAGE_CHARGE_PERCENT = 100;

// The condition values the desk may record at a return, and what each one does.
// Kept as one table so the UI, the API and the charge calculation cannot drift
// apart — every caller reads its percentages from here. `short` is the name used
// inside a sentence, so messages never read like a raw status code.
const CONDITIONS = {
  GOOD: { label: 'Good / No Damage — no fine', short: 'in good condition', chargeType: null, percent: 0, rank: 0 },
  FAIR: { label: 'Fair — minor wear, no fine', short: 'in fair condition', chargeType: null, percent: 0, rank: 1 },
  DAMAGED: {
    label: 'Damaged — charge from the book\'s official value',
    short: 'damaged',
    chargeType: 'DAMAGE',
    percent: DAMAGE_CHARGE_PERCENT,
    rank: 2
  },
  SEVERELY_DAMAGED: {
    label: 'Severely Damaged — charge the full official value',
    short: 'severely damaged',
    chargeType: 'SEVERE_DAMAGE',
    percent: SEVERE_DAMAGE_CHARGE_PERCENT,
    rank: 3
  },
  NEEDS_REPAIR: {
    label: 'Needs Repair — no fine',
    short: 'needs repair',
    chargeType: null,
    percent: 0,
    rank: 4
  },
  LOST: { label: 'Lost — charge the full official value', short: 'lost', chargeType: 'LOSS', percent: 100, rank: 5 }
};

// How many days before the deadline a "return reminder" notification is sent.
const REMINDER_LEAD_DAYS = 1;

// Sanity bounds for a librarian-chosen borrowing period. The desk needs room
// to set an unusually long loan, but a typo must never be allowed to turn a
// 14-day loan into a 14-year one.
const MIN_LOAN_DAYS = 1;
const MAX_LOAN_DAYS = 365;

// ---------------------------------------------------------------------------
// Date handling
// ---------------------------------------------------------------------------
// Overdue days are counted in whole CALENDAR days, never in elapsed hours.
// A book due today is not overdue until tomorrow, whether it comes back at
// 08:00 or 20:00 — otherwise a late-morning return could be billed a day for
// a few hours, and the same loan would look overdue at one hour past the due
// time but not the next morning.
//
// Because that judgement belongs to the DATABASE's clock (its time zone is the
// only one all three callers — the daily job, the return handler and the desk —
// agree on), overdue days are counted with SQL DATEDIFF rather than in
// JavaScript. `borrowings.due_date` is stored in the database's own local time,
// so the two date columns are directly comparable without any timezone guess.

/**
 * Build a MySQL DATETIME literal for a JS Date in the database's own local
 * time. The mysql2 driver would otherwise coerce the value using the machine's
 * zone, which silently shifts the deadline by hours.
 */
function sqlDateTime(date) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`
    + ` ${p(date.getHours())}:${p(date.getMinutes())}:${p(date.getSeconds())}`;
}

/**
 * Whole calendar days from now until the deadline.
 *
 * POSITIVE means the deadline is still ahead, ZERO means it is due today, and
 * NEGATIVE means the date has passed. The direction matters: it is the same
 * convention the browser uses, so `days_left` needs no flipping anywhere.
 *
 * @param {string|Date} dueDate  borrowings.due_date
 * @param {Date}        [asOf]   defaults to now
 */
async function calendarDaysUntilDue(dueDate, asOf = new Date()) {
  if (!dueDate) return 0;
  // DATEDIFF(a, b) is a - b in days, so the deadline goes first.
  const [[row]] = await pool.query(
    `SELECT DATEDIFF(DATE(?), DATE(?)) AS days`,
    [dueDate, sqlDateTime(asOf)]
  );
  const days = parseInt(row?.days, 10);
  return Number.isFinite(days) ? days : 0;
}

/** Is this loan's calendar date past its deadline? */
async function isOverdueDate(dueDate, asOf = new Date()) {
  return (await calendarDaysUntilDue(dueDate, asOf)) < 0;
}

/**
 * Overdue days for an ACTIVE loan, and the matching fine.
 *
 * @param {string|Date} dueDate   borrowings.due_date
 * @param {Date}        [asOf]    defaults to now
 * @returns {Promise<{daysOverdue:number, amount:number}>}
 */
async function overdueDetail(dueDate, asOf = new Date()) {
  const daysUntilDue = await calendarDaysUntilDue(dueDate, asOf);
  if (daysUntilDue >= 0) return { daysOverdue: 0, amount: 0 };
  const daysOverdue = -daysUntilDue;
  return { daysOverdue, amount: Math.round(daysOverdue * DAILY_RATE * 100) / 100 };
}

// ---------------------------------------------------------------------------
// Fines
// ---------------------------------------------------------------------------

/**
 * Create or update the single overdue fine belonging to a loan.
 *
 * There is exactly one overdue fine row per loan (UNIQUE on
 * (borrowing_id, fine_type)), so this is idempotent: the daily job and the
 * return handler both call it, and running either twice produces the same row
 * with the same amount rather than a second charge. An existing PAID or WAIVED
 * fine is left completely alone — once money has been collected or the library
 * has written it off, a later recalculation must not resurrect the debt.
 *
 * The row is always written with status UNPAID. Calculating a fine is not
 * paying it; only the payments flow may mark it PAID.
 */
async function upsertOverdueFine(borrowingId, userId, daysOverdue, amount, db = pool) {
  if (!(daysOverdue > 0) || !(amount > 0)) return { fineId: null, created: false, skipped: false };

  const [existing] = await db.query(
    `SELECT id, status FROM fines WHERE borrowing_id = ? AND fine_type = 'OVERDUE' LIMIT 1`,
    [borrowingId]
  );

  if (existing.length === 0) {
    const [ins] = await db.query(
      `INSERT INTO fines (user_id, borrowing_id, amount, fine_type, days_overdue, status)
       VALUES (?, ?, ?, 'OVERDUE', ?, 'UNPAID')`,
      [userId, borrowingId, amount, daysOverdue]
    );
    return { fineId: ins.insertId, created: true, skipped: false };
  }

  // Already settled — never re-charge a fine that has been paid or waived.
  if (existing[0].status !== 'UNPAID') {
    return { fineId: existing[0].id, created: false, skipped: true };
  }

  await db.query(
    `UPDATE fines SET amount = ?, days_overdue = ? WHERE id = ?`,
    [amount, daysOverdue, existing[0].id]
  );
  return { fineId: existing[0].id, created: false, skipped: false };
}

// Normalise a stored price into a usable positive number, or null.
// Anything missing, non-numeric, zero or negative has no official value.
function officialReplacementValue(price) {
  if (price === null || price === undefined || price === '') return null;
  const value = parseFloat(price);
  if (!Number.isFinite(value) || value <= 0) return null;
  return Math.round(value * 100) / 100;
}

/**
 * Compute the official charge for a returned copy.
 *
 * Driven by the CONDITIONS table, so a new condition cannot be added to the UI
 * without the charge logic knowing about it.
 *
 * @param {string} condition  a key of CONDITIONS; anything else means no charge
 * @param {*} bookPrice      books.price for the returned book — the only input
 *                           that may influence the amount
 * @returns {{ charge:number, replacementValue:number|null, type:string|null,
 *             percent:number, requiresPayment:boolean, reason?:string,
 *             blocked?:boolean }}
 *   blocked:true means there is no official value on file and the desk must
 *   configure one before this return can be completed.
 *   type is the fines.fine_type to record, kept separate from OVERDUE so a
 *   damage compensation and a late-return fine never merge into one figure.
 */
function calculateOfficialCharge(condition, bookPrice, currencyCode = 'RWF') {
  const type = String(condition || '').toUpperCase();
  const rule = CONDITIONS[type];
  const replacementValue = officialReplacementValue(bookPrice);

  // A good book, or no assessment at all, costs the member nothing.
  if (!rule || !rule.chargeType) {
    return {
      charge: 0,
      replacementValue,
      type: null,
      percent: 0,
      requiresPayment: false,
      currencyCode
    };
  }

  if (replacementValue === null) {
    return {
      charge: 0,
      replacementValue: null,
      type: rule.chargeType,
      percent: rule.percent,
      requiresPayment: true,
      blocked: true,
      currencyCode,
      reason:
        `No official replacement value is set for this book, so there is no ${ruleLabel(type)} `
        + 'compensation to apply. Set the book\'s replacement value in Book Details, then complete this return.'
    };
  }

  // Guard against a bad policy producing a nonsensical charge.
  const charge = Math.round(replacementValue * (rule.percent / 100) * 100) / 100;

  if (!Number.isFinite(charge) || charge < 0) {
    return {
      charge: 0,
      replacementValue,
      type: rule.chargeType,
      percent: rule.percent,
      requiresPayment: true,
      blocked: true,
      currencyCode,
      reason: 'The stored replacement value produced an invalid charge. Please verify the book price.'
    };
  }

  // A zero-charge outcome (a free book, or a 0% policy) is still legitimate,
  // but it is never the result of a missing value — replacementValue is
  // guaranteed above.
  return {
    charge,
    replacementValue,
    type: rule.chargeType,
    percent: rule.percent,
    requiresPayment: charge > 0,
    currencyCode
  };
}

// A human name for the condition, used in messages the librarian reads.
function ruleLabel(condition) {
  const type = String(condition || '').toUpperCase();
  switch (type) {
    case 'LOST': return 'loss';
    case 'DAMAGED': return 'damage';
    case 'SEVERELY_DAMAGED': return 'severe damage';
    default: return 'damage';
  }
}

// ---------------------------------------------------------------------------
// Payment status
// ---------------------------------------------------------------------------
// A fine is never "paid" because it was calculated. Money only moves the status
// when a payment is actually recorded against it, and the status is derived
// from how much has been collected rather than set by hand:
//
//   nothing collected        -> UNPAID
//   some, but not all        -> PARTIAL
//   the whole amount         -> PAID
//
// WAIVED is a decision, not a payment, so it is passed through untouched.

/**
 * Work out the correct status for a fine from the payments recorded against it.
 *
 * @param {number|string} fineAmount
 * @param {number|string} paidAmount  sum of COMPLETED payments
 * @param {string} currentStatus      the status the fine has now
 * @returns {'UNPAID'|'PARTIAL'|'PAID'|'WAIVED'}
 */
function resolvePaymentStatus(fineAmount, paidAmount, currentStatus = 'UNPAID') {
  if (currentStatus === 'WAIVED') return 'WAIVED';

  const due = Math.round(parseFloat(fineAmount || 0) * 100) / 100;
  const paid = Math.round(parseFloat(paidAmount || 0) * 100) / 100;

  if (paid <= 0) return 'UNPAID';
  if (paid + 0.005 < due) return 'PARTIAL';
  return 'PAID';
}

/**
 * Round money to 2dp the same way everywhere, and reject anything that is not a
 * usable amount. Guards the payment endpoint against 0, negatives and NaN.
 */
function normalisePaymentAmount(value, { max } = {}) {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return NaN;
  if (n <= 0) return NaN;
  if (max !== undefined && n - max > 0.005) return NaN;
  return Math.round(n * 100) / 100;
}

// Maximum number of books any member may have on loan at one time.
//
// The library rule is one ceiling for every borrowing role: a member may hold
// at most 30 unreturned books. The limit is deliberately NOT varied by role —
// the server enforces the same number for students, teachers and guests, and
// the borrowing UI reads it from GET /users/limits rather than keeping a copy.
const BORROW_LIMIT = 30;

function getBorrowLimit(role) {
  switch (String(role).toUpperCase()) {
    case 'STUDENT':
    case 'TEACHER':
    case 'GUEST':
      return BORROW_LIMIT;
    default:
      // Librarians and unknown roles are not borrowers.
      return 0;
  }
}

// The library's default borrowing period, used whenever the desk does not
// choose one. Kept here so the constant has a single definition.
const DEFAULT_LOAN_DAYS = 14;

/**
 * Resolve the loan period the librarian asked for.
 *
 * `due_days` and an explicit `due_date` are reconciled here rather than in the
 * controller, so issuing a book, adjusting a deadline and the approval flow all
 * apply exactly the same rules:
 *
 *   - an explicit due date wins over a period, but only if it falls after today
 *     (a deadline in the past would make the book overdue the moment it is
 *     issued, and would let a typo hand out an instant fine);
 *   - a period must be a whole number of days inside [1, 365];
 *   - anything missing or malformed falls back to the library default.
 *
 * @param {*} dueDays    requested period in days, or undefined
 * @param {*} dueDate    requested deadline, or undefined
 * @param {number} [now] injectable clock, for tests
 * @returns {{ ok:boolean, dueDate?:Date, loanDays?:number, error?:string }}
 */
function resolveLoanPeriod(dueDays, dueDate, now = new Date()) {
  const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const today = startOfDay(now);

  if (dueDate) {
    const chosen = new Date(dueDate);
    if (!Number.isFinite(chosen.getTime())) {
      return { ok: false, error: 'The return date is not a valid date.' };
    }
    // Compare whole days: a deadline later today is still a valid deadline.
    if (startOfDay(chosen) <= today) {
      return { ok: false, error: 'The return date must be after today.' };
    }
    const loanDays = Math.round((startOfDay(chosen) - startOfDay(now)) / 86400000);
    return {
      ok: true,
      dueDate: chosen,
      loanDays: Math.min(Math.max(loanDays, MIN_LOAN_DAYS), MAX_LOAN_DAYS)
    };
  }

  if (dueDays !== undefined && dueDays !== null && dueDays !== '') {
    const days = Number(dueDays);
    if (!Number.isInteger(days)) {
      return { ok: false, error: 'The borrowing period must be a whole number of days.' };
    }
    if (days < MIN_LOAN_DAYS || days > MAX_LOAN_DAYS) {
      return {
        ok: false,
        error: `The borrowing period must be between ${MIN_LOAN_DAYS} and ${MAX_LOAN_DAYS} days.`
      };
    }
    const chosen = new Date(now);
    chosen.setDate(chosen.getDate() + days);
    return { ok: true, dueDate: chosen, loanDays: days };
  }

  const chosen = new Date(now);
  chosen.setDate(chosen.getDate() + DEFAULT_LOAN_DAYS);
  return { ok: true, dueDate: chosen, loanDays: DEFAULT_LOAN_DAYS };
}

// Pure calendar-day difference (no clock involved).
function calendarDaysBetween(dueDate, asOf) {
  if (!dueDate) return 0;
  const due = new Date(dueDate);
  const as = new Date(asOf);
  if (!Number.isFinite(due.getTime()) || !Number.isFinite(as.getTime())) return 0;
  const utcDue = Date.UTC(due.getFullYear(), due.getMonth(), due.getDate());
  const utcAs = Date.UTC(as.getFullYear(), as.getMonth(), as.getDate());
  return Math.round((utcAs - utcDue) / 86400000);
}

/**
 * Fine for a loan at a given moment.
 *
 * The immediate, clock-local view of a loan — used when the desk needs a number
 * without a query. It follows the same CALENDAR-day rule as
 * {@link overdueDetail}: a loan is only late once its calendar date has passed.
 *
 * @param {*} borrowDate  accepted for call compatibility; the deadline is what
 *                        decides a fine, never the borrow date
 * @param {string|Date} dueDate
 * @param {Date} [returnDate] defaults to now
 */
function calculateFine(borrowDate, dueDate, returnDate = new Date()) {
  const daysOverdue = calendarDaysBetween(dueDate, returnDate);
  if (daysOverdue <= 0) return { amount: 0, daysOverdue: 0 };
  return { amount: Math.round(daysOverdue * DAILY_RATE * 100) / 100, daysOverdue };
}

/**
 * What a member still owes across every unsettled fine.
 *
 * This is the single definition of "outstanding money" for the whole system,
 * and every caller that needs to ask "does this member owe anything?" uses it.
 *
 * Two things it gets right that a plain SUM(amount) would not:
 *   - a PARTIALLY paid fine is still outstanding, so PARTIAL counts alongside
 *     UNPAID; leaving PARTIAL out would let someone pay down a large fine and
 *     then borrow as if it were clear;
 *   - it sums what is LEFT, not the original charge, so a member who has paid
 *     half is not treated as though they still owe the whole amount.
 *
 * WAIVED fines are excluded entirely — written off, not owed.
 */
async function getOutstandingBalance(userId) {
  const [rows] = await pool.query(
    `SELECT f.currency_code,
            COALESCE(SUM(GREATEST(f.amount - COALESCE(p.paid, 0), 0)), 0) AS total,
            COUNT(*) AS open_fines
     FROM fines f
     LEFT JOIN (
       SELECT fine_id, SUM(amount) AS paid FROM payments
       WHERE status = 'COMPLETED' GROUP BY fine_id
     ) p ON p.fine_id = f.id
     WHERE f.user_id = ? AND f.status IN ('UNPAID','PARTIAL')
     GROUP BY f.currency_code`,
    [userId]
  );
  const byCurrency = rows.reduce((totals, row) => {
    totals[row.currency_code || 'RWF'] = Math.round(parseFloat(row.total || 0) * 100) / 100;
    return totals;
  }, {});
  const total = byCurrency.RWF || 0;
  const openFines = rows.reduce((sum, row) => sum + parseInt(row.open_fines || 0, 10), 0);
  return {
    total,
    byCurrency,
    hasOutstanding: Object.values(byCurrency).some((amount) => amount > 0),
    openFines
  };
}

function formatCurrencyTotals(totals = {}) {
  const entries = Object.entries(totals)
    .filter(([, amount]) => Number(amount) > 0)
    .map(([currencyCode, amount]) => {
      const value = Number(amount).toLocaleString('en-US', {
        minimumFractionDigits: currencyCode === 'USD' ? 2 : 0,
        maximumFractionDigits: 2
      });
      return currencyCode === 'USD' ? `$${value} USD` : `${value} ${currencyCode}`;
    });
  return entries.join(' + ') || '0 RWF';
}

const COMPENSATION_BLOCK_REASON = 'Lost or severely damaged book compensation outstanding';

async function hasUnpaidCompensation(userId) {
  const [[row]] = await pool.query(
    `SELECT COUNT(*) AS c FROM fines
     WHERE user_id = ? AND fine_type IN ('LOSS', 'SEVERE_DAMAGE')
       AND status IN ('UNPAID', 'PARTIAL')`,
    [userId]
  );
  return (row?.c || 0) > 0;
}

async function notifyUser(userId, type, title, message) {
  try {
    await pool.query(
      `INSERT INTO notifications (user_id, type, title, message) VALUES (?, ?, ?, ?)`,
      [userId, type, title, message]
    );
  } catch (e) {
    console.error('notifyUser error:', e.message);
  }
}

// Check and update user blocked status based on total unpaid fines OR overdue days
async function updateUserBlockStatus(userId) {
  const { total } = await getOutstandingBalance(userId);

  // Check overdue days on active borrows
  const [[overdueCheck]] = await pool.query(
    `SELECT COUNT(*) AS overdue_count FROM borrowings
     WHERE user_id = ? AND status IN ('BORROWED','OVERDUE')
     AND due_date < DATE_SUB(NOW(), INTERVAL ? DAY)`,
    [userId, OVERDUE_DAYS_THRESHOLD]
  );

  const hasOverdueExceeded = (overdueCheck?.overdue_count || 0) > 0;
  const compensationUnpaid = await hasUnpaidCompensation(userId);

  if (total >= BLOCK_THRESHOLD || hasOverdueExceeded || compensationUnpaid) {
    const reason = compensationUnpaid
      ? COMPENSATION_BLOCK_REASON
      : (hasOverdueExceeded
        ? `Overdue items exceed ${OVERDUE_DAYS_THRESHOLD} days`
        : `Outstanding fines exceeded threshold (${BLOCK_THRESHOLD} RWF)`);
    await pool.query(
      `UPDATE users SET status = 'BLOCKED', blocked_reason = ?
       WHERE id = ? AND status != 'BLOCKED'`,
      [reason, userId]
    );
    // Notify on newly imposed compensation-based restriction.
    if (reason === COMPENSATION_BLOCK_REASON && compensationUnpaid) {
      const [[was]] = await pool.query(`SELECT status, blocked_reason FROM users WHERE id = ?`, [userId]);
      if (was?.status !== 'BLOCKED' || was?.blocked_reason !== COMPENSATION_BLOCK_REASON) {
        await notifyUser(
          userId,
          'LIBRARY_ACCESS_RESTRICTED',
          'Library Access Restricted',
          'You cannot borrow physical books or read e-books online because a book associated with your account has been reported lost or severely damaged. Please settle the required compensation with the librarian to restore your access.'
        );
      }
    }
    return { blocked: true, total, compensationUnpaid };
  }

  // Settled: restore access. Only lift a block that THIS function applied,
  // so an account blocked for any other reason stays blocked.
  const [[wasBlocked]] = await pool.query(
    `SELECT status, blocked_reason FROM users WHERE id = ?`, [userId]
  );
  const fineBlockReasons = [
    `Outstanding fines exceeded threshold (${BLOCK_THRESHOLD} RWF)`,
    `Overdue items exceed ${OVERDUE_DAYS_THRESHOLD} days`,
    COMPENSATION_BLOCK_REASON
  ];
  if (wasBlocked?.status === 'BLOCKED' && fineBlockReasons.includes(wasBlocked.blocked_reason) && !compensationUnpaid) {
    // Only unblock for comp reason when no compensation still unpaid. For
    // other auto reasons, existing behavior stands, but a compensation debt
    // still outstanding keeps the block in place.
    const restoreForComp = wasBlocked?.blocked_reason === COMPENSATION_BLOCK_REASON && !compensationUnpaid;
    if (restoreForComp) {
      await notifyUser(
        userId,
        'LIBRARY_ACCESS_RESTORED',
        'Library Access Restored',
        'Your library access has been restored. The outstanding compensation for the lost or severely damaged book has been paid and confirmed. You can borrow books and read e-books again.'
      );
    }
    await pool.query(
      `UPDATE users SET status = 'ACTIVE', blocked_reason = NULL WHERE id = ?`,
      [userId]
    );
  }

  return { blocked: total >= BLOCK_THRESHOLD || hasOverdueExceeded || compensationUnpaid, total, compensationUnpaid };
}

// Get detailed blocking information for a user
async function getBlockDetails(userId) {
  // Check if user is blocked
  const [[user]] = await pool.query(
    `SELECT id, status, blocked_reason FROM users WHERE id = ?`,
    [userId]
  );
  if (!user || user.status !== 'BLOCKED') {
    return { blocked: false, reason: null, details: null };
  }

  // Get all unpaid fines with payment details
  const [fines] = await pool.query(
    `SELECT f.id, f.amount, f.fine_type, f.days_overdue, f.status,
            bk.title AS book_title, bc.copy_code, bk.price AS book_price,
            bk.currency_code AS book_currency_code, f.currency_code,
            COALESCE(SUM(CASE WHEN p.status = 'COMPLETED' THEN p.amount ELSE 0 END), 0) AS paid_amount
     FROM fines f
     LEFT JOIN borrowings b ON b.id = f.borrowing_id
     LEFT JOIN book_copies bc ON bc.id = b.copy_id
     LEFT JOIN books bk ON bk.id = bc.book_id
     LEFT JOIN payments p ON p.fine_id = f.id
     WHERE f.user_id = ? AND f.status IN ('UNPAID', 'PARTIAL')
     GROUP BY f.id, f.amount, f.fine_type, f.days_overdue, f.status,
              bk.title, bc.copy_code, bk.price, bk.currency_code, f.currency_code
     ORDER BY f.created_at DESC`,
    [userId]
  );

  const outstandingBalance = await getOutstandingBalance(userId);

  // Categorize fines
  const compensationFines = fines.filter(f => f.fine_type === 'LOSS' || f.fine_type === 'SEVERE_DAMAGE');
  const overdueFines = fines.filter(f => f.fine_type === 'OVERDUE');
  const damageFines = fines.filter(f => f.fine_type === 'DAMAGE');

  // Build detailed explanation
  let details = {
    reason: user.blocked_reason,
    totalOutstanding: outstandingBalance.total,
    totalOutstandingByCurrency: outstandingBalance.byCurrency,
    fines: [],
    compensationItems: [],
    overdueItems: [],
    damageItems: [],
    actionRequired: ''
  };

  // Process compensation fines (LOSS, SEVERE_DAMAGE)
  for (const fine of compensationFines) {
    const outstanding = Math.max(0, parseFloat(fine.amount) - parseFloat(fine.paid_amount || 0));
    details.compensationItems.push({
      fineId: fine.id,
      type: fine.fine_type === 'LOSS' ? 'Lost Book' : 'Severely Damaged Book',
      bookTitle: fine.book_title || fine.title || 'Unknown Book',
      copyCode: fine.copy_code || 'N/A',
      officialValue: fine.book_price ? parseFloat(fine.book_price) : null,
      currencyCode: fine.currency_code || fine.book_currency_code || 'RWF',
      requiredCompensation: parseFloat(fine.amount),
      amountPaid: parseFloat(fine.paid_amount || 0),
      outstandingBalance: outstanding,
      fineType: fine.fine_type,
      status: fine.status
    });
  }

  // Process overdue fines
  for (const fine of overdueFines) {
    const outstanding = Math.max(0, parseFloat(fine.amount) - parseFloat(fine.paid_amount || 0));
    details.overdueItems.push({
      fineId: fine.id,
      bookTitle: fine.book_title || fine.title || 'Unknown Book',
      copyCode: fine.copy_code || 'N/A',
      daysOverdue: fine.days_overdue,
      amount: parseFloat(fine.amount),
      currencyCode: fine.currency_code || 'RWF',
      amountPaid: parseFloat(fine.paid_amount || 0),
      outstandingBalance: outstanding,
      status: fine.status
    });
  }

  // Process damage fines
  for (const fine of damageFines) {
    const outstanding = Math.max(0, parseFloat(fine.amount) - parseFloat(fine.paid_amount || 0));
    details.damageItems.push({
      fineId: fine.id,
      bookTitle: fine.book_title || fine.title || 'Unknown Book',
      copyCode: fine.copy_code || 'N/A',
      amount: parseFloat(fine.amount),
      currencyCode: fine.currency_code || 'RWF',
      amountPaid: parseFloat(fine.paid_amount || 0),
      outstandingBalance: outstanding,
      status: fine.status
    });
  }

  // Build action required message
  if (details.compensationItems.length > 0) {
    details.actionRequired = 'Please settle your outstanding compensation payments with the librarian to restore your borrowing privileges.';
  } else if (details.overdueItems.length > 0) {
    details.actionRequired = 'Please return overdue books and pay any outstanding late-return fines to restore your borrowing privileges.';
  } else if (details.damageItems.length > 0) {
    details.actionRequired = 'Please pay outstanding damage compensation to restore your borrowing privileges.';
  } else {
    details.actionRequired = 'Please contact the librarian for assistance.';
  }

  return { blocked: true, reason: user.blocked_reason, details };
}

module.exports = {
  BORROW_LIMIT,
  getBorrowLimit,
  resolveLoanPeriod,
  calculateFine,
  calculateOfficialCharge,
  ruleLabel,
  resolvePaymentStatus,
  normalisePaymentAmount,
  officialReplacementValue,
  calendarDaysUntilDue,
  isOverdueDate,
  overdueDetail,
  upsertOverdueFine,
  sqlDateTime,
  updateUserBlockStatus,
  getOutstandingBalance,
  formatCurrencyTotals,
  getBlockDetails,
  CONDITIONS,
  DAILY_RATE,
  BLOCK_THRESHOLD,
  DAMAGE_CHARGE_PERCENT,
  SEVERE_DAMAGE_CHARGE_PERCENT,
  OVERDUE_DAYS_THRESHOLD,
  REMINDER_LEAD_DAYS,
  DEFAULT_LOAN_DAYS,
  MIN_LOAN_DAYS,
  MAX_LOAN_DAYS
};