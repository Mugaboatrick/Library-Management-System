import React, { createContext, useState, useContext, useEffect, useCallback } from 'react';
import { authService } from '../services';
import { disconnectSocket } from '../services/socket';
import { authStorage } from '../services/authStorage';
import { isAdminRole, isSuperAdmin as isConfirmedSuperAdmin } from '../utils/userRoles';

const AuthContext = createContext(null);

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [token, setToken] = useState(null);
  const [loading, setLoading] = useState(true);
  const [sessionError, setSessionError] = useState(null);

  useEffect(() => {
    let active = true;
    let syncVersion = 0;

    const syncAuth = async () => {
      const version = ++syncVersion;
      setLoading(true);
      setSessionError(null);
      try {
        const res = await authService.getMe();
        if (!active || version !== syncVersion) return;
        authStorage.completeTokenMigration();
        const fresh = res.data.user;
        authStorage.setUser(fresh);
        setUser(fresh);
        setToken('authenticated');
      } catch (err) {
        if (!active || version !== syncVersion) return;
        if (err.response && [401, 403].includes(err.response.status)) {
          authStorage.removeToken();
          authStorage.removeUser();
          setToken(null);
          setUser(null);
          setSessionError(null);
          disconnectSocket();
        } else {
          // A temporary API outage is not proof that the login expired.
          // Protected routes show a retry state instead of sending the user
          // through Login while the cookie-backed session cannot be checked.
          setSessionError(err);
          setUser(null);
        }
      } finally {
        if (active && version === syncVersion) setLoading(false);
      }
    };

    const handleStorageChange = (event) => {
      if (!event?.key || event.key === 'user' || event.key === 'token') syncAuth();
    };
    window.addEventListener('storage', handleStorageChange);
    window.addEventListener('auth-storage-change', syncAuth);
    window.addEventListener('auth-session-expired', syncAuth);
    syncAuth();

    return () => {
      active = false;
      syncVersion++;
      window.removeEventListener('storage', handleStorageChange);
      window.removeEventListener('auth-storage-change', syncAuth);
      window.removeEventListener('auth-session-expired', syncAuth);
    };
  }, []);

  const retrySession = useCallback(async () => {
    setLoading(true);
    setSessionError(null);
    try {
      const res = await authService.getMe();
      authStorage.completeTokenMigration();
      const fresh = res.data.user;
      authStorage.setUser(fresh);
      setUser(fresh);
      setToken('authenticated');
    } catch (err) {
      if (err.response && [401, 403].includes(err.response.status)) {
        authStorage.removeToken();
        authStorage.removeUser();
        setUser(null);
        setToken(null);
        setSessionError(null);
        disconnectSocket();
      } else {
        setSessionError(err);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  const login = async (email, password) => {
    const res = await authService.login({ email, password });
    const { user: newUser } = res.data;
    authStorage.completeTokenMigration();
    authStorage.setUser(newUser);
    setToken('authenticated');
    setUser(newUser);
    setSessionError(null);
    return newUser;
  };

  const loginQR = async (qrCode) => {
    const res = await authService.loginQR({ qr_code: qrCode });
    const { user: newUser } = res.data;
    authStorage.completeTokenMigration();
    authStorage.setUser(newUser);
    setToken('authenticated');
    setUser(newUser);
    setSessionError(null);
    return newUser;
  };

  const loginUsername = async (username, password) => {
    const res = await authService.loginUsername({ username, password });
    const { user: newUser } = res.data;
    authStorage.completeTokenMigration();
    authStorage.setUser(newUser);
    setToken('authenticated');
    setUser(newUser);
    setSessionError(null);
    return newUser;
  };

  const register = async (data) => {
    const res = await authService.register(data);
    return res.data;
  };

  const logout = async () => {
    try {
      await authService.logout();
    } catch (error) {
      console.error('Server logout request failed; clearing this browser session locally:', error);
    } finally {
      authStorage.removeToken();
      authStorage.removeUser();
      setToken(null);
      setUser(null);
      setSessionError(null);
      disconnectSocket();
      window.dispatchEvent(new Event('auth-storage-change'));
    }
  };

  const refreshMe = async () => {
    if (!token) return;
    try {
      const res = await authService.getMe();
      const fresh = res.data.user;
      const merged = { ...user, ...fresh };
      authStorage.setUser(merged);
      setUser(merged);
      return merged;
    } catch (e) {
      if (e.response && [401, 403].includes(e.response.status)) {
        authStorage.removeToken();
        authStorage.removeUser();
        setUser(null);
        setToken(null);
        disconnectSocket();
      } else {
        setSessionError(e);
      }
    }
  };

  const isSuperAdmin = isConfirmedSuperAdmin(user);
  const isLibrarian = isAdminRole(user?.role, user?.is_admin);
  const isStudent = user?.role === 'STUDENT';
  const isTeacher = user?.role === 'TEACHER';
  const isGuest = user?.role === 'GUEST';

  return (
    <AuthContext.Provider value={{
      user, token, loading, login, loginQR, loginUsername, register, logout, refreshMe, setUser,
      sessionError, retrySession, isSuperAdmin,
      isLibrarian, isStudent, isTeacher, isGuest
    }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
};
