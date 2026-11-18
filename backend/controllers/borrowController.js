const { pool } = require('../config/db');
const { isLibraryAdminRole, isConfirmedSuperAdmin } = require('../utils/userRoles');
const { adminOwnerScope, adminOwnerFilters } = require('../utils/dataOwnership');
const { transitionPendingBorrow } = require('../utils/borrowRequestTransition');
const { getUserLoanState, lockBorrowerForLoan } = require('../utils/borrowerLoanState');
const {
  getBorrowLimit,
  calculateFine,
  calculateOfficialCharge,
  ruleLabel,
  CONDITIONS,
  updateUserBlockStatus,
  getOutstandingBalance,
  formatCurrencyTotals,
  getBlockDetails,
  resolveLoanPeriod,
  overdueDetail,
  upsertOverdueFine,
  calendarDaysUntilDue,
  DEFAULT_LOAN_DAYS,
  MIN_LOAN_DAYS,
  MAX_LOAN_DAYS,
  REMINDER_LEAD_DAYS,
  DAILY_RATE
} = require('../utils/fineUtils');
const { emitToLibraryOwners, emitToAll } = require('../utils/socket');
const barcodePayload = require('../utils/barcodePayload');
const { createNotification } = require('./notificationController');
const {
  compensationNotice,
  NOTIFIABLE_TYPES
} = require('../utils/compensationNotice');

// The library's default borrowing period, in days. The desk can choose any
// period inside MIN/MAX_LOAN_DAYS for an individual loan; this is only the
// fallback when no period is supplied.
const LOAN_DAYS = DEFAULT_LOAN_DAYS;

// Attach the deadline facts every loan view needs, so the desk and the borrower
// are always looking at the same numbers the backend charges from.
//
//   days_left             whole calendar days to the deadline (negative = late)
//   current_overdue_days  how many of those days have already been missed
//   overdue_fine          the outstanding OVERDUE fine for this loan
//
// A PAID or WAIVED fine reports zero: the debt is settled and the UI must not
// keep showing an amount the member no longer owes.
async function withDeadlineFacts(rows) {
  const ids = rows.map((r) => r.id);
  if (ids.length === 0) return [];

  const [fines] = await pool.query(
    `SELECT borrowing_id, amount, days_overdue, status
     FROM fines WHERE borrowing_id IN (?) AND fine_type = 'OVERDUE'`,
    [ids]
  );
  const fineByLoan = new Map(fines.map((f) => [f.borrowing_id, f]));

  return Promise.all(rows.map(async (r) => {
    const active = r.status === 'BORROWED' || r.status === 'OVERDUE';
    const daysLeft = r.due_date ? await calendarDaysUntilDue(r.due_date) : 0;
    const fine = fineByLoan.get(r.id);
    const settled = fine && fine.status !== 'UNPAID';

    // For a book that is still out the LIVE figure is authoritative: the stored
    // row is only rewritten by the daily job, so between sweeps it can be a day
    // behind and the desk would show less than the member actually owes. A fine
    // that has been paid or waived is honoured as settled and reported as zero,
    // exactly as upsertOverdueFine refuses to re-charge it.
    const outstanding = settled
      ? 0
      : (active ? (await overdueDetail(r.due_date)).amount : parseFloat(fine?.amount || 0));

    return {
      ...r,
      days_left: daysLeft,
      current_overdue_days: active && daysLeft < 0 ? Math.abs(daysLeft) : 0,
      overdue_fine: outstanding,
      overdue_fine_status: fine ? fine.status : null,
      overdue_fine_days: fine ? fine.days_overdue : null
    };
  }));
}

/**
 * The borrowing position of one member, as the server counts it.
 *
 * Only loans that are actually out on loan count toward the 30-book limit;
 * a RETURNED book is history and a REQUESTED book has not been issued yet.
 * Pending requests are reported separately so the desk can see reservations
 * without treating them as borrowed copies.
 */
// Return the copy a rejected request had reserved, but only when no real loan
// holds it. Releasing is conditional on the copy still being BORROWED, so a
// request created before copy reservation existed cannot inflate availability.
async function releaseReservedCopy(connection, copyId) {
  const [[activeLoan]] = await connection.query(
    `SELECT COUNT(*) AS count FROM borrowings
     WHERE copy_id = ? AND status IN ('BORROWED','OVERDUE')`,
    [copyId]
  );
  if ((activeLoan?.count || 0) > 0) return;

  const [released] = await connection.query(
    `UPDATE book_copies SET status = 'AVAILABLE' WHERE id = ? AND status = 'BORROWED'`,
    [copyId]
  );
  if (released.affectedRows > 0) {
    await connection.query(
      `UPDATE books SET available_copies = available_copies + 1
       WHERE id = (SELECT book_id FROM book_copies WHERE id = ?)`,
      [copyId]
    );
  }
}

// Reject a pending request and give its reserved copy back to the shelf.
async function rejectRequestAndRelease(id, copyId) {
  const [requests] = await pool.query(
    `SELECT user_id, copy_id FROM borrowings WHERE id = ? AND status = 'REQUESTED'`,
    [id]
  );
  if (!requests.length) return false;

  const request = requests[0];
  const reservedCopyId = request.copy_id || copyId;
  const connection = await pool.getConnection();
  let transactionStarted = false;
  try {
    await connection.beginTransaction();
    transactionStarted = true;

    const borrower = await lockBorrowerForLoan(connection, request.user_id);
    if (!borrower) {
      await connection.rollback();
      transactionStarted = false;
      return false;
    }

    const [copies] = await connection.query(
      'SELECT id FROM book_copies WHERE id = ? FOR UPDATE',
      [reservedCopyId]
    );
    if (!copies.length) {
      await connection.rollback();
      transactionStarted = false;
      return false;
    }

    const rejected = await transitionPendingBorrow(connection, id, 'REJECTED');
    if (!rejected) {
      await connection.rollback();
      transactionStarted = false;
      return false;
    }

    await releaseReservedCopy(connection, reservedCopyId);
    await connection.commit();
    transactionStarted = false;
    return true;
  } catch (error) {
    if (transactionStarted) await connection.rollback().catch(() => {});
    throw error;
  } finally {
    connection.release();
  }
}

