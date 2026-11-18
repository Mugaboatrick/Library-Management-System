// Role-aware library context service for the Hope Haven Library Assistant.
// It gathers only the data needed for authorized assistance and keeps the
// caller-supplied role out of the authorization decision.

const { pool } = require('../config/db');
const BRAND = require('../config/branding');
const { isLibraryAdminRole } = require('../utils/userRoles');

const BOOK_CONTEXT_LIMIT = 8;
const EBOOK_CONTEXT_LIMIT = 6;
const LOAN_CONTEXT_LIMIT = 8;

const normalizeText = (value) => String(value ?? '').trim();
const normalizeUpper = (value) => String(value ?? '').trim().toUpperCase();

const getCatalogSummary = async () => {
  const [rows] = await pool.query(
    `SELECT COUNT(DISTINCT b.id) AS title_count,
            COUNT(DISTINCT CASE WHEN bc.status = 'AVAILABLE' THEN b.id END) AS available_title_count,
            COUNT(bc.id) AS copy_count,
            COUNT(CASE WHEN bc.status = 'AVAILABLE' THEN 1 END) AS available_copy_count,
            COUNT(CASE WHEN bc.status = 'BORROWED' THEN 1 END) AS borrowed_copy_count
     FROM books b
     LEFT JOIN book_copies bc ON bc.book_id = b.id AND bc.status != 'RETIRED'`
  );
  const summary = rows[0] || {};
  return {
    title_count: Number(summary.title_count || 0),
    available_title_count: Number(summary.available_title_count || 0),
    copy_count: Number(summary.copy_count || 0),
    available_copy_count: Number(summary.available_copy_count || 0),
    borrowed_copy_count: Number(summary.borrowed_copy_count || 0),
  };
};

const lookupAssistantData = async (user, message) => {
  const role = normalizeUpper(user?.role);
  const text = normalizeText(message);
  const codeMatch = text.match(/\b[A-Z]{1,10}[-_]?\d{3,}\b/i);
  const code = codeMatch?.[0] || null;
  const accountQuestion = /\b(account|member|borrower|student|teacher|customer|card|konti|umunyeshuri|mwarimu)\b/i.test(text)
    && /\b(status|active|blocked|account|konti|borrow|loan|eligib|bihari)\b/i.test(text);
  const currentUserQuestion = /\b(my account|my profile|my status|konti yanjye|status yanjye)\b/i.test(text);

  if (accountQuestion || currentUserQuestion) {
    let rows;
    if (isLibraryAdminRole(role)) {
      if (!code) {
        return { type: 'account', found: false, record: null, requiresIdentifier: true };
      }
      [rows] = await pool.query(
        `SELECT customer_id, first_name, last_name, role, status
         FROM users
         WHERE customer_id = ? OR physical_card_no = ?
         LIMIT 1`,
        [code, code]
      );
    } else if (currentUserQuestion && user?.id) {
      [rows] = await pool.query(
        'SELECT customer_id, role, status FROM users WHERE id = ? LIMIT 1',
        [user.id]
      );
    } else {
      return { type: 'account', found: false, record: null, authorized: false };
    }

    return {
      type: 'account',
      found: rows.length > 0,
      record: rows[0] || null,
      authorized: isLibraryAdminRole(role) || currentUserQuestion,
    };
  }

  if (code && /\b(copy|barcode|book|available|borrow|status|scan|igitabo|kopi)\b/i.test(text)) {
    const librarianLookup = isLibraryAdminRole(role);
    const query = librarianLookup
      ? `SELECT bc.copy_code, bc.status AS copy_status, bc.current_condition,
                bk.title AS book_title, bk.author,
                (SELECT br.status
                   FROM borrowings br
                  WHERE br.copy_id = bc.id
                    AND br.status IN ('REQUESTED', 'BORROWED', 'OVERDUE')
                  ORDER BY br.id DESC LIMIT 1) AS borrowing_status,
                (SELECT br.due_date
                   FROM borrowings br
                  WHERE br.copy_id = bc.id
                    AND br.status IN ('BORROWED', 'OVERDUE')
                  ORDER BY br.id DESC LIMIT 1) AS due_date
           FROM book_copies bc
           JOIN books bk ON bk.id = bc.book_id
          WHERE bc.copy_code = ?
             OR bc.barcode_payload = ?
          LIMIT 1`
      : `SELECT bc.copy_code, bc.status AS copy_status,
                bk.title AS book_title, bk.author
           FROM book_copies bc
           JOIN books bk ON bk.id = bc.book_id
          WHERE bc.copy_code = ?
             OR bc.barcode_payload = ?
          LIMIT 1`;
    const [rows] = await pool.query(query, [code, code]);
    const record = rows[0] || null;
    if (!librarianLookup && record) {
      return {
        type: 'copy',
        found: true,
        record: {
          copy_code: record.copy_code,
          copy_status: record.copy_status,
          book_title: record.book_title,
          author: record.author,
        },
      };
    }
    return { type: 'copy', found: Boolean(record), record };
  }

  const quotedTitle = text.match(/["']([^"']{2,})["']/);
  if (quotedTitle && /\b(book|title|author|isbn|available|shelf|igitabo)\b/i.test(text)) {
    const term = `%${quotedTitle[1].trim()}%`;
    const [rows] = await pool.query(
      `SELECT title, author, isbn, category, subject, shelf_location,
              total_copies, available_copies
         FROM books
        WHERE title LIKE ? OR author LIKE ? OR isbn = ?
        ORDER BY title
        LIMIT 5`,
      [term, term, quotedTitle[1].trim()]
    );
    return { type: 'books', found: rows.length > 0, records: rows };
  }

  return null;
};

