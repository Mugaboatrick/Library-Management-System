import React, { useEffect, useMemo, useState } from 'react';
import AdminLayout from '../../components/layout/AdminLayout';
import Modal from '../../components/common/Modal';
import { fineService, fetchAllPages } from '../../services';
import ExportButtons from '../../components/admin/ExportButtons';
import useSectionExport from '../../hooks/useSectionExport';
import { notifications as toast } from '../../utils/notifications';
import { useNotifications } from '../../context/NotificationContext';
import { formatCurrency, formatCurrencyTotals } from '../../utils/currency';

// UNPAID / PARTIAL / PAID are money states. PARTIAL means some has been
// collected but the balance is still owed, which is why it is styled as
// still-outstanding rather than settled.
const statusColors = {
  UNPAID: 'bg-red-50 text-red-700 ring-1 ring-red-100',
  PARTIAL: 'bg-amber-50 text-amber-700 ring-1 ring-amber-100',
  PAID: 'bg-[#f6fbe7] text-[#3f6115] ring-1 ring-[#8DC640]',
  WAIVED: 'bg-gray-100 text-gray-600 ring-1 ring-gray-100'
};

const statusLabels = {
  UNPAID: 'Unpaid',
  PARTIAL: 'Partially paid',
  PAID: 'Paid',
  WAIVED: 'Waived'
};

// A fine is only ever raised for a late return or a book returned
// damaged / severely damaged / lost — never simply for borrowing a book.
const reasonLabels = {
  OVERDUE: 'Late return',
  DAMAGE: 'Damaged book',
  SEVERE_DAMAGE: 'Severely damaged book',
  LOSS: 'Lost book'
};

const reasonStyles = {
  OVERDUE: 'bg-amber-50 text-amber-700 ring-1 ring-amber-100',
  DAMAGE: 'bg-orange-50 text-orange-700 ring-1 ring-orange-100',
  SEVERE_DAMAGE: 'bg-red-50 text-red-700 ring-1 ring-red-200',
  LOSS: 'bg-red-50 text-red-700 ring-1 ring-red-100'
};

// The charge types a librarian may correct. Plain damage is a repair charge
// with no compensation follow-up, so it is deliberately not included.
const ADJUSTABLE_TYPES = ['SEVERE_DAMAGE', 'LOSS'];

