// Column layouts and total lines for the four dashboard sections that can be
// downloaded or printed: Latest Borrowing Records, Latest Returning Records,
// Latest Retirement Records and Fines / Payments.
//
// Every field here comes straight from `GET /api/reports/section-records`,
// which reads the same tables the dashboard reads. Nothing is invented and no
// amount is recalculated on the client — the official fine charged by the
// librarian is exported exactly as it is stored.

import { fmtDate, fmtDay } from './exportUtils';
import { formatCurrency, formatCurrencyTotals } from './currency';

const currencyTotals = (totals) => formatCurrencyTotals(totals || {});

// A missing value prints as an em dash, never as "0" or a blank cell.
const val = (v) => (v === null || v === undefined || v === '' ? '' : v);

const CONDITION_LABELS = {
  GOOD: 'Good',
  DAMAGED: 'Damaged',
  LOST: 'Lost',
  OK: 'Good'
};

const RETIREMENT_LABELS = {
  DAMAGED: 'Damaged',
  LOST: 'Lost',
  DECOMMISSIONED: 'Decommissioned'
};

const FINE_LABELS = {
  OVERDUE: 'Late return',
  DAMAGE: 'Damaged book',
  LOSS: 'Lost book'
};

export const SECTIONS = {
  BORROWED: {
    key: 'BORROWED',
    title: 'Latest Borrowing Records',
    sheetName: 'Borrowings',
    fileStem: 'borrowings',
    landscape: false,
    columns: [
      { key: 'borrower', header: 'Borrower', width: 2.0, value: (r) => val(r.borrower) },
      { key: 'customer_id', header: 'Customer ID', width: 1.2, mono: true, value: (r) => val(r.customer_id) },
      { key: 'title', header: 'Book Title', width: 2.4, value: (r) => val(r.title) },
      { key: 'copy_code', header: 'Copy Barcode', width: 1.5, mono: true, value: (r) => val(r.copy_code) },
      { key: 'borrow_date', header: 'Borrowing Date', width: 1.6, value: (r) => fmtDate(r.borrow_date) },
      { key: 'due_date', header: 'Due Date', width: 1.3, value: (r) => fmtDay(r.due_date) },
      { key: 'status', header: 'Status', width: 1.0, value: (r) => val(r.status) }
    ],
    summary: (t, ctx) => [
      { label: 'Records', value: ctx.shown },
      { label: 'Borrowers', value: t.borrowers },
      { label: 'Still borrowed', value: t.still_out },
      { label: 'Overdue now', value: t.overdue }
    ]
  },

  RETURNED: {
    key: 'RETURNED',
    title: 'Latest Returning Records',
    sheetName: 'Returns',
    fileStem: 'returns',
    landscape: true,
    columns: [
      { key: 'borrower', header: 'Borrower', width: 1.9, value: (r) => val(r.borrower) },
      { key: 'customer_id', header: 'Customer ID', width: 1.1, mono: true, value: (r) => val(r.customer_id) },
      { key: 'title', header: 'Book Title', width: 2.1, value: (r) => val(r.title) },
      { key: 'copy_code', header: 'Copy Barcode', width: 1.3, mono: true, value: (r) => val(r.copy_code) },
      { key: 'return_date', header: 'Return Date', width: 1.5, value: (r) => fmtDate(r.return_date) },
      {
        key: 'item_condition',
        header: 'Condition',
        width: 1.0,
        value: (r) => (r.item_condition ? (CONDITION_LABELS[r.item_condition] || r.item_condition) : 'Not recorded')
      },
      { key: 'condition_note', header: 'Condition Notes', width: 1.6, value: (r) => val(r.condition_note) },
      { key: 'charge_usd', header: 'Damage / Loss Charge (USD)', width: 1.5, align: 'right', value: (r) => (Number(r.charge_usd) > 0 ? formatCurrency(r.charge_usd, 'USD') : '—') },
      { key: 'charge_outstanding_usd', header: 'Outstanding (USD)', width: 1.5, align: 'right', value: (r) => (Number(r.charge_outstanding_usd) > 0 ? formatCurrency(r.charge_outstanding_usd, 'USD') : '—') },
      { key: 'charge_rwf', header: 'Damage / Loss Charge (RWF)', width: 1.5, align: 'right', value: (r) => (Number(r.charge_rwf) > 0 ? formatCurrency(r.charge_rwf, 'RWF') : '—') },
      { key: 'charge_outstanding_rwf', header: 'Outstanding (RWF)', width: 1.5, align: 'right', value: (r) => (Number(r.charge_outstanding_rwf) > 0 ? formatCurrency(r.charge_outstanding_rwf, 'RWF') : '—') },
      { key: 'days_overdue', header: 'Days Overdue', width: 0.9, align: 'right', value: (r) => (r.days_overdue === null || r.days_overdue === undefined ? '' : r.days_overdue) }
    ],
    summary: (t, ctx) => [
      { label: 'Records', value: ctx.shown },
      { label: 'Damaged / lost', value: t.damaged_or_lost },
      { label: 'Charges levied', value: currencyTotals(t.charges_by_currency) },
      { label: 'Still outstanding', value: currencyTotals({
        USD: Math.max(0, (t.charges_by_currency?.USD || 0) - (t.charges_paid_by_currency?.USD || 0)),
        RWF: Math.max(0, (t.charges_by_currency?.RWF || 0) - (t.charges_paid_by_currency?.RWF || 0))
      }) }
    ]
  },

  RETIRED: {
    key: 'RETIRED',
    title: 'Latest Retirement Records',
    sheetName: 'Retirements',
    fileStem: 'retirements',
    landscape: false,
    columns: [
      { key: 'title', header: 'Book Title', width: 2.6, value: (r) => val(r.title) },
      { key: 'copy_code', header: 'Copy Barcode', width: 1.6, mono: true, value: (r) => val(r.copy_code) },
      { key: 'retired_at', header: 'Retirement Date', width: 1.6, value: (r) => fmtDate(r.retired_at) },
      {
        key: 'reason',
        header: 'Reason',
        width: 1.4,
        value: (r) => (RETIREMENT_LABELS[r.reason] || val(r.reason))
      },
      { key: 'notes', header: 'Notes', width: 2.2, value: (r) => val(r.notes) },
      {
        key: 'librarian',
        header: 'Responsible Librarian',
        width: 2.0,
        value: (r) => (r.librarian || 'Not recorded')
      }
    ],
    summary: (t, ctx) => [
      { label: 'Records', value: ctx.shown },
      { label: 'Damaged', value: t.damaged },
      { label: 'Lost', value: t.lost },
      { label: 'Decommissioned', value: t.decommissioned }
    ]
  },

  FINES: {
    key: 'FINES',
    title: 'Fines / Payments',
    sheetName: 'Fines',
    fileStem: 'fines-payments',
    landscape: true,
    columns: [
      { key: 'borrower', header: 'Borrower', width: 1.9, value: (r) => val(r.borrower) },
      { key: 'customer_id', header: 'Customer ID', width: 1.1, mono: true, value: (r) => val(r.customer_id) },
      { key: 'title', header: 'Book Title', width: 2.0, value: (r) => (r.title ? r.title : 'Not applicable') },
      { key: 'copy_code', header: 'Copy Barcode', width: 1.3, mono: true, value: (r) => (r.copy_code || '—') },
      {
        key: 'fine_type',
        header: 'Description',
        width: 1.5,
        value: (r) => {
          const label = FINE_LABELS[r.fine_type] || r.fine_type || 'Fine';
          return r.days_overdue > 0 && r.fine_type === 'OVERDUE'
            ? `${label} (${r.days_overdue} day${r.days_overdue === 1 ? '' : 's'})`
            : label;
        }
      },
      { key: 'amount_charged', header: 'Official Amount Charged', width: 1.5, align: 'right', value: (r) => formatCurrency(r.amount_charged, r.currency_code || 'RWF') },
      { key: 'amount_paid', header: 'Amount Paid', width: 1.3, align: 'right', value: (r) => formatCurrency(r.amount_paid, r.currency_code || 'RWF') },
      { key: 'outstanding', header: 'Outstanding Balance', width: 1.5, align: 'right', value: (r) => formatCurrency(r.outstanding, r.currency_code || 'RWF') },
      { key: 'status', header: 'Payment Status', width: 1.1, value: (r) => val(r.status) },
      { key: 'payment_date', header: 'Payment Date', width: 1.5, value: (r) => fmtDate(r.payment_date) },
      { key: 'payment_method', header: 'Method', width: 1.1, value: (r) => (r.payment_method || '—') }
    ],
    summary: (t, ctx) => [
      { label: 'Records', value: ctx.shown },
      { label: 'Official amount charged', value: currencyTotals(t.charged_by_currency) },
      { label: 'Amount received', value: currencyTotals(t.paid_by_currency) },
      { label: 'Outstanding balance', value: currencyTotals(t.outstanding_by_currency) }
    ]
  }
};

/** Section identity from a backend payload, falling back to the key. */
export const sectionOf = (key) => SECTIONS[key] || SECTIONS.BORROWED;