-- QR login selects this flag to decide whether to require a password change.
-- Existing accounts remain unaffected and do not get forced into password setup.
USE hope_haven_library;

ALTER TABLE users
  ADD COLUMN must_change_password TINYINT(1) NOT NULL DEFAULT 0 AFTER status;
