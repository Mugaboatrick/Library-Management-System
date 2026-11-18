-- Creates the DEAR Book Club membership archive without changing user accounts.
-- Take and verify a database backup before applying this migration.
USE hope_haven_library;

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

SELECT 'DEAR Book Club membership table is ready.' AS result;