const findEducationalCategory = async (name) => {
  const rows = await pool.query(
    `SELECT id, name, pathway, description FROM educational_categories WHERE name = ? LIMIT 1`,
    [normalizeText(name)]
  );
  const category = rows[0][0];
  if (!category) return null;

  if (category.pathway === 'SECONDARY') {
    const classRows = await pool.query(
      `SELECT id, name, educational_category_id FROM secondary_classes WHERE educational_category_id = ? ORDER BY id LIMIT 1`,
      [category.id]
    );
    const educationalClass = classRows[0][0];
    return {
      ...category,
      educational_class: educationalClass,
    };
  }

  if (category.pathway === 'VOCATIONAL') {
    const levelRows = await pool.query(
      `SELECT id, name, educational_category_id FROM vocational_levels WHERE educational_category_id = ? ORDER BY id LIMIT 1`,
      [category.id]
    );
    const vocationalLevel = levelRows[0][0];
    const programRows = await pool.query(
      `SELECT id, name, vocational_level_id FROM vocational_programs WHERE vocational_level_id = ? ORDER BY id LIMIT 1`,
      [vocationalLevel?.id].filter(Boolean)
    );
    const program = programRows[0][0];
    return {
      ...category,
      vocational_level: vocationalLevel,
      vocational_program: program,
    };
  }

  return category;
};