// Record a loan at the librarian's desk after the member and copy are verified.
exports.borrowBook = async (req, res) => {
  let connection;
  let transactionStarted = false;
  try {
    let { customer_code, user_id, book_reference, copy_code, due_days, due_date, ebook_id } = req.body;

    const isLibrarian = isLibraryAdminRole(req.user.role);
    const isEbook = !!ebook_id;
    const userOwnerScope = isLibrarian ? adminOwnerScope(req.user, 'owner_admin_id') : { clause: '', params: [] };

    // Self-service: non-librarians can only borrow for their own account
    if (!isLibrarian) {
      customer_code = null;
      user_id = req.user.id;
    }

    // Resolve user
    let userId = user_id;
    if (customer_code) {
      const [u] = await pool.query(
        `SELECT id, status, blocked_reason FROM users WHERE customer_id = ?
         ${userOwnerScope.clause ? `AND ${userOwnerScope.clause}` : ''}`,
        [customer_code, ...userOwnerScope.params]
      );
      if (u.length === 0) return res.status(404).json({ success: false, message: 'Customer card not found' });
      userId = u[0].id;
      if (u[0].status !== 'ACTIVE') {
        // For BLOCKED accounts, return detailed blocking reason
        if (u[0].status === 'BLOCKED') {
          const blockInfo = await getBlockDetails(userId);
          return res.status(403).json({
            success: false,
            message: 'You cannot borrow this book because your library account is currently blocked.',
            code: 'ACCOUNT_BLOCKED',
            blockedReason: blockInfo.reason,
            blockDetails: blockInfo.details
          });
        }
        return res.status(400).json({ success: false, message: `User account is ${u[0].status}` });
      }
    } else if (user_id) {
      const [u] = await pool.query(
        `SELECT id, status, role, blocked_reason FROM users WHERE id = ?
         ${userOwnerScope.clause ? `AND ${userOwnerScope.clause}` : ''}`,
        [user_id, ...userOwnerScope.params]
      );
      if (u.length === 0) return res.status(404).json({ success: false, message: 'User not found' });
      if (u[0].status !== 'ACTIVE') {
        if (u[0].status === 'BLOCKED') {
          const blockInfo = await getBlockDetails(userId);
          return res.status(403).json({
            success: false,
            message: 'You cannot borrow this book because your library account is currently blocked.',
            code: 'ACCOUNT_BLOCKED',
            blockedReason: blockInfo.reason,
            blockDetails: blockInfo.details
          });
        }
        return res.status(400).json({ success: false, message: `User account is ${u[0].status}` });
      }
    } else {
      return res.status(400).json({ success: false, message: 'Customer identification required (customer_code or user_id)' });
    }

    const [userRows] = await pool.query('SELECT * FROM users WHERE id = ?', [userId]);
    const user = userRows[0];
    const bookOwnerScope = isLibrarian
      ? adminOwnerScope(req.user, 'bk.owner_admin_id')
      : isConfirmedSuperAdmin(req.user)
        ? { clause: '', params: [] }
        : { clause: 'bk.owner_admin_id <=> ?', params: [user.owner_admin_id || null] };
    const ebookOwnerScope = isLibrarian
      ? adminOwnerScope(req.user, 'uploaded_by')
      : isConfirmedSuperAdmin(req.user)
        ? { clause: '', params: [] }
        : { clause: 'uploaded_by <=> ?', params: [user.owner_admin_id || null] };

    // System administrators / librarians manage the library but are not members:
    // they can read books but must never be the borrower of a loan.
    if (isLibraryAdminRole(user.role)) {
      return res.status(403).json({
        success: false,
        message: 'System administrators manage the library and cannot borrow books. Borrowing is for members only.'
      });
    }

    // Check the member's CURRENT loans against the one shared limit. A pending
    // request is a reservation, not a borrowed book, so it does not occupy a
    // slot; approval checks the limit again before the copy is issued.
    const loanState = await getUserLoanState(pool, userId, user.role);
    if (loanState.limit <= 0) {
      return res.status(403).json({
        success: false,
        message: 'System administrators manage the library and cannot borrow books. Borrowing is for members only.'
      });
    }
    if (loanState.overdue_count > 0) {
      return res.status(400).json({
        success: false,
        code: 'OUTSTANDING_OVERDUE',
        message: `You have ${loanState.overdue_count} overdue book${loanState.overdue_count === 1 ? '' : 's'} that must be returned before you can borrow another.`,
        borrowing: loanState
      });
    }
    if (loanState.active_count >= loanState.limit) {
      return res.status(400).json({
        success: false,
        code: 'BORROW_LIMIT_REACHED',
        message: `Borrowing limit reached: you already have ${loanState.active_count} of ${loanState.limit} books on loan. Return a book before borrowing another.`,
        borrowing: loanState
      });
    }

    // Unpaid fines must be cleared before borrowing. Uses the shared outstanding
    // balance so a PARTIALLY paid fine still counts as money owed.
    const outstanding = await getOutstandingBalance(userId);
    if (outstanding.hasOutstanding) {
      return res.status(400).json({
        success: false,
        code: 'OUTSTANDING_FINES',
        message: `Pay your outstanding fines (${formatCurrencyTotals(outstanding.byCurrency)}) before borrowing a book.`,
        borrowing: loanState,
        unpaid_fine: outstanding.total,
        unpaid_fines_by_currency: outstanding.byCurrency
      });
    }

    // Resolve book copy
    let copyId = null;
    if (copy_code) {
      const scannedCopyCode = String(copy_code).trim();
      const [c] = await pool.query(
        `SELECT bc.*, bk.id AS book_id, bk.title FROM book_copies bc
         JOIN books bk ON bk.id = bc.book_id
         -- Index-usable exact match; the collation is case-insensitive.
         WHERE bc.copy_code = ? ${bookOwnerScope.clause ? `AND ${bookOwnerScope.clause}` : ''}`,
        [scannedCopyCode, ...bookOwnerScope.params]
      );
      if (c.length === 0) return res.status(404).json({ success: false, message: 'Copy code not found' });

      // A copy can only ever have one active request/loan. The copy status is
      // normally enough to catch this, but a stale status must never let a
      // second active borrowing row be created for the same physical copy.
      const [activeForCopy] = await pool.query(
        `SELECT user_id, status FROM borrowings
         WHERE copy_id = ? AND status IN ('REQUESTED','BORROWED','OVERDUE')
         LIMIT 1`,
        [c[0].id]
      );
      if (activeForCopy.length && c[0].status === 'AVAILABLE') {
        return res.status(409).json({
          success: false,
          message: 'An active borrowing record already exists for this copy. Refresh the shelf and choose another copy.'
        });
      }

      if (c[0].status !== 'AVAILABLE') {
        // Distinguish "reserved by YOUR OWN request" / "already on YOUR loan"
        // from "taken by someone else": a member looking at the very copy they
        // requested is coming to collect it — the answer must never read
        // "already borrowed".
        const [holders] = await pool.query(
          `SELECT user_id, status FROM borrowings
           WHERE copy_id = ? AND status IN ('REQUESTED','BORROWED','OVERDUE')
           ORDER BY FIELD(status, 'REQUESTED', 'BORROWED', 'OVERDUE') LIMIT 1`,
          [c[0].id]
        );
        if (holders.length && holders[0].user_id === userId) {
          const mine = holders[0].status === 'REQUESTED';
          return res.status(409).json({
            success: false,
            own_request: mine,
            message: mine
              ? (isLibrarian
                  ? 'This member already has a pending request for this book. Approve it from the Circulation Records page instead of issuing a second copy.'
                  : 'You already requested this book — it is reserved for you. Please collect it at the library.')
              : (isLibrarian
                  ? 'This member already has this book borrowed.'
                  : 'You already have this book borrowed.')
          });
        }
        if (holders.length) {
          return res.status(400).json({
            success: false,
            message: holders[0].status === 'REQUESTED'
              ? 'This copy is reserved for another borrower.'
              : `Copy is ${c[0].status}`
          });
        }
        return res.status(400).json({ success: false, message: `Copy is ${c[0].status}` });
      }
      copyId = c[0].id;
    } else if (ebook_id) {
      // Digital e-book lending: one borrowable copy per e-book (compiled when first borrowed)
      const numericId = parseInt(ebook_id);
      const virtualCode = `EBK${String(numericId).padStart(3, '0')}-D1`;
      const [ebMode] = await pool.query(
        `SELECT access_mode FROM ebooks WHERE id = ? AND status = 'ACTIVE'
         ${ebookOwnerScope.clause ? `AND ${ebookOwnerScope.clause}` : ''}`,
        [numericId, ...ebookOwnerScope.params]
      );
      if (ebMode.length === 0) return res.status(404).json({ success: false, message: 'Digital book not found' });
      // READ_ONLY books are read online only — borrowing is not available for them
      if (ebMode[0].access_mode === 'READ_ONLY') {
        return res.status(400).json({
          success: false,
          message: 'This digital book is read-only — you can read it online but it cannot be borrowed.'
        });
      }
      const [ex] = await pool.query('SELECT id, status FROM book_copies WHERE copy_code = ?', [virtualCode]);
      if (ex.length) {
        if (ex[0].status !== 'AVAILABLE') {
          return res.status(400).json({ success: false, message: 'This digital book is currently borrowed. Try again later.' });
        }
        copyId = ex[0].id;
      } else {
        const [eb] = await pool.query(
          `SELECT title, author, uploaded_by FROM ebooks WHERE id = ?
           ${ebookOwnerScope.clause ? `AND ${ebookOwnerScope.clause}` : ''}`,
          [numericId, ...ebookOwnerScope.params]
        );
        if (eb.length === 0) return res.status(404).json({ success: false, message: 'Digital book not found' });
        const [ins] = await pool.query(
          `INSERT INTO books (title, author, category, publisher, publish_year, shelf_location, available_copies, total_copies, description, owner_admin_id)
           VALUES (?, ?, 'Digital', 'Hope Haven Library', NULL, 'DIGITAL', 1, 1, ?, ?)`,
          [eb[0].title, eb[0].author || null, `Digital copy of ${eb[0].title}`, eb[0].uploaded_by || null]
        );
        const [ci] = await pool.query(
          `INSERT INTO book_copies (book_id, copy_code, status) VALUES (?, ?, 'AVAILABLE')`,
          [ins.insertId, virtualCode]
        );
        copyId = ci.insertId;
      }
    } else if (book_reference) {
      const refBookId = isNaN(book_reference) ? -1 : book_reference;
      // One pending request or active loan per title per member: re-clicking
      // "Borrow This Book" on a book you already requested must say so — it
      // must never silently reserve a second copy of the same title.
      const [existing] = await pool.query(
        `SELECT bo.status FROM borrowings bo
         JOIN book_copies bc ON bc.id = bo.copy_id
         JOIN books bk ON bk.id = bc.book_id
         WHERE bc.book_id = ? AND bo.user_id = ? AND bo.status IN ('REQUESTED','BORROWED','OVERDUE')
         ${bookOwnerScope.clause ? `AND ${bookOwnerScope.clause}` : ''}
         ORDER BY FIELD(bo.status, 'REQUESTED', 'BORROWED', 'OVERDUE') LIMIT 1`,
        [refBookId, userId, ...bookOwnerScope.params]
      );
      if (existing.length) {
        const isReq = existing[0].status === 'REQUESTED';
        return res.status(409).json({
          success: false,
          own_request: isReq,
          message: isReq
            ? 'You already requested this book — it is reserved for you. Please collect it at the library.'
            : 'You already have this book borrowed.'
        });
      }
      // Find an available copy by book id
      const [b] = await pool.query(
        `SELECT bc.id FROM book_copies bc JOIN books bk ON bk.id = bc.book_id
         WHERE bk.id = ? AND bc.status = 'AVAILABLE'
         ${bookOwnerScope.clause ? `AND ${bookOwnerScope.clause}` : ''} LIMIT 1`,
        [refBookId, ...bookOwnerScope.params]
      );
      if (b.length === 0) {
        // No free copy. If THIS member already has a pending request for this
        // title, the correct answer is "you already requested it", never a
        // bare "no available copy" that reads like someone else took it.
        const [mine] = await pool.query(
          `SELECT bo.id FROM borrowings bo
           JOIN book_copies bc ON bc.id = bo.copy_id
           JOIN books bk ON bk.id = bc.book_id
           WHERE bc.book_id = ? AND bo.user_id = ? AND bo.status = 'REQUESTED'
           ${bookOwnerScope.clause ? `AND ${bookOwnerScope.clause}` : ''} LIMIT 1`,
          [isNaN(book_reference) ? -1 : book_reference, userId, ...bookOwnerScope.params]
        );
        if (mine.length) {
          return res.status(409).json({
            success: false,
            own_request: true,
            message: 'You already requested this book — it is reserved for you. Please collect it at the library.'
          });
        }
        // Same distinction for a copy already sitting on the member's own loan.
        const [myLoan] = await pool.query(
          `SELECT bo.id FROM borrowings bo
           JOIN book_copies bc ON bc.id = bo.copy_id
           JOIN books bk ON bk.id = bc.book_id
           WHERE bc.book_id = ? AND bo.user_id = ? AND bo.status IN ('BORROWED','OVERDUE')
           ${bookOwnerScope.clause ? `AND ${bookOwnerScope.clause}` : ''} LIMIT 1`,
          [isNaN(book_reference) ? -1 : book_reference, userId, ...bookOwnerScope.params]
        );
        if (myLoan.length) {
          return res.status(409).json({
            success: false,
            message: 'You already have this book borrowed.'
          });
        }
        return res.status(404).json({ success: false, message: 'No available copy of this book' });
      }
      copyId = b[0].id;
    } else {
      return res.status(400).json({ success: false, message: 'Book reference (copy_code or book_reference) required' });
    }

    // Create borrow.
    //
    // The librarian may give a period in days OR pick an exact return date.
    // resolveLoanPeriod reconciles the two (an explicit date wins) and rejects
    // anything that would issue an already-overdue book. Both the period and the
    // deadline are stored, so the loan record still shows the agreed terms after
    // the deadline has passed.
    const period = resolveLoanPeriod(due_days, due_date);
    if (!period.ok) {
      return res.status(400).json({ success: false, message: period.error });
    }
    const borrowDate = new Date();
    const dueDate = period.dueDate;
    const loanDays = period.loanDays;

    // Non-librarians requesting a PHYSICAL book create a REQUEST — the librarian approves before the copy is issued.
    // Digital e-books are read online, so they are issued instantly to the user.
    const isRequestFlow = !isLibrarian && !ebook_id;
    const status = isRequestFlow ? 'REQUESTED' : 'BORROWED';

    // Claim the copy the moment it is chosen — for a pending request as well
    // as an instant issue. The availability lists count only AVAILABLE copies,
    // so a borrowed/requested book leaves the available list immediately and
    // no other member can take the same copy in the meantime. The conditional
    // UPDATE is the real guard: the status check during copy resolution above
    // and this statement are separate queries, so without it two borrowers
    // could race the same copy.
    connection = await pool.getConnection();
    await connection.beginTransaction();
    transactionStarted = true;

    const lockedUser = await lockBorrowerForLoan(connection, userId, userOwnerScope);
    if (!lockedUser) {
      await connection.rollback();
      transactionStarted = false;
      return res.status(404).json({ success: false, message: 'User not found' });
    }
    if (lockedUser.status !== 'ACTIVE') {
      await connection.rollback();
      transactionStarted = false;
      return res.status(400).json({ success: false, message: `User account is ${lockedUser.status}` });
    }
    if (isLibraryAdminRole(lockedUser.role)) {
      await connection.rollback();
      transactionStarted = false;
      return res.status(403).json({
        success: false,
        message: 'System administrators manage the library and cannot borrow books. Borrowing is for members only.'
      });
    }
    if (status === 'BORROWED') {
      const currentLoanState = await getUserLoanState(connection, userId, lockedUser.role);
      if (currentLoanState.overdue_count > 0) {
        await connection.rollback();
        transactionStarted = false;
        return res.status(400).json({
          success: false,
          code: 'OUTSTANDING_OVERDUE',
          message: `You have ${currentLoanState.overdue_count} overdue book${currentLoanState.overdue_count === 1 ? '' : 's'} that must be returned before you can borrow another.`,
          borrowing: currentLoanState
        });
      }
      if (currentLoanState.active_count >= currentLoanState.limit) {
        await connection.rollback();
        transactionStarted = false;
        return res.status(400).json({
          success: false,
          code: 'BORROW_LIMIT_REACHED',
          message: `Borrowing limit reached: you already have ${currentLoanState.active_count} of ${currentLoanState.limit} books on loan. Return a book before borrowing another.`,
          borrowing: currentLoanState
        });
      }
    }

    const [copyInfo] = await connection.query(
      `SELECT current_condition, initial_condition,
              (SELECT cch.\`condition\` FROM copy_condition_history cch
                WHERE cch.copy_id = book_copies.id
                ORDER BY cch.changed_at DESC, cch.id DESC LIMIT 1) AS latest_condition
         FROM book_copies JOIN books bk ON bk.id = book_copies.book_id
         WHERE book_copies.id = ? ${bookOwnerScope.clause ? `AND ${bookOwnerScope.clause}` : ''} FOR UPDATE`,
      [copyId, ...bookOwnerScope.params]
    );
    if (!copyInfo.length) {
      await connection.rollback();
      transactionStarted = false;
      return res.status(404).json({ success: false, message: 'Book copy not found' });
    }
    // The condition the copy is in RIGHT NOW: the current assessment the
    // librarian recorded, falling back to the condition it was registered
    // with. A copy that was never inspected stays null ("not assessed") - it
    // must NOT be silently treated as GOOD, or damage that was already there
    // would be charged to the borrower at return time.
    const storedCurrentCondition = copyInfo[0]?.current_condition
      ?? copyInfo[0]?.latest_condition
      ?? copyInfo[0]?.initial_condition
      ?? null;
    const currentCondition = storedCurrentCondition ? String(storedCurrentCondition).toUpperCase() : null;
    if (['NEEDS_REPAIR', 'LOST'].includes(String(currentCondition || '').toUpperCase())) {
      await connection.rollback();
      transactionStarted = false;
      return res.status(409).json({
        success: false,
        message: `This copy is marked ${String(currentCondition).replace(/_/g, ' ')} and cannot be borrowed.`
      });
    }

    const [claim] = await connection.query(
      `UPDATE book_copies bc JOIN books bk ON bk.id = bc.book_id
       SET bc.status = 'BORROWED' WHERE bc.id = ? AND bc.status = 'AVAILABLE'
       ${bookOwnerScope.clause ? `AND ${bookOwnerScope.clause}` : ''}`,
      [copyId, ...bookOwnerScope.params]
    );
    if (claim.affectedRows === 0) {
      await connection.rollback();
      transactionStarted = false;
      return res.status(409).json({
        success: false,
        message: 'This copy has just been borrowed by someone else. Please choose another book.'
      });
    }
    await connection.query(
      `UPDATE books SET available_copies = available_copies - 1
       WHERE id = (SELECT book_id FROM book_copies WHERE id = ?)`, [copyId]
    );

    const [[educationAtBorrow]] = await connection.query(
      `SELECT ec.pathway, COALESCE(sc.name, vl.name) AS level_name
       FROM users u
       LEFT JOIN educational_categories ec ON ec.id = u.educational_category_id
       LEFT JOIN secondary_classes sc ON sc.id = u.secondary_class_id
       LEFT JOIN vocational_levels vl ON vl.id = u.vocational_level_id
       WHERE u.id = ?`,
      [userId]
    );

    let result;
    try {
      [result] = await connection.query(
        `INSERT INTO borrowings (
           user_id, copy_id, borrow_date, due_date, loan_days, status,
           condition_at_issue, condition_at_issue_date,
           educational_pathway_snapshot, educational_level_snapshot
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          userId, copyId, borrowDate, dueDate, loanDays, status,
          currentCondition, borrowDate,
          educationAtBorrow?.pathway || null, educationAtBorrow?.level_name || null
        ]
      );
    } catch (insertErr) {
      throw insertErr;
    }

    const [bookInfo] = await connection.query(
      `SELECT bk.title, bk.owner_admin_id, bc.copy_code
       FROM book_copies bc JOIN books bk ON bk.id = bc.book_id WHERE bc.id = ?`,
      [copyId]
    );

    if (isRequestFlow) {
      // Pending request — the copy is already reserved (BORROWED) for this
      // member, so it shows as unavailable to everyone else right away.
      // Audit + notify librarians.
      await connection.query(
        `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
         VALUES (?, 'BOOK_REQUESTED', 'BORROWING', ?, ?)`,
        [req.user.id, result.insertId, JSON.stringify({ user: user.customer_id, copy: bookInfo[0]?.copy_code, pending: true }) ]
      );

      await connection.commit();
      transactionStarted = false;
      emitToLibraryOwners(bookInfo[0]?.owner_admin_id, 'book_requested', {
        customer: user.customer_id,
        copy: bookInfo[0]?.copy_code,
        title: bookInfo[0]?.title,
        user_name: user.first_name ? `${user.first_name} ${user.last_name || ''}`.trim() : user.customer_id,
        request_id: result.insertId
      });

      // The copy is now reserved — every open page should show it unavailable.
      emitToAll('library:changed', { scope: 'request', copy_code: bookInfo[0]?.copy_code });

      res.status(201).json({
        success: true,
        message: 'Borrow request sent. The book is now reserved for you — the librarian will confirm it, then you can pick it up from the library.',
        request: { id: result.insertId },
        book: bookInfo[0],
        pending_count: loanState.requested_count + 1,
        unpaid_fine: outstanding.total,
        unpaid_fines_by_currency: outstanding.byCurrency,
        borrowing: { ...loanState, pending_count: loanState.requested_count + 1 }
      });
      return;
    }

    // Instant issue: librarian-scan flow OR digital e-book read-online flow.
    // The copy was already marked BORROWED and the counter decremented by the
    // claim above, so only the audit trail and notifications remain.
    await connection.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'BOOK_BORROWED', 'BORROWING', ?, ?)`,
      [req.user.id, result.insertId, JSON.stringify({ user: user.customer_id, copy: bookInfo[0]?.copy_code }) ]
    );

    await connection.commit();
    transactionStarted = false;

    emitToLibraryOwners(bookInfo[0]?.owner_admin_id, 'book_borrowed', {
      customer: user.customer_id,
      copy: bookInfo[0]?.copy_code,
      due_date: dueDate
    });

    // The copy left the shelf — every open page should show it unavailable.
    emitToAll('library:changed', { scope: 'borrow', copy_code: bookInfo[0]?.copy_code });

    // Notify the member that the librarian issued the book to them
    await createNotification({
      userId,
      type: 'BORROW_CONFIRMED',
      title: isEbook ? 'E-book available to read' : 'Book issued by librarian',
      message: isEbook
        ? `"${bookInfo[0]?.title}" (${bookInfo[0]?.copy_code}) has been issued to you. You can read it online in My E-Books now.`
        : `"${bookInfo[0]?.title}" (${bookInfo[0]?.copy_code}) has been issued to you by the librarian. Please pick it up and return it by ${dueDate.toLocaleDateString()}.`,
      data: { borrowing_id: result.insertId, title: bookInfo[0]?.title, copy_code: bookInfo[0]?.copy_code, due_date: dueDate, loan_days: loanDays, digital: isEbook },
      emitEvent: 'borrow_confirmed',
      payload: { title: bookInfo[0]?.title, copy_code: bookInfo[0]?.copy_code, due_date: dueDate, loan_days: loanDays, digital: isEbook }
    });

    res.status(201).json({
      success: true,
      message: 'Book borrowed successfully',
      loan: {
        id: result.insertId,
        borrow_date: borrowDate,
        due_date: dueDate,
        loan_days: loanDays,
        days_left: loanDays
      },
      book: bookInfo[0],
      borrow_count: loanState.active_count + 1,
      borrow_limit: loanState.limit,
      slots_left: Math.max(0, loanState.limit - (loanState.active_count + 1)),
      unpaid_fine: outstanding.total,
      unpaid_fines_by_currency: outstanding.byCurrency
    });
  } catch (err) {
    if (transactionStarted && connection) await connection.rollback().catch(() => {});
    console.error('Borrow error:', err);
    res.status(500).json({ success: false, message: 'Server error', error: err.message });
  } finally {
    if (connection) connection.release();
  }
};

// Approve a pending borrow request (issued by a librarian)
// 1. Verify request exists and is still REQUESTED
// 2. Re-verify the user (active, limit, unpaid fines)
// 3. Issue the copy (mark BORROWED) and set due date
exports.approveBorrow = async (req, res) => {
  let connection;
  let transactionStarted = false;
  try {
    const { id } = req.params;
    const ownerFilter = adminOwnerFilters(req.user, ['bk.owner_admin_id', 'u.owner_admin_id']);
    const [rows] = await pool.query(
      `SELECT b.*, u.id AS uid, u.status AS user_status, u.blocked_reason, u.role AS user_role,
              u.customer_id, bk.title, bk.owner_admin_id, bc.copy_code
       FROM borrowings b
       JOIN users u ON u.id = b.user_id
       JOIN book_copies bc ON bc.id = b.copy_id
       JOIN books bk ON bk.id = bc.book_id
       WHERE b.id = ? AND b.status = 'REQUESTED'
       ${ownerFilter.clause ? `AND ${ownerFilter.clause}` : ''}`,
      [id, ...ownerFilter.params]
    );
    if (rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Pending request not found' });
    }
    const reqRecord = rows[0];

    // Pickup verification: the student collecting the book presents it at the
    // desk, and the barcode on THAT physical book must be the exact copy this
    // request reserved. Scanning a different book refuses the handover and
    // leaves every record untouched.
    const scannedCustomer = String(req.body?.customer_code || '').trim();
    if (!scannedCustomer) {
      return res.status(400).json({
        success: false,
        message: "Scan the borrower's library card before confirming the book barcode."
      });
    }
    if (scannedCustomer.toUpperCase() !== String(reqRecord.customer_id).toUpperCase()) {
      return res.status(400).json({
        success: false,
        message: 'The scanned library card does not match this borrowing request.'
      });
    }

    const scanned = String(req.body?.copy_code || '').trim();
    if (!scanned) {
      return res.status(400).json({
        success: false,
        message: "Scan the book's barcode to confirm the student is collecting the correct copy."
      });
    }
    if (scanned.toUpperCase() !== String(reqRecord.copy_code).toUpperCase()) {
      return res.status(400).json({
        success: false,
        message: 'The scanned book does not match the book you requested. Please scan the correct book.'
      });
    }

    // Re-check user state at approval time
    if (reqRecord.user_status !== 'ACTIVE') {
      await rejectRequestAndRelease(id, reqRecord.copy_id);
      return res.status(400).json({ success: false, message: `User account is ${reqRecord.user_status}. Request rejected.` });
    }

    // Re-check the same borrowing rules the request passed when it was placed.
    // The count is taken NOW, because other books may have been issued while
    // this request waited. Pending requests do not occupy a slot; the request
    // being approved is about to become one.
    const loanState = await getUserLoanState(pool, reqRecord.uid, reqRecord.user_role);
    if (loanState.limit <= 0) {
      await rejectRequestAndRelease(id, reqRecord.copy_id);
      return res.status(400).json({ success: false, message: 'Librarians cannot be borrowers. Request rejected.' });
    }
    if (loanState.overdue_count > 0) {
      await rejectRequestAndRelease(id, reqRecord.copy_id);
      return res.status(400).json({
        success: false,
        code: 'OUTSTANDING_OVERDUE',
        message: `This member has ${loanState.overdue_count} overdue book${loanState.overdue_count === 1 ? '' : 's'} that must be returned before another can be issued. Request rejected.`,
        borrowing: loanState
      });
    }
    if (loanState.active_count >= loanState.limit) {
      await rejectRequestAndRelease(id, reqRecord.copy_id);
      return res.status(400).json({
        success: false,
        code: 'BORROW_LIMIT_REACHED',
        message: `Borrowing limit reached: this member already has ${loanState.active_count} of ${loanState.limit} books on loan. Request rejected.`,
        borrowing: loanState
      });
    }

    const outstanding = await getOutstandingBalance(reqRecord.uid);
    if (outstanding.hasOutstanding) {
      await rejectRequestAndRelease(id, reqRecord.copy_id);
      return res.status(400).json({
        success: false,
        code: 'OUTSTANDING_FINES',
        message: `User has unpaid fines (${formatCurrencyTotals(outstanding.byCurrency)}). Request rejected.`,
        borrowing: loanState,
        unpaid_fine: outstanding.total,
        unpaid_fines_by_currency: outstanding.byCurrency
      });
    }

    const dueDate = new Date(reqRecord.due_date);

    connection = await pool.getConnection();
    await connection.beginTransaction();
    transactionStarted = true;

    const lockedUser = await lockBorrowerForLoan(connection, reqRecord.uid);
    if (!lockedUser || lockedUser.status !== 'ACTIVE') {
      await connection.rollback();
      transactionStarted = false;
      await rejectRequestAndRelease(id, reqRecord.copy_id);
      return res.status(400).json({
        success: false,
        message: `User account is ${lockedUser?.status || 'unavailable'}. Request rejected.`
      });
    }

    const currentLoanState = await getUserLoanState(connection, reqRecord.uid, lockedUser.role);
    if (currentLoanState.limit <= 0) {
      await connection.rollback();
      transactionStarted = false;
      await rejectRequestAndRelease(id, reqRecord.copy_id);
      return res.status(400).json({ success: false, message: 'Librarians cannot be borrowers. Request rejected.' });
    }
    if (currentLoanState.overdue_count > 0) {
      await connection.rollback();
      transactionStarted = false;
      await rejectRequestAndRelease(id, reqRecord.copy_id);
      return res.status(400).json({
        success: false,
        code: 'OUTSTANDING_OVERDUE',
        message: `This member has ${currentLoanState.overdue_count} overdue book${currentLoanState.overdue_count === 1 ? '' : 's'} that must be returned before another can be issued. Request rejected.`,
        borrowing: currentLoanState
      });
    }
    if (currentLoanState.active_count >= currentLoanState.limit) {
      await connection.rollback();
      transactionStarted = false;
      await rejectRequestAndRelease(id, reqRecord.copy_id);
      return res.status(400).json({
        success: false,
        code: 'BORROW_LIMIT_REACHED',
        message: `Borrowing limit reached: this member already has ${currentLoanState.active_count} of ${currentLoanState.limit} books on loan. Request rejected.`,
        borrowing: currentLoanState
      });
    }

    const [copyRows] = await connection.query(
      'SELECT status FROM book_copies WHERE id = ? FOR UPDATE',
      [reqRecord.copy_id]
    );
    if (!copyRows.length) {
      await connection.rollback();
      transactionStarted = false;
      await rejectRequestAndRelease(id, reqRecord.copy_id);
      return res.status(400).json({ success: false, message: 'This copy is no longer available. Request rejected.' });
    }

    if (copyRows[0].status === 'RETIRED') {
      await connection.rollback();
      transactionStarted = false;
      await rejectRequestAndRelease(id, reqRecord.copy_id);
      return res.status(400).json({ success: false, message: 'This copy has been retired. Request rejected.' });
    }
    if (copyRows[0].status === 'AVAILABLE') {
      const [claim] = await connection.query(
        `UPDATE book_copies SET status = 'BORROWED' WHERE id = ? AND status = 'AVAILABLE'`,
        [reqRecord.copy_id]
      );
      if (claim.affectedRows === 0) {
        await connection.rollback();
        transactionStarted = false;
        await rejectRequestAndRelease(id, reqRecord.copy_id);
        return res.status(400).json({ success: false, message: 'This copy is no longer available. Request rejected.' });
      }
      await connection.query(
        `UPDATE books SET available_copies = available_copies - 1 WHERE id = (SELECT book_id FROM book_copies WHERE id = ?)`,
        [reqRecord.copy_id]
      );
    } else {
      const [[otherLoan]] = await connection.query(
        `SELECT COUNT(*) AS count FROM borrowings
         WHERE copy_id = ? AND status IN ('BORROWED','OVERDUE') AND id <> ?`,
        [reqRecord.copy_id, id]
      );
      if ((otherLoan?.count || 0) > 0) {
        await connection.rollback();
        transactionStarted = false;
        await rejectRequestAndRelease(id, reqRecord.copy_id);
        return res.status(400).json({ success: false, message: 'This copy was borrowed by someone else. Request rejected.' });
      }
    }

    // Locking the borrower row makes this count and the request transition
    // serialize with other approvals and instant issues for the same member.
    const approved = await transitionPendingBorrow(connection, id, 'BORROWED');
    if (!approved) {
      await connection.rollback();
      transactionStarted = false;
      return res.status(409).json({ success: false, message: 'This borrow request has already been processed.' });
    }

    await connection.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'BORROW_APPROVED', 'BORROWING', ?, ?)`,
      [req.user.id, id, JSON.stringify({ user: reqRecord.customer_id, copy: reqRecord.copy_code }) ]
    );
    await connection.commit();
    transactionStarted = false;

    emitToLibraryOwners(reqRecord.owner_admin_id, 'borrow_approved', {
      customer: reqRecord.customer_id,
      copy: reqRecord.copy_code,
      due_date: dueDate
    });
    emitToAll('library:changed', { scope: 'approve', copy_code: reqRecord.copy_code });
    await createNotification({
      userId: reqRecord.uid,
      type: 'BORROW_APPROVED',
      title: 'Borrow request approved',
      message: `Your request for "${reqRecord.title}" was approved. Copy ${reqRecord.copy_code} is ready to pick up at the library. Please return it by ${new Date(dueDate).toLocaleDateString()}.`,
      data: { borrowing_id: id, book_title: reqRecord.title, copy_code: reqRecord.copy_code, due_date: dueDate },
      emitEvent: 'borrow_approved',
      payload: { title: reqRecord.title, copy: reqRecord.copy_code, due_date: dueDate }
    });

    res.json({
      success: true,
      message: `Borrow request approved. Copy ${reqRecord.copy_code} issued.`,
      book: { title: reqRecord.title, copy_code: reqRecord.copy_code },
      due_date: dueDate
    });
  } catch (err) {
    if (transactionStarted && connection) await connection.rollback().catch(() => {});
    console.error('Approve borrow error:', err);
    res.status(500).json({ success: false, message: 'Server error', error: err.message });
  } finally {
    if (connection) connection.release();
  }
};

// Reject a pending borrow request
exports.rejectBorrow = async (req, res) => {
  let connection;
  let transactionStarted = false;
  try {
    const { id } = req.params;
    const ownerFilter = adminOwnerFilters(req.user, ['bk.owner_admin_id', 'u.owner_admin_id']);
    const [rows] = await pool.query(
      `SELECT b.*, u.id AS uid, u.customer_id, bk.title, bk.owner_admin_id,
              bc.copy_code
       FROM borrowings b
       JOIN users u ON u.id = b.user_id
       JOIN book_copies bc ON bc.id = b.copy_id
       JOIN books bk ON bk.id = bc.book_id
       WHERE b.id = ? AND b.status = 'REQUESTED'
       ${ownerFilter.clause ? `AND ${ownerFilter.clause}` : ''}`,
      [id, ...ownerFilter.params]
    );
    if (rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Pending request not found' });
    }
    const reqRecord = rows[0];

    connection = await pool.getConnection();
    await connection.beginTransaction();
    transactionStarted = true;

    const lockedUser = await lockBorrowerForLoan(connection, reqRecord.uid);
    if (!lockedUser) {
      await connection.rollback();
      transactionStarted = false;
      return res.status(404).json({ success: false, message: 'Borrower not found' });
    }

    const [copyRows] = await connection.query(
      'SELECT status FROM book_copies WHERE id = ? FOR UPDATE',
      [reqRecord.copy_id]
    );
    if (!copyRows.length) {
      await connection.rollback();
      transactionStarted = false;
      return res.status(409).json({ success: false, message: 'The requested copy is no longer available.' });
    }

    const rejected = await transitionPendingBorrow(connection, id, 'REJECTED');
    if (!rejected) {
      await connection.rollback();
      transactionStarted = false;
      return res.status(409).json({ success: false, message: 'This borrow request has already been processed.' });
    }

    // Release the copy this request reserved when it was placed, so it goes
    // straight back onto the available list for other members. Only release
    // when no active loan holds the copy: a request that predates reservation
    // left its copy AVAILABLE, and a copy that has since gone out on a real
    // loan belongs to that loan.
    await releaseReservedCopy(connection, reqRecord.copy_id);

    await connection.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'BORROW_REJECTED', 'BORROWING', ?, ?)`,
      [req.user.id, id, JSON.stringify({ user: reqRecord.customer_id, copy: reqRecord.copy_code }) ]
    );
    await connection.commit();
    transactionStarted = false;

    emitToLibraryOwners(reqRecord.owner_admin_id, 'borrow_rejected', {
      customer: reqRecord.customer_id,
      copy: reqRecord.copy_code
    });
    // Refresh open shelves after the request and its reservation state change.
    emitToAll('library:changed', { scope: 'reject', copy_code: reqRecord.copy_code });
    await createNotification({
      userId: reqRecord.user_id,
      type: 'BORROW_REJECTED',
      title: 'Borrow request declined',
      message: `Your borrow request for "${reqRecord.title}" (${reqRecord.copy_code}) was declined by the librarian.`,
      data: { borrowing_id: id, book_title: reqRecord.title, copy_code: reqRecord.copy_code },
      emitEvent: 'borrow_rejected',
      payload: { title: reqRecord.title, copy: reqRecord.copy_code }
    });

    res.json({ success: true, message: `Borrow request rejected. Copy ${reqRecord.copy_code} was not issued.` });
  } catch (err) {
    if (transactionStarted && connection) await connection.rollback().catch(() => {});
    console.error('Reject borrow error:', err);
    res.status(500).json({ success: false, message: 'Server error', error: err.message });
  } finally {
    if (connection) connection.release();
  }
};

