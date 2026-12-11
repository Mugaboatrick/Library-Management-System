const { pool } = require('../config/db');
const { adminOwnerScope, adminOwnerFilters } = require('../utils/dataOwnership');

// Public summary - accessible to any authenticated user (used by the Welcome page)
exports.publicSummary = async (req, res) => {
  try {
    const [userCounts] = await pool.query(
      `SELECT
        SUM(role='STUDENT') AS students,
        SUM(role='TEACHER') AS teachers,
        SUM(role='GUEST') AS guests
       FROM users WHERE status = 'ACTIVE'`
    );
    const [[bookCounts]] = await pool.query(
      `SELECT
        COUNT(*) AS total_books,
        SUM(b.available_copies) AS available
       FROM books b`
    );
    const [[ebookCount]] = await pool.query(`SELECT COUNT(*) AS total FROM ebooks WHERE status='ACTIVE'`);
    const [circulation] = await pool.query(
      `SELECT SUM(status IN ('BORROWED','OVERDUE')) AS active_loans FROM borrowings`
    );

    res.json({
      success: true,
      data: {
        users: {
          students: Number(userCounts[0]?.students || 0),
          teachers: Number(userCounts[0]?.teachers || 0),
          guests: Number(userCounts[0]?.guests || 0)
        },
        books: {
          total_books: Number(bookCounts?.total_books || 0),
          available: Number(bookCounts?.available || 0)
        },
        ebooks: Number(ebookCount?.total || 0),
        circulation: { active_loans: Number(circulation[0]?.active_loans || 0) }
      }
    });
  } catch (err) {
    console.error('Public summary error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// Main dashboard summary
exports.dashboard = async (req, res) => {
  try {
    const userScope = adminOwnerScope(req.user, 'owner_admin_id');
    const bookScope = adminOwnerScope(req.user, 'bk.owner_admin_id');
    const ebookScope = adminOwnerScope(req.user, 'uploaded_by');
    const circulationScope = adminOwnerFilters(req.user, ['bk.owner_admin_id', 'u.owner_admin_id']);
    // Users
    const [userCounts] = await pool.query(
      `SELECT
        SUM(role='STUDENT') AS students,
        SUM(role='TEACHER') AS teachers,
        SUM(role='GUEST') AS guests
       FROM users ${userScope.clause ? `WHERE ${userScope.clause}` : ''}`,
      userScope.params
    );

    // MySQL returns SUM() as strings; coerce to numbers
    const users = {
      students: Number(userCounts[0]?.students || 0),
      teachers: Number(userCounts[0]?.teachers || 0),
      guests: Number(userCounts[0]?.guests || 0)
    };

    // Books
    const [bookCounts] = await pool.query(
      `SELECT COUNT(*) AS total_books FROM books b
       ${adminOwnerScope(req.user, 'b.owner_admin_id').clause
         ? `WHERE ${adminOwnerScope(req.user, 'b.owner_admin_id').clause}` : ''}`,
      adminOwnerScope(req.user, 'b.owner_admin_id').params
    );
    const [[copyCounts]] = await pool.query(
      `SELECT
        SUM(bc.status='AVAILABLE') AS available,
        SUM(bc.status='BORROWED') AS borrowed,
        SUM(bc.status='RETIRED') AS retired
       FROM book_copies bc
       JOIN books bk ON bk.id = bc.book_id
       ${bookScope.clause ? `WHERE ${bookScope.clause}` : ''}`,
      bookScope.params
    );

    // Fines
    // PARTIAL counts as outstanding — a member who has paid down a fine still owes
    // the rest of it, so it must not drop out of the unpaid total.
    const [fineRows] = await pool.query(
      `SELECT
        f.currency_code,
        COALESCE(SUM(f.amount),0) AS total,
        COALESCE(SUM(CASE WHEN f.status='PAID' OR f.status='WAIVED' THEN f.amount ELSE 0 END),0) AS settled,
        COALESCE(SUM(CASE WHEN f.status IN ('UNPAID','PARTIAL') THEN f.amount ELSE 0 END),0) AS unpaid
       FROM fines f
       LEFT JOIN users u ON u.id = f.user_id
       LEFT JOIN borrowings b ON b.id = f.borrowing_id
       LEFT JOIN book_copies bc ON bc.id = b.copy_id
       LEFT JOIN books bk ON bk.id = bc.book_id
       ${circulationScope.clause ? `WHERE ${circulationScope.clause}` : ''}
       GROUP BY f.currency_code`,
      circulationScope.params
    );
    const fineTotals = fineRows.reduce((totals, row) => {
      const code = row.currency_code || 'RWF';
      totals.total_by_currency[code] = num(row.total);
      totals.settled_by_currency[code] = num(row.settled);
      totals.unpaid_by_currency[code] = num(row.unpaid);
      return totals;
    }, { total_by_currency: {}, settled_by_currency: {}, unpaid_by_currency: {} });

    // Active borrowings + overdue
    const [circulation] = await pool.query(
      `SELECT
        SUM(b.status IN ('BORROWED','OVERDUE')) AS active_loans,
        SUM(b.status='OVERDUE') AS overdue
       FROM borrowings b
       JOIN users u ON u.id = b.user_id
       JOIN book_copies bc ON bc.id = b.copy_id
       JOIN books bk ON bk.id = bc.book_id
       ${circulationScope.clause ? `WHERE ${circulationScope.clause}` : ''}`,
      circulationScope.params
    );

    // E-books
    const [[ebookCount]] = await pool.query(
      `SELECT COUNT(*) AS total FROM ebooks WHERE status='ACTIVE'
       ${ebookScope.clause ? `AND ${ebookScope.clause}` : ''}`,
      ebookScope.params
    );

    res.json({
      success: true,
      data: {
        users,
        books: { total_books: bookCounts[0]?.total_books || 0, ...copyCounts },
        fines: fineTotals,
        circulation: circulation[0],
        ebooks: ebookCount?.total || 0
      }
    });
  } catch (err) {
    console.error('Dashboard error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// Most borrowed books
exports.mostBorrowedBooks = async (req, res) => {
  try {
    const { limit = 10 } = req.query;
    const ownerFilter = adminOwnerFilters(req.user, ['bk.owner_admin_id', 'u.owner_admin_id']);
    const [rows] = await pool.query(
      `SELECT bk.id, bk.title, bk.author,
              COUNT(b.id) AS borrow_count
       FROM borrowings b
       JOIN users u ON u.id = b.user_id
       JOIN book_copies bc ON bc.id = b.copy_id
       JOIN books bk ON bk.id = bc.book_id
       ${ownerFilter.clause ? `WHERE ${ownerFilter.clause}` : ''}
       GROUP BY bk.id, bk.title, bk.author
       ORDER BY borrow_count DESC
       LIMIT ?`,
      [...ownerFilter.params, parseInt(limit)]
    );
    res.json({ success: true, data: rows });
  } catch (err) {
    console.error('Most borrowed error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// Aggregated analytics for the Reports dashboard. One call returns everything
// the page renders, all scoped to the selected date range:
//   KPI cards, the Book Circulation Overview time series (bucketed daily /
//   weekly / monthly / yearly), most borrowed books, borrowing by level,
//   most active students and the recent activity feed.
exports.analytics = async (req, res) => {
  try {
    const { from, to, bucket = 'monthly' } = req.query;
    const fromDate = /^\d{4}-\d{2}-\d{2}$/.test(String(from || '')) ? from : '1970-01-01';
    const toDate = /^\d{4}-\d{2}-\d{2}$/.test(String(to || '')) ? to : '2100-12-31';
    const range = [`${fromDate} 00:00:00`, `${toDate} 23:59:59`];
    const bookScope = adminOwnerScope(req.user, 'bk.owner_admin_id');
    const ebookScope = adminOwnerScope(req.user, 'uploaded_by');
    const ownerFilter = adminOwnerFilters(req.user, ['bk.owner_admin_id', 'u.owner_admin_id']);

    const bucketFormat = {
      daily: '%Y-%m-%d',
      weekly: '%x-W%v',
      monthly: '%Y-%m',
      yearly: '%Y'
    }[bucket] || '%Y-%m';

    // ---- KPI cards ----
    const [[collection]] = await pool.query(
      `SELECT (SELECT COUNT(*) FROM books b WHERE b.category <> 'Digital'
                ${adminOwnerScope(req.user, 'b.owner_admin_id').clause
                  ? `AND ${adminOwnerScope(req.user, 'b.owner_admin_id').clause}` : ''}) AS total_titles,
              (SELECT COUNT(*) FROM book_copies bc JOIN books bk ON bk.id = bc.book_id
                ${bookScope.clause ? `WHERE ${bookScope.clause}` : ''}) AS total_copies,
              (SELECT COUNT(*) FROM book_copies bc JOIN books bk ON bk.id = bc.book_id
                WHERE bc.status = 'AVAILABLE'
                ${bookScope.clause ? `AND ${bookScope.clause}` : ''}) AS available_copies,
              (SELECT COUNT(*) FROM ebooks WHERE status = 'ACTIVE'
                ${ebookScope.clause ? `AND ${ebookScope.clause}` : ''}) AS total_ebooks`,
      [
        ...adminOwnerScope(req.user, 'b.owner_admin_id').params,
        ...bookScope.params,
        ...bookScope.params,
        ...ebookScope.params
      ]
    );
    const [[borrowedKpi]] = await pool.query(
      `SELECT COUNT(*) AS n FROM borrowings b
       JOIN users u ON u.id = b.user_id
       JOIN book_copies bc ON bc.id = b.copy_id
       JOIN books bk ON bk.id = bc.book_id
       WHERE b.borrow_date BETWEEN ? AND ?
       ${ownerFilter.clause ? `AND ${ownerFilter.clause}` : ''}`,
      [...range, ...ownerFilter.params]
    );
    const [[returnedKpi]] = await pool.query(
      `SELECT COUNT(*) AS n FROM returns r
       JOIN users u ON u.id = r.user_id
       JOIN book_copies bc ON bc.id = r.copy_id
       JOIN books bk ON bk.id = r.book_id
       WHERE r.return_date BETWEEN ? AND ?
       ${ownerFilter.clause ? `AND ${ownerFilter.clause}` : ''}`,
      [...range, ...ownerFilter.params]
    );
    // Overdue = loans out right now whose due date has passed, whether or not
    // the nightly cron has already flipped their status to OVERDUE.
    const [[overdueKpi]] = await pool.query(
      `SELECT COUNT(*) AS n FROM borrowings b
       JOIN users u ON u.id = b.user_id
       JOIN book_copies bc ON bc.id = b.copy_id
       JOIN books bk ON bk.id = bc.book_id
       WHERE b.status IN ('BORROWED','OVERDUE') AND b.due_date < NOW()
       ${ownerFilter.clause ? `AND ${ownerFilter.clause}` : ''}`,
      ownerFilter.params
    );

    // ---- Book Circulation Overview (time series) ----
    const [borrowSeries] = await pool.query(
      `SELECT DATE_FORMAT(b.borrow_date, ?) AS bucket, COUNT(*) AS n
       FROM borrowings b
       JOIN users u ON u.id = b.user_id
       JOIN book_copies bc ON bc.id = b.copy_id
       JOIN books bk ON bk.id = bc.book_id
       WHERE b.borrow_date BETWEEN ? AND ?
       ${ownerFilter.clause ? `AND ${ownerFilter.clause}` : ''}
       GROUP BY bucket ORDER BY bucket`,
      [bucketFormat, ...range, ...ownerFilter.params]
    );
    const [returnSeries] = await pool.query(
      `SELECT DATE_FORMAT(r.return_date, ?) AS bucket, COUNT(*) AS n
       FROM returns r
       JOIN users u ON u.id = r.user_id
       JOIN book_copies bc ON bc.id = r.copy_id
       JOIN books bk ON bk.id = r.book_id
       WHERE r.return_date BETWEEN ? AND ?
       ${ownerFilter.clause ? `AND ${ownerFilter.clause}` : ''}
       GROUP BY bucket ORDER BY bucket`,
      [bucketFormat, ...range, ...ownerFilter.params]
    );
    const [overdueSeries] = await pool.query(
      `SELECT DATE_FORMAT(r.return_date, ?) AS bucket, COUNT(*) AS n
       FROM returns r
       JOIN users u ON u.id = r.user_id
       JOIN book_copies bc ON bc.id = r.copy_id
       JOIN books bk ON bk.id = r.book_id
       WHERE r.days_overdue > 0 AND r.return_date BETWEEN ? AND ?
       ${ownerFilter.clause ? `AND ${ownerFilter.clause}` : ''}
       GROUP BY bucket ORDER BY bucket`,
      [bucketFormat, ...range, ...ownerFilter.params]
    );
    const seriesMap = new Map();
    const bump = (rows, key) => rows.forEach((r) => {
      const cur = seriesMap.get(r.bucket) || { bucket: r.bucket, borrowed: 0, returned: 0, overdue: 0 };
      cur[key] = Number(r.n);
      seriesMap.set(r.bucket, cur);
    });
    bump(borrowSeries, 'borrowed');
    bump(returnSeries, 'returned');
    bump(overdueSeries, 'overdue');
    const series = [...seriesMap.values()].sort((a, b) => String(a.bucket).localeCompare(String(b.bucket)));

    // ---- Most borrowed books (physical, in range) ----
    const [mostBorrowed] = await pool.query(
      `SELECT bk.id, bk.title, bk.author, bk.category, COUNT(b.id) AS borrow_count
       FROM borrowings b
       JOIN users u ON u.id = b.user_id
       JOIN book_copies bc ON bc.id = b.copy_id
       JOIN books bk ON bk.id = bc.book_id
       WHERE b.borrow_date BETWEEN ? AND ? AND bk.category <> 'Digital'
         ${ownerFilter.clause ? `AND ${ownerFilter.clause}` : ''}
       GROUP BY bk.id, bk.title, bk.author, bk.category
       ORDER BY borrow_count DESC, bk.title
       LIMIT 6`,
      [...range, ...ownerFilter.params]
    );

    // ---- Borrowing by educational level ----
    // Loans retain the student's pathway and level from issue time. The
    // migration snapshots existing rows from the best available assignment.
    const [byLevel] = await pool.query(
      `SELECT ec.name AS category, sc.name AS level,
              CONCAT(ec.name, ' · ', sc.name) AS label,
              COALESCE(counts.borrow_count, 0) AS borrow_count
       FROM secondary_classes sc
       JOIN educational_categories ec ON ec.id = sc.educational_category_id
       LEFT JOIN (
         SELECT COALESCE(b.educational_pathway_snapshot, current_ec.pathway) AS pathway,
                COALESCE(b.educational_level_snapshot, current_sc.name, current_vl.name) AS level_name,
                COUNT(*) AS borrow_count
         FROM borrowings b
         JOIN users u ON u.id = b.user_id AND u.role = 'STUDENT'
         JOIN book_copies bc ON bc.id = b.copy_id
         JOIN books bk ON bk.id = bc.book_id
         LEFT JOIN educational_categories current_ec ON current_ec.id = u.educational_category_id
         LEFT JOIN secondary_classes current_sc ON current_sc.id = u.secondary_class_id
         LEFT JOIN vocational_levels current_vl ON current_vl.id = u.vocational_level_id
         WHERE b.borrow_date BETWEEN ? AND ?
           ${ownerFilter.clause ? `AND ${ownerFilter.clause}` : ''}
         GROUP BY COALESCE(b.educational_pathway_snapshot, current_ec.pathway),
                  COALESCE(b.educational_level_snapshot, current_sc.name, current_vl.name)
       ) counts ON counts.pathway = 'SECONDARY' AND counts.level_name = sc.name
       UNION ALL
       SELECT ec.name AS category, vl.name AS level,
              CONCAT(ec.name, ' · ', vl.name) AS label,
              COALESCE(counts.borrow_count, 0) AS borrow_count
       FROM vocational_levels vl
       JOIN educational_categories ec ON ec.id = vl.educational_category_id
       LEFT JOIN (
         SELECT COALESCE(b.educational_pathway_snapshot, current_ec.pathway) AS pathway,
                COALESCE(b.educational_level_snapshot, current_sc.name, current_vl.name) AS level_name,
                COUNT(*) AS borrow_count
         FROM borrowings b
         JOIN users u ON u.id = b.user_id AND u.role = 'STUDENT'
         JOIN book_copies bc ON bc.id = b.copy_id
         JOIN books bk ON bk.id = bc.book_id
         LEFT JOIN educational_categories current_ec ON current_ec.id = u.educational_category_id
         LEFT JOIN secondary_classes current_sc ON current_sc.id = u.secondary_class_id
         LEFT JOIN vocational_levels current_vl ON current_vl.id = u.vocational_level_id
         WHERE b.borrow_date BETWEEN ? AND ?
           ${ownerFilter.clause ? `AND ${ownerFilter.clause}` : ''}
         GROUP BY COALESCE(b.educational_pathway_snapshot, current_ec.pathway),
                  COALESCE(b.educational_level_snapshot, current_sc.name, current_vl.name)
       ) counts ON counts.pathway = 'VOCATIONAL' AND counts.level_name = vl.name
       ORDER BY category, level`,
      [...range, ...ownerFilter.params, ...range, ...ownerFilter.params]
    );

    // ---- Most active students ----
    const [activeStudents] = await pool.query(
      `SELECT u.id, u.first_name, u.last_name, u.customer_id, COUNT(b.id) AS borrow_count
       FROM borrowings b
       JOIN users u ON u.id = b.user_id
       JOIN book_copies bc ON bc.id = b.copy_id
       JOIN books bk ON bk.id = bc.book_id
       WHERE b.borrow_date BETWEEN ? AND ?
         ${ownerFilter.clause ? `AND ${ownerFilter.clause}` : ''}
       GROUP BY u.id, u.first_name, u.last_name, u.customer_id
       ORDER BY borrow_count DESC, u.first_name
       LIMIT 5`,
      [...range, ...ownerFilter.params]
    );

    // ---- Latest activity, independently limited for each card ----
    const [borrowActivity] = await pool.query(
      `SELECT b.borrow_date AS ts, 'BORROWED' AS action, bk.title,
              CONCAT(u.first_name, ' ', COALESCE(u.last_name, '')) AS student,
              u.customer_id, b.status, bc.copy_code, NULL AS details
       FROM borrowings b
       JOIN users u ON u.id = b.user_id
       JOIN book_copies bc ON bc.id = b.copy_id
       JOIN books bk ON bk.id = bc.book_id
       WHERE b.borrow_date BETWEEN ? AND ?
         ${ownerFilter.clause ? `AND ${ownerFilter.clause}` : ''}
       ORDER BY b.borrow_date DESC LIMIT 12`,
      [...range, ...ownerFilter.params]
    );
    const [returnActivity] = await pool.query(
      `SELECT r.return_date AS ts, 'RETURNED' AS action, bk.title,
              CONCAT(u.first_name, ' ', COALESCE(u.last_name, '')) AS student,
              u.customer_id, 'RETURNED' AS status, bc.copy_code, r.condition_note AS details,
              -- aliased away from "condition", which is a reserved word
              r.item_condition AS return_condition
       FROM returns r
       JOIN users u ON u.id = r.user_id
       JOIN books bk ON bk.id = r.book_id
       JOIN book_copies bc ON bc.id = r.copy_id
       WHERE r.return_date BETWEEN ? AND ?
         ${ownerFilter.clause ? `AND ${ownerFilter.clause}` : ''}
       ORDER BY r.return_date DESC LIMIT 12`,
      [...range, ...ownerFilter.params]
    );
    const [retirementActivity] = await pool.query(
      `SELECT rb.retired_at AS ts, 'RETIRED' AS action, COALESCE(bk.title, '(deleted book)') AS title,
              CONCAT(COALESCE(u.first_name, ''), ' ', COALESCE(u.last_name, '')) AS student,
              '' AS customer_id, 'RETIRED' AS status, bc.copy_code,
              CONCAT(rb.reason, CASE WHEN rb.notes IS NULL OR rb.notes = '' THEN '' ELSE CONCAT(' · ', rb.notes) END) AS details
       FROM retired_books rb
       LEFT JOIN books bk ON bk.id = rb.book_id
       LEFT JOIN book_copies bc ON bc.id = rb.copy_id
       LEFT JOIN users u ON u.id = rb.retired_by
       WHERE rb.retired_at BETWEEN ? AND ?
         ${bookScope.clause ? `AND ${bookScope.clause}` : ''}
       ORDER BY rb.retired_at DESC LIMIT 12`,
      [...range, ...bookScope.params]
    );
    const activity = [...borrowActivity, ...returnActivity, ...retirementActivity]
      .sort((a, b) => new Date(b.ts) - new Date(a.ts));

    // Damage is stored on every return, even if the book's zero replacement
    // value means no damage fine is due. Retired damaged copies are also shown.
    const [damagedReturns] = await pool.query(
      `SELECT DISTINCT bk.title, r.return_date AS damaged_at,
              CONCAT(u.first_name, ' ', COALESCE(u.last_name, '')) AS responsible,
              u.customer_id, bc.copy_code, r.condition_note AS details
       FROM returns r
       JOIN users u ON u.id = r.user_id
       JOIN book_copies bc ON bc.id = r.copy_id
       JOIN books bk ON bk.id = bc.book_id
       WHERE (
         r.item_condition = 'DAMAGED'
         OR EXISTS (
           SELECT 1 FROM fines f
           WHERE f.borrowing_id = r.borrowing_id AND f.fine_type = 'DAMAGE'
         )
       ) AND r.return_date BETWEEN ? AND ?
         ${ownerFilter.clause ? `AND ${ownerFilter.clause}` : ''}
       ORDER BY r.return_date DESC
       LIMIT 100`,
      [...range, ...ownerFilter.params]
    );
    const [damagedRetirements] = await pool.query(
      `SELECT COALESCE(bk.title, '(deleted book)') AS title, rb.retired_at AS damaged_at,
              NULL AS responsible, '' AS customer_id, bc.copy_code, rb.notes AS details
       FROM retired_books rb
       LEFT JOIN books bk ON bk.id = rb.book_id
       LEFT JOIN book_copies bc ON bc.id = rb.copy_id
       WHERE rb.reason = 'DAMAGED' AND rb.retired_at BETWEEN ? AND ?
         ${bookScope.clause ? `AND ${bookScope.clause}` : ''}
       ORDER BY rb.retired_at DESC
       LIMIT 100`,
      [...range, ...bookScope.params]
    );
    const damagedBooks = [...damagedReturns, ...damagedRetirements]
      .sort((a, b) => new Date(b.damaged_at) - new Date(a.damaged_at))
      .slice(0, 100);

    res.json({
      success: true,
      data: {
        range: { from: fromDate, to: toDate, bucket },
        kpis: {
          total_titles: Number(collection.total_titles || 0),
          total_copies: Number(collection.total_copies || 0),
          total_ebooks: Number(collection.total_ebooks || 0),
          available_copies: Number(collection.available_copies || 0),
          borrowed: Number(borrowedKpi.n || 0),
          returned: Number(returnedKpi.n || 0),
          overdue: Number(overdueKpi.n || 0)
        },
        series,
        most_borrowed: mostBorrowed,
        by_level: byLevel,
        most_active_students: activeStudents,
        recent_activity: activity,
        damaged_books: damagedBooks
      }
    });
  } catch (err) {
    console.error('Analytics error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// ---------------------------------------------------------------------------
// Section records — the data behind Download / Print for the dashboard
// sections (Latest Borrowing / Returning / Retirement Records and Fines).
//
// The `analytics` feed above deliberately shows only the LATEST 12 rows of
// each activity, which is right on screen but useless on paper: exporting
// "Borrowings" has to contain every record that matches the active filters,
// not the twelve the dashboard happened to load. This endpoint returns the
// complete filtered set for ONE section, together with totals computed by the
// database from the very same filtered rows.
//
// Read-only by construction: it only ever SELECTs, so an export can never
// create, alter, waive or settle a fine, a payment, a borrowing or a
// retirement. Money is reported exactly as the librarian configured it in
// `fines.amount`; nothing here recalculates or overrides an official charge.
// ---------------------------------------------------------------------------

// Enough for any realistic period while still bounding the response size.
const SECTION_ROW_CAP = 5000;

const SECTION_LABELS = {
  BORROWED: 'Latest Borrowing Records',
  RETURNED: 'Latest Returning Records',
  RETIRED: 'Latest Retirement Records',
  FINES: 'Fines / Payments'
};

// User text is matched with LIKE, so escape the wildcards it may contain.
const likeTerm = (value) => `%${String(value).replace(/[\\%_]/g, '\\$&')}%`;

exports.sectionRecords = async (req, res) => {
  try {
    const type = String(req.query.type || '').toUpperCase();

    if (!SECTION_LABELS[type]) {
      return res.status(400).json({
        success: false,
        message: 'type must be one of BORROWED, RETURNED, RETIRED or FINES'
      });
    }

    const from = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.from || '')) ? req.query.from : '1970-01-01';
    const to = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.to || '')) ? req.query.to : '2100-12-31';
    const range = [`${from} 00:00:00`, `${to} 23:59:59`];

    const search = String(req.query.search || '').trim();
    const status = String(req.query.status || '').trim().toUpperCase();

    const builder = SECTION_QUERIES[type];
    const where = builder.where({ range, search, status });
    const ownerFilter = adminOwnerFilters(req.user, builder.ownerColumns);
    if (ownerFilter.clause) {
      where.sql = `${where.sql} AND ${ownerFilter.clause}`;
      where.params.push(...ownerFilter.params);
    }

    const [[countRow]] = await pool.query(applyWhere(builder.countSql, where), where.params);
    const totalMatching = Number(countRow?.n || 0);

    const [rows] = await pool.query(
      `${applyWhere(builder.rowsSql, where)} LIMIT ${SECTION_ROW_CAP}`,
      where.params
    );

    const [[totalsRow]] = await pool.query(applyWhere(builder.totalsSql, where), where.params);

    // Recompute the headline totals from the rows actually exported so the
    // printed figures can never describe records that were cut off.
    const exported = rows.length;
    const truncated = totalMatching > exported;

    res.json({
      success: true,
      data: {
        type,
        title: SECTION_LABELS[type],
        range: { from, to },
        filters: { search: search || null, status: status || null },
        total_matching: totalMatching,
        exported,
        truncated,
        rows,
        totals: builder.totals(totalsRow, exported, truncated)
      }
    });
  } catch (err) {
    console.error('Section records error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// ---------------------------------------------------------------------------
// Per-section SQL. Every builder returns the same three statements over one
// shared WHERE clause, so the rows, the count and the totals are always
// describing exactly the same set of records.
// ---------------------------------------------------------------------------

// Paid money per fine. Only COMPLETED payments count towards a balance.
const PAID_SUBQUERY = `(
  SELECT fine_id, SUM(amount) AS paid, MAX(paid_at) AS last_paid_at
  FROM payments WHERE status = 'COMPLETED' GROUP BY fine_id
)`;

// Damage/loss charged on a loan, and how much of it has been paid.
const CHARGE_SUBQUERY = `(
  SELECT f.borrowing_id,
         SUM(CASE WHEN f.currency_code = 'USD' THEN f.amount ELSE 0 END) AS charge_usd,
         SUM(CASE WHEN f.currency_code = 'USD' THEN COALESCE(pp.paid, 0) ELSE 0 END) AS charge_paid_usd,
         SUM(CASE WHEN f.currency_code = 'RWF' THEN f.amount ELSE 0 END) AS charge_rwf,
         SUM(CASE WHEN f.currency_code = 'RWF' THEN COALESCE(pp.paid, 0) ELSE 0 END) AS charge_paid_rwf
  FROM fines f
  LEFT JOIN ${PAID_SUBQUERY} pp ON pp.fine_id = f.id
  WHERE f.fine_type IN ('DAMAGE','SEVERE_DAMAGE','LOSS')
  GROUP BY f.borrowing_id
)`;

const num = (v) => Number(v || 0);

const SECTION_QUERIES = {
  // ---- Latest Borrowing Records ------------------------------------------
  BORROWED: {
    ownerColumns: ['bk.owner_admin_id', 'u.owner_admin_id'],
    where: ({ range, search, status }) => {
      const clauses = ['b.borrow_date BETWEEN ? AND ?'];
      const params = [...range];
      if (status) { clauses.push('b.status = ?'); params.push(status); }
      if (search) {
        const t = likeTerm(search);
        clauses.push(`(u.first_name LIKE ? OR u.last_name LIKE ? OR u.customer_id LIKE ?
                       OR bk.title LIKE ? OR bk.author LIKE ? OR bc.copy_code LIKE ?)`);
        params.push(t, t, t, t, t, t);
      }
      return { sql: clauses.join(' AND '), params };
    },
    countSql: `SELECT COUNT(*) AS n FROM borrowings b
      JOIN users u ON u.id = b.user_id
      JOIN book_copies bc ON bc.id = b.copy_id
      JOIN books bk ON bk.id = bc.book_id
      WHERE %W%`,
    rowsSql: `SELECT b.id AS record_id, b.borrow_date, b.due_date, b.status,
                 DATEDIFF(NOW(), b.due_date) AS days_out,
                 CONCAT(u.first_name, ' ', COALESCE(u.last_name, '')) AS borrower,
                 u.customer_id, u.role,
                 bk.title, bk.author, bc.copy_code
              FROM borrowings b
              JOIN users u ON u.id = b.user_id
              JOIN book_copies bc ON bc.id = b.copy_id
              JOIN books bk ON bk.id = bc.book_id
              WHERE %W%
              ORDER BY b.borrow_date DESC`,
    totalsSql: `SELECT COUNT(*) AS records,
                       COUNT(DISTINCT b.user_id) AS borrowers,
                       SUM(b.status IN ('BORROWED','OVERDUE')) AS still_out,
                       SUM(b.status IN ('BORROWED','OVERDUE') AND b.due_date < NOW()) AS overdue
                FROM borrowings b
                JOIN users u ON u.id = b.user_id
                JOIN book_copies bc ON bc.id = b.copy_id
                JOIN books bk ON bk.id = bc.book_id
                WHERE %W%`,
    totals: (r) => ({
      records: num(r?.records),
      borrowers: num(r?.borrowers),
      still_out: num(r?.still_out),
      overdue: num(r?.overdue)
    })
  },

  // ---- Latest Returning Records ------------------------------------------
  RETURNED: {
    ownerColumns: ['bk.owner_admin_id', 'u.owner_admin_id'],
    where: ({ range, search, status }) => {
      const clauses = ['r.return_date BETWEEN ? AND ?'];
      const params = [...range];
      // The "status" filter here means the recorded book condition.
      if (status) { clauses.push('r.item_condition = ?'); params.push(status); }
      if (search) {
        const t = likeTerm(search);
        clauses.push(`(u.first_name LIKE ? OR u.last_name LIKE ? OR u.customer_id LIKE ?
                       OR bk.title LIKE ? OR bk.author LIKE ? OR bc.copy_code LIKE ?
                       OR r.condition_note LIKE ?)`);
        params.push(t, t, t, t, t, t, t);
      }
      return { sql: clauses.join(' AND '), params };
    },
    countSql: `SELECT COUNT(*) AS n FROM returns r
      JOIN users u ON u.id = r.user_id
      JOIN book_copies bc ON bc.id = r.copy_id
      JOIN books bk ON bk.id = r.book_id
      WHERE %W%`,
    rowsSql: `SELECT r.id AS record_id, r.return_date, r.item_condition, r.condition_note,
                 r.days_overdue, r.fine_amount AS overdue_fine,
                 CONCAT(u.first_name, ' ', COALESCE(u.last_name, '')) AS borrower,
                 u.customer_id,
                 bk.title, bk.author, bc.copy_code,
                 COALESCE(ch.charge_usd, 0) AS charge_usd,
                 COALESCE(ch.charge_paid_usd, 0) AS charge_paid_usd,
                 GREATEST(COALESCE(ch.charge_usd, 0) - COALESCE(ch.charge_paid_usd, 0), 0) AS charge_outstanding_usd,
                 COALESCE(ch.charge_rwf, 0) AS charge_rwf,
                 COALESCE(ch.charge_paid_rwf, 0) AS charge_paid_rwf,
                 GREATEST(COALESCE(ch.charge_rwf, 0) - COALESCE(ch.charge_paid_rwf, 0), 0) AS charge_outstanding_rwf,
                 NULLIF(CONCAT(COALESCE(lb.first_name, ''), ' ', COALESCE(lb.last_name, '')), '') AS handled_by_name
              FROM returns r
              JOIN users u ON u.id = r.user_id
              JOIN book_copies bc ON bc.id = r.copy_id
              JOIN books bk ON bk.id = r.book_id
              LEFT JOIN users lb ON lb.id = r.handled_by
              LEFT JOIN ${CHARGE_SUBQUERY} ch ON ch.borrowing_id = r.borrowing_id
              WHERE %W%
              ORDER BY r.return_date DESC`,
    totalsSql: `SELECT COUNT(*) AS records,
                       COUNT(DISTINCT r.user_id) AS borrowers,
                       SUM(r.item_condition IN ('DAMAGED','SEVERELY_DAMAGED','LOST')) AS damaged_or_lost,
                       COALESCE(SUM(r.days_overdue), 0) AS overdue_days,
                       COALESCE(SUM(r.fine_amount), 0) AS overdue_fines,
                       COALESCE(SUM(ch.charge_usd), 0) AS charges_usd,
                       COALESCE(SUM(ch.charge_paid_usd), 0) AS charges_paid_usd,
                       COALESCE(SUM(ch.charge_rwf), 0) AS charges_rwf,
                       COALESCE(SUM(ch.charge_paid_rwf), 0) AS charges_paid_rwf
                FROM returns r
                JOIN users u ON u.id = r.user_id
                JOIN book_copies bc ON bc.id = r.copy_id
                JOIN books bk ON bk.id = r.book_id
                LEFT JOIN ${CHARGE_SUBQUERY} ch ON ch.borrowing_id = r.borrowing_id
                WHERE %W%`,
    totals: (r) => ({
      records: num(r?.records),
      borrowers: num(r?.borrowers),
      damaged_or_lost: num(r?.damaged_or_lost),
      overdue_days: num(r?.overdue_days),
      overdue_fines: num(r?.overdue_fines),
      charges_by_currency: {
        USD: num(r?.charges_usd),
        RWF: num(r?.charges_rwf)
      },
      charges_paid_by_currency: {
        USD: num(r?.charges_paid_usd),
        RWF: num(r?.charges_paid_rwf)
      }
    })
  },

  // ---- Latest Retirement Records -----------------------------------------
  RETIRED: {
    ownerColumns: ['bk.owner_admin_id'],
    where: ({ range, search, status }) => {
      const clauses = ['rb.retired_at BETWEEN ? AND ?'];
      const params = [...range];
      if (status) { clauses.push('rb.reason = ?'); params.push(status); }
      if (search) {
        const t = likeTerm(search);
        clauses.push(`(bk.title LIKE ? OR bk.author LIKE ? OR bc.copy_code LIKE ?
                       OR rb.notes LIKE ? OR rb.reason LIKE ?
                       OR u.first_name LIKE ? OR u.last_name LIKE ?)`);
        params.push(t, t, t, t, t, t, t);
      }
      return { sql: clauses.join(' AND '), params };
    },
    countSql: `SELECT COUNT(*) AS n FROM retired_books rb
      LEFT JOIN books bk ON bk.id = rb.book_id
      LEFT JOIN book_copies bc ON bc.id = rb.copy_id
      LEFT JOIN users u ON u.id = rb.retired_by
      WHERE %W%`,
    rowsSql: `SELECT rb.id AS record_id, rb.retired_at, rb.reason, rb.notes,
                 COALESCE(bk.title, '(deleted book)') AS title,
                 bk.author, bc.copy_code,
                 NULLIF(CONCAT(COALESCE(u.first_name, ''), ' ', COALESCE(u.last_name, '')), '') AS librarian,
                 u.customer_id AS librarian_customer_id
              FROM retired_books rb
              LEFT JOIN books bk ON bk.id = rb.book_id
              LEFT JOIN book_copies bc ON bc.id = rb.copy_id
              LEFT JOIN users u ON u.id = rb.retired_by
              WHERE %W%
              ORDER BY rb.retired_at DESC`,
    totalsSql: `SELECT COUNT(*) AS records,
                       SUM(rb.reason = 'DAMAGED') AS damaged,
                       SUM(rb.reason = 'LOST') AS lost,
                       SUM(rb.reason = 'DECOMMISSIONED') AS decommissioned
                FROM retired_books rb
              LEFT JOIN books bk ON bk.id = rb.book_id
              LEFT JOIN book_copies bc ON bc.id = rb.copy_id
              LEFT JOIN users u ON u.id = rb.retired_by
              WHERE %W%`,
    totals: (r) => ({
      records: num(r?.records),
      damaged: num(r?.damaged),
      lost: num(r?.lost),
      decommissioned: num(r?.decommissioned)
    })
  },

  // ---- Fines / Payments ---------------------------------------------------
  FINES: {
    ownerColumns: ['bk.owner_admin_id', 'u.owner_admin_id'],
    where: ({ range, search, status }) => {
      const clauses = ['f.created_at BETWEEN ? AND ?'];
      const params = [...range];
      if (status) { clauses.push('f.status = ?'); params.push(status); }
      if (search) {
        const t = likeTerm(search);
        clauses.push(`(u.first_name LIKE ? OR u.last_name LIKE ? OR u.customer_id LIKE ?
                       OR bk.title LIKE ? OR bc.copy_code LIKE ? OR f.fine_type LIKE ?)`);
        params.push(t, t, t, t, t, t);
      }
      return { sql: clauses.join(' AND '), params };
    },
    countSql: `SELECT COUNT(*) AS n FROM fines f
      LEFT JOIN users u ON u.id = f.user_id
      LEFT JOIN borrowings b ON b.id = f.borrowing_id
      LEFT JOIN book_copies bc ON bc.id = b.copy_id
      LEFT JOIN books bk ON bk.id = bc.book_id
      WHERE %W%`,
    rowsSql: `SELECT f.id AS record_id, f.fine_type, f.amount AS amount_charged, f.currency_code,
                 f.days_overdue, f.status, f.created_at,
                 CONCAT(COALESCE(u.first_name, ''), ' ', COALESCE(u.last_name, '')) AS borrower,
                 u.customer_id, u.role,
                 bk.title, bc.copy_code,
                 COALESCE(pp.paid, 0) AS amount_paid,
                 pp.last_paid_at AS payment_date,
                 (SELECT p2.method FROM payments p2
                   WHERE p2.fine_id = f.id AND p2.status = 'COMPLETED'
                   ORDER BY p2.paid_at DESC LIMIT 1) AS payment_method,
                 CASE WHEN f.status IN ('PAID','WAIVED') THEN 0
                      ELSE GREATEST(f.amount - COALESCE(pp.paid, 0), 0) END AS outstanding
              FROM fines f
              LEFT JOIN users u ON u.id = f.user_id
              LEFT JOIN borrowings b ON b.id = f.borrowing_id
              LEFT JOIN book_copies bc ON bc.id = b.copy_id
              LEFT JOIN books bk ON bk.id = bc.book_id
              LEFT JOIN ${PAID_SUBQUERY} pp ON pp.fine_id = f.id
              WHERE %W%
              ORDER BY f.created_at DESC`,
    totalsSql: `SELECT COUNT(*) AS records,
                       COALESCE(SUM(CASE WHEN f.currency_code = 'USD' THEN f.amount ELSE 0 END), 0) AS charged_usd,
                       COALESCE(SUM(CASE WHEN f.currency_code = 'USD' AND f.status <> 'WAIVED' THEN COALESCE(pp.paid, 0) ELSE 0 END), 0) AS paid_usd,
                       COALESCE(SUM(CASE WHEN f.currency_code = 'USD' AND f.status IN ('UNPAID','PARTIAL')
                                         THEN GREATEST(f.amount - COALESCE(pp.paid, 0), 0) ELSE 0 END), 0) AS outstanding_usd,
                       COALESCE(SUM(CASE WHEN f.currency_code = 'RWF' THEN f.amount ELSE 0 END), 0) AS charged_rwf,
                       COALESCE(SUM(CASE WHEN f.currency_code = 'RWF' AND f.status <> 'WAIVED' THEN COALESCE(pp.paid, 0) ELSE 0 END), 0) AS paid_rwf,
                       COALESCE(SUM(CASE WHEN f.currency_code = 'RWF' AND f.status IN ('UNPAID','PARTIAL')
                                         THEN GREATEST(f.amount - COALESCE(pp.paid, 0), 0) ELSE 0 END), 0) AS outstanding_rwf,
                       SUM(f.status IN ('UNPAID','PARTIAL')) AS unpaid_count,
                       SUM(f.status = 'PAID') AS paid_count,
                       SUM(f.status = 'WAIVED') AS waived_count,
                       COALESCE(SUM(CASE WHEN f.status = 'WAIVED' AND f.currency_code = 'USD' THEN f.amount ELSE 0 END), 0) AS waived_usd,
                       COALESCE(SUM(CASE WHEN f.status = 'WAIVED' AND f.currency_code = 'RWF' THEN f.amount ELSE 0 END), 0) AS waived_rwf
                FROM fines f
              LEFT JOIN users u ON u.id = f.user_id
              LEFT JOIN borrowings b ON b.id = f.borrowing_id
              LEFT JOIN book_copies bc ON bc.id = b.copy_id
              LEFT JOIN books bk ON bk.id = bc.book_id
              LEFT JOIN ${PAID_SUBQUERY} pp ON pp.fine_id = f.id
              WHERE %W%`,
    totals: (r) => ({
      records: num(r?.records),
      charged_by_currency: { USD: num(r?.charged_usd), RWF: num(r?.charged_rwf) },
      paid_by_currency: { USD: num(r?.paid_usd), RWF: num(r?.paid_rwf) },
      outstanding_by_currency: { USD: num(r?.outstanding_usd), RWF: num(r?.outstanding_rwf) },
      unpaid_count: num(r?.unpaid_count),
      paid_count: num(r?.paid_count),
      waived_count: num(r?.waived_count),
      waived_by_currency: { USD: num(r?.waived_usd), RWF: num(r?.waived_rwf) }
    })
  }
};

// The statements above carry a %W% placeholder for the shared WHERE clause.
const applyWhere = (sql, where) => sql.replace('%W%', where.sql);

// Monthly borrowing trends (last 12 months)
exports.monthlyTrends = async (req, res) => {
  try {
    const ownerFilter = adminOwnerFilters(req.user, ['bk.owner_admin_id', 'u.owner_admin_id']);
    const [rows] = await pool.query(
      `SELECT DATE_FORMAT(b.borrow_date, '%Y-%m') AS month,
              COUNT(*) AS borrow_count
       FROM borrowings b
       JOIN users u ON u.id = b.user_id
       JOIN book_copies bc ON bc.id = b.copy_id
       JOIN books bk ON bk.id = bc.book_id
       WHERE b.borrow_date >= DATE_SUB(CURDATE(), INTERVAL 12 MONTH)
         ${ownerFilter.clause ? `AND ${ownerFilter.clause}` : ''}
       GROUP BY DATE_FORMAT(b.borrow_date, '%Y-%m')
       ORDER BY month ASC`
      , ownerFilter.params
    );
    res.json({ success: true, data: rows });
  } catch (err) {
    console.error('Monthly trends error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// Detailed users report
exports.userReport = async (req, res) => {
  try {
    const ownerScope = adminOwnerScope(req.user, 'owner_admin_id');
    const [rows] = await pool.query(
      `SELECT role, status, COUNT(*) AS count
       FROM users ${ownerScope.clause ? `WHERE ${ownerScope.clause}` : ''}
       GROUP BY role, status ORDER BY role`,
      ownerScope.params
    );
    // Reshape
    const result = {};
    rows.forEach(r => {
      if (!result[r.role]) result[r.role] = {};
      result[r.role][r.status] = r.count;
    });
    res.json({ success: true, data: result });
  } catch (err) {
    console.error('User report error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// Fines report aggregation by month
exports.fineReport = async (req, res) => {
  try {
    const ownerFilter = adminOwnerFilters(req.user, ['bk.owner_admin_id', 'u.owner_admin_id']);
    const [byStatus] = await pool.query(
      `SELECT f.status, COUNT(*) AS count, COALESCE(SUM(f.amount),0) AS total
       FROM fines f
       LEFT JOIN users u ON u.id = f.user_id
       LEFT JOIN borrowings b ON b.id = f.borrowing_id
       LEFT JOIN book_copies bc ON bc.id = b.copy_id
       LEFT JOIN books bk ON bk.id = bc.book_id
       ${ownerFilter.clause ? `WHERE ${ownerFilter.clause}` : ''}
       GROUP BY f.status`,
      ownerFilter.params
    );

    const [byMethod] = await pool.query(
      `SELECT p.method, COUNT(*) AS count, COALESCE(SUM(p.amount),0) AS total
       FROM payments p
       LEFT JOIN fines f ON f.id = p.fine_id
       LEFT JOIN users u ON u.id = p.user_id
       LEFT JOIN borrowings b ON b.id = f.borrowing_id
       LEFT JOIN book_copies bc ON bc.id = b.copy_id
       LEFT JOIN books bk ON bk.id = bc.book_id
       ${ownerFilter.clause ? `WHERE ${ownerFilter.clause}` : ''}
       GROUP BY p.method`,
      ownerFilter.params
    );

    res.json({ success: true, data: { byStatus, byMethod } });
  } catch (err) {
    console.error('Fine report error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// Audit logs
exports.auditLogs = async (req, res) => {
  try {
    const { limit = 50 } = req.query;
    const ownerScope = adminOwnerScope(req.user, 'al.user_id');
    const [rows] = await pool.query(
      `SELECT al.*, u.email, u.customer_id
       FROM audit_logs al LEFT JOIN users u ON u.id = al.user_id
       ${ownerScope.clause ? `WHERE ${ownerScope.clause}` : ''}
       ORDER BY al.created_at DESC LIMIT ?`,
      [...ownerScope.params, parseInt(limit)]
    );
    res.json({ success: true, data: rows });
  } catch (err) {
    console.error('Audit logs error:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};
