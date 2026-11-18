-- Isolate educational structures by their owning administrator.
-- Historical owners are assigned only from unique administrator creation
-- audit evidence or from a verified parent ownership relationship.

CREATE TEMPORARY TABLE education_structure_timestamps (
  entity_type VARCHAR(40) NOT NULL,
  entity_id INT NOT NULL,
  updated_at TIMESTAMP NULL,
  PRIMARY KEY (entity_type, entity_id)
) ENGINE=InnoDB;

INSERT INTO education_structure_timestamps (entity_type, entity_id, updated_at)
SELECT 'EDUCATIONAL_CATEGORY', id, updated_at FROM educational_categories
UNION ALL
SELECT 'SECONDARY_CLASS', id, updated_at FROM secondary_classes
UNION ALL
SELECT 'ACADEMIC_COMBINATION', id, updated_at FROM academic_combinations
UNION ALL
SELECT 'VOCATIONAL_LEVEL', id, updated_at FROM vocational_levels
UNION ALL
SELECT 'VOCATIONAL_PROGRAM', id, updated_at FROM vocational_programs;

ALTER TABLE educational_categories
  ADD COLUMN owner_admin_id INT NULL AFTER id,
  ADD KEY idx_educational_categories_owner (owner_admin_id),
  ADD CONSTRAINT fk_educational_categories_owner
    FOREIGN KEY (owner_admin_id) REFERENCES users(id) ON DELETE SET NULL;

ALTER TABLE secondary_classes
  ADD COLUMN owner_admin_id INT NULL AFTER id,
  ADD KEY idx_secondary_classes_owner (owner_admin_id),
  ADD CONSTRAINT fk_secondary_classes_owner
    FOREIGN KEY (owner_admin_id) REFERENCES users(id) ON DELETE SET NULL;

ALTER TABLE academic_combinations
  ADD COLUMN owner_admin_id INT NULL AFTER id,
  ADD KEY idx_academic_combinations_owner (owner_admin_id),
  ADD CONSTRAINT fk_academic_combinations_owner
    FOREIGN KEY (owner_admin_id) REFERENCES users(id) ON DELETE SET NULL;

ALTER TABLE vocational_levels
  ADD COLUMN owner_admin_id INT NULL AFTER id,
  ADD KEY idx_vocational_levels_owner (owner_admin_id),
  ADD CONSTRAINT fk_vocational_levels_owner
    FOREIGN KEY (owner_admin_id) REFERENCES users(id) ON DELETE SET NULL;

ALTER TABLE vocational_programs
  ADD COLUMN owner_admin_id INT NULL AFTER id,
  ADD KEY idx_vocational_programs_owner (owner_admin_id),
  ADD CONSTRAINT fk_vocational_programs_owner
    FOREIGN KEY (owner_admin_id) REFERENCES users(id) ON DELETE SET NULL;

CREATE TEMPORARY TABLE education_creation_audit (
  entity_type VARCHAR(40) NOT NULL,
  entity_id INT NOT NULL,
  actor_count INT NOT NULL,
  actor_user_id INT NULL,
  PRIMARY KEY (entity_type, entity_id)
) ENGINE=InnoDB;

INSERT INTO education_creation_audit (entity_type, entity_id, actor_count, actor_user_id)
SELECT evidence.entity_type, evidence.entity_id,
       COUNT(DISTINCT evidence.user_id), MIN(evidence.user_id)
FROM (
  SELECT 'EDUCATIONAL_CATEGORY' AS entity_type, entity_id, user_id
  FROM audit_logs WHERE action = 'EDUCATION_CATEGORY_ADDED'
  UNION ALL
  SELECT 'SECONDARY_CLASS', entity_id, user_id
  FROM audit_logs WHERE action = 'SECONDARY_CLASS_ADDED'
  UNION ALL
  SELECT 'ACADEMIC_COMBINATION', entity_id, user_id
  FROM audit_logs WHERE action = 'ACADEMIC_COMBINATION_ADDED'
  UNION ALL
  SELECT 'VOCATIONAL_LEVEL', entity_id, user_id
  FROM audit_logs WHERE action = 'VOCATIONAL_LEVEL_ADDED'
  UNION ALL
  SELECT 'VOCATIONAL_PROGRAM', entity_id, user_id
  FROM audit_logs WHERE action = 'VOCATIONAL_PROGRAM_ADDED'
) evidence
JOIN users actor ON actor.id = evidence.user_id
JOIN roles actor_role ON actor_role.name = actor.role AND actor_role.is_admin = 1
WHERE evidence.entity_id IS NOT NULL
GROUP BY evidence.entity_type, evidence.entity_id;

