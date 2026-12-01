# Hope Haven Library database structure

## Scope and implementation basis

The canonical fresh-install schema is [`hope_haven_library_rebuilt.sql`](./hope_haven_library_rebuilt.sql). It targets the `hope_haven_library` database, uses InnoDB and `utf8mb4`, and creates the reference rows needed by the running application without creating demo accounts or sample books.

The schema was compared with the current Node.js/Express backend, its `mysql2` SQL queries, route/controller modules, the React frontend API services, the existing schema, and the migrations under `database/migrations/`. The backend connects through `backend/config/db.js`; `DB_NAME` defaults to `hope_haven_library`. The frontend calls the backend API and does not connect to MySQL directly.

The schema includes the application tables listed below:

| Table | Purpose and important data | Relationships and constraints |
|---|---|---|
| `roles` | Built-in roles `SUPER_ADMIN`, `SECONDARY_ADMIN`, `TVET_ADMIN`, legacy `LIBRARIAN`, `STUDENT`, `TEACHER`, and `GUEST`; future configured roles may be added. | `name` is unique; `is_admin` and `responsibility` describe administrator roles; user accounts reference a role by `role_id`. |
| `educational_categories` | Educational pathways, such as secondary or vocational. | Parent of secondary classes and vocational levels; categories may have no classes. |
| `secondary_classes` | Administrator-registered secondary class names. | Belongs to an educational category; class name is unique within that category. |
| `academic_combinations` | Subject combinations associated with secondary classes. | Belongs to a secondary class; combination name is unique within that class. |
| `vocational_levels` | Vocational levels within a pathway. | Belongs to an educational category; level name is unique. |
| `vocational_programs` | Programs offered at vocational levels. | Belongs to a vocational level; program name is unique within that level. |
| `users` | Member and administrator accounts, password hashes, status, card identifiers and current educational assignment fields. | `role` stores the configured role name and `role_id` is a required foreign key. Database triggers keep the two role columns synchronized; passwords are application-generated hashes. |
| `admin_permissions` | Compatibility table retained from the initial administrator migration. | Not read or written by current authorization; effective permissions are inherited from roles. |
| `admin_password_tokens` | Hashed, one-time administrator invitation and password-reset tokens with expiry, use, and revocation timestamps. | References the administrator and the issuing account; raw tokens are emailed or returned only to an authorized Super Admin when creating a link. |
| `student_educational_assignment` | Current structured student assignment to a pathway and its class/combination or level/program. | One row per user; references the user and the applicable education records. The API also mirrors current assignment fields on `users` for existing account and reporting flows. |
| `languages` | Managed language options for book records. | Unique name and optional unique code. |
| `shelf_locations` | Managed physical shelf locations. | Unique name and code; books may reference a location. |
| `categories` | Managed library catalog categories. | Unique category name and code. |
| `subjects` | Subjects within a catalog category, optionally assigned to S1-S6. | References `categories`; `level` is nullable for Unclassified subjects (not linked to the education-class tables). Existing level assignments are preserved. |
| `books` | Bibliographic title-level metadata, optional ISBN, official replacement price and compensation values, language and shelf references, and catalog copy counters. | `price` is a non-negative `DECIMAL(10,2)`; `currency_code` identifies its currency. New prices default to USD. Optional references to `languages` and `shelf_locations`. |
| `book_copies` | Individual physical copy inventory, status, barcode payload and condition. | Each copy has a unique `copy_code` and references one book. This is the physical-copy identity used by borrowing workflows. |
| `barcode_sequences` | Atomic high-water allocator for each barcode prefix. | `prefix` is the primary key; saves reserve suffix ranges in one operation, while previews do not consume suffixes. The three-digit `000` suffix is reserved last. |
| `customer_cards` | Customer QR/card records and lifecycle status. | Unique card number; references one user. |
| `borrowings` | Requests and active/completed loans for a specific user and physical copy, with dates and issue-condition/education snapshots. | References one user and one `book_copies` row. |
| `returns` | Return facts, including return-time condition, overdue days, fine amount and handler. | References the borrowing, user, book, copy and optional handling user. |
| `copy_condition_history` | Append-only assessments and repair/condition changes for individual copies. | References a copy and optional user who recorded the change. |
| `fines` | Overdue and compensation charges, their amounts, currency, status and associated loan. | Overdue charges remain RWF; compensation charges use the book price currency. References the user and optionally a borrowing. `(borrowing_id, fine_type)` is unique to prevent duplicate per-loan charges. |
| `payments` | Payments recorded against users and fines. | References the user, optional fine and optional recording user. |
| `ebooks` | E-book metadata, file path/format, category/subject, access mode and upload status. | Optional uploader reference. The actual ebook file is stored outside MySQL. |
| `bookmarks` | Reader page/note bookmarks for an ebook. | References one user and one ebook. |
| `retired_books` | Retirement history for a book or copy, including reason and operator. | Optional references to a book, copy and user. |
| `audit_logs` | Administrative and application audit events. | Optional user reference; indexed by user, entity and date. |
| `notifications` | In-app notifications, read/bookmarked state and optional fine association. | References a user and optional fine. A generated `dedupe_key` has a unique index to make deduplicated notices enforceable. |
| `messages` | User-to-user messages, read state and per-party deletion flags. | References sender and recipient users. |
| `dear_book_club_memberships` | Existing student accounts' Reading, Writing, Chess and Scrabble club participation, including completed and transferred history and an optional saved favorite genre. | References the student with `ON DELETE RESTRICT`; records transfer lineage and librarian actors. A generated unique key permits at most one active enrollment per student/category while retaining archived records. `favorite_genre` is nullable so existing rows keep their data. |
| `account_requests` | Account applications and their review status. | Indexed by status and email; it is not an email-verification-token store. |
| `email_delivery_logs` | Outcome and error summary for optional notification email delivery. | Optional user/notification identifiers are logged without requiring delivery to succeed. |

