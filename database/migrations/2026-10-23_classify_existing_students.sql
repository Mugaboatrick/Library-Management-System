-- ============================================================
-- Classify existing student accounts into the education structure
-- ============================================================
-- Existing accounts stored their class as free text in users.class_name
-- (S1..S6, and historically P1..P6). This migration links a student to the
-- configured category/class ONLY when the stored value matches a configured
-- class name exactly (case-insensitive). No academic combination is guessed:
-- combinations stay NULL until an administrator chooses one on the Users page.
--
-- Safe to run more than once: it only touches rows that have no category yet,
-- and it never deletes, recreates or re-keys an account.

-- 1. Secondary classes (S1..S6). Handles values such as "s3".
UPDATE users u
JOIN educational_categories ec ON ec.pathway = 'SECONDARY'
JOIN secondary_classes sc
  ON sc.educational_category_id = ec.id
 AND UPPER(TRIM(sc.name)) = UPPER(TRIM(u.class_name))
SET u.educational_category_id = ec.id,
    u.secondary_class_id = sc.id
WHERE u.role = 'STUDENT'
  AND u.educational_category_id IS NULL
  AND u.class_name IS NOT NULL
  AND TRIM(u.class_name) <> '';

-- 2. Vocational levels (Level 3..5). Only applies when the stored class_name
--    matches a configured level name; otherwise the account stays unclassified
--    and is surfaced for administrator review on the Users page.
UPDATE users u
JOIN educational_categories ec ON ec.pathway = 'VOCATIONAL'
JOIN vocational_levels vl
  ON vl.educational_category_id = ec.id
 AND UPPER(TRIM(vl.name)) = UPPER(TRIM(u.class_name))
SET u.educational_category_id = ec.id,
    u.vocational_level_id = vl.id
WHERE u.role = 'STUDENT'
  AND u.educational_category_id IS NULL
  AND u.class_name IS NOT NULL
  AND TRIM(u.class_name) <> '';

-- ============================================================
-- End of migration
-- ============================================================
