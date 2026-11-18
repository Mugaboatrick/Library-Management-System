-- Preserve each student's educational pathway and level on borrowing records.
-- For existing records, the current assignment is the best available value:
-- the database does not retain prior assignment history. This backfill freezes
-- that value so future transfers do not relabel those loans.
ALTER TABLE borrowings
  ADD COLUMN educational_pathway_snapshot VARCHAR(20) NULL AFTER condition_at_issue_date,
  ADD COLUMN educational_level_snapshot VARCHAR(100) NULL AFTER educational_pathway_snapshot;

UPDATE borrowings b
JOIN users u ON u.id = b.user_id AND u.role = 'STUDENT'
LEFT JOIN educational_categories ec ON ec.id = u.educational_category_id
LEFT JOIN secondary_classes sc ON sc.id = u.secondary_class_id
LEFT JOIN vocational_levels vl ON vl.id = u.vocational_level_id
SET b.educational_pathway_snapshot = COALESCE(ec.pathway, 'UNASSIGNED'),
    b.educational_level_snapshot = COALESCE(sc.name, vl.name, 'UNASSIGNED');
