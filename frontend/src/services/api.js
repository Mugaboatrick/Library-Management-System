import axios from 'axios';
import { authStorage } from './authStorage';

// A member still on the librarian's temporary password may reach only the
// change-password page. The backend enforces this too — the auth middleware
// refuses every other route — but redirecting here as well means the app never
// has to render a page whose data failed to load.
let redirectingToPasswordSetup = false;

const goToPasswordSetup = () => {
  if (redirectingToPasswordSetup) return;
  redirectingToPasswordSetup = true;
  if (window.location.pathname !== '/change-password') {
    window.location.assign('/change-password');
  }
};

const isLoopbackHost = (hostname) => (
  hostname === 'localhost'
  || hostname === '127.0.0.1'
  || hostname === '::1'
  || hostname.endsWith('.localhost')
);

const configuredApiUrl = String(import.meta.env.VITE_API_URL || '').trim();
const pageUrl = new URL(window.location.href);
const configuredUrl = configuredApiUrl
  ? new URL(configuredApiUrl, pageUrl.origin)
  : null;
if (
  configuredUrl
  && (
    !['http:', 'https:'].includes(configuredUrl.protocol)
    || configuredUrl.username
    || configuredUrl.password
    || configuredUrl.search
    || configuredUrl.hash
  )
) {
  throw new Error('VITE_API_URL must be an HTTP(S) API base URL without credentials, query parameters, or fragments.');
}
const configuredLoopbackOnRemotePage = Boolean(
  configuredUrl
  && !isLoopbackHost(pageUrl.hostname)
  && isLoopbackHost(configuredUrl.hostname)
);
const configuredInsecureOnSecurePage = Boolean(
  configuredUrl
  && pageUrl.protocol === 'https:'
  && configuredUrl.protocol !== 'https:'
);

if (configuredLoopbackOnRemotePage || configuredInsecureOnSecurePage) {
  console.warn('VITE_API_URL is not safe for this Hope Haven Library page; using the page host on port 5000. Configure the deployed HTTPS API URL explicitly if it is hosted elsewhere.');
}

const pageProtocol = ['http:', 'https:'].includes(pageUrl.protocol) ? pageUrl.protocol : 'http:';
const pageHost = pageUrl.hostname || 'localhost';
const API_URL = (
  configuredUrl && !configuredLoopbackOnRemotePage && !configuredInsecureOnSecurePage
    ? configuredUrl.toString()
    : `${pageProtocol}//${pageHost}:5000/api`
).replace(/\/+$/, '');

const api = axios.create({
  baseURL: API_URL,
  timeout: 60000,
  withCredentials: true,
});

// ---------------------------------------------------------------------------
// GET response cache + in-flight de-duplication
//
// Several pages ask for the same stable data while a navigation is happening
// (the shell's notification list, the sidebar's saved links, education trees
// shared by Patron and Members). React StrictMode also runs effects twice in
// development. Both used to produce identical parallel requests.
//
// The adapter below reuses a recent GET response for a short, per-endpoint TTL
// and shares one network request between identical concurrent GETs. Any
// mutation clears the cache, so pages never read data older than their own
// last write. Session reads are never cached (only shared while in flight),
// and file downloads always hit the network.
// ---------------------------------------------------------------------------
const CACHE_MAX_ENTRIES = 200;
const responseCache = new Map();
const inFlightGets = new Map();
let cacheEpoch = 0;

const ttlFor = (url = '') => {
  if (url.includes('/education/')) return 60000;
  if (url.includes('/settings/')) return 60000;
  if (url.includes('/notifications')) return 5000;
  if (url.includes('/users')) return 20000;
  if (url.includes('/books')) return 15000;
  if (url.includes('/reports/')) return 15000;
  return 10000;
};

