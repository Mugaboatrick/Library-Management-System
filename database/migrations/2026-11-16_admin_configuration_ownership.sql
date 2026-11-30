-- Scope catalog configuration to the administrator who created it.
-- Existing language and shelf records remain unassigned because the current
-- audit history does not reliably identify their creator.
USE hope_haven_library;

ALTER TABLE categories
  DROP INDEX name,
  DROP INDEX code,
  ADD COLUMN owner_admin_id INT NULL AFTER description,
  ADD KEY idx_categories_owner_admin (owner_admin_id),
  ADD UNIQUE KEY uq_categories_owner_name (owner_admin_id, name),
  ADD UNIQUE KEY uq_categories_owner_code (owner_admin_id, code),
  ADD CONSTRAINT fk_categories_owner_admin
    FOREIGN KEY (owner_admin_id) REFERENCES users(id) ON DELETE SET NULL;

ALTER TABLE languages
  DROP INDEX uq_language_name,
  DROP INDEX uq_language_code,
  ADD COLUMN owner_admin_id INT NULL AFTER is_active,
  ADD KEY idx_languages_owner_admin (owner_admin_id),
  ADD UNIQUE KEY uq_language_owner_name (owner_admin_id, name),
  ADD UNIQUE KEY uq_language_owner_code (owner_admin_id, code),
  ADD CONSTRAINT fk_languages_owner_admin
    FOREIGN KEY (owner_admin_id) REFERENCES users(id) ON DELETE SET NULL;

ALTER TABLE shelf_locations
  DROP INDEX uq_shelf_location_name,
  DROP INDEX uq_shelf_location_code,
  ADD COLUMN owner_admin_id INT NULL AFTER is_active,
  ADD KEY idx_shelf_locations_owner_admin (owner_admin_id),
  ADD UNIQUE KEY uq_shelf_location_owner_name (owner_admin_id, name),
  ADD UNIQUE KEY uq_shelf_location_owner_code (owner_admin_id, code),
  ADD CONSTRAINT fk_shelf_locations_owner_admin
    FOREIGN KEY (owner_admin_id) REFERENCES users(id) ON DELETE SET NULL;

CREATE TEMPORARY TABLE category_owner_audit_matches (
  category_id INT NOT NULL PRIMARY KEY,
  owner_admin_id INT NOT NULL
) ENGINE=InnoDB;

INSERT INTO category_owner_audit_matches (category_id, owner_admin_id)
SELECT audit.entity_id, MIN(audit.user_id)
FROM audit_logs audit
JOIN users actor ON actor.id = audit.user_id
JOIN roles actor_role ON actor_role.name = actor.role AND actor_role.is_admin = 1
WHERE audit.entity_type = 'CATEGORY'
  AND audit.action = 'CATEGORY_ADDED'
  AND audit.entity_id IS NOT NULL
GROUP BY audit.entity_id
HAVING COUNT(DISTINCT audit.user_id) = 1;

UPDATE categories category
JOIN category_owner_audit_matches audit_match ON audit_match.category_id = category.id
SET category.owner_admin_id = audit_match.owner_admin_id
WHERE category.owner_admin_id IS NULL;

DROP TEMPORARY TABLE category_owner_audit_matches;

-- Review unassigned historical records; these are intentionally not guessed.
SELECT id, name, code
FROM categories
WHERE owner_admin_id IS NULL
ORDER BY id;

SELECT id, name, code
FROM languages
WHERE owner_admin_id IS NULL
ORDER BY id;

SELECT id, name, code
FROM shelf_locations
WHERE owner_admin_id IS NULL
ORDER BY id;
