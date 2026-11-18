-- Align the legacy users.role string with the roles table without changing user IDs
-- or deleting accounts. Run after a verified database backup.
USE hope_haven_library;

INSERT INTO roles (name, description) VALUES
  ('LIBRARIAN', 'System administrator'),
  ('STUDENT', 'Student borrower'),
  ('TEACHER', 'Teacher borrower'),
  ('GUEST', 'Temporary guest borrower')
ON DUPLICATE KEY UPDATE description = VALUES(description);

-- Review this result before continuing. Unknown role names are intentionally
-- not converted: assigning an administrator role automatically could elevate
-- an ordinary account.
SELECT u.id, u.customer_id, u.role
FROM users u
LEFT JOIN roles r ON r.name = UPPER(TRIM(u.role))
WHERE r.id IS NULL;

-- Backfill and repair the redundant role foreign key from the existing role
-- field. The next ALTER fails if any role above was unknown, preserving those
-- accounts for deliberate manual review instead of guessing.
UPDATE users u
JOIN roles r ON r.name = UPPER(TRIM(u.role))
SET u.role_id = r.id;

ALTER TABLE users
  MODIFY role ENUM('LIBRARIAN', 'STUDENT', 'TEACHER', 'GUEST') NOT NULL DEFAULT 'STUDENT';

-- Existing installations may use different names for the role_id foreign key.
-- Find the actual constraint rather than assuming the name from one dump.
SET @users_role_fk = (
  SELECT constraint_name
  FROM information_schema.key_column_usage
  WHERE constraint_schema = DATABASE()
    AND table_name = 'users'
    AND column_name = 'role_id'
    AND referenced_table_name = 'roles'
  LIMIT 1
);
SET @drop_users_role_fk = IF(
  @users_role_fk IS NULL,
  'SELECT 1',
  CONCAT(
    'ALTER TABLE `users` DROP FOREIGN KEY `',
    REPLACE(@users_role_fk, '`', '``'),
    '`'
  )
);
PREPARE drop_users_role_fk_statement FROM @drop_users_role_fk;
EXECUTE drop_users_role_fk_statement;
DEALLOCATE PREPARE drop_users_role_fk_statement;

-- Recreate it as RESTRICT so a role used by accounts cannot be deleted and
-- leave those accounts without a role.
ALTER TABLE users MODIFY role_id INT NOT NULL;
ALTER TABLE users
  ADD CONSTRAINT fk_users_role_id
  FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE RESTRICT;

DROP TRIGGER IF EXISTS users_role_sync_before_insert;
DROP TRIGGER IF EXISTS users_role_sync_before_update;

DELIMITER //
CREATE TRIGGER users_role_sync_before_insert
BEFORE INSERT ON users
FOR EACH ROW
BEGIN
  DECLARE matched_role_id INT DEFAULT NULL;
  SET NEW.role = UPPER(TRIM(NEW.role));
  SET matched_role_id = (SELECT id FROM roles WHERE name = NEW.role LIMIT 1);
  IF matched_role_id IS NULL THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Unknown Hope Haven user role';
  END IF;
  SET NEW.role_id = matched_role_id;
END//

CREATE TRIGGER users_role_sync_before_update
BEFORE UPDATE ON users
FOR EACH ROW
BEGIN
  DECLARE matched_role_id INT DEFAULT NULL;
  SET NEW.role = UPPER(TRIM(NEW.role));
  SET matched_role_id = (SELECT id FROM roles WHERE name = NEW.role LIMIT 1);
  IF matched_role_id IS NULL THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Unknown Hope Haven user role';
  END IF;
  SET NEW.role_id = matched_role_id;
END//
DELIMITER ;

-- Verify that every preserved account has a valid, matching role relationship.
SELECT u.id, u.customer_id, u.role, u.role_id, r.name AS related_role
FROM users u
LEFT JOIN roles r ON r.id = u.role_id
WHERE r.id IS NULL OR r.name <> u.role;
