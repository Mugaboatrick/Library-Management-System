const crypto = require('crypto');

const DEFAULT_TTL_MINUTES = 24 * 60;
const MIN_TTL_MINUTES = 5;
const MAX_TTL_MINUTES = 7 * 24 * 60;

function invitationTtlMinutes(env = process.env) {
  const configured = String(env.ADMIN_INVITATION_TTL_MINUTES || '').trim();
  if (!configured) return DEFAULT_TTL_MINUTES;
  const minutes = Number(configured);
  if (!Number.isInteger(minutes) || minutes < MIN_TTL_MINUTES || minutes > MAX_TTL_MINUTES) {
    throw new Error(`ADMIN_INVITATION_TTL_MINUTES must be an integer from ${MIN_TTL_MINUTES} to ${MAX_TTL_MINUTES}`);
  }
  return minutes;
}

function createInvitationToken() {
  const token = crypto.randomBytes(32).toString('hex');
  return { token, tokenHash: invitationTokenHash(token) };
}

function invitationTokenHash(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function createSetupLink(token, frontendUrl = process.env.FRONTEND_URL) {
  const origin = String(frontendUrl || '').split(',')[0].trim();
  if (!origin) {
    throw new Error('FRONTEND_URL must be configured before creating administrator invitations');
  }
  const url = new URL(origin);
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new Error('FRONTEND_URL must use HTTP or HTTPS');
  }
  if (url.username || url.password) {
    throw new Error('FRONTEND_URL must not include credentials');
  }
  if (process.env.NODE_ENV === 'production') {
    if (url.protocol !== 'https:') {
      throw new Error('FRONTEND_URL must use HTTPS in production');
    }
    if (['localhost', '127.0.0.1', '::1', '[::1]'].includes(url.hostname.toLowerCase())) {
      throw new Error('FRONTEND_URL must use the deployed frontend host in production');
    }
  }
  url.pathname = `${url.pathname.replace(/\/+$/, '')}/admin/setup-password`;
  url.search = '';
  url.hash = `token=${encodeURIComponent(token)}`;
  return url.toString();
}

module.exports = {
  invitationTtlMinutes,
  createInvitationToken,
  invitationTokenHash,
  createSetupLink
};
