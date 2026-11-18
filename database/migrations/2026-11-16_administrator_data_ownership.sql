-- Add database-backed ownership for patron accounts and physical book records.
-- Existing ownership is backfilled only from an unambiguous creation audit event;
-- unmatched and ambiguous history remains NULL and is visible only to Super Admin.
USE hope_haven_library;

ALTER TABLE users
  ADD COLUMN owner_admin_id INT NULL AFTER educational_responsibility,
  ADD KEY idx_users_owner_admin (owner_admin_id),
  ADD CONSTRAINT fk_users_owner_admin
    FOREIGN KEY (owner_admin_id) REFERENCES users(id) ON DELETE SET NULL;

ALTER TABLE books
  ADD COLUMN owner_admin_id INT NULL AFTER shelf_location_id,
  ADD KEY idx_books_owner_created (owner_admin_id, created_at),
  ADD CONSTRAINT fk_books_owner_admin
    FOREIGN KEY (owner_admin_id) REFERENCES users(id) ON DELETE SET NULL;

CREATE TEMPORARY TABLE ownership_audit_matches (
  entity_type VARCHAR(50) NOT NULL,
  entity_id INT NOT NULL,
  owner_admin_id INT NOT NULL,
  PRIMARY KEY (entity_type, entity_id)
) ENGINE=InnoDB;

INSERT INTO ownership_audit_matches (entity_type, entity_id, owner_admin_id)
SELECT a.entity_type, a.entity_id, MIN(a.user_id)
FROM audit_logs a
JOIN users actor ON actor.id = a.user_id
JOIN roles actor_role ON actor_role.name = actor.role AND actor_role.is_admin = 1
WHERE a.entity_id IS NOT NULL
  AND (
    (a.entity_type = 'USER' AND a.action = 'USER_CREATED')
    OR (a.entity_type = 'BOOK' AND a.action IN ('BOOK_ADDED', 'BOOK_BULK_IMPORTED'))
  )
GROUP BY a.entity_type, a.entity_id
HAVING COUNT(DISTINCT a.user_id) = 1;

UPDATE users patron
JOIN roles patron_role ON patron_role.name = patron.role AND patron_role.is_admin = 0
JOIN ownership_audit_matches audit_match
  ON audit_match.entity_type = 'USER' AND audit_match.entity_id = patron.id
SET patron.owner_admin_id = audit_match.owner_admin_id
WHERE patron.owner_admin_id IS NULL;

UPDATE books book
JOIN ownership_audit_matches audit_match
  ON audit_match.entity_type = 'BOOK' AND audit_match.entity_id = book.id
SET book.owner_admin_id = audit_match.owner_admin_id
WHERE book.owner_admin_id IS NULL;

DROP TEMPORARY TABLE ownership_audit_matches;

SELECT
  (SELECT COUNT(*) FROM users WHERE owner_admin_id IS NOT NULL) AS assigned_patron_owners,
  (SELECT COUNT(*) FROM books WHERE owner_admin_id IS NOT NULL) AS assigned_book_owners,
  (SELECT COUNT(*) FROM users WHERE owner_admin_id IS NULL AND role IN ('STUDENT', 'TEACHER', 'GUEST')) AS unassigned_historical_patrons,
  (SELECT COUNT(*) FROM books WHERE owner_admin_id IS NULL) AS unassigned_historical_books;
