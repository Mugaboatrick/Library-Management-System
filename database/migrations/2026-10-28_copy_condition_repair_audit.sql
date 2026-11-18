-- Extend per-copy condition history so each assessment can preserve the
-- previous condition, action, librarian-supplied reason, and timestamp.
-- Existing rows remain intact; their stored description is reused as the
-- best available reason, while unknown previous states remain NULL.

ALTER TABLE copy_condition_history
  ADD COLUMN previous_condition VARCHAR(20) NULL AFTER copy_id,
  ADD COLUMN action VARCHAR(20) NOT NULL DEFAULT 'ASSESSMENT' AFTER `condition`,
  ADD COLUMN reason TEXT NULL AFTER description;

UPDATE copy_condition_history
   SET reason = description
 WHERE reason IS NULL AND description IS NOT NULL;
