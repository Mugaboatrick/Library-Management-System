const test = require('node:test');
const assert = require('node:assert/strict');
const { isValidBookPrice } = require('../utils/bookPrice');
const { calculateOfficialCharge } = require('../utils/fineUtils');

test('book prices allow optional non-negative decimal amounts up to two places', () => {
  for (const value of [null, '', '0', '12.50', '99999999.99']) {
    assert.equal(isValidBookPrice(value), true, `${value} should be valid`);
  }

  for (const value of ['-1', '12.501', '100000000', 'abc', '1e3']) {
    assert.equal(isValidBookPrice(value), false, `${value} should be rejected`);
  }
});

test('compensation uses the book currency and applies the required percentages', () => {
  const damaged = calculateOfficialCharge('DAMAGED', '12.50', 'USD');
  const severelyDamaged = calculateOfficialCharge('SEVERELY_DAMAGED', '12.50', 'USD');
  const lost = calculateOfficialCharge('LOST', '12.50', 'USD');
  const legacyRwf = calculateOfficialCharge('LOST', '25000.00', 'RWF');

  assert.equal(damaged.charge, 6.25);
  assert.equal(damaged.currencyCode, 'USD');
  assert.equal(severelyDamaged.charge, 12.5);
  assert.equal(severelyDamaged.currencyCode, 'USD');
  assert.equal(lost.charge, 12.5);
  assert.equal(lost.currencyCode, 'USD');
  assert.equal(legacyRwf.charge, 25000);
  assert.equal(legacyRwf.currencyCode, 'RWF');
});
