# Hope Haven Library database setup

## Safety first

- Never import the legacy dump into the live `hope_haven_library` database. It contains `DROP TABLE IF EXISTS` statements.
- Do not drop or overwrite an existing database to make setup work. The rebuild script uses plain `CREATE DATABASE` and fails if `hope_haven_library` already exists.
- Keep the original SQL files unchanged. The repository already preserves the original backend dump and a separate data-bearing MariaDB dump under `database/backups/20261105-141341/`.
- The legacy-to-new data migration is a one-time migration for an empty target. Do not rerun it after successful inserts.
- Back up uploaded ebook, cover, profile and QR files separately. SQL stores paths and metadata, not those files.

## Prerequisites

- Node.js and npm for the application.
- MariaDB 10.4.32 matches the server version recorded in the preserved live dump. Use a MySQL/MariaDB version supporting InnoDB, `utf8mb4`, JSON functions and stored generated columns for `notifications.dedupe_key`.
- The MySQL command-line client (`mysql`) in `PATH`, or a database GUI that can import the same SQL files.
- MySQL credentials with permission to create the target database and tables.

The SQL and CLI examples below use `cmd.exe` redirection. If using PowerShell, run those commands from Command Prompt or use a GUI import; PowerShell does not support the same `< file.sql` syntax.

## Fresh empty installation

Use this path only when there is no existing `hope_haven_library` database to preserve:

1. From the repository root, run `setup-database.bat`, or in Command Prompt run:

   ```bat
   mysql -u root -p < database\schema.sql
   ```

   The command creates `hope_haven_library`, its 29 tables and reference data. It intentionally fails rather than modifying a database with that name.
2. Confirm the schema:

   ```bat
   mysql -u root -p -e "SHOW TABLES FROM hope_haven_library;"
   ```

3. Configure `backend\.env` (do not put credentials in frontend files):

   ```env
   DB_HOST=localhost
   DB_PORT=3306
   DB_USER=your_database_user
   DB_PASSWORD=your_database_password
   DB_NAME=hope_haven_library
   ```

   `backend/config/db.js` already defaults `DB_NAME` to `hope_haven_library`; explicitly setting it in `.env` makes the deployment configuration clear. Keep `JWT_SECRET` and optional SMTP settings in the backend environment as well.
4. Start the API and frontend from separate terminals:

   ```bat
   cd backend
   npm start
   ```

   ```bat
   cd frontend
   npm run dev
   ```

5. Create the first librarian with the one-time backend bootstrap command below. It refuses to run once any librarian exists, validates the account details, hashes the password, and writes an audit event. It does not create a default or demo password.

   From PowerShell, after setting the non-password values, securely prompt for the password and run the command:

   ```powershell
   $env:BOOTSTRAP_ADMIN_FIRST_NAME = Read-Host "Librarian first name"
   $env:BOOTSTRAP_ADMIN_LAST_NAME = Read-Host "Librarian last name"
   $env:BOOTSTRAP_ADMIN_EMAIL = Read-Host "Librarian email"
   $securePassword = Read-Host "Librarian password" -AsSecureString
   $passwordPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePassword)
   try {
     $env:BOOTSTRAP_ADMIN_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($passwordPointer)
     npm --prefix backend run bootstrap:librarian
   } finally {
     Remove-Item Env:BOOTSTRAP_ADMIN_PASSWORD -ErrorAction SilentlyContinue
     Remove-Item Env:BOOTSTRAP_ADMIN_FIRST_NAME,Env:BOOTSTRAP_ADMIN_LAST_NAME,Env:BOOTSTRAP_ADMIN_EMAIL -ErrorAction SilentlyContinue
     [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($passwordPointer)
   }
   ```

   Run this command only after the database is configured and the schema is imported. Store the password in an approved password manager; do not put it in source control or frontend configuration.
6. Check `http://localhost:5000/api/health`, then sign in with the librarian account. The rebuilt SQL deliberately inserts no demo users or sample books.

## Repairing an existing installation with schema drift

