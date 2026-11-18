export function formatCurrency(amount, currencyCode = 'RWF') {
  const value = Number(amount);
  if (!Number.isFinite(value)) return '—';

  const formatted = value.toLocaleString('en-US', {
    minimumFractionDigits: currencyCode === 'USD' ? 2 : 0,
    maximumFractionDigits: 2,
  });
  return currencyCode === 'USD' ? `$${formatted} USD` : `${formatted} ${currencyCode}`;
}

export function formatCurrencyTotals(totals = {}) {
  const entries = Object.entries(totals)
    .filter(([, amount]) => Number(amount) > 0)
    .map(([currencyCode, amount]) => formatCurrency(amount, currencyCode));
  return entries.length ? entries.join(' + ') : formatCurrency(0, 'RWF');
}
