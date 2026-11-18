-- The current condition assessment of each physical copy.
--
-- The library already stores condition per COPY, in two places:
--
--   book_copies.initial_condition   the condition the copy was REGISTERED
--                                   with. It is the baseline the compensation
--                                   logic compares a return against, so it
--                                   must stay as it was registered.
--   copy_condition_history          an append-only log of every assessment.
--
-- Neither can answer "what condition is this copy in right now, and has
-- anybody assessed it at all?":
--
--   * initial_condition is NOT NULL DEFAULT 'GOOD', so a copy nobody ever
--     inspected reported "Good" - a condition the library never recorded.
--   * a history row cannot be removed (it is the audit trail behind the fines)
--     and its condition column is NOT NULL, so a copy cannot be reset to
--     "not assessed" once it has been assessed.
--
-- current_condition is the single resettable "current assessment" of a copy:
-- NULL means nobody has assessed it ("Not assessed"). The migration
-- backfills it from the data that already exists, so no assessment is lost.
--
-- No book, copy, borrowing, return or history row is deleted or altered.

ALTER TABLE book_copies
  ADD COLUMN current_condition VARCHAR(20) NULL AFTER initial_condition;

-- Backfill: the current condition of a copy is whatever was assessed last,
-- and a copy that was never assessed stays NULL ("not assessed").
UPDATE book_copies bc
   SET bc.current_condition = COALESCE(
         (SELECT cch.`condition` FROM copy_condition_history cch
           WHERE cch.copy_id = bc.id
           ORDER BY cch.changed_at DESC, cch.id DESC LIMIT 1),
         bc.initial_condition
       );
