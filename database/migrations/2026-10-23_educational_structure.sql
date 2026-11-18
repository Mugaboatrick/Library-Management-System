-- ============================================================
-- Educational Structure for Student Management
-- ============================================================
-- Adds educational categories, classes, levels, academic
-- combinations, vocational programs, and student assignment
-- tables. All existing user data is preserved.

-- ------------------------------------------------------------
-- 1. Educational Categories (pathway type)
-- Secondary Education OR Technical & Vocational Education
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS educational_categories (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL UNIQUE,
  pathway ENUM('SECONDARY', 'VOCATIONAL') NOT NULL,
  description VARCHAR(255),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;

-- ------------------------------------------------------------
-- 2. Secondary Classes (S1 - S6)
-- Belongs to Secondary Education category
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS secondary_classes (
  id INT AUTO_INCREMENT PRIMARY KEY,
  educational_category_id INT NOT NULL,
  name VARCHAR(10) NOT NULL UNIQUE,  -- S1, S2, ... S6
  description VARCHAR(255),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (educational_category_id) REFERENCES educational_categories(id) ON DELETE CASCADE,
  UNIQUE KEY uq_edu_cat_class (educational_category_id, name)
) ENGINE=InnoDB;

-- ------------------------------------------------------------
-- 3. Academic Combinations (MPG, MCB, PCB, etc.)
-- Belongs to a Secondary Class
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS academic_combinations (
  id INT AUTO_INCREMENT PRIMARY KEY,
  secondary_class_id INT NOT NULL,
  name VARCHAR(50) NOT NULL,
  description VARCHAR(255),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (secondary_class_id) REFERENCES secondary_classes(id) ON DELETE CASCADE,
  UNIQUE KEY uq_class_combination (secondary_class_id, name)
) ENGINE=InnoDB;

-- ------------------------------------------------------------
-- 4. Vocational Levels (Level 3, Level 4, Level 5)
-- Belongs to Technical & Vocational Education category
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS vocational_levels (
  id INT AUTO_INCREMENT PRIMARY KEY,
  educational_category_id INT NOT NULL,
  name VARCHAR(20) NOT NULL UNIQUE,  -- Level 3, Level 4, Level 5
  description VARCHAR(255),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (educational_category_id) REFERENCES educational_categories(id) ON DELETE CASCADE,
  UNIQUE KEY uq_edu_cat_level (educational_category_id, name)
) ENGINE=InnoDB;

-- ------------------------------------------------------------
-- 5. Vocational Programs (SOD, etc.)
-- Belongs to a Vocational Level
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS vocational_programs (
  id INT AUTO_INCREMENT PRIMARY KEY,
  vocational_level_id INT NOT NULL,
  name VARCHAR(100) NOT NULL,
  code VARCHAR(20),
  description VARCHAR(255),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (vocational_level_id) REFERENCES vocational_levels(id) ON DELETE CASCADE,
  UNIQUE KEY uq_level_program (vocational_level_id, name)
) ENGINE=InnoDB;

-- ------------------------------------------------------------
-- 6. Student Educational Assignment
-- Links a student user to their educational pathway,
-- class/level, and academic combination or program
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS student_educational_assignment (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL UNIQUE,
  educational_category_id INT NOT NULL,
  secondary_class_id INT NULL,
  academic_combination_id INT NULL,
  vocational_level_id INT NULL,
  vocational_program_id INT NULL,
  assigned_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (educational_category_id) REFERENCES educational_categories(id),
  FOREIGN KEY (secondary_class_id) REFERENCES secondary_classes(id) ON DELETE SET NULL,
  FOREIGN KEY (academic_combination_id) REFERENCES academic_combinations(id) ON DELETE SET NULL,
  FOREIGN KEY (vocational_level_id) REFERENCES vocational_levels(id) ON DELETE SET NULL,
  FOREIGN KEY (vocational_program_id) REFERENCES vocational_programs(id) ON DELETE SET NULL
) ENGINE=InnoDB;

-- ------------------------------------------------------------
-- 7. Add educational columns to users table
-- ------------------------------------------------------------
ALTER TABLE users
  ADD COLUMN educational_category_id INT NULL AFTER class_name,
  ADD COLUMN secondary_class_id INT NULL AFTER educational_category_id,
  ADD COLUMN academic_combination_id INT NULL AFTER secondary_class_id,
  ADD COLUMN vocational_level_id INT NULL AFTER academic_combination_id,
  ADD COLUMN vocational_program_id INT NULL AFTER vocational_level_id,
  ADD CONSTRAINT fk_users_edu_cat FOREIGN KEY (educational_category_id) REFERENCES educational_categories(id) ON DELETE SET NULL,
  ADD CONSTRAINT fk_users_sec_class FOREIGN KEY (secondary_class_id) REFERENCES secondary_classes(id) ON DELETE SET NULL,
  ADD CONSTRAINT fk_users_acad_combo FOREIGN KEY (academic_combination_id) REFERENCES academic_combinations(id) ON DELETE SET NULL,
  ADD CONSTRAINT fk_users_voc_level FOREIGN KEY (vocational_level_id) REFERENCES vocational_levels(id) ON DELETE SET NULL,
  ADD CONSTRAINT fk_users_voc_program FOREIGN KEY (vocational_program_id) REFERENCES vocational_programs(id) ON DELETE SET NULL;

-- ------------------------------------------------------------
-- 8. Seed default educational data
-- ------------------------------------------------------------

-- Educational Categories
INSERT IGNORE INTO educational_categories (name, pathway, description) VALUES
  ('Secondary Education', 'SECONDARY', 'Ordinary and Advanced level secondary schooling (S1 to S6)'),
  ('Technical and Vocational Education', 'VOCATIONAL', 'Technical and vocational education and training (Levels 3 to 5)');

-- Secondary Classes (under Secondary Education)
INSERT IGNORE INTO secondary_classes (educational_category_id, name, description)
SELECT ec.id, c.name, c.description
FROM educational_categories ec
CROSS JOIN (
  SELECT 'S1' AS name, 'Senior One' AS description UNION ALL
  SELECT 'S2', 'Senior Two' UNION ALL
  SELECT 'S3', 'Senior Three' UNION ALL
  SELECT 'S4', 'Senior Four' UNION ALL
  SELECT 'S5', 'Senior Five' UNION ALL
  SELECT 'S6', 'Senior Six'
) c
WHERE ec.pathway = 'SECONDARY';

-- Academic Combinations (under Secondary Classes)
-- MPG, MCB, PCB under S5 and S6 (typical advanced level combinations)
INSERT IGNORE INTO academic_combinations (secondary_class_id, name, description)
SELECT sc.id, ac.name, ac.description
FROM secondary_classes sc
JOIN educational_categories ec ON sc.educational_category_id = ec.id
CROSS JOIN (
  SELECT 'MPG' AS name, 'Mathematics, Physics, Geography' AS description UNION ALL
  SELECT 'MCB', 'Mathematics, Chemistry, Biology' UNION ALL
  SELECT 'PCB', 'Physics, Chemistry, Biology'
) ac
WHERE ec.pathway = 'SECONDARY' AND sc.name IN ('S5', 'S6');

-- Vocational Levels (under Technical & Vocational Education)
INSERT IGNORE INTO vocational_levels (educational_category_id, name, description)
SELECT ec.id, vl.name, vl.description
FROM educational_categories ec
CROSS JOIN (
  SELECT 'Level 3' AS name, 'Technical and Vocational Level 3' AS description UNION ALL
  SELECT 'Level 4', 'Technical and Vocational Level 4' UNION ALL
  SELECT 'Level 5', 'Technical and Vocational Level 5'
) vl
WHERE ec.pathway = 'VOCATIONAL';

-- Vocational Programs (under Vocational Levels)
INSERT IGNORE INTO vocational_programs (vocational_level_id, name, code, description)
SELECT vl.id, vp.name, vp.code, vp.description
FROM vocational_levels vl
JOIN educational_categories ec ON vl.educational_category_id = ec.id
CROSS JOIN (
  SELECT 'SOD' AS name, 'SOD' AS code, 'Secretarial and Office Duties' AS description UNION ALL
  SELECT 'Carpentry' AS name, 'CARP' AS code, 'Carpentry and Joinery' AS description UNION ALL
  SELECT 'Electricity' AS name, 'ELEC' AS code, 'Electrical Installation' AS description
) vp
WHERE ec.pathway = 'VOCATIONAL' AND vl.name IN ('Level 3', 'Level 4', 'Level 5');

-- ============================================================
-- End of migration
-- ============================================================
