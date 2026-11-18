-- Per-copy condition assessment.
--
-- Condition is a property of an individual PHYSICAL COPY, not of a book title:
-- two copies of the same title can be in different condition. The library
-- already stores it in book_copies.initial_condition and keeps every change
-- in copy_condition_history.
--
-- initial_condition was declared NOT NULL DEFAULT 'GOOD', so every copy that
-- had never actually been inspected still reported "Good" - a condition the
-- library never recorded. It is now nullable, so an un-inspected copy reads
-- as "Not assessed" rather than a fabricated pass.
--
-- The current condition of a copy is its newest copy_condition_history row,
-- falling back to the condition it was registered with.

ALTER TABLE book_copies
  MODIFY COLUMN initial_condition VARCHAR(20) NULL DEFAULT NULL;

-- Existing copies carry the column DEFAULT rather than a real assessment:
-- none of them has an assessment date and none has a history row. Reset them
-- to "not assessed" instead of claiming the whole collection is in good
-- condition. Copies that DO have a history row keep their recorded value.
--
-- No copy, book, borrowing or return row is deleted or otherwise altered.
UPDATE book_copies bc
   SET bc.initial_condition = NULL
 WHERE bc.initial_condition = 'GOOD'
   AND bc.initial_condition_date IS NULL
   AND NOT EXISTS (
     SELECT 1 FROM copy_condition_history cch WHERE cch.copy_id = bc.id
   );
