import { useEffect, useRef } from 'react';
import { connectSocket } from '../services/socket';
import { useAuth } from '../context/AuthContext';

// Subscribes to the server's `library:changed` broadcast and calls onChange
// whenever any borrow, request, approval, rejection, return or book mutation
// happens anywhere. Every page that uses this hook shows the latest data to
// every user currently online — nobody has to refresh.
//
// The callback is held in a ref so pages can pass their ordinary load
// function without re-subscribing on every render, and a short debounce
// collapses bursts (one action may fire alongside related events).
export const useLibraryUpdates = (onChange) => {
  const { user } = useAuth();
  const cbRef = useRef(onChange);
  cbRef.current = onChange;
  const timerRef = useRef(null);

  useEffect(() => {
    if (!user) return undefined;
    const socket = connectSocket(user.role, user.id);
    const handler = () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => cbRef.current?.(), 300);
    };
    socket.on('library:changed', handler);
    return () => {
      socket.off('library:changed', handler);
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [user]);
};
