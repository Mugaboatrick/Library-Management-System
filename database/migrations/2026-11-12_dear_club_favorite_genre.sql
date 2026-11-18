-- Adds the saved favorite book genre to a DEAR Book Club membership.
-- The column is nullable so existing memberships keep their current data and
-- display "Not specified" until an authorised user records a genre.
-- Take and verify a database backup before applying this migration.
USE hope_haven_library;

ALTER TABLE dear_book_club_memberships
  ADD COLUMN favorite_genre VARCHAR(100) NULL AFTER transfer_reason;

SELECT 'DEAR Book Club favorite genre column is ready.' AS result;