## Key relationships

```text
roles ──< users >── educational_categories
                   ├── secondary_classes ──< academic_combinations
                   └── vocational_levels ──< vocational_programs

categories ──< subjects
languages ──< books >── shelf_locations
                    └──< book_copies ──< borrowings >── users
                                      ├──< returns
                                      ├──< copy_condition_history
                                      └──< retired_books

borrowings ──< fines ──< payments
users ──< customer_cards, borrowings, returns, fines, payments,
          ebooks (uploaders), bookmarks, notifications, messages,
          audit_logs, and email_delivery_logs

users ──< dear_book_club_memberships ──< dear_book_club_memberships
          (student and librarian actor references) (transfer lineage)
```

`ON DELETE` behavior is defined in the SQL constraints. For example, deleting a user cascades to user-owned operational rows such as cards and messages, while audit/user references and some historical associations are nullable and use `SET NULL`. Deleting a book cascades to its copies; existing copy/loan foreign keys then govern what may be removed. Prefer the application's retire/block workflows over deleting records when history must be retained.

## Application rules represented in storage

- Every physical copy is a `book_copies` row. Its `copy_code` is unique; barcode payloads encode the copy identity. `books.total_copies` and `available_copies` are title-level counters, not copy identity.
- Automatic copy codes use `HHR + category code + author surname initials + three digits`. Previews are non-reserving; the backend allocates and returns authoritative codes as part of the transactional copy save.
- Borrowings reference `copy_id`, not only a title, so a return can address the same physical copy that was issued.
- Copy condition is stored on the copy, with issue/return snapshots and a condition-history table. Unknown condition is `NULL`, not implicitly `GOOD`.
- Official book value and charge fields are on `books`; backend compensation logic reads these values rather than trusting a client-supplied amount. Percentage and overdue rules are configured by backend environment variables and code, not by extra invented database tables.
- The database role name and role foreign key are kept in sync. Backend authentication rechecks that assignment from the database on every protected request; the JWT's role claim and browser storage do not grant permissions.
- DEAR Book Club categories are a fixed enum (`READING`, `WRITING`, `CHESS`, `SCRABBLE`), not user-managed catalog categories. Memberships link to existing `STUDENT` user IDs; profile details are joined when displayed and are not copied into membership rows, except for the optional `favorite_genre` saved on the membership itself.
- Membership status is `ACTIVE`, `COMPLETED`, or `TRANSFERRED`. Completion and transfer dates are retained on the original membership. A category transfer archives the original row and creates a new active destination row linked to it. Removing an erroneous membership never deletes the student account and is audited.
- `SUPER_ADMIN` has system-wide library access and exclusive access to administrator-management endpoints. `SECONDARY_ADMIN` and `TVET_ADMIN` are distinct configured roles; their responsibility-scoped library operations are not yet enabled. The legacy `LIBRARIAN` role retains existing library-management access but cannot use administrator management.
- Administrator access is role-based; individual per-user permission overrides are not used. Backend route middleware enforces role checks; see [ROLE_PERMISSIONS.md](./ROLE_PERMISSIONS.md).
- The database stores password hashes generated by the backend. The schema contains no plaintext-password field or demo credentials.
- Category/subject, language, shelf, and education dropdowns are backed by managed tables.
- E-book records store metadata and file paths; the SQL dump alone cannot restore the referenced files.
- The backend allows 30 active loans for each of STUDENT, TEACHER and GUEST; administrator and unknown roles have a limit of zero. The default loan period is 14 days, with backend validation from 1 to 365 days.
- The overdue-rate default is 100 RWF per calendar day and the default account block threshold is 5,000 RWF. The current condition policy charges 50% of the official book value for DAMAGED and 100% for LOST; FAIR and NEEDS_REPAIR do not create compensation charges. These values/rules come from backend configuration and `fineUtils.js`, not independent database records.

