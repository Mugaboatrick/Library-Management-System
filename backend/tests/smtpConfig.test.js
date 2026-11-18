const test = require('node:test');
const assert = require('node:assert/strict');
const { smtpConfigFromEnv } = require('../utils/smtpConfig');

test('reports which required SMTP environment settings are missing', () => {
  const config = smtpConfigFromEnv({});
  assert.equal(config.configured, false);
  assert.deepEqual(config.missing, ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASS', 'SMTP_FROM']);
  assert.equal(config.pass, '');
});

test('accepts valid SMTP settings and defaults to STARTTLS on port 587', () => {
  const config = smtpConfigFromEnv({
    SMTP_HOST: 'mail.example.org',
    SMTP_USER: 'mailer@example.org',
    SMTP_PASS: 'private-test-secret',
    SMTP_FROM: 'library@example.org',
    SMTP_FROM_NAME: 'Hope Haven Library'
  });
  assert.equal(config.configured, true);
  assert.equal(config.port, 587);
  assert.equal(config.secure, false);
  assert.equal(config.fromName, 'Hope Haven Library');
});

test('uses implicit TLS on port 465 and rejects invalid ports or sender addresses', () => {
  const base = {
    SMTP_HOST: 'mail.example.org',
    SMTP_USER: 'mailer@example.org',
    SMTP_PASS: 'private-test-secret',
    SMTP_FROM: 'library@example.org'
  };
  assert.equal(smtpConfigFromEnv({ ...base, SMTP_PORT: '465' }).secure, true);

  const invalid = smtpConfigFromEnv({ ...base, SMTP_PORT: 'not-a-port', SMTP_FROM: 'invalid' });
  assert.equal(invalid.configured, false);
  assert.deepEqual(invalid.invalid.sort(), ['SMTP_FROM', 'SMTP_PORT']);
});
