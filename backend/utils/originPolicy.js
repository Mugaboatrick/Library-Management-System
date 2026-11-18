const DEV_PORTS = new Set(['3000', '3001', '3002', '5173', '5174']);

const isPrivateIpv4 = (host) => {
  const octets = host.split('.').map(Number);
  if (octets.length !== 4 || octets.some((value) => !Number.isInteger(value) || value < 0 || value > 255)) {
    return false;
  }
  return octets[0] === 10 ||
    (octets[0] === 192 && octets[1] === 168) ||
    (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31);
};

const normalizeConfiguredOrigin = (value) => {
  const trimmed = value.trim();
  try {
    return new URL(trimmed).origin;
  } catch {
    return trimmed;
  }
};

const configuredOrigins = () => new Set([
  ...String(process.env.FRONTEND_URL || '').split(',').map(normalizeConfiguredOrigin).filter(Boolean),
  ...String(process.env.CLIENT_URL || 'http://localhost:3000').split(',').map(normalizeConfiguredOrigin).filter(Boolean),
  'http://localhost:3001',
  'http://localhost:3002',
  'http://localhost:5173',
  'http://localhost:5174',
  'http://127.0.0.1:3000',
  'http://127.0.0.1:5173'
]);

const isOriginAllowed = (origin) => {
  if (!origin || configuredOrigins().has(origin)) return true;
  if (process.env.NODE_ENV === 'production') return false;
  try {
    const parsed = new URL(origin);
    const localHost = ['localhost', '127.0.0.1', '::1'].includes(parsed.hostname);
    return parsed.protocol === 'http:' &&
      DEV_PORTS.has(parsed.port) &&
      (localHost || isPrivateIpv4(parsed.hostname));
  } catch {
    return false;
  }
};

const corsOrigin = (origin, callback) => {
  if (isOriginAllowed(origin)) return callback(null, true);
  callback(new Error('Origin is not allowed'));
};

module.exports = { corsOrigin, isOriginAllowed };
