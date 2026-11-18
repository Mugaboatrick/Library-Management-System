-- Align the live catalog tables with the public catalog SELECTs.
-- These nullable metadata columns preserve existing rows without inventing values.
-- IF NOT EXISTS permits this migration to coexist with the earlier books_isbn migration.
USE hope_haven_library;

ALTER TABLE books
  ADD COLUMN IF NOT EXISTS isbn VARCHAR(30) NULL AFTER subject;

ALTER TABLE ebooks
  ADD COLUMN IF NOT EXISTS publish_year INT NULL AFTER grade_level;