Use this path when the application is already connected to `hope_haven_library` but API requests fail because its tables or columns do not match the base schema. It adds missing structures defined in `database/schema.sql`; it does not drop tables, delete rows, or replace existing columns. It also checks for orphaned references and duplicate values before adding constraints. Date-specific migrations in `database/migrations/` remain separate and must only be applied when the live schema is at the corresponding older version.

1. Make a fresh backup of the live database and verify that the backup file is non-empty. For example, from Command Prompt:

   ```bat
   mysqldump -u root -p hope_haven_library > database\backups\hope_haven_library-pre-reconcile.sql
   ```

   Choose a new backup filename for each run. Do not overwrite an existing backup.
2. Confirm `backend\.env` points to `DB_NAME=hope_haven_library`.
3. Preview the changes without applying them:

   ```bat
   npm --prefix backend run db:reconcile
   ```

   Review the full plan. The reconciler refuses any database name other than `hope_haven_library`.
4. Apply the reviewed plan:

   ```bat
   npm --prefix backend run db:reconcile -- --apply
   ```

   The operation is additive and idempotent. MariaDB/MySQL DDL is not transactional, so if a constraint check fails, the script stops and reports the error; keep the backup and rerun the dry run to review the remaining differences before continuing. Resolve any reported duplicate values or orphaned references deliberately rather than deleting records to make the migration pass.
5. Restart the backend and retest the affected API routes and workflows. A successful schema reconciliation alone does not establish that all application features work.

## Enforcing user-role relationships on an existing database

The legacy `users.role` column is the value used by application authorization, while the related `roles` table and `users.role_id` were previously optional and often left unpopulated. Before deploying the RBAC changes to an existing installation:

1. Make and verify a new database backup. Do not overwrite an existing backup.
2. Run this read-only preflight and review the result:

   ```bat
   mysql -u root -p hope_haven_library -e "SELECT u.id, u.customer_id, u.role FROM users u LEFT JOIN roles r ON r.name = UPPER(TRIM(u.role)) WHERE r.id IS NULL;"
   ```

   If any rows are returned, stop and resolve them deliberately with the librarian. Do not guess or automatically map an unknown role to `LIBRARIAN`.
3. Only when the preflight returns no rows, run `database\\migrations\\2026-11-09_enforce_user_roles.sql` against `hope_haven_library`.
4. Confirm the final verification query returns no mismatched role assignments.
5. Restart the backend. Before this migration is applied, authenticated requests can backfill a missing `role_id` only when the existing role string exactly corresponds to one of the four seeded role records. Unknown or conflicting role assignments are rejected.

Fresh installations should use the current `database\\schema.sql` and `database\\seed.sql`, which create the required role relationship and keep it synchronized for subsequent account changes.

## Completing administrator data ownership

The administrator ownership migrations add owner scoping to patrons, books and education structures. For an existing installation, also apply `database\\migrations\\2026-11-16_admin_configuration_ownership.sql` to scope catalog categories, languages and shelf locations:

1. Make a new database backup and verify that it is non-empty. Do not overwrite an existing backup.
2. Confirm that the live database is `hope_haven_library` and that the tables still have the expected legacy indexes (`categories.name`, `categories.code`, `uq_language_name`, `uq_language_code`, `uq_shelf_location_name`, and `uq_shelf_location_code`).
3. Apply the migration once:

   ```bat
   mysql -u root -p hope_haven_library < database\\migrations\\2026-11-16_admin_configuration_ownership.sql
   ```

The migration attributes historical categories only when a single administrator is recorded by a `CATEGORY_ADDED` audit event. Historical languages and shelf locations remain unassigned because their creator cannot be established from the available audit history. Unassigned records are returned by the migration for review and remain visible to the Super Admin, not to ordinary administrators. Do not assign them by inference from books that reference them.

Ordinary administrators are scoped server-side to their own `owner_admin_id` for management APIs, including configuration lookups and book/import references. The Super Admin remains global and receives creator identity fields in management lists. The unauthenticated public catalog intentionally remains global for approved public records.

## Unclassified catalog subjects