UPDATE educational_categories ec
JOIN education_creation_audit audit_match
  ON audit_match.entity_type = 'EDUCATIONAL_CATEGORY'
 AND audit_match.entity_id = ec.id
 AND audit_match.actor_count = 1
SET ec.owner_admin_id = audit_match.actor_user_id
WHERE ec.owner_admin_id IS NULL;

UPDATE secondary_classes sc
JOIN educational_categories ec ON ec.id = sc.educational_category_id
LEFT JOIN education_creation_audit audit_match
  ON audit_match.entity_type = 'SECONDARY_CLASS'
 AND audit_match.entity_id = sc.id
SET sc.owner_admin_id = ec.owner_admin_id
WHERE sc.owner_admin_id IS NULL
  AND ec.owner_admin_id IS NOT NULL
  AND (
    audit_match.entity_id IS NULL
    OR (audit_match.actor_count = 1 AND audit_match.actor_user_id = ec.owner_admin_id)
  );

UPDATE academic_combinations ac
JOIN secondary_classes sc ON sc.id = ac.secondary_class_id
LEFT JOIN education_creation_audit audit_match
  ON audit_match.entity_type = 'ACADEMIC_COMBINATION'
 AND audit_match.entity_id = ac.id
SET ac.owner_admin_id = sc.owner_admin_id
WHERE ac.owner_admin_id IS NULL
  AND sc.owner_admin_id IS NOT NULL
  AND (
    audit_match.entity_id IS NULL
    OR (audit_match.actor_count = 1 AND audit_match.actor_user_id = sc.owner_admin_id)
  );

UPDATE vocational_levels vl
JOIN educational_categories ec ON ec.id = vl.educational_category_id
LEFT JOIN education_creation_audit audit_match
  ON audit_match.entity_type = 'VOCATIONAL_LEVEL'
 AND audit_match.entity_id = vl.id
SET vl.owner_admin_id = ec.owner_admin_id
WHERE vl.owner_admin_id IS NULL
  AND ec.owner_admin_id IS NOT NULL
  AND (
    audit_match.entity_id IS NULL
    OR (audit_match.actor_count = 1 AND audit_match.actor_user_id = ec.owner_admin_id)
  );

UPDATE vocational_programs vp
JOIN vocational_levels vl ON vl.id = vp.vocational_level_id
LEFT JOIN education_creation_audit audit_match
  ON audit_match.entity_type = 'VOCATIONAL_PROGRAM'
 AND audit_match.entity_id = vp.id
SET vp.owner_admin_id = vl.owner_admin_id
WHERE vp.owner_admin_id IS NULL
  AND vl.owner_admin_id IS NOT NULL
  AND (
    audit_match.entity_id IS NULL
    OR (audit_match.actor_count = 1 AND audit_match.actor_user_id = vl.owner_admin_id)
  );

ALTER TABLE educational_categories
  DROP INDEX uq_educational_categories_name,
  ADD UNIQUE KEY uq_educational_categories_owner_name (owner_admin_id, name);

ALTER TABLE secondary_classes
  DROP INDEX uq_secondary_classes_name;

ALTER TABLE vocational_levels
  DROP INDEX uq_vocational_levels_name;

-- The assignment table is an older mirror of education fields on users.
-- Copy a table-only assignment to users only when the student has no current
-- assignment and every referenced structure belongs to that student owner.
CREATE TEMPORARY TABLE education_assignment_timestamps (
  user_id INT NOT NULL PRIMARY KEY,
  updated_at TIMESTAMP NULL
) ENGINE=InnoDB;

