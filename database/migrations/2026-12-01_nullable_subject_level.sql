-- Allow catalog subjects to be explicitly Unclassified without assigning a level.
-- Existing S1-S6 values are preserved.
USE hope_haven_library;

ALTER TABLE subjects
  MODIFY COLUMN level VARCHAR(5) NULL DEFAULT NULL;
