-- Add an optional ISBN to the main book record.
--
-- The library distinguishes the BOOK record (title, author, category, subject,
-- level, publication year, ISBN) from the individual physical COPIES of that
-- book (each with its own barcode). The ISBN lets the librarian find the right
-- book record quickly — e.g. by scanning the publisher ISBN — when adding more
-- copies of a book that is already in the system.

ALTER TABLE books ADD COLUMN isbn VARCHAR(30) NULL AFTER subject;
