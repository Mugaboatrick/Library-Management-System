import React, { useState, useEffect, useMemo, useRef } from 'react';
import AdminLayout from '../../components/layout/AdminLayout';
import Modal from '../../components/common/Modal';
import UserAvatar from '../../components/common/UserAvatar';
import { borrowService, bookService, ebookService, userService, publicUrl, fetchAllPages } from '../../services';
import { useLibraryUpdates } from '../../hooks/useLibraryUpdates';
import useUsbScanner from '../../hooks/useUsbScanner';
import UsbScannerField from '../../components/common/UsbScannerField';
import StudentSearch from '../../components/admin/StudentSearch';
import { baseScanConfig, qrSquareBox, linearBox, BOOK_FORMATS, QR_FORMATS, playScanBeep, cameraErrorMessage } from '../../utils/scannerConfig';
import { FineBadge, LoanDeadline, daysLeft as loanDaysLeft, isOverdueLoan, isDueSoon, deadlineLabel, formatDueDate } from '../../components/common/LoanDeadline';
import { notifications as toast } from '../../utils/notifications';
import { formatCurrency, formatCurrencyTotals } from '../../utils/currency';
import { CircleAlert, CircleCheck } from 'lucide-react';

// Library policy for a damaged book: this share of its official replacement
// value is charged (a lost copy is always charged in full). Mirrors
// DAMAGE_CHARGE_PERCENT in backend/utils/fineUtils.js so the amount shown to
// the librarian before they confirm matches what the server charges.
const DAMAGE_CHARGE_PERCENT = 50;

// The same ladder, used to preview a charge before the return is saved. Like
// DAMAGE_CHARGE_PERCENT these are fallbacks; the authoritative percentages are
// read from the server (see the `policy` state) and every amount charged comes
// from the book's configured value on the backend, never from here.
const SEVERE_DAMAGE_CHARGE_PERCENT = 100;

// The condition options offered at a return, mirroring CONDITIONS in
// backend/utils/fineUtils.js. The server's copy (GET /borrowings/policy) is
// preferred at runtime so the dropdown can never offer an option the backend
// does not know how to price; these are the fallback and the ordering.
const CONDITION_RULES = {
  GOOD: { label: 'Good / No Damage — no fine', chargeType: null, percent: 0, rank: 0 },
  FAIR: { label: 'Fair — minor wear, no fine', chargeType: null, percent: 0, rank: 1 },
  DAMAGED: { label: 'Damaged — charge from the book\'s official value', chargeType: 'DAMAGE', percent: DAMAGE_CHARGE_PERCENT, rank: 2 },
  SEVERELY_DAMAGED: { label: 'Severely Damaged — charge the full official value', chargeType: 'SEVERE_DAMAGE', percent: SEVERE_DAMAGE_CHARGE_PERCENT, rank: 3 },
  NEEDS_REPAIR: { label: 'Needs Repair — no fine', chargeType: null, percent: 0, rank: 4 },
  LOST: { label: 'Lost — charge the full official value', chargeType: 'LOSS', percent: 100, rank: 5 }
};
const CONDITION_ORDER = ['GOOD', 'FAIR', 'DAMAGED', 'SEVERELY_DAMAGED', 'NEEDS_REPAIR', 'LOST'];

// Fallback only. The fine rate is normally read from GET /borrowings/policy so
// the desk always shows the rate the server charges; this value is what the hint
// text uses in the brief moment before that request resolves, and if it fails.
const DAILY_FINE_RATE = 100;

// Every scanner target that points at a BOOK must be configured for LINEAR
// 1-D barcodes, because that is the only kind of symbol we print on a book
// label. 'customer' is the sole QR target (member cards are QR codes).
// Keeping this in one place stops the window shape and the decoder format
// from drifting apart, which silently made the confirm scan unreadable.
const BOOK_SCAN_TARGETS = ['book', 'pagebook', 'returnbook'];
const isBookScanTarget = (target) => BOOK_SCAN_TARGETS.includes(target);

// The in-modal confirm scan ('book') is the one target that is NOT fixed-format:
// it re-reads whichever symbol the book actually has. A digital e-book is
// confirmed with its stored QR, while a physical copy is confirmed with the
// printed 1-D label. Classifying every 'book' scan as linear made the digital
// confirm step impossible — the decoder was never allowed to look for a QR.
const isQrScanTarget = (target, pendingBook) => {
  if (target === 'customer') return true;
  if (target === 'book') return Boolean(pendingBook && pendingBook.isDigital);
  // 'pagebook' and 'returnbook' always point at a physical copy, so they read
  // the printed 1-D label. Anything unrecognised falls back the same way: a QR
  // is the narrower guess, and the decoder is far more likely to be pointed at a
  // book label than at a member card.
  return false;
};

// The database keeps the existing TEACHER role so accounts, permissions and
// borrowing rules stay intact. In this desk workflow that role is presented as
// Teacher, and students keep their own card-based flow.
const roleLabel = (role) => ({
  STUDENT: 'Student',
  TEACHER: 'Teacher',
  GUEST: 'Guest',
  LIBRARIAN: 'Librarian'
}[String(role || '').toUpperCase()] || role || '—');

const requestErrorMessage = (error, resource) => {
  const status = error?.response?.status;
  if (status === 401) return 'Your session has expired. Sign in again.';
  if (status === 403) return `You do not have permission to retrieve ${resource}.`;
  if (status === 400 || status === 422) {
    return error.response?.data?.message || `The request for ${resource} is invalid.`;
  }
  if (status >= 500) return `${resource} service is temporarily unavailable. Try again.`;
  if (error?.request) return `Unable to reach the ${resource} service. Check the server connection and try again.`;
  return error?.response?.data?.message || `Unable to retrieve ${resource}.`;
};

const teacherSearchErrorMessage = (error) => {
  const status = error?.response?.status;
  if (status === 401) return 'Your session has expired. Sign in again.';
  if (status === 403) return 'You do not have permission to search teachers.';
  if (status === 400 || status === 422) {
    return error.response?.data?.message || 'Enter a valid teacher search.';
  }
  if (status === 503) return 'Teacher search service is temporarily unavailable.';
  if (status >= 500) return 'Unable to retrieve teacher records. Try again.';
  if (error?.request) return 'Unable to reach the teacher search service. Check the server and try again.';
  return error?.response?.data?.message || 'Teacher search failed because of an application error.';
};

// Everything the member's card says, retrieved and shown the moment their card
// is scanned — name, ID, email, role and class/grade.
const MemberDetails = ({ user }) => (
  <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
    {[
      ['First Name', user.first_name],
      ['Last Name', user.last_name],
      ['Email', user.email],
      ['Role', roleLabel(user.role)],
      ['Card ID', user.customer_id],
      ['Class / Level', user.education_label || user.secondary_class_name || user.vocational_level_name || user.class_name],
      ['Combination / Program', user.combination_label || user.academic_combination_name || user.vocational_program_name]
    ].map(([k, v]) => (
      <div key={k} className="min-w-0">
        <dt className="text-gray-500">{k}</dt>
        <dd className="font-medium text-gray-700 truncate" title={v || ''}>{v || '—'}</dd>
      </div>
    ))}
  </dl>
);

