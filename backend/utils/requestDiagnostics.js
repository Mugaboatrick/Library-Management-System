const SAFE_ERROR_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'ER_ACCESS_DENIED_ERROR',
  'ER_BAD_DB_ERROR',
  'ER_BAD_FIELD_ERROR',
  'ER_CON_COUNT_ERROR',
  'ER_DUP_ENTRY',
  'ER_LOCK_DEADLOCK',
  'ER_LOCK_WAIT_TIMEOUT',
  'ER_NO_SUCH_TABLE',
  'ER_PARSE_ERROR',
  'ERR_HTTP_HEADERS_SENT',
  'LIMIT_FILE_SIZE',
  'LIMIT_UNEXPECTED_FILE',
  'PROTOCOL_CONNECTION_LOST',
  'PROTOCOL_ENQUEUE_AFTER_FATAL_ERROR',
  'PROTOCOL_ENQUEUE_AFTER_QUIT'
]);

function getSafeErrorCode(error) {
  if (!error) return null;
  if (typeof error.code !== 'string') return 'UNCLASSIFIED';
  return SAFE_ERROR_CODES.has(error.code) ? error.code : 'UNCLASSIFIED';
}

function formatRequestDiagnostic(req, statusCode, durationMs, errorCode) {
  const routePath = typeof req.route?.path === 'string' ? req.route.path : null;
  const route = routePath === null
    ? (req.baseUrl || '<unmatched>')
    : `${req.baseUrl || ''}${routePath}`;
  const diagnostic = {
    timestamp: new Date().toISOString(),
    status: statusCode,
    method: req.method,
    route,
    durationMs: Math.max(0, Math.round(durationMs))
  };

  if (Number.isFinite(req.file?.size)) {
    diagnostic.uploadSizeBytes = req.file.size;
  }
  if (errorCode) {
    diagnostic.errorCode = errorCode;
  }

  return diagnostic;
}

module.exports = { formatRequestDiagnostic, getSafeErrorCode };
