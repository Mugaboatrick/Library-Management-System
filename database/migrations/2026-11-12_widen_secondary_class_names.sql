-- Widens secondary class names so full class labels (for example
-- "S5 MSII_305") are stored intact instead of being silently truncated.
-- Truncation could collide with an existing class name and surface as a
-- duplicate-key 500 error. Take and verify a database backup first.
USE hope_haven_library;

ALTER TABLE secondary_classes
  MODIFY COLUMN name VARCHAR(100) NOT NULL;

SELECT 'Secondary class names now allow up to 100 characters.' AS result;
