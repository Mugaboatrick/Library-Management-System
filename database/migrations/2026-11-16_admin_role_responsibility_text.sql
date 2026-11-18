-- Store an administrator's editable display role and educational responsibility
-- separately from the configured system role that controls permissions.
-- Take and verify a database backup before applying this migration.
USE hope_haven_library;

ALTER TABLE users
  ADD COLUMN role_title VARCHAR(100) NULL AFTER role_id,
  ADD COLUMN educational_responsibility VARCHAR(255) NULL AFTER role_title;

SELECT 'Administrator role and responsibility fields are ready.' AS result;
