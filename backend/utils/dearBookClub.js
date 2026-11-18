const CLUB_CATEGORIES = Object.freeze([
  { key: 'reading', value: 'READING', name: 'Reading' },
  { key: 'writing', value: 'WRITING', name: 'Writing' },
  { key: 'chess', value: 'CHESS', name: 'Chess' },
  { key: 'scrabble', value: 'SCRABBLE', name: 'Scrabble' }
]);

const MEMBERSHIP_STATUSES = Object.freeze(['ACTIVE', 'COMPLETED', 'TRANSFERRED']);
const categoriesByKey = new Map(CLUB_CATEGORIES.map((category) => [category.key, category]));
const categoriesByValue = new Map(CLUB_CATEGORIES.map((category) => [category.value, category]));

function resolveClubCategory(value) {
  const normalized = String(value || '').trim().toUpperCase();
  return categoriesByKey.get(normalized.toLowerCase()) || categoriesByValue.get(normalized) || null;
}

function parseMembershipDate(value, label) {
  const date = String(value || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return { valid: false, message: `${label} must use YYYY-MM-DD format.` };
  }
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    return { valid: false, message: `${label} must be a valid calendar date.` };
  }
  return { valid: true, value: date };
}

function parsePage(value, fallback = 1) {
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function parseLimit(value, fallback = 50, maximum = 1000) {
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed > 0 ? Math.min(parsed, maximum) : fallback;
}

module.exports = {
  CLUB_CATEGORIES,
  MEMBERSHIP_STATUSES,
  resolveClubCategory,
  parseMembershipDate,
  parsePage,
  parseLimit
};
