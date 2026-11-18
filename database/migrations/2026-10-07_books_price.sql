-- Add the book price to the main book record.
--
-- The price is the book's replacement value. It is the basis for condition
-- fines at return time: a LOST book charges the full price, a DAMAGED book
-- charges a proportion of it, so the librarian never has to look the price up
-- while processing a return. Books without a price keep the flat fallback
-- rates (DAMAGE_FINE_RATE / LOSS_FINE_RATE).

ALTER TABLE books ADD COLUMN price DECIMAL(10,2) NULL AFTER publish_year;
