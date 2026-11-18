const test = require('node:test');
const assert = require('node:assert/strict');
const {
  invitationTtlMinutes,
  createInvitationToken,
  createSetupLink
} = require('../utils/adminInvitation');

test('uses a bounded configurable invitation lifetime', () => {
  assert.equal(invitationTtlMinutes({}), 1440);
  assert.equal(invitationTtlMinutes({ ADMIN_INVITATION_TTL_MINUTES: '5' }), 5);
  assert.equal(invitationTtlMinutes({ ADMIN_INVITATION_TTL_MINUTES: '10080' }), 10080);
  assert.throws(
    () => invitationTtlMinutes({ ADMIN_INVITATION_TTL_MINUTES: '4' }),
    /must be an integer/
  );
  assert.throws(
    () => invitationTtlMinutes({ ADMIN_INVITATION_TTL_MINUTES: '1 day' }),
    /must be an integer/
  );
});

test('creates high-entropy invitation tokens and stores only their SHA-256 digest', () => {
  const first = createInvitationToken();
  const second = createInvitationToken();
  assert.match(first.token, /^[a-f0-9]{64}$/);
  assert.match(first.tokenHash, /^[a-f0-9]{64}$/);
  assert.notEqual(first.tokenHash, first.token);
  assert.notEqual(first.token, second.token);
});

test('builds a frontend setup link with the token in the URL fragment, not the request path', () => {
  const url = new URL(createSetupLink('a'.repeat(64), 'https://library.example.org/'));
  assert.equal(url.origin, 'https://library.example.org');
  assert.equal(url.pathname, '/admin/setup-password');
  assert.equal(url.search, '');
  assert.equal(new URLSearchParams(url.hash.slice(1)).get('token'), 'a'.repeat(64));
  assert.throws(
    () => createSetupLink('a'.repeat(64), 'javascript:alert(1)'),
    /must use HTTP or HTTPS/
  );
  assert.throws(
    () => createSetupLink('a'.repeat(64), ''),
    /FRONTEND_URL must be configured/
  );
  const originalNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    assert.throws(
      () => createSetupLink('a'.repeat(64), 'https://localhost:5173'),
      /deployed frontend host/
    );
    assert.throws(
      () => createSetupLink('a'.repeat(64), 'http://library.example.org'),
      /must use HTTPS/
    );
  } finally {
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
  }
});
