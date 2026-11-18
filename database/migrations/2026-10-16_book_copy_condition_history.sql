-- Track initial book copy condition (recorded when a copy is added) and
-- condition changes over time (condition at issue, condition at return,
-- newly identified damage). This lets the library distinguish pre-existing
-- damage from damage that occurred during a borrowing period, so borrowers
-- are never charged for damage that existed before they borrowed the copy.

-- Book copy: initial condition and damage description
ALTER TABLE book_copies
  ADD COLUMN initial_condition VARCHAR(20) NOT NULL DEFAULT 'GOOD' AFTER status,
  ADD COLUMN initial_damage_description TEXT NULL AFTER initial_condition,
  ADD COLUMN initial_condition_date TIMESTAMP NULL AFTER initial_damage_description;

-- Borrowing: condition confirmed when the copy is issued to the borrower
ALTER TABLE borrowings
  ADD COLUMN condition_at_issue VARCHAR(20) NULL AFTER due_date,
  ADD COLUMN condition_at_issue_date TIMESTAMP NULL AFTER condition_at_issue;

-- Return: condition assessed when the copy comes back, plus any NEW damage
ALTER TABLE returns
  ADD COLUMN condition_at_return VARCHAR(20) NULL AFTER item_condition,
  ADD COLUMN new_damage_description TEXT NULL AFTER condition_at_return,
  ADD COLUMN new_damage_date TIMESTAMP NULL AFTER new_damage_description;

-- Condition history: every condition change for a copy, with who changed it
CREATE TABLE IF NOT EXISTS copy_condition_history (
  id INT AUTO_INCREMENT PRIMARY KEY,
  copy_id INT NOT NULL,
  `condition` VARCHAR(20) NOT NULL,
  description TEXT NULL,
  changed_by INT NULL,
  changed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (copy_id) REFERENCES book_copies(id) ON DELETE CASCADE,
  FOREIGN KEY (changed_by) REFERENCES users(id) ON DELETE SET NULL,
  INDEX idx_copy_condition_history (copy_id, changed_at)
);
