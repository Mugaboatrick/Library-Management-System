-- Preserve every existing amount as RWF; never infer or apply an exchange rate.
-- New book prices are entered as USD by the application.
ALTER TABLE books
  ADD COLUMN currency_code CHAR(3) NOT NULL DEFAULT 'RWF' AFTER price;
ALTER TABLE books
  ALTER COLUMN currency_code SET DEFAULT 'USD';

-- Existing fines/payments were recorded in RWF. Compensation created from
-- USD-priced books is stored in USD; overdue fines remain RWF.
ALTER TABLE fines
  ADD COLUMN currency_code CHAR(3) NOT NULL DEFAULT 'RWF' AFTER amount;

SELECT 'Existing book prices and fines retained as RWF; new book prices default to USD.' AS result;
