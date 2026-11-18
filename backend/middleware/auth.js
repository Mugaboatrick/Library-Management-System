const jwt = require('jsonwebtoken');
const { pool } = require('../config/db');
const {
  normalizeRole,
  resolveUserRole,
  isConfirmedSuperAdmin
} = require('../utils/userRoles');
const { clearSessionCookie, readSessionCookie, setSessionCookie } = require('../utils/sessionCookie');

// Routes a member whose account is still on a temporary password may reach.
// Everything else is refused until they choose their own password.
const PASSWORD_SETUP_ALLOWLIST = [
  '/api/auth/change-password',
  '/api/auth/me',
  '/api/auth/logout'
];

// Routes a BLOCKED member may still reach.
//
// A block stops someone borrowing and browsing the catalogue. It must NOT stop
// them finding out why, or paying it off: refusing those too would leave them
// unable to read the notice that tells them what they owe, unable to see the
// charge, and unable to settle it — a deadlock with no way out except knowing to
// ask a librarian unprompted. So a blocked account keeps full access to
// everything needed to resolve the block, and nothing else.
//
// Book borrowing is deliberately NOT here: /api/borrowings/* stays closed.
const BLOCKED_ALLOWLIST = [
  '/api/auth/me',
  '/api/auth/logout',
  // Why am I blocked, and what is owed?
  '/api/notifications',
  '/api/fines/mine',
  // Settle it.
  '/api/fines/mine/pay-all',
  // Allow blocked users to attempt borrowing so the borrow controller
  // can return the detailed blocking reason (lost book, damaged book, etc.)
  '/api/borrowings/borrow'
];

const isAllowedFor = (allowlist, url) => allowlist.some((p) => (url || '').startsWith(p));

// Authentication middleware - verifies JWT and loads user
async function auth(req, res, next) {
  try {
    let token;
    let tokenSource = 'cookie';
    const header = req.headers.authorization;
    if (header && header.startsWith('Bearer ')) {
      token = header.split(' ')[1];
      tokenSource = 'bearer';
    } else {
      token = readSessionCookie(req);
    }

    if (!token) {
      return res.status(401).json({ success: false, message: 'No token provided' });
    }
    let decoded;
    try {
      decoded = jwt.verify(token, process.env.JWT_SECRET);
    } catch (err) {
      clearSessionCookie(res);
      return res.status(401).json({ success: false, message: 'Invalid or expired token' });
    }

    const [rows] = await pool.query(
      `SELECT u.id, u.first_name, u.last_name, u.email, u.phone, u.role, u.role_id,
              u.customer_id, u.class_name, u.status, u.must_change_password, u.session_version,
              (u.must_change_password = 1 AND u.temporary_password_expires_at IS NOT NULL
                AND u.temporary_password_expires_at <= NOW()) AS temporary_password_expired
       FROM users u WHERE u.id = ?`,
      [decoded.id]
    );

    if (rows.length === 0) {
      clearSessionCookie(res);
      return res.status(401).json({ success: false, message: 'User not found' });
    }

    const user = rows[0];
    if (Number(decoded.session_version || 0) !== Number(user.session_version || 0)) {
      clearSessionCookie(res);
      return res.status(401).json({
        success: false,
        code: 'SESSION_INVALIDATED',
        message: 'Your session has been invalidated. Please sign in again.'
      });
    }
    const resolvedRole = await resolveUserRole(pool, user);
    if (!resolvedRole) {
      clearSessionCookie(res);
      return res.status(403).json({
        success: false,
        code: 'INVALID_ROLE',
        message: 'This account has an invalid or inconsistent role assignment. Please contact the librarian.'
      });
    }
    user.role = resolvedRole;
    req.authTokenSource = tokenSource;
    req.authToken = token;

    // Upgrade existing bearer-token sessions once, then the frontend removes
    // its legacy localStorage token after /auth/me confirms the session.
    if (tokenSource === 'bearer' && req.originalUrl?.startsWith('/api/auth/me')) {
      setSessionCookie(res, token);
    }

    // A block closes the library, not the member's own account. They keep the
    // endpoints needed to read why they are blocked and to pay it off; borrowing
    // and everything else stay refused.
    const blockActive = user.status === 'BLOCKED';

    if (blockActive && !isAllowedFor(BLOCKED_ALLOWLIST, req.originalUrl)) {
      return res.status(403).json({
        success: false,
        code: 'ACCOUNT_BLOCKED',
        message: 'Library Access Restricted. You cannot borrow physical books or read e-books online because a book associated with your account has been reported lost or severely damaged, or because of outstanding fines. Please settle them with the librarian to restore your access.',
        // Where to go, so the client can show a way out rather than a dead end.
        pay_fines_url: '/my-fines',
        notifications_url: '/notifications'
      });
    }

    if (user.status !== 'ACTIVE' && !blockActive) {
      clearSessionCookie(res);
      return res.status(403).json({
        success: false,
        message: 'Your account is not active. Please contact the librarian.'
      });
    }

    if (Number(user.temporary_password_expired) === 1) {
      clearSessionCookie(res);
      return res.status(403).json({
        success: false,
        code: 'TEMPORARY_PASSWORD_EXPIRED',
        message: 'This temporary password has expired. Ask the Super Admin to issue a new one.'
      });
    }

    // First-login password gate, enforced HERE rather than in the UI. An account
    // still on the librarian's temporary password may reach only the endpoints
    // needed to finish signing in and set a new password. Opening another tab,
    // calling an API directly or replaying the token cannot get around this:
    // every protected route goes through this middleware.
    if (user.must_change_password && !isAllowedFor(PASSWORD_SETUP_ALLOWLIST, req.originalUrl)) {
      return res.status(403).json({
        success: false,
        code: 'MUST_CHANGE_PASSWORD',
        must_change_password: true,
        message: 'Welcome! For your security, please create a new password before continuing.'
      });
    }

    req.user = user;
    next();
  } catch (err) {
    console.error('Auth middleware error:', err);
    return res.status(500).json({ success: false, message: 'Server error' });
  }
}

// Role-based authorization middleware
// Usage: requireRole('LIBRARIAN') or requireRole('LIBRARIAN', 'STUDENT')
function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ success: false, message: 'Not authenticated' });
    }
    const userRole = normalizeRole(req.user.role);
    const allowed = roles.map(normalizeRole);
    const isAllowed = allowed.includes(userRole) ||
      (allowed.includes('LIBRARIAN') && Boolean(req.user.is_admin));
    if (!isAllowed) {
      return res.status(403).json({
        success: false,
        message: `Access denied. Required role: ${allowed.join(' or ')}`
      });
    }
    next();
  };
}

function requireConfirmedSuperAdmin(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ success: false, message: 'Not authenticated' });
  }
  if (!isConfirmedSuperAdmin(req.user)) {
    return res.status(403).json({
      success: false,
      message: 'Only the confirmed Super Admin account can manage administrator accounts'
    });
  }
  next();
}

module.exports = { auth, requireRole, requireConfirmedSuperAdmin };
