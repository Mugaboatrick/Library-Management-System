-- Stores each librarian's Dashboard Quick Access links for reuse in the Sidebar.
-- Take and verify a database backup before applying this additive migration.
USE hope_haven_library;

CREATE TABLE IF NOT EXISTS user_sidebar_preferences (
  user_id INT NOT NULL PRIMARY KEY,
  sidebar_links JSON NOT NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_user_sidebar_preferences_user
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

SELECT 'Librarian sidebar preferences table is ready.' AS result;