const AdminFines = () => {
  const { confirm } = useNotifications();
  const [fines, setFines] = useState([]);
  const [payments, setPayments] = useState([]);
  const [tab, setTab] = useState('fines');
  const [statusFilter, setStatusFilter] = useState('');
  const [search, setSearch] = useState('');
  const [payModal, setPayModal] = useState(null);
  // Correcting a Lost / Severely Damaged compensation while it is still open.
  const [amendModal, setAmendModal] = useState(null);
  const [amendForm, setAmendForm] = useState({ amount: '', reason: '' });
  const [amending, setAmending] = useState(false);
  const [loading, setLoading] = useState(true);

  // Fines are dated by when they were raised, so "all time" exports everything
  // the librarian has ever charged. The search box and status filter below are
  // the same ones applied to the table, and the export applies them again
  // server-side so it can return every match, not just the loaded page.
  const sectionExport = useSectionExport({
    type: 'FINES',
    from: '1970-01-01',
    to: '2100-12-31',
    status: tab === 'fines' ? statusFilter : '',
    search,
    label: tab === 'fines' ? 'Fines / Payments' : 'Payment Records'
  });

  const load = async () => {
    setLoading(true);
    try {
      const [fineRows, paymentRows] = await Promise.all([
        fetchAllPages((page, limit) => fineService.list({
          status: statusFilter || undefined,
          page,
          limit
        }), 100),
        fetchAllPages((page, limit) => fineService.payments({ page, limit }), 100)
      ]);
      setFines(fineRows);
      setPayments(paymentRows);
    } catch (err) {
      setFines([]);
      setPayments([]);
      toast.error(err.response?.data?.message || 'Unable to retrieve fine and payment records.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusFilter]);

  const loadFines = async () => {
    try {
      const fineRows = await fetchAllPages(
        (page, limit) => fineService.list({ status: statusFilter || undefined, page, limit }),
        100
      );
      setFines(fineRows);
    } catch (err) {
      setFines([]);
      toast.error(err.response?.data?.message || 'Unable to reload fine records.');
    }
  };

  const filteredFines = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return fines;
    return fines.filter((f) =>
      `${f.first_name} ${f.last_name} ${f.customer_id} ${f.email} ${f.title} ${f.copy_code} ${f.status} ${f.fine_type || ''} ${reasonLabels[f.fine_type] || ''} ${f.amount} ${f.method || ''}`
        .toLowerCase()
        .includes(q)
    );
  }, [fines, search]);

  const filteredPayments = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return payments;
    return payments.filter((p) =>
      `${p.first_name} ${p.last_name} ${p.customer_id} ${p.amount} ${p.method} ${p.reference || ''}`
        .toLowerCase()
        .includes(q)
    );
  }, [payments, search]);

  const stats = useMemo(() => {
    const sumByCurrency = (rows, amountOf) => rows.reduce((totals, row) => {
      const currencyCode = row.currency_code || 'RWF';
      totals[currencyCode] = (totals[currencyCode] || 0) + (parseFloat(amountOf(row)) || 0);
      return totals;
    }, {});
    const unpaidByCurrency = sumByCurrency(fines.filter((f) => f.status === 'UNPAID'), (f) => f.amount);
    const unpaidCount = fines.filter((f) => f.status === 'UNPAID').length;
    const paidCount = fines.filter((f) => f.status === 'PAID').length;
    const waivedCount = fines.filter((f) => f.status === 'WAIVED').length;
    const collectedByCurrency = sumByCurrency(payments, (p) => p.amount);
    return { unpaidByCurrency, unpaidCount, paidCount, waivedCount, collectedByCurrency };
  }, [fines, payments]);

  const handlePay = async (e) => {
    e.preventDefault();
    try {
      const res = await fineService.pay(payModal.fineId, {
        amount: payModal.amount,
        method: payModal.method,
        reference: payModal.reference
      });
      toast.success(res.data.message);
      setPayModal(null);
      loadFines();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Payment failed');
    }
  };

  // Correcting a compensation charge. Only offered while it is still open:
// once money has been taken, or the charge is settled or written off, the figure
// is part of the record rather than something to edit.
const openAmend = (fine) => {
  setAmendModal(fine);
  setAmendForm({ amount: String(fine.balance ?? fine.amount), reason: '' });
};

const handleAmend = async (e) => {
  e.preventDefault();
  if (!amendModal) return;
  setAmending(true);
  try {
    const res = await fineService.amendCompensation(amendModal.id, {
      amount: Number(amendForm.amount),
      reason: amendForm.reason || undefined
    });
    toast.success(res.data.message);
    setAmendModal(null);
    loadFines();
  } catch (err) {
    toast.error(err.response?.data?.message || 'Could not update the compensation amount');
  } finally {
    setAmending(false);
  }
};