// Change the return deadline of a loan that is still out (librarians only).
//
// The desk sometimes needs to move a deadline: a member asks for a few more
// days, a book is needed for a lesson, or the period was keyed in wrong. Only
// an ACTIVE loan can be moved — once a book is back on the shelf its deadline
// is history and changing it would rewrite the fine that was already charged.
//
// The same resolveLoanPeriod rules apply as when issuing, so a deadline can
// never be set in the past. If the loan had already gone overdue the fine is
// recalculated and cleared in the same step, because the new deadline has not
// been missed. Only an UNPAID fine is touched: money already collected or
// written off is never reversed by moving a date.
exports.updateDueDate = async (req, res) => {
  try {
    const { id } = req.params;
    const { due_days, due_date } = req.body || {};
    const ownerFilter = adminOwnerFilters(req.user, ['bk.owner_admin_id', 'u.owner_admin_id']);

    const [rows] = await pool.query(
      `SELECT b.*, u.customer_id, bk.title, bk.owner_admin_id, bc.copy_code
       FROM borrowings b
       JOIN users u ON u.id = b.user_id
       JOIN book_copies bc ON bc.id = b.copy_id
       JOIN books bk ON bk.id = bc.book_id
       WHERE b.id = ? ${ownerFilter.clause ? `AND ${ownerFilter.clause}` : ''}`,
      [id, ...ownerFilter.params]
    );
    if (rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Borrowing not found' });
    }
    const loan = rows[0];

    if (loan.status !== 'BORROWED' && loan.status !== 'OVERDUE') {
      return res.status(400).json({
        success: false,
        message: `This loan is ${loan.status} — only a book that is still out can have its deadline changed.`
      });
    }

    const period = resolveLoanPeriod(due_days, due_date);
    if (!period.ok) {
      return res.status(400).json({ success: false, message: period.error });
    }

    const previousDue = loan.due_date;
    await pool.query(
      `UPDATE borrowings SET due_date = ?, loan_days = ? WHERE id = ?`,
      [period.dueDate, period.loanDays, loan.id]
    );

    // A moved-forward deadline is no longer overdue, so any overdue fine for this
    // loan is withdrawn.
    //
    // Only if nothing has been collected. If the member has already paid part
    // of it, money has changed hands and this is a refund/write-off decision
    // for the desk — erasing the row here would silently orphan the recorded
    // payment, so the change is refused and the librarian is told why.
    const [[openFine]] = await pool.query(
      `SELECT f.id, f.amount, f.status,
              COALESCE((SELECT SUM(p.amount) FROM payments p
                        WHERE p.fine_id = f.id AND p.status = 'COMPLETED'), 0) AS collected
       FROM fines f
       WHERE f.borrowing_id = ? AND f.fine_type = 'OVERDUE'
         AND f.status IN ('UNPAID','PARTIAL')
       LIMIT 1`,
      [loan.id]
    );

    if (openFine && parseFloat(openFine.collected || 0) > 0) {
      // Roll the deadline back — nothing has been changed yet.
      await pool.query(
        `UPDATE borrowings SET due_date = ?, loan_days = ? WHERE id = ?`,
        [previousDue, loan.loan_days, loan.id]
      );
      return res.status(409).json({
        success: false,
        code: 'FINE_ALREADY_PART_PAID',
        message:
          `${openFine.collected} RWF has already been paid against the overdue fine for ${loan.copy_code}. `
          + 'Settle or refund that payment first, then change the return date.',
        fine: { id: openFine.id, amount: parseFloat(openFine.amount || 0), collected: parseFloat(openFine.collected || 0) }
      });
    }

    let withdrawnFine = 0;
    if (openFine) {
      withdrawnFine = parseFloat(openFine.amount || 0);
      await pool.query(`DELETE FROM fines WHERE id = ?`, [openFine.id]);
    }

    // If it was already flagged OVERDUE but the new deadline has not passed,
    // put the status back to BORROWED so the loan stops counting as late.
    const daysLeft = await calendarDaysUntilDue(period.dueDate);
    if (daysLeft >= 0 && loan.status === 'OVERDUE') {
      await pool.query(`UPDATE borrowings SET status = 'BORROWED' WHERE id = ?`, [loan.id]);
    }
    if (openFine) await updateUserBlockStatus(loan.user_id);

    await pool.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'BORROW_DEADLINE_CHANGED', 'BORROWING', ?, ?)`,
      [req.user.id, loan.id, JSON.stringify({
        customer: loan.customer_id,
        copy: loan.copy_code,
        from: previousDue,
        to: period.dueDate,
        loan_days: period.loanDays,
        fine_withdrawn: withdrawnFine
      })]
    );

    const longDate = period.dueDate.toLocaleDateString('en-GB', {
      weekday: 'long', month: 'long', day: 'numeric', year: 'numeric'
    });
    await createNotification({
      userId: loan.user_id,
      type: 'DEADLINE_CHANGED',
      title: 'Return date updated',
      message: withdrawnFine > 0
        ? `The return date for "${loan.title}" (${loan.copy_code}) has been moved to ${longDate}. Your overdue fine of ${withdrawnFine} RWF has been withdrawn.`
        : `The return date for "${loan.title}" (${loan.copy_code}) has been moved to ${longDate}.`,
      data: {
        borrowing_id: loan.id,
        copy_code: loan.copy_code,
        title: loan.title,
        previous_due_date: previousDue,
        due_date: period.dueDate,
        loan_days: period.loanDays,
        fine_withdrawn: withdrawnFine
      },
      emitEvent: 'borrow_deadline_changed',
      payload: { title: loan.title, copy_code: loan.copy_code, due_date: period.dueDate }
    });

    emitToAll('library:changed', { scope: 'deadline', copy_code: loan.copy_code });

    res.json({
      success: true,
      message: `Return date for ${loan.copy_code} moved to ${longDate}.`,
      loan: {
        id: loan.id,
        previous_due_date: previousDue,
        due_date: period.dueDate,
        loan_days: period.loanDays,
        days_left: daysLeft,
        fine_withdrawn: withdrawnFine
      }
    });
  } catch (err) {
    console.error('Update due date error:', err);
    res.status(500).json({ success: false, message: 'Server error', error: err.message });
  }
};

exports.lookupReturnByCopy = async (req, res) => {
  try {
    const rawCode = String(req.query.copy_code || '').trim();
    if (!rawCode) return res.status(400).json({ success: false, message: 'Scan a book copy barcode.' });

    const parsed = barcodePayload.parse(rawCode);
    const copyCode = parsed?.copy_code || rawCode;
    const ownerFilter = adminOwnerFilters(req.user, ['bk.owner_admin_id', 'u.owner_admin_id']);
    const [rows] = await pool.query(
      `SELECT b.id AS borrowing_id, b.status AS borrowing_status, b.borrow_date, b.due_date,
              b.condition_at_issue,
              b.loan_days, bc.id AS copy_id, bc.copy_code, bc.status AS copy_status,
              bc.current_condition, bc.initial_condition, bk.id AS book_id, bk.title, bk.owner_admin_id,
              (SELECT cch.\`condition\` FROM copy_condition_history cch
                WHERE cch.copy_id = bc.id
                ORDER BY cch.changed_at DESC, cch.id DESC LIMIT 1) AS latest_condition,
              bk.author, bk.category, bk.price AS book_price, bk.currency_code AS book_price_currency_code,
              u.id AS user_id, u.customer_id, u.first_name, u.last_name, u.email,
              u.role AS user_role, u.status AS user_status, u.class_name,
              u.secondary_class_id, sc.name AS secondary_class_name,
              u.academic_combination_id, ac.name AS academic_combination_name,
              u.vocational_level_id, vl.name AS vocational_level_name,
              u.vocational_program_id, vp.name AS vocational_program_name,
              COALESCE(sc.name, vl.name, u.class_name) AS education_label,
              COALESCE(ac.name, vp.name) AS combination_label
         FROM book_copies bc
         JOIN books bk ON bk.id = bc.book_id
         LEFT JOIN borrowings b ON b.copy_id = bc.id AND b.status IN ('BORROWED', 'OVERDUE')
         LEFT JOIN users u ON u.id = b.user_id
         LEFT JOIN secondary_classes sc ON sc.id = u.secondary_class_id
         LEFT JOIN academic_combinations ac ON ac.id = u.academic_combination_id
         LEFT JOIN vocational_levels vl ON vl.id = u.vocational_level_id
         LEFT JOIN vocational_programs vp ON vp.id = u.vocational_program_id
        -- Exact match so the UNIQUE copy_code index is used for the scan.
        WHERE bc.copy_code = ?
        ${ownerFilter.clause ? `AND ${ownerFilter.clause}` : ''}
        ORDER BY b.borrow_date DESC
        LIMIT 1`,
      [copyCode, ...ownerFilter.params]
    );
    if (!rows.length) return res.status(404).json({ success: false, message: 'No book copy was found for that barcode.' });
    const loan = rows[0];
    if (!loan.borrowing_id) {
      return res.status(409).json({
        success: false,
        code: 'NO_ACTIVE_LOAN',
        message: 'This copy is not currently recorded as borrowed.'
      });
    }

    const daysLeft = loan.due_date ? await calendarDaysUntilDue(loan.due_date) : 0;
    const daysOverdue = Math.max(0, -daysLeft);
    return res.json({
      success: true,
      loan: {
        id: loan.borrowing_id,
        status: loan.borrowing_status,
        borrow_date: loan.borrow_date,
        due_date: loan.due_date,
        loan_days: loan.loan_days,
        condition_at_issue: loan.condition_at_issue,
        days_overdue: daysOverdue,
        copy_id: loan.copy_id,
        copy_code: loan.copy_code,
        copy_status: loan.copy_status,
        current_condition: loan.current_condition ?? loan.latest_condition ?? null,
        initial_condition: loan.initial_condition,
        book_id: loan.book_id,
        title: loan.title,
        author: loan.author,
        category: loan.category,
        book_price: loan.book_price,
        book_price_currency_code: loan.book_price_currency_code || 'RWF',
        user_id: loan.user_id,
        customer_id: loan.customer_id,
        first_name: loan.first_name,
        last_name: loan.last_name,
        email: loan.email,
        role: loan.user_role,
        user_status: loan.user_status,
        class_name: loan.class_name,
        secondary_class_name: loan.secondary_class_name,
        academic_combination_name: loan.academic_combination_name,
        vocational_level_name: loan.vocational_level_name,
        vocational_program_name: loan.vocational_program_name,
        education_label: loan.education_label,
        combination_label: loan.combination_label
      }
    });
  } catch (err) {
    console.error('Return lookup error:', err);
    return res.status(500).json({ success: false, message: 'Unable to look up this book copy right now.' });
  }
};

