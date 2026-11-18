-- Managed shelf locations. Existing book locations are preserved and linked
-- to active managed records; book rows without a location remain unassigned.
CREATE TABLE IF NOT EXISTS shelf_locations (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  code VARCHAR(50) NOT NULL,
  description VARCHAR(255) NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_shelf_location_name (name),
  UNIQUE KEY uq_shelf_location_code (code)
) ENGINE=InnoDB;

ALTER TABLE books
  ADD COLUMN shelf_location_id INT NULL AFTER shelf_location,
  ADD KEY idx_books_shelf_location_id (shelf_location_id),
  ADD CONSTRAINT fk_books_shelf_location
    FOREIGN KEY (shelf_location_id) REFERENCES shelf_locations(id)
    ON DELETE RESTRICT ON UPDATE CASCADE;

-- Skip the DIGITAL pseudo-location used by converted e-books.
INSERT IGNORE INTO shelf_locations (name, code, description, is_active)
SELECT DISTINCT TRIM(shelf_location), UPPER(TRIM(shelf_location)), 'Imported from existing book records', 1
FROM books
WHERE shelf_location IS NOT NULL
  AND TRIM(shelf_location) <> ''
  AND UPPER(TRIM(shelf_location)) <> 'DIGITAL';

UPDATE books b
JOIN shelf_locations sl
  ON UPPER(TRIM(b.shelf_location)) = sl.code
SET b.shelf_location_id = sl.id
WHERE b.shelf_location_id IS NULL
  AND b.shelf_location IS NOT NULL
  AND TRIM(b.shelf_location) <> ''
  AND UPPER(TRIM(b.shelf_location)) <> 'DIGITAL';
