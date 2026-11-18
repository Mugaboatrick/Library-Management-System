const test = require('node:test');
const assert = require('node:assert/strict');
const { isOriginAllowed } = require('../utils/originPolicy');

test('allows the configured frontend origin for backend API requests', (t) => {
  const originalFrontendUrl = process.env.FRONTEND_URL;
  const originalClientUrl = process.env.CLIENT_URL;
  const originalNodeEnv = process.env.NODE_ENV;
  process.env.FRONTEND_URL = 'https://library.example.org/app';
  delete process.env.CLIENT_URL;
  process.env.NODE_ENV = 'production';
  t.after(() => {
    if (originalFrontendUrl === undefined) delete process.env.FRONTEND_URL;
    else process.env.FRONTEND_URL = originalFrontendUrl;
    if (originalClientUrl === undefined) delete process.env.CLIENT_URL;
    else process.env.CLIENT_URL = originalClientUrl;
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
  });

  assert.equal(isOriginAllowed('https://library.example.org'), true);
  assert.equal(isOriginAllowed('https://unconfigured.example.org'), false);
});