// The selected teacher member, read back from their registered account. This is
// the verification step: the librarian must be able to see who was selected and
// why they can (or cannot) borrow before any book barcode is scanned.
const TeacherProfileSummary = ({ profile, busy, onChange }) => {
  const { borrower, eligibility, loans = [] } = profile;
  const canBorrow = Boolean(eligibility?.can_borrow);
  const fullName = `${borrower.first_name || ''} ${borrower.last_name || ''}`.trim();

  return (
    <div className="space-y-2.5">
      <div className={`rounded-lg border px-3 py-2.5 ${canBorrow ? 'border-green-200 bg-green-50/50' : 'border-red-200 bg-red-50/60'}`}>
        <div className="flex items-center gap-2.5">
          <UserAvatar user={borrower} size="sm" />
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold text-gray-900 truncate">{fullName}</p>
            <p className="text-xs text-gray-500 font-mono truncate">{borrower.customer_id || borrower.email}</p>
          </div>
          <span className={`shrink-0 rounded-full px-2.5 py-1 text-2xs font-bold ring-1 ${
            canBorrow ? 'bg-green-50 text-green-700 ring-green-200' : 'bg-red-50 text-red-700 ring-red-200'
          }`}>
            {canBorrow ? 'ELIGIBLE' : (eligibility?.code || 'RESTRICTED')}
          </span>
        </div>

        <dl className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs">
          {[
            ['Teacher ID', borrower.customer_id],
            ['Full Name', fullName],
            ['Email', borrower.email],
            ['Phone Number', borrower.phone],
            ['Account Status', borrower.status],
            ['Borrowing Status', canBorrow ? 'Eligible to borrow' : (eligibility?.block_reason || 'Not eligible')],
            ['Current Borrowed Books', `${eligibility?.active_count ?? 0} / ${eligibility?.limit ?? 0}`],
            ['Outstanding / Overdue', `${eligibility?.overdue_count ?? 0} overdue · ${formatCurrencyTotals(eligibility?.unpaid_fines_by_currency || { RWF: Number(eligibility?.unpaid_fines || 0) })}`]
          ].map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-gray-500">{label}</dt>
              <dd className={`font-medium text-gray-700 ${label === 'Teacher ID' ? 'font-mono' : ''} ${label === 'Borrowing Status' ? 'line-clamp-2' : 'truncate'}`} title={String(value ?? '')}>
                {value || '—'}
              </dd>
            </div>
          ))}
        </dl>

        {!canBorrow && eligibility?.block_reason && (
          <p role="alert" className="mt-2 rounded-lg border border-red-200 bg-white px-2.5 py-2 text-xs font-medium text-red-700">
            {eligibility.block_reason} Borrowing is blocked until this is resolved.
          </p>
        )}
      </div>

      {loans.length > 0 && (
        <div className="rounded-lg border border-amber-200 bg-white overflow-hidden">
          <p className="px-3 py-1.5 bg-amber-50 text-xs font-semibold text-amber-700">
            Books currently borrowed ({loans.length})
          </p>
          <div className="divide-y divide-gray-100">
            {loans.map((loan) => (
              <div key={loan.id} className="px-3 py-2 flex items-start gap-2">
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-semibold text-gray-800 truncate">{loan.title}</p>
                  <p className="text-2xs text-gray-500 font-mono truncate">{loan.copy_code}</p>
                  <p className="text-2xs text-gray-500">Due {formatDueDate(loan.due_date)}</p>
                </div>
                <span className={`shrink-0 rounded-full px-2 py-0.5 text-2xs font-bold ${
                  Number(loan.days_overdue) > 0 ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-700'
                }`}>
                  {Number(loan.days_overdue) > 0 ? `${loan.days_overdue} DAY${Number(loan.days_overdue) === 1 ? '' : 'S'} OVERDUE` : loan.status}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      <button
        type="button"
        onClick={onChange}
        disabled={busy}
        className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm font-semibold text-gray-700 transition hover:bg-gray-50 disabled:opacity-50"
      >
        Change selected teacher member
      </button>
    </div>
  );
};

const AdminBorrow = () => {
  const [books, setBooks] = useState([]);
  const [ebooks, setEbooks] = useState([]);
  const [users, setUsers] = useState([]);
  const [activeLoans, setActiveLoans] = useState([]);
  const [requests, setRequests] = useState([]);
  const [approvingId, setApprovingId] = useState(null);
  const [customer, setCustomer] = useState(null);
  const [pending, setPending] = useState(null);
  const [loanDays, setLoanDays] = useState(14);
  // Set when the librarian picks an exact return date instead of a period.
  // Empty string means "use the borrowing period above".
  const [customDueDate, setCustomDueDate] = useState('');
  // Loan policy comes from the server: the fine rate shown to the librarian
  // must be the rate that will actually be charged, never a copy kept in the UI.
  const [policy, setPolicy] = useState(null);
  // Borrowing limits come from the server; the desk must never display a
  // different ceiling from the one the API enforces.
  const [roleLimits, setRoleLimits] = useState({ STUDENT: 30, TEACHER: 30, GUEST: 30 });

  // Borrower identification method: students use their existing QR library
  // card; teacher are found by name because they have no teacher/teacher card in
  // this workflow. `teacherProfile` is the verified account read back from the
  // server, not form input — nothing here writes to the user record.
  const [borrowerType, setBorrowerType] = useState('STUDENT');
  const [teacherQuery, setTeacherQuery] = useState('');
  const [teacherResults, setTeacherResults] = useState([]);
  const [teacherSearching, setTeacherSearching] = useState(false);
  const [teacherError, setTeacherError] = useState('');
  const [teacherProfile, setTeacherProfile] = useState(null);
  const [teacherSelectBusy, setTeacherSelectBusy] = useState(null);
  // Manual student lookup is an additional way to pick the same registered
  // STUDENT account. Scanning a student card remains available at all times.
  const [studentSelectBusy, setStudentSelectBusy] = useState(null);

  // Deadline change: { loan, value } while the dialog is open, otherwise null.
  const [dueEdit, setDueEdit] = useState(null);
  const [dueEditBusy, setDueEditBusy] = useState(false);

  const openDueEdit = (loan) => {
    const d = new Date(loan.due_date);
    const p = (n) => String(n).padStart(2, '0');
    const asInput = (date) => `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
    const invalid = Number.isNaN(d.getTime());

    // A deadline in the past cannot be re-selected — the server refuses a date
    // that is not in the future, and the picker blocks it. Start the dialog on
    // the next sensible day instead, and show the missed date alongside it so
    // the librarian can see what they are moving away from.
    const missed = !invalid && loanDaysLeft(loan) < 0;
    const start = invalid || missed
      ? (() => { const n = new Date(); n.setDate(n.getDate() + 1); return asInput(n); })()
      : asInput(d);

    setDueEdit({ loan, value: start, missed, currentDue: invalid ? null : asInput(d) });
  };

  // Move a live loan's deadline. The server owns the fine rules, so the response
  // (not the form) decides what the new deadline and any withdrawn fine are.
  const saveDueEdit = async () => {
    if (!dueEdit?.value) return;
    setDueEditBusy(true);
    try {
      const res = await borrowService.updateDueDate(dueEdit.loan.id, { due_date: dueEdit.value });
      const info = res.data?.loan;
      toast.success(res.data.message || 'Return date updated.');
      if (info?.fine_withdrawn > 0) {
        toast.info(`The overdue fine of ${info.fine_withdrawn} RWF was withdrawn.`, { autoClose: 9000 });
      }
      setDueEdit(null);
      await load();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not change the return date');
    } finally {
      setDueEditBusy(false);
    }
  };

  useEffect(() => {
    borrowService.policy()
      .then((r) => {
        if (r.data?.policy) {
          setPolicy(r.data.policy);
          if (r.data.policy.default_loan_days) setLoanDays(r.data.policy.default_loan_days);
        }
      })
      .catch(() => { /* the desk works fine without the hint text */ });
    userService.limits()
      .then((r) => {
        if (r.data?.limits) setRoleLimits(r.data.limits);
      })
      .catch(() => { /* fall back to the same 30-book ceiling */ });
  }, []);
  const [scannedCopy, setScannedCopy] = useState(null);
  const [borrowingId, setBorrowingId] = useState(null);
  const [success, setSuccess] = useState(null);
  // Prominent in-page feedback for borrow/return operations
  const [borrowFeedback, setBorrowFeedback] = useState(null); // { type: 'success'|'error', title, message, details: {...}, ts }
  const [returnFeedback, setReturnFeedback] = useState(null); // { type: 'success'|'error', title, message, details: {...}, ts }
  const [retForm, setRetForm] = useState({ copy_code: '', condition: '', condition_note: '', unavailable: false });
  const [pageCopyCode, setPageCopyCode] = useState('');
  // Plain barcode inputs used after the scanner overlay closes. Auto-focusing
  // them lets a librarian scan the next book without touching the mouse.
  const pageCopyInputRef = useRef(null);
  const returnCopyInputRef = useRef(null);
  // In-flight guards. React state is async, so a fast double scan/click can
  // still observe `false` and start the same lookup twice. Refs are immediate.
  const pageScanBusyRef = useRef(false);
  const returnLookupBusyRef = useRef(false);
  const returnBusyRef = useRef(false);
  const borrowBusyRef = useRef(false);
  // Return details are resolved from the active loan for the scanned copy.
  const [retCustomer, setRetCustomer] = useState(null);
  const [retCardInput, setRetCardInput] = useState('');
  const [retVerified, setRetVerified] = useState(null);
  const [retMismatch, setRetMismatch] = useState('');
  // Optional return helper: find a student by name/ID and list their active
  // loans. Returning still goes through the same scanned-copy lookup and rules.
  const [retStudentLoans, setRetStudentLoans] = useState([]);
  const [retStudentSearchActive, setRetStudentSearchActive] = useState(false);
  const [retStudentSelectBusy, setRetStudentSelectBusy] = useState(null);
  const [returningBusy, setReturningBusy] = useState(false);
  const [returnLookupBusy, setReturnLookupBusy] = useState(false);

  // On-loan view state
  const [loanSearch, setLoanSearch] = useState('');
  const [loanFilter, setLoanFilter] = useState('ALL');

  // QR scanner state
  const [Html5QrcodePlugin, setHtml5QrcodePlugin] = useState(null);
  const [scannerActive, setScannerActive] = useState(false);
  const [scannerMode, setScannerMode] = useState('usb');
  const [cameraStarting, setCameraStarting] = useState(false);
  const [scannerError, setScannerError] = useState(null);
  const [scanStatus, setScanStatus] = useState('');
  const [scanTarget, setScanTarget] = useState(null);
  const scanTargetRef = useRef(null);
  // Full camera release of the previous session; the next start waits on it,
  // so switching scan sections never leaves two sessions fighting the camera.
  const stoppingRef = useRef(null);
  // The confirm scanner must know whether the pending book is digital, because
  // that decides the symbol it is allowed to decode. Read through a ref so the
  // value is current at the moment the scanner is configured, not the value
  // captured when the effect was created.
  const pendingBookRef = useRef(null);
  pendingBookRef.current = pending;
  const scannerInstanceRef = useRef(null);
  const usbScanner = useUsbScanner({
    minLength: 3,
    maxLength: 2048,
    onScan: async (text) => {
      const target = scanTargetRef.current;
      let handled = true;
      try {
        handled = (await handleDecoded(text, target)) !== false;
      } finally {
        // A failed desk lookup keeps the scanner open so the operator can
        // immediately rescan the same (or the next) barcode. A handled scan
        // closes the overlay and moves on to the confirm/review step.
        if (handled) stopScanner({ restoreFocus: false });
      }
      return handled;
    }
  });

  const loadUsers = async () => {
    try {
      const members = await fetchAllPages(
        (page, limit) => userService.list({ page, limit }),
        300
      );
      setUsers(members.filter((member) => !['LIBRARIAN', 'SUPER_ADMIN'].includes(member.role)));
    } catch (error) {
      setUsers([]);
      toast.error(requestErrorMessage(error, 'member records'));
    }
  };

  const load = async () => {
    try {
      const [bookRows, ebookRows, borrowedRows, overdueRows, requestedRows] = await Promise.all([
        fetchAllPages((page, limit) => bookService.list({ page, limit }), 100),
        fetchAllPages((page, limit) => ebookService.list({ page, limit }), 100),
        fetchAllPages((page, limit) => borrowService.list({ status: 'BORROWED', page, limit }), 200),
        fetchAllPages((page, limit) => borrowService.list({ status: 'OVERDUE', page, limit }), 200),
        fetchAllPages((page, limit) => borrowService.list({ status: 'REQUESTED', page, limit }), 100)
      ]);
      setBooks(bookRows.filter((book) => (book.category || '').toLowerCase() !== 'digital').map((book) => ({ ...book, _type: 'physical' })));
      setEbooks(ebookRows.map((ebook) => ({ ...ebook, _type: 'digital' })));
      const loans = [...borrowedRows, ...overdueRows];
      loans.sort((a, b) => new Date(a.due_date || 0) - new Date(b.due_date || 0));
      setActiveLoans(loans);
      setRequests(requestedRows);
    } catch (err) {
      setBooks([]);
      setEbooks([]);
      setActiveLoans([]);
      setRequests([]);
      toast.error(requestErrorMessage(err, 'Borrow/Return records'));
    }
  };

  useEffect(() => {
    loadUsers();
    load();
    import('html5-qrcode').then(m => setHtml5QrcodePlugin(() => m.Html5Qrcode)).catch(() => setScannerActive(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Live desk: loans and availability update the moment anything changes
  // anywhere (this desk, another desk, or a member's own device).
  useLibraryUpdates(load);

  // With a borrower verified, the librarian's next action is the book scan.
  // Focus the plain barcode box so a USB scan goes straight into it even when
  // the scanner overlay is not open.
  useEffect(() => {
    if (!customer?.id) return;
    window.setTimeout(() => pageCopyInputRef.current?.focus(), 0);
  }, [customer?.id]);

  // Teacher name search. Debounced so typing a full name does not fire a request
  // per keystroke; the server performs the partial match on first, last and full
  // name and returns one row per registered teacher account.
  useEffect(() => {
    if (borrowerType !== 'TEACHER') return undefined;
    const query = teacherQuery.trim().replace(/\s+/g, ' ');
    if (query.length < 2) {
      setTeacherResults([]);
      setTeacherSearching(false);
      setTeacherError('');
      return undefined;
    }

    let cancelled = false;
    setTeacherSearching(true);
    setTeacherError('');
    const timer = setTimeout(async () => {
      try {
        const res = await borrowService.searchTeachers(query);
        if (!Array.isArray(res.data?.data)) {
          throw new Error('The teacher search response did not contain a result list.');
        }
        if (!cancelled) setTeacherResults(res.data.data);
      } catch (err) {
        if (!cancelled) {
          setTeacherResults([]);
          setTeacherError(teacherSearchErrorMessage(err));
        }
      } finally {
        if (!cancelled) setTeacherSearching(false);
      }
    }, 300);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [borrowerType, teacherQuery]);

  const resetBorrowerSelection = () => {
    setCustomer(null);
    setPending(null);
    setScannedCopy(null);
    setBorrowFeedback(null);
  };

  const switchBorrowerType = (type) => {
    if (type === borrowerType) return;
    setBorrowerType(type);
    resetBorrowerSelection();
    setTeacherProfile(null);
    setTeacherResults([]);
    setTeacherQuery('');
    setTeacherError('');
    setStudentSelectBusy(null);
  };

  // Selecting a search result verifies the account on the server before the
  // desk can scan anything. The returned borrower/eligibility/loans objects are
  // the database record; only `customer` (the transaction target) is set when
  // the account is actually allowed to borrow. The borrow endpoint repeats every
  // check transactionally, so this is not the only guard.
  const selectTeacherMember = async (member) => {
    if (teacherSelectBusy) return;
    setTeacherSelectBusy(member.id);
    setTeacherError('');
    try {
      const res = await borrowService.borrowerStatus(member.id);
      const borrower = res.data?.borrower;
      const eligibility = res.data?.eligibility;
      if (!borrower || !eligibility) {
        throw new Error('Teacher borrowing details were not returned.');
      }

      setTeacherProfile({
        borrower,
        eligibility,
        loans: res.data?.loans || []
      });
      setTeacherResults([]);
      setTeacherQuery('');

      if (eligibility.can_borrow) {
        setCustomer({
          ...member,
          ...borrower,
          active_borrowings: eligibility.active_count
        });
        toast.success(`${borrower.first_name} ${borrower.last_name || ''} selected — verify the details, then scan the book.`);
      } else {
        setCustomer(null);
        toast.error(eligibility.block_reason || 'This teacher account cannot borrow books right now.');
      }
    } catch (err) {
      setTeacherProfile(null);
      setCustomer(null);
      toast.error(err.response?.data?.message || err.message || 'Could not load this teacher account.');
    } finally {
      setTeacherSelectBusy(null);
    }
  };

  const changeTeacherMember = () => {
    resetBorrowerSelection();
    setTeacherProfile(null);
    setTeacherResults([]);
    setTeacherQuery('');
    setTeacherError('');
  };

  // Manual student selection follows the same verification path as a scanned
  // card: the server returns the real account and current eligibility before
  // the student becomes the active borrower. Nothing is selected automatically.
  const selectStudentMember = async (member) => {
    if (studentSelectBusy) return;
    setStudentSelectBusy(member.id);
    try {
      const res = await borrowService.borrowerStatus(member.id);
      const borrower = res.data?.borrower;
      const eligibility = res.data?.eligibility;
      if (!borrower || !eligibility) {
        throw new Error('Student borrowing details were not returned.');
      }

      if (!eligibility.can_borrow) {
        setCustomer(null);
        toast.error(eligibility.block_reason || 'This student account cannot borrow books right now.');
        return;
      }

      setCustomer({
        ...member,
        ...borrower,
        active_borrowings: eligibility.active_count
      });
      setPending(null);
      setScannedCopy(null);
      setBorrowFeedback(null);
      toast.success(
        `${borrower.first_name} ${borrower.last_name || ''} selected — scan the book barcode now.`
      );
    } catch (err) {
      setCustomer(null);
      toast.error(err.response?.data?.message || err.message || 'Could not load this student account.');
    } finally {
      setStudentSelectBusy(null);
    }
  };

  const changeStudentMember = () => {
    resetBorrowerSelection();
    setStudentSelectBusy(null);
  };

  // Keep the verification panel accurate after a transaction changes this
  // teacher member's loan count or overdue state.
  const refreshTeacherProfile = (userId) => {
    if (borrowerType !== 'TEACHER' || !userId) return;
    borrowService.borrowerStatus(userId)
      .then((res) => {
        if (res.data?.borrower && res.data?.eligibility) {
          setTeacherProfile({
            borrower: res.data.borrower,
            eligibility: res.data.eligibility,
            loans: res.data.loans || []
          });
        }
      })
      .catch(() => { /* the next search or selection re-reads the account */ });
  };

  // Cleanup scanner on unmount
  useEffect(() => {
    return () => {
      if (scannerInstanceRef.current) {
        try { scannerInstanceRef.current.stop().catch(() => {}); } catch {}
      }
    };
  }, []);

  // Start scanner only after the #qr-reader div is rendered
  useEffect(() => {
    if (!scannerActive || scannerMode !== 'camera') return;
    setCameraStarting(true);
    // Library not loaded yet (dynamic import is async) — keep the overlay open
    // and this effect will re-run the moment Html5QrcodePlugin becomes ready.
    if (!Html5QrcodePlugin) {
      return;
    }
    if (!window.isSecureContext) {
      toast.error('Camera access requires HTTPS or localhost. Use manual entry.');
      setCameraStarting(false);
      setScannerActive(false);
      return;
    }
    // Reset the remembered camera so a stale device ID can't break start()
    try { localStorage.removeItem('Html5Qrcode_lastUsedCameraId'); } catch {}
    const constraintsList = [
      { facingMode: 'environment' },
      {}
    ];

    // Member cards are QR only; book labels are linear 1-D barcodes. Deciding
    // per target stops the book scanner from locking onto a QR code and vice
    // versa, which is what made "Scan book barcode" feel unreliable. The format
    // lists, fps, resolution and detector all come from the one shared recipe
    // (utils/scannerConfig) so every scanner in the system behaves the same.
    const scanConfig = {
      ...baseScanConfig,
      // The scan window must suit the label shape. A member QR is square and
      // must sit inside a near-square box; a 1-D book barcode is a thin strip
      // that needs a wide, short box. Using one box for both cut whichever
      // shape did not fit, so the decoder reported nothing.
      qrbox: (w, h) => (isQrScanTarget(scanTargetRef.current, pendingBookRef.current)
        ? qrSquareBox(w, h)
        : linearBox(w, h)),
      // Every scanner that points at a PHYSICAL book reads LINEAR barcodes only.
      // That includes the in-modal confirm scan ('book') when the pending loan is
      // a physical copy, not just the two page scanners: it is used to
      // re-confirm the very same physical book, whose label is the printed
      // Code128. Treating it as QR-only meant the confirm step could never read
      // a book the earlier scan had just resolved.
      // A digital e-book confirm scan is the exception and must read QR, as does
      // the member card ('customer').
      formatsToSupport: isQrScanTarget(scanTargetRef.current, pendingBookRef.current)
        ? QR_FORMATS
        : BOOK_FORMATS
    };

    let scanner = null;
    let started = false;
    let lastError = null;
    let cancelled = false;

    (async () => {
      // The scanner can only mount into a #qr-reader element that is in the DOM.
      // If the overlay failed to render there is nothing to attach a camera to.
      const mount = document.getElementById('qr-reader');
      if (!mount) {
        setScannerError('Scanner view is missing. Reopen the page and try again.');
        setCameraStarting(false);
        setScannerActive(false);
        return;
      }

      // Never run two sessions at once: a previous scanner (any section) must
      // be fully released before the camera is opened again.
      if (stoppingRef.current) {
        try { await stoppingRef.current; } catch { /* ignore */ }
        if (cancelled) return;
      }

      // Let the sized viewport paint before start(), otherwise html5-qrcode
      // measures it while still 0x0 and the camera produces no frames.
      await new Promise((r) => setTimeout(r, 150));
      if (cancelled) return;

      for (const constraints of constraintsList) {
        if (cancelled) return;
        const el = document.getElementById('qr-reader');
        if (el) el.innerHTML = '';

        scanner = new Html5QrcodePlugin('qr-reader', { verbose: false });
        scannerInstanceRef.current = scanner;

        try {
          const s = await scanner.start(
            constraints,
            scanConfig,
            (decodedText) => {
              const target = scanTargetRef.current;
              playScanBeep();
              stopScanner({ restoreFocus: false });
              handleDecoded(decodedText, target);
            },
            () => {}
          );
          if (s !== false) {
            started = true;
            break;
          }
        } catch (err) {
          lastError = err;
          console.warn('Camera attempt failed:', constraints, err);
          try { await scanner.stop(); } catch (e) {}
          try { scanner.clear(); } catch (e) {}
          scannerInstanceRef.current = null;
        }
      }

      if (cancelled) return;

      if (started) {
        setScannerError(null);
        setCameraStarting(false);
        const video = document.querySelector('#qr-reader video');
        const size = video ? `${video.videoWidth}x${video.videoHeight}` : 'no video';
        setScanStatus(`Camera ready (${size}) — hold the code steady inside the frame.`);
      } else {
        console.error(lastError);
        const reason = cameraErrorMessage(lastError);
        // Keep the overlay open so the reason stays readable and retry is possible.
        setScannerError(reason);
        toast.error(reason);
        setCameraStarting(false);
        setScanStatus('');
      }
    })();

    return () => {
      cancelled = true;
      const inst = scannerInstanceRef.current;
      scannerInstanceRef.current = null;
      if (inst) {
        try {
          stoppingRef.current = inst.stop().then(() => inst.clear()).catch(() => {});
        } catch { /* already stopped */ }
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scannerActive, scannerMode, Html5QrcodePlugin]);

  const startUsbScannerForTarget = (target) => {
    scanTargetRef.current = target;
    setScanTarget(target);
    setScannerMode('usb');
    setScannerError(null);
    setCameraStarting(false);
    setScannerActive(true);
    usbScanner.activate();
  };

  const startCameraScanner = () => {
    usbScanner.deactivate();
    setScannerMode('camera');
    setScannerError(null);
    setCameraStarting(true);
    setScannerActive(true);
  };

  const startScanner = () => {
    startUsbScannerForTarget('customer');
  };

  const startBookScanner = () => {
    if (!pending) return;
    if (!customer) {
      toast.warning('Select a borrower (student card or teacher name) before scanning a book.');
      return;
    }
    startUsbScannerForTarget('book');
  };

  // Scan-first flow: scan the book the member brought  the system finds the
  // book (physical copy code) or matches the stored QR (digital book), then
  // jumps straight into the confirm-borrow modal.
  const startPageBookScanner = () => {
    if (!customer) {
      toast.warning('Select a borrower (student card or teacher name) before scanning a book.');
      return;
    }
    startUsbScannerForTarget('pagebook');
  };

  // Scanned labels are sent to the server EXACTLY as read (trimmed only).
  //
  // The old version stripped every non-digit character, so a real library
  // barcode such as HHHR1377278225 became 9781377278225 and the lookup failed.
  // Existing copy codes are mixed alphanumeric (EBK008-D1, HHO5OIYZW55), and
  // rewriting them — or assuming HHR/13 digits — must never happen. The server
  // already handles printed ISBN/EAN labels by comparing their digits against
  // `books.isbn` and `book_copies.copy_code`.
  const normalizeScannedBookCode = (code) => String(code || '').trim();

  // The identified member's pending requests — shown in the customer panel and
  // matched against every book scanned at the desk.
  const customerRequests = customer ? requests.filter(r => r.user_id === customer.id) : [];

  // Approve a pickup: the member presented the exact copy their request
  // reserved, so the request is issued to them (REQUESTED -> BORROWED). The
  // server re-verifies the barcode against the request before changing anything.
  const approvePickup = async (request) => {
    if (approvingId) return;
    setApprovingId(request.id);
    try {
      await borrowService.approve(request.id, {
        customer_code: customer.customer_id,
        copy_code: request.copy_code
      });
      setBorrowFeedback({
        type: 'success',
        title: 'Book Borrowed Successfully!',
        message: 'The book has been successfully borrowed and assigned to the selected borrower.',
        details: {
          borrower: `${customer.first_name} ${customer.last_name || ''}`.trim(),
          book: request.title,
          barcode: request.copy_code,
          borrowDate: new Date().toLocaleDateString(),
          dueDate: 'See loan record'
        },
        ts: Date.now()
      });
      toast.success(` "${request.title}" verified and issued to ${customer.first_name} ${customer.last_name || ''} — request approved.`);
      setCustomer((c) => (c && c.id === customer.id
        ? { ...c, active_borrowings: Number(c.active_borrowings || 0) + 1 }
        : c));
      load();
    } catch (err) {
      const serverMsg = err.response?.data?.message || 'Failed to approve the request';
      const blockDetails = err.response?.data?.blockDetails;
      const blockedReason = err.response?.data?.blockedReason;
      const isAccountBlocked = err.response?.data?.code === 'ACCOUNT_BLOCKED';

      let details = { reason: serverMsg };
      if (isAccountBlocked && blockDetails) {
        details = {
          reason: serverMsg,
          blockedReason,
          blockDetails
        };
      }

      setBorrowFeedback({
        type: 'error',
        title: 'Book Borrowing Failed!',
        message: isAccountBlocked
          ? 'You cannot borrow this book because your library account is currently blocked.'
          : 'The book could not be borrowed. Please check the borrower, book availability, barcode, and borrowing permissions, then try again.',
        details,
        ts: Date.now()
      });
      toast.error(serverMsg);
      load();
    } finally {
      setApprovingId(null);
    }
  };

  // Request-aware routing for a physical copy scanned at the desk.
  // Returns true when a legacy request was fulfilled or a reserved copy was refused.
  const handleDeskBookForCustomer = (copyCode) => {
    if (!customer || !copyCode) return false;
    const code = String(copyCode).toUpperCase();
    // 1) The scanned book is the very copy THIS member requested -> approve the pickup.
    const mine = customerRequests.find(r => String(r.copy_code).toUpperCase() === code);
    if (mine) {
      approvePickup(mine);
      return true;
    }
    // 2) The scanned book is reserved by ANOTHER member's request -> refuse clearly.
    const others = requests.find(r => r.user_id !== customer.id && String(r.copy_code).toUpperCase() === code);
    if (others) {
      toast.warning(`Copy ${copyCode} is reserved for ${others.first_name} ${others.last_name}'s request — it cannot be issued to ${customer.first_name}.`);
      return true;
    }
    return false;
  };

  // Resolves a scanned/typed barcode to the pending borrow. Returns true when
  // the scan produced a next step (confirm modal, reserved-copy warning, …) and
  // false when the code could not be resolved, so the scanner overlay can stay
  // open for an immediate retry.
  const resolvePageBookScan = async (code) => {
    const trimmed = normalizeScannedBookCode(code);
    if (!trimmed) return false;
    if (!customer) {
      toast.warning('Select a borrower (student card or teacher name) before scanning a book.');
      return false;
    }
    // One lookup at a time: a fast scanner (or a double Enter) must never
    // queue two lookups for the same physical book.
    if (pageScanBusyRef.current) return false;
    pageScanBusyRef.current = true;
    try {
      const hit = await resolveScanCode(trimmed);
      if (!hit) {
        toast.warning(`Scanned "${trimmed}" does not match any book, copy or e-book.`);
        return false;
      }
      if (hit.kind === 'ebook') {
        const ebook = ebooks.find(e => e.id === hit.id) || hit.ebook;
        if (!ebook) {
          toast.error('That e-book is not in the loaded list. Reload the page and scan again.');
          return false;
        }
        setPending({ book: ebook, isDigital: true });
        setScannedCopy(hit.code);
        return true;
      }
      // The lookup already returns the whole book record, so a scan must not
      // depend on the page's preloaded catalogue. This keeps a newly added book
      // scannable without a reload and removes one failure path at the desk.
      const book = books.find(b => b.id === hit.book_id) || {
        id: hit.book_id,
        title: hit.title,
        author: hit.author,
        category: hit.category,
        subject: hit.subject,
        grade_level: hit.grade_level,
        shelf_location: hit.shelf_location,
        publish_year: hit.publish_year,
        _type: 'physical'
      };
      if (!book?.id || !book?.title) {
        toast.error('The scanned copy is missing its book details. Reload the page and scan again.');
        return false;
      }
      if (handleDeskBookForCustomer(hit.copy_code)) return true;
      if (hit.copy_status && hit.copy_status !== 'AVAILABLE') {
        toast.error(`Copy ${hit.copy_code} is ${hit.copy_status}. Select an available copy.`);
        return true;
      }
      if (['DAMAGED', 'NEEDS_REPAIR', 'LOST'].includes(String(hit.current_condition || hit.initial_condition || '').toUpperCase())) {
        toast.error(`Copy ${hit.copy_code} is marked ${String(hit.current_condition || hit.initial_condition).replace(/_/g, ' ')} and cannot be borrowed.`);
        return true;
      }
      setPending({ book, isDigital: false });
      setScannedCopy(hit.copy_code);
      return true;
    } catch {
      toast.error('Could not look up the scanned code. Check your connection.');
      return false;
    } finally {
      pageScanBusyRef.current = false;
    }
  };

  // Any scanned label is resolved by the SERVER, not by a client-side regex.
  // Client matching only understood legacy auto-generated codes (e.g. an old
  // BOOK003-C2 value) and an
  // isbn column that the books table does not have, so real labels (custom
  // copy codes like BK-BIOL-S1, printed EAN/ISBN, e-book QR) never resolved.
  const resolveScanCode = async (raw) => {
    const code = String(raw || '').trim();
    if (!code) return null;
    try {
      const res = await bookService.resolveScan(code);
      return res.data || null;
    } catch (err) {
      if (err.response && err.response.status === 404) return null;
      throw err;
    }
  };

  const openBorrowByScan = (book, isDigital, scannedCode) => {
    issueScannedBook(book, isDigital, scannedCode);
  };

  const issueScannedBook = async (book, isDigital, scannedCode) => {
    if (borrowBusyRef.current) return;
    if (!customer) {
      setBorrowFeedback({
        type: 'error',
        title: 'Book Borrowing Failed!',
        message: 'The book could not be borrowed. Please check the borrower, book availability, barcode, and borrowing permissions, then try again.',
        details: { reason: 'Select a borrower (student card or teacher name) before scanning a book.' },
        ts: Date.now()
      });
      toast.warning('Select a borrower (student card or teacher name) before scanning a book.');
      return;
    }
    if (customerSlotsLeft <= 0) {
      const msg = `Borrow limit reached for ${customer.first_name} ${customer.last_name || ''} (${customerLimit}).`;
      setBorrowFeedback({
        type: 'error',
        title: 'Book Borrowing Failed!',
        message: 'The book could not be borrowed. Please check the borrower, book availability, barcode, and borrowing permissions, then try again.',
        details: { reason: msg },
        ts: Date.now()
      });
      toast.warning(msg);
      return;
    }
    if (!scannedCode) {
      const msg = 'The scanned book barcode could not be resolved.';
      setBorrowFeedback({
        type: 'error',
        title: 'Book Borrowing Failed!',
        message: 'The book could not be borrowed. Please check the barcode, availability, and scanner, then try again.',
        details: { reason: msg },
        ts: Date.now()
      });
      toast.error(msg);
      return;
    }

    setBorrowingId(book.id);
    borrowBusyRef.current = true;
    try {
      const payload = { user_id: customer.id };
      // Send whichever the librarian chose: an exact date, or the period. The
      // server treats an explicit date as authoritative and derives the period
      // from it, so both are never sent together.
      if (customDueDate) payload.due_date = customDueDate;
      else payload.due_days = loanDays;
      if (isDigital) payload.ebook_id = book.id;
      else payload.copy_code = scannedCode;
      const res = await borrowService.borrow(payload);
      const dueISO = res.data.loan?.due_date || dueDate.toISOString();
      setBorrowFeedback({
        type: 'success',
        title: 'Book Borrowed Successfully!',
        message: 'The book has been successfully borrowed and assigned to the selected borrower.',
        details: {
          borrower: `${customer.first_name} ${customer.last_name || ''}`.trim(),
          book: book.title,
          barcode: res.data.book?.copy_code || scannedCode,
          borrowDate: new Date().toLocaleDateString(),
          dueDate: new Date(dueISO).toLocaleDateString()
        },
        ts: Date.now()
      });
      toast.success(
        `"${book.title}" issued to ${customer.first_name} ${customer.last_name || ''} — due ${formatDueDate(res.data?.loan?.due_date || dueDate)}.`
      );
      setPending(null);
      setSuccess(null);
      setPageCopyCode('');
      setCustomer((c) => (c && c.id === customer.id
        ? { ...c, active_borrowings: Number(c.active_borrowings || 0) + 1 }
        : c));
      refreshTeacherProfile(customer.id);
      await load();
    } catch (err) {
      const serverMsg = err.response?.data?.message || 'Failed to record the borrowing transaction';
      const blockDetails = err.response?.data?.blockDetails;
      const blockedReason = err.response?.data?.blockedReason;
      const isAccountBlocked = err.response?.data?.code === 'ACCOUNT_BLOCKED';

      let details = { reason: serverMsg };
      if (isAccountBlocked && blockDetails) {
        details = {
          reason: serverMsg,
          blockedReason,
          blockDetails
        };
      }

      setBorrowFeedback({
        type: 'error',
        title: 'Book Borrowing Failed!',
        message: isAccountBlocked
          ? 'You cannot borrow this book because your library account is currently blocked.'
          : 'The book could not be borrowed. Please check the borrower, book availability, barcode, and borrowing permissions, then try again.',
        details,
        ts: Date.now()
      });
      toast.error(serverMsg);
    } finally {
      borrowBusyRef.current = false;
      setBorrowingId(null);
    }
  };

  const stopScanner = ({ restoreFocus = true } = {}) => {
    const target = scanTargetRef.current;
    usbScanner.deactivate();
    const inst = scannerInstanceRef.current;
    scannerInstanceRef.current = null;
    if (inst) {
      try {
        // Track the full release: the next scanner start (any section) waits
        // for this promise, so two sessions can never fight over the camera.
        stoppingRef.current = inst.stop()
          .then(() => { try { inst.clear(); } catch {} })
          .catch(() => {});
      } catch { /* already stopped */ }
    }
    setCameraStarting(false);
    setScannerActive(false);
    setScannerError(null);
    setScanStatus('');
    scanTargetRef.current = null;
    setScanTarget(null);
    if (restoreFocus) {
      // Return the caret to the barcode box for this workflow so the next
      // physical scan lands in the right field without a mouse click.
      const input = target === 'pagebook'
        ? pageCopyInputRef.current
        : target === 'returnbook'
          ? returnCopyInputRef.current
          : null;
      if (input) window.setTimeout(() => input.focus(), 0);
    }
  };

  // Resolve a customer from a QR code by exact customer_id.
  // Fast path: already in the currently-loaded page of users.
  // Fallback: exact server-side lookup by customer_id so a scan resolves even
  // when the member is far down a large user base (not just the first 300).
  const resolveCustomer = async (code) => {
    const trimmed = (code || '').trim().toUpperCase();
    if (!trimmed) return false;
    const acceptMember = async (user) => {
      if (['LIBRARIAN', 'SUPER_ADMIN'].includes(user.role)) {
        // Do not clear a student the librarian already selected: an unrelated
        // card scan must never silently replace an active borrower.
        toast.warning('System administrators manage the library and cannot borrow books. Pick a member.');
        return false;
      }
      try {
        const response = await borrowService.borrowerStatus(user.id);
        const borrower = response.data?.borrower;
        const eligibility = response.data?.eligibility;
        if (!borrower || !eligibility) {
          throw new Error('Borrower eligibility details were not returned.');
        }
        if (!eligibility.can_borrow) {
          toast.error(eligibility.block_reason || 'This borrower is not currently eligible to borrow.');
          return false;
        }
        setCustomer({ ...user, ...borrower, active_borrowings: eligibility.active_count });
        return true;
      } catch {
        toast.error('Could not verify borrower eligibility. Check the connection and scan the borrower QR code again.');
        return false;
      }
    };
    const local = users.find(u => String(u.customer_id || '').toUpperCase() === trimmed);
    if (local) return acceptMember(local);
    try {
      const res = await userService.list({ search: trimmed, limit: 1 });
      const exact = (res.data?.data || []).find(u => String(u.customer_id || '').toUpperCase() === trimmed);
      if (exact) return acceptMember(exact);
      toast.warning(`No member found with customer ID ${trimmed}. Verify the card.`);
      return false;
    } catch {
      return false;
    }
  };

  const handleDecoded = async (text, target) => {
    let value = text;
    try {
      const parsed = JSON.parse(text);
      if (parsed.data && parsed.data.customer_id) {
        value = parsed.data.customer_id;
      } else if (parsed.data && parsed.data.copy_code) {
        value = parsed.data.copy_code;
      } else if (parsed.type === 'book' && parsed.book_id) {
        // Legacy payload with only an id: let the server decide what it maps to.
        // A client-side BOOK### guess could name the wrong copy.
        value = String(parsed.book_id);
      }
    } catch {
      const m = String(text).match(/Customer ID:\s*([A-Z0-9-]+)/i);
      if (m) value = m[1].trim();
    }
    // Prefer the literal scanned text; JSON wrappers and BOOK-ISBN- prefixes
    // only exist in client-side rewrites, and the server matches all shapes.
    const code = (value || '').trim() || String(text || '').trim();
    const normalizedBookCode = normalizeScannedBookCode(code) || code;

    if (target === 'returnbook') {
      return resolveReturnScan(normalizedBookCode);
    }

    if (target === 'pagebook') {
      return resolvePageBookScan(normalizedBookCode);
    }

    if (target === 'book') {
      const bookId = pending?.book?.id;
      if (!bookId) return false;
      const { isDigital } = pending;

      if (isDigital) {
        // Digital book: the scanned QR must match the QR code stored on the e-book.
        const expected = (pending.book.qr_code || '').trim();
        const normalized = code.replace(/\s+/g, ' ').trim();
        if (!expected) {
          toast.error('This digital book has no QR code stored. Add one in E-Book Management > Upload/Edit QR.');
          setScannedCopy(null);
          return true;
        }
        // Tolerate printing noise (a BOOK-ISBN- prefix, extra whitespace) while
        // still requiring the scan to be THIS e-book's code. Only the scanned
        // value is varied: seeding the set with `expected` made every scan match.
        const canon = (v) => v.replace(/\s+/g, '').replace(/^BOOK-ISBN-/i, '').toUpperCase();
        const matched = canon(normalized) === canon(expected);
        if (!matched) {
          toast.error(`Scanned QR "${normalized}" does not match this book's stored QR "${expected}". Verify the book.`);
          setScannedCopy(null);
          return true;
        }
        setScannedCopy(normalized);
        toast.success(`QR matched "${pending.book.title}" — ready to confirm`);
        return true;
      }

      // Physical book: the scanned label must resolve to an available copy of
      // THIS book. Resolution is server-side so custom copy codes and printed
      // EAN/ISBN barcodes work, not just auto-generated BOOK###-C# codes.
      const expectedBookId = bookId;
      const resolvedCode = normalizeScannedBookCode(code) || code;
      try {
        const hit = await resolveScanCode(resolvedCode);
        if (!hit) {
          toast.error(`Scanned "${resolvedCode}" does not match any book or copy.`);
          setScannedCopy(null);
          return false;
        }
        if (hit.kind === 'ebook') {
          toast.error('That is a digital e-book label, but a physical copy is selected.');
          setScannedCopy(null);
          return true;
        }
        if (hit.book_id !== expectedBookId) {
          toast.error(`Scanned "${code}" belongs to a different book, not "${pending.book.title}".`);
          setScannedCopy(null);
          return true;
        }
        if (hit.copy_status && hit.copy_status !== 'AVAILABLE') {
          toast.error(`Copy ${hit.copy_code} is ${hit.copy_status}. Pick an available copy.`);
          setScannedCopy(null);
          return true;
        }
        setScannedCopy(hit.copy_code);
        toast.success(`Copy ${hit.copy_code} scanned & ready to borrow`);
        return true;
      } catch {
        toast.error('Could not look up the scanned code. Check your connection.');
        return false;
      }
    }

    return resolveCustomer(code);
  };

  const customerLoans = customer ? activeLoans.filter(l => l.user_id === customer.id) : [];
  // The member list includes an exact active-loan count. Prefer it over the
  // first page of loans (which may not contain a member far down the register).
  const customerCount = customer
    ? (customer.active_borrowings !== undefined && customer.active_borrowings !== null
        ? Number(customer.active_borrowings)
        : customerLoans.length)
    : 0;
  const customerLimit = (customer && roleLimits[customer.role]) ?? 30;
  const customerSlotsLeft = customer ? Math.max(0, customerLimit - customerCount) : null;

  const statCards = [
    { label: 'Physical Books', value: books.length, icon: '', tile: 'bg-green-50 border-green-200', text: 'text-[#3f6115]' },
    { label: 'Digital Books', value: ebooks.length, icon: '', tile: 'bg-blue-50 border-blue-200', text: 'text-blue-600' },
    { label: 'Currently Borrowed', value: activeLoans.length, icon: '', tile: 'bg-amber-50 border-amber-200', text: 'text-amber-600' },
    { label: 'Members', value: users.length, icon: '', tile: 'bg-purple-50 border-purple-200', text: 'text-purple-600' }
  ];

  // The return deadline for the loan being issued. The librarian may pick a
  // period in days or choose an exact date — whichever is chosen, this is what
  // the card below shows and what the server is asked to store.
  // The options come from the server when it is reachable, so the labels and
  // percentages shown to the librarian are the ones the server will charge by.
  const CONDITION_OPTIONS = useMemo(() => {
    const remote = policy?.conditions;
    if (!remote || typeof remote !== 'object') {
      return CONDITION_ORDER.map((k) => ({ value: k, label: CONDITION_RULES[k].label }));
    }
    return CONDITION_ORDER
      .filter((k) => remote[k])
      .map((k) => ({ value: k, label: remote[k].label }));
  }, [policy]);

  // The condition the copy was in when it went out. A manual assessment made
  // while it was on loan is the most recent fact we have, then the assessment
  // captured at issue, then the registration condition. This baseline decides
  // whether a return assessment is NEW damage or pre-existing damage.
  const conditionBeforeReturn = retVerified
    ? (retVerified.current_condition || retVerified.condition_at_issue || retVerified.initial_condition || null)
    : null;
  const conditionBeforeRank = CONDITION_RULES[conditionBeforeReturn]?.rank ?? 0;
  const returnConditionOptions = ['DAMAGED', 'SEVERELY_DAMAGED', 'NEEDS_REPAIR'].includes(conditionBeforeReturn)
    ? CONDITION_OPTIONS.filter((option) => (CONDITION_RULES[option.value]?.rank ?? 0) >= conditionBeforeRank)
    : CONDITION_OPTIONS;
  const conditionReasonRequired = Boolean(retForm.condition) && retForm.condition !== conditionBeforeReturn;

  const dueDate = useMemo(() => {
    if (customDueDate) {
      const d = new Date(`${customDueDate}T12:00:00`);
      if (!Number.isNaN(d.getTime())) return d;
    }
    const d = new Date();
    d.setDate(d.getDate() + loanDays);
    return d;
  }, [loanDays, customDueDate]);

  // Blank date input value for <input type="date">, and the earliest date the
  // desk may pick (today would make the book overdue the moment it is issued).
  const todayInputValue = useMemo(() => {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }, []);

  const tomorrowInputValue = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }, []);

  const confirmBorrow = async () => {
    if (!pending || borrowBusyRef.current) return;
    setBorrowFeedback(null);
    if (!customer) {
      const msg = 'Select a borrower (student card or teacher name) before scanning a book.';
      setBorrowFeedback({
        type: 'error',
        title: 'Book Borrowing Failed!',
        message: 'The book could not be borrowed. Please check the borrower, book availability, barcode, and borrowing permissions, then try again.',
        details: { reason: msg },
        ts: Date.now()
      });
      toast.error(msg);
      return;
    }
    const { book, isDigital } = pending;

    if (!scannedCopy) {
      const msg = 'Scan the QR code of the book being borrowed before continuing.';
      setBorrowFeedback({
        type: 'error',
        title: 'Book Borrowing Failed!',
        message: 'The book could not be borrowed. Please check the barcode, availability, and scanner, then try again.',
        details: { reason: msg },
        ts: Date.now()
      });
      toast.warning(msg);
      return;
    }

    setBorrowingId(book.id);
    borrowBusyRef.current = true;
    try {
      const payload = { user_id: customer.id };
      // Same rule as the other issue path: an exact date if one was chosen,
      // otherwise the borrowing period.
      if (customDueDate) payload.due_date = customDueDate;
      else payload.due_days = loanDays;
      if (isDigital) {
        payload.ebook_id = book.id;
      } else {
        // scannedCopy was resolved server-side to a real copy_code, so always
        // send it.
        payload.copy_code = scannedCopy;
      }
      const res = await borrowService.borrow(payload);
      toast.success(res.data.message);
      const dueISO = res.data.loan?.due_date || dueDate.toISOString();
      setBorrowFeedback({
        type: 'success',
        title: 'Book Borrowed Successfully!',
        message: 'The book has been successfully borrowed and assigned to the selected borrower.',
        details: {
          borrower: `${customer.first_name} ${customer.last_name || ''}`.trim(),
          book: book.title,
          barcode: res.data.book?.copy_code || scannedCopy,
          borrowDate: new Date().toLocaleDateString(),
          dueDate: new Date(dueISO).toLocaleDateString()
        },
        ts: Date.now()
      });
      setPending(null);
      setSuccess({
        book,
        isDigital,
        message: res.data.message,
        copyCode: res.data.book?.copy_code,
        dueDate: dueISO,
        borrowCount: res.data.borrow_count,
        borrowLimit: res.data.borrow_limit,
        customerName: `${customer.first_name} ${customer.last_name || ''}`.trim()
      });
      refreshTeacherProfile(customer.id);
      load();
    } catch (err) {
      const serverMsg = err.response?.data?.message || 'Borrow failed';
      const blockDetails = err.response?.data?.blockDetails;
      const blockedReason = err.response?.data?.blockedReason;
      const isAccountBlocked = err.response?.data?.code === 'ACCOUNT_BLOCKED';

      let details = { reason: serverMsg };
      if (isAccountBlocked && blockDetails) {
        details = {
          reason: serverMsg,
          blockedReason,
          blockDetails
        };
      }

      setBorrowFeedback({
        type: 'error',
        title: 'Book Borrowing Failed!',
        message: isAccountBlocked
          ? 'You cannot borrow this book because your library account is currently blocked.'
          : 'The book could not be borrowed. Please check the borrower, book availability, barcode, and borrowing permissions, then try again.',
        details,
        ts: Date.now()
      });
      toast.error(serverMsg);
    } finally {
      borrowBusyRef.current = false;
      setBorrowingId(null);
    }
  };

  const closeModal = () => {
    setPending(null);
    setSuccess(null);
    setBorrowFeedback(null);
    // After the success/confirm dialog closes, the desk is ready for the next
    // book: put the caret back in the barcode box.
    window.setTimeout(() => pageCopyInputRef.current?.focus(), 0);
  };

  // Return workflow: scan the physical copy barcode; the server resolves its
  // active loan and borrower before the confirmation form is enabled.
  const startReturnScanner = () => {
    setReturnFeedback(null);
    startUsbScannerForTarget('returnbook');
  };

  // Return helper: select a student by name/ID to see what they currently have
  // out, then click one of those copies to run the normal return lookup. The
  // book-barcode scanner remains the primary return path.
  const selectReturnStudent = async (member) => {
    if (retStudentSelectBusy) return;
    setRetStudentSelectBusy(member.id);
    setReturnFeedback(null);
    try {
      const res = await borrowService.borrowerStatus(member.id);
      const borrower = res.data?.borrower;
      const eligibility = res.data?.eligibility;
      if (!borrower || !eligibility) {
        throw new Error('Student borrowing details were not returned.');
      }
      setRetCustomer({ ...member, ...borrower });
      setRetStudentLoans(res.data?.loans || []);
      setRetStudentSearchActive(true);
      setRetVerified(null);
      setRetMismatch('');
      setRetForm({ copy_code: '', condition: '', condition_note: '', unavailable: false });
      if (borrower.status !== 'ACTIVE') {
        toast.warning(`${borrower.first_name} ${borrower.last_name || ''}'s account is ${borrower.status}.`);
      }
    } catch (err) {
      setRetCustomer(null);
      setRetStudentLoans([]);
      setRetStudentSearchActive(false);
      toast.error(err.response?.data?.message || err.message || 'Could not load this student account.');
    } finally {
      setRetStudentSelectBusy(null);
    }
  };

  const resolveReturnScan = async (code) => {
    setReturnFeedback(null);
    const trimmed = normalizeScannedBookCode(code);
    if (!trimmed) return false;
    // If the scanned/clicked copy is not one of the loans listed for the
    // manually selected student, that list is no longer relevant.
    if (!retStudentLoans.some((loan) => loan.copy_code === trimmed)) {
      setRetStudentLoans([]);
      setRetStudentSearchActive(false);
    }
    // Ref guard, not state: two rapid scans/Enters would both read the stale
    // `false` state and fire duplicate lookup requests.
    if (returnLookupBusyRef.current) return false;
    returnLookupBusyRef.current = true;
    setReturnLookupBusy(true);
    setRetVerified(null);
    setRetCustomer(null);
    setRetMismatch('');
    setRetForm({ copy_code: trimmed, condition: '', condition_note: '', unavailable: false });
    try {
      const response = await borrowService.lookupReturn(trimmed);
      const loan = response.data?.loan;
      if (!loan?.id || !loan.copy_code || !loan.user_id) {
        throw new Error('The active loan lookup returned incomplete details.');
      }
      const borrower = {
        id: loan.user_id,
        customer_id: loan.customer_id,
        first_name: loan.first_name,
        last_name: loan.last_name,
        email: loan.email,
        role: loan.role,
        status: loan.user_status,
        class_name: loan.class_name,
        secondary_class_name: loan.secondary_class_name,
        academic_combination_name: loan.academic_combination_name,
        vocational_level_name: loan.vocational_level_name,
        vocational_program_name: loan.vocational_program_name,
        education_label: loan.education_label,
        combination_label: loan.combination_label
      };
      setRetCustomer(borrower);
      setRetVerified(loan);
      setRetMismatch('');
      setRetForm({ copy_code: loan.copy_code, condition: '', condition_note: '', unavailable: false });
      toast.success(`Active loan found for ${loan.first_name} ${loan.last_name || ''}. Verify the details and confirm the return.`);
      return true;
    } catch (error) {
      const message = error.response?.data?.message || error.message || 'Could not look up this book copy.';
      setRetVerified(null);
      setRetCustomer(null);
      setRetMismatch(message);
      setReturnFeedback({
        type: 'error',
        title: 'Book Return Failed!',
        message,
        details: { reason: message },
        ts: Date.now()
      });
      toast.error(message);
      return false;
    } finally {
      returnLookupBusyRef.current = false;
      setReturnLookupBusy(false);
    }
  };

  // Confirm only after the scanned copy has resolved to its active loan.
  const handleReturn = async (e) => {
    e.preventDefault();
    setReturnFeedback(null);
    if (!retVerified) {
      const msg = 'Scan a borrowed book copy barcode to identify its active loan.';
      setReturnFeedback({
        type: 'error',
        title: 'Book Return Failed!',
        message: msg,
        details: { reason: msg },
        ts: Date.now()
      });
      toast.error(msg);
      return;
    }
    if (!retForm.condition) {
      toast.error('Assess the copy condition before confirming this return.');
      return;
    }
    if (conditionReasonRequired && !retForm.condition_note.trim()) {
      toast.error('Add a reason for changing this copy’s condition.');
      return;
    }
    if (returnBusyRef.current) return;
    returnBusyRef.current = true;
    setReturningBusy(true);
    try {
      const res = await borrowService.returnBook({
        copy_code: retVerified.copy_code,
        condition: retForm.condition,
        condition_note: retForm.condition_note.trim() || undefined,
        unavailable: retForm.unavailable
      });
      const comp = res.data.compensation;
      let extraMsg = '';
      if (comp) {
        const overduePart = res.data.fine?.overdue_fine || 0;
        extraMsg = `Payment required: ${formatCurrency(comp.amount, comp.currency_code || 'RWF')} for a book returned ${comp.condition_short || comp.condition || 'damaged'}.`
          + (overduePart > 0 ? ` A separate late-return fine of ${formatCurrency(overduePart, 'RWF')} also applies.` : '')
          + ' Recorded as ' + comp.payment_status + '. Record payment on the Fines page.';
        toast.error(extraMsg, { autoClose: 14000 });
        toast.info('Returning the book does not settle it.', { autoClose: 12000 });
      } else if (res.data.fine) {
        const d = res.data.fine.days_overdue || 0;
        const rate = res.data.fine.daily_rate ?? DAILY_FINE_RATE;
        extraMsg = `Late-return fine: ${formatCurrency(res.data.fine.overdue_fine ?? res.data.fine.amount, 'RWF')} — ${d} overdue day${d === 1 ? '' : 's'} × ${formatCurrency(rate, 'RWF')}`;
        toast.warning(extraMsg, { autoClose: 9000 });
      } else {
        toast.success(res.data.message);
      }
      setReturnFeedback({
        type: 'success',
        title: 'Book Returned Successfully!',
        message: 'The copy was returned and its active borrowing record was closed.',
        details: {
          borrower: `${retVerified.first_name} ${retVerified.last_name || ''}`.trim(),
          borrowerId: retVerified.customer_id,
          borrowerRole: retVerified.role,
          book: retVerified.title,
          barcode: retVerified.copy_code,
          borrowDate: formatDueDate(retVerified.borrow_date),
          dueDate: formatDueDate(retVerified.due_date),
          returnDate: new Date().toLocaleDateString(),
          returnCondition: retForm.condition || 'Not specified',
          outstandingFine: comp ? `${formatCurrency(comp.amount, comp.currency_code || 'RWF')} (${comp.payment_status})` : (res.data.fine?.overdue_fine ? formatCurrency(res.data.fine.overdue_fine, 'RWF') : 'None')
        },
        ts: Date.now()
      });
      setRetVerified(null);
      setRetCustomer(null);
      setRetStudentLoans([]);
      setRetStudentSearchActive(false);
      setRetMismatch('');
      setRetForm({ copy_code: '', condition: '', condition_note: '', unavailable: false });
      setCustomer((c) => (c && retVerified && c.id === retVerified.user_id
        ? { ...c, active_borrowings: Math.max(0, Number(c.active_borrowings || 0) - 1) }
        : c));
      refreshTeacherProfile(retVerified.user_id);
      load();
      // Ready for the next book at the desk: same borrower, next barcode.
      window.setTimeout(() => returnCopyInputRef.current?.focus(), 0);
    } catch (err) {
      const serverMsg = err.response?.data?.message || 'Return failed';
      if (err.response?.data?.code === 'NO_REPLACEMENT_VALUE') {
        setReturnFeedback({
          type: 'error',
          title: 'Book Return Failed!',
          message: 'The return was not completed because this condition requires a configured replacement value. Update the book value or select the correct return condition, then scan the copy again.',
          details: { reason: serverMsg },
          ts: Date.now()
        });
        toast.error(serverMsg, { autoClose: 12000 });
      } else {
        const conditionIssue = [
          'REPAIR_ASSESSMENT_REQUIRED',
          'CONDITION_REASON_REQUIRED'
        ].includes(err.response?.data?.code);
        setReturnFeedback({
          type: 'error',
          title: 'Book Return Failed!',
          message: conditionIssue
            ? serverMsg
            : 'The book could not be returned. Please check the borrower, book availability, barcode, and borrowing permissions, then try again.',
          details: { reason: serverMsg },
          ts: Date.now()
        });
        toast.error(serverMsg);
      }
    } finally {
      returnBusyRef.current = false;
      setReturningBusy(false);
    }
  };

  // ---- On-loan view helpers -------------------------------------------------
  // The deadline wording, colours and day counts all come from the shared
  // module, which reads the values the backend already computed on the database
  // clock. These thin aliases keep the rest of the page unchanged.
  const isOverdue = isOverdueLoan;
  const dueLabel = deadlineLabel;

  const overdueCount = useMemo(() => activeLoans.filter(isOverdue).length, [activeLoans]);
  const dueSoonCount = useMemo(
    () => activeLoans.filter((l) => isDueSoon(l) && !isOverdue(l)).length,
    [activeLoans]
  );

  const visibleLoans = useMemo(() => {
    const q = loanSearch.trim().toLowerCase();
    return activeLoans.filter((l) => {
      if (loanFilter === 'OVERDUE' && !isOverdue(l)) return false;
      if (loanFilter === 'DUE_SOON') {
        const d = loanDaysLeft(l);
        if (d === null || d < 0 || d > 3) return false;
      }
      if (!q) return true;
      return [l.title, l.copy_code, l.first_name, l.last_name, l.customer_id]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q));
    });
  }, [activeLoans, loanSearch, loanFilter]);

  // Auto-dismiss feedback messages (keep visible for 5–8s; can be dismissed manually)
  // Failed borrow notifications stay visible for 3 minutes (180s) so the librarian
  // can read the error reason (e.g., blocked account). Success uses shorter timeout.
  useEffect(() => {
    if (!borrowFeedback) return undefined;
    const duration = borrowFeedback.type === 'error' ? 180000 : 7000;
    const t = setTimeout(() => setBorrowFeedback(null), duration);
    return () => clearTimeout(t);
  }, [borrowFeedback]);

  useEffect(() => {
    if (!returnFeedback) return undefined;
    // Successful return notifications stay visible for at least 3 minutes (180s)
    // so the librarian can verify all details. Failed returns keep the shorter 7s timeout.
    const duration = returnFeedback.type === 'success' ? 180000 : 7000;
    const t = setTimeout(() => setReturnFeedback(null), duration);
    return () => clearTimeout(t);
  }, [returnFeedback]);

  const clearReturnFlow = () => {
    setRetCustomer(null);
    setRetCardInput('');
    setRetVerified(null);
    setRetMismatch('');
    setReturnFeedback(null);
    setRetForm({ copy_code: '', condition: '', condition_note: '', unavailable: false, fine_amount: '' });
  };

  return (
    <AdminLayout>
      <div className="flex flex-wrap justify-between items-center mb-6 gap-3">
        <div>
          <h1 className="text-3xl sm:text-4xl font-bold text-[#3f6115]">Borrow / Return</h1>
          <p className="text-gray-500 text-base mt-1">Issue books to members and verify returns — scan to confirm every copy</p>
        </div>
      </div>

      {/* Prominent borrow feedback */}
      {borrowFeedback && (
        <div
          role="status"
          aria-live="polite"
          className={`mb-4 rounded-xl border shadow-sm overflow-hidden ${
            borrowFeedback.type === 'success'
              ? 'border-green-200 bg-green-50'
              : 'border-purple-200 bg-purple-50'
          }`}
        >
          <div className="px-4 py-3 flex items-start gap-3">
            <div
              className={`mt-0.5 flex h-9 w-9 items-center justify-center rounded-full ${
                borrowFeedback.type === 'success' ? 'bg-green-100 text-green-700' : 'bg-purple-100 text-purple-700'
              }`}
            >
              {borrowFeedback.type === 'success' ? (
                <CircleCheck className="h-5 w-5" strokeWidth={1.9} aria-hidden="true" />
              ) : (
                <CircleAlert className="h-5 w-5" strokeWidth={1.9} aria-hidden="true" />
              )}
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className={`text-sm font-bold ${borrowFeedback.type === 'success' ? 'text-green-800' : 'text-purple-800'}`}>
                    {borrowFeedback.title}
                  </p>
                  <p className={`text-sm mt-0.5 ${borrowFeedback.type === 'success' ? 'text-green-700' : 'text-purple-700'}`}>
                    {borrowFeedback.message}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setBorrowFeedback(null)}
                  className={`shrink-0 text-xs font-semibold ${borrowFeedback.type === 'success' ? 'text-green-700 hover:text-green-900' : 'text-purple-700 hover:text-purple-900'}`}
                >
                  Dismiss
                </button>
              </div>
              {borrowFeedback.details && (
                <dl className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-xs">
                  {borrowFeedback.details.borrower && (
                    <div className="flex gap-2">
                      <dt className={`${borrowFeedback.type === 'success' ? 'text-green-600' : 'text-purple-600'} font-semibold`}>Borrower:</dt>
                      <dd className={`${borrowFeedback.type === 'success' ? 'text-green-800' : 'text-purple-800'} truncate`}>{borrowFeedback.details.borrower}</dd>
                    </div>
                  )}
                  {borrowFeedback.details.book && (
                    <div className="flex gap-2">
                      <dt className={`${borrowFeedback.type === 'success' ? 'text-green-600' : 'text-purple-600'} font-semibold`}>Book:</dt>
                      <dd className={`${borrowFeedback.type === 'success' ? 'text-green-800' : 'text-purple-800'} truncate`}>{borrowFeedback.details.book}</dd>
                    </div>
                  )}
                  {borrowFeedback.details.barcode && (
                    <div className="flex gap-2">
                      <dt className={`${borrowFeedback.type === 'success' ? 'text-green-600' : 'text-purple-600'} font-semibold`}>Barcode/Copy:</dt>
                      <dd className={`${borrowFeedback.type === 'success' ? 'text-green-800' : 'text-purple-800'} font-mono truncate`}>{borrowFeedback.details.barcode}</dd>
                    </div>
                  )}
                  {borrowFeedback.details.borrowDate && (
                    <div className="flex gap-2">
                      <dt className={`${borrowFeedback.type === 'success' ? 'text-green-600' : 'text-purple-600'} font-semibold`}>Borrowing Date:</dt>
                      <dd className={`${borrowFeedback.type === 'success' ? 'text-green-800' : 'text-purple-800'}`}>{borrowFeedback.details.borrowDate}</dd>
                    </div>
                  )}
                  {borrowFeedback.details.dueDate && (
                    <div className="flex gap-2">
                      <dt className={`${borrowFeedback.type === 'success' ? 'text-green-600' : 'text-purple-600'} font-semibold`}>Due Date:</dt>
                      <dd className={`${borrowFeedback.type === 'success' ? 'text-green-800' : 'text-purple-800'}`}>{borrowFeedback.details.dueDate}</dd>
                    </div>
                  )}
                  {borrowFeedback.details.reason && (
                    <div className="sm:col-span-2 flex gap-2">
                      <dt className="text-purple-600 font-semibold">Reason:</dt>
                      <dd className="text-purple-800">
                        {(() => {
                          // If we have detailed block info, show specific reason with outstanding balance
                          if (borrowFeedback.details.blockDetails) {
                            const bd = borrowFeedback.details.blockDetails;
                            // Check for compensation items (lost/severely damaged books)
                            if (bd.compensationItems && bd.compensationItems.length > 0) {
                              const totals = bd.compensationItems.reduce((sum, item) => {
                                const code = item.currencyCode || 'RWF';
                                sum[code] = (sum[code] || 0) + Number(item.outstandingBalance || 0);
                                return sum;
                              }, {});
                              const types = [...new Set(bd.compensationItems.map(i => i.type))].join(' or ');
                              return `Your account is blocked because you have an outstanding compensation payment for ${types === 'Lost Book' ? 'a lost book' : types === 'Severely Damaged Book' ? 'a severely damaged book' : types.toLowerCase() + '(s)'}. Outstanding Debt: ${formatCurrencyTotals(totals)}`;
                            }
                            // Check for overdue items
                            if (bd.overdueItems && bd.overdueItems.length > 0) {
                              const totalOutstanding = bd.overdueItems.reduce((sum, item) => sum + item.outstandingBalance, 0);
                              return `Your account is blocked because you have ${bd.overdueItems.length} overdue item${bd.overdueItems.length > 1 ? 's' : ''} with outstanding late-return fines. Outstanding Debt: ${formatCurrency(totalOutstanding, 'RWF')}`;
                            }
                            // Check for damage items
                            if (bd.damageItems && bd.damageItems.length > 0) {
                              const totalOutstanding = bd.damageItems.reduce((sum, item) => sum + item.outstandingBalance, 0);
                              const totals = bd.damageItems.reduce((sum, item) => {
                                const code = item.currencyCode || 'RWF';
                                sum[code] = (sum[code] || 0) + Number(item.outstandingBalance || 0);
                                return sum;
                              }, {});
                              return `Your account is blocked because you have unpaid damage compensation for ${bd.damageItems.length} book${bd.damageItems.length > 1 ? 's' : ''}. Outstanding Debt: ${formatCurrencyTotals(totals)}`;
                            }
                          }
                          // Fallback to the recorded reason or generic message
                          return borrowFeedback.details.blockedReason || borrowFeedback.details.reason || 'Your account is currently blocked. Please contact the librarian for assistance.';
                        })()}
                      </dd>
                    </div>
                  )}
                  {borrowFeedback.details.blockDetails && (
                    <div className="sm:col-span-2 mt-2">
                      <div className="text-xs font-semibold text-purple-700 mb-1">
                        Account Blocking Details:
                      </div>
                      <div className="space-y-2 text-xs text-purple-800">
                        {borrowFeedback.details.blockDetails.compensationItems && borrowFeedback.details.blockDetails.compensationItems.length > 0 && (
                          <div>
                            <div className="font-semibold">Lost or Severely Damaged Books:</div>
                            {borrowFeedback.details.blockDetails.compensationItems.map((item, idx) => (
                              <div key={idx} className="ml-2 space-y-1 border-l-2 border-purple-200 pl-2">
                                <div><span className="font-semibold">Book:</span> {item.bookTitle}</div>
                                <div><span className="font-semibold">Copy:</span> {item.copyCode}</div>
                                <div><span className="font-semibold">Type:</span> {item.type}</div>
                                <div><span className="font-semibold">Official Value:</span> {item.officialValue ? formatCurrency(item.officialValue, item.currencyCode || 'RWF') : 'Not set'}</div>
                                <div><span className="font-semibold">Required Compensation:</span> {formatCurrency(item.requiredCompensation, item.currencyCode || 'RWF')}</div>
                                <div><span className="font-semibold">Amount Paid:</span> {formatCurrency(item.amountPaid, item.currencyCode || 'RWF')}</div>
                                <div><span className="font-semibold">Outstanding Balance:</span> <span className="font-bold text-red-600">{formatCurrency(item.outstandingBalance, item.currencyCode || 'RWF')}</span></div>
                              </div>
                            ))}
                          </div>
                        )}
                        {borrowFeedback.details.blockDetails.overdueItems && borrowFeedback.details.blockDetails.overdueItems.length > 0 && (
                          <div>
                            <div className="font-semibold">Overdue Items:</div>
                            {borrowFeedback.details.blockDetails.overdueItems.map((item, idx) => (
                              <div key={idx} className="ml-2 space-y-1 border-l-2 border-amber-200 pl-2">
                                <div><span className="font-semibold">Book:</span> {item.bookTitle}</div>
                                <div><span className="font-semibold">Copy:</span> {item.copyCode}</div>
                                <div><span className="font-semibold">Days Overdue:</span> {item.daysOverdue}</div>
                                <div><span className="font-semibold">Fine Amount:</span> {formatCurrency(item.amount, item.currencyCode || 'RWF')}</div>
                                <div><span className="font-semibold">Amount Paid:</span> {formatCurrency(item.amountPaid, item.currencyCode || 'RWF')}</div>
                                <div><span className="font-semibold">Outstanding Balance:</span> <span className="font-bold text-red-600">{formatCurrency(item.outstandingBalance, item.currencyCode || 'RWF')}</span></div>
                              </div>
                            ))}
                          </div>
                        )}
                        {borrowFeedback.details.blockDetails.damageItems && borrowFeedback.details.blockDetails.damageItems.length > 0 && (
                          <div>
                            <div className="font-semibold">Damaged Books:</div>
                            {borrowFeedback.details.blockDetails.damageItems.map((item, idx) => (
                              <div key={idx} className="ml-2 space-y-1 border-l-2 border-red-200 pl-2">
                                <div><span className="font-semibold">Book:</span> {item.bookTitle}</div>
                                <div><span className="font-semibold">Copy:</span> {item.copyCode}</div>
                                <div><span className="font-semibold">Damage Charge:</span> {formatCurrency(item.amount, item.currencyCode || 'RWF')}</div>
                                <div><span className="font-semibold">Amount Paid:</span> {formatCurrency(item.amountPaid, item.currencyCode || 'RWF')}</div>
                                <div><span className="font-semibold">Outstanding Balance:</span> <span className="font-bold text-red-600">{formatCurrency(item.outstandingBalance, item.currencyCode || 'RWF')}</span></div>
                              </div>
                            ))}
                          </div>
                        )}
                        {borrowFeedback.details.blockDetails.actionRequired && (
                          <div className="mt-2 p-2 bg-purple-50 border border-purple-200 rounded-lg">
                            <div className="font-semibold text-purple-800">Action Required:</div>
                            <div className="text-purple-700">{borrowFeedback.details.blockDetails.actionRequired}</div>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </dl>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Stats cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-6">
        {statCards.map((c) => (
          <div key={c.label} className="bg-white rounded-xl border border-gray-200 p-4 flex items-center gap-3 shadow-sm">
            <div>
              <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">{c.label}</p>
              <p className={`text-2xl font-bold ${c.text}`}>{c.value}</p>
            </div>
          </div>
        ))}
      </div>

      {/* Prominent return feedback */}
      {returnFeedback && (
        <div
          role="status"
          aria-live="polite"
          className={`mb-4 rounded-xl border shadow-sm overflow-hidden ${
            returnFeedback.type === 'success'
              ? 'border-green-200 bg-green-50'
              : 'border-purple-200 bg-purple-50'
          }`}
        >
          <div className="px-4 py-3 flex items-start gap-3">
            <div
              className={`mt-0.5 flex h-9 w-9 items-center justify-center rounded-full ${
                returnFeedback.type === 'success' ? 'bg-green-100 text-green-700' : 'bg-purple-100 text-purple-700'
              }`}
            >
              {returnFeedback.type === 'success' ? (
                <CircleCheck className="h-5 w-5" strokeWidth={1.9} aria-hidden="true" />
              ) : (
                <CircleAlert className="h-5 w-5" strokeWidth={1.9} aria-hidden="true" />
              )}
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className={`text-sm font-bold ${returnFeedback.type === 'success' ? 'text-green-800' : 'text-purple-800'}`}>
                    {returnFeedback.title}
                  </p>
                  <p className={`text-sm mt-0.5 ${returnFeedback.type === 'success' ? 'text-green-700' : 'text-purple-700'}`}>
                    {returnFeedback.message}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setReturnFeedback(null)}
                  className={`shrink-0 text-xs font-semibold ${returnFeedback.type === 'success' ? 'text-green-700 hover:text-green-900' : 'text-purple-700 hover:text-purple-900'}`}
                >
                  Dismiss
                </button>
              </div>
              {returnFeedback.details && (
                <dl className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-xs">
                  {returnFeedback.details.borrower && (
                    <div className="flex gap-2">
                      <dt className={`${returnFeedback.type === 'success' ? 'text-green-600' : 'text-purple-600'} font-semibold`}>Borrower:</dt>
                      <dd className={`${returnFeedback.type === 'success' ? 'text-green-800' : 'text-purple-800'} truncate`}>{returnFeedback.details.borrower}</dd>
                    </div>
                  )}
                  {returnFeedback.details.book && (
                    <div className="flex gap-2">
                      <dt className={`${returnFeedback.type === 'success' ? 'text-green-600' : 'text-purple-600'} font-semibold`}>Book:</dt>
                      <dd className={`${returnFeedback.type === 'success' ? 'text-green-800' : 'text-purple-800'} truncate`}>{returnFeedback.details.book}</dd>
                    </div>
                  )}
                  {returnFeedback.details.barcode && (
                    <div className="flex gap-2">
                      <dt className={`${returnFeedback.type === 'success' ? 'text-green-600' : 'text-purple-600'} font-semibold`}>Barcode/Copy:</dt>
                      <dd className={`${returnFeedback.type === 'success' ? 'text-green-800' : 'text-purple-800'} font-mono truncate`}>{returnFeedback.details.barcode}</dd>
                    </div>
                  )}
                  {returnFeedback.details.returnDate && (
                    <div className="flex gap-2">
                      <dt className={`${returnFeedback.type === 'success' ? 'text-green-600' : 'text-purple-600'} font-semibold`}>Return Date:</dt>
                      <dd className={`${returnFeedback.type === 'success' ? 'text-green-800' : 'text-purple-800'}`}>{returnFeedback.details.returnDate}</dd>
                    </div>
                  )}
                  {returnFeedback.details.returnCondition && (
                    <div className="flex gap-2">
                      <dt className={`${returnFeedback.type === 'success' ? 'text-green-600' : 'text-purple-600'} font-semibold`}>Return Condition:</dt>
                      <dd className={`${returnFeedback.type === 'success' ? 'text-green-800' : 'text-purple-800'}`}>{returnFeedback.details.returnCondition}</dd>
                    </div>
                  )}
                  {returnFeedback.details.outstandingFine && (
                    <div className="flex gap-2">
                      <dt className={`${returnFeedback.type === 'success' ? 'text-green-600' : 'text-purple-600'} font-semibold`}>Outstanding Fine:</dt>
                      <dd className={`${returnFeedback.type === 'success' ? 'text-green-800' : 'text-purple-800'}`}>{returnFeedback.details.outstandingFine}</dd>
                    </div>
                  )}
                  {returnFeedback.details.reason && (
                    <div className="sm:col-span-2 flex gap-2">
                      <dt className="text-purple-600 font-semibold">Reason:</dt>
                      <dd className="text-purple-800">{returnFeedback.details.reason}</dd>
                    </div>
                  )}
                </dl>
              )}
            </div>
          </div>
        </div>
      )}

<div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        {/* ============ LEFT: BORROW — scan the book to verify ============ */}
        <div className="space-y-6">
          {/* Borrower identification: student QR card or teacher name search. */}
          <div id="borrow-customer" className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
            <div className="px-5 py-3 bg-gradient-to-r from-green-50 to-emerald-50/60 border-b border-green-100 flex flex-wrap items-center gap-3">
              <div className="flex-1 min-w-0">
                <h2 className="font-bold text-gray-800">Step 1: Select the borrower</h2>
                <p className="text-xs text-gray-500">
                  {customer
                    ? `${customer.first_name} ${customer.last_name} · ${roleLabel(customer.role)}`
                    : borrowerType === 'TEACHER'
                      ? 'Search registered teacher by name — no teacher card or QR code required'
                      : 'Scan the student’s QR card, or search by name, student ID, or email'}
                </p>
              </div>
              {customer && (
                <span className={`px-2.5 py-1 rounded-full text-xs font-semibold ring-1 ${
                  customerSlotsLeft <= 0 ? 'bg-red-50 text-red-600 ring-red-200' : customerSlotsLeft === 1 ? 'bg-amber-50 text-amber-600 ring-amber-200' : 'bg-green-50 text-green-700 ring-green-200'
                }`}>
                  {customerCount} / {customerLimit} slots used
                </span>
              )}
            </div>
            <div className="px-4 py-3 space-y-2.5">
              <div className="grid grid-cols-2 gap-1 rounded-xl bg-gray-100 p-1" role="tablist" aria-label="Borrower type">
                <button
                  type="button"
                  role="tab"
                  aria-selected={borrowerType === 'STUDENT'}
                  onClick={() => switchBorrowerType('STUDENT')}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    borrowerType === 'STUDENT' ? 'bg-white text-[#3f6115] shadow-sm' : 'text-gray-500 hover:text-gray-700'
                  }`}
                >
                  Student
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={borrowerType === 'TEACHER'}
                  onClick={() => switchBorrowerType('TEACHER')}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    borrowerType === 'TEACHER' ? 'bg-white text-[#3f6115] shadow-sm' : 'text-gray-500 hover:text-gray-700'
                  }`}
                >
                  Teacher
                </button>
              </div>

              {borrowerType === 'STUDENT' ? (
                <>
                  <button type="button" onClick={() => { setBorrowFeedback(null); startScanner(); }} className="w-full rounded-lg bg-[#3f6115] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-green-700">
                    {customer ? 'Scan a different student card' : 'Scan student card'}
                  </button>
                  {customer ? (
                    <div className="rounded-lg bg-white border border-green-200 px-3 py-2.5">
                      <div className="flex items-center gap-2.5">
                        <UserAvatar user={customer} size="sm" />
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-semibold text-gray-800 truncate">{customer.first_name} {customer.last_name}</p>
                          <p className="text-xs text-gray-500 font-mono truncate">{customer.customer_id || customer.email}</p>
                        </div>
                        <span className={`text-xs font-semibold whitespace-nowrap ${customerSlotsLeft <= 0 ? 'text-red-600' : customerSlotsLeft === 1 ? 'text-amber-600' : 'text-emerald-600'}`}>
                          {customerSlotsLeft} slot{customerSlotsLeft === 1 ? '' : 's'} left
                        </span>
                      </div>
                      <MemberDetails user={customer} />
                      <button
                        type="button"
                        onClick={changeStudentMember}
                        className="mt-2.5 w-full rounded-lg border border-gray-300 px-3 py-2 text-xs font-semibold text-gray-700 transition hover:bg-gray-50"
                      >
                        Change student
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="flex items-center gap-2 pt-0.5" aria-hidden="true">
                        <span className="h-px flex-1 bg-gray-200" />
                        <span className="text-2xs font-semibold uppercase tracking-wide text-gray-400">or search manually</span>
                        <span className="h-px flex-1 bg-gray-200" />
                      </div>
                      <StudentSearch
                        inputId="borrow-student-search"
                        onSelect={selectStudentMember}
                        selectingId={studentSelectBusy}
                        hint="Partial names, full names, student ID, or email are accepted. No QR scan is required for this method."
                      />
                    </>
                  )}
                </>
              ) : teacherProfile ? (
                <TeacherProfileSummary
                  profile={teacherProfile}
                  busy={!!teacherSelectBusy}
                  onChange={changeTeacherMember}
                />
              ) : (
                <>
                  <div>
                    <label htmlFor="teacher-name-search" className="block text-sm font-medium text-gray-700 mb-1">
                      Search teacher by name
                    </label>
                    <input
                      id="teacher-name-search"
                      value={teacherQuery}
                      onChange={(e) => setTeacherQuery(e.target.value)}
                      placeholder="First name, last name, or full name..."
                      autoComplete="off"
                      className="w-full px-3 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-green-500 focus:border-green-500 text-sm"
                    />
                    <p className="mt-1 text-xs text-gray-500">
                      Partial names are accepted. No teacher card or QR scan is required for this method.
                    </p>
                  </div>

                  {teacherQuery.trim().length < 2 && (
                    <p className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-xs text-gray-600">
                      Type at least 2 letters of a first name, last name, or full name to see matching teacher.
                    </p>
                  )}

                  {teacherSearching && (
                    <p role="status" className="text-xs text-gray-500">Searching registered teacher…</p>
                  )}

                  {teacherError && (
                    <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
                      {teacherError}
                    </p>
                  )}

                  {!teacherSearching && !teacherError && teacherResults.length > 0 && (
                    <div className="overflow-hidden rounded-lg border border-gray-200 divide-y divide-gray-100">
                      {teacherResults.map((member) => {
                        const busy = teacherSelectBusy === member.id;
                        const blocked = member.status !== 'ACTIVE';
                        return (
                          <button
                            key={member.id}
                            type="button"
                            onClick={() => selectTeacherMember(member)}
                            disabled={busy || !!teacherSelectBusy}
                            className="flex w-full items-center gap-2.5 bg-white px-3 py-2.5 text-left transition hover:bg-green-50/70 disabled:cursor-wait disabled:opacity-60"
                          >
                            <UserAvatar user={member} size="sm" />
                            <div className="flex-1 min-w-0">
                              <p className="text-sm font-semibold text-gray-800 truncate">
                                {member.first_name} {member.last_name}
                              </p>
                              <p className="text-xs text-gray-500 truncate">
                                <span className="font-mono">{member.customer_id}</span>
                                {member.email ? ` · ${member.email}` : ''}
                              </p>
                              <p className="text-2xs text-gray-500 mt-0.5">
                                {member.active_borrowings} book{member.active_borrowings === 1 ? '' : 's'} borrowed
                                {member.overdue_borrowings > 0 ? ` · ${member.overdue_borrowings} overdue` : ''}
                              </p>
                            </div>
                            <span className={`shrink-0 rounded-full px-2 py-0.5 text-2xs font-bold ring-1 ${
                              blocked
                                ? 'bg-red-50 text-red-700 ring-red-200'
                                : 'bg-green-50 text-green-700 ring-green-200'
                            }`}>
                              {busy ? 'LOADING…' : member.status}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {!teacherSearching && !teacherError && teacherQuery.trim().length >= 2 && teacherResults.length === 0 && (
                    <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                      No registered teacher account matches “{teacherQuery.trim()}”. Check the spelling or search by first or last name.
                    </p>
                  )}
                </>
              )}

              {customer && customerRequests.length > 0 && (
                <div className="rounded-lg border border-amber-200 overflow-hidden">
                  <p className="px-3 py-1.5 bg-amber-50 text-xs font-semibold text-amber-700">
                   {customerRequests.length} legacy request{customerRequests.length === 1 ? '' : 's'} — scanning the reserved book completes checkout
                  </p>
                  <div className="divide-y divide-amber-100">
                    {customerRequests.map((r) => (
                      <div key={r.id} className="px-3 py-2 flex items-center gap-2 bg-white">
                        <div className="flex-1 min-w-0">
                          <p className="text-xs font-semibold text-gray-800 truncate">{r.title}</p>
                          <p className="text-xs text-gray-500 font-mono truncate">{r.copy_code}</p>
                        </div>
                        <span className={`text-2xs font-bold px-1.5 py-0.5 rounded bg-amber-50 text-amber-600 ${approvingId === r.id ? 'animate-pulse' : ''}`}>
                          {approvingId === r.id ? 'CHECKING OUT…' : 'REQUESTED'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Step 2: scanning is only available once a verified borrower is selected. */}
          {customer && (
            <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
              <div className="px-5 py-3 bg-gradient-to-r from-blue-50 to-indigo-50/60 border-b border-blue-100 flex items-center gap-3">
                <div>
                  <h2 className="font-bold text-gray-800">Step 2: Scan the book the borrower brought</h2>
                  <p className="text-xs text-gray-500">Scanning an available copy records the transaction and checks the borrowing limit and account rules automatically.</p>
                </div>
              </div>
              <div className="px-4 py-3">
              {/* Borrowing period and deadline. These live here, immediately
                  before the scan that issues the loan, because this panel is
                  where the librarian is standing when the book changes hands.
                  Whichever is chosen is sent with the borrow request and stored
                  on the loan record. */}
              <div className="mb-3 rounded-xl border border-gray-200 bg-slate-50 p-3.5 space-y-2.5">
                <div className="flex flex-wrap justify-between items-center gap-2">
                  <span className="text-sm text-gray-600">Borrowing period</span>
                  <div className="flex items-center gap-2">
                    <select
                      value={loanDays}
                      disabled={!!customDueDate}
                      onChange={(e) => setLoanDays(Number(e.target.value))}
                      title="Borrowing period in days"
                      className="text-sm border rounded-lg px-2 py-1 bg-white focus:ring-2 focus:ring-green-500 focus:outline-none disabled:opacity-40"
                    >
                      <option value={3}>3 days</option>
                      <option value={7}>7 days</option>
                      <option value={14}>14 days</option>
                      <option value={21}>21 days</option>
                      <option value={30}>30 days</option>
                      <option value={60}>60 days</option>
                    </select>
                    <input
                      type="date"
                      value={customDueDate}
                      min={tomorrowInputValue}
                      onChange={(e) => setCustomDueDate(e.target.value)}
                      title="Or choose an exact return date"
                      className="text-sm border rounded-lg px-2 py-1 bg-white focus:ring-2 focus:ring-green-500 focus:outline-none"
                    />
                    {customDueDate && (
                      <button
                        type="button"
                        onClick={() => setCustomDueDate('')}
                        title="Go back to using the borrowing period"
                        className="text-xs font-semibold text-gray-500 hover:text-gray-700 px-1.5 py-1 rounded hover:bg-gray-200"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex justify-between items-center gap-2">
                  <span className="text-sm text-gray-600">Borrowing date</span>
                  <span className="text-sm font-semibold text-gray-800">
                    {new Date().toLocaleDateString('en-GB', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}
                  </span>
                </div>

                <div className="flex justify-between items-center gap-2">
                  <span className="text-sm text-gray-600">Return deadline</span>
                  <span className="text-sm font-semibold text-gray-800">
                    {dueDate.toLocaleDateString('en-GB', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}
                  </span>
                </div>

                <div className="flex justify-between items-center gap-2">
                  <span className="text-sm text-gray-600">Time remaining</span>
                  <span className="text-sm font-semibold text-gray-800">
                    {Math.max(0, Math.round((dueDate - new Date()) / 86400000))} day{Math.max(0, Math.round((dueDate - new Date()) / 86400000)) === 1 ? '' : 's'}
                  </span>
                </div>

                <p className="text-xs text-gray-500 leading-relaxed pt-2 border-t border-gray-200">
                  {policy?.reminder_lead_days
                    ? `The borrower is reminded automatically ${policy.reminder_lead_days} day${policy.reminder_lead_days === 1 ? '' : 's'} before this date. `
                    : 'The borrower is reminded automatically one day before this date. '}
                  {policy?.fine_rule || `Returning late is charged ${DAILY_FINE_RATE} RWF per overdue calendar day.`}
                </p>
              </div>

              <input
                ref={pageCopyInputRef}
                value={pageCopyCode}
                onChange={(e) => setPageCopyCode(e.target.value)}
                onKeyDown={(e) => {
                  const isEnter = e.key === 'Enter';
                  const isTab = e.key === 'Tab';
                  if (!isEnter && !isTab) return;
                  // Read the DOM value, not React state: a USB scanner types a
                  // whole code between renders and state can still be stale.
                  const value = e.currentTarget.value;
                  if (isTab && value.trim().length < 3) return;
                  e.preventDefault();
                  setPageCopyCode(value);
                  resolvePageBookScan(value).then((handled) => {
                    // Clear only the code that was just processed; never wipe
                    // text the operator started typing for the next book.
                    if (handled) setPageCopyCode((prev) => (prev === value ? '' : prev));
                  });
                }}
                placeholder="Scan book barcode / copy code..."
                className="w-full px-3 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 font-mono text-sm"
              />
              <button type="button" onClick={() => { setBorrowFeedback(null); startPageBookScanner(); }} className="mt-2 px-4 py-2 bg-gradient-to-r from-blue-600 to-indigo-500 text-white rounded-lg text-sm font-medium hover:opacity-90 transition">Scan book barcode</button>
              <p className="text-xs text-gray-500 mt-2.5">
                Borrowing for <span className="font-semibold text-gray-700">{customer.first_name} {customer.last_name}</span> ({roleLabel(customer.role)}).
              </p>
              </div>
            </div>
          )}

          {/* ===== Borrow Modal (confirm / success) ===== */}
          <Modal open={!!pending || !!success} onClose={closeModal} title={success ? 'Borrow Successful' : 'Confirm Borrow'}>
            {success ? (
              <div>
                <div className="flex flex-col items-center text-center mb-5">
                  <h4 className="font-bold text-gray-800">{success.book.title}</h4>
                  <p className="text-sm text-gray-500 mt-1">borrowed for <strong>{success.customerName}</strong></p>
                  {success.copyCode && <span className="mt-2 px-3 py-1 bg-slate-100 rounded-full text-xs font-mono text-gray-600">{success.copyCode}</span>}
                  <div className="mt-4 bg-slate-50 rounded-xl px-5 py-3 w-full">
                    <div className="flex justify-between text-sm">
                      <span className="text-gray-600">Return by</span>
                      <span className="font-semibold text-gray-800">
                        {new Date(success.dueDate).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}
                      </span>
                    </div>
                    <div className="flex justify-between text-sm mt-2">
                      <span className="text-gray-600">Borrow count</span>
                      <span className="font-semibold text-gray-800">{success.borrowCount} / {success.borrowLimit}</span>
                    </div>
                  </div>
                </div>
                <div className="border-t pt-4 flex justify-end">
                  <button onClick={closeModal} className="px-6 py-2.5 rounded-lg bg-[#3f6115] text-white text-sm font-medium hover:bg-green-700 transition">Done</button>
                </div>
              </div>
            ) : pending && (
              <div>
                <div className="flex gap-4 mb-5">
                  <div className="w-20 h-28 rounded-lg overflow-hidden bg-gradient-to-br from-green-100 to-blue-100 flex items-center justify-center shrink-0">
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
                    <span className="inline-block mt-1.5 px-2 py-0.5 bg-blue-100 text-blue-700 rounded text-xs">
                      {pending.isDigital ? 'Digital' : 'Physical'}
                    </span>
                  </div>
                </div>

                {/* Everything stored on the scanned book, retrieved from the
                    record the barcode points to. */}
                {!pending.isDigital && (
                  <dl className="mb-5 rounded-xl border border-gray-200 bg-gray-50/60 p-3 grid grid-cols-2 sm:grid-cols-3 gap-x-3 gap-y-1.5 text-xs">
                    {[
                      ['Title', pending.book.title],
                      ['Author', pending.book.author],
                      ['Category', pending.book.category],
                      ['Subject', pending.book.subject],
                      ['Level', pending.book.grade_level],
                      ['Publication Year', pending.book.publish_year],
                      ['Shelf Location', pending.book.shelf_location],
                      ['Barcode', scannedCopy || null]
                    ].map(([k, v]) => (
                      <div key={k} className="min-w-0">
                        <dt className="text-gray-500">{k}</dt>
                        <dd className={`font-medium text-gray-700 truncate ${k === 'Barcode' ? 'font-mono' : ''}`} title={String(v || '')}>
                          {v || '—'}
                        </dd>
                      </div>
                    ))}
                  </dl>
                )}

                {/* The borrowing period and deadline are set in Step 2, next to
                    the scan that issues the loan. This dialog only confirms the
                    transaction, so it reads the terms back rather than editing
                    them — there is nowhere here to change a deadline that would
                    be applied later. */}
                <div className="bg-slate-50 rounded-xl p-4 mb-5 space-y-3">
                  <div className="flex justify-between items-center gap-3">
                    <span className="text-sm text-gray-600">Borrower</span>
                    <span className="text-sm font-semibold text-gray-800 text-right truncate">
                      {customer.first_name} {customer.last_name} · {customer.customer_id || customer.email}
                    </span>
                  </div>
                  <div className="flex justify-between items-center gap-3">
                    <span className="text-sm text-gray-600">Borrowing period</span>
                    <span className="text-sm font-semibold text-gray-800">
                      {customDueDate ? 'Exact date chosen' : `${loanDays} days`}
                    </span>
                  </div>
                  <div className="flex justify-between items-center gap-3">
                    <span className="text-sm text-gray-600">Borrowing date</span>
                    <span className="text-sm font-semibold text-gray-800">
                      {new Date().toLocaleDateString('en-GB', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}
                    </span>
                  </div>
                  <div className="flex justify-between items-center gap-3">
                    <span className="text-sm text-gray-600">Return deadline</span>
                    <span className="text-sm font-semibold text-gray-800 text-right">
                      {dueDate.toLocaleDateString('en-GB', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}
                    </span>
                  </div>
                  <div className="flex justify-between items-center gap-3">
                    <span className="text-sm text-gray-600">Time remaining</span>
                    <span className="text-sm font-semibold text-gray-800 text-right">
                      {Math.max(0, Math.round((dueDate - new Date()) / 86400000))} day{Math.max(0, Math.round((dueDate - new Date()) / 86400000)) === 1 ? '' : 's'}
                    </span>
                  </div>
                  <p className="text-xs text-gray-500 leading-relaxed pt-1 border-t border-gray-200">
                    {policy?.reminder_lead_days
                      ? `The borrower is reminded automatically ${policy.reminder_lead_days} day${policy.reminder_lead_days === 1 ? '' : 's'} before this date. `
                      : 'The borrower is reminded automatically one day before this date. '}
                    {policy?.fine_rule || `Returning late is charged ${DAILY_FINE_RATE} RWF per overdue calendar day.`}
                  </p>
                  <div className="flex justify-between items-center gap-3">
                    <span className="text-sm text-gray-600">Borrow slots</span>
                    <span className={`text-sm font-semibold ${customerSlotsLeft <= 0 ? 'text-red-600' : customerSlotsLeft === 1 ? 'text-amber-600' : 'text-emerald-600'}`}>
                      {customerCount} / {customerLimit} used — {customerSlotsLeft} left
                    </span>
                  </div>
                </div>

                <div className="mb-5 rounded-xl border-2 border-blue-200 bg-blue-50 p-4">
                  <div className="flex items-center justify-between mb-3">
                    <h5 className="font-semibold text-blue-800 flex items-center gap-2"> Scan the book (barcode / QR)</h5>
                    {scannedCopy && <span className="px-2.5 py-1 bg-emerald-100 text-emerald-700 rounded-lg text-sm font-mono font-semibold">{scannedCopy}</span>}
                  </div>
                  {pending.isDigital ? (
                    <p className="text-xs text-blue-700/80 mb-2">
                      Scan the QR code the member presents for this digital book. It must match the QR stored on the e-book — the system only confirms the borrow if the QR matches.
                    </p>
                  ) : (
                    <p className="text-xs text-blue-700/80 mb-2">Scan the barcode / QR code on the book copy that is being borrowed. This records the exact copy (or ISBN) issued to the member.</p>
                  )}
                  <button
                    type="button"
                    onClick={() => { setBorrowFeedback(null); startBookScanner(); }}
                    className={`w-full py-2.5 rounded-lg text-sm font-medium transition ${
                      scannedCopy ? 'bg-emerald-600 text-white cursor-default' : 'bg-gradient-to-r from-blue-600 to-indigo-500 text-white hover:opacity-90'
                    }`}
                  >
                    {scannedCopy ? ' Book scanned' : ' Scan book barcode / QR code'}
                  </button>
                  {scannedCopy && (
                    <button
                      type="button"
                      onClick={() => setScannedCopy(null)}
                      className="mt-2 w-full py-2 rounded-lg text-xs text-red-600 hover:bg-red-50 transition"
                    >
                      Clear scanned code
                    </button>
                  )}
                </div>

                <div className="flex gap-3">
                  <button
                    onClick={closeModal}
                    className="flex-1 py-2.5 rounded-lg border border-gray-300 text-gray-600 text-sm font-medium hover:bg-gray-50 transition"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={confirmBorrow}
                    disabled={borrowingId === pending.book.id || customerSlotsLeft <= 0 || !scannedCopy}
                    className={`flex-1 py-2.5 rounded-lg text-white text-sm font-medium transition ${
                      customerSlotsLeft <= 0 || !scannedCopy
                        ? 'bg-gray-300 cursor-not-allowed'
                        : borrowingId === pending.book.id
                          ? 'bg-green-500'
                          : 'bg-[#3f6115] hover:bg-green-700'
                    }`}
                  >
                    {borrowingId === pending.book.id
                      ? 'Borrowing...'
                      : !scannedCopy
                        ? 'Scan book to continue'
                        : 'Confirm Borrow'}
                  </button>
                </div>
              </div>
            )}
          </Modal>
        </div>

        {/* ============ RIGHT: RETURN — book barcode first ============ */}
        <div className="space-y-6">
          <section className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
            <header className="flex items-center gap-3 border-b border-blue-100 bg-gradient-to-r from-blue-50 to-indigo-50/60 px-5 py-3">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-blue-600 text-xs font-bold text-white">1</span>
              <div>
                <h2 className="font-bold text-gray-800">Scan the book copy barcode</h2>
                <p className="text-xs text-gray-500">The borrower and active loan are identified automatically from this copy.</p>
              </div>
            </header>
            <div className="space-y-3 px-4 py-3">
              <input
                ref={returnCopyInputRef}
                value={retForm.copy_code}
                onChange={(event) => {
                  setRetForm({ copy_code: event.target.value, condition: '', condition_note: '', unavailable: false });
                  setRetVerified(null);
                  setRetCustomer(null);
                  setRetMismatch('');
                  setReturnFeedback(null);
                }}
                onKeyDown={(event) => {
                  const isEnter = event.key === 'Enter';
                  const isTab = event.key === 'Tab';
                  if (!isEnter && !isTab) return;
                  // Use the live DOM value: scanner input can outrun React state.
                  const value = event.currentTarget.value;
                  if (isTab && value.trim().length < 3) return;
                  event.preventDefault();
                  setRetForm((prev) => ({ ...prev, copy_code: value }));
                  resolveReturnScan(value);
                }}
                placeholder="Scan or enter the physical copy barcode..."
                className="w-full rounded-lg border border-gray-200 px-3 py-2 font-mono text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={startReturnScanner} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-blue-700">
                  Scan book barcode
                </button>
                <button type="button" onClick={() => resolveReturnScan(retForm.copy_code)} disabled={returnLookupBusy || !retForm.copy_code.trim()} className="rounded-lg border border-blue-200 px-4 py-2 text-sm font-medium text-blue-700 transition hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-50">
                  {returnLookupBusy ? 'Looking up copy…' : 'Find active loan'}
                </button>
              </div>
              {returnLookupBusy && <p role="status" className="text-xs text-gray-500">Checking the barcode and active borrowing record…</p>}
              {retMismatch && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{retMismatch}</p>}
            </div>
          </section>

          {/* Optional return helper: find the student first, then pick one of
              their active loans. The scanned-copy path above is unchanged. */}
          <section className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
            <header className="flex items-center gap-3 border-b border-violet-100 bg-gradient-to-r from-violet-50 to-purple-50/60 px-5 py-3">
              <span className="flex h-7 shrink-0 items-center justify-center rounded-lg bg-violet-600 px-2 text-2xs font-bold text-white">OR</span>
              <div>
                <h2 className="font-bold text-gray-800">Find a student to view borrowed books</h2>
                <p className="text-xs text-gray-500">Search by name, student ID, or email, then choose a borrowed copy to prepare its return.</p>
              </div>
            </header>
            <div className="space-y-3 px-4 py-3">
              <StudentSearch
                inputId="return-student-search"
                label="Search Student by Name or Student ID"
                placeholder="Enter student name, student ID, or email..."
                hint="Partial names are accepted. The book barcode scan above still works without this step."
                onSelect={selectReturnStudent}
                selectingId={retStudentSelectBusy}
                selectedId={retCustomer?.id}
              />

              {retStudentSearchActive && retStudentLoans.length > 0 && (
                <div className="overflow-hidden rounded-lg border border-gray-200">
                  <p className="bg-gray-50 px-3 py-1.5 text-xs font-semibold text-gray-600">
                    Current borrowed books ({retStudentLoans.length}) — select one to prepare its return
                  </p>
                  <div className="divide-y divide-gray-100">
                    {retStudentLoans.map((loan) => {
                      const chosen = retVerified?.copy_code === loan.copy_code;
                      return (
                        <button
                          key={loan.id}
                          type="button"
                          onClick={() => resolveReturnScan(loan.copy_code)}
                          disabled={returnLookupBusy}
                          className={`flex w-full items-center gap-2 px-3 py-2 text-left transition disabled:cursor-wait disabled:opacity-60 ${
                            chosen ? 'bg-green-50' : 'hover:bg-gray-50'
                          }`}
                        >
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-xs font-semibold text-gray-800">{loan.title}</span>
                            <span className="block truncate font-mono text-2xs text-gray-500">{loan.copy_code}</span>
                            <span className="block text-2xs text-gray-500">
                              Due {formatDueDate(loan.due_date)}
                              {Number(loan.days_overdue) > 0 ? ` · ${loan.days_overdue} day${Number(loan.days_overdue) === 1 ? '' : 's'} overdue` : ''}
                            </span>
                          </span>
                          <span className={`shrink-0 rounded-full px-2 py-0.5 text-2xs font-bold ${
                            chosen ? 'bg-green-100 text-green-700' : 'bg-violet-50 text-violet-700'
                          }`}>
                            {chosen ? 'SELECTED' : 'PREPARE RETURN'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {retStudentSearchActive && retStudentLoans.length === 0 && (
                <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  This student has no books currently borrowed — there is nothing to return.
                </p>
              )}
            </div>
          </section>

          {retVerified && retCustomer && (
            <section className="overflow-hidden rounded-xl border border-green-200 bg-white shadow-sm">
              <header className="flex items-center gap-3 border-b border-green-100 bg-green-50 px-5 py-3">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-green-700 text-xs font-bold text-white">2</span>
                <div>
                  <h2 className="font-bold text-gray-800">Review the active loan</h2>
                  <p className="text-xs text-gray-500">Borrower details came from the scanned copy's active loan.</p>
                </div>
              </header>
              <div className="space-y-4 p-4">
                <div className="flex items-center gap-3 rounded-lg border border-green-100 bg-green-50/50 p-3">
                  <UserAvatar user={retCustomer} size="sm" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-gray-900">{retCustomer.first_name} {retCustomer.last_name}</p>
                    <p className="truncate font-mono text-xs text-gray-500">{retCustomer.customer_id || retCustomer.email}</p>
                  </div>
                  <span className="rounded-full bg-white px-2.5 py-1 text-xs font-semibold text-green-700">{retCustomer.role}</span>
                </div>
                <MemberDetails user={retCustomer} />
                <dl className="grid grid-cols-1 gap-3 rounded-lg border border-gray-200 bg-gray-50 p-3 text-xs sm:grid-cols-2">
                  {[
                    ['Book title', retVerified.title],
                    ['Copy identifier', retVerified.copy_code],
                    ['Borrowing date', formatDueDate(retVerified.borrow_date)],
                    ['Due date', formatDueDate(retVerified.due_date)],
                    ['Loan status', retVerified.status],
                    ['Copy status', retVerified.copy_status],
                    ['Overdue', retVerified.days_overdue > 0 ? `${retVerified.days_overdue} day(s)` : 'No']
                  ].map(([label, value]) => (
                    <div key={label} className="min-w-0">
                      <dt className="text-gray-500">{label}</dt>
                      <dd className={`mt-0.5 break-words font-semibold text-gray-800 ${label.includes('identifier') ? 'font-mono' : ''}`}>{value || '—'}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            </section>
          )}

          {/* Hidden legacy card-first controls retained for existing state migration. */}
          <div className="hidden">
            <div className="px-5 py-3 bg-gradient-to-r from-violet-50 to-purple-50/60 border-b border-violet-100 flex items-center gap-3">
              <div className="flex items-center justify-center w-7 h-7 rounded-lg bg-violet-600 text-white text-xs font-bold shrink-0">1</div>
              <div className="flex-1 min-w-0">
                <h2 className="font-bold text-gray-800">Legacy return scan</h2>
                <p className="text-xs text-gray-500">The active return workflow scans only the book copy barcode.</p>
              </div>
              {retCustomer && (
                <button
                  type="button"
                  onClick={clearReturnFlow}
                  className="px-2.5 py-1 text-xs font-semibold text-gray-500 hover:text-gray-700 hover:bg-white rounded-lg ring-1 ring-gray-200 transition shrink-0"
                >
                  Change borrower
                </button>
              )}
            </div>
            <div className="px-4 py-3 space-y-2.5">
              <div className="flex gap-2">
                <input
                  value={retCardInput}
                  onChange={(e) => setRetCardInput(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); resolveReturnScan(retForm.copy_code); } }}
                  placeholder="Scan or type the card's customer ID (e.g. STU0001)"
                  className="flex-1 px-3 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-violet-500 focus:border-violet-500 font-mono text-sm"
                />
                      <button type="button" onClick={startReturnScanner} className="px-3.5 py-2 bg-violet-600 text-white rounded-lg text-sm font-medium hover:bg-violet-700 transition">Scan book barcode</button>
              </div>

              {retCustomer && (() => {
                const loans = activeLoans.filter(l => l.user_id === retCustomer.id);
                return (
                  <>
                    <div className="rounded-lg bg-white border border-violet-200 px-3 py-2.5">
                      <div className="flex items-center gap-2.5">
                        <UserAvatar user={retCustomer} size="sm" />
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-semibold text-gray-800 truncate">{retCustomer.first_name} {retCustomer.last_name}</p>
                          <p className="text-xs text-gray-500 font-mono truncate">{retCustomer.customer_id || retCustomer.email}</p>
                        </div>
                        <span className={`text-xs font-semibold whitespace-nowrap ${loans.length === 0 ? 'text-gray-500' : 'text-violet-700'}`}>
                          {loans.length} book{loans.length === 1 ? '' : 's'} on loan
                        </span>
                      </div>
                      <MemberDetails user={retCustomer} />
                    </div>
                    {loans.length > 0 ? (
                      <div className="rounded-lg border border-gray-200 divide-y divide-gray-100 overflow-hidden">
                        {loans.map((l) => (
                          <div key={l.id} className="px-3 py-2 flex items-center gap-2 bg-gray-50/60">
                            <div className="flex-1 min-w-0">
                              <p className="text-xs font-semibold text-gray-800 truncate">{l.title}</p>
                              <p className="text-xs text-gray-500 font-mono truncate">{l.copy_code}</p>
                              <LoanDeadline loan={l} className="mt-0.5" />
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <FineBadge loan={l} />
                              <span className={`text-xs font-semibold whitespace-nowrap ${dueLabel(l).tone}`}>{dueLabel(l).text}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-amber-600 font-medium">This member has no books currently borrowed — there is nothing to return.</p>
                    )}
                  </>
                );
              })()}
            </div>
          </div>

          {/* Step 2: scan the book being handed over. Verified against THIS
              borrower's loans — anything else is rejected. */}
          <div className={`hidden bg-white rounded-xl border shadow-sm overflow-hidden transition ${retCustomer ? 'border-gray-200' : 'border-gray-200 opacity-60'}`}>
            <div className="px-5 py-3 bg-gradient-to-r from-blue-50 to-indigo-50/60 border-b border-blue-100 flex items-center gap-3">
              <div className="flex items-center justify-center w-7 h-7 rounded-lg bg-blue-600 text-white text-xs font-bold shrink-0">2</div>
              <div>
                <h2 className="font-bold text-gray-800">Scan the book being returned</h2>
                <p className="text-xs text-gray-500">The barcode must match a book on this borrower's borrowing record</p>
              </div>
            </div>
            <div className="px-4 py-3">
              <input
                value={retForm.copy_code}
                onChange={(e) => { setRetForm(f => ({ ...f, copy_code: e.target.value })); setRetVerified(null); setRetMismatch(''); }}
                onKeyDown={(e) => { if (e.key === 'Enter') resolveReturnScan(retForm.copy_code); }}
                placeholder={retCustomer ? 'Scan or enter the book barcode...' : 'Scan the library card first'}
                disabled={!retCustomer}
                className="w-full px-3 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 font-mono text-sm disabled:bg-gray-50 disabled:text-gray-500 disabled:cursor-not-allowed"
              />
              <div className="flex gap-2 mt-2">
                <button
                  type="button"
                  onClick={startReturnScanner}
                  disabled={!retCustomer}
                  className="px-4 py-2 bg-gradient-to-r from-blue-600 to-indigo-500 text-white rounded-lg text-sm font-medium hover:opacity-90 transition disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  Scan book barcode
                </button>
                <button
                  type="button"
                  onClick={() => resolveReturnScan(retForm.copy_code)}
                  disabled={!retCustomer}
                  className="px-4 py-2 border border-blue-200 text-blue-700 rounded-lg text-sm font-medium hover:bg-blue-50 transition disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  Verify book
                </button>
              </div>

              {retVerified && (
                <div className="mt-3 rounded-lg bg-green-50 border border-green-200 px-3 py-2.5 flex items-center gap-2.5">
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-gray-800 truncate">{retVerified.title}</p>
                    <p className="text-xs text-gray-500 font-mono truncate">{retVerified.copy_code}</p>
                  </div>
                  <span className="text-xs font-semibold text-emerald-700 whitespace-nowrap"> Matches this borrower's borrowed copy</span>
                </div>
              )}
              {retMismatch && (
                <div className="mt-3 rounded-lg bg-red-50 border border-red-200 px-3 py-2.5">
                  <p className="text-sm font-semibold text-red-700">{retMismatch}</p>
                  <p className="text-xs text-red-500 mt-0.5">Nothing was changed. Check the book and the card, then scan again.</p>
                </div>
              )}
            </div>
          </div>

          {/* Books currently on loan — searchable and filterable */}
          <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
            <div className="px-5 py-3 bg-gradient-to-r from-amber-50 to-orange-50/60 border-b border-amber-100 flex flex-wrap items-center gap-3">
              <div className="flex-1 min-w-0">
                <h2 className="font-bold text-gray-800">Books Currently Borrowed</h2>
                <p className="text-xs text-gray-500">Every book that is out with a member — search, then return it</p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <span className="px-2.5 py-1 bg-white ring-1 ring-amber-200 text-amber-700 rounded-full text-xs font-semibold">
                  {activeLoans.length} out
                </span>
                {overdueCount > 0 && (
                  <span className="px-2.5 py-1 bg-red-50 ring-1 ring-red-200 text-red-700 rounded-full text-xs font-semibold">
                    {overdueCount} overdue
                  </span>
                )}
              </div>
            </div>

            {/* Search + filters */}
            <div className="px-4 py-3 border-b border-gray-100 space-y-2.5">
              <input
                value={loanSearch}
                onChange={(e) => setLoanSearch(e.target.value)}
                placeholder="Search by book title, copy code, or member name / ID..."
                className="w-full px-3 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500 focus:border-amber-500 text-sm"
              />
              <div className="flex flex-wrap gap-1.5">
                {[
                  { key: 'ALL', label: `All (${activeLoans.length})` },
                  { key: 'OVERDUE', label: `Overdue (${overdueCount})` },
                  { key: 'DUE_SOON', label: `Due soon (${dueSoonCount})` }
                ].map((t) => (
                  <button
                    key={t.key}
                    type="button"
                    onClick={() => setLoanFilter(t.key)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                      loanFilter === t.key
                        ? 'bg-amber-500 text-white'
                        : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
                {loanSearch && (
                  <button
                    type="button"
                    onClick={() => { setLoanSearch(''); setLoanFilter('ALL'); }}
                    className="px-3 py-1.5 rounded-lg text-xs font-semibold text-gray-500 hover:bg-gray-100 transition"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>

            <div className="max-h-[28rem] overflow-y-auto divide-y divide-gray-100">
              {visibleLoans.length === 0 ? (
                <div className="px-4 py-10 text-center text-sm text-gray-500">
                  {activeLoans.length === 0
                    ? 'No books are currently borrowed.'
                    : 'No borrowed books match this search or filter.'}
                </div>
              ) : (
                visibleLoans.map((l) => {
                  const due = dueLabel(l);
                  const over = isOverdue(l);
                  const soon = isDueSoon(l) && !over;
                  return (
                    <div
                      key={l.id}
                      className={`px-4 py-3 flex flex-wrap sm:flex-nowrap items-center gap-3 transition ${
                        over ? 'bg-red-50/40 hover:bg-red-50/70' : soon ? 'bg-amber-50/40 hover:bg-amber-50/70' : 'hover:bg-gray-50'
                      }`}
                    >
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-semibold text-gray-800 truncate">{l.title}</p>
                        <p className="text-xs text-gray-500 truncate">
                          <span className="font-mono">{l.copy_code}</span>
                          {' · '}
                          {l.first_name} {l.last_name}
                          {l.customer_id && (
                            <>
                              {' · '}
                              <span className="font-mono">{l.customer_id}</span>
                              {l.role === 'STUDENT'
                                ? ` · ${l.secondary_class_name || l.vocational_level_name || l.class_name || 'Class not assigned'} · ${l.academic_combination_name || 'Combination not assigned'}`
                                : l.role === 'TEACHER' ? ' (Teacher)' : ''}
                            </>
                          )}
                        </p>
                        {/* Borrowing period, deadline, days left and — when the
                            book is late — the overdue days and what is owed. */}
                        <LoanDeadline loan={l} className="mt-1" />
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <FineBadge loan={l} />
                        <button
                          type="button"
                          onClick={() => openDueEdit(l)}
                          title="Change the return date"
                          className="px-2 py-0.5 rounded-full text-2xs font-bold bg-gray-100 text-gray-600 hover:bg-gray-200 transition"
                        >
                          Change date
                        </button>
                        <span className={`px-2 py-0.5 rounded-full text-2xs font-bold ${
                          over || l.status === 'OVERDUE'
                            ? 'bg-red-100 text-red-700'
                            : l.status === 'BORROWED'
                              ? 'bg-amber-100 text-amber-800'
                              : soon ? 'bg-amber-100 text-amber-700' : 'bg-blue-100 text-blue-700'
                        }`}>
                          {over || l.status === 'OVERDUE' ? 'OVERDUE' : soon ? due.text : l.status}
                        </span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Step 3: confirm the return after reviewing the loan identified by barcode. */}
          <form id="return-form" onSubmit={handleReturn} className={`bg-white rounded-xl border shadow-sm overflow-hidden transition ${retVerified ? 'border-green-200' : 'border-gray-200'}`}>
            <div className="px-5 py-3 bg-gradient-to-r from-green-50 to-emerald-50/60 border-b border-green-100 flex items-center gap-3">
              <div className="flex items-center justify-center w-7 h-7 rounded-lg bg-emerald-600 text-white text-xs font-bold shrink-0">3</div>
              <div>
                <h2 className="font-bold text-gray-800">Confirm the return</h2>
                <p className="text-xs text-gray-500">Assess this exact copy's physical condition before confirming the return.</p>
              </div>
            </div>
            <div className="px-4 py-3 space-y-3">
              {retVerified && (
                <div className="rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-sm text-[#3f6115] font-medium">
                Returning <span className="font-mono">{retVerified.copy_code}</span> — {retVerified.title} ({retVerified.first_name} {retVerified.last_name})
                {conditionBeforeReturn && conditionBeforeReturn !== 'GOOD' && (
                  <span className="ml-2 inline-flex items-center gap-1 rounded bg-amber-100 px-2 py-0.5 text-2xs font-bold text-amber-700 border border-amber-200">
                    Pre-existing condition: {conditionBeforeReturn}
                  </span>
                )}
                </div>
              )}
              <div>
                <label className="block text-sm font-medium text-gray-600 mb-1">Condition Assessment</label>
                <select
                  value={retForm.condition}
                  required
                  onChange={(e) => setRetForm({ ...retForm, condition: e.target.value, unavailable: false })}
                  className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-green-500"
                >
                  <option value="">-- Select assessed condition --</option>
                  {returnConditionOptions.map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </select>
                {['DAMAGED', 'NEEDS_REPAIR'].includes(conditionBeforeReturn) && (
                  <p className="mt-1 text-xs text-amber-700">
                    This copy already has a damage assessment. A routine return cannot improve its condition; record a repair from Book Details after completing the return.
                  </p>
                )}
              </div>
              {retForm.condition === 'DAMAGED' && (
                <label className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  <input
                    type="checkbox"
                    checked={retForm.unavailable}
                    onChange={(event) => setRetForm({ ...retForm, unavailable: event.target.checked })}
                    className="mt-0.5"
                  />
                  <span>Damage makes this copy unsuitable for lending. Keep it unavailable until repaired.</span>
                </label>
              )}
              {retForm.condition === 'NEEDS_REPAIR' && (
                <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  A copy marked Needs Repair is kept unavailable until a librarian records and confirms its repair in Book Details.
                </p>
              )}

              {/* Everything the desk needs to justify the charge, BEFORE it is
                  recorded: which book, who has it, the condition, the amount and
                  where that amount came from. */}
              {(() => {
                const rule = CONDITION_RULES[retForm.condition];
                if (!rule || !rule.chargeType) return null;

                const isLost = retForm.condition === 'LOST';
                const price = retVerified?.book_price != null ? parseFloat(retVerified.book_price) : null;
                const priceCurrency = retVerified?.book_price_currency_code || 'RWF';
                const hasPrice = Number.isFinite(price) && price > 0;
                const percent = CONDITION_RULES[retForm.condition]?.percent ?? rule.percent;
                const official = hasPrice
                  ? Math.round(price * (percent / 100) * 100) / 100
                  : null;

                // Determine if this is NEW damage vs pre-existing damage. The
                // baseline is the copy's condition before this return, not its
                // original registration condition.
                const initialRank = CONDITION_RULES[conditionBeforeReturn]?.rank ?? 0;
                const returnRank = CONDITION_RULES[retForm.condition]?.rank ?? 0;
                const isNewDamage = returnRank > initialRank;
                const isPreExistingDamage = !isNewDamage
                  && initialRank >= (CONDITION_RULES.DAMAGED?.rank ?? 3);

                const border = isLost ? 'border-red-300 bg-red-50' : isNewDamage ? 'border-amber-200 bg-amber-50/60' : 'border-gray-200 bg-gray-50';
                const heading = isLost ? 'text-red-800' : isNewDamage ? 'text-amber-800' : 'text-gray-600';
                const body = isLost ? 'text-red-700' : isNewDamage ? 'text-amber-700' : 'text-gray-600';

                if (isPreExistingDamage) {
                  // Pre-existing damage — no compensation charge
                  return (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-3 text-amber-700">
                      <div className="flex items-center justify-between gap-3">
                        <span className="text-xs font-semibold text-amber-800">Pre-existing damage — no charge</span>
                        <span className="text-base font-bold text-gray-900">{formatCurrency(0, priceCurrency)}</span>
                      </div>

                      <dl className={`mt-2 grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-xs ${body}`}>
                        <div className="flex gap-1.5">
                          <dt className="font-semibold shrink-0">Book:</dt>
                          <dd className="truncate">{retVerified?.title || '—'}</dd>
                        </div>
                        <div className="flex gap-1.5">
                          <dt className="font-semibold shrink-0">Copy:</dt>
                          <dd className="font-mono truncate">{retVerified?.copy_code || '—'}</dd>
                        </div>
                        <div className="flex gap-1.5">
                          <dt className="font-semibold shrink-0">Condition before return:</dt>
                          <dd className="truncate">{conditionBeforeReturn || '—'}</dd>
                        </div>
                        <div className="flex gap-1.5">
                          <dt className="font-semibold shrink-0">Condition at return:</dt>
                          <dd className="truncate">{rule.label}</dd>
                        </div>
                      </dl>

                      <p className={`mt-2 text-xs ${body}`}>
                        No damage compensation charged — this copy was already recorded as damaged before borrowing.
                      </p>
                    </div>
                  );
                }

                if (official === null) {
                  return (
                    <div className="rounded-lg border border-red-200 bg-red-50/60 px-3 py-2.5 text-xs text-red-800">
                      <p className="font-semibold">No compensation amount is configured for this condition.</p>
                      <p className="mt-1">
                        Set the book's replacement value under Books → Edit → Book Price, then complete this
                        return. The system will not invent a charge.
                      </p>
                    </div>
                  );
                }

                return (
                  <div className={`rounded-lg border px-3 py-3 ${border}`}>
                    <div className="flex items-center justify-between gap-3">
                      <span className={`text-xs font-semibold ${heading}`}>
                        {isLost ? 'Lost-book charge' : 'Damage charge'}
                      </span>
                      <span className="text-base font-bold text-gray-900">{formatCurrency(official, priceCurrency)}</span>
                    </div>

                    {/* The audit trail of this decision, on one screen. */}
                    <dl className={`mt-2 grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-xs ${body}`}>
                      <div className="flex gap-1.5">
                        <dt className="font-semibold shrink-0">Book:</dt>
                        <dd className="truncate">{retVerified?.title || '—'}</dd>
                      </div>
                      <div className="flex gap-1.5">
                        <dt className="font-semibold shrink-0">Copy:</dt>
                        <dd className="font-mono truncate">{retVerified?.copy_code || '—'}</dd>
                      </div>
                      <div className="flex gap-1.5">
                        <dt className="font-semibold shrink-0">Borrower:</dt>
                        <dd className="truncate">
                          {retVerified
                            ? `${retVerified.first_name} ${retVerified.last_name}`
                            : (retCustomer ? `${retCustomer.first_name} ${retCustomer.last_name}` : '—')}
                        </dd>
                      </div>
                      <div className="flex gap-1.5">
                        <dt className="font-semibold shrink-0">Condition:</dt>
                        <dd className="truncate">{rule.label}</dd>
                      </div>
                      <div className="flex gap-1.5">
                        <dt className="font-semibold shrink-0">Condition before return:</dt>
                        <dd className="truncate">{conditionBeforeReturn || '—'}</dd>
                      </div>
                    </dl>

                    <p className={`mt-2 text-xs ${body}`}>
                      Charge entered by the librarian:{' '}
                      <span className="font-bold">{formatCurrency(official, priceCurrency)}</span>
                      {' The amount is saved with the book record and recorded as unpaid; payment is entered separately on the Fines page.'}
                    </p>

                  </div>
                );
              })()}
              <div>
                <label className="block text-sm font-medium text-gray-600 mb-1">Condition Note</label>
                <textarea
                  value={retForm.condition_note}
                  onChange={(e) => setRetForm({ ...retForm, condition_note: e.target.value })}
                  required={conditionReasonRequired}
                  maxLength={255}
                  placeholder={conditionReasonRequired ? 'Required: explain the condition change...' : 'e.g. torn pages, missing cover...'}
                  rows="2"
                  className="w-full px-3 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-green-500 text-sm"
                />
              </div>
              <button
                type="submit"
                disabled={!retVerified || returningBusy || !retForm.condition || (conditionReasonRequired && !retForm.condition_note.trim())}
                className={`w-full py-2.5 rounded-lg font-semibold transition ${
                  retVerified && !returningBusy && retForm.condition && (!conditionReasonRequired || retForm.condition_note.trim())
                    ? 'bg-[#3f6115] text-white hover:bg-green-700'
                    : 'bg-gray-200 text-gray-500 cursor-not-allowed'
                }`}
              >
                {returningBusy
                  ? 'Processing...'
                  : !retVerified ? 'Scan a book barcode to continue' : 'Confirm Return'}
              </button>
              {!retVerified && (
                <p className="text-xs text-gray-500 text-center">
                  The Confirm Return action unlocks after a barcode identifies an active loan.
                </p>
              )}
            </div>
          </form>

          {/* ---- Change a live loan's return date ----
              A desk-only action, separate from the return flow on purpose: it
              never touches the book or the borrower's record, only the deadline
              and — if the loan was already late — the uncollected fine. */}
          <Modal
            open={!!dueEdit}
            onClose={() => !dueEditBusy && setDueEdit(null)}
            title="Change return date"
            size="sm"
            zIndex={60}
          >
            {dueEdit && (
              <div className="space-y-4">
                <div className="text-sm text-gray-700">
                  <p className="font-semibold text-gray-900">{dueEdit.loan.title}</p>
                  <p className="text-xs text-gray-500 font-mono mt-0.5">
                    {dueEdit.loan.copy_code} · {dueEdit.loan.first_name} {dueEdit.loan.last_name}
                  </p>
                </div>

                <div>
                  <label htmlFor="due-edit-date" className="block text-sm text-gray-600 mb-1.5">
                    New return date
                  </label>
                  <input
                    id="due-edit-date"
                    type="date"
                    value={dueEdit.value}
                    min={tomorrowInputValue}
                    onChange={(e) => setDueEdit({ ...dueEdit, value: e.target.value })}
                    className="w-full px-3 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-green-500 focus:border-green-500"
                  />
                  <p className="text-xs text-gray-500 mt-1.5">
                    {dueEdit.missed && dueEdit.currentDue && (
                      <span className="block text-red-600 font-medium mb-1">
                        The current deadline ({dueEdit.currentDue}) has already passed.
                      </span>
                    )}
                    The borrower is notified of the new date. If the book is already late,
                    any uncollected overdue fine is withdrawn.
                  </p>
                </div>

                <div className="flex gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setDueEdit(null)}
                    disabled={dueEditBusy}
                    className="flex-1 px-4 py-2 border border-gray-300 rounded-lg text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50 transition"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={saveDueEdit}
                    disabled={dueEditBusy || !dueEdit.value}
                    className="flex-1 px-4 py-2 rounded-lg text-sm font-semibold text-white bg-[#3f6115] hover:bg-green-700 disabled:bg-gray-300 disabled:text-gray-500 transition"
                  >
                    {dueEditBusy ? 'Saving...' : 'Save new date'}
                  </button>
                </div>
              </div>
            )}
          </Modal>
        </div>
      </div>

      {scannerActive && (
        <div className="fixed inset-0 bg-black bg-opacity-70 z-[60] flex items-center justify-center p-4">
          <div className="bg-white rounded-lg p-6 w-full max-w-md">
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-semibold text-gray-700">
                {scanTarget === 'customer' && 'Scan Member QR Card'}
                {scanTarget === 'book' && 'Scan Book Barcode'}
                {scanTarget === 'pagebook' && 'Scan Book Barcode'}
                {scanTarget === 'returnbook' && 'Scan Book Being Returned'}
                {!scanTarget && 'Scanner'}
              </h2>
              <button
                onClick={stopScanner}
                className="px-3 py-1 bg-red-600 text-white rounded-lg text-sm hover:bg-red-700"
              >
                Close
              </button>
            </div>

            <div className="mb-3 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => startUsbScannerForTarget(scanTargetRef.current)}
                className={`rounded-lg border px-3 py-2 text-sm font-semibold ${scannerMode === 'usb' ? 'border-emerald-500 bg-emerald-50 text-emerald-800' : 'border-gray-200 text-gray-600'}`}
              >
                USB Scanner (Default)
              </button>
              <button
                type="button"
                onClick={startCameraScanner}
                className={`rounded-lg border px-3 py-2 text-sm font-semibold ${scannerMode === 'camera' ? 'border-blue-500 bg-blue-50 text-blue-800' : 'border-gray-200 text-gray-600'}`}
              >
                Use Camera (Optional)
              </button>
            </div>

            {scannerMode === 'usb' && (
              <UsbScannerField
                scanner={usbScanner}
                label={scanTarget === 'customer' ? 'USB member QR scanner input' : 'USB book barcode scanner input'}
                description={scanTarget === 'customer'
                  ? 'Scan the registered member QR card. Borrower records are verified by the library system.'
                  : 'Scan the book or copy barcode. The current book and loan records are looked up from the server.'}
              />
            )}

            {scannerMode === 'camera' && (
              <div
                id="qr-reader"
                className="w-full overflow-hidden rounded-lg"
                style={{
                  display: 'block',
                  width: '100%',
                  height: '320px',
                  maxHeight: '60vh'
                }}
              />
            )}

            {scannerMode === 'camera' && cameraStarting && (
              <div className="flex flex-col items-center justify-center py-8 text-gray-500">
                <div className="w-8 h-8 border-4 border-gray-300 border-t-blue-600 rounded-full animate-spin" />
                <p className="text-sm mt-3">Starting camera&hellip;</p>
              </div>
            )}

            {scannerMode === 'camera' && scanStatus && !scannerError && (
              <div className="mt-3 rounded-lg bg-blue-50 px-3 py-1.5 text-xs font-medium text-blue-700">
                {scanStatus}
              </div>
            )}

            {scannerMode === 'camera' && scannerError && (
              <div className="mt-3 rounded-lg border border-red-200 bg-red-50 p-3">
                <p className="text-sm text-red-700 font-medium">Scanner unavailable</p>
                <p className="text-xs text-red-600 mt-1">{scannerError}</p>
                <p className="text-xs text-gray-500 mt-2">
                  You can still type the code manually below.
                </p>
              </div>
            )}

                {scannerMode === 'camera' && <p className="text-xs text-gray-500 mt-3 text-center">
                  {scanTarget === 'customer'
                    ? 'Point the camera at the member QR code'
                    : scanTarget === 'pagebook'
                      ? 'Hold steady and fill the frame with the book barcode (1D)'
                      : 'Hold steady and fill the frame with the barcode or QR code'}
                </p>}
          </div>
        </div>
      )}
    </AdminLayout>
  );
};

export default AdminBorrow;