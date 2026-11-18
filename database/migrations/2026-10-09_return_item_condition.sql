-- Record return condition independently of any fine so every damaged book
-- appears in reports, including books with no replacement price.
ALTER TABLE returns ADD COLUMN item_condition VARCHAR(20) NULL AFTER fine_amount;