const stableParams = (params) => {
  if (!params) return '';
  try {
    return JSON.stringify(Object.keys(params).sort().reduce((acc, key) => {
      if (params[key] !== undefined) acc[key] = params[key];
      return acc;
    }, {}));
  } catch {
    return String(params);
  }
};

const cacheKeyFor = (config) => `${config.method}:${config.baseURL || ''}${config.url}?${stableParams(config.params)}`;

const shouldSkipCache = (config) => {
  const url = String(config.url || '');
  return config.method !== 'get'
    || config.skipCache === true
    || config.responseType === 'blob'
    || config.responseType === 'arraybuffer'
    || config.responseType === 'stream'
    || typeof config.onDownloadProgress === 'function';
};

// Session reads must stay fresh, but two components mounting at the same time
// can still share one in-flight /auth/me request.
const isCacheable = (config) => {
  const url = String(config.url || '');
  return !url.includes('/auth/') && !url.startsWith('/ai/');
};

const trimCache = () => {
  while (responseCache.size > CACHE_MAX_ENTRIES) {
    const oldest = responseCache.keys().next().value;
    responseCache.delete(oldest);
  }
};

export const clearApiCache = () => {
  cacheEpoch += 1;
  responseCache.clear();
  inFlightGets.clear();
};

const defaultAdapter = axios.getAdapter(api.defaults.adapter);
api.defaults.adapter = async (config) => {
  if (shouldSkipCache(config)) {
    const response = await defaultAdapter(config);
    // A write invalidates every cached read: the next page must see the change.
    if (config.method !== 'get') clearApiCache();
    return response;
  }

  const key = cacheKeyFor(config);
  const cacheable = isCacheable(config);
  const cached = cacheable ? responseCache.get(key) : null;
  if (cached && Date.now() - cached.at < cached.ttl) {
    return { ...cached.response, config };
  }

  // An explicit AbortSignal belongs to one caller, so it must not be shared.
  if (config.signal) {
    return defaultAdapter(config);
  }

  const pending = inFlightGets.get(key);
  if (pending) {
    const response = await pending;
    return { ...response, config };
  }

  const request = defaultAdapter(config);
  const epoch = cacheEpoch;
  inFlightGets.set(key, request);
  try {
    const response = await request;
    if (cacheable && epoch === cacheEpoch) {
      responseCache.set(key, { at: Date.now(), ttl: ttlFor(String(config.url || '')), response });
      trimCache();
    }
    return response;
  } finally {
    inFlightGets.delete(key);
  }
};

// Add token to requests
api.interceptors.request.use(
  (config) => {
    const token = authStorage.getToken();
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

// Handle 401 / forced password-setup responses
api.interceptors.response.use(
  (response) => response,
  (error) => {
    const requestUrl = String(error.config?.url || '');
    const isLoginAttempt = requestUrl.includes('/auth/login');

    // The backend says this account must set a new password first. This fires
    // for ANY protected call, including one made from a second tab or a direct
    // API call, so the requirement cannot be bypassed by navigating around it.
    if (error.response?.status === 403 && error.response.data?.must_change_password) {
      const stored = authStorage.getUser();
      if (stored) authStorage.setUser({ ...stored, must_change_password: true });
      goToPasswordSetup();
      return Promise.reject(error);
    }

    const isSessionRestore = requestUrl.includes('/auth/me');
    if (error.response && error.response.status === 401 && !isLoginAttempt && !isSessionRestore) {
      authStorage.removeToken();
      authStorage.removeUser();
      window.dispatchEvent(new Event('auth-session-expired'));
    }
    return Promise.reject(error);
  }
);

export default api;
export { API_URL };

// Build an absolute URL for files served by the backend (e.g. /uploads/profiles/...)
export const publicUrl = (pathLike) => {
  if (!pathLike) return null;
  if (/^https?:\/\//.test(pathLike)) return pathLike;
  const origin = new URL(API_URL).origin;
  return `${origin}${pathLike.startsWith('/') ? '' : '/'}${pathLike}`;
};
