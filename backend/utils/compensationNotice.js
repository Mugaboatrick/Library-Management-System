// Compensation notices: the message a borrower receives when a librarian
// records a lost or severely damaged book.
//
// This module owns the WORDING of that message, in one place, so every path that
// can produce one — a desk return, a correction to the amount, a payment, a
// write-off — reads the same way and never drifts from what the UI shows.
//
// Everything it states is derived from records the server already holds:
//
//   borrower   users.first_name / last_name  (the account the notice goes to)
//   book       books.title, book_copies.copy_code
//   reason     the condition the librarian selected
//   amount     fines.amount  - the compensation actually recorded
//   date       fines.created_at - when the charge was recorded
//   status     fines.status + the payments recorded against it
//
// Nothing here trusts the browser: the caller passes ids, not amounts.

const BRAND = require('../config/branding');

const REASON_TEXT = {
  SEVERE_DAMAGE: 'Severely Damaged',
  DAMAGE: 'Damaged',
  LOSS: 'Lost'
};

/** "Lost" or "Severely Damaged" — the reason shown to the member. */
function reasonText(fineType) {
  return REASON_TEXT[String(fineType || '').toUpperCase()] || 'Damaged';
}

function longDate(value) {
  const d = value ? new Date(value) : new Date();
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-GB', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
}

function money(n, currencyCode = 'RWF') {
  const value = Math.round((parseFloat(n || 0)) * 100) / 100;
  const text = value.toLocaleString('en-US', {
    minimumFractionDigits: currencyCode === 'USD' ? 2 : 0,
    maximumFractionDigits: 2
  });
  return currencyCode === 'USD' ? `$${text} USD` : `${text} ${currencyCode}`;
}

/** "Unpaid" | "Partially paid" | "Paid" | "Waived" — in the member's words. */
function paymentStatusText(status, balance) {
  const s = String(status || '').toUpperCase();
  if (s === 'PAID' || (balance !== undefined && balance <= 0 && s !== 'UNPAID')) return 'Paid';
  if (s === 'PARTIAL') return 'Partially paid';
  if (s === 'WAIVED') return 'Waived';
  return 'Unpaid';
}

/**
 * The initial "you owe compensation" notice.
 *
 * Carries every fact the library is required to state — who, which book, why,
 * how much, when it was recorded, and where it stands — in a form the member can
 * read on its own without phoning the desk.
 *
 * @returns {{ title:string, message:string, data:object, dedupeKey:string }}
 */
function compensationNotice({ fineId, user, bookTitle, copyCode, fineType, amount, recordedAt, balance, status, currencyCode = 'RWF' }) {
  const reason = reasonText(fineType);
  const chargeAmount = money(amount, currencyCode);
  const owedAmount = money(balance !== undefined ? balance : amount, currencyCode);
  const memberName = [user?.first_name, user?.last_name].filter(Boolean).join(' ').trim() || 'Member';
  const recorded = longDate(recordedAt);
  const paymentStatus = paymentStatusText(status, balance);

  // One paragraph per fact, so the member can see at a glance which line answers
  // which question rather than hunting through a block of prose.
  const message = [
    `Hello ${memberName},`,
    '',
    `Compensation is required for a book you borrowed. The librarian recorded "${bookTitle}"`
    + `${copyCode ? ` (copy ${copyCode})` : ''} as ${reason}.`,
    '',
    `• Book: ${bookTitle}${copyCode ? ` — copy ${copyCode}` : ''}`,
    `• Reason for compensation: ${reason}`,
    `• Compensation amount: ${chargeAmount}`,
    `• Date recorded: ${recorded}`,
    `• Payment status: ${paymentStatus}`
      + (paymentStatus === 'Unpaid' ? ` — ${owedAmount} is still owed` : ''),
    '',
    'This charge was raised for the condition of the book, separately from any late-return '
    + 'fine. It has been recorded as owing and is not yet paid; returning the book does not '
    + 'settle it. Please settle it at the library, and this message stays in your '
    + 'notifications so you can check it at any time.',
    '',
    `Thank you,\n${BRAND.name}`
  ].join('\n');

  return {
    title: `Compensation required: ${reason} book — ${chargeAmount}`,
    message,
    data: {
      reason,
      fine_type: fineType,
      amount: parseFloat(amount || 0),
      currency_code: currencyCode,
      balance: balance !== undefined ? parseFloat(balance) : parseFloat(amount || 0),
      payment_status: paymentStatus,
      recorded_at: recordedAt || null,
      book_title: bookTitle,
      copy_code: copyCode || null,
      borrower_name: memberName
    },
    // One per charge. Re-running the return, refreshing the page or retrying the
    // request all hit the same key and cannot produce a second message.
    dedupeKey: `COMPENSATION:${fineId}`
  };
}

/**
 * Sent when the debt is cleared. A SEPARATE notification rather than an edit of
 * the original: the member keeps the notice that told them what they owed, and
 * gains a dated confirmation that it is settled. Both stay in the history.
 */
