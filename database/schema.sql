-- ============================================================
-- Hope Haven Smart Library Management & E-Book System
-- MySQL Database Schema
-- ============================================================

CREATE DATABASE IF NOT EXISTS hope_haven_library;
USE hope_haven_library;

-- ------------------------------------------------------------
-- 1. roles
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS roles (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(50) NOT NULL UNIQUE,
  description VARCHAR(255),
  is_admin TINYINT(1) NOT NULL DEFAULT 0,
  responsibility VARCHAR(30) NOT NULL DEFAULT 'NONE',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

-- ------------------------------------------------------------
-- 2. users (all customer types)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  first_name VARCHAR(100) NOT NULL,
  last_name VARCHAR(100) NOT NULL,
  email VARCHAR(150) NOT NULL UNIQUE,
  phone VARCHAR(20),
  class_name VARCHAR(50),
  password VARCHAR(255) NOT NULL,
  role VARCHAR(50) NOT NULL DEFAULT 'STUDENT',
  role_id INT NOT NULL,
  role_title VARCHAR(100) NULL,
  educational_responsibility VARCHAR(255) NULL,
  owner_admin_id INT NULL,
  customer_id VARCHAR(20) NOT NULL UNIQUE,     -- STU0001 / TCH0001 / GST0001
  physical_card_no VARCHAR(50) NULL,           -- legacy numeric card serials such as 19989204
  status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE', -- ACTIVE | BLOCKED | SUSPENDED | DELETED (anonymized history reference)
  session_version INT UNSIGNED NOT NULL DEFAULT 0,
  temporary_password_expires_at DATETIME NULL,
  blocked_reason VARCHAR(255),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE RESTRICT,
  KEY idx_users_owner_admin (owner_admin_id),
  CONSTRAINT fk_users_owner_admin FOREIGN KEY (owner_admin_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB;

-- Retained for compatibility with the initial administrator migration.
-- Current authorization is role-based and does not read individual grants.
CREATE TABLE IF NOT EXISTS admin_permissions (
  user_id INT NOT NULL,
  permission_key VARCHAR(60) NOT NULL,
  granted_by INT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, permission_key),
  CONSTRAINT fk_admin_permissions_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_admin_permissions_grantor FOREIGN KEY (granted_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS admin_password_tokens (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  token_hash CHAR(64) NOT NULL UNIQUE,
  purpose ENUM('INVITE', 'RESET') NOT NULL,
  expires_at DATETIME NOT NULL,
  used_at DATETIME NULL,
  revoked_at DATETIME NULL,
  created_by INT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_admin_password_tokens_user (user_id),
  CONSTRAINT fk_admin_password_tokens_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_admin_password_tokens_creator FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Per-librarian dashboard navigation choices; one preference row per account.
CREATE TABLE IF NOT EXISTS user_sidebar_preferences (
  user_id INT NOT NULL PRIMARY KEY,
  sidebar_links JSON NOT NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_user_sidebar_preferences_user
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ------------------------------------------------------------
-- 3. customer_cards (QR Access Cards)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS customer_cards (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  card_number VARCHAR(50) NOT NULL UNIQUE,
  qr_code_url VARCHAR(500),
  qr_code_data VARCHAR(500),
  issued_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  expires_at TIMESTAMP NULL,
  status VARCHAR(20) DEFAULT 'ACTIVE',
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- ------------------------------------------------------------
-- 4. languages (managed book languages, e.g. English, Kinyarwanda)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS languages (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  code VARCHAR(20) NULL,
  description VARCHAR(255) NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  owner_admin_id INT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_languages_owner_admin (owner_admin_id),
  UNIQUE KEY uq_language_owner_name (owner_admin_id, name),
  UNIQUE KEY uq_language_owner_code (owner_admin_id, code),
  CONSTRAINT fk_languages_owner_admin FOREIGN KEY (owner_admin_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB;

-- ------------------------------------------------------------
-- 4b. books
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS shelf_locations (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  code VARCHAR(50) NOT NULL,
  description VARCHAR(255) NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  owner_admin_id INT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_shelf_locations_owner_admin (owner_admin_id),
  UNIQUE KEY uq_shelf_location_owner_name (owner_admin_id, name),
  UNIQUE KEY uq_shelf_location_owner_code (owner_admin_id, code),
  CONSTRAINT fk_shelf_locations_owner_admin FOREIGN KEY (owner_admin_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS books (
  id INT AUTO_INCREMENT PRIMARY KEY,
  isbn VARCHAR(30) NULL,
  title VARCHAR(255) NOT NULL,
  author VARCHAR(255),
  category VARCHAR(100),
  subject VARCHAR(150),
  language_id INT NULL,
  grade_level VARCHAR(50),
  publisher VARCHAR(150),
  publish_year INT,
  price DECIMAL(10,2) NULL,
  currency_code CHAR(3) NOT NULL DEFAULT 'USD',
  shelf_location VARCHAR(50),
  shelf_location_id INT NULL,
  owner_admin_id INT NULL,
  total_copies INT NOT NULL DEFAULT 1,
  available_copies INT NOT NULL DEFAULT 1,
  description TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_books_shelf_location_id (shelf_location_id),
  KEY idx_books_owner_created (owner_admin_id, created_at),
  KEY idx_books_language_id (language_id),
  CONSTRAINT fk_books_shelf_location FOREIGN KEY (shelf_location_id)
    REFERENCES shelf_locations(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT fk_books_language FOREIGN KEY (language_id)
    REFERENCES languages(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT fk_books_owner_admin FOREIGN KEY (owner_admin_id)
    REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB;

-- ------------------------------------------------------------
-- 4b. categories (library catalog categories: CCB, Nov Books, Reference, Biblical)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS categories (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  code VARCHAR(20) NOT NULL,       -- short code e.g. CCB, NOV, REF, BIB
  description VARCHAR(255),
  owner_admin_id INT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_categories_owner_admin (owner_admin_id),
  UNIQUE KEY uq_categories_owner_name (owner_admin_id, name),
  UNIQUE KEY uq_categories_owner_code (owner_admin_id, code),
  CONSTRAINT fk_categories_owner_admin FOREIGN KEY (owner_admin_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB;

-- ------------------------------------------------------------
-- 4c. subjects (subjects under each category, at levels S1-S6)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS subjects (
  id INT AUTO_INCREMENT PRIMARY KEY,
  category_id INT NOT NULL,
  name VARCHAR(150) NOT NULL,
  level VARCHAR(5) NOT NULL DEFAULT 'S1',  -- S1 | S2 | S3 | S4 | S5 | S6
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE CASCADE,
  UNIQUE KEY uq_cat_subject_level (category_id, name, level)
) ENGINE=InnoDB;

-- ------------------------------------------------------------
-- 5. book_copies (each copy has unique code)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS book_copies (
  id INT AUTO_INCREMENT PRIMARY KEY,
  book_id INT NOT NULL,
  copy_code VARCHAR(30) NOT NULL UNIQUE,     -- HHRCCBMUG001 (new) or a preserved manual/legacy code
  -- Printed-label payload: HH1|<copyCode>|<title>|<author>|<category>|<subject>|<level>|<shelf>
  barcode_payload VARCHAR(255),
  status VARCHAR(20) NOT NULL DEFAULT 'AVAILABLE', -- AVAILABLE | UNAVAILABLE | BORROWED | RETIRED
  retired_reason VARCHAR(50),
  initial_condition VARCHAR(20) NULL DEFAULT NULL,
  current_condition VARCHAR(20) NULL DEFAULT NULL,
  initial_damage_description TEXT NULL,
  initial_condition_date TIMESTAMP NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (book_id) REFERENCES books(id) ON DELETE CASCADE,
  INDEX idx_copy_payload (barcode_payload)
) ENGINE=InnoDB;

-- ------------------------------------------------------------
-- 5b. barcode_sequences (atomic allocator for HHR suffixes)
--     One row per HHR + category code + author surname prefix.
--     Created lazily at runtime if an older database lacks it.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS barcode_sequences (
  prefix VARCHAR(32) NOT NULL,
  last_value INT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (prefix)
) ENGINE=InnoDB;

-- ------------------------------------------------------------
-- 6. borrowings
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS borrowings (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  copy_id INT NOT NULL,
  borrow_date DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  due_date DATETIME NOT NULL,
  condition_at_issue VARCHAR(20) NULL,
  condition_at_issue_date TIMESTAMP NULL,
  -- The borrowing period the librarian chose, in days. Stored alongside
  -- due_date so the agreed period is still known after the deadline passes
  -- and so it can be shown on the loan record. NULL on legacy rows.
  loan_days INT NULL,
  returned_date DATETIME NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'BORROWED', -- BORROWED | RETURNED | OVERDUE
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (copy_id) REFERENCES book_copies(id) ON DELETE CASCADE,
  -- The daily sweep reads active loans by due date; this keeps that scan cheap.
  KEY idx_borrowings_due (status, due_date)
) ENGINE=InnoDB;

-- ------------------------------------------------------------
-- 7. returns
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS returns (
  id INT AUTO_INCREMENT PRIMARY KEY,
  borrowing_id INT NOT NULL,
  user_id INT NOT NULL,
  book_id INT NOT NULL,
  copy_id INT NOT NULL,
  return_date DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  days_overdue INT DEFAULT 0,
  fine_amount DECIMAL(10,2) DEFAULT 0,
  item_condition VARCHAR(20) NULL,
  condition_note VARCHAR(255),
  handled_by INT, -- librarian user id
  condition_at_return VARCHAR(20) NULL,
  new_damage_description TEXT NULL,
  new_damage_date TIMESTAMP NULL,
  FOREIGN KEY (borrowing_id) REFERENCES borrowings(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id),
  FOREIGN KEY (book_id) REFERENCES books(id),
  FOREIGN KEY (copy_id) REFERENCES book_copies(id)
) ENGINE=InnoDB;

-- ------------------------------------------------------------
-- 7b. copy_condition_history (audited physical-copy assessments)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS copy_condition_history (
  id INT AUTO_INCREMENT PRIMARY KEY,
  copy_id INT NOT NULL,
  previous_condition VARCHAR(20) NULL,
  `condition` VARCHAR(20) NOT NULL,
  action VARCHAR(20) NOT NULL DEFAULT 'ASSESSMENT',
  description TEXT NULL,
  reason TEXT NULL,
  changed_by INT NULL,
  changed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (copy_id) REFERENCES book_copies(id) ON DELETE CASCADE,
  FOREIGN KEY (changed_by) REFERENCES users(id) ON DELETE SET NULL,
  INDEX idx_copy_condition_history (copy_id, changed_at)
) ENGINE=InnoDB;

-- ------------------------------------------------------------
-- 8. fines
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS fines (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  borrowing_id INT,
  amount DECIMAL(10,2) NOT NULL DEFAULT 0,
  currency_code CHAR(3) NOT NULL DEFAULT 'RWF',
  fine_type VARCHAR(20) NOT NULL DEFAULT 'OVERDUE',
  days_overdue INT DEFAULT 0,
  status VARCHAR(20) NOT NULL DEFAULT 'UNPAID', -- UNPAID | PAID | WAIVED
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (borrowing_id) REFERENCES borrowings(id) ON DELETE SET NULL,
  -- One row per loan per reason. The daily job updates this row instead of
  -- inserting a new one, and a return finalises the amount in place, so a
  -- repeated job run or a double-clicked return can never bill twice.
  UNIQUE KEY uq_fine_per_loan_type (borrowing_id, fine_type)
) ENGINE=InnoDB;

-- ------------------------------------------------------------
-- 9. payments
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS payments (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  fine_id INT,
  amount DECIMAL(10,2) NOT NULL,
  method VARCHAR(30) NOT NULL,  -- CASH | MOBILE_MONEY | BANK_TRANSFER
  reference VARCHAR(100),
  status VARCHAR(20) DEFAULT 'COMPLETED',
  paid_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  recorded_by INT,
  FOREIGN KEY (user_id) REFERENCES users(id),
  FOREIGN KEY (fine_id) REFERENCES fines(id) ON DELETE SET NULL
) ENGINE=InnoDB;

-- ------------------------------------------------------------
-- 10. ebooks
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ebooks (
  id INT AUTO_INCREMENT PRIMARY KEY,
  title VARCHAR(255) NOT NULL,
  author VARCHAR(255),
  subject VARCHAR(150),
  section VARCHAR(100),
  grade_level VARCHAR(50),
  isbn VARCHAR(50),
  qr_code VARCHAR(500),
  file_path VARCHAR(500),
  file_size BIGINT,
  format VARCHAR(10),  -- PDF | EPUB
  is_protected TINYINT(1) DEFAULT 0,  -- 1 = DRM-protected: students can read online but cannot download or copy
  access_mode VARCHAR(20) NOT NULL DEFAULT 'READ_ONLY',  -- READ_ONLY | READ_BORROW | BORROW_ONLY
  cover_image VARCHAR(500),
  uploaded_by INT,
  status VARCHAR(20) DEFAULT 'ACTIVE',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (uploaded_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB;

-- ------------------------------------------------------------
-- 11. bookmarks (e-reader bookmarks)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS bookmarks (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  ebook_id INT NOT NULL,
  page_number INT,
  note TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (ebook_id) REFERENCES ebooks(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- ------------------------------------------------------------
-- 12. retired_books (retirement history preserved)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS retired_books (
  id INT AUTO_INCREMENT PRIMARY KEY,
  book_id INT,
  copy_id INT,
  reason VARCHAR(50) NOT NULL,  -- DAMAGED | LOST | DECOMMISSIONED
  retired_by INT,
  notes VARCHAR(255),
  retired_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (book_id) REFERENCES books(id) ON DELETE SET NULL,
  FOREIGN KEY (copy_id) REFERENCES book_copies(id) ON DELETE SET NULL
) ENGINE=InnoDB;

-- ------------------------------------------------------------
-- 13. audit_logs
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS audit_logs (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT,
  action VARCHAR(100),
  entity_type VARCHAR(50),
  entity_id INT,
  details TEXT,
  ip_address VARCHAR(50),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB;

-- ------------------------------------------------------------
-- 14. notifications
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS notifications (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  type VARCHAR(50) NOT NULL, -- e.g. OVERDUE | REMINDER | APPROVED | REJECTED
  title VARCHAR(255) NOT NULL,
  message TEXT NOT NULL,
  data JSON NULL,
  -- The charge this notification is about, when there is one. A compensation
  -- message keeps pointing at its fine so the centre can render the CURRENT
  -- balance rather than the figure that was true when it was written. Deleting
  -- the fine leaves the message readable (ON DELETE SET NULL).
  fine_id INT NULL,
  is_read TINYINT(1) NOT NULL DEFAULT 0,
  -- "Keep this one". Bookmarks are never cleared automatically.
  is_bookmarked TINYINT(1) NOT NULL DEFAULT 0,
  -- Written at most once per event, enforced by the database. Callers supply
  -- '$.dedupe_key' in data, e.g. 'COMPENSATION:57' or 'REMINDER:412'. NULL
  -- (every ordinary notification) is not constrained, so normal messages are
  -- unaffected.
  dedupe_key VARCHAR(140) GENERATED ALWAYS AS (JSON_UNQUOTE(JSON_EXTRACT(data, '$.dedupe_key'))) STORED,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (fine_id) REFERENCES fines(id) ON DELETE SET NULL,
  INDEX idx_notif_user (user_id, is_read),
  INDEX idx_notif_fine (fine_id),
  INDEX idx_notif_bookmark (user_id, is_bookmarked),
  UNIQUE KEY uq_notif_dedupe (dedupe_key)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS messages (
  id INT AUTO_INCREMENT PRIMARY KEY,
  sender_id INT NOT NULL,
  recipient_id INT NOT NULL,
  subject VARCHAR(255) NOT NULL,
  body TEXT NOT NULL,
  is_read TINYINT(1) NOT NULL DEFAULT 0,
  sender_deleted TINYINT(1) NOT NULL DEFAULT 0,
  recipient_deleted TINYINT(1) NOT NULL DEFAULT 0,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (recipient_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX idx_msg_sender (sender_id, sender_deleted, created_at),
  INDEX idx_msg_recipient (recipient_id, is_read)
) ENGINE=InnoDB;

-- ------------------------------------------------------------
-- DEAR Book Club memberships
-- Club categories are intentionally fixed; member profiles remain in users.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS dear_book_club_memberships (
  id INT AUTO_INCREMENT PRIMARY KEY,
  student_user_id INT NOT NULL,
  category ENUM('READING', 'WRITING', 'CHESS', 'SCRABBLE') NOT NULL,
  status ENUM('ACTIVE', 'COMPLETED', 'TRANSFERRED') NOT NULL DEFAULT 'ACTIVE',
  joined_at DATE NOT NULL,
  completed_at DATE NULL,
  transferred_at DATE NULL,
  destination_category ENUM('READING', 'WRITING', 'CHESS', 'SCRABBLE') NULL,
  transfer_reason TEXT NULL,
  favorite_genre VARCHAR(100) NULL,
  notes TEXT NULL,
  transferred_from_membership_id INT NULL,
  created_by INT NULL,
  updated_by INT NULL,
  active_student_category VARCHAR(64)
    GENERATED ALWAYS AS (
      CASE WHEN status = 'ACTIVE' THEN CONCAT(category, ':', student_user_id) ELSE NULL END
    ) STORED,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_dear_club_student
    FOREIGN KEY (student_user_id) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_dear_club_previous_membership
    FOREIGN KEY (transferred_from_membership_id) REFERENCES dear_book_club_memberships(id) ON DELETE SET NULL,
  CONSTRAINT fk_dear_club_created_by
    FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_dear_club_updated_by
    FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL,
  UNIQUE KEY uq_dear_club_active_student_category (active_student_category),
  KEY idx_dear_club_category_status_joined (category, status, joined_at),
  KEY idx_dear_club_student_history (student_user_id, created_at),
  KEY idx_dear_club_destination (destination_category, transferred_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ------------------------------------------------------------
-- Categories: professional catalog categories (CCB, Nov, Reference, Biblical)
-- ------------------------------------------------------------
INSERT IGNORE INTO categories (name, code, description) VALUES
  ('CCB', 'CCB', 'Classical Conversations Books'),
  ('Nov Books', 'NOV', 'Novel books'),
  ('Reference Books', 'REF', 'Reference and dictionary books'),
  ('Biblical Books', 'BIB', 'Biblical and spiritual books');

-- ------------------------------------------------------------
-- Subjects per category at levels S1-S6
-- (INSERT IGNORE skips (category, name, level) combos already present)
-- ------------------------------------------------------------
INSERT IGNORE INTO subjects (category_id, name, level)
SELECT c.id, s.name, l.level
FROM categories c
CROSS JOIN (
  SELECT 'Kinyarwanda' AS name UNION SELECT 'English' UNION SELECT 'French' UNION
  SELECT 'Maths' UNION SELECT 'Physics' UNION SELECT 'Biology' UNION SELECT 'Chemistry' UNION
  SELECT 'ICT' UNION SELECT 'Entrepreneurships' UNION SELECT 'History' UNION SELECT 'Geography' UNION
  SELECT 'Literature' UNION SELECT 'Religion' UNION SELECT 'General'
) s
CROSS JOIN (SELECT 'S1' AS level UNION SELECT 'S2' UNION SELECT 'S3' UNION SELECT 'S4' UNION SELECT 'S5' UNION SELECT 'S6') l;

-- ============================================================
-- Seed Data
-- NOTE: Demo users, cards, and sample books are inserted by
-- running database/seed.sql AFTER this schema. Do not insert
-- users here (bcrypt hashes are generated in seed.sql).
-- ============================================================

INSERT INTO roles (name, description, is_admin, responsibility) VALUES
  ('SUPER_ADMIN', 'Unrestricted system administrator', 1, 'ALL'),
  ('SECONDARY_ADMIN', 'Secondary education administrator', 1, 'SECONDARY'),
  ('TVET_ADMIN', 'Technical and vocational education administrator', 1, 'TVET'),
  ('LIBRARIAN', 'Legacy system administrator', 1, 'ALL'),
  ('STUDENT', 'Student borrower', 0, 'NONE'),
  ('TEACHER', 'Teacher borrower', 0, 'NONE'),
  ('GUEST', 'Temporary guest borrower', 0, 'NONE')
ON DUPLICATE KEY UPDATE
  description = VALUES(description),
  is_admin = VALUES(is_admin),
  responsibility = VALUES(responsibility);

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

-- ============================================================
-- Sample Books (optional starter data)
-- ============================================================
INSERT IGNORE INTO books (isbn, title, author, category, publisher, publish_year, shelf_location, total_copies, available_copies)
VALUES
  ('9780000000001', 'Mathematics Grade 6', 'Author A', 'Mathematics', 'Hope Press', 2021, 'A-1', 3, 3),
  ('9780000000002', 'English Literature', 'Author B', 'English', 'Hope Press', 2020, 'B-2', 2, 2),
  ('9780000000003', 'Physics Basics', 'Author C', 'Science', 'National Pub', 2022, 'C-3', 4, 4);

INSERT IGNORE INTO shelf_locations (name, code, description, is_active)
SELECT DISTINCT TRIM(shelf_location), UPPER(TRIM(shelf_location)), 'Imported from existing book records', 1
FROM books
WHERE shelf_location IS NOT NULL
  AND TRIM(shelf_location) <> ''
  AND UPPER(TRIM(shelf_location)) <> 'DIGITAL';

UPDATE books b
JOIN shelf_locations sl ON UPPER(TRIM(b.shelf_location)) = sl.code
SET b.shelf_location_id = sl.id
WHERE b.shelf_location_id IS NULL
  AND b.shelf_location IS NOT NULL
  AND TRIM(b.shelf_location) <> ''
  AND UPPER(TRIM(b.shelf_location)) <> 'DIGITAL';

-- Create copies for sample books if they don't exist
INSERT IGNORE INTO book_copies (book_id, copy_code, status)
SELECT b.id, CONCAT('BOOK', LPAD(b.id, 3, '0'), '-C', c.n), 'AVAILABLE'
FROM books b
JOIN (SELECT 1 n UNION SELECT 2 UNION SELECT 3 UNION SELECT 4) c
  ON c.n <= b.total_copies;
