const fs = require('fs');
const path = require('path');
const { pool } = require('../config/db');

// Persisted global settings for the library (e.g. whether members may also
// sign in with email & password when QR scanning is not available).
const CONFIG_PATH = path.join(__dirname, '..', 'config', 'emailLogin.json');

const DEFAULT_EMAIL_LOGIN = false; // off by default — only the manager (librarian) grants access
const SIDEBAR_LINK_KEYS = new Set([
  'users',
  'education',
  'qr-cards',
  'books',
  'retired-books',
  'categories',
  'borrow',
  'borrowings',
  'fines',
  'notifications',
  'ebooks',
  'reports',
  'settings',
  'dear-book-club',
  'contact',
  'help',
  'home',
  'catalog',
  'about',
  'features'
]);

const parseSidebarLinks = (value) => {
  const parsed = typeof value === 'string' ? JSON.parse(value) : value;
  return Array.isArray(parsed)
    ? [...new Set(parsed.filter((key) => typeof key === 'string' && SIDEBAR_LINK_KEYS.has(key)))]
    : [];
};

function readConfig() {
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
    }
  } catch (e) {
    // fall through to defaults
  }
  return { allowEmailLogin: DEFAULT_EMAIL_LOGIN };
}

function writeConfig(config) {
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2));
}

// Public: tells the login page whether members may use email & password
exports.isEmailLoginAllowed = () => readConfig().allowEmailLogin === true;

exports.getEmailLogin = (req, res) => {
  res.json({ success: true, allowEmailLogin: exports.isEmailLoginAllowed() });
};

// Librarian-only: grant/revoke the email & password login option for members
exports.setEmailLogin = (req, res) => {
  const { allowEmailLogin } = req.body;
  writeConfig({ allowEmailLogin: allowEmailLogin === true });
  res.json({
    success: true,
    allowEmailLogin: allowEmailLogin === true,
    message: allowEmailLogin
      ? 'Members can now sign in with email & password.'
      : 'Email & password login for members has been disabled (QR scanning only).'
  });
};

exports.getSidebarNavigation = async (req, res) => {
  try {
    const [rows] = await pool.query(
      'SELECT sidebar_links FROM user_sidebar_preferences WHERE user_id = ?',
      [req.user.id]
    );
    return res.json({
      success: true,
      links: rows.length ? parseSidebarLinks(rows[0].sidebar_links) : []
    });
  } catch (error) {
    console.error('Get sidebar navigation error:', error);
    return res.status(500).json({ success: false, message: 'Could not load sidebar preferences.' });
  }
};

exports.setSidebarNavigation = async (req, res) => {
  const links = req.body?.links;
  if (
    !Array.isArray(links)
    || links.length > SIDEBAR_LINK_KEYS.size
    || links.some((key) => typeof key !== 'string' || !SIDEBAR_LINK_KEYS.has(key))
    || new Set(links).size !== links.length
  ) {
    return res.status(400).json({ success: false, message: 'Choose valid Dashboard links without duplicates.' });
  }

  try {
    await pool.query(
      `INSERT INTO user_sidebar_preferences (user_id, sidebar_links)
       VALUES (?, ?)
       ON DUPLICATE KEY UPDATE sidebar_links = VALUES(sidebar_links)`,
      [req.user.id, JSON.stringify(links)]
    );
    return res.json({ success: true, links });
  } catch (error) {
    console.error('Save sidebar navigation error:', error);
    return res.status(500).json({ success: false, message: 'Could not save sidebar preferences.' });
  }
};