import React from 'react';

// One place for the shared deadline language of the system.
//
// The backend is the authority: every loan comes back from the API with
// `days_left`, `current_overdue_days` and `overdue_fine` already computed on the
// database clock. These helpers read those values and only fall back to a local
// calendar-day count if a response predates that, so the desk and the borrower
// always see the same number the fine is actually calculated from.

/** Whole calendar days to the deadline. Negative = already overdue. */
export function daysLeft(loan) {
  if (Number.isFinite(Number(loan?.days_left))) return Number(loan.days_left);
  if (!loan?.due_date) return null;
  const due = new Date(loan.due_date); due.setHours(0, 0, 0, 0);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  return Math.round((due - today) / 86400000);
}

/** Days already missed on an active loan. A returned loan misses nothing. */
export function daysOverdue(loan) {
  if (loan?.status === 'RETURNED') return 0;
  const d = daysLeft(loan);
  if (d === null) return 0;
  return d < 0 ? Math.abs(d) : Number(loan?.current_overdue_days || 0);
}

/** Has this loan passed its deadline and not come back? */
export function isOverdueLoan(loan) {
  if (loan?.status === 'RETURNED') return false;
  return loan?.status === 'OVERDUE' || (daysLeft(loan) ?? 1) < 0;
}

/** Outstanding overdue fine in RWF. A settled fine reports 0. */
export function outstandingFine(loan) {
  return Number(loan?.overdue_fine || 0);
}

/** Due today or tomorrow — the window the reminder is for. */
export function isDueSoon(loan) {
  const d = daysLeft(loan);
  return d !== null && d >= 0 && d <= 3;
}

/** Short status text + its colour, used across the desk and member views. */
export function deadlineLabel(loan) {
  const d = daysLeft(loan);
  if (d === null) return { text: 'No due date', tone: 'text-gray-500' };
  if (d < 0) {
    const n = Math.abs(d);
    return { text: `${n} day${n === 1 ? '' : 's'} overdue`, tone: 'text-red-600' };
  }
  if (d === 0) return { text: 'Due today', tone: 'text-amber-600' };
  if (d === 1) return { text: 'Due tomorrow', tone: 'text-amber-600' };
  if (d <= 3) return { text: `Due in ${d} days`, tone: 'text-amber-600' };
  return { text: `${d} days left`, tone: 'text-gray-500' };
}

/** "Mon, 3 Nov 2026" */
export function formatDueDate(value) {
  if (!value) return 'No due date';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return 'No due date';
  return d.toLocaleDateString('en-GB', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
}

/** "3 Nov 2026" — borrowed-on style, no weekday. */
export function formatShortDate(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-GB', { month: 'short', day: 'numeric', year: 'numeric' });
}

/**
 * The outstanding overdue fine, as a pill. Renders nothing when there is
 * nothing owed, and distinguishes a fine that is settled from one that is not
 * so a member never sees a red "owed" badge for money they have already paid.
 */
export function FineBadge({ loan, className = '' }) {
  const amount = outstandingFine(loan);
  if (!amount) return null;
  const settled = loan?.overdue_fine_status === 'PAID' || loan?.overdue_fine_status === 'WAIVED';
  const days = daysOverdue(loan);
  return (
    <span
      title={settled
        ? 'This fine has been settled'
        : `${days} day${days === 1 ? '' : 's'} overdue — ${amount} RWF owed`}
      className={`px-2 py-0.5 rounded-full text-2xs font-bold whitespace-nowrap shrink-0 ${
        settled ? 'bg-gray-100 text-gray-600' : 'bg-red-100 text-red-700'
      } ${className}`}
    >
      {settled ? 'Fine settled' : `${amount} RWF fine`}
    </span>
  );
}

/**
 * One loan's deadline, fine and borrowing period as a single compact block.
 *
 * `tone` drives the urgency colour; a book due tomorrow is deliberately louder
 * than one due in a fortnight, because that is the reminder the member gets.
 */
export function LoanDeadline({ loan, showPeriod = true, className = '' }) {
  const label = deadlineLabel(loan);
  const over = isOverdueLoan(loan);
  const fine = outstandingFine(loan);
  const days = daysOverdue(loan);

  return (
    <div className={`text-xs ${className}`}>
      <p className="text-gray-500">
        Borrowed {formatShortDate(loan?.borrow_date)}
        {showPeriod && loan?.loan_days ? ` · ${loan.loan_days}-day period` : ''}
      </p>
      <p className="mt-0.5 text-gray-500">
        Due <span className="font-medium text-gray-700">{formatDueDate(loan?.due_date)}</span>
        {' · '}
        <span className={`font-semibold ${label.tone}`}>{label.text}</span>
      </p>
      {over && (
        <p className="mt-0.5 text-red-600 font-semibold">
          {days} overdue day{days === 1 ? '' : 's'}
          {fine > 0 && <> · {fine} RWF owed</>}
        </p>
      )}
    </div>
  );
}

export default LoanDeadline;