Subject levels continue to use the existing S1-S6 values. A subject without a specific level is stored with `subjects.level = NULL` and shown as `Unclassified`; no class or level row is created. New subject forms require an explicit S1-S6 or Unclassified selection, and editing an Unclassified subject keeps its `NULL` level unless the librarian changes it.

On an existing installation, make and verify a fresh database backup, then apply `database\\migrations\\2026-12-01_nullable_subject_level.sql` once. The migration only makes `subjects.level` nullable and changes its default to `NULL`; it does not update or delete existing subject assignments. Fresh installations should use the current `database\\schema.sql`.

## Linking e-books to education classes

Secondary classes are not generated when an education category is created. Add them explicitly from Members & Login → Educational Structure; a new secondary category starts with no classes. The education-structure migration does not seed secondary classes or academic combinations. Vocational levels remain a separate structure.

The Add/Edit E-Book forms use the selected Education Category ID to load its registered classes. Secondary categories load `secondary_classes`; vocational categories load their registered `vocational_levels` in the same Class field. The API filters each list by category ID and validates the category/class relationship when creating or updating an e-book.

On an existing installation, back up and verify the database, then apply `database\\migrations\\2026-11-30_ebook_education_class.sql` after the educational structure and education ownership migrations. The migration adds nullable e-book relationships to `educational_categories`, `secondary_classes`, and `vocational_levels`; existing e-books are preserved and remain unassigned because their legacy `grade_level` text is not reliable evidence of a specific category/class relationship.

## Enabling DEAR Book Club

The DEAR Book Club module uses the existing `users` table and does not create duplicate student accounts. It adds one membership-history table with four fixed categories. Existing installations must take and verify a database backup, then apply:

```bat
mysql -u root -p hope_haven_library < database\migrations\2026-11-09_dear_book_club.sql
mysql -u root -p hope_haven_library < database\migrations\2026-11-12_dear_club_favorite_genre.sql
```

The first migration creates `dear_book_club_memberships` with foreign keys, status/category constraints, transfer lineage, librarian actor references, and a unique active-membership key. The second adds the optional saved `favorite_genre` membership field; existing rows remain `NULL` and are shown as `Not specified` until a librarian records a genre. Neither migration inserts categories, sample genres, or modifies student profiles; the four club categories are predefined by the API. Fresh installs should use the updated `database\\schema.sql`.

Only authenticated `LIBRARIAN` accounts can use the `/api/dear-book-club` endpoints. The frontend management page is also protected by the librarian role guard; backend authorization remains authoritative.

## Recovering records from the preserved legacy dump

This procedure uses a separate staging database because the dump contains table-drop statements. It does not drop the source database or import the legacy dump into the target.

1. Confirm with the database administrator that neither `hope_haven_library_live` nor `hope_haven_library` contains data that must be retained. Do not continue if either name already exists and its contents have not been backed up and reviewed. Do not drop an existing database to free either name.
2. Make another verified copy of `database\backups\20261105-141341\hope_haven_library_live.sql` before importing. Keep the existing backup untouched.
3. Create an empty, isolated staging database with the same encoding:

   ```bat
   mysql -u root -p -e "CREATE DATABASE hope_haven_library_live CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci;"
   ```

4. The preserved MariaDB dump is UTF-16LE. Convert it to a temporary UTF-8 file (without changing the original), then import that file into staging only:

   ```powershell
   $sourceSql = 'database\backups\20261105-141341\hope_haven_library_live.sql'
   $utf8Sql = Join-Path $env:TEMP ('hope-haven-legacy-' + [guid]::NewGuid().ToString('N') + '.sql')
   $contents = Get-Content -LiteralPath $sourceSql -Raw
   [System.IO.File]::WriteAllText($utf8Sql, $contents, [System.Text.UTF8Encoding]::new($false))
   $import = 'mysql -u root -p hope_haven_library_live < "' + $utf8Sql + '"'
   cmd.exe /c $import
   if ($LASTEXITCODE -ne 0) { throw 'Legacy staging import failed; keep the temporary file for diagnosis.' }
   Remove-Item -LiteralPath $utf8Sql -Force
   ```

   The dump contains `DROP TABLE IF EXISTS` for its legacy tables. This is why step 3 must create a new, empty staging database and why the import must not target `hope_haven_library`. Do not import `backend\database.sql` wholesale; it also contains phpMyAdmin and `test` database sections.
