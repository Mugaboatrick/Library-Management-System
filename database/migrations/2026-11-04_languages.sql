-- ============================================================
-- Languages Management
-- ------------------------------------------------------------
-- Central, librarian-managed list of book languages. Books link to a
-- language by id so Add New Book, Edit Book, Book Details and Excel
-- import all read from the same source of truth.
--
-- Books that existed before this migration keep language_id = NULL;
-- the relationship is optional on the column so no legacy record is
-- disturbed, while new books are validated in the API and UI.
-- ============================================================

USE hope_haven_library;

CREATE TABLE IF NOT EXISTS languages (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  code VARCHAR(20) NULL,
  description VARCHAR(255) NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_language_name (name),
  UNIQUE KEY uq_language_code (code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

ALTER TABLE books
  ADD COLUMN language_id INT NULL AFTER subject,
  ADD KEY idx_books_language_id (language_id),
  ADD CONSTRAINT fk_books_language
    FOREIGN KEY (language_id) REFERENCES languages(id)
    ON DELETE RESTRICT ON UPDATE CASCADE;
