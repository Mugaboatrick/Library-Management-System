/**
 * Shared category matching for the list endpoints.
 *
 * The `categories` table stores BOTH a short code (CCB / NOV / REF / BIB) and
 * a display name ("Biblical Books"), but the catalogue tables store the NAME:
 *
 *     books.category  = 'Biblical Books'
 *     ebooks.section  = 'Reference Books'
 *
 * Dropdowns across the app send whichever value they happen to hold - the
 * catalogue filter buttons send the CODE, the admin dropdowns send the NAME.
 * Comparing the raw value straight against the column therefore made
 * `?category=BIB` match nothing at all, and the list came back empty even
 * though the books were right there.
 *
 * This helper resolves either form to the set of values that identify the
 * category, so the filter matches the column case- and whitespace-insensitively.
 */
const { pool } = require('../config/db');

const CACHE_MS = 60 * 1000;
let cache = null;
let cachedAt = 0;

const loadCategories = async () => {
  if (cache && Date.now() - cachedAt < CACHE_MS) return cache;
  const [rows] = await pool.query('SELECT id, name, code FROM categories ORDER BY id');
  cache = rows;
  cachedAt = Date.now();
  return rows;
};

/**
 * Resolve a requested category to the lowercase set of values that identify it.
 * Accepts a code ("BIB") or a name ("Biblical Books"); unknown values fall back
 * to matching themselves so a stray filter still behaves predictably.
 *
 * @param {string|number|null|undefined} raw
 * @returns {Promise<string[]>} lowercase matchers
 */
const categoryMatchers = async (raw) => {
  const value = String(raw ?? '').trim();
  if (!value) return [];

  const key = value.toLowerCase();
  const matchers = new Set([key]);

  try {
    const rows = await loadCategories();
    const match = rows.find((c) => (
      String(c.code ?? '').trim().toLowerCase() === key
      || String(c.name ?? '').trim().toLowerCase() === key
    ));
    if (match) {
      matchers.add(String(match.name ?? '').trim().toLowerCase());
      matchers.add(String(match.code ?? '').trim().toLowerCase());
    }
  } catch {
    // The categories table is only a convenience here - never fail a list
    // request because it could not be read.
  }

  return [...matchers];
};

/** Drop the cached categories (call after a category is added/renamed). */
const invalidateCategoryCache = () => {
  cache = null;
  cachedAt = 0;
};

module.exports = { categoryMatchers, invalidateCategoryCache };