// Return the exact scanned copy. The borrower is taken from its active loan;
// customer_code remains optional for compatibility with older desk clients.
exports.returnBook = async (req, res) => {
  let connection;
  let transactionStarted = false;
  try {
    const {
      copy_code,
      copy_id,
      customer_code,
      condition_note,
      condition,
      unavailable = false
    } = req.body;

    connection = await pool.getConnection();
    await connection.beginTransaction();
    transactionStarted = true;
    let copyId = copy_id;
    if (copy_code) {
      const copyOwnerScope = adminOwnerScope(req.user, 'bk.owner_admin_id');
      const [c] = await connection.query(
        `SELECT bc.id FROM book_copies bc JOIN books bk ON bk.id = bc.book_id
         WHERE bc.copy_code = ? ${copyOwnerScope.clause ? `AND ${copyOwnerScope.clause}` : ''} FOR UPDATE`,
        [copy_code, ...copyOwnerScope.params]
      );
      if (c.length === 0) {
        await connection.rollback();
        transactionStarted = false;
        return res.status(404).json({ success: false, message: 'Copy not found' });
      }
      copyId = c[0].id;
    }
    if (!copyId) {
      await connection.rollback();
      transactionStarted = false;
      return res.status(400).json({ success: false, message: 'copy_code or copy_id required' });
    }

    const ownerFilter = adminOwnerFilters(req.user, ['bk.owner_admin_id', 'u.owner_admin_id']);
    const [loans] = await connection.query(
      `      SELECT b.*, bc.book_id, bc.copy_code, bk.title, bk.owner_admin_id, u.customer_id, u.id AS uid,
              u.first_name, u.last_name, u.role AS user_role
       FROM borrowings b
       JOIN book_copies bc ON bc.id = b.copy_id
       JOIN books bk ON bk.id = bc.book_id
       JOIN users u ON u.id = b.user_id
       WHERE b.copy_id = ? AND b.status IN ('BORROWED','OVERDUE')
       ${ownerFilter.clause ? `AND ${ownerFilter.clause}` : ''}
       ORDER BY b.borrow_date DESC LIMIT 1 FOR UPDATE`,
      [copyId, ...ownerFilter.params]
    );

    if (loans.length === 0) {
      await connection.rollback();
      transactionStarted = false;
      return res.status(409).json({ success: false, code: 'NO_ACTIVE_LOAN', message: 'This copy is not currently recorded as borrowed.' });
    }

    const loan = loans[0];

    if (customer_code && String(customer_code).trim()) {
      const [cardRows] = await connection.query(
        'SELECT id FROM users WHERE customer_id = ?',
        [String(customer_code).trim()]
      );
      if (!cardRows.length) {
        await connection.rollback();
        transactionStarted = false;
        return res.status(404).json({ success: false, message: 'Customer card not found' });
      }
      if (Number(loan.uid) !== Number(cardRows[0].id)) {
        await connection.rollback();
        transactionStarted = false;
        return res.status(409).json({ success: false, message: 'The scanned borrower does not match the active loan for this copy.' });
      }
    }

    const returnDate = new Date();

    // Calculate overdue fine (days * daily rate)
    const { amount, daysOverdue } = calculateFine(loan.borrow_date, loan.due_date, returnDate);

    const conditionType = condition ? String(condition).toUpperCase() : null;

    // A return condition is a stored physical assessment, so reject any value
    // the library does not actually support instead of writing an unknown
    // string into returns/book_copies and then displaying it in Book Details.
    if (!conditionType || !Object.prototype.hasOwnProperty.call(CONDITIONS, conditionType)) {
      await connection.rollback();
      transactionStarted = false;
      return res.status(400).json({
        success: false,
        message: `A return assessment is required. Condition must be one of: ${Object.keys(CONDITIONS).join(', ')}`
      });
    }
    if (typeof unavailable !== 'boolean' || (unavailable && !['DAMAGED', 'SEVERELY_DAMAGED', 'NEEDS_REPAIR'].includes(conditionType))) {
      await connection.rollback();
      transactionStarted = false;
      return res.status(400).json({
        success: false,
        message: 'Mark a copy unavailable only when its condition is DAMAGED, SEVERELY_DAMAGED or NEEDS_REPAIR.'
      });
    }
    const conditionNote = String(condition_note || '').trim();
    if (conditionNote.length > 255) {
      await connection.rollback();
      transactionStarted = false;
      return res.status(400).json({ success: false, message: 'Condition notes must be 255 characters or fewer.' });
    }

    // Read the copy's initial condition (recorded when the copy was added) so we
    // can tell pre-existing damage from new damage during this borrowing period.
    const [[bookRow]] = await connection.query(
      'SELECT title, price, currency_code FROM books WHERE id = ?',
      [loan.book_id]
    );
    const [[copyRow]] = await connection.query(
      `SELECT current_condition, initial_condition, status,
              (SELECT cch.\`condition\` FROM copy_condition_history cch
                WHERE cch.copy_id = book_copies.id
                ORDER BY cch.changed_at DESC, cch.id DESC LIMIT 1) AS latest_condition
         FROM book_copies WHERE id = ? FOR UPDATE`,
      [copyId]
    );
    // The condition the copy was in BEFORE it went out: the current
    // assessment the librarian recorded, falling back to the condition it was
    // registered with. A copy that was never inspected stays null ("not
    // assessed") rather than being silently promoted to GOOD - otherwise
    // damage that was already on the copy would be charged to the borrower
    // as new damage.
    const storedCondition = copyRow?.current_condition
      ?? copyRow?.latest_condition
      ?? loan.condition_at_issue
      ?? copyRow?.initial_condition
      ?? null;
    const initialCondition = storedCondition ? String(storedCondition).toUpperCase() : null;
    const conditionRank = (value) => CONDITIONS[value]?.rank ?? 0;
    const initialRank = conditionRank(initialCondition);
    const returnRank = conditionRank(conditionType);

    // Returning an already damaged copy is not a repair operation. Prevent
    // condition improvements here; the librarian must close the loan, then
    // record the repair from the copy's Book Details record.
    if (['DAMAGED', 'SEVERELY_DAMAGED', 'NEEDS_REPAIR'].includes(initialCondition) && returnRank < initialRank) {
      await connection.rollback();
      transactionStarted = false;
      return res.status(409).json({
        success: false,
        code: 'REPAIR_ASSESSMENT_REQUIRED',
        message: `This copy is recorded as ${initialCondition.replace(/_/g, ' ')}. Record and confirm its repair in Book Details before assessing it in better condition.`
      });
    }
    if (conditionType !== initialCondition && !conditionNote) {
      await connection.rollback();
      transactionStarted = false;
      return res.status(400).json({
        success: false,
        code: 'CONDITION_REASON_REQUIRED',
        message: 'Add a reason when changing a copy’s condition.'
      });
    }
    // The charge uses the book's official replacement value and the percentage
    // assigned to this observed condition; currency follows that book record.
    const official = calculateOfficialCharge(conditionType, bookRow?.price, bookRow?.currency_code || 'RWF');

    if (official.blocked) {
      await connection.rollback();
      transactionStarted = false;
      return res.status(422).json({
        success: false,
        code: 'NO_REPLACEMENT_VALUE',
        message: official.reason,
        condition: conditionType,
        book: {
          id: loan.book_id,
          title: bookRow?.title || loan.title,
          price: bookRow?.price ?? null,
          currency_code: bookRow?.currency_code || 'RWF'
        }
      });
    }

    // Determine whether this return condition represents NEW damage (i.e. the
    // copy was returned in worse condition than when it was borrowed). If the
    // condition is the same as or better than the initial condition, there is
    // no new damage to charge for.
    const isNewDamage = returnRank > initialRank;

    // Only charge compensation if the book came back in worse condition than
    // when it was borrowed. Pre-existing damage is not the borrower's fault.
    let conditionFine = 0;
    if (isNewDamage && official.charge > 0) {
      conditionFine = official.charge;
    }
    const totalFine = amount + conditionFine;

    // Insert return record with condition tracking
    const [retResult] = await connection.query(
      `INSERT INTO returns (borrowing_id, user_id, book_id, copy_id, return_date, days_overdue, fine_amount, item_condition, condition_note, handled_by, condition_at_return, new_damage_description, new_damage_date)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [loan.id, loan.uid, loan.book_id, copyId, returnDate, daysOverdue, amount, conditionType, conditionNote || null, req.user.id, conditionType, isNewDamage ? (conditionNote || null) : null, returnDate]
    );

    // Update borrowing: the return row above already records condition_at_return,
    // condition_at_issue and the initial condition cover the rest of the story.
    await connection.query(
      `UPDATE borrowings SET returned_date = ?, status = 'RETURNED' WHERE id = ?`,
      [returnDate, loan.id]
    );

    // Every return assessment belongs to this physical copy and is retained,
    // including repeat assessments of an unchanged condition.
    const assessmentReason = conditionNote || 'Routine return assessment; condition unchanged';
    await connection.query(
      `INSERT INTO copy_condition_history
         (copy_id, previous_condition, \`condition\`, action, description, reason, changed_by)
       VALUES (?, ?, ?, 'ASSESSMENT', ?, ?, ?)`,
      [copyId, initialCondition, conditionType, assessmentReason, assessmentReason, req.user.id]
    );
    await connection.query(
      'UPDATE book_copies SET current_condition = ? WHERE id = ?',
      [conditionType, copyId]
    );

    const copyUnavailable = ['SEVERELY_DAMAGED', 'NEEDS_REPAIR'].includes(conditionType) || unavailable;

    // Physical condition and circulation status are separate. A damaged copy
    // may remain lendable when the librarian confirms it is suitable; a copy
    // needing repair or explicitly marked unsuitable stays unavailable.
    if (conditionType === 'LOST') {
      await connection.query(
        `UPDATE book_copies SET status = 'RETIRED', retired_reason = 'LOST' WHERE id = ?`,
        [copyId]
      );
      await connection.query(
        `INSERT INTO retired_books (book_id, copy_id, reason, retired_by, notes)
         VALUES (?, ?, 'LOST', ?, ?)`,
        [loan.book_id, copyId, req.user.id, 'Lost during circulation']
      );
    } else {
      await connection.query(
        'UPDATE book_copies SET status = ? WHERE id = ?',
        [copyUnavailable ? 'UNAVAILABLE' : 'AVAILABLE', copyId]
      );
    }

    // Only copies that can actually be checked out count as available.
    if (conditionType !== 'LOST' && !copyUnavailable) {
      await connection.query(
        `UPDATE books SET available_copies = available_copies + 1 WHERE id = ?`, [loan.book_id]
      );
    }

    // Fines are recorded separately per reason so the Fines page can show exactly
    // what the member is paying for. A member is NEVER charged for simply
    // borrowing: only a late return (OVERDUE) or a book returned damaged /
    // severely damaged / lost (DAMAGE / SEVERE_DAMAGE / LOSS) creates a fine.
    //
    // The overdue fine and the damage compensation are two independent rows,
    // each with its own fine_type, so they are never merged into one figure and
    // either can be settled without touching the other.
    let fineId = null;
    const fineIds = [];
    // Late return: finalise the outstanding OVERDUE fine at exactly the amount
    // owed for the days actually missed.
    //
    // This is an UPDATE-or-INSERT, not a plain insert. If the daily job already
    // charged yesterday, the row exists and holds yesterday's total; the book
    // coming back today does not create a second row, it settles the first one
    // at today's figure. Charging days are therefore exactly the calendar days
    // between the deadline and this return, and nothing keeps accruing now that
    // the book is back.
    if (amount > 0) {
      const overdueFine = await upsertOverdueFine(loan.id, loan.uid, daysOverdue, amount, connection);
      if (overdueFine.fineId) fineIds.push(overdueFine.fineId);
    }

    // Damage / severe damage / loss compensation. Recorded as UNPAID: a charge
    // is a debt, not a payment, and only the payments flow may mark it settled.
    //
    // INSERT IGNORE plus the unique key on (borrowing_id, fine_type) means a
    // double-submitted return or a retry cannot bill the same event twice. The
    // amount stored is the amount actually charged, so the payment history stays
    // accurate even if the book's price is changed later.
    let compensationFineId = null;
    if (conditionFine > 0 && official.type) {
      const [r] = await connection.query(
        `INSERT IGNORE INTO fines (user_id, borrowing_id, amount, currency_code, fine_type, days_overdue, status)
         VALUES (?, ?, ?, ?, ?, ?, 'UNPAID')`,
        [loan.uid, loan.id, conditionFine, official.currencyCode, official.type, daysOverdue]
      );
      // insertId is 0 when the unique key rejected a duplicate, so the fine id
      // is resolved from the existing row instead of being lost.
      const [compRow] = await connection.query(
        `SELECT id FROM fines WHERE borrowing_id = ? AND fine_type = ? LIMIT 1`,
        [loan.id, official.type]
      );
      compensationFineId = r.insertId || (compRow[0]?.id ?? null);
      if (compensationFineId) fineIds.push(compensationFineId);
    }
    fineId = fineIds[0] || null;

    // Re-evaluate the account after every return, not only when today's return
    // happens to create a fine. Returning the last outstanding overdue book is
    // what clears the automatic restriction, so the member must become ACTIVE
    // again even when the return itself produced no new charge.
    await connection.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'BOOK_RETURNED', 'RETURN', ?, ?)`,
      [req.user.id, retResult.insertId, JSON.stringify({
        copy: loan.copy_code,
        fine: amount,
        condition: conditionType,
        // The official values behind the charge, so the audit trail records what
        // was applied and why, independent of any later price change.
        replacement_value: official.replacementValue,
        compensation: conditionFine,
        compensation_currency_code: official.currencyCode,
        charge: official.charge,
        damage_percent: official.percent
      })]
    );

    await connection.commit();
    transactionStarted = false;
    await updateUserBlockStatus(loan.uid);

    // Real-time notification. The late-return fine and the damage compensation are
    // sent separately so every listening desk shows them as the distinct things
    // they are, rather than one combined "fine" number.
    emitToLibraryOwners(loan.owner_admin_id, 'book_returned', {
      copy: loan.copy_code,
      fine: amount,
      overdue_fine: amount,
      compensation: conditionFine,
      currency_code: official.currencyCode,
      compensation_type: official.type,
      payment_required: !!compensationFineId,
      condition: conditionType
    });

    // The copy is back on the shelf (or retired if lost) — every open page
    // should reflect the new availability immediately, no refresh needed.
    const circulationStatus = conditionType === 'LOST'
      ? 'RETIRED'
      : (copyUnavailable ? 'UNAVAILABLE' : 'AVAILABLE');
    emitToAll('library:changed', { scope: 'return', copy_code: loan.copy_code, status: circulationStatus });

    await createNotification({
      userId: loan.uid,
      type: 'BOOK_RETURNED',
      title: compensationFineId
        ? 'Book returned — payment required'
        : (totalFine > 0 ? 'Book returned — fine applied' : 'Book returned'),
      // The two charges are described separately so the member can see which
      // part is for being late and which is for the condition of the book.
      message: [
        `"${loan.title}" (${loan.copy_code}) was returned.`,
        amount > 0
          ? ` A late-return fine of ${amount} RWF has been applied${daysOverdue > 0 ? ` (${daysOverdue} day${daysOverdue > 1 ? 's' : ''} overdue)` : ''}.`
          : '',
        compensationFineId
          ? ` Because the book came back ${ruleLabel(conditionType)}, compensation of ${official.currencyCode === 'USD' ? `$${conditionFine.toFixed(2)} USD` : `${conditionFine} ${official.currencyCode}`} is required (${official.percent}% of the book's official value of ${official.currencyCode === 'USD' ? `$${official.replacementValue.toFixed(2)} USD` : `${official.replacementValue} ${official.currencyCode}`}). This amount is unpaid until you settle it with the library.`
          : ''
      ].filter(Boolean).join(''),
      data: {
        borrowing_id: loan.id,
        book_title: loan.title,
        copy_code: loan.copy_code,
        fine: amount,
        overdue_fine: amount > 0 ? amount : 0,
        condition: conditionType,
        compensation: compensationFineId ? conditionFine : 0,
        compensation_fine_id: compensationFineId,
        compensation_type: official.type,
        payment_status: compensationFineId ? 'UNPAID' : null
      },
      emitEvent: 'book_returned',
      payload: {
        title: loan.title,
        copy_code: loan.copy_code,
        fine: amount,
        compensation: conditionFine,
        currency_code: official.currencyCode
      }
    });

    // ---- Saved compensation notice ------------------------------------------
    // A lost or severely damaged book raises a SEPARATE, permanent notification
    // for the borrower: the one they can come back to, after signing out and back
    // in, to see what they owe and where it stands. It is a distinct record from
    // the return confirmation above, which stays exactly as it was.
    //
    // The notice is addressed to the borrowing account itself — whichever role it
    // is (student, teacher, guest) — and is keyed on the charge, so replaying the
    // return cannot produce a second one.
    let compensationNotified = null;
    if (compensationFineId && NOTIFIABLE_TYPES.includes(official.type)) {
      const [[charge]] = await pool.query(
        'SELECT id, amount, currency_code, status, created_at FROM fines WHERE id = ?',
        [compensationFineId]
      );
      if (charge) {
        const notice = compensationNotice({
          fineId: charge.id,
          user: {
            first_name: loan.first_name,
            last_name: loan.last_name,
            customer_id: loan.customer_id,
            role: loan.user_role
          },
          bookTitle: loan.title,
          copyCode: loan.copy_code,
          fineType: official.type,
          amount: charge.amount,
          recordedAt: charge.created_at,
          balance: parseFloat(charge.amount || 0),
          status: charge.status,
          currencyCode: charge.currency_code || official.currencyCode
        });

        compensationNotified = await createNotification({
          userId: loan.uid,
          type: 'COMPENSATION',
          title: notice.title,
          message: notice.message,
          data: {
            ...notice.data,
            borrowing_id: loan.id,
            customer_id: loan.customer_id,
            role: loan.user_role,
            fine_id: charge.id
          },
          fineId: charge.id,
          dedupeKey: notice.dedupeKey,
          emitEvent: 'compensation_charged',
          payload: {
            fine_id: charge.id,
            title: loan.title,
            amount: parseFloat(charge.amount || 0),
            currency_code: charge.currency_code || 'RWF'
          }
        });
      }
    }

    const borrowerState = await getUserLoanState(pool, loan.uid, loan.user_role);
    res.json({
      success: true,
      message: compensationFineId
        ? 'Book returned. Payment is required for the damage.'
        : (totalFine > 0 ? 'Book returned. A fine has been applied.' : 'Book returned successfully'),
      borrowing: borrowerState,
      fine: amount > 0 ? {
        fine_id: fineId,
        amount,
        days_overdue: daysOverdue,
        daily_rate: DAILY_RATE,
        // The late-return element, reported on its own so it is never confused
        // with the condition charge.
        overdue_fine: amount,
        condition_fine: conditionFine,
        condition_fine_currency_code: official.currencyCode,
        // Official replacement value from the book record, plus the share of it
        // charged. The UI shows this before the librarian confirms.
        replacement_value: official.replacementValue,
        charge_percent: official.percent,
        book_price: official.replacementValue,
        currency_code: 'RWF'
      } : null,
      // The damage compensation as its own record, so the desk can tell the
      // member exactly what to pay and where to go to pay it.
      compensation: compensationFineId ? {
        fine_id: compensationFineId,
        notification_id: compensationNotified || null,
        amount: conditionFine,
        type: official.type,
        condition: conditionType,
        condition_label: CONDITIONS[conditionType]?.label || conditionType,
        condition_short: CONDITIONS[conditionType]?.short || conditionType,
        replacement_value: official.replacementValue,
        currency_code: official.currencyCode,
        percent: official.percent,
        payment_status: 'UNPAID',
        note: conditionNote || null
      } : null,
      book: {
        copy_code: loan.copy_code,
        title: loan.title,
        initial_condition: copyRow?.initial_condition ?? null,
        // The value just persisted. The Book Details screen reads the same
        // columns from the API, so it cannot show a stale condition.
        current_condition: conditionType,
        status: circulationStatus
      },
      returned_date: returnDate
    });
  } catch (err) {
    if (transactionStarted && connection) await connection.rollback().catch(() => {});
    console.error('Return error:', err);
    res.status(500).json({
      success: false,
      message: 'The return could not be saved. Please check the book and try again.',
      error: err.message
    });
  } finally {
    if (connection) connection.release();
  }
};

