const jwt = require('jsonwebtoken');

const SESSION_COOKIE = 'hh_session';

const cookieOptions = (token) => {
  const sameSite = process.env.SESSION_COOKIE_SAME_SITE || 'lax';
  const decoded = token ? jwt.decode(token) : null;
  const maxAge = decoded?.exp ? Math.max(0, decoded.exp * 1000 - Date.now()) : 7 * 24 * 60 * 60 * 1000;
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production' || sameSite === 'none',
    sameSite,
    path: '/',
    maxAge
  };
};

const setSessionCookie = (res, token) => {
  res.cookie(SESSION_COOKIE, token, cookieOptions(token));
};

const clearSessionCookie = (res) => {
  const { maxAge, ...options } = cookieOptions();
  res.clearCookie(SESSION_COOKIE, options);
};

const readSessionCookie = (req) => {
  const cookieHeader = req.headers?.cookie || '';
  for (const pair of cookieHeader.split(';')) {
    const separator = pair.indexOf('=');
    if (separator < 0) continue;
    if (pair.slice(0, separator).trim() !== SESSION_COOKIE) continue;
    try {
      return decodeURIComponent(pair.slice(separator + 1).trim());
    } catch {
      return null;
    }
  }
  return null;
};

module.exports = { SESSION_COOKIE, setSessionCookie, clearSessionCookie, readSessionCookie };