const handleWaive = async (fineId) => {
    if (!(await confirm({
      title: 'Waive fine?',
      message: 'Are you sure you want to waive this fine?',
      confirmText: 'Waive fine',
      tone: 'warning'
    }))) return;
    try {
      const res = await fineService.waive(fineId, { reason: 'Librarian discretion' });
      toast.success(res.data.message);
      loadFines();
    } catch (err) {
      toast.error('Failed to waive fine');
    }
  };

  return (
    <AdminLayout>
      <div className="flex flex-wrap justify-between items-center gap-3 mb-6">
        <div>
          <h1 className="text-3xl sm:text-4xl font-bold text-[#3f6115]">Fines &amp; Payments</h1>
          <p className="text-[#3f6115]/80 text-base mt-1">Automatic fine management</p>
        </div>

        {/* Download & print — top right of the section header */}
        <div className="flex flex-wrap items-center gap-3">
          <ExportButtons
            onExcel={sectionExport.excel}
            onPdf={sectionExport.pdf}
            onPrint={sectionExport.print}
            busy={sectionExport.busy}
            excelLabel="Download Excel"
            pdfLabel="Download PDF"
            printLabel="Print"
          />
          <div className="flex gap-2">
            <button onClick={() => setTab('fines')} className={`px-3 py-2 rounded-lg text-sm ${tab === 'fines' ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-600'}`}>Fines</button>
            <button onClick={() => setTab('payments')} className={`px-3 py-2 rounded-lg text-sm ${tab === 'payments' ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-600'}`}>Payments</button>
          </div>
        </div>
      </div>

      {/* Stats row */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mb-6">
        <div className="bg-white rounded-xl border border-gray-200 shadow-sm px-4 py-3 relative overflow-hidden">
          <div className="absolute inset-y-0 left-0 w-1 bg-red-400"></div>
          <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Unpaid</p>
          <p className="text-2xl font-bold text-red-600">{stats.unpaidCount}</p>
          <p className="text-xs text-gray-500">{formatCurrencyTotals(stats.unpaidByCurrency)} outstanding</p>
        </div>
        <div className="bg-white rounded-xl border border-gray-200 shadow-sm px-4 py-3 relative overflow-hidden">
          <div className="absolute inset-y-0 left-0 w-1 bg-[#8DC640]"></div>
          <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Paid</p>
          <p className="text-2xl font-bold text-[#8DC640]">{stats.paidCount}</p>
          <p className="text-xs text-gray-500">settled fines</p>
        </div>
        <div className="bg-white rounded-xl border border-gray-200 shadow-sm px-4 py-3 relative overflow-hidden">
          <div className="absolute inset-y-0 left-0 w-1 bg-gray-400"></div>
          <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Waived</p>
          <p className="text-2xl font-bold text-gray-600">{stats.waivedCount}</p>
          <p className="text-xs text-gray-500">fines forgiven</p>
        </div>
        <div className="bg-white rounded-xl border border-gray-200 shadow-sm px-4 py-3 relative overflow-hidden">
          <div className="absolute inset-y-0 left-0 w-1 bg-primary-500"></div>
          <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Collected</p>
          <p className="text-lg font-bold text-primary-700">{formatCurrencyTotals(stats.collectedByCurrency)}</p>
          <p className="text-xs text-gray-500">from payments</p>
        </div>
      </div>

      {/* Research / search bar */}
      <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-3 mb-6 flex flex-col sm:flex-row gap-3">
        <div className="flex-1 relative">
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={tab === 'fines' ? 'Search any fine, customer, book, copy code...' : 'Search any payment, customer, reference...'}
            className="w-full pl-9 pr-3 py-2 border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
          />
        </div>
        {tab === 'fines' && (
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="px-3 py-2 border rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-primary-500">
            <option value="">All Status</option>
            <option value="UNPAID">Unpaid</option>
            <option value="PARTIAL">Partially paid</option>
            <option value="PAID">Paid</option>
            <option value="WAIVED">Waived</option>
          </select>
        )}
      </div>

      {tab === 'fines' ? (
        <>
          {loading ? (
            <div className="text-center py-12 text-gray-500">Loading...</div>
          ) : (
            <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
              <div className="relative px-5 py-4 bg-gradient-to-r from-red-50 to-rose-50/60 border-b border-red-100">
                <div className="flex items-center gap-3">
                  <div className="flex-1">
                    <h2 className="font-bold text-gray-800">Fine Records</h2>
                    <p className="text-xs text-gray-500">{search ? `Results for "${search}"` : 'All fines applied to members'}</p>
                  </div>
                  <span className="px-2.5 py-1 bg-white ring-1 ring-red-200 text-red-700 rounded-full text-xs font-semibold">{filteredFines.length} fines</span>
                </div>
              </div>
              <div className="table-wrap">
                <table className="w-full text-sm">
                <thead className="bg-gray-50">
                  <tr>
                    <th className="text-left px-4 py-3 font-semibold text-gray-600">Customer</th>
                    <th className="text-left px-4 py-3 font-semibold text-gray-600">Book</th>
                    <th className="text-left px-4 py-3 font-semibold text-gray-600">Reason</th>
                    <th className="text-left px-4 py-3 font-semibold text-gray-600">Amount</th>
                    <th className="text-left px-4 py-3 font-semibold text-gray-600">Paid / Balance</th>
                    <th className="text-left px-4 py-3 font-semibold text-gray-600">Overdue Days</th>
                    <th className="text-left px-4 py-3 font-semibold text-gray-600">Status</th>
                    <th className="text-left px-4 py-3 font-semibold text-gray-600">Date</th>
                    <th className="text-left px-4 py-3 font-semibold text-gray-600">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {filteredFines.map((f) => (
                    <tr key={f.id} className="hover:bg-red-50/40 transition">
                      <td className="px-4 py-3">
                        <div className="font-medium">{f.first_name} {f.last_name}</div>
                        <div className="text-xs text-gray-500 font-mono">{f.customer_id}</div>
                      </td>
                      <td className="px-4 py-3">{f.title || '-'} {f.copy_code ? <span className="font-mono text-xs text-gray-500">({f.copy_code})</span> : ''}</td>
                      <td className="px-4 py-3">
                        <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${reasonStyles[f.fine_type] || reasonStyles.OVERDUE}`}>
                          {reasonLabels[f.fine_type] || reasonLabels.OVERDUE}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-semibold text-red-700">{formatCurrency(f.amount, f.currency_code || 'RWF')}</td>
                      <td className="px-4 py-3">
                        <div className="text-xs text-gray-600">
                          paid <span className="font-semibold text-gray-800">{formatCurrency(f.amount_paid || 0, f.currency_code || 'RWF')}</span>
                        </div>
                        {f.status === 'WAIVED' ? (
                          <div className="text-xs text-gray-500">written off</div>
                        ) : Number(f.balance || 0) > 0 ? (
                          <div className="text-xs text-red-600 font-semibold">
                            {formatCurrency(f.balance, f.currency_code || 'RWF')} left
                          </div>
                        ) : (
                          <div className="text-xs text-[#8DC640]">claer</div>
                        )}
                      </td>
                      <td className="px-4 py-3">{f.days_overdue}</td>
                      <td className="px-4 py-3">
                        <span className={`px-2 py-0.5 rounded-full text-xs ${statusColors[f.status] || statusColors.UNPAID}`}>
                          {statusLabels[f.status] || f.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-xs">{new Date(f.created_at).toLocaleDateString()}</td>
                      <td className="px-4 py-3">
                        {(f.status === 'UNPAID' || f.status === 'PARTIAL') && (
                          <div className="flex gap-2">
                            <button
                              onClick={() => setPayModal({
                                fineId: f.id,
                                due: Number(f.balance || 0),
                                amount: Number(f.balance || 0),
                                currencyCode: f.currency_code || 'RWF',
                                typeLabel: reasonLabels[f.fine_type] || f.fine_type,
                                method: 'CASH',
                                reference: ''
                              })}
                              className="px-2 py-1 bg-[#8DC640] text-white rounded-lg text-xs font-medium hover:bg-[#7ab332] transition"
                            >
                              Record payment
                            </button>
                            {/* Only a compensation can be corrected, and only while
                                it is still open. */}
                            {ADJUSTABLE_TYPES.includes(f.fine_type) && (
                              <button
                                onClick={() => openAmend(f)}
                                title="Correct the compensation amount"
                                className="px-2 py-1 bg-violet-100 text-violet-700 rounded-lg text-xs font-medium hover:bg-violet-200 transition"
                              >
                                Adjust
                              </button>
                            )}
                            {f.status === 'UNPAID' && (
                              <button onClick={() => handleWaive(f.id)} className="px-2 py-1 bg-gray-200 text-gray-700 rounded-lg text-xs font-medium hover:bg-gray-300 transition">Waive</button>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                  {filteredFines.length === 0 && <tr><td colSpan="9" className="text-center py-10 text-gray-500">{search ? 'No fines match your search' : 'No fines found'}</td></tr>}
                </tbody>
              </table>
              </div>
            </div>
          )}
        </>
      ) : (
        <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
          <div className="relative px-5 py-4 bg-gradient-to-r from-[#f6fbe7] to-[#f6fbe7] border-b border-[#8DC640]/30">
            <div className="flex items-center gap-3">
              <div className="flex-1">
                <h2 className="font-bold text-gray-800">Payment Records</h2>
                <p className="text-xs text-gray-500">{search ? `Results for "${search}"` : 'All payments collected'}</p>
              </div>
              <span className="px-2.5 py-1 bg-white ring-1 ring-[#8DC640]/30 text-[#3f6115] rounded-full text-xs font-semibold">{filteredPayments.length} payments</span>
            </div>
          </div>
          <div className="table-wrap">
                <table className="w-full text-sm">
            <thead className="bg-gray-50">
              <tr>
                <th className="text-left px-4 py-3 font-semibold text-gray-600">Customer</th>
                <th className="text-left px-4 py-3 font-semibold text-gray-600">Amount</th>
                <th className="text-left px-4 py-3 font-semibold text-gray-600">Method</th>
                <th className="text-left px-4 py-3 font-semibold text-gray-600">Reference</th>
                <th className="text-left px-4 py-3 font-semibold text-gray-600">Date</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filteredPayments.map((p) => (
                <tr key={p.id} className="hover:bg-[#f6fbe7]/40 transition">
                  <td className="px-4 py-3">{p.first_name} {p.last_name} <span className="text-xs text-gray-500 font-mono">({p.customer_id})</span></td>
                  <td className="px-4 py-3 font-semibold text-[#3f6115]">{formatCurrency(p.amount, p.currency_code || 'RWF')}</td>
                  <td className="px-4 py-3">
                    <span className="px-2 py-0.5 bg-gray-50 text-gray-700 ring-1 ring-gray-200 rounded-md text-xs font-medium">{p.method}</span>
                  </td>
                  <td className="px-4 py-3 text-xs font-mono">{p.reference || '-'}</td>
                  <td className="px-4 py-3 text-xs">{new Date(p.paid_at).toLocaleString()}</td>
                </tr>
              ))}
              {filteredPayments.length === 0 && <tr><td colSpan="5" className="text-center py-10 text-gray-500">{search ? 'No payments match your search' : 'No payments yet'}</td></tr>}
            </tbody>
          </table>
              </div>
        </div>
      )}

      <Modal open={!!payModal} onClose={() => setPayModal(null)} title="Record Fine Payment">
        {payModal && (() => {
          // Live split of what is being paid now against what remains, so the
          // librarian sees the resulting status before saving.
          const due = Number(payModal.due || 0);
          const entering = Number(payModal.amount || 0);
          const valid = entering > 0 && entering <= due + 0.005;
          const after = valid ? Math.max(0, Math.round((due - entering) * 100) / 100) : due;
          const resulting = after <= 0 ? 'Paid' : 'Partially paid';

          return (
            <form onSubmit={handlePay}>
              {payModal.typeLabel && (
                <p className="text-sm text-gray-600 mb-3">
                  {payModal.typeLabel} — <span className="font-bold text-primary-700">{formatCurrency(due, payModal.currencyCode || 'RWF')}</span> outstanding
                </p>
              )}

              <div className="mb-3">
                <label className="block text-xs font-medium text-gray-600 mb-1">Amount collected now ({payModal.currencyCode || 'RWF'}) *</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  max={due}
                  value={payModal.amount}
                  onChange={(e) => setPayModal({ ...payModal, amount: e.target.value })}
                  className="w-full px-3 py-2 border rounded-lg text-sm"
                  required
                />
                <p className="mt-1 text-xs text-gray-500">
                  Pay less than the full amount to record a part payment — the fine will show as
                  {' '}<span className="font-semibold">Partially paid</span> and the balance stays owed.
                </p>
                {payModal.amount !== '' && !valid && (
                  <p className="mt-1 text-xs text-red-600">
                    Enter an amount above 0 and no more than {formatCurrency(due, payModal.currencyCode || 'RWF')}.
                  </p>
                )}
              </div>

              {due > 0 && (
                <div className="mb-3 rounded-lg bg-gray-50 px-3 py-2 text-xs text-gray-600">
                  After this payment: <span className="font-semibold">{resulting}</span>
                  {valid && after > 0 && <> — <span className="font-semibold text-red-600">{formatCurrency(after, payModal.currencyCode || 'RWF')}</span> still owed</>}
                </div>
              )}

              <div className="mb-3">
                <label className="block text-xs font-medium text-gray-600 mb-1">Payment Method *</label>
                <select value={payModal.method} onChange={(e) => setPayModal({ ...payModal, method: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
                  <option value="CASH">Cash</option>
                  <option value="MOBILE_MONEY">Mobile Money</option>
                  <option value="BANK_TRANSFER">Bank Transfer</option>
                </select>
              </div>
              <div className="mb-3">
                <label className="block text-xs font-medium text-gray-600 mb-1">Reference</label>
                <input value={payModal.reference} onChange={(e) => setPayModal({ ...payModal, reference: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
              </div>
              <div className="flex justify-end gap-2 mt-4">
                <button type="button" onClick={() => setPayModal(null)} className="px-4 py-2 border rounded-lg text-sm">Cancel</button>
                <button type="submit" disabled={!valid} className="px-4 py-2 bg-[#8DC640] text-white rounded-lg text-sm disabled:bg-gray-300 disabled:cursor-not-allowed">Record Payment</button>
              </div>
            </form>
          );
        })()}
      </Modal>
    <Modal open={!!amendModal} onClose={() => !amending && setAmendModal(null)} title="Adjust compensation">
        {amendModal && (() => {
          const paid = Number(amendModal.amount_paid || 0);
          const next = Number(amendForm.amount);
          const valid = Number.isFinite(next) && next > 0 && next !== Number(amendModal.amount) && next >= paid;
          const belowPaid = Number.isFinite(next) && next < paid;
          const sameAsNow = next === Number(amendModal.amount);

          return (
            <form onSubmit={handleAmend}>
              <p className="text-sm text-gray-600 mb-3">
                {reasonLabels[amendModal.fine_type] || amendModal.fine_type} —{' '}
                {amendModal.first_name} {amendModal.last_name}
                {amendModal.title ? ` · ${amendModal.title}` : ''}
              </p>

              <div className="rounded-lg bg-gray-50 px-3 py-2 mb-3 text-xs text-gray-600 grid grid-cols-3 gap-2">
                <div>
                  <p className="text-gray-500 font-medium">Charged now</p>
                  <p className="font-bold text-gray-800">{formatCurrency(amendModal.amount, amendModal.currency_code || 'RWF')}</p>
                </div>
                <div>
                  <p className="text-gray-500 font-medium">Already paid</p>
                  <p className="font-bold text-gray-800">{formatCurrency(paid, amendModal.currency_code || 'RWF')}</p>
                </div>
                <div>
                  <p className="text-gray-500 font-medium">Outstanding</p>
                  <p className="font-bold text-red-700">{formatCurrency(amendModal.balance || 0, amendModal.currency_code || 'RWF')}</p>
                </div>
              </div>

              <div className="mb-3">
                <label htmlFor="amend-amount" className="block text-xs font-medium text-gray-600 mb-1">
                  Corrected amount ({amendModal.currency_code || 'RWF'}) *
                </label>
                <input
                  id="amend-amount"
                  type="number"
                  step="0.01"
                  min="0"
                  value={amendForm.amount}
                  onChange={(e) => setAmendForm({ ...amendForm, amount: e.target.value })}
                  className="w-full px-3 py-2 border rounded-lg text-sm"
                  required
                />
                {sameAsNow && <p className="mt-1 text-xs text-amber-600">That is the amount already recorded.</p>}
                {belowPaid && (
                  <p className="mt-1 text-xs text-red-600">
                    Cannot go below the {formatCurrency(paid, amendModal.currency_code || 'RWF')} already paid.
                  </p>
                )}
              </div>

              <div className="mb-3">
                <label htmlFor="amend-reason" className="block text-xs font-medium text-gray-600 mb-1">
                  Reason for the correction
                </label>
                <input
                  id="amend-reason"
                  value={amendForm.reason}
                  onChange={(e) => setAmendForm({ ...amendForm, reason: e.target.value })}
                  placeholder="e.g. replacement value was entered wrongly"
                  className="w-full px-3 py-2 border rounded-lg text-sm"
                />
                <p className="mt-1 text-xs text-gray-500">
                  The member is sent a message with the corrected figure. Payments already made
                  are kept, so only the new balance needs to be settled.
                </p>
              </div>

              <div className="flex justify-end gap-2 mt-4">
                <button
                  type="button"
                  onClick={() => setAmendModal(null)}
                  disabled={amending}
                  className="px-4 py-2 border rounded-lg text-sm disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={amending || !valid}
                  className="px-4 py-2 bg-violet-600 text-white rounded-lg text-sm font-semibold hover:bg-violet-700 disabled:bg-gray-300 disabled:cursor-not-allowed"
                >
                  {amending ? 'Saving...' : 'Save correction'}
                </button>
              </div>
            </form>
          );
        })()}
      </Modal>
    </AdminLayout>
  );
};

export default AdminFines;