function compensationPaidNotice({ fineId, user, bookTitle, amount, paidNow, balance, status, paidAt, method, currencyCode = 'RWF' }) {
  const memberName = [user?.first_name, user?.last_name].filter(Boolean).join(' ').trim() || 'Member';
  const fullySettled = status === 'PAID' || (balance !== undefined && balance <= 0);

  const lines = [
    `Hello ${memberName},`,
    '',
    fullySettled
      ? `Payment received. The compensation charge for "${bookTitle}" has been paid in full.`
      : `Payment received against the compensation charge for "${bookTitle}". A balance is still outstanding.`,
    '',
    `• Amount charged: ${money(amount, currencyCode)}`,
    `• Payment recorded: ${money(paidNow, currencyCode)}${method ? ` by ${method.toLowerCase().replace(/_/g, ' ')}` : ''}`,
    `• Amount still owed: ${fullySettled ? money(0, currencyCode) : money(balance, currencyCode)}`,
    `• Payment status: ${paymentStatusText(status, balance)}`,
    `• Date recorded: ${longDate(paidAt || new Date())}`
  ];

  return {
    title: fullySettled
      ? `Payment confirmed: ${bookTitle}`
      : `Part payment recorded: ${bookTitle}`,
    message: lines.join('\n') + (
      '\n\nThe original compensation notice has been kept in your notifications, so the full '
      + 'record of what was charged and what has been paid is always there.'
    ),
    data: {
      amount: parseFloat(amount || 0),
      currency_code: currencyCode,
      paid_now: parseFloat(paidNow || 0),
      balance: balance !== undefined ? parseFloat(balance) : 0,
      payment_status: paymentStatusText(status, balance),
      book_title: bookTitle,
      borrower_name: memberName,
      method: method || null
    },
    // Keyed on the payment AND the status it produced. Two different payments
    // therefore each get their own confirmation, while a retried submission that
    // would record the same payment and land in the same state cannot post a
    // second one.
    dedupeKey: `COMPENSATION:${fineId}:PAID:${money(paidNow, currencyCode)}:${paymentStatusText(status, balance)}`
  };
}

/** Sent when the librarian writes the charge off. */
function compensationWaivedNotice({ fineId, user, bookTitle, amount, reason, status, currencyCode = 'RWF' }) {
  const memberName = [user?.first_name, user?.last_name].filter(Boolean).join(' ').trim() || 'Member';
  return {
    title: `Compensation waived: ${bookTitle}`,
    message: [
      `Hello ${memberName},`,
      '',
      `The compensation charge for "${bookTitle}" has been written off by the library.`,
      '',
      `• Amount originally charged: ${money(amount, currencyCode)}`,
      `• Amount now owed: ${money(0, currencyCode)}`,
      `• Payment status: ${paymentStatusText(status, 0)}`,
      reason ? `• Reason: ${reason}` : '',
      '',
      'Nothing further is owed for this book. The original notice has been kept in your '
      + 'notifications as part of the record.'
    ].filter(Boolean).join('\n'),
    data: {
      amount: parseFloat(amount || 0),
      currency_code: currencyCode,
      balance: 0,
      payment_status: paymentStatusText(status, 0),
      book_title: bookTitle,
      borrower_name: memberName,
      waived_reason: reason || null
    },
    dedupeKey: `COMPENSATION:${fineId}:WAIVED`
  };
}

/** Sent when the recorded amount is corrected, so the member sees the new figure. */
function compensationAmendedNotice({ fineId, user, bookTitle, previousAmount, amount, reason, status, balance, currencyCode = 'RWF' }) {
  const memberName = [user?.first_name, user?.last_name].filter(Boolean).join(' ').trim() || 'Member';
  return {
    title: `Compensation amount updated: ${bookTitle}`,
    message: [
      `Hello ${memberName},`,
      '',
      `The compensation charge for "${bookTitle}" has been corrected by the library.`,
      '',
      `• Previous amount: ${money(previousAmount, currencyCode)}`,
      `• New amount: ${money(amount, currencyCode)}`,
      `• Amount still owed: ${money(balance !== undefined ? balance : amount, currencyCode)}`,
      `• Payment status: ${paymentStatusText(status, balance)}`,
      reason ? `• Reason: ${reason}` : '',
      '',
      'Any payment already made against this charge has been kept, and only the outstanding '
      + 'balance needs to be settled.'
    ].filter(Boolean).join('\n'),
    data: {
      previous_amount: parseFloat(previousAmount || 0),
      amount: parseFloat(amount || 0),
      currency_code: currencyCode,
      balance: balance !== undefined ? parseFloat(balance) : parseFloat(amount || 0),
      payment_status: paymentStatusText(status, balance),
      book_title: bookTitle,
      borrower_name: memberName,
      amended_reason: reason || null
    },
    // Keyed on the amount, so a correction to the same figure twice does not
    // repeat, but a further genuine correction does.
    dedupeKey: `COMPENSATION:${fineId}:AMENDED:${money(amount, currencyCode)}`
  };
}

/**
 * Every compensation fine type that should raise a notice. LOST and SEVERE_DAMAGE
 * are the two the library charges and follows up on; plain DAMAGE is a repair
 * charge with no compensation follow-up, so it is deliberately absent.
 */
const NOTIFIABLE_TYPES = ['LOSS', 'SEVERE_DAMAGE'];

module.exports = {
  compensationNotice,
  compensationPaidNotice,
  compensationWaivedNotice,
  compensationAmendedNotice,
  reasonText,
  paymentStatusText,
  NOTIFIABLE_TYPES
};