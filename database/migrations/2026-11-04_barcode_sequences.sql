-- ============================================================
-- Atomic allocator for the three-digit suffix of HHR barcodes.
--
-- Barcode format: HHR + category code + author surname + NNN
-- One row per HHR + category code + author surname prefix. The
-- application also creates this table lazily at runtime, so this
-- migration is safe to run on an existing database.
-- ============================================================

USE hope_haven_library;

CREATE TABLE IF NOT EXISTS barcode_sequences (
  prefix VARCHAR(32) NOT NULL,
  last_value INT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (prefix)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
