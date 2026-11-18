import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { settingsService } from '../services';
import { useAuth } from './AuthContext';
import { notifications as toast } from '../utils/notifications';
import { isAdminRole } from '../utils/userRoles';

const SidebarPreferencesContext = createContext(null);

export const SidebarPreferencesProvider = ({ children }) => {
  const { user } = useAuth();
  const [links, setLinks] = useState([]);
  const [loading, setLoading] = useState(false);
  const [savingKey, setSavingKey] = useState(null);

  useEffect(() => {
    let active = true;
    if (!isAdminRole(user?.role, user?.is_admin)) {
      setLinks([]);
      setLoading(false);
      return () => { active = false; };
    }

    setLinks([]);
    setLoading(true);
    settingsService.sidebarNavigation()
      .then((response) => {
        if (active) setLinks(Array.isArray(response.data.links) ? response.data.links : []);
      })
      .catch((error) => {
        if (active) {
          toast.error(error.response?.data?.message || 'Could not load your Sidebar preferences.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => { active = false; };
  }, [user?.id, user?.role, user?.is_admin]);

  const setLinkEnabled = useCallback(async (key, enabled) => {
    if (!isAdminRole(user?.role, user?.is_admin) || savingKey) return false;
    const updatedLinks = enabled
      ? [...links.filter((item) => item !== key), key]
      : links.filter((item) => item !== key);
    if (updatedLinks.length === links.length && updatedLinks.every((item, index) => item === links[index])) {
      return true;
    }

    setSavingKey(key);
    try {
      const response = await settingsService.setSidebarNavigation(updatedLinks);
      setLinks(Array.isArray(response.data.links) ? response.data.links : updatedLinks);
      return true;
    } catch (error) {
      toast.error(error.response?.data?.message || 'Could not save your Sidebar preferences.');
      return false;
    } finally {
      setSavingKey(null);
    }
  }, [links, savingKey, user?.role, user?.is_admin]);

  return (
    <SidebarPreferencesContext.Provider value={{ links, loading, savingKey, setLinkEnabled }}>
      {children}
    </SidebarPreferencesContext.Provider>
  );
};

export const useSidebarPreferences = () => {
  const context = useContext(SidebarPreferencesContext);
  if (!context) throw new Error('useSidebarPreferences must be used within SidebarPreferencesProvider.');
  return context;
};