## Comparison with the preserved SQL and migrations

The previous application schema already contained the core account, catalog, physical-copy, loan/return, fine/payment, e-book, bookmark, card, notification/message, category/subject, language, audit and account-request structures. The rebuild retains the application table names and adds the structures required by current controllers and migrations:

- Education pathways, secondary classes/combinations, vocational levels/programs and current student assignments.
- Managed shelf locations and the book-to-shelf relationship.
- Copy-condition history and condition/education snapshots used by newer circulation flows.
- The notification fine link/bookmark/deduplication fields and barcode sequence table.
- Email delivery logs, which the backend also attempts to create lazily.

The old `backend/database.sql` additionally creates/selects `phpmyadmin` and `test` databases and contains `pma__*` phpMyAdmin configuration tables. They are not library application data and are intentionally excluded from the rebuilt schema. Do not import that file wholesale. The rebuilt schema does not rename API-facing application tables.

The exact pre-existing `backend/database.sql` is preserved at `database/backups/20261105-141341/backend_database.sql.bak` (its SHA-256 matches the current dump). A separate MariaDB 10.4.32 live dump containing application records is preserved at `database/backups/20261105-141341/hope_haven_library_live.sql`. Neither file has been overwritten.

The preserved live dump contains these source snapshot row counts: 3 users, 3 books, 3 physical copies, 7 borrowings, 6 returns, 4 categories, 174 subjects, 3 customer cards, 2 ebooks, 4 messages, 12 notifications, 2 retired-book records, 829 audit-log records and 4 role rows. These are counts read from the backup, not recovered/imported target counts: no database was imported or changed during this task.

`database/migrate_live_to_rebuilt.sql` is the mapping for data from that legacy live dump. It preserves compatible IDs/records and intentionally leaves values `NULL` or unassigned where the source had no corresponding data: book ISBN/barcode/official price/compensation fields, ebook publication year, copy-condition assessments, return-condition extensions and education snapshots. It preserves the legacy `class_name` text but cannot infer structured pathway assignments. It also recomputes title copy counters from the migrated physical-copy rows. New notification fine links are `NULL` and their new bookmark flag is initialized to false because those fields did not exist in the source. It does not import historical email delivery logs or invent student assignments.

For an existing installation, apply `database/migrations/2026-11-13_book_currency.sql` before deploying the currency-aware application. It assigns existing book prices and fines the explicit code `RWF`, then changes the default for newly entered book prices to `USD`; it does not convert or rewrite any amount. New price-based compensation is recorded in the source book's currency, while overdue fines remain RWF. Fresh databases receive the corresponding defaults from `database/schema.sql`.

## Scope gaps found in source code

- The bulk student-transfer workflow changes the current education assignment and records activity; there is no academic-year entity or year-by-year enrollment/transfer history model in the current API/schema. The rebuild does not invent one.
- Account requests are present, but the inspected application has no email-verification-token table or verification endpoint. `email_delivery_logs` records notification-email delivery, not verification state.
- The current data model has no separate `STAFF` account entity; account role names in the backend are `LIBRARIAN`, `STUDENT`, `TEACHER` and `GUEST`.
- These are application-scope gaps, not missing SQL tables required by an existing API call. Implementing them would require a separate product/API change.