5. Create the new target by running `setup-database.bat` or importing `database\schema.sql`. It will fail if the target already exists; stop and investigate rather than dropping it.
6. Run the migration exactly once:

   ```bat
   mysql -u root -p < database\migrate_live_to_rebuilt.sql
   ```

   The migration reads `hope_haven_library_live` and writes to `hope_haven_library`. It uses a transaction for its data copy and prints row counts for key migrated tables. If it reports an error, stop, preserve both databases and logs, and investigate before retrying.
7. Compare those counts to the source before connecting the application. Review the documented NULL/unassigned fields in [`DATABASE_STRUCTURE.md`](./DATABASE_STRUCTURE.md). The migration cannot recover information that the legacy dump did not contain.
8. Configure the backend to use only `DB_NAME=hope_haven_library`, start the application, and complete the smoke checks below. Keep the staging database and original SQL backup until recovery is verified and a new backup is safely stored.

If `hope_haven_library_live` already exists, do not import over it. The current migration file names that source database explicitly; an administrator must choose a new empty staging name and consistently update the qualified source references before running the migration.

## Configuration and operational notes

- Database access is server-side through `backend/config/db.js` and `mysql2`; do not expose credentials in `frontend/.env` or browser code.
- The backend uses a connection pool. Optional sizing is controlled with `DB_CONNECTION_LIMIT`.
- Backend behavior also reads settings such as `DAILY_FINE_RATE`, `FINE_BLOCK_THRESHOLD`, `OVERDUE_DAYS_THRESHOLD`, `DAMAGE_CHARGE_PERCENT` and `SEVERE_DAMAGE_CHARGE_PERCENT`. Consult `backend/utils/fineUtils.js` for defaults and exact charge logic; do not infer rates from the database schema.
- `database/seed.sql` is a legacy/demo seed script containing demo users and sample books. It is not part of the rebuilt SQL and must not be run against a recovered production database.
- Existing one-off evolution files are in `database/migrations/`. Apply those only to databases at the matching older schema level; do not replay them on the complete rebuild.
- Back up the database with a database-native dump tool before future migrations. Keep a separate backup of the backend uploads directory.

## Librarian Dashboard Sidebar preferences

The Dashboard's Quick Access Sidebar selections are stored per librarian in `user_sidebar_preferences`. On an existing installation, back up and verify the database, then apply `database\migrations\2026-11-10_librarian_sidebar_preferences.sql`. The migration creates one empty preference row structure and does not change existing user or library records. Fresh installations include this table in `database\schema.sql`.

The authenticated `GET` and `PUT /api/settings/sidebar-navigation` endpoints only accept known Dashboard card keys and scope every read/write to the logged-in librarian's user ID. Sidebar visibility is a presentation preference; frontend and backend role authorization remains unchanged.

## Smoke-check checklist

The following checks require a running MySQL/MariaDB service and application configuration. A schema import alone does not prove that the end-to-end feature works.

1. Database connection and `/api/health`.
2. Login and role-protected routes using real authorized accounts.
3. Create/update a category, subject, language and shelf location; create a book and distinct physical copies.
4. Generate barcode batches of 1, 4 and 20 copies; verify each saved `copy_code` is unique and the saved values match the API response. Then borrow and return a selected copy and verify loan, return and copy-condition history records.
5. Record a fine/payment and verify the user balance and statistics.
6. Create/manage student education assignments and execute a bulk transfer.
7. Upload/read an ebook and save a bookmark; verify notifications and messages.
8. Check report endpoints and foreign-key consistency.

The application-configured MariaDB connection was used for read-only schema/integrity checks and isolated barcode allocator tests. No database import, data migration, login or authenticated browser workflow was run as part of this source change.