const getAssistantContext = async (user) => {
  const role = normalizeUpper(user?.role);
  const context = {
    user: {
      first_name: user?.first_name,
      last_name: user?.last_name,
      role: role || 'STUDENT',
    },
    permissions: {
      can_borrow: ['STUDENT', 'TEACHER'].includes(role),
      can_view_own_loans: ['STUDENT', 'TEACHER', 'GUEST'].includes(role),
      can_manage_books: isLibraryAdminRole(role),
      can_manage_users: isLibraryAdminRole(role),
      can_view_reports: isLibraryAdminRole(role),
      can_view_all_borrowings: isLibraryAdminRole(role),
      can_read_all_ebooks: isLibraryAdminRole(role),
    },
    books: [],
    ebooks: [],
    loans: [],
    education: [],
    reports: {},
    system: {
      assistant_name: BRAND.assistantName,
      purpose: `${BRAND.name} — ${BRAND.description}`,
      languages: ['English', 'Kinyarwanda'],
      generated_at: new Date().toISOString(),
    },
  };

  const bookQuery = `
    SELECT b.id, b.title, b.author, b.category, b.subject, b.publisher,
           b.isbn, b.publish_year, b.grade_level, b.price,
           b.shelf_location, b.shelf_location_id, b.total_copies,
           b.available_copies
    FROM books b
    ORDER BY b.id DESC
    LIMIT ?
  `;
  const bookRows = await pool.query(bookQuery, [BOOK_CONTEXT_LIMIT]);
  context.books = bookRows[0].map((row) => ({
    id: row.id,
    title: row.title,
    author: row.author,
    category: row.category,
    subject: row.subject,
    publisher: row.publisher,
    isbn: row.isbn,
    publication_year: row.publish_year,
    grade_level: row.grade_level,
    format: 'PHYSICAL',
    price: row.price,
    shelf_location: row.shelf_location,
    status: Number(row.available_copies || 0) > 0 ? 'AVAILABLE' : 'BORROWED',
    total_copies: Number(row.total_copies || 0),
    available_copies: Number(row.available_copies || 0),
    borrowed_copies: Math.max(0, Number(row.total_copies || 0) - Number(row.available_copies || 0)),
  }));

  const ebookQuery = `
    SELECT id, title, author, subject, section, grade_level, isbn,
           publish_year, format, access_mode, status
    FROM ebooks
    WHERE status = 'ACTIVE'
    ORDER BY id DESC
    LIMIT ?
  `;
  const ebookRows = await pool.query(ebookQuery, [EBOOK_CONTEXT_LIMIT]);
  context.ebooks = ebookRows[0].map((row) => ({
    id: row.id,
    title: row.title,
    author: row.author,
    subject: row.subject,
    section: row.section,
    grade_level: row.grade_level,
    isbn: row.isbn,
    publication_year: row.publish_year,
    format: row.format,
    access_mode: row.access_mode,
    status: row.status,
  }));

  if (context.permissions.can_view_own_loans) {
    if (isLibraryAdminRole(role)) {
      const loanRows = await pool.query(
        `SELECT b.id AS borrowing_id, b.copy_id, b.user_id,
                b.status, b.due_date, b.returned_date, b.loan_days,
                bk.title AS book_title
         FROM borrowings b
         LEFT JOIN book_copies bc ON bc.id = b.copy_id
         LEFT JOIN books bk ON bk.id = bc.book_id
         WHERE b.status IN ('ACTIVE','OVERDUE','RETURNED','LOST','SEVERELY_DAMAGED','REQUESTED')
         ORDER BY b.id DESC
         LIMIT ?`,
        [LOAN_CONTEXT_LIMIT]
      );
      context.loans = loanRows[0].map((row) => ({
        borrowing_id: row.borrowing_id,
        copy_id: row.copy_id,
        user_id: row.user_id,
        status: row.status,
        due_date: row.due_date,
        returned_date: row.returned_date,
        loan_days: Number(row.loan_days || 0),
        book_title: row.book_title || 'Untitled book',
      }));
    } else if (user?.id) {
      const loanRows = await pool.query(
        `SELECT b.id AS borrowing_id, b.copy_id, b.user_id,
                b.status, b.due_date, b.returned_date, b.loan_days,
                bk.title AS book_title
         FROM borrowings b
         LEFT JOIN book_copies bc ON bc.id = b.copy_id
         LEFT JOIN books bk ON bk.id = bc.book_id
         WHERE b.user_id = ?
         ORDER BY b.id DESC
         LIMIT ?`,
        [user.id, LOAN_CONTEXT_LIMIT]
      );
      context.loans = loanRows[0].map((row) => ({
        borrowing_id: row.borrowing_id,
        copy_id: row.copy_id,
        user_id: row.user_id,
        status: row.status,
        due_date: row.due_date,
        returned_date: row.returned_date,
        loan_days: Number(row.loan_days || 0),
        book_title: row.book_title || 'Untitled book',
      }));
    }
  }

  if (context.permissions.can_manage_books) {
    const educationRows = await pool.query(
      `SELECT id, name, pathway FROM educational_categories ORDER BY id LIMIT 20`
    );
    context.education = educationRows[0].map((row) => ({
      id: row.id,
      name: row.name,
      pathway: row.pathway,
    }));
  }

  if (context.permissions.can_view_reports) {
    const reportRows = await pool.query(
      `SELECT status, COUNT(*) AS total FROM borrowings WHERE status IN ('ACTIVE','OVERDUE') GROUP BY status`
    );
    context.reports = {
      active_or_overdue_by_status: reportRows[0],
      generated_at: new Date().toISOString(),
    };
  }

  return context;
};

module.exports = {
  getAssistantContext,
  getCatalogSummary,
  lookupAssistantData,
  findEducationalCategory,
  BOOK_CONTEXT_LIMIT,
  EBOOK_CONTEXT_LIMIT,
  LOAN_CONTEXT_LIMIT,
};
