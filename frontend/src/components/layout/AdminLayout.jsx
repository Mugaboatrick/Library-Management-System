import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { connectSocket } from '../../services/socket';
import { useAuth } from '../../context/AuthContext';
import { notifications as toast } from '../../utils/notifications';
import { notificationService } from '../../services';
import { formatCurrency } from '../../utils/currency';
import Sidebar from './Sidebar';
import BackButton from '../common/BackButton';
import UserAvatar from '../common/UserAvatar';
import AIAssistant from '../AIAssistant';
import { useInsideLayoutSlot } from './layoutSlot';
import { Bell, ChevronDown, LogOut, Menu, Settings, UserRound, X } from 'lucide-react';

const AdminLayoutFrame = ({ children }) => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [notifications, setNotifications] = useState([]);
  const [notifs, setNotifs] = useState([]);
  const [unread, setUnread] = useState(0);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [bellOpen, setBellOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const bellRef = useRef(null);
  const profileRef = useRef(null);

  const timeAgo = (dateStr) => {
    const diff = (Date.now() - new Date(dateStr).getTime()) / 1000;
    if (diff < 60) return 'just now';
    if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
    if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
    if (diff < 604800) return `${Math.floor(diff / 86400)}d ago`;
    return new Date(dateStr).toLocaleDateString();
  };

  const loadNotifs = useCallback(async () => {
    if (!user) return;
    try {
      const res = await notificationService.mine();
      const visibleNotifs = (res.data.data || []).filter((item) => item.type !== 'BORROW_REQUEST');
      setNotifs(visibleNotifs);
      setUnread(visibleNotifs.filter((item) => !item.is_read).length);
    } catch (err) {
      // ignore — notification load failures should not disrupt the app
    }
  }, [user]);

  useEffect(() => {
    loadNotifs();
  }, [loadNotifs]);

  useEffect(() => {
    if (!user) return;
    const id = setInterval(() => {
      // Skip polling while the tab is hidden; refresh immediately when it
      // becomes visible again instead.
      if (typeof document !== 'undefined' && document.hidden) return;
      loadNotifs();
    }, 20000);
    const onVisible = () => {
      if (!document.hidden) {
        loadNotifs();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [user, loadNotifs]);

  useEffect(() => {
    if (!user) return;

    // connectSocket is idempotent: reuses the existing socket if present
    const socket = connectSocket(user.role, user.id);

    socket.off('book_borrowed');
    socket.off('book_returned');
    socket.off('borrow_approved');
    socket.off('borrow_rejected');
    socket.off('new_message');

    socket.on('book_borrowed', (data) => {
      const msg = ` ${data.customer} borrowed ${data.copy}`;
      setNotifications(prev => [{ id: Date.now(), text: msg, type: 'borrowed' }, ...prev].slice(0, 10));
      toast.info(`Borrow: ${data.customer}  ${data.copy}`);
      setUnread(u => u + 1);
    });

    socket.on('book_returned', (data) => {
      // A late-return fine and a damage compensation are separate charges, so
      // they are named separately here rather than collapsed into one "fine".
      const CONDITION_NAMES = {
        GOOD: 'good condition',
        DAMAGED: 'damaged',
        LOST: 'lost'
      };
      const overdue = Number(data.overdue_fine || 0);
      const compensation = Number(data.compensation || 0);
      const condName = CONDITION_NAMES[data.condition];

      const parts = [];
      if (overdue > 0) parts.push(`${formatCurrency(overdue, 'RWF')} late-return fine`);
      if (compensation > 0) {
        parts.push(
          data.payment_required
            ? `${formatCurrency(compensation, data.currency_code || 'RWF')} payment required (${condName || data.condition})`
            : `${formatCurrency(compensation, data.currency_code || 'RWF')} damage charge`
        );
      }
      const detail = parts.length ? ` — ${parts.join(' + ')}` : '';

      const msg = ` ${data.copy} returned${condName && data.condition !== 'GOOD' ? ` (${condName})` : ''}${detail}`;
      setNotifications(prev => [{ id: Date.now(), text: msg, type: 'returned' }, ...prev].slice(0, 10));
      toast.info(`Return: ${data.copy}${detail}`, { autoClose: data.payment_required ? 10000 : 5000 });
      setUnread(u => u + 1);
    });

    socket.on('borrow_approved', (data) => {
      const msg = ` Approved: ${data.customer}  ${data.copy}`;
      setNotifications(prev => [{ id: Date.now(), text: msg, type: 'approved' }, ...prev].slice(0, 10));
      toast.success(`Approved: ${data.copy} issued to ${data.customer}`);
      loadNotifs();
    });

    socket.on('borrow_rejected', (data) => {
      const msg = ` Rejected: ${data.customer}  ${data.copy}`;
      setNotifications(prev => [{ id: Date.now(), text: msg, type: 'rejected' }, ...prev].slice(0, 10));
      toast.warning(`Rejected: ${data.copy} not issued to ${data.customer}`);
      loadNotifs();
    });

    socket.on('new_message', (data) => {
      toast.info(` New message from ${data.from}: "${(data.body || data.subject || '').slice(0, 80)}"`);
      loadNotifs();
    });

    return () => {
      socket.off('book_borrowed');
      socket.off('book_returned');
      socket.off('borrow_approved');
      socket.off('borrow_rejected');
      socket.off('new_message');
      // Do NOT disconnect — the socket is shared and reused on remount.
      // Only logout() disconnects it.
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, loadNotifs]);

  useEffect(() => {
    const onDocClick = (event) => {
      if (bellRef.current && !bellRef.current.contains(event.target)) {
        setBellOpen(false);
      }
      if (profileRef.current && !profileRef.current.contains(event.target)) {
        setProfileOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const clearNotifications = () => setNotifications([]);

  const handleMarkNotifRead = async (id) => {
    try {
      await notificationService.markRead(id);
      setNotifs((prev) => prev.map((n) => (n.id === id ? { ...n, is_read: 1 } : n)));
      setUnread((u) => Math.max(0, u - 1));
    } catch (err) {
      // ignore
    }
  };

  const handleMarkAllNotifsRead = async () => {
    try {
      await notificationService.markAllRead();
      setNotifs((prev) => prev.map((n) => ({ ...n, is_read: 1 })));
      setUnread(0);
    } catch (err) {
      // ignore
    }
  };

  return (
    <div className="flex min-h-screen bg-white dark:bg-slate-950">
      {/* Sidebar */}
      <Sidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} />

      {/* Mobile overlay */}
      {sidebarOpen && (
        <div className="fixed inset-0 bg-black/50 z-40 lg:hidden" onClick={() => setSidebarOpen(false)} />
      )}

      <div className="flex-1 flex flex-col min-w-0">
        {/* Hamburger toggle */}
        <button
          onClick={() => setSidebarOpen(prev => !prev)}
          className="fixed top-3 left-3 z-50 lg:hidden w-10 h-10 rounded-lg bg-white/90 backdrop-blur shadow flex items-center justify-center text-gray-700 hover:bg-white transition"
          aria-label="Toggle sidebar"
        >
          {sidebarOpen
            ? <X className="h-5 w-5" strokeWidth={1.9} aria-hidden="true" />
            : <Menu className="h-5 w-5" strokeWidth={1.9} aria-hidden="true" />}
        </button>

        {/* Sticky top bar: notification and profile controls stay visible while
            the page scrolls. It remains in normal flow, so the content below is
            never hidden behind it. */}
        <div className="sticky top-0 z-30 flex justify-end bg-white px-4 pt-3 sm:px-6 lg:px-8">
          <div className="relative" ref={bellRef}>
            <button
              type="button"
              onClick={() => setBellOpen(prev => !prev)}
              className="relative flex items-center justify-center h-11 w-11 rounded-xl bg-gray-100 text-gray-700 shadow hover:bg-gray-200 transition"
              aria-label="Notifications"
            >
              <Bell className="h-5 w-5" strokeWidth={1.9} aria-hidden="true" />
              {unread > 0 && (
                <span className="absolute -top-1 -right-1 flex h-5 min-w-[20px] items-center justify-center rounded-full bg-red-500 px-1 text-2xs font-bold text-white">
                  {unread > 9 ? '9+' : unread}
                </span>
              )}
            </button>

            {bellOpen && (
              <div className="absolute right-0 top-12 z-50 w-[360px] max-w-[88vw] overflow-hidden rounded-xl border border-gray-200 bg-white shadow-2xl">
                <div className="flex items-center justify-between border-b border-gray-100 bg-[#f9fbf8] px-4 py-3">
                  <div>
                    <p className="text-sm font-bold text-gray-800">Notifications</p>
                    {unread > 0 && (
                      <button onClick={handleMarkAllNotifsRead} className="mt-1 text-xs font-medium text-[#3f6115] hover:underline">
                        Mark all as read
                      </button>
                    )}
                  </div>
                  {location.pathname !== '/admin' && notifications.length > 0 && (
                    <button onClick={clearNotifications} className="text-xs font-medium text-[#3f6115] hover:underline">Clear</button>
                  )}
                </div>

                <div className="max-h-[420px] overflow-y-auto">
                  {notifs.length === 0 ? (
                    <div className="px-4 py-6 text-center text-sm text-gray-500">No notifications.</div>
                  ) : (
                    notifs.map((n) => (
                      <button
                        key={n.id}
                        onClick={() => handleMarkNotifRead(n.id)}
                        className={`w-full border-b border-gray-100 px-4 py-3 text-left hover:bg-gray-50 ${n.is_read ? '' : 'bg-blue-50'}`}
                      >
                        <p className="text-sm font-semibold text-gray-800">{n.title}</p>
                        <p className="mt-1 text-xs text-gray-600">{n.message}</p>
                        <p className="mt-1 text-2xs text-gray-500">{timeAgo(n.created_at)}</p>
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Profile menu — the navbar carries no Logout; signing out lives in
              Settings → Session only. */}
          <div className="relative ml-3" ref={profileRef}>
            <button
              type="button"
              onClick={() => setProfileOpen((v) => !v)}
              className="flex items-center gap-2.5 h-11 pl-1.5 pr-3 rounded-xl bg-white border border-gray-200 shadow-sm hover:bg-gray-50 transition"
              aria-label="Account menu"
            >
              <UserAvatar user={user} size="sm" className="!w-8 !h-8 !text-xs" />
              <span className="hidden sm:block text-left">
                <span className="block text-xs font-semibold text-gray-800 leading-tight">{user?.first_name} {user?.last_name}</span>
                <span className="block text-2xs text-gray-500 leading-tight">{user?.role ? user.role.charAt(0) + user.role.slice(1).toLowerCase() : ''}</span>
              </span>
              <ChevronDown className="h-4 w-4 text-gray-500" strokeWidth={1.9} aria-hidden="true" />
            </button>
            {profileOpen && (
              <div className="absolute right-0 top-12 z-50 w-52 overflow-hidden rounded-xl border border-gray-200 bg-white shadow-2xl py-1">
                <div className="px-4 py-2.5 border-b border-gray-100">
                  <p className="text-xs font-semibold text-gray-800 truncate">{user?.first_name} {user?.last_name}</p>
                  <p className="text-2xs text-gray-500 truncate">{user?.email || user?.customer_id}</p>
                </div>
                {[
                  { icon: UserRound, label: 'My Profile', to: '/settings' },
                  { icon: Settings, label: 'Account Settings', to: '/settings?section=account' },
                  { icon: LogOut, label: 'Session', to: '/settings?section=session' }
                ].map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    onClick={() => { setProfileOpen(false); navigate(item.to); }}
                    className="w-full flex items-center gap-2.5 px-4 py-2.5 text-left text-sm text-gray-700 hover:bg-gray-50 transition"
                  >
                    <item.icon className="h-4 w-4 text-gray-500" strokeWidth={1.9} aria-hidden="true" />
                    {item.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Real-time notification bar */}
        {notifications.length > 0 && (
          <div className="bg-[#74a831] border-b border-[#3f6115] px-6 py-2 flex items-center justify-between">
            <div className="flex items-center gap-2 overflow-x-auto flex-1">
              {notifications.map((n) => (
                <span key={n.id} className="text-xs px-2 py-1 rounded-full whitespace-nowrap bg-[#ffffff] text-[#3f6115] font-medium">
                  {n.text}
                </span>
              ))}
            </div>
            <button onClick={clearNotifications} className="text-xs text-white hover:text-[#f6fbe7] ml-3 font-medium">Clear</button>
          </div>
        )}
        <main className="flex-1 p-2 sm:p-3 lg:p-4 min-w-0">
          <div className="w-full max-w-none">
            {location.pathname !== '/admin/books' && location.pathname !== '/admin' && (
              <div className="mb-2 flex justify-start">
                <BackButton />
              </div>
            )}
            {children}
          </div>
        </main>

        <AIAssistant showLauncher={location.pathname !== '/admin'} />
      </div>
    </div>
  );
};

// The route-level shell mounts the frame exactly once. Pages keep rendering
// <AdminLayout> for their own markup, but inside the shell that wrapper only
// forwards its children so the sidebar, top bar and socket listeners survive
// every navigation.
const AdminLayout = ({ children }) => {
  const insideShell = useInsideLayoutSlot();
  if (insideShell) return children;
  return <AdminLayoutFrame>{children}</AdminLayoutFrame>;
};

export { AdminLayoutFrame };
export default AdminLayout;