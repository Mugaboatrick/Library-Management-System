-- First-login password setup.
--
-- The librarian issues a temporary password for a new/reset account. Only the
-- bcrypt hash is stored (users.password); this flag marks that the account is
-- still on that temporary password and must choose a new one before it can
-- reach anything protected. Enforced in the auth middleware, not the UI.
ALTER TABLE users ADD COLUMN must_change_password TINYINT(1) NOT NULL DEFAULT 0 AFTER status;

-- A user may only ever have one open fine of each type per loan, so a repeated
-- return or a double submit can never bill the same event twice.
ALTER TABLE fines ADD UNIQUE KEY uq_fine_per_loan_type (borrowing_id, fine_type);

-- E-books record their publication year alongside the hard-copy books, so the
-- title / author / year trio is displayed the same way for both book types.
ALTER TABLE ebooks ADD COLUMN publish_year INT NULL AFTER grade_level;