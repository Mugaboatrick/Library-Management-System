const storage = window.localStorage;
const sessionStorage = window.sessionStorage;

// Upgrade one existing bearer-token session to an HttpOnly cookie. The token
// is held only in memory during the migration request and then discarded.
let legacyToken = storage.getItem('token') || sessionStorage.getItem('token');
storage.removeItem('token');
sessionStorage.removeItem('token');

export const authStorage = {
  getToken: () => legacyToken,
  completeTokenMigration: () => { legacyToken = null; },
  setToken: () => { legacyToken = null; },
  removeToken: () => {
    legacyToken = null;
    storage.removeItem('token');
    sessionStorage.removeItem('token');
  },
  getUser: () => {
    const raw = storage.getItem('user');
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  },
  setUser: (user) => storage.setItem('user', JSON.stringify(user)),
  removeUser: () => storage.removeItem('user'),
};
