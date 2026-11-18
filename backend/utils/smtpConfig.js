const BRAND = require('../config/branding');

const EMAIL_ADDRESS_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SMTP_REQUIRED_FIELDS = ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASS', 'SMTP_FROM'];

function smtpConfigFromEnv(env = process.env) {
  const host = String(env.SMTP_HOST || '').trim();
  const user = String(env.SMTP_USER || '').trim();
  const pass = String(env.SMTP_PASS || '');
  const from = String(env.SMTP_FROM || '').trim();
  const missing = SMTP_REQUIRED_FIELDS.filter((key) => !String(env[key] || '').trim());
  const portValue = String(env.SMTP_PORT || '587').trim();
  const port = Number(portValue);
  const invalid = [];
  const secureValue = String(env.SMTP_SECURE || '').trim().toLowerCase();
  const fromName = String(env.SMTP_FROM_NAME || '').trim() || BRAND.name;
  if (!Number.isInteger(port) || port < 1 || port > 65535) invalid.push('SMTP_PORT');
  if (from && !EMAIL_ADDRESS_RE.test(from)) invalid.push('SMTP_FROM');
  if (secureValue && !['true', 'false'].includes(secureValue)) invalid.push('SMTP_SECURE');
  if (/\r|\n/.test(fromName)) invalid.push('SMTP_FROM_NAME');
  const secure = secureValue === 'true' || port === 465;

  return {
    configured: missing.length === 0 && invalid.length === 0,
    missing,
    invalid,
    host,
    port,
    secure,
    user,
    pass,
    from,
    fromName
  };
}

module.exports = { EMAIL_ADDRESS_RE, smtpConfigFromEnv };