// Self-service return: users return their OWN books (no condition assessment)
//
// A PHYSICAL book must never be returned by the member. The copy stays
// BORROWED until a librarian scans it at the desk, because only the librarian
// receives the book, checks its condition and can raise a damage/loss fine.
// Digital e-books have no physical item to hand over, so a member may still
// end a digital loan themselves.
exports.returnMyBook = async (req, res) => {
  try {
    if (isLibraryAdminRole(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: 'Librarians complete returns from the Borrow / Return page by scanning the book.'
      });
    }
    const { copy_code, copy_id } = req.body;

    // Locate the active loan for this copy
    let copyId = copy_id;
    if (copy_code) {
      const [c] = await pool.query('SELECT id FROM book_copies WHERE copy_code = ?', [copy_code]);
      if (c.length === 0) return res.status(404).json({ success: false, message: 'Copy not found' });
      copyId = c[0].id;
    }
    if (!copyId) return res.status(400).json({ success: false, message: 'copy_code or copy_id required' });

    const [loans] = await pool.query(
      `      SELECT b.*, bc.book_id, bc.copy_code, bk.title, bk.owner_admin_id, u.customer_id, u.id AS uid
       FROM borrowings b
       JOIN book_copies bc ON bc.id = b.copy_id
       JOIN books bk ON bk.id = bc.book_id
       JOIN users u ON u.id = b.user_id
       WHERE b.copy_id = ? AND b.status IN ('BORROWED','OVERDUE')
       ORDER BY b.borrow_date DESC LIMIT 1`,
      [copyId]
    );

    if (loans.length === 0) {
      return res.status(404).json({ success: false, message: 'No active borrowing found for this book copy' });
    }

    const loan = loans[0];

    // Self-service users can only return their own loans
    if (loan.uid !== req.user.id) {
      return res.status(403).json({ success: false, message: 'You can only return books borrowed by your account' });
    }

    // Hard-copy rule: the member cannot return a physical book themselves.
    // It stays on loan (BORROWED) until the librarian scans it in.
    const isDigital = String(loan.copy_code || '').toUpperCase().startsWith('EBK');
    if (!isDigital) {
      return res.status(403).json({
        success: false,
        message: 'Physical books must be returned at the library desk. A librarian scans the book to complete the return — until then it stays marked as borrowed.',
        requires_librarian: true,
        copy_code: loan.copy_code
      });
    }

    const returnDate = new Date();

    // Calculate overdue fine (days * daily rate)
    const { amount, daysOverdue } = calculateFine(loan.borrow_date, loan.due_date, returnDate);
    const totalFine = amount;

    // Insert return record
    const [retResult] = await pool.query(
      `INSERT INTO returns (borrowing_id, user_id, book_id, copy_id, return_date, days_overdue, fine_amount, item_condition, condition_note, handled_by, condition_at_return)
       VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 'Self-service return', ?, NULL)`,
      [loan.id, loan.uid, loan.book_id, copyId, returnDate, daysOverdue, totalFine, req.user.id]
    );

    // Update borrowing (the return row above carries the condition fields)
    await pool.query(
      `UPDATE borrowings SET returned_date = ?, status = 'RETURNED' WHERE id = ?`,
      [returnDate, loan.id]
    );

    // Update copy status
    await pool.query(`UPDATE book_copies SET status = 'AVAILABLE' WHERE id = ?`, [copyId]);

    // Update book available copies
    await pool.query(
      `UPDATE books SET available_copies = available_copies + 1 WHERE id = ?`, [loan.book_id]
    );

    // Self-service return can only ever be an OVERDUE fine: assessing a book as
    // damaged/lost is the librarian's decision at the desk, so a member can
    // never charge themselves a condition fine by self-returning.
    let fineId = null;
    if (totalFine > 0) {
      // Same finalisation as the desk return. The daily job may already have a
      // row for this loan, and a plain INSERT here would fail on the unique
      // (borrowing_id, fine_type) key — taking the whole return down with it.
      // The existing row is settled at the return-date amount instead.
      const overdueFine = await upsertOverdueFine(loan.id, loan.uid, daysOverdue, totalFine);
      fineId = overdueFine.fineId;
    }

    // A return can be the event that satisfies the last outstanding obligation.
    // Re-evaluate the block regardless of whether a fine was created today.
    await updateUserBlockStatus(loan.uid);

    await pool.query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES (?, 'BOOK_RETURNED', 'RETURN', ?, ?)`,
      [req.user.id, retResult.insertId, JSON.stringify({ copy: loan.copy_code, fine: totalFine, self_service: true }) ]
    );

    // Real-time notification
    emitToLibraryOwners(loan.owner_admin_id, 'book_returned', {
      copy: loan.copy_code,
      fine: totalFine,
      condition: 'GOOD',
      self_service: true
    });
    emitToAll('library:changed', { scope: 'return', copy_code: loan.copy_code, status: 'AVAILABLE' });

    const [[{ count: activeCount }]] = await pool.query(
      `SELECT COUNT(*) AS count FROM borrowings WHERE user_id = ? AND status IN ('BORROWED','OVERDUE')`,
      [loan.uid]
    );
    const limit = getBorrowLimit(req.user.role);

    res.json({
      success: true,
      message: totalFine > 0 ? `Book returned. A fine of ${totalFine} RWF has been applied for late return.` : 'Book returned successfully. You can borrow again.',
      fine: totalFine > 0 ? { fine_id: fineId, amount: totalFine, days_overdue: daysOverdue, daily_rate: DAILY_RATE } : null,
      book: { copy_code: loan.copy_code, title: loan.title },
      returned_date: returnDate,
      active_count: activeCount,
      borrow_limit: limit,
      slots_left: Math.max(0, limit - activeCount)
    });
  } catch (err) {
    console.error('Self-return error:', err);
    res.status(500).json({ success: false, message: 'Server error', error: err.message });
  }
};

// The library's loan policy, so the desk never has to hardcode a number the
// server decides. The fine rate in particular must be read from here: showing a
// librarian a different rate from the one that will be charged is worse than
// showing none at all.
exports.getLoanPolicy = async (req, res) => {
  res.json({
    success: true,
    policy: {
      daily_rate: DAILY_RATE,
      default_loan_days: DEFAULT_LOAN_DAYS,
      min_loan_days: MIN_LOAN_DAYS,
      max_loan_days: MAX_LOAN_DAYS,
      reminder_lead_days: REMINDER_LEAD_DAYS,
      // One flat sentence the UI can show verbatim.
      fine_rule: `A book returned late is charged ${DAILY_RATE} RWF for each overdue calendar day.`,
      // The condition ladder the desk offers, straight from the table the
      // charge calculation reads. The dropdown therefore cannot offer an
      // option the server does not know how to price.
      conditions: CONDITIONS
    }
  });
};

// List all borrowings (admin view)
exports.listBorrowings = async (req, res) => {
  try {
    const { status, page = 1, limit = 20 } = req.query;
    const offset = (parseInt(page) - 1) * parseInt(limit);

    const ownerFilter = adminOwnerFilters(req.user, ['bk.owner_admin_id', 'u.owner_admin_id']);
    const conditions = [];
    const params = [];
    if (status) {
      conditions.push('b.status = ?');
      params.push(String(status).toUpperCase());
    }
    if (ownerFilter.clause) {
      conditions.push(ownerFilter.clause);
      params.push(...ownerFilter.params);
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

    const [[count]] = await pool.query(
      `SELECT COUNT(*) AS total
       FROM borrowings b
       JOIN users u ON u.id = b.user_id
       JOIN book_copies bc ON bc.id = b.copy_id
       JOIN books bk ON bk.id = bc.book_id
       ${where}`,
      params
    );

    const [rows] = await pool.query(
      `SELECT b.*, u.first_name, u.last_name, u.customer_id, u.role, u.class_name,
              sc.name AS secondary_class_name, ac.name AS academic_combination_name,
              vl.name AS vocational_level_name, vp.name AS vocational_program_name,
              bk.title, bk.price AS book_price, bk.currency_code AS book_price_currency_code, bk.damaged_charge AS damaged_charge, bk.severe_damaged_charge AS severe_damaged_charge, bk.lost_book_charge AS lost_book_charge, bc.copy_code, bc.initial_condition, bc.current_condition
       FROM borrowings b
       JOIN users u ON u.id = b.user_id
       LEFT JOIN secondary_classes sc ON sc.id = u.secondary_class_id
       LEFT JOIN academic_combinations ac ON ac.id = u.academic_combination_id
       LEFT JOIN vocational_levels vl ON vl.id = u.vocational_level_id
       LEFT JOIN vocational_programs vp ON vp.id = u.vocational_program_id
       JOIN book_copies bc ON bc.id = b.copy_id
       JOIN books bk ON bk.id = bc.book_id
       ${where}
       ORDER BY b.borrow_date DESC LIMIT ? OFFSET ?`,
      [...params, parseInt(limit), offset]
    );

    // Add computed deadline info: days left, days overdue and the fine owed
    const enriched = await withDeadlineFacts(rows);

    res.json({ success: true, data: enriched, pagination: { total: count?.total || 0 } });
  } catch (err) {
    console.error('List borrowings error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

const getBorrowingEligibility = async (user) => {
  const borrowing = await getUserLoanState(pool, user.id, user.role);
  const outstanding = await getOutstandingBalance(user.id);

  let code = null;
  let block_reason = null;
  if (isLibraryAdminRole(user.role)) {
    code = 'NOT_A_BORROWER';
    block_reason = 'Librarians manage the library and do not borrow books.';
  } else if (user.status !== 'ACTIVE') {
    code = user.status === 'BLOCKED' ? 'ACCOUNT_BLOCKED' : 'ACCOUNT_INACTIVE';
    block_reason = user.status === 'BLOCKED'
      ? 'This borrower account is blocked. Resolve the outstanding issue with the librarian.'
      : `This borrower account is ${String(user.status || 'inactive').toLowerCase()} and cannot borrow books.`;
  } else if (borrowing.overdue_count > 0) {
    code = 'OUTSTANDING_OVERDUE';
    block_reason = `This borrower has ${borrowing.overdue_count} overdue book${borrowing.overdue_count === 1 ? '' : 's'}. Return ${borrowing.overdue_count === 1 ? 'it' : 'them'} before borrowing another.`;
  } else if (outstanding.hasOutstanding) {
    code = 'OUTSTANDING_FINES';
    block_reason = `This borrower owes ${formatCurrencyTotals(outstanding.byCurrency)} in unpaid fines. Settle the balance before borrowing another book.`;
  } else if (borrowing.active_count >= borrowing.limit) {
    code = 'BORROW_LIMIT_REACHED';
    block_reason = `This borrower has reached the borrowing limit of ${borrowing.limit} books. Return a book before borrowing another.`;
  }

  return {
    ...borrowing,
    unpaid_fines: outstanding.total,
    unpaid_fines_by_currency: outstanding.byCurrency,
    can_borrow: !block_reason,
    code,
    block_reason
  };
};

// The member's own borrowing position: role, current loans, overdue copies,
// pending requests, the shared limit and whether another borrow is allowed now.
// The browser uses this for the counters and messages, but every borrow/approve
// request re-checks the same facts on the server.
exports.getMyBorrowingStatus = async (req, res) => {
  try {
    const [[user]] = await pool.query(
      'SELECT id, role, status FROM users WHERE id = ?',
      [req.user.id]
    );
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    res.json({
      success: true,
      role: user.role,
      account_status: user.status,
      ...(await getBorrowingEligibility(user))
    });
  } catch (err) {
    console.error('Borrowing status error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// Librarian desk: find a teacher borrower by name, without a teacher card.
// The desk identifies the person, then verifies the chosen account through
// GET /borrowers/:userId/status before any book is scanned. Only the library's
// registered TEACHER role is searchable here; students keep their QR-card flow
// and librarians are never borrowers. Rows are unique users (no duplicates),
// and blocked/inactive teachers are still returned so the desk can see why they
// cannot borrow rather than silently hiding the account.
exports.searchTeachers = async (req, res) => {
  try {
    const raw = String(req.query.q || '').trim().replace(/\s+/g, ' ');
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 50);
    if (raw.length < 2) {
      return res.json({ success: true, data: [] });
    }

    const term = `%${raw}%`;
    const ownerScope = adminOwnerScope(req.user, 'u.owner_admin_id');
    const bookScope = adminOwnerScope(req.user, 'bk.owner_admin_id');
    const [rows] = await pool.query(
      `SELECT u.id, u.customer_id, u.first_name, u.last_name, u.email, u.phone,
              u.role, u.status, u.blocked_reason, u.profile_image,
              (SELECT COUNT(*) FROM borrowings b
                JOIN book_copies bc ON bc.id = b.copy_id
                JOIN books bk ON bk.id = bc.book_id
                WHERE b.user_id = u.id AND b.status IN ('BORROWED','OVERDUE')
                  ${bookScope.clause ? `AND ${bookScope.clause}` : ''}) AS active_borrowings,
              (SELECT COUNT(*) FROM borrowings b
                JOIN book_copies bc ON bc.id = b.copy_id
                JOIN books bk ON bk.id = bc.book_id
                WHERE b.user_id = u.id AND b.status IN ('BORROWED','OVERDUE')
                  AND (b.status = 'OVERDUE' OR DATEDIFF(CURDATE(), DATE(b.due_date)) > 0)
                  ${bookScope.clause ? `AND ${bookScope.clause}` : ''}) AS overdue_borrowings
       FROM users u
       WHERE u.role = 'TEACHER'
         ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''}
         AND (LOWER(CONCAT_WS(' ', TRIM(u.first_name), TRIM(u.last_name))) LIKE LOWER(?)
              OR LOWER(u.first_name) LIKE LOWER(?)
              OR LOWER(u.last_name) LIKE LOWER(?)
              OR LOWER(u.email) LIKE LOWER(?)
              OR LOWER(u.customer_id) LIKE LOWER(?))
       ORDER BY u.first_name, u.last_name, u.id
       LIMIT ?`,
      [...bookScope.params, ...bookScope.params, ...ownerScope.params, term, term, term, term, term, limit]
    );

    res.json({
      success: true,
      data: rows.map((row) => ({
        ...row,
        active_borrowings: Number(row.active_borrowings || 0),
        overdue_borrowings: Number(row.overdue_borrowings || 0)
      }))
    });
  } catch (err) {
    console.error('Teacher search error:', err);
    const connectionErrorCodes = new Set([
      'ECONNREFUSED',
      'ECONNRESET',
      'ETIMEDOUT',
      'EHOSTUNREACH',
      'ENOTFOUND',
      'PROTOCOL_CONNECTION_LOST',
      'PROTOCOL_ENQUEUE_AFTER_FATAL_ERROR',
      'ER_CON_COUNT_ERROR',
      'ER_ACCESS_DENIED_ERROR'
    ]);
    const unavailable = connectionErrorCodes.has(err.code);
    res.status(unavailable ? 503 : 500).json({
      success: false,
      message: unavailable
        ? 'Teacher search service is temporarily unavailable.'
        : 'Unable to retrieve teacher records.'
    });
  }
};

// Librarian desk: find a student without scanning their QR card. This is an
// alternative way to identify the same registered STUDENT account, never a
// replacement for the card flow. The selected row is still verified through
// GET /borrowers/:userId/status, and the borrow endpoint repeats eligibility
// and limit checks transactionally.
exports.searchStudents = async (req, res) => {
  try {
    const raw = String(req.query.q || '').trim().replace(/\s+/g, ' ');
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 50);
    if (raw.length < 2) {
      return res.json({ success: true, data: [] });
    }

    const term = `%${raw.replace(/[\\%_]/g, '\\$&')}%`;
    const ownerScope = adminOwnerScope(req.user, 'u.owner_admin_id');
    const bookScope = adminOwnerScope(req.user, 'bk.owner_admin_id');
    const [rows] = await pool.query(
      `SELECT u.id, u.customer_id, u.first_name, u.last_name, u.email, u.phone,
              u.role, u.status, u.blocked_reason, u.profile_image, u.class_name,
              u.educational_category_id, ec.name AS educational_category_name,
              u.secondary_class_id, sc.name AS secondary_class_name,
              u.academic_combination_id, ac.name AS academic_combination_name,
              u.vocational_level_id, vl.name AS vocational_level_name,
              u.vocational_program_id, vp.name AS vocational_program_name,
              COALESCE(sc.name, vl.name, u.class_name) AS education_label,
              COALESCE(ac.name, vp.name) AS combination_label,
              (SELECT COUNT(*) FROM borrowings b
                JOIN book_copies bc ON bc.id = b.copy_id
                JOIN books bk ON bk.id = bc.book_id
                WHERE b.user_id = u.id AND b.status IN ('BORROWED','OVERDUE')
                  ${bookScope.clause ? `AND ${bookScope.clause}` : ''}) AS active_borrowings,
              (SELECT COUNT(*) FROM borrowings b
                JOIN book_copies bc ON bc.id = b.copy_id
                JOIN books bk ON bk.id = bc.book_id
                WHERE b.user_id = u.id AND b.status IN ('BORROWED','OVERDUE')
                  AND (b.status = 'OVERDUE' OR DATEDIFF(CURDATE(), DATE(b.due_date)) > 0)
                  ${bookScope.clause ? `AND ${bookScope.clause}` : ''}) AS overdue_borrowings
       FROM users u
       LEFT JOIN educational_categories ec ON ec.id = u.educational_category_id
       LEFT JOIN secondary_classes sc ON sc.id = u.secondary_class_id
       LEFT JOIN academic_combinations ac ON ac.id = u.academic_combination_id
       LEFT JOIN vocational_levels vl ON vl.id = u.vocational_level_id
       LEFT JOIN vocational_programs vp ON vp.id = u.vocational_program_id
       WHERE u.role = 'STUDENT'
         ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''}
         AND (CONCAT_WS(' ', TRIM(u.first_name), TRIM(u.last_name)) LIKE ?
              OR TRIM(u.first_name) LIKE ?
              OR TRIM(u.last_name) LIKE ?
              OR u.email LIKE ?
              OR u.customer_id LIKE ?
              OR u.phone LIKE ?)
       ORDER BY u.first_name, u.last_name, u.id
       LIMIT ?`,
      [...bookScope.params, ...bookScope.params, ...ownerScope.params, term, term, term, term, term, term, limit]
    );

    res.json({
      success: true,
      data: rows.map((row) => ({
        ...row,
        active_borrowings: Number(row.active_borrowings || 0),
        overdue_borrowings: Number(row.overdue_borrowings || 0)
      }))
    });
  } catch (err) {
    console.error('Student search error:', err);
    const connectionErrorCodes = new Set([
      'ECONNREFUSED',
      'ECONNRESET',
      'ETIMEDOUT',
      'EHOSTUNREACH',
      'ENOTFOUND',
      'PROTOCOL_CONNECTION_LOST',
      'PROTOCOL_ENQUEUE_AFTER_FATAL_ERROR',
      'ER_CON_COUNT_ERROR',
      'ER_ACCESS_DENIED_ERROR'
    ]);
    const unavailable = connectionErrorCodes.has(err.code);
    res.status(unavailable ? 503 : 500).json({
      success: false,
      message: unavailable
        ? 'Student search service is temporarily unavailable.'
        : 'Unable to retrieve student records.'
    });
  }
};

// Librarian desk scan: verify current eligibility before enabling the copy
// barcode scanner. Borrow creation still repeats these checks transactionally.
exports.getBorrowerBorrowingStatus = async (req, res) => {
  try {
    const userId = Number(req.params.userId);
    if (!Number.isInteger(userId) || userId <= 0) {
      return res.status(400).json({ success: false, message: 'A valid borrower ID is required.' });
    }
    const ownerScope = adminOwnerScope(req.user, 'u.owner_admin_id');
    const [[user]] = await pool.query(
      `SELECT u.id, u.customer_id, u.first_name, u.last_name, u.email, u.phone, u.role, u.status,
              u.blocked_reason, u.profile_image, u.class_name,
              u.secondary_class_id, sc.name AS secondary_class_name,
              u.academic_combination_id, ac.name AS academic_combination_name,
              u.vocational_level_id, vl.name AS vocational_level_name,
              u.vocational_program_id, vp.name AS vocational_program_name,
              COALESCE(sc.name, vl.name, u.class_name) AS education_label,
              COALESCE(ac.name, vp.name) AS combination_label
       FROM users u
       LEFT JOIN secondary_classes sc ON sc.id = u.secondary_class_id
       LEFT JOIN academic_combinations ac ON ac.id = u.academic_combination_id
       LEFT JOIN vocational_levels vl ON vl.id = u.vocational_level_id
       LEFT JOIN vocational_programs vp ON vp.id = u.vocational_program_id
       WHERE u.id = ? ${ownerScope.clause ? `AND ${ownerScope.clause}` : ''}`,
      [userId, ...ownerScope.params]
    );
    if (!user) {
      return res.status(404).json({ success: false, message: 'Borrower account not found.' });
    }

    // The desk shows the actual books that are out, not only a count, so the
    // librarian can see an overdue copy before trying to issue another one.
    const bookScope = adminOwnerScope(req.user, 'bk.owner_admin_id');
    const [loans] = await pool.query(
      `SELECT b.id, b.status, b.borrow_date, b.due_date,
              bc.copy_code, bk.title,
              GREATEST(DATEDIFF(CURDATE(), DATE(b.due_date)), 0) AS days_overdue
       FROM borrowings b
       JOIN book_copies bc ON bc.id = b.copy_id
       JOIN books bk ON bk.id = bc.book_id
       WHERE b.user_id = ? AND b.status IN ('BORROWED','OVERDUE')
         ${bookScope.clause ? `AND ${bookScope.clause}` : ''}
       ORDER BY b.due_date ASC, b.id ASC`,
      [userId, ...bookScope.params]
    );

    res.json({
      success: true,
      borrower: user,
      eligibility: await getBorrowingEligibility(user),
      loans
    });
  } catch (err) {
    console.error('Borrower eligibility lookup error:', err);
    res.status(500).json({ success: false, message: 'Unable to verify borrower eligibility right now.' });
  }
};

// Get user's own borrowing history
exports.myBorrowings = async (req, res) => {
  try {
    const userId = req.user.id;
    const [rows] = await pool.query(
      `SELECT b.*, bk.title, bc.copy_code, bc.book_id,
              CASE WHEN b.status = 'RETURNED' THEN r.fine_amount ELSE 0 END AS applied_fine
       FROM borrowings b
       JOIN book_copies bc ON bc.id = b.copy_id
       JOIN books bk ON bk.id = bc.book_id
       LEFT JOIN returns r ON r.borrowing_id = b.id
       WHERE b.user_id = ?
       ORDER BY b.borrow_date DESC`,
      [userId]
    );

    const enriched = await withDeadlineFacts(rows);

    res.json({ success: true, data: enriched });
  } catch (err) {
    console.error('My borrowings error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};
