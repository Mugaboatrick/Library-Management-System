const MAX_BOOK_PRICE = 99999999.99;

function isValidBookPrice(value) {
  if (value === null || value === undefined || value === '') return true;
  const normalized = String(value).trim();
  return /^\d{1,8}(?:\.\d{1,2})?$/.test(normalized)
    && Number.isFinite(Number(normalized))
    && Number(normalized) <= MAX_BOOK_PRICE;
}

module.exports = { isValidBookPrice, MAX_BOOK_PRICE };
