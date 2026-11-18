# Hope Haven Library Database Setup

## Important safety notes

- The fresh-install script is [`database/hope_haven_library_rebuilt.sql`](./database/hope_haven_library_rebuilt.sql). It creates `hope_haven_library` and contains no `DROP` statements. Its initial `CREATE DATABASE` intentionally fails if that name already exists.
- Do not import a dump or run a rebuild script against a database that contains data. The preserved MariaDB dump contains `DROP TABLE IF EXISTS` statements; import it only into the isolated staging database described below.
- Do not use `backend/utils/seed.js` or `database/seed.sql` for a production restore. They create demo accounts/books and use published sample passwords.
- Before any manually approved replacement of an existing database, take and verify a separate full backup. No existing database is dropped by these instructions.

## Requirements

- MySQL/MariaDB compatible with the preserved MariaDB 10.4.32 dump.
- The `mysql` client on `PATH`.
- Node.js and the installed backend/frontend dependencies.
- A database account with permission to create the new schema. For data recovery, it also needs `SELECT` on `hope_haven_library_live`.

## Fresh install (no data recovery)

1. From the repository root, run `setup-database.bat` in Command Prompt. It imports the full schema and initial reference data. If `hope_haven_library` already exists, it exits with an error; it does not drop or modify the existing database.
2. Create `backend\.env` (do not commit it) with the backend connection values:

   ```dotenv
   DB_HOST=localhost
   DB_PORT=3306
   DB_USER=your_database_user
   DB_PASSWORD=your_database_password
   DB_NAME=hope_haven_library
   ```

   `backend/config/db.js` reads these values and defaults `DB_NAME` to `hope_haven_library`. Do not put database credentials in frontend environment variables or source.
3. Start the backend with `cd backend` then `npm start`.
4. Start the frontend separately with `cd frontend` then `npm run dev`. The frontend talks to the existing backend API; it never connects to MySQL directly.
5. Confirm `http://localhost:5000/api/health` responds. The database connection is separately reported by the backend.

This schema seeds roles and catalog/education reference values only. It does not create an administrator or demo users. A real user account must be restored from a backup or provisioned securely; do not enable the published demo credentials.

## Restore compatible records from the preserved dump

The latest preserved data dump is `database\backups\20261105-141341\hope_haven_library_live.sql`. `backend\database.sql`, the earlier `127_0_0_1.sql`, and the then-current schema/seed files also have preserved copies in that backup folder. The original files have not been overwritten.

The data dump is a MariaDB dump for `hope_haven_library`. It contains table-drop statements, so never import it into the target database or any existing live database. Use a new, empty staging database named `hope_haven_library_live`.

1. Verify `hope_haven_library_live` does not already exist. If it does, stop and back it up before choosing another staging name; the migration SQL expects this staging name.
2. In Command Prompt, create the isolated staging database and import the dump into it:

   ```cmd
   mysql -u root -p -e "CREATE DATABASE hope_haven_library_live CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci;"
   mysql -u root -p hope_haven_library_live < "database\backups\20261105-141341\hope_haven_library_live.sql"
   ```

3. Verify that `hope_haven_library` does not already exist. If it exists, stop; the schema script deliberately refuses to continue. Do not drop or rename it without explicit authorization and a verified backup.
4. Run `setup-database.bat` to create the new `hope_haven_library`.
5. In Command Prompt, run the one-time data migration:

   ```cmd
   mysql -u root -p < "database\migrate_live_to_rebuilt.sql"
   ```

6. Review the row counts printed by the migration. Compare them with counts from `hope_haven_library_live` before connecting the application. Retain the staging database and all dump files until the restored application has been verified and separately backed up.

The migration keeps IDs for users, books, copies, loans, returns, fines, payments, cards, ebooks, bookmarks, notifications, messages, requests, retirements, audit events, and barcode counters. It maps role IDs by role name and catalog references by name.

### Data not present in the preserved source dump

The legacy dump has no educational pathway/class/combination/TVET assignment tables, no copy-condition history, and no email-delivery logs. Those tables are created empty with the new schema. Existing `users.class_name` values are preserved, but no assignment history is inferred.

The dump also lacks book ISBN and official replacement-price values, copy-condition assessment fields, loan-period/issue-condition/education snapshots, and e-book publish years. These destination fields are left `NULL`; the migration does not invent values. Existing return `item_condition` and `condition_note`, fines, and payments are copied. Notifications are retained, but their new fine link/bookmark state is initialized to `NULL`/false because the source has no such columns.

Profile, QR, cover, and e-book files live outside the SQL dump. Back up `backend\uploads` and any separately configured ebook storage before moving to another machine; SQL restoration alone does not restore those files.

## Operational verification

After migration:

1. Confirm the backend logs a successful MySQL connection and `/api/health` responds.
2. Log in using a real restored librarian account; confirm a non-librarian is denied librarian-only routes.
3. Verify representative users, books, copies/barcodes, borrowings, returns, fines/payments, ebooks/bookmarks, messages, notifications, account requests, categories, languages, shelves, and educational reference data in the UI.
4. Confirm book-copy barcode uniqueness, foreign-key integrity, copy availability totals, and that returned-copy condition remains stored after a later user/profile update.
5. Exercise the app's add/edit/delete and report flows only on the restored target after the prior backup is retained.

These are verification steps, not claims that the database-backed workflows were executed in this environment.

## Migration history

The project has incremental SQL in `database\migrations`. The rebuilt SQL consolidates the current schema changes for a fresh database; do not replay the older `ALTER TABLE` migrations on top of it. For an existing installation, take a complete backup and apply only the migration appropriate to that database's actual version.
