# Hope Haven Library Database Structure

## Scope and compatibility

The canonical fresh-install schema is [`database/hope_haven_library_rebuilt.sql`](./database/hope_haven_library_rebuilt.sql). It targets `hope_haven_library`, uses InnoDB and `utf8mb4`, and consolidates the schema changes represented by the application and `database/migrations/`.

The application uses Node.js, Express, `mysql2/promise`, and MySQL-compatible SQL. The preserved live dump identifies MariaDB 10.4.32; use that version or a compatible MySQL/MariaDB release. Backend credentials are read from `backend/.env`, not from the frontend.

## Tables

| Table | Purpose and important columns |
|---|---|
| `roles` | Role catalog (`name`, `description`). `name` is unique. The backend authorizes using the role on `users`; there is no separate permission/ACL table. |
| `users` | Student, teacher, guest, and librarian accounts; includes bcrypt `password`, `role`, `customer_id`, `profile_image`, status/block fields, first-login password flag, and current education IDs. Email and customer ID are unique. |
| `educational_categories` | Secondary or vocational pathway definitions. |
| `secondary_classes` | Classes such as S1–S6, linked to an educational category. |
| `academic_combinations` | Secondary combinations linked to a class. |
| `vocational_levels` | TVET levels linked to a vocational category. |
| `vocational_programs` | Programs linked to a vocational level. |
| `student_educational_assignment` | One current structured assignment per user. The user table also carries the current assignment fields because current endpoints use both representations. |
| `languages` | Managed language list for books; name and optional code are unique. |
| `shelf_locations` | Managed shelf names/codes; both are unique. |
| `categories` | Managed library catalog categories; name and code are unique. |
| `subjects` | Managed subjects, grouped by category and level; category/name/level is unique. |
| `books` | Bibliographic title records, including ISBN, publisher/year, language, category/subject labels, shelf, cover, copy counts, and official `price`. The backend compensation rules use `price` plus configured percentages. Legacy charge columns are retained for compatibility; they are not the current calculation source. |
| `book_copies` | One physical record per copy. `copy_code` is unique; status, initial/current condition, and initial damage details are stored here. |
| `barcode_sequences` | Transaction-safe counters keyed by barcode prefix. |
| `customer_cards` | User QR/customer cards; `card_number` is unique. |
| `borrowings` | Each loan/request points to a user and physical copy; contains issue/due/return dates, status, issue condition, agreed loan days, and education snapshots. |
| `returns` | Return facts link to the borrowing, user, book, and copy; stores overdue/fine amounts and the condition recorded at return. |
| `copy_condition_history` | Append-only assessments and condition changes for physical copies, with actor and timestamp. |
| `fines` | Overdue/damage/loss liabilities, with amount, type, status, and optional borrowing. A unique `(borrowing_id, fine_type)` prevents duplicate charges for the same loan/type. |
| `payments` | Payments associated with a user and optionally a fine, with method, reference, status, date, and recording staff member. |
| `ebooks` | Digital catalog metadata, file path/size/format, access mode/protection, and uploader. The ebook files themselves are on disk, not stored in MySQL. |
| `bookmarks` | User's e-reader page and note for an ebook. |
| `retired_books` | Retirement history for a book/copy, including reason, actor, notes, and date. |
| `audit_logs` | Application audit events with actor, entity, details, IP, and timestamp. |
| `notifications` | In-app notifications, read/bookmark state, optional fine association, and generated deduplication key. |
| `messages` | User-to-user messages, read state, and independent sender/recipient deletion flags. |
| `account_requests` | Public requests for student, teacher, or guest accounts and librarian review status. |
| `email_delivery_logs` | Outcome log used by `backend/utils/emailService.js` for notification emails. It is not an email-verification-token store. |

## Relationships and constraints

- `users.role_id` references `roles`; deleting a role leaves accounts intact and clears the optional role ID.
- Educational categories own secondary classes/vocational levels; classes own combinations; levels own programs. User and assignment rows reference the selected pathway/class/combination/level/program.
- Books may reference a managed language and shelf. A book owns physical copies; each copy has a unique barcode/code independent of the book's bibliographic ISBN.
- A borrowing references exactly one user and one physical copy. A return references its borrowing and repeats user/book/copy IDs for the application's return and reporting queries.
- Fines reference users and optionally borrowings; payments reference users and optionally fines. Notifications can optionally reference fines.
- Ebooks own bookmarks. Users own cards, messages, notifications, loans, payments, bookmarks, and audit events through the declared foreign keys.
- The database indexes fields used for lookups and reports (roles/status, book title/category/subject, copy status, loan status/due date, fine status, and notification/message ownership).
- Reference data is limited to roles, the pathways/classes/combinations/TVET examples, languages, categories/subjects, and a default shelf. The rebuild script does not add demo accounts or sample books.

## Business rules implemented outside the schema

- The backend hashes passwords and enforces role checks. A password hash is preserved during migration; plaintext passwords must never be imported.
- The backend applies a 30-active-copy limit to students, teachers, and guests; librarians are not borrowers. Loan periods default to 14 days and are bounded by the backend rules.
- The copy's condition is distinct from the user's profile. Returns must update the copy/condition history, not profile fields.
- Compensation is calculated from the stored official book price and backend-configured percentages. Missing/invalid price does not produce an invented charge.
- `books.total_copies` and `books.available_copies` are denormalized and refreshed from physical-copy rows after legacy data migration.

## Source features that do not have historical tables

- The current transfer flow changes a student's current education assignment; the source has no academic-year or transfer-history table. Borrowings can retain pathway/level snapshots, but they are not a complete transfer log.
- There is no separate `STAFF` role in the current role set; staff behavior is represented by librarian/teacher roles.
- Account-request email verification is not persisted or independently validated by the backend in the current code. The request endpoint accepts a client-supplied `email_verified` flag. `email_delivery_logs` records notification-email delivery, not verification.
- E-book, cover, profile, and QR image files are outside the SQL dump. Their paths may migrate, but the corresponding files need their own backup/restore.

These are source-code limitations, not missing SQL tables to invent. They are called out so a schema import is not mistaken for implementing those behaviors or recovering their history.
