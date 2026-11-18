-- Add an expiry timestamp for Super Admin-issued temporary passwords.
-- Take and verify a database backup before applying this migration.
USE hope_haven_library;

ALTER TABLE users
  ADD COLUMN temporary_password_expires_at DATETIME NULL AFTER must_change_password;

SELECT 'Temporary password expiry column is ready.' AS result;
