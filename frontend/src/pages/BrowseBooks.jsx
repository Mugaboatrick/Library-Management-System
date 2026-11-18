import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import UserLayout from '../components/layout/UserLayout';
import Modal from '../components/common/Modal';
import { bookService, ebookService, borrowService, fineService, categoryService, fetchAllPages } from '../services';
import offlineCache from '../services/offlineCache';
import { useAuth } from '../context/AuthContext';
import { notifications as toast } from '../utils/notifications';
import { formatCurrency, formatCurrencyTotals } from '../utils/currency';
import { BookCover } from '../components/common/BookCard';
import { accessModeBadge, accessModeInfo } from '../utils/ebookAccess';
import { useLibraryUpdates } from '../hooks/useLibraryUpdates';
import {
  daysLeft as loanDaysLeft, isOverdueLoan, isDueSoon, deadlineLabel,
  FineBadge, LoanDeadline
} from '../components/common/LoanDeadline';

const BrowseBooks = () => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [books, setBooks] = useState([]);
  const [ebooks, setEbooks] = useState([]);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(true);
  const [borrowingId, setBorrowingId] = useState(null);
  const [borrowedEbookIds, setBorrowedEbookIds] = useState(new Set());
  const [activeCount, setActiveCount] = useState(0);
  const [unpaidByCurrency, setUnpaidByCurrency] = useState({});
  const [borrowingStatus, setBorrowingStatus] = useState(null);
  const [pending, setPending] = useState(null);
  const [loanDays, setLoanDays] = useState(14);
  const [success, setSuccess] = useState(null);
  const [payForm, setPayForm] = useState({ method: 'MOBILE_MONEY', reference: '' });
  const [paying, setPaying] = useState(false);
  const [downloadedIds, setDownloadedIds] = useState(new Set());
  const [downloadingIds, setDownloadingIds] = useState(new Set());
  const [bookDetails, setBookDetails] = useState(null);
  const [detailsLoading, setDetailsLoading] = useState(false);

  // "My Borrowed Books" view
  const [tab, setTab] = useState('browse');
  const [myLoans, setMyLoans] = useState([]);
  const [loanFilter, setLoanFilter] = useState('ALL');
  const [loanSearch, setLoanSearch] = useState('');
  const [returnTarget, setReturnTarget] = useState(null);
  const [returningId, setReturningId] = useState(null);

  // Members never scan here: requesting is a button click, and every physical
  // scan (pickup approval + returns) happens at the Borrow / Return desk.

  // The server owns the 30-book rule. The page never hardcodes a different
  // number, so a future policy change cannot leave the browser and the API
  // disagreeing about how many slots a member has.
  const limit = borrowingStatus?.limit ?? 30;
  const slotsLeft = borrowingStatus?.slots_left ?? Math.max(0, limit - activeCount);
  const hasUnpaid = Object.values(unpaidByCurrency).some((amount) => Number(amount) > 0);
  const unpaidLabel = formatCurrencyTotals(unpaidByCurrency);

  const loadCategories = async () => {
    try {
      const [catRes, managedRes] = await Promise.all([
        bookService.categories(),
        categoryService.categories()
      ]);
      const managed = (managedRes.data.data || []).map(c => c.name);
      const existing = catRes.data.data || [];
      setCategories([...new Set([...managed, ...existing])]);
    } catch (error) {
      toast.error(error.response?.data?.message || 'Unable to retrieve book categories.');
    }
  };

  // E-books already saved on this device -> readable offline
  useEffect(() => {
    offlineCache.list().then(records => {
      setDownloadedIds(new Set(records.map(r => r.ebookId).filter(Boolean)));
    }).catch(() => {});
  }, []);

  const load = async () => {
    setLoading(true);
    try {
      const params = { limit: 100 };
      if (search) params.search = search;
      if (category) params.category = category;
      const [bookRows, ebookRows, borrowRes, fineRes, statusRes] = await Promise.all([
        fetchAllPages((page, limit) => bookService.list({ ...params, page, limit }), 100),
        fetchAllPages((page, limit) => ebookService.list({ page, limit, search }), 100),
        borrowService.mine(),
        fineService.mine(),
        borrowService.mineStatus()
      ]);
      setBooks(bookRows.filter(b => (b.category || '').toLowerCase() !== 'digital').map(b => ({ ...b, _type: 'physical' })));
      setEbooks(ebookRows.map(e => ({ ...e, _type: 'digital' })));
      const loans = borrowRes.data.data || [];
      setMyLoans(loans);
      const status = statusRes.data || null;
      setBorrowingStatus(status);
      const active = loans.filter(b => b.status === 'BORROWED' || b.status === 'OVERDUE');
      setActiveCount(status?.active_count ?? active.length);
      const fineBalances = (fineRes.data?.data || []).reduce((totals, fine) => {
        if (fine.status !== 'UNPAID' && fine.status !== 'PARTIAL') return totals;
        const code = fine.currency_code || 'RWF';
        totals[code] = (totals[code] || 0) + Number(fine.balance || 0);
        return totals;
      }, {});
      setUnpaidByCurrency(status?.unpaid_fines_by_currency || fineRes.data?.outstanding_by_currency || fineBalances);
      const borrowedIds = new Set(active.filter(b => b.copy_code && b.copy_code.startsWith('EBK')).map(b => {
        const m = b.copy_code.match(/^EBK(\d+)-/);
        return m ? parseInt(m[1]) : null;
      }).filter(Boolean));
      setBorrowedEbookIds(borrowedIds);
    } catch (err) {
      setBooks([]);
      setEbooks([]);
      toast.error(err.response?.data?.message || 'Unable to retrieve the catalog and borrowing records.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { loadCategories(); }, []);

  useEffect(() => {
    const timer = setTimeout(load, 300);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, category]);

  // Live availability: a borrow/return anywhere updates the catalog badges
  // and "My Borrowed Books" for everyone online, without a refresh.
  useLibraryUpdates(load);

  // Digital lending is the only borrowing that happens on this page.
  // Physical copies are issued at the library desk: the librarian scans
  // the member's card and then the book's barcode (Borrow / Return).
  const openBorrow = (book) => {
    if (borrowBlockReason) {
      toast.warning(borrowBlockReason);
      return;
    }
    setLoanDays(14);
    setPending({ book, isDigital: true });
  };

  const openBookDetails = async (book) => {
    setBookDetails({ book, copies: [] });
    if (book._type === 'digital') return;
    setDetailsLoading(true);
    try {
      const res = await bookService.get(book.id);
      setBookDetails({
        book: res.data.book || book,
        copies: res.data.copies || []
      });
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to load book details');
    } finally {
      setDetailsLoading(false);
    }
  };

  const dueDate = (() => {
    const d = new Date();
    d.setDate(d.getDate() + loanDays);
    return d;
  })();

  const confirmBorrow = async () => {
    if (!pending || borrowingId) return;
    const { book } = pending;

    setBorrowingId(book.id);
    try {
      const res = await borrowService.borrow({ ebook_id: book.id, due_days: loanDays });
      const loan = res.data.loan?.due_date || dueDate.toISOString();
      toast.success(res.data.message);
      setPending(null);
      setSuccess({
        book,
        isDigital: true,
        message: res.data.message,
        copyCode: res.data.book?.copy_code,
        dueDate: loan,
        borrowCount: res.data.borrow_count,
        borrowLimit: res.data.borrow_limit
      });
      // Borrowing a digital book delivers it to this device for offline reading (READ_ONLY can't be borrowed anyway)
      if (book.access_mode !== 'READ_ONLY') downloadBook(book.id, book.title);
      load();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Borrow failed');
    } finally {
      setBorrowingId(null);
    }
  };

  const closePending = () => {
    setPending(null);
    setSuccess(null);
  };

  const downloadBook = async (id, title) => {
    setDownloadingIds(prev => new Set(prev).add(id));
    try {
      await offlineCache.save(id, title, ebookService.download(id));
      setDownloadedIds(prev => new Set(prev).add(id));
      toast.success('Book saved to this device — readable offline');
    } catch (err) {
      toast.error(err.response?.status === 403 ? 'Not allowed to download this book' : (err.message || 'Failed to download book'));
    } finally {
      setDownloadingIds(prev => { const s = new Set(prev); s.delete(id); return s; });
    }
  };

  const handlePayFines = async (e) => {
    e.preventDefault();
    setPaying(true);
    try {
      const res = await fineService.payAll(payForm);
      toast.success(res.data.message);
      setPayForm({ method: 'MOBILE_MONEY', reference: '' });
      await load();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Payment failed');
    } finally {
      setPaying(false);
    }
  };

  const allBooks = (() => {
    const combined = [...ebooks, ...books].filter(b => {
      if (category) {
      const cat = category.toLowerCase();
      const isDigitalMatch = b._type === 'digital' && cat === 'digital';
      const isCatMatch = (b.category || '').toLowerCase() === cat;
      const isSubjMatch = (b.subject || '').toLowerCase() === cat;
      if (!isDigitalMatch && !isCatMatch && !isSubjMatch) return false;
    }
      return true;
    });
    const seen = new Set();
    const out = [];
    for (const b of combined) {
      const key = (b.title || '').trim().toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(b);
    }
    return out;
  })();

  // ---- My borrowed books ----------------------------------------------------
  // Deadline wording, day counts and the overdue fine all come from the shared
  // module, which reads what the server computed — so a member sees the same
  // number the library charges, never a second guess made in the browser.
  const loanOverdue = isOverdueLoan;

  // Books THIS member has a pending request for. A reserved-for-me book is
  // not "unavailable" — it is waiting for me at the library desk.
  const requestedByMe = useMemo(
    () => new Set(myLoans.filter((l) => l.status === 'REQUESTED').map((l) => l.book_id)),
    [myLoans]
  );

  const loanDueLabel = deadlineLabel;

  const myActiveLoans = useMemo(
    () => myLoans.filter(l => l.status === 'BORROWED' || l.status === 'OVERDUE'),
    [myLoans]
  );
  const myOverdueCount = useMemo(() => myActiveLoans.filter(loanOverdue).length, [myActiveLoans]);
  const myDueSoonCount = useMemo(
    () => myActiveLoans.filter((l) => { const d = loanDaysLeft(l); return d !== null && d >= 0 && d <= 3; }).length,
    [myActiveLoans]
  );
  const myLoanHistory = useMemo(
    () => myLoans.filter(l => l.status === 'RETURNED'),
    [myLoans]
  );

  // The backend already decided whether another borrow is allowed and why.
  // Fall back to the same facts from the loaded loans if the status call was
  // unavailable, so the UI never invites a member to attempt a blocked borrow.
  const borrowBlockReason = borrowingStatus?.block_reason || (
    myOverdueCount > 0
      ? `You have ${myOverdueCount} overdue book${myOverdueCount === 1 ? '' : 's'}. Return ${myOverdueCount === 1 ? 'it' : 'them'} before borrowing another.`
      : hasUnpaid
        ? `You owe ${unpaidLabel} in unpaid fines. Settle it before borrowing another book.`
        : slotsLeft <= 0
          ? `You have reached the borrowing limit of ${limit} books. Return a book before borrowing another.`
          : null
  );

  const visibleMyLoans = useMemo(() => {
    const q = loanSearch.trim().toLowerCase();
    return myActiveLoans
      .filter((l) => {
        if (loanFilter === 'OVERDUE' && !loanOverdue(l)) return false;
        if (loanFilter === 'DUE_SOON') {
          const d = loanDaysLeft(l);
          if (d === null || d < 0 || d > 3) return false;
        }
        if (!q) return true;
        return [l.title, l.copy_code].filter(Boolean).some((v) => String(v).toLowerCase().includes(q));
      })
      .sort((a, b) => new Date(a.due_date || 0) - new Date(b.due_date || 0));
  }, [myActiveLoans, loanSearch, loanFilter]);

  const isDigitalLoan = (l) => String(l.copy_code || '').toUpperCase().startsWith('EBK');
  const activeEbookLoansById = useMemo(() => {
    const active = new Map();
    for (const loan of myActiveLoans) {
      const match = String(loan.copy_code || '').match(/^EBK(\d+)-/i);
      if (match) active.set(Number(match[1]), loan);
    }
    return active;
  }, [myActiveLoans]);

  const confirmReturnBook = async () => {
    if (!returnTarget || returningId) return;

    // Hard copies are completed by the librarian scanning the book. The server
    // rejects this too; this guard just avoids a pointless round trip.
    if (!isDigitalLoan(returnTarget)) {
      toast.info('Return this book at the library desk — a librarian scans it to complete the return.');
      setReturnTarget(null);
      return;
    }

    setReturningId(returnTarget.id);
    try {
      const res = await borrowService.returnMyBook({ copy_code: returnTarget.copy_code });
      if (res.data.compensation) {
        const compensation = res.data.compensation;
        const overdue = res.data.fine?.overdue_fine || 0;
        toast.warning(
          `Returned with ${formatCurrency(compensation.amount, compensation.currency_code || 'RWF')} compensation`
          + (overdue > 0 ? ` and a ${formatCurrency(overdue, 'RWF')} late-return fine` : '')
          + '. Pay any outstanding amount with the library.',
          { autoClose: 10000 }
        );
      } else if (res.data.fine) {
        toast.warning(`Returned with a late-return fine of ${formatCurrency(res.data.fine.amount, 'RWF')} (${res.data.fine.days_overdue} overdue days). Pay it to borrow again.`);
      } else {
        toast.success(res.data.message);
      }
      setReturnTarget(null);
      load();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Return failed');
    } finally {
      setReturningId(null);
    }
  };

  return (
    <UserLayout>
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-gray-800">Borrow Books</h1>
        <p className="text-gray-500 text-sm">Browse available books and individual copies. To borrow a physical book, visit the library and bring your library card.</p>
      </div>

      {/* The member's live borrowing position, read from the server. */}
      <div className="mb-5 rounded-xl border border-gray-200 bg-white p-4">
        <div className="flex flex-wrap items-center gap-x-8 gap-y-3">
          <div>
            <p className="text-2xs font-semibold uppercase tracking-wide text-gray-500">Borrower</p>
            <p className="mt-0.5 text-sm font-semibold text-gray-800">
              {[user?.first_name, user?.last_name].filter(Boolean).join(' ') || user?.customer_id || 'Member'}
              <span className="ml-2 rounded-full bg-primary-50 px-2 py-0.5 text-2xs font-bold text-primary-700">
                {user?.role || borrowingStatus?.role || 'MEMBER'}
              </span>
            </p>
          </div>
          <div>
            <p className="text-2xs font-semibold uppercase tracking-wide text-gray-500">Currently borrowed</p>
            <p className="mt-0.5 text-sm font-semibold text-gray-800">{activeCount}</p>
          </div>
          <div>
            <p className="text-2xs font-semibold uppercase tracking-wide text-gray-500">Borrowing limit</p>
            <p className="mt-0.5 text-sm font-semibold text-gray-800">{limit}</p>
          </div>
          <div>
            <p className="text-2xs font-semibold uppercase tracking-wide text-gray-500">Slots left</p>
            <p className={`mt-0.5 text-sm font-bold ${slotsLeft <= 0 ? 'text-red-600' : 'text-emerald-600'}`}>{slotsLeft}</p>
          </div>
          <div>
            <p className="text-2xs font-semibold uppercase tracking-wide text-gray-500">Overdue</p>
            <p className={`mt-0.5 text-sm font-bold ${myOverdueCount > 0 ? 'text-red-600' : 'text-gray-800'}`}>{myOverdueCount}</p>
          </div>
        </div>
        {borrowBlockReason && (
          <div className="mt-3 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-800">
            <span className="mt-0.5 font-bold leading-none">!</span>
            <p><span className="font-semibold">Borrowing paused.</span> {borrowBlockReason}</p>
          </div>
        )}
      </div>

      {/* Tabs: browse the catalogue, or manage what you already have on loan */}
      <div className="flex flex-wrap gap-2 mb-5 border-b border-gray-200">
        <button
          onClick={() => setTab('browse')}
          className={`px-4 py-2.5 text-sm font-semibold rounded-t-lg border-b-2 -mb-px transition ${
            tab === 'browse'
              ? 'border-primary-600 text-primary-700 bg-white'
              : 'border-transparent text-gray-500 hover:text-gray-700 hover:bg-gray-50'
          }`}
        >
          Browse Books
        </button>
        <button
          onClick={() => setTab('borrowed')}
          className={`px-4 py-2.5 text-sm font-semibold rounded-t-lg border-b-2 -mb-px transition flex items-center gap-2 ${
            tab === 'borrowed'
              ? 'border-primary-600 text-primary-700 bg-white'
              : 'border-transparent text-gray-500 hover:text-gray-700 hover:bg-gray-50'
          }`}
        >
          My Borrowed Books
          {myActiveLoans.length > 0 && (
            <span className={`px-2 py-0.5 rounded-full text-xs font-bold ${
              myOverdueCount > 0 ? 'bg-red-100 text-red-700' : 'bg-primary-100 text-primary-700'
            }`}>
              {myActiveLoans.length}
            </span>
          )}
        </button>
      </div>

      {tab === 'borrowed' ? (
        <div className="space-y-5">
          {/* Summary strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="bg-white rounded-lg border border-gray-200 p-4">
              <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Borrowed</p>
              <p className="text-2xl font-bold text-gray-800">{myActiveLoans.length}</p>
            </div>
            <div className="bg-white rounded-lg border border-gray-200 p-4">
              <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Slots used</p>
              <p className={`text-2xl font-bold ${slotsLeft <= 0 ? 'text-red-600' : 'text-emerald-600'}`}>{activeCount} / {limit}</p>
            </div>
            <div className="bg-white rounded-lg border border-gray-200 p-4">
              <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Overdue</p>
              <p className={`text-2xl font-bold ${myOverdueCount > 0 ? 'text-red-600' : 'text-gray-800'}`}>{myOverdueCount}</p>
            </div>
            <div className="bg-white rounded-lg border border-gray-200 p-4">
              <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Unpaid fines</p>
              <p className={`text-lg font-bold ${hasUnpaid ? 'text-red-600' : 'text-gray-800'}`}>{unpaidLabel}</p>
            </div>
          </div>

          {myOverdueCount > 0 && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
              You have {myOverdueCount} overdue book{myOverdueCount === 1 ? '' : 's'}. Please return
              {myOverdueCount === 1 ? ' it' : ' them'} to the library to avoid extra fines.
            </div>
          )}

          {/* Borrowed list */}
          <div className="bg-white rounded-lg border border-gray-200">
            <div className="px-5 py-3 border-b border-gray-100 flex flex-wrap items-center gap-3">
              <div className="flex-1 min-w-0">
                <h2 className="font-bold text-gray-800">Books I have borrowed</h2>
                <p className="text-xs text-gray-500">Check what you still have borrowed</p>
              </div>
              <span className="px-2.5 py-1 bg-primary-50 text-primary-700 rounded-full text-xs font-semibold">
                {activeCount} / {limit} slots used
              </span>
            </div>

            {/* Hard copies can only be given back at the desk. */}
            {visibleMyLoans.some((l) => !isDigitalLoan(l)) && (
              <div className="px-5 py-2.5 bg-amber-50 border-b border-amber-100 flex items-start gap-2">
                <span className="text-amber-600 text-sm leading-none mt-0.5">i</span>
                <p className="text-xs text-amber-800 leading-relaxed">
                  Hard copies must be returned at the library desk. A librarian scans the book to
                  complete the return — until it is scanned the book stays marked as borrowed.
                </p>
              </div>
            )}

            <div className="px-4 py-3 border-b border-gray-100 space-y-2.5">
              <input
                value={loanSearch}
                onChange={(e) => setLoanSearch(e.target.value)}
                placeholder="Search your borrowed books by title or copy code..."
                className="w-full px-3 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-primary-500 text-sm"
              />
              <div className="flex flex-wrap gap-1.5">
                {[
                  { key: 'ALL', label: `All (${myActiveLoans.length})` },
                  { key: 'OVERDUE', label: `Overdue (${myOverdueCount})` },
                  { key: 'DUE_SOON', label: `Due soon (${myDueSoonCount})` }
                ].map((t) => (
                  <button
                    key={t.key}
                    onClick={() => setLoanFilter(t.key)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                      loanFilter === t.key
                        ? 'bg-primary-600 text-white'
                        : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
                {loanSearch && (
                  <button
                    onClick={() => { setLoanSearch(''); setLoanFilter('ALL'); }}
                    className="px-3 py-1.5 rounded-lg text-xs font-semibold text-gray-500 hover:bg-gray-100 transition"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>

            {visibleMyLoans.length === 0 ? (
              <div className="px-4 py-12 text-center text-sm text-gray-500">
                {myActiveLoans.length === 0
                  ? 'You have no books borrowed right now. Browse the catalogue to borrow one.'
                  : 'No borrowed books match this search or filter.'}
                {myActiveLoans.length === 0 && (
                  <button
                    onClick={() => setTab('browse')}
                    className="mt-3 block mx-auto px-4 py-2 bg-primary-600 text-white rounded-lg text-sm font-medium hover:bg-primary-700 transition"
                  >
                    Browse Books
                  </button>
                )}
              </div>
            ) : (
              <ul className="divide-y divide-gray-100">
                {visibleMyLoans.map((l) => {
                  const due = loanDueLabel(l);
                  const over = loanOverdue(l);
                  const soon = isDueSoon(l) && !over;
                  return (
                    <li key={l.id} className={`px-5 py-4 flex flex-wrap sm:flex-nowrap items-center gap-3 ${over ? 'bg-red-50/40' : soon ? 'bg-amber-50/40' : ''}`}>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="text-sm font-semibold text-gray-800">{l.title}</p>
                          {isDigitalLoan(l) && (
                            <span className="px-2 py-0.5 bg-indigo-100 text-indigo-700 rounded text-2xs font-semibold">Digital E-Book</span>
                          )}
                        </div>
                        <p className="text-xs text-gray-500 mt-0.5">
                          Copy <span className="font-mono">{l.copy_code}</span>
                        </p>
                        {/* Borrowing date, period, deadline, days left and the
                            overdue days + fine when the book is late. */}
                        <LoanDeadline loan={l} className="mt-0.5" />
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <FineBadge loan={l} />
                        <span className={`px-2 py-0.5 rounded-full text-2xs font-bold ${over ? 'bg-red-100 text-red-700' : soon ? 'bg-amber-100 text-amber-700' : 'bg-blue-100 text-blue-700'}`}>
                          {over ? 'OVERDUE' : soon ? due.text : l.status}
                        </span>
                      </div>
                      {isDigitalLoan(l) ? (
                        <button
                          onClick={() => setReturnTarget(l)}
                          className="px-4 py-2 bg-primary-600 text-white rounded-lg text-xs font-semibold hover:bg-primary-700 transition whitespace-nowrap shrink-0"
                        >
                          Return this e-book
                        </button>
                      ) : (
                        // A hard copy stays on loan until a librarian scans it.
                        <span className="px-3 py-2 text-xs leading-tight text-gray-500 bg-gray-50 border border-gray-200 rounded-lg whitespace-nowrap shrink-0 max-w-[190px]">
                          Return at the library desk — a librarian scans the book
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Recent returned */}
          {myLoanHistory.length > 0 && (
            <div className="bg-white rounded-lg border border-gray-200">
              <div className="px-5 py-3 border-b border-gray-100">
                <h2 className="font-bold text-gray-800">Recently returned</h2>
                <p className="text-xs text-gray-500">Books you have already given back</p>
              </div>
              <ul className="divide-y divide-gray-100">
                {myLoanHistory.map((l) => (
                  <li key={`h-${l.id}`} className="px-5 py-3 flex items-center gap-3">
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-gray-700 truncate">{l.title}</p>
                      <p className="text-xs text-gray-500 font-mono truncate">{l.copy_code}</p>
                    </div>
                    {Number(l.applied_fine) > 0 ? (
                      <span className="px-2 py-0.5 rounded-full text-2xs font-bold bg-red-100 text-red-700 shrink-0">
                        Fine {l.applied_fine} RWF
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded-full text-2xs font-bold bg-emerald-100 text-emerald-700 shrink-0">Returned</span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      ) : (
        <>
      <div className="bg-white rounded-lg border border-gray-200 p-4 mb-6 flex flex-col sm:flex-row gap-3">
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search by title, author, or ISBN..."
          className="flex-1 px-3 py-2 border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
        />
        <select value={category} onChange={(e) => setCategory(e.target.value)} className="px-3 py-2 border rounded-lg">
          <option value="">All Categories</option>
          {categories.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </div>

      {loading ? (
        <div className="text-center py-12 text-gray-500">Loading...</div>
      ) : (
        <div className="grid grid-cols-1 gap-4 stagger-children sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {allBooks.map((book) => {
            const available = Number(book.available ?? book.available_copies ?? 0);
            const borrowed = Number(book.borrowed ?? book.borrowed_copies ?? 0);
            const isBorrowing = borrowingId === book.id;
            const isDigital = book._type === 'digital';
            const isBorrowedEbook = isDigital && borrowedEbookIds.has(book.id);
            const activeEbookLoan = isDigital ? activeEbookLoansById.get(Number(book.id)) : null;
            const isRequestedByMe = !isDigital && requestedByMe.has(book.id);
            const isReadOnly = isDigital && book.access_mode === 'READ_ONLY';
            const statusLabel = isDigital
              ? (isBorrowedEbook ? 'Currently borrowed' : (book.status === 'ACTIVE' ? 'Available' : (book.status || 'Available')))
              : isRequestedByMe
                ? 'Reserved for you'
                : available > 0
                  ? `${available} available`
                  : borrowed > 0
                    ? 'Currently borrowed'
                    : 'Unavailable';
            return (
              <article key={`${isDigital ? 'eb' : 'bk'}-${book.id}`} className="card-hover flex min-w-0 flex-col overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm transition hover:-translate-y-0.5 hover:shadow-md">
                <BookCover
                  item={{ ...book, _type: isDigital ? 'ebook' : 'book' }}
                  className="h-48 w-full border-b border-gray-100"
                />
                <div className="flex flex-1 flex-col p-4">
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => openBookDetails(book)}
                      className="line-clamp-2 min-h-10 break-words text-left text-sm font-semibold leading-5 text-gray-800 hover:text-primary-700 hover:underline"
                      title={book.title}
                    >
                      {book.title}
                    </button>
                    <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs ${
                      isRequestedByMe ? 'bg-amber-100 text-amber-700'
                        : (isDigital ? !isBorrowedEbook : available > 0)
                          ? 'bg-green-100 text-green-700'
                          : 'bg-gray-100 text-gray-700'
                    }`}>{statusLabel}</span>
                  </div>
                  <p className="mt-1 truncate text-sm text-gray-500" title={book.author || ''}>
                    {book.author || 'Author not specified'}
                  </p>

                  <div className="mt-3 flex flex-wrap gap-2">
                    {isDigital ? (
                      <>
                        <span className="rounded-full bg-primary-50 px-2.5 py-1 text-xs font-medium text-primary-700">E-book</span>
                        {(() => { const b = accessModeBadge(book.access_mode); return (
                          <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${b.className}`} title={b.hint}>{b.label}</span>
                        ); })()}
                      </>
                    ) : (
                      <span className="rounded-full bg-primary-50 px-2.5 py-1 text-xs font-medium text-primary-700">Hard copy</span>
                    )}
                    <span className="rounded-full bg-gray-100 px-2.5 py-1 text-xs text-gray-700">{book.category || book.subject || 'General'}</span>
                  </div>

                  <dl className="mt-3 space-y-1.5 text-xs">
                    <div className="flex gap-1">
                      <dt className="shrink-0 text-gray-500">Year</dt>
                      <dd className="text-gray-700">{book.publish_year || '—'}</dd>
                    </div>
                    <div className="flex gap-1">
                      <dt className="shrink-0 text-gray-500">Level</dt>
                      <dd className="truncate text-gray-700">{book.grade_level || '—'}</dd>
                    </div>
                    {!isDigital && (
                      <div className="flex gap-1">
                        <dt className="shrink-0 text-gray-500">Copies</dt>
                        <dd className="text-gray-700">{available} available{borrowed > 0 ? ` · ${borrowed} borrowed` : ''}</dd>
                      </div>
                    )}
                  </dl>

                  {isDigital && !isReadOnly && activeEbookLoan ? (
                    <button
                      type="button"
                      onClick={() => setReturnTarget(activeEbookLoan)}
                      className="mt-4 w-full rounded-lg border border-primary-600 px-3 py-2 text-sm font-semibold text-primary-700 transition hover:bg-primary-50"
                    >
                      Return e-book
                    </button>
                  ) : isDigital && !isReadOnly ? (
                    <button
                      type="button"
                      onClick={() => openBorrow(book)}
                      disabled={isBorrowing || !!borrowBlockReason}
                      title={borrowBlockReason || 'Borrow this e-book'}
                      className="mt-4 w-full rounded-lg bg-primary-600 px-3 py-2 text-sm font-semibold text-white transition hover:bg-primary-700 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {isBorrowing ? 'Borrowing…' : 'Borrow e-book'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => openBookDetails(book)}
                      className="mt-4 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm font-semibold text-gray-700 transition hover:bg-gray-50"
                    >
                      {isDigital ? 'View e-book details' : 'Borrow at library desk'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => openBookDetails(book)}
                    className="mt-2 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm font-semibold text-gray-700 transition hover:border-primary-300 hover:bg-primary-50"
                  >
                    View Details
                  </button>
                </div>
              </article>
            );
          })}
          {allBooks.length === 0 && <div className="col-span-full text-center py-12 text-gray-500">No books found</div>}
        </div>
      )}
        </>
      )}

      <Modal
        open={!!bookDetails}
        onClose={() => setBookDetails(null)}
        title={bookDetails?.book?.title || 'Book information'}
        size="lg"
      >
        {bookDetails && (
          <div className="space-y-5">
            {detailsLoading ? (
              <p className="py-6 text-center text-sm text-gray-500">Loading book information...</p>
            ) : (
              <>
                <dl className="grid grid-cols-1 gap-3 rounded-xl bg-gray-50 p-4 text-sm sm:grid-cols-2">
                  {[
                    ['Author', bookDetails.book.author],
                    ['Category', bookDetails.book.category || bookDetails.book.section],
                    ['Subject', bookDetails.book.subject],
                    ['Class / Grade', bookDetails.book.grade_level],
                    ['ISBN', bookDetails.book.isbn],
                    ['Publisher', bookDetails.book.publisher],
                    ['Publication year', bookDetails.book.publish_year],
                    ['Shelf location', bookDetails.book.shelf_location]
                  ].map(([label, value]) => (
                    <div key={label}>
                      <dt className="text-xs font-semibold uppercase tracking-wide text-gray-500">{label}</dt>
                      <dd className="mt-0.5 text-gray-800">{value || '—'}</dd>
                    </div>
                  ))}
                </dl>
                {bookDetails.book.description && (
                  <div>
                    <h3 className="text-sm font-semibold text-gray-800">Description</h3>
                    <p className="mt-1 whitespace-pre-wrap text-sm text-gray-600">{bookDetails.book.description}</p>
                  </div>
                )}
                {bookDetails.book._type === 'digital' &&
                  bookDetails.book.access_mode === 'READ_ONLY' && (
                  <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs text-emerald-700">
                    This is a read-only e-book — you can read it online from the My E-books page.
                  </p>
                )}
              {bookDetails.book._type === 'digital' &&
                  bookDetails.book.access_mode !== 'READ_ONLY' && (
                  <div>
                    {borrowedEbookIds.has(bookDetails.book.id) ? (
                      <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-700">
                        You are currently borrowing this e-book — read it in My E-books.
                      </p>
                    ) : (
                      <button
                        type="button"
                        onClick={() => openBorrow(bookDetails.book)}
                        className="w-full rounded-lg bg-gradient-to-r from-primary-600 to-blue-500 py-2.5 text-sm font-semibold text-white transition hover:opacity-90"
                      >
                        Borrow E-book
                      </button>
                    )}
                  </div>
                )}
                {bookDetails.book._type !== 'digital' && (
                  <section>
                    <h3 className="text-sm font-semibold text-gray-800">Individual copies</h3>
                    <p className="mt-1 text-xs text-gray-500">
                      To borrow a copy, bring your library card to the library — the librarian scans your card and the book's barcode to issue it.
                    </p>
                    {bookDetails.copies.length ? (
                      <ul className="mt-2 divide-y divide-gray-100 rounded-lg border border-gray-200">
                        {bookDetails.copies.map((copy) => (
                          <li key={copy.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                            <span className="font-mono text-gray-700">{copy.copy_code}</span>
                            <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                              copy.status === 'AVAILABLE' ? 'bg-emerald-50 text-emerald-700'
                                : copy.status === 'RETIRED' ? 'bg-gray-100 text-gray-500'
                                  : 'bg-amber-50 text-amber-700'
                            }`}>{copy.status}</span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="mt-2 rounded-lg border border-gray-200 px-3 py-4 text-center text-sm text-gray-500">No copies are registered for this title.</p>
                    )}
                  </section>
                )}
              </>
            )}
          </div>
        )}
      </Modal>

      {/* Confirm returning a book you borrowed */}
      <Modal open={!!returnTarget} onClose={() => setReturnTarget(null)} title="Return This Book">
        {returnTarget && (() => {
          const due = loanDueLabel(returnTarget);
          const over = loanOverdue(returnTarget);
          const busy = returningId === returnTarget.id;
          return (
            <div>
              <p className="text-sm text-gray-600 mb-4">
                You are returning this book. Please hand it in at the library desk so the librarian
                can check its condition.
              </p>

              <div className="bg-slate-50 rounded-xl p-4 mb-4 space-y-1.5">
                <p className="font-semibold text-gray-800 text-sm">{returnTarget.title}</p>
                <div className="flex justify-between text-sm">
                  <span className="text-gray-600">Copy code</span>
                  <span className="font-mono text-gray-800">{returnTarget.copy_code}</span>
                </div>
                <div className="flex justify-between text-sm">
                  <span className="text-gray-600">Type</span>
                  <span className="font-semibold text-gray-800">
                    {isDigitalLoan(returnTarget) ? 'Digital E-Book' : 'Hard Copy'}
                  </span>
                </div>
                <div className="flex justify-between text-sm">
                  <span className="text-gray-600">Due date</span>
                  <span className="font-semibold text-gray-800">
                    {new Date(returnTarget.due_date).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}
                  </span>
                </div>
                <div className="flex justify-between text-sm">
                  <span className="text-gray-600">Status</span>
                  <span className={`font-semibold ${due.tone}`}>{due.text}</span>
                </div>
              </div>

              {over ? (
                <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-800">
                  This book is overdue. A late-return fine will be added to your account and must be
                  paid before you can borrow again.
                </div>
              ) : (
                <div className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs text-emerald-800">
                  On time — no fine will be charged for this return.
                </div>
              )}

              <div className="flex gap-3">
                <button
                  onClick={() => setReturnTarget(null)}
                  disabled={busy}
                  className="flex-1 py-2.5 rounded-lg border border-gray-300 text-gray-600 text-sm font-medium hover:bg-gray-50 transition disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  onClick={confirmReturnBook}
                  disabled={busy}
                  className={`flex-1 py-2.5 rounded-lg text-white text-sm font-medium transition ${
                    busy ? 'bg-primary-500 cursor-wait' : 'bg-primary-600 hover:bg-primary-700'
                  }`}
                >
                  {busy ? 'Returning...' : 'Confirm Return'}
                </button>
              </div>
            </div>
          );
        })()}
      </Modal>

      {/* ===== Borrow Modal (confirm / success + pay) ===== */}
      <Modal open={!!pending || !!success} onClose={closePending} title={success ? 'Borrow Successful' : 'Confirm Borrow'}>
        {success ? (
          <div>
            <div className="flex flex-col items-center text-center mb-5">
              <span className="w-14 h-14 rounded-full bg-green-100 text-green-600 flex items-center justify-center text-3xl mb-3 animate-bounce-soft"></span>
              <h4 className="font-bold text-gray-800">{success.book.title}</h4>
              <p className="text-sm text-gray-500 mt-1">borrowed successfully</p>
              {success.copyCode && <span className="mt-2 px-3 py-1 bg-slate-100 rounded-full text-xs font-mono text-gray-600">{success.copyCode}</span>}
              <div className="mt-4 bg-slate-50 rounded-xl px-5 py-3 w-full">
                <div className="flex justify-between text-sm">
                  <span className="text-gray-600">Return by</span>
                  <span className="font-semibold text-gray-800">
                    {success.dueDate && new Date(success.dueDate).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}
                  </span>
                </div>
                <div className="flex justify-between text-sm mt-2">
                  <span className="text-gray-600">Borrow count</span>
                  <span className="font-semibold text-gray-800">{success.borrowCount} / {success.borrowLimit}</span>
                </div>
                {success.book.access_mode !== 'READ_ONLY' && (
                  <div className={`mt-3 px-3 py-2 rounded-lg text-xs flex items-center gap-2 ${
                    downloadedIds.has(success.book.id) ? 'bg-emerald-50 text-emerald-700' : 'bg-blue-50 text-blue-700'
                  }`}>
                    {downloadedIds.has(success.book.id)
                      ? ' Downloaded to this device — readable offline'
                      : ' Saving book to this device — readable offline'}
                  </div>
                )}
                {success.book.access_mode === 'READ_ONLY' && (
                  <div className="mt-3 px-3 py-2 rounded-lg bg-amber-50 text-amber-700 text-xs">
                     This book can only be read online (in My E-books or the reader) — copying & downloading are disabled.
                  </div>
                )}
              </div>
            </div>

            {hasUnpaid ? (
              <div className="border-t pt-4">
                <div className="flex items-center justify-between mb-3">
                  <h5 className="font-semibold text-gray-800"> Pay Outstanding Fines</h5>
                  <span className="text-sm font-bold text-red-600">{unpaidLabel}</span>
                </div>
                <form onSubmit={handlePayFines} className="space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-gray-600 mb-1">Payment Method *</label>
                    <select
                      value={payForm.method}
                      onChange={(e) => setPayForm({ ...payForm, method: e.target.value })}
                      className="w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-primary-500 focus:outline-none"
                    >
                      <option value="CASH">Cash</option>
                      <option value="MOBILE_MONEY">Mobile Money</option>
                      <option value="BANK_TRANSFER">Bank Transfer</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-600 mb-1">Reference (optional)</label>
                    <input
                      value={payForm.reference}
                      onChange={(e) => setPayForm({ ...payForm, reference: e.target.value })}
                      placeholder="e.g. MoMo transaction ID"
                      className="w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-primary-500 focus:outline-none"
                    />
                  </div>
                  <div className="flex gap-3">
                    <button
                      type="button"
                      onClick={closePending}
                      className="flex-1 py-2.5 rounded-lg border border-gray-300 text-gray-600 text-sm font-medium hover:bg-gray-50 transition"
                    >
                      Later
                    </button>
                    <button
                      type="submit"
                      disabled={paying}
                      className="flex-1 py-2.5 rounded-lg bg-gradient-to-r from-green-600 to-emerald-500 text-white text-sm font-medium hover:opacity-90 transition disabled:opacity-60"
                    >
                      {paying ? 'Paying...' : `Pay ${unpaidLabel}`}
                    </button>
                  </div>
                </form>
              </div>
            ) : (
              <div className="border-t pt-4 flex justify-end">
                <button onClick={closePending} className="px-6 py-2.5 rounded-lg bg-gradient-to-r from-primary-600 to-blue-500 text-white text-sm font-medium hover:opacity-90 transition">
                  Done
                </button>
              </div>
            )}
          </div>
        ) : pending && (
          <div>
            <div className="flex gap-4 mb-5">
              <div className="w-20 h-28 rounded-lg overflow-hidden bg-gradient-to-br from-primary-100 to-blue-100 flex items-center justify-center shrink-0">
                {pending.book.cover_image ? (
                  <img
                    src={publicUrl(pending.book.cover_image)}
                    alt={pending.book.title}
                    className="w-full h-full object-cover"
                    onError={(e) => { e.currentTarget.style.display = 'none'; e.currentTarget.parentElement.textContent = ''; }}
                  />
                ) : <span className="text-3xl"></span>}
              </div>
              <div className="min-w-0">
                <h4 className="font-semibold text-gray-800 text-sm">{pending.book.title}</h4>
                <p className="text-xs text-gray-500 mt-0.5">{pending.book.author || 'Unknown'}</p>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                <span className="inline-block px-2 py-0.5 bg-blue-100 text-blue-700 rounded text-xs">E-book</span>
                {pending.book.section && (
                  <span className="inline-block px-2 py-0.5 bg-violet-100 text-violet-700 rounded text-xs font-medium"> Section: {pending.book.section}</span>
                )}
                {pending.isDigital && (() => { const b = accessModeBadge(pending.book.access_mode); return (
                  <span className={`inline-block px-2 py-0.5 rounded text-xs font-medium ${b.className}`}>
                    {b.label}
                  </span>
                ); })()}
                </div>
              </div>
            </div>

            <div className="bg-slate-50 rounded-xl p-4 mb-5 space-y-3">
              <div className="flex justify-between items-center">
                <span className="text-sm text-gray-600">Borrowing period</span>
                <select
                  value={loanDays}
                  onChange={(e) => setLoanDays(Number(e.target.value))}
                  className="text-sm border rounded-lg px-2 py-1 focus:ring-2 focus:ring-primary-500 focus:outline-none"
                >
                  <option value={7}>7 days</option>
                  <option value={14}>14 days</option>
                  <option value={21}>21 days</option>
                  <option value={30}>30 days</option>
                </select>
              </div>

              <div className="flex justify-between items-center">
                <span className="text-sm text-gray-600">Return deadline</span>
                <span className="text-sm font-semibold text-gray-800">
                  {dueDate.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}
                  {' '}
                  {dueDate.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}
                </span>
              </div>

              <div className="flex justify-between items-center">
                <span className="text-sm text-gray-600">Your borrow slots</span>
                <span className={`text-sm font-semibold ${slotsLeft <= 0 ? 'text-red-600' : slotsLeft === 1 ? 'text-amber-600' : 'text-emerald-600'}`}>
                  {activeCount} / {limit} used — {slotsLeft} left
                </span>
              </div>

              <div className="border-t pt-3">
                <p className="text-xs text-gray-500 leading-relaxed">
                   The e-book is issued to your account the moment you confirm and saved to this device for offline reading.
                </p>
              </div>
            </div>

            {hasUnpaid && (
              <div className="mb-5 rounded-xl border-2 border-red-200 bg-red-50 p-4">
                <div className="flex items-center justify-between mb-3">
                  <h5 className="font-semibold text-red-700 flex items-center gap-2"> Pay outstanding fines to borrow</h5>
                  <span className="text-sm font-bold text-red-600">{unpaidLabel}</span>
                </div>
                <p className="text-xs text-red-600/80 mb-3">Borrowing is blocked until your outstanding fines are paid.</p>
                <form onSubmit={handlePayFines} className="space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-gray-600 mb-1">Payment Method *</label>
                    <select
                      value={payForm.method}
                      onChange={(e) => setPayForm({ ...payForm, method: e.target.value })}
                      className="w-full px-3 py-2 border rounded-lg text-sm bg-white focus:ring-2 focus:ring-primary-500 focus:outline-none"
                    >
                      <option value="CASH">Cash</option>
                      <option value="MOBILE_MONEY">Mobile Money</option>
                      <option value="BANK_TRANSFER">Bank Transfer</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-600 mb-1">Reference (optional)</label>
                    <input
                      value={payForm.reference}
                      onChange={(e) => setPayForm({ ...payForm, reference: e.target.value })}
                      placeholder="e.g. MoMo transaction ID"
                      className="w-full px-3 py-2 border rounded-lg text-sm bg-white focus:ring-2 focus:ring-primary-500 focus:outline-none"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={paying}
                    className="w-full py-2.5 rounded-lg bg-gradient-to-r from-green-600 to-emerald-500 text-white text-sm font-medium hover:opacity-90 transition disabled:opacity-60"
                  >
                    {paying ? 'Paying...' : `Pay ${unpaidLabel} & Continue`}
                  </button>
                </form>
              </div>
            )}

            {borrowBlockReason && (
              <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-800">
                {borrowBlockReason}
              </div>
            )}

            <div className="flex gap-3">
              <button
                onClick={closePending}
                className="flex-1 py-2.5 rounded-lg border border-gray-300 text-gray-600 text-sm font-medium hover:bg-gray-50 transition"
              >
                Cancel
              </button>
              <button
                onClick={confirmBorrow}
                disabled={borrowingId === pending.book.id || !!borrowBlockReason}
                className={`flex-1 py-2.5 rounded-lg text-white text-sm font-medium transition ${
                  borrowBlockReason
                    ? 'bg-gray-300 cursor-not-allowed'
                    : borrowingId === pending.book.id
                      ? 'bg-primary-400'
                      : 'bg-gradient-to-r from-primary-600 to-blue-500 hover:opacity-90'
                }`}
              >
                {borrowingId === pending.book.id
                  ? 'Borrowing...'
                  : hasUnpaid && borrowBlockReason
                    ? 'Pay fines to continue'
                    : borrowBlockReason
                      ? 'Borrowing blocked'
                      : 'Confirm Borrow'}
              </button>
            </div>
          </div>
        )}
      </Modal>

    </UserLayout>
  );
};

export default BrowseBooks;