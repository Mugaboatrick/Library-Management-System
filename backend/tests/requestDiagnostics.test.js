const test = require('node:test');
const assert = require('node:assert/strict');

const { formatRequestDiagnostic, getSafeErrorCode } = require('../utils/requestDiagnostics');

test('request diagnostics log route templates without request or upload content', () => {
  const req = {
    method: 'POST',
    baseUrl: '/api/users',
    route: { path: '/:id' },
    originalUrl: '/api/users/secret-id?token=secret-token',
    headers: { authorization: 'Bearer secret-token' },
    body: { email: 'private@example.test', password: 'secret-password' },
    file: {
      originalname: 'private-document.pdf',
      destination: 'C:\\private\\uploads',
      size: 321
    }
  };

  const diagnostic = formatRequestDiagnostic(req, 400, 12.6, null);
  const serialized = JSON.stringify(diagnostic);

  assert.equal(diagnostic.route, '/api/users/:id');
  assert.equal(diagnostic.uploadSizeBytes, 321);
  assert.match(diagnostic.timestamp, /^\d{4}-\d{2}-\d{2}T/);
  assert.doesNotMatch(serialized, /secret-id|secret-token|secret-password|private@example|private-document|C:\\\\private/);
});

test('unmatched requests omit raw paths and unsafe error codes', () => {
  const diagnostic = formatRequestDiagnostic({
    method: 'GET',
    baseUrl: '',
    path: '/reset/private-token'
  }, 500, 4, getSafeErrorCode({ code: 'PRIVATE_TOKEN_VALUE', message: 'sensitive details' }));

  assert.equal(diagnostic.route, '<unmatched>');
  assert.equal(diagnostic.errorCode, 'UNCLASSIFIED');
  assert.equal(getSafeErrorCode({ code: 'ER_DUP_ENTRY', message: 'duplicate private value' }), 'ER_DUP_ENTRY');
  assert.equal(getSafeErrorCode(new Error('sensitive details')), 'UNCLASSIFIED');
  assert.doesNotMatch(JSON.stringify(diagnostic), /private-token|PRIVATE_TOKEN_VALUE|sensitive details/);
});