INSERT INTO education_assignment_timestamps (user_id, updated_at)
SELECT u.id, u.updated_at
FROM users u
JOIN student_educational_assignment sea ON sea.user_id = u.id
JOIN educational_categories ec
  ON ec.id = sea.educational_category_id
 AND ec.owner_admin_id <=> u.owner_admin_id
LEFT JOIN secondary_classes sc ON sc.id = sea.secondary_class_id
LEFT JOIN academic_combinations ac ON ac.id = sea.academic_combination_id
LEFT JOIN vocational_levels vl ON vl.id = sea.vocational_level_id
LEFT JOIN vocational_programs vp ON vp.id = sea.vocational_program_id
WHERE u.role = 'STUDENT'
  AND u.educational_category_id IS NULL
  AND u.secondary_class_id IS NULL
  AND u.academic_combination_id IS NULL
  AND u.vocational_level_id IS NULL
  AND u.vocational_program_id IS NULL
  AND (
    (ec.pathway = 'SECONDARY'
      AND sea.vocational_level_id IS NULL
      AND sea.vocational_program_id IS NULL
      AND (sea.secondary_class_id IS NULL OR (
        sc.id IS NOT NULL AND sc.educational_category_id = ec.id
        AND sc.owner_admin_id <=> u.owner_admin_id
      ))
      AND (sea.academic_combination_id IS NULL OR (
        ac.id IS NOT NULL AND ac.secondary_class_id = sea.secondary_class_id
        AND ac.owner_admin_id <=> u.owner_admin_id
      )))
    OR
    (ec.pathway = 'VOCATIONAL'
      AND sea.secondary_class_id IS NULL
      AND sea.academic_combination_id IS NULL
      AND (sea.vocational_level_id IS NULL OR (
        vl.id IS NOT NULL AND vl.educational_category_id = ec.id
        AND vl.owner_admin_id <=> u.owner_admin_id
      ))
      AND (sea.vocational_program_id IS NULL OR (
        vp.id IS NOT NULL AND vp.vocational_level_id = sea.vocational_level_id
        AND vp.owner_admin_id <=> u.owner_admin_id
      )))
  );

UPDATE users u
JOIN student_educational_assignment sea ON sea.user_id = u.id
JOIN education_assignment_timestamps snapshot ON snapshot.user_id = u.id
SET u.educational_category_id = sea.educational_category_id,
    u.secondary_class_id = sea.secondary_class_id,
    u.academic_combination_id = sea.academic_combination_id,
    u.vocational_level_id = sea.vocational_level_id,
    u.vocational_program_id = sea.vocational_program_id;

-- Complete the mirror in the other direction only when the user's current
-- assignment is valid for its category and owner, and no mirror row exists.
INSERT INTO student_educational_assignment
  (user_id, educational_category_id, secondary_class_id, academic_combination_id,
   vocational_level_id, vocational_program_id)
SELECT u.id, u.educational_category_id, u.secondary_class_id, u.academic_combination_id,
       u.vocational_level_id, u.vocational_program_id
FROM users u
JOIN educational_categories ec
  ON ec.id = u.educational_category_id
 AND ec.owner_admin_id <=> u.owner_admin_id
LEFT JOIN secondary_classes sc
  ON sc.id = u.secondary_class_id
 AND sc.educational_category_id = ec.id
 AND sc.owner_admin_id <=> u.owner_admin_id
LEFT JOIN academic_combinations ac
  ON ac.id = u.academic_combination_id
 AND ac.secondary_class_id = u.secondary_class_id
 AND ac.owner_admin_id <=> u.owner_admin_id
LEFT JOIN vocational_levels vl
  ON vl.id = u.vocational_level_id
 AND vl.educational_category_id = ec.id
 AND vl.owner_admin_id <=> u.owner_admin_id
LEFT JOIN vocational_programs vp
  ON vp.id = u.vocational_program_id
 AND vp.vocational_level_id = u.vocational_level_id
 AND vp.owner_admin_id <=> u.owner_admin_id
