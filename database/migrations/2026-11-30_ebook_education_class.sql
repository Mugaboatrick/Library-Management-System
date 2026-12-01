-- Link e-books to the selected education category and its registered
-- secondary class or vocational level. Existing rows remain unassigned.
USE hope_haven_library;

ALTER TABLE ebooks
  ADD COLUMN educational_category_id INT NULL AFTER grade_level,
  ADD COLUMN secondary_class_id INT NULL AFTER educational_category_id,
  ADD COLUMN vocational_level_id INT NULL AFTER secondary_class_id,
  ADD KEY idx_ebooks_education_category (educational_category_id),
  ADD KEY idx_ebooks_secondary_class (secondary_class_id),
  ADD KEY idx_ebooks_vocational_level (vocational_level_id),
  ADD CONSTRAINT fk_ebooks_education_category
    FOREIGN KEY (educational_category_id) REFERENCES educational_categories(id) ON DELETE SET NULL,
  ADD CONSTRAINT fk_ebooks_secondary_class
    FOREIGN KEY (secondary_class_id) REFERENCES secondary_classes(id) ON DELETE SET NULL,
  ADD CONSTRAINT fk_ebooks_vocational_level
    FOREIGN KEY (vocational_level_id) REFERENCES vocational_levels(id) ON DELETE SET NULL;
