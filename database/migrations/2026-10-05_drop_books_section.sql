-- Drop the hard-copy `section` column.
--
-- The field was never populated (0 rows carried a value) and no UI set it any
-- more: the Add Hard Book form never sent it, the Edit Book form did not have
-- it, and the per-book "Edit Section" action had already been removed. What it
-- was meant to say — which area of the library the book belongs to — is fully
-- covered by `category` (managed classification) and `shelf_location`
-- (physical spot, e.g. "Shelf B3"). ebooks.section is a different column on
-- the ebooks table, is actively used, and is intentionally kept.

ALTER TABLE books DROP COLUMN section;