WHERE u.role = 'STUDENT'
  AND u.educational_category_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM student_educational_assignment sea WHERE sea.user_id = u.id
  )
  AND (
    (ec.pathway = 'SECONDARY'
      AND u.vocational_level_id IS NULL
      AND u.vocational_program_id IS NULL
      AND (u.secondary_class_id IS NULL OR sc.id IS NOT NULL)
      AND (u.academic_combination_id IS NULL OR ac.id IS NOT NULL))
    OR
    (ec.pathway = 'VOCATIONAL'
      AND u.secondary_class_id IS NULL
      AND u.academic_combination_id IS NULL
      AND (u.vocational_level_id IS NULL OR vl.id IS NOT NULL)
      AND (u.vocational_program_id IS NULL OR vp.id IS NOT NULL))
  )
ON DUPLICATE KEY UPDATE user_id = VALUES(user_id);

UPDATE users u
JOIN education_assignment_timestamps snapshot ON snapshot.user_id = u.id
SET u.updated_at = snapshot.updated_at;

UPDATE educational_categories ec
JOIN education_structure_timestamps snapshot
  ON snapshot.entity_type = 'EDUCATIONAL_CATEGORY' AND snapshot.entity_id = ec.id
SET ec.updated_at = snapshot.updated_at;

UPDATE secondary_classes sc
JOIN education_structure_timestamps snapshot
  ON snapshot.entity_type = 'SECONDARY_CLASS' AND snapshot.entity_id = sc.id
SET sc.updated_at = snapshot.updated_at;

UPDATE academic_combinations ac
JOIN education_structure_timestamps snapshot
  ON snapshot.entity_type = 'ACADEMIC_COMBINATION' AND snapshot.entity_id = ac.id
SET ac.updated_at = snapshot.updated_at;

UPDATE vocational_levels vl
JOIN education_structure_timestamps snapshot
  ON snapshot.entity_type = 'VOCATIONAL_LEVEL' AND snapshot.entity_id = vl.id
SET vl.updated_at = snapshot.updated_at;

UPDATE vocational_programs vp
JOIN education_structure_timestamps snapshot
  ON snapshot.entity_type = 'VOCATIONAL_PROGRAM' AND snapshot.entity_id = vp.id
SET vp.updated_at = snapshot.updated_at;

DROP TEMPORARY TABLE education_assignment_timestamps;
DROP TEMPORARY TABLE education_creation_audit;
DROP TEMPORARY TABLE education_structure_timestamps;

SELECT 'educational_categories' AS entity,
       COUNT(*) AS total,
       SUM(owner_admin_id IS NOT NULL) AS assigned,
       SUM(owner_admin_id IS NULL) AS unassigned
FROM educational_categories
UNION ALL
SELECT 'secondary_classes', COUNT(*), SUM(owner_admin_id IS NOT NULL), SUM(owner_admin_id IS NULL)
FROM secondary_classes
UNION ALL
SELECT 'academic_combinations', COUNT(*), SUM(owner_admin_id IS NOT NULL), SUM(owner_admin_id IS NULL)
FROM academic_combinations
UNION ALL
SELECT 'vocational_levels', COUNT(*), SUM(owner_admin_id IS NOT NULL), SUM(owner_admin_id IS NULL)
FROM vocational_levels
UNION ALL
SELECT 'vocational_programs', COUNT(*), SUM(owner_admin_id IS NOT NULL), SUM(owner_admin_id IS NULL)
FROM vocational_programs;

SELECT COUNT(*) AS conflicting_student_assignment_rows
FROM student_educational_assignment sea
JOIN users u ON u.id = sea.user_id
WHERE NOT (u.educational_category_id <=> sea.educational_category_id)
   OR NOT (u.secondary_class_id <=> sea.secondary_class_id)
   OR NOT (u.academic_combination_id <=> sea.academic_combination_id)
   OR NOT (u.vocational_level_id <=> sea.vocational_level_id)
   OR NOT (u.vocational_program_id <=> sea.vocational_program_id);
