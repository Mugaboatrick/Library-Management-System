// Shared ISBN normalization and validation rules.
// An empty ISBN is valid; optional field. Hyphens/spaces are display only.
function normalizeISBN(value) {
  if (value === null || value === undefined) return '';
  return String(value).replace(/[-\s]/g, '').toUpperCase();
}

function isValidISBN(value) {
  const isbn = normalizeISBN(value);
  if (isbn === '') return true;

  if (isbn.length === 10) {
    if (!/^\d{9}[\dX]$/.test(isbn)) return false;
    let sum = 0;
    for (let i = 0; i < 9; i++) sum += (10 - i) * Number(isbn[i]);
    const check = isbn[9] === 'X' ? 10 : Number(isbn[9]);
    sum += check; // weight 1 at position 10
    return sum % 11 === 0;
  }

  if (isbn.length === 13) {
    if (!/^\d{13}$/.test(isbn)) return false;
    let sum = 0;
    for (let i = 0; i < 12; i++) sum += Number(isbn[i]) * (i % 2 === 0 ? 1 : 3);
    const expected = (10 - (sum % 10)) % 10;
    return expected === Number(isbn[12]);
  }

  return false;
}

module.exports = { normalizeISBN, isValidISBN };
