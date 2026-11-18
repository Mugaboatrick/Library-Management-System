import React, { useEffect, useState } from 'react';
import UserLayout from '../components/layout/UserLayout';
import { fineService } from '../services';
import { notifications as toast } from '../utils/notifications';
import { formatCurrency, formatCurrencyTotals } from '../utils/currency';

// Why the member was charged. Mirrors fines.fine_type in the database.
const fineTypeLabel = (t) => ({
  OVERDUE: 'Late return',
  DAMAGE: 'Damaged book',
  SEVERE_DAMAGE: 'Severely damaged book',
  LOSS: 'Lost book'
}[t] || t);

// A member should never see a raw status code.
const statusLabel = (s) => ({
  UNPAID: 'Unpaid',
  PARTIAL: 'Partially paid',
  PAID: 'Paid',
  WAIVED: 'Waived'
}[s] || s);

const MyFines = () => {
  const [fines, setFines] = useState(null);
  const [payAllModal, setPayAllModal] = useState(false);
  const [payForm, setPayForm] = useState({ method: 'CASH', reference: '' });
  const [loading, setLoading] = useState(true);

  const load = async () => {
    try {
      const res = await fineService.mine();
      setFines(res.data);
    } catch (err) {
      toast.error('Failed to load fines');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const handlePayAll = async (e) => {
    e.preventDefault();
    try {
      const res = await fineService.payAll(payForm);
      toast.success(res.data.message);
      setPayAllModal(false);
      setPayForm({ method: 'CASH', reference: '' });
      load();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Payment failed');
    }
  };

  // PARTIAL counts as still owed — the balance has not been settled.
const unpaid = fines?.data?.filter(f => f.status === 'UNPAID' || f.status === 'PARTIAL') || [];
  const currencyTotals = (fines?.data || []).reduce((totals, fine) => {
    const currencyCode = fine.currency_code || 'RWF';
    const summary = totals[currencyCode] || { total: 0, paid: 0, unpaid: 0 };
    summary.total += Number(fine.amount || 0);
    summary.paid += Number(fine.amount_paid || 0);
    if (fine.status === 'UNPAID' || fine.status === 'PARTIAL') {
      summary.unpaid += Number(fine.balance || 0);
    }
    totals[currencyCode] = summary;
    return totals;
  }, {});
  const totalByCurrency = Object.fromEntries(Object.entries(currencyTotals).map(([code, value]) => [code, value.total]));
  const paidByCurrency = Object.fromEntries(Object.entries(currencyTotals).map(([code, value]) => [code, value.paid]));
  const unpaidByCurrency = Object.fromEntries(Object.entries(currencyTotals).map(([code, value]) => [code, value.unpaid]));

  return (
    <UserLayout>
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-gray-800">My Fines</h1>
        <p className="text-gray-500 text-sm">Manage your library fines</p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
        <div className="bg-white rounded-lg border border-gray-200 p-5">
          <p className="text-sm text-gray-500">Total Fines</p>
          <p className="text-lg font-bold">{formatCurrencyTotals(totalByCurrency)}</p>
        </div>
        <div className="bg-white rounded-lg border border-gray-200 p-5">
          <p className="text-sm text-gray-500">Paid</p>
          <p className="text-lg font-bold text-green-600">{formatCurrencyTotals(paidByCurrency)}</p>
        </div>
        <div className="bg-white rounded-lg border border-gray-200 p-5">
          <p className="text-sm text-gray-500">Unpaid</p>
          <p className="text-lg font-bold text-red-600">{formatCurrencyTotals(unpaidByCurrency)}</p>
        </div>
      </div>

      {unpaid.length > 0 && (
        <div className="mb-6">
          <button onClick={() => setPayAllModal(true)} className="px-6 py-2.5 bg-green-600 text-white rounded-lg hover:bg-green-700">
            Pay All Unpaid Fines
          </button>
        </div>
      )}

      {loading ? (
        <div className="text-center py-12 text-gray-500">Loading...</div>
      ) : (
        <div className="bg-white rounded-lg border border-gray-200 overflow-hidden">
          <div className="table-wrap">
          <table className="w-full text-sm">
            <thead className="bg-gray-50">
              <tr>
                <th className="text-left px-4 py-3 font-semibold text-gray-600">Book</th>
                <th className="text-left px-4 py-3 font-semibold text-gray-600">Overdue Days</th>
                <th className="text-left px-4 py-3 font-semibold text-gray-600">Amount</th>
                <th className="text-left px-4 py-3 font-semibold text-gray-600">Reason</th>
                <th className="text-left px-4 py-3 font-semibold text-gray-600">Paid / Balance</th>
                <th className="text-left px-4 py-3 font-semibold text-gray-600">Status</th>
                <th className="text-left px-4 py-3 font-semibold text-gray-600">Date</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {(fines?.data || []).map((f) => (
                <tr key={f.id}>
                  <td className="px-4 py-3">{f.title || '-'}</td>
                  <td className="px-4 py-3">{f.days_overdue}</td>
                  <td className="px-4 py-3 font-semibold">{formatCurrency(f.amount, f.currency_code || 'RWF')}</td>
                  <td className="px-4 py-3">
                    <span className={`px-2 py-0.5 rounded-full text-xs ${
                      f.fine_type === 'SEVERE_DAMAGE' ? 'bg-red-100 text-red-700' :
                      f.fine_type === 'LOSS' ? 'bg-red-50 text-red-600' :
                      f.fine_type === 'DAMAGE' ? 'bg-orange-100 text-orange-700' : 'bg-amber-100 text-amber-700'
                    }`}>{fineTypeLabel(f.fine_type)}</span>
                  </td>
                  <td className="px-4 py-3 text-xs">
                    <div className="text-gray-600">paid <span className="font-semibold text-gray-800">{formatCurrency(f.amount_paid || 0, f.currency_code || 'RWF')}</span></div>
                    {f.status === 'WAIVED' ? (
                      <div className="text-gray-500">written off</div>
                    ) : Number(f.balance || 0) > 0 ? (
                      <div className="text-red-600 font-semibold">{formatCurrency(f.balance, f.currency_code || 'RWF')} left</div>
                    ) : (
                      <div className="text-green-600">nothing left</div>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <span className={`px-2 py-0.5 rounded-full text-xs ${
                      f.status === 'PAID' ? 'bg-green-100 text-green-700' :
                      f.status === 'PARTIAL' ? 'bg-amber-100 text-amber-700' :
                      f.status === 'WAIVED' ? 'bg-gray-100 text-gray-600' : 'bg-red-100 text-red-700'
                    }`}>{statusLabel(f.status)}</span>
                  </td>
                  <td className="px-4 py-3 text-xs">{new Date(f.created_at).toLocaleDateString()}</td>
                </tr>
              ))}
              {(fines?.data || []).length === 0 && <tr><td colSpan="7" className="text-center py-8 text-gray-500">No fines - great job!</td></tr>}
            </tbody>
          </table>
          </div>
        </div>
      )}

      {/* Pay all modal */}
      {payAllModal && (
        <div className="fixed inset-0 z-50 overflow-y-auto">
          <div className="flex items-center justify-center min-h-screen p-4">
            <div className="fixed inset-0 bg-black bg-opacity-50" onClick={() => setPayAllModal(false)}></div>
            <div className="relative bg-white rounded-lg shadow-xl w-full max-w-md p-6 z-10">
              <h3 className="text-lg font-semibold mb-4">Pay All Fines</h3>
              <form onSubmit={handlePayAll}>
                <p className="text-sm text-gray-600 mb-4">Total due: <span className="font-bold text-green-700">{formatCurrencyTotals(unpaidByCurrency)}</span></p>
                <div className="mb-3">
                  <label className="block text-xs font-medium text-gray-600 mb-1">Payment Method *</label>
                  <select value={payForm.method} onChange={(e) => setPayForm({ ...payForm, method: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm">
                    <option value="CASH">Cash</option>
                    <option value="MOBILE_MONEY">Mobile Money</option>
                    <option value="BANK_TRANSFER">Bank Transfer</option>
                  </select>
                </div>
                <div className="mb-4">
                  <label className="block text-xs font-medium text-gray-600 mb-1">Reference</label>
                  <input value={payForm.reference} onChange={(e) => setPayForm({ ...payForm, reference: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm" />
                </div>
                <div className="flex justify-end gap-2">
                  <button type="button" onClick={() => setPayAllModal(false)} className="px-4 py-2 border rounded-lg text-sm">Cancel</button>
                  <button type="submit" className="px-4 py-2 bg-green-600 text-white rounded-lg text-sm">Confirm Payment</button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}
    </UserLayout>
  );
};

export default MyFines;
