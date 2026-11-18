-- Borrowing period, return deadline and due-date reminders.
--
-- loan_days stores the period the librarian chose when issuing the book. It
-- sits alongside due_date so the agreed period is still known after the
-- deadline has passed and can be shown on the loan record. Legacy rows keep
-- NULL: their period was never recorded, and the deadline is the authority.
ALTER TABLE borrowings ADD COLUMN loan_days INT NULL AFTER due_date;

-- The daily sweep reads active loans by status + due date to find loans that
-- are due tomorrow and loans that have passed their deadline. This index keeps
-- that scan cheap on a growing borrowings table.
ALTER TABLE borrowings ADD KEY idx_borrowings_due (status, due_date);

-- REMINDER notifications are keyed on the borrowing id stored inside the JSON
-- data column, so a plain index cannot find them. This generated column makes
-- the once-per-loan check a single indexed lookup.
ALTER TABLE notifications
  ADD COLUMN reminder_loan_id INT
    GENERATED ALWAYS AS (CASE WHEN type = 'REMINDER' THEN JSON_UNQUOTE(JSON_EXTRACT(data, '$.borrowing_id')) END) STORED,
  ADD KEY idx_notif_reminder_loan (type, reminder_loan_id);