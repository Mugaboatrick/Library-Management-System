import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import AdminLayout from '../components/layout/AdminLayout';
import UserLayout from '../components/layout/UserLayout';
import Modal from '../components/common/Modal';
import UserAvatar from '../components/common/UserAvatar';
import { notificationService, messageService, borrowService, userService, reportService, fetchAllPages } from '../services';
import { useAuth } from '../context/AuthContext';
import { isAdminRole } from '../utils/userRoles';
import { useLibraryUpdates } from '../hooks/useLibraryUpdates';
import { getSocket } from '../services/socket';
import { notifications as toast } from '../utils/notifications';
import { formatCurrency } from '../utils/currency';
import {
  AlertTriangle, Bell, Bookmark, CalendarDays, Check, CircleCheck, CircleX, ClipboardList, Clock3,
  Coins, CreditCard, Gift, Hourglass, Inbox, Mail, MessageCircle, Pencil, Send, ShieldAlert
} from 'lucide-react';

const timeAgo = (d) => {
  const diff = Date.now() - new Date(d).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(d).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
};

const NOTIF_META = {
  REMINDER:             { icon: Hourglass, label: 'Return Reminder',     tone: 'bg-amber-100',   cls: 'bg-amber-50 text-amber-700 ring-amber-100' },
  OVERDUE:              { icon: Clock3, label: 'Overdue Alert',       tone: 'bg-red-100',     cls: 'bg-red-50 text-red-700 ring-red-100' },
  COMPENSATION:         { icon: CreditCard, label: 'Compensation Due',    tone: 'bg-red-100',     cls: 'bg-red-50 text-red-700 ring-red-200' },
  COMPENSATION_PAID:    { icon: CircleCheck, label: 'Payment Received',    tone: 'bg-emerald-100', cls: 'bg-emerald-50 text-emerald-700 ring-emerald-100' },
  COMPENSATION_AMENDED: { icon: Pencil, label: 'Amount Corrected',   tone: 'bg-violet-100',  cls: 'bg-violet-50 text-violet-700 ring-violet-100' },
  COMPENSATION_WAIVED:  { icon: Gift, label: 'Compensation Waived', tone: 'bg-gray-100',    cls: 'bg-gray-50 text-gray-600 ring-gray-200' },
  DEADLINE_CHANGED:     { icon: CalendarDays, label: 'Date Changed',        tone: 'bg-violet-100',  cls: 'bg-violet-50 text-violet-700 ring-violet-100' },
  BORROW_CONFIRMED:     { icon: Send, label: 'Book Issued',         tone: 'bg-green-100',   cls: 'bg-green-50 text-green-700 ring-green-100' },
  BORROW_APPROVED:      { icon: CircleCheck, label: 'Approved',            tone: 'bg-emerald-100', cls: 'bg-emerald-50 text-emerald-700 ring-emerald-100' },
  BORROW_REJECTED:      { icon: CircleX, label: 'Declined',            tone: 'bg-red-100',     cls: 'bg-red-50 text-red-600 ring-red-100' },
  BOOK_RETURNED:        { icon: Inbox, label: 'Book Returned',       tone: 'bg-blue-100',    cls: 'bg-blue-50 text-blue-700 ring-blue-100' },
  FINE:                 { icon: Coins, label: 'Fine',                tone: 'bg-red-100',     cls: 'bg-red-50 text-red-700 ring-red-100' }
};

// Notifications about a charge, which carry a live balance worth surfacing
// rather than leaving the member to re-read a frozen sentence.
const CHARGE_TYPES = ['COMPENSATION', 'COMPENSATION_PAID', 'COMPENSATION_AMENDED', 'COMPENSATION_WAIVED'];

const FILTERS = [
  { key: 'all', icon: Bell, label: 'All Notifications' },
  { key: 'unread', icon: Inbox, label: 'Unread' },
  { key: 'saved', icon: Bookmark, label: 'Saved' },
  { key: 'requests', icon: ClipboardList, label: 'Requests' },
  { key: 'notifications', icon: Bell, label: 'Notifications' },
  { key: 'messages', icon: MessageCircle, label: 'Messages' },
  { key: 'alerts', icon: AlertTriangle, label: 'Alerts' }
];

const Notifications = () => {
  const { user } = useAuth();
  const isLibrarian = isAdminRole(user?.role, user?.is_admin);
  const navigate = useNavigate();

  const [notifs, setNotifs] = useState([]);
  const [requests, setRequests] = useState([]);
  const [overdues, setOverdues] = useState([]);
  const [messages, setMessages] = useState([]);
  const [myLoans, setMyLoans] = useState([]);
  const [activity, setActivity] = useState([]);
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('all');
  const [processingId, setProcessingId] = useState(null);
  const [selectedMsg, setSelectedMsg] = useState(null);
  const [selectedNotif, setSelectedNotif] = useState(null);
  const [compose, setCompose] = useState(false);
  const [form, setForm] = useState({ recipient_id: '', subject: '', body: '' });
  const [sending, setSending] = useState(false);

  const load = useCallback(async () => {
    try {
      if (isLibrarian) {
        const weekAgo = new Date();
        weekAgo.setDate(weekAgo.getDate() - 7);
        const iso = (d) => d.toISOString().slice(0, 10);
        const [notificationRows, requestRows, overdueRows, messageRows, userRows, activityRes] = await Promise.all([
          fetchAllPages((page, limit) => notificationService.mine({ page, limit }), 100),
          fetchAllPages((page, limit) => borrowService.list({ status: 'REQUESTED', page, limit }), 100),
          fetchAllPages((page, limit) => borrowService.list({ status: 'OVERDUE', page, limit }), 100),
          fetchAllPages((page, limit) => messageService.inbox({ page, limit }), 100),
          fetchAllPages((page, limit) => userService.list({ page, limit }), 300),
          reportService.analytics({ from: iso(weekAgo), to: iso(new Date()), bucket: 'daily' })
        ]);
        setNotifs(notificationRows);
        setRequests(requestRows);
        setOverdues(overdueRows);
        setMessages(messageRows);
        setUsers(userRows.filter((u) => !isAdminRole(u.role, u.is_admin) && u.status === 'ACTIVE'));
        setActivity(activityRes.data?.data?.recent_activity || []);
      } else {
        const [notificationRows, messageRows, loanRes] = await Promise.all([
          fetchAllPages((page, limit) => notificationService.mine({ page, limit }), 100),
          fetchAllPages((page, limit) => messageService.inbox({ page, limit }), 100),
          borrowService.mine()
        ]);
        setNotifs(notificationRows);
        setMessages(messageRows);
        setMyLoans(loanRes.data.data || []);
        const libRes = await userService.librarian();
        setUsers(libRes.data.data ? [libRes.data.data] : []);
      }
    } catch (err) {
      setNotifs([]);
      setRequests([]);
      setOverdues([]);
      setMessages([]);
      setMyLoans([]);
      setUsers([]);
      setActivity([]);
      toast.error(err.response?.data?.message || 'Unable to retrieve notifications and related records.');
    } finally {
      setLoading(false);
    }
  }, [isLibrarian]);

  useEffect(() => { load(); }, [load]);

  // Live: any circulation change or new message reloads the center.
  useLibraryUpdates(load);
  useEffect(() => {
    const socket = getSocket();
    if (!socket) return undefined;
    const handler = () => load();
    socket.on('new_message', handler);
    socket.on('borrow_overdue', handler);
    // Compensation notices and their payment updates arrive live, so the centre
    // reflects a charge the moment it is recorded or settled.
    socket.on('compensation_charged', handler);
    socket.on('compensation_paid', handler);
    socket.on('compensation_amended', handler);
    socket.on('compensation_waived', handler);
    return () => {
      socket.off('new_message', handler);
      socket.off('borrow_overdue', handler);
      socket.off('compensation_charged', handler);
      socket.off('compensation_paid', handler);
      socket.off('compensation_amended', handler);
      socket.off('compensation_waived', handler);
    };
  }, [load]);

  // ---- Unified item list -----------------------------------------------------
  const items = useMemo(() => {
    const out = [];
    if (isLibrarian) {
      requests.forEach((r) => out.push({
        kind: 'request', id: r.id, ts: r.borrow_date,
        user: { first_name: r.first_name, last_name: r.last_name },
        name: `${r.first_name || ''} ${r.last_name || ''}`.trim(),
        customer_id: r.customer_id, title: r.title, copy_code: r.copy_code
      }));
      overdues.forEach((o) => out.push({
        kind: 'overdue', id: o.id, ts: o.due_date,
        name: `${o.first_name || ''} ${o.last_name || ''}`.trim(),
        customer_id: o.customer_id, title: o.title, copy_code: o.copy_code, due_date: o.due_date
      }));
    } else {
      myLoans.filter((l) => l.status === 'REQUESTED').forEach((r) => out.push({
        kind: 'request', id: r.id, ts: r.borrow_date, mine: true,
        user: user, name: `${user?.first_name || ''} ${user?.last_name || ''}`.trim(),
        customer_id: user?.customer_id, title: r.title, copy_code: r.copy_code
      }));
      myLoans.filter((l) => l.status === 'OVERDUE').forEach((o) => out.push({
        kind: 'overdue', id: o.id, ts: o.due_date, mine: true,
        name: `${user?.first_name || ''} ${user?.last_name || ''}`.trim(),
        customer_id: user?.customer_id, title: o.title, copy_code: o.copy_code, due_date: o.due_date
      }));
    }
    // Borrow requests appear as request cards; direct messages appear as
    // message cards — so those two types are dropped from the plain list.
    notifs
      .filter((n) => n.type !== 'BORROW_REQUEST' && n.type !== 'NEW_MESSAGE')
      .forEach((n) => out.push({ kind: 'notification', id: n.id, ts: n.created_at, notif: n }));
    messages.forEach((m) => out.push({ kind: 'message', id: m.id, ts: m.created_at, msg: m }));
    return out.sort((a, b) => new Date(b.ts) - new Date(a.ts));
  }, [isLibrarian, requests, overdues, myLoans, notifs, messages, user]);

  const counts = useMemo(() => ({
    all: items.length,
    // Saved is drawn from every notification, including message cards, because a
    // bookmark is about the message, not the kind of card it renders as.
    saved: notifs.filter((n) => n.is_bookmarked).length + messages.filter((m) => m.is_bookmarked).length,
    requests: items.filter((i) => i.kind === 'request').length,
    notifications: items.filter((i) => i.kind === 'notification').length,
    messages: items.filter((i) => i.kind === 'message').length,
    alerts: items.filter((i) => i.kind === 'overdue').length
  }), [items, notifs, messages]);

  const visible = useMemo(() => {
    if (filter === 'all') return items;
    if (filter === 'unread') {
      return items.filter((i) => (
        i.kind === 'notification' ? !i.notif.is_read
          : i.kind === 'message' ? !i.msg.is_read
            : true
      ));
    }
    if (filter === 'saved') {
      return items.filter((i) => (
        i.kind === 'notification' ? !!i.notif.is_bookmarked
          : i.kind === 'message' ? !!i.msg.is_bookmarked
            : false
      ));
    }
    if (filter === 'requests') return items.filter((i) => i.kind === 'request');
    if (filter === 'notifications') return items.filter((i) => i.kind === 'notification');
    if (filter === 'messages') return items.filter((i) => i.kind === 'message');
    if (filter === 'alerts') return items.filter((i) => i.kind === 'overdue');
    return items;
  }, [items, filter]);

  const markAllVisibleRead = async () => {
    try {
      await notificationService.markAllRead();
      setNotifs((prev) => prev.map((n) => ({ ...n, is_read: 1 })));
      toast.success('All notifications marked as read');
    } catch {
      toast.error('Could not mark all as read');
    }
  };

  const unreadCount = notifs.filter((n) => !n.is_read && n.type !== 'BORROW_REQUEST' && n.type !== 'NEW_MESSAGE').length
    + messages.filter((m) => !m.is_read).length
    + requests.length;

  // ---- Actions ---------------------------------------------------------------
  const handleReject = async (r) => {
    setProcessingId(r.id);
    try {
      const res = await borrowService.reject(r.id);
      toast.success(res.data.message);
      load();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to reject request');
      load();
    } finally {
      setProcessingId(null);
    }
  };

  const markNotifRead = async (n) => {
    if (n.is_read) return;
    try {
      await notificationService.markRead(n.id);
      setNotifs((prev) => prev.map((x) => (x.id === n.id ? { ...x, is_read: 1 } : x)));
      setSelectedNotif((s) => (s && s.id === n.id ? { ...s, is_read: 1 } : s));
    } catch { /* ignore */ }
  };

  // Reading is reversible: a member can put a message back to unread to flag
  // something they still need to deal with.
  const markNotifUnread = async (n) => {
    try {
      await notificationService.markUnread(n.id);
      setNotifs((prev) => prev.map((x) => (x.id === n.id ? { ...x, is_read: 0 } : x)));
      setSelectedNotif((s) => (s && s.id === n.id ? { ...s, is_read: 0 } : s));
      toast.success('Marked as unread');
    } catch {
      toast.error('Could not mark as unread');
    }
  };

  // "Save this one". Stored in the database, so it is still there next time the
  // member signs in on any device.
  const toggleNotifBookmark = async (n) => {
    try {
      const res = await notificationService.bookmark(n.id);
      const next = res.data.is_bookmarked;
      setNotifs((prev) => prev.map((x) => (x.id === n.id ? { ...x, is_bookmarked: next ? 1 : 0 } : x)));
      setSelectedNotif((s) => (s && s.id === n.id ? { ...s, is_bookmarked: next ? 1 : 0 } : s));
      toast.success(next ? 'Saved to your bookmarks' : 'Removed from saved');
    } catch {
      toast.error('Could not update bookmark');
    }
  };

  // Reopening a notification fetches it fresh, so the charge figures shown are
  // current rather than whatever they were when the page was first loaded.
  const openNotification = async (n) => {
    try {
      const res = await notificationService.get(n.id);
      setSelectedNotif(res.data.data);
    } catch {
      setSelectedNotif(n);
    }
    if (!n.is_read) markNotifRead(n);
  };

  const openMessage = async (m) => {
    setSelectedMsg(m);
    if (!m.is_read) {
      try {
        await messageService.markRead(m.id);
        setMessages((prev) => prev.map((x) => (x.id === m.id ? { ...x, is_read: 1 } : x)));
      } catch { /* ignore */ }
    }
  };

  const openCompose = (preset = {}) => {
    setForm({
      recipient_id: preset.recipient_id || (!isLibrarian ? (users[0]?.id || '') : ''),
      subject: preset.subject || '',
      body: ''
    });
    setCompose(true);
  };

  const handleSend = async (e) => {
    e.preventDefault();
    if (!form.recipient_id) return toast.error(isLibrarian ? 'Please select a member' : 'No librarian available');
    if (!form.body.trim()) return toast.error('Please write a message');
    setSending(true);
    try {
      const res = await messageService.send(form);
      toast.success(res.data.message);
      setCompose(false);
      setForm({ recipient_id: '', subject: '', body: '' });
      load();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to send message');
    } finally {
      setSending(false);
    }
  };

  // ---- Card renderers --------------------------------------------------------
  const iconBubble = (Icon, tone) => (
    <div className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${tone}`}>
      <Icon className="h-5 w-5" strokeWidth={1.9} aria-hidden="true" />
    </div>
  );

  const RequestCard = ({ item }) => (
    <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-4 flex gap-3.5 hover:shadow-md transition">
      {item.mine
        ? <UserAvatar user={item.user} size="sm" className="!w-11 !h-11 shrink-0" />
        : iconBubble(Hourglass, 'bg-amber-100')}
      <div className="flex-1 min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="px-2 py-0.5 rounded-full text-2xs font-bold bg-amber-50 text-amber-700 ring-1 ring-amber-200">BORROWING REQUEST</span>
          <span className="text-xs text-gray-500">{timeAgo(item.ts)}</span>
        </div>
        <p className="mt-1.5 text-sm text-gray-800">
          <span className="font-semibold">{item.name}</span> requested to borrow <span className="font-semibold">"{item.title}"</span>
        </p>
        <p className="mt-0.5 text-xs text-gray-500">
          {item.customer_id} · Copy <span className="font-mono">{item.copy_code}</span>
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-100 text-amber-700">Pending</span>
          {isLibrarian && !item.mine && (
            <span className="ml-auto flex gap-2">
              <button
                onClick={() => navigate('/admin/borrow')}
                className="px-3.5 py-1.5 bg-green-600 text-white rounded-lg text-xs font-semibold hover:bg-green-700 transition"
              >
                Scan member and book
              </button>
              <button
                onClick={() => handleReject(item)}
                disabled={processingId === item.id}
                className="px-3.5 py-1.5 bg-white text-red-600 border border-red-200 rounded-lg text-xs font-semibold hover:bg-red-50 transition disabled:opacity-60"
              >
                Reject
              </button>
            </span>
          )}
        </div>
      </div>
    </div>
  );

  // A charge notice. Shows the live balance rather than the amount as it stood
  // when the message was written, so a member who comes back after paying sees
  // "Paid" on the original notice without it having been rewritten.
  const ChargeFacts = ({ charge }) => {
    if (!charge) return null;
    if (!charge.available) {
      return (
        <p className="mt-2 text-xs text-gray-500 bg-gray-50 rounded-lg px-2.5 py-1.5">
          {charge.reason}
        </p>
      );
    }

    const settled = charge.paid_out;
    return (
      <dl className="mt-2.5 grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
        <div className="bg-gray-50 rounded-lg px-2.5 py-1.5">
          <dt className="text-gray-500 font-medium">Charged</dt>
          <dd className="font-bold text-gray-800">{formatCurrency(charge.amount, charge.currency_code || 'RWF')}</dd>
        </div>
        <div className="bg-gray-50 rounded-lg px-2.5 py-1.5">
          <dt className="text-gray-500 font-medium">Paid</dt>
          <dd className="font-bold text-gray-800">{formatCurrency(charge.paid, charge.currency_code || 'RWF')}</dd>
        </div>
        <div className={`rounded-lg px-2.5 py-1.5 ${settled ? 'bg-emerald-50' : 'bg-red-50'}`}>
          <dt className={`font-medium ${settled ? 'text-emerald-600' : 'text-red-500'}`}>
            {settled ? 'Balance' : 'Still owed'}
          </dt>
          <dd className={`font-bold ${settled ? 'text-emerald-700' : 'text-red-700'}`}>
            {formatCurrency(charge.balance, charge.currency_code || 'RWF')}
          </dd>
        </div>
        <div className="bg-gray-50 rounded-lg px-2.5 py-1.5">
          <dt className="text-gray-500 font-medium">Status</dt>
          <dd className={`font-bold ${settled ? 'text-emerald-700' : 'text-amber-700'}`}>
            {charge.waived ? 'Waived' : charge.status === 'PAID' ? 'Paid' : charge.status === 'PARTIAL' ? 'Partially paid' : 'Unpaid'}
          </dd>
        </div>
      </dl>
    );
  };

  const ChargeCard = ({ item }) => {
    const n = item.notif;
    const meta = NOTIF_META[n.type] || NOTIF_META.COMPENSATION;
    const settled = n.charge?.paid_out;

    return (
      <div className={`w-full text-left bg-white rounded-xl border shadow-sm p-4 flex gap-3.5 hover:shadow-md transition ${
        n.is_read ? 'border-gray-200' : 'border-red-200 ring-1 ring-red-100'
      }`}
      >
        {iconBubble(meta.icon, meta.tone)}
        <div className="flex-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className={`px-2 py-0.5 rounded-full text-2xs font-bold ring-1 ${meta.cls}`}>{meta.label.toUpperCase()}</span>
            {n.is_bookmarked && <span className="inline-flex items-center gap-1 text-2xs font-bold text-amber-600"><Bookmark className="h-3 w-3" aria-hidden="true" />SAVED</span>}
            <span className="text-xs text-gray-500">{timeAgo(item.ts)}</span>
            {!n.is_read && <span className="w-2 h-2 rounded-full bg-red-600" />}
          </div>

          <p className="mt-1.5 text-sm font-semibold text-gray-800">{n.title}</p>
          {/* First line only: the full notice, with every fact, is one click away
              and the card stays scannable in a long list. */}
          <p className="mt-0.5 text-xs text-gray-600 leading-relaxed whitespace-pre-line line-clamp-3">
            {n.message.split('\n').filter((l) => l.trim()).slice(0, 3).join('\n')}
          </p>

          <ChargeFacts charge={n.charge} />

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className={`px-2.5 py-0.5 rounded-full text-xs font-semibold ${n.is_read ? 'bg-gray-100 text-gray-500' : 'bg-red-100 text-red-700'}`}>
              {n.is_read ? 'Read' : 'Unread'}
            </span>
            <button
              onClick={() => openNotification(n)}
              className="px-3 py-1.5 bg-red-600 text-white rounded-lg text-xs font-semibold hover:bg-red-700 transition"
            >
              View details
            </button>
            <button
              onClick={() => toggleNotifBookmark(n)}
              title={n.is_bookmarked ? 'Remove from saved' : 'Save this notification'}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition ${
                n.is_bookmarked
                  ? 'bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-100'
                  : 'bg-white text-gray-500 border-gray-200 hover:bg-gray-50'
              }`}
            >
              <Bookmark className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />{n.is_bookmarked ? 'Saved' : 'Save'}
            </button>
            {n.is_read && (
              <button
                onClick={() => markNotifUnread(n)}
                className="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-white text-gray-500 border border-gray-200 hover:bg-gray-50 transition"
              >
                Mark unread
              </button>
            )}
          </div>
        </div>
      </div>
    );
  };

  const NotificationCard = ({ item }) => {
    const n = item.notif;
    const meta = NOTIF_META[n.type] || { icon: Bell, label: 'Notification', tone: 'bg-gray-100', cls: 'bg-gray-50 text-gray-600 ring-gray-200' };
    return (
      <div
        className={`w-full text-left bg-white rounded-xl border shadow-sm p-4 flex gap-3.5 hover:shadow-md transition ${n.is_read ? 'border-gray-200' : 'border-primary-200 ring-1 ring-primary-100'}`}
      >
        {iconBubble(meta.icon, meta.tone)}
        <div className="flex-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className={`px-2 py-0.5 rounded-full text-2xs font-bold ring-1 ${meta.cls}`}>{meta.label.toUpperCase()}</span>
            {n.is_bookmarked && <span className="inline-flex items-center gap-1 text-2xs font-bold text-amber-600"><Bookmark className="h-3 w-3" aria-hidden="true" />SAVED</span>}
            <span className="text-xs text-gray-500">{timeAgo(item.ts)}</span>
            {!n.is_read && <span className="w-2 h-2 rounded-full bg-primary-600"></span>}
          </div>
          <p className="mt-1.5 text-sm font-semibold text-gray-800">{n.title}</p>
          <p className="mt-0.5 text-xs text-gray-600 leading-relaxed">{n.message}</p>
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <span className={`px-2.5 py-0.5 rounded-full text-xs font-semibold ${n.is_read ? 'bg-gray-100 text-gray-500' : 'bg-blue-100 text-blue-700'}`}>
              {n.is_read ? 'Read' : 'Unread'}
            </span>
            <button
              onClick={() => markNotifRead(n)}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition ${
                n.is_read
                  ? 'bg-white text-gray-500 border border-gray-200 hover:bg-gray-50'
                  : 'bg-primary-600 text-white hover:bg-primary-700'
              }`}
            >
              {n.is_read ? 'Mark unread' : 'Mark as read'}
            </button>
            <button
              onClick={() => toggleNotifBookmark(n)}
              title={n.is_bookmarked ? 'Remove from saved' : 'Save this notification'}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition ${
                n.is_bookmarked
                  ? 'bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-100'
                  : 'bg-white text-gray-500 border-gray-200 hover:bg-gray-50'
              }`}
            >
              <Bookmark className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />{n.is_bookmarked ? 'Saved' : 'Save'}
            </button>
          </div>
        </div>
      </div>
    );
  };

  const MessageCard = ({ item }) => {
    const m = item.msg;
    const senderName = `${m.sender_first_name || ''} ${m.sender_last_name || ''}`.trim();
    return (
      <div className={`bg-white rounded-xl border shadow-sm p-4 flex gap-3.5 hover:shadow-md transition ${m.is_read ? 'border-gray-200' : 'border-violet-200 ring-1 ring-violet-100'}`}>
        {iconBubble(MessageCircle, 'bg-violet-100')}
        <div className="flex-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="px-2 py-0.5 rounded-full text-2xs font-bold bg-violet-50 text-violet-700 ring-1 ring-violet-200">MESSAGE</span>
            <span className="text-xs text-gray-500">{timeAgo(item.ts)}</span>
            {!m.is_read && <span className="w-2 h-2 rounded-full bg-violet-600"></span>}
          </div>
          <p className="mt-1.5 text-sm font-semibold text-gray-800">{m.subject || '(No subject)'}</p>
          <p className="mt-0.5 text-xs text-gray-600 line-clamp-2">{m.body}</p>
          <p className="mt-1 text-xs text-gray-500">From {senderName || 'Unknown'} {m.sender_customer_id ? `· ${m.sender_customer_id}` : ''}</p>
          <div className="mt-2.5 flex items-center gap-2">
            <span className={`px-2.5 py-0.5 rounded-full text-xs font-semibold ${m.is_read ? 'bg-gray-100 text-gray-500' : 'bg-violet-100 text-violet-700'}`}>
              {m.is_read ? 'Read' : 'Unread'}
            </span>
            <button
              onClick={() => openMessage(m)}
              className="ml-auto px-3.5 py-1.5 bg-white text-violet-700 border border-violet-200 rounded-lg text-xs font-semibold hover:bg-violet-50 transition"
            >
              View Details
            </button>
          </div>
        </div>
      </div>
    );
  };

  const OverdueCard = ({ item }) => (
    <div className="bg-white rounded-xl border border-red-200 shadow-sm p-4 flex gap-3.5 hover:shadow-md transition">
      {iconBubble(Clock3, 'bg-red-100')}
      <div className="flex-1 min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="px-2 py-0.5 rounded-full text-2xs font-bold bg-red-50 text-red-700 ring-1 ring-red-200">OVERDUE ALERT</span>
          <span className="text-xs text-gray-500">due {new Date(item.due_date).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}</span>
        </div>
        <p className="mt-1.5 text-sm text-gray-800">
          The book <span className="font-semibold">"{item.title}"</span> is overdue.
        </p>
        <p className="mt-0.5 text-xs text-gray-500">
          {item.mine ? 'Borrowed by you' : `Borrowed by ${item.name}`} · <span className="font-mono">{item.copy_code}</span>
        </p>
        <div className="mt-2.5 flex items-center gap-2">
          <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-red-100 text-red-700">Overdue</span>
          <button
            onClick={() => navigate(isLibrarian ? '/admin/borrow' : '/books')}
            className="ml-auto px-3.5 py-1.5 bg-white text-red-600 border border-red-200 rounded-lg text-xs font-semibold hover:bg-red-50 transition"
          >
            View Details
          </button>
        </div>
      </div>
    </div>
  );

  const CardFor = (item) => {
    const key = `${item.kind}-${item.id}`;
    if (item.kind === 'request') return <RequestCard key={key} item={item} />;
    if (item.kind === 'message') return <MessageCard key={key} item={item} />;
    if (item.kind === 'overdue') return <OverdueCard key={key} item={item} />;
    if (CHARGE_TYPES.includes(item.notif?.type)) return <ChargeCard key={key} item={item} />;
    return <NotificationCard key={key} item={item} />;
  };

  const Layout = isLibrarian ? AdminLayout : UserLayout;

  const statCards = [
    { icon: Bell, tone: 'bg-blue-100', label: 'Total Notifications', value: counts.all },
    { icon: Inbox, tone: 'bg-red-100', label: 'Unread', value: unreadCount },
    { icon: Bookmark, tone: 'bg-amber-100', label: 'Saved', value: counts.saved },
    { icon: ShieldAlert, tone: 'bg-amber-100', label: 'Overdue Alerts', value: counts.alerts }
  ];

  return (
    <Layout>
      {/* Header */}
      <div className="flex flex-wrap justify-between items-center gap-3 mb-5">
        <div>
          <h1 className="text-3xl sm:text-4xl font-bold text-[#3f6115] flex items-center gap-3">
            Notifications Center
            {unreadCount > 0 && (
              <span className="inline-flex items-center justify-center min-w-[28px] h-7 px-2 rounded-full bg-red-500 text-white text-xs font-bold">
                {unreadCount > 99 ? '99+' : unreadCount}
              </span>
            )}
          </h1>
          <p className="text-gray-500 text-base mt-1">Review system notifications, messages, and alerts. Everything here is saved, so you can come back to it at any time.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={markAllVisibleRead}
            disabled={unreadCount === 0}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-white border border-gray-300 text-gray-700 rounded-lg text-sm font-semibold hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed transition"
          >
            <Check className="h-4 w-4" aria-hidden="true" />Mark all read
          </button>
          <button
            onClick={() => openCompose()}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-green-600 text-white rounded-lg text-sm font-semibold hover:bg-green-700 shadow-sm transition"
          >
            <Mail className="h-4 w-4" aria-hidden="true" />New Message
          </button>
        </div>
      </div>

      {/* Statistics cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-5">
        {statCards.map((c) => (
          <div key={c.label} className="bg-white rounded-xl border border-gray-200 shadow-sm px-4 py-3 flex items-center gap-3">
            <div className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${c.tone}`}><c.icon className="h-5 w-5" strokeWidth={1.9} aria-hidden="true" /></div>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide truncate">{c.label}</p>
              <p className="text-2xl font-bold text-gray-900 leading-tight">{c.value}</p>
            </div>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
        {/* Main notification area */}
        <div className="lg:col-span-2">
          {/* Tabs */}
          <div className="flex flex-wrap gap-1.5 mb-4 bg-white rounded-xl border border-gray-200 shadow-sm p-1.5">
            {FILTERS.map((f) => (
              <button
                key={f.key}
                onClick={() => setFilter(f.key)}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition ${
                  filter === f.key ? 'bg-[#3f6115] text-white shadow-sm' : 'text-gray-600 hover:bg-gray-100'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          {loading ? (
            <div className="text-center py-14 text-gray-500">Loading notifications...</div>
          ) : visible.length === 0 ? (
            <div className="bg-white rounded-xl border border-dashed border-gray-300 px-6 py-14 text-center">
              <Bell className="mx-auto h-8 w-8 text-gray-400" strokeWidth={1.8} aria-hidden="true" />
              <p className="mt-2 text-sm font-medium text-gray-500">Nothing here yet</p>
              <p className="mt-1 text-xs text-gray-500">Requests, notifications, messages and alerts will appear here as they happen.</p>
            </div>
          ) : (
            <div className="space-y-3">
              {visible.map(CardFor)}
            </div>
          )}
        </div>

        {/* Right rail: quick filters + recent activity */}
        <div className="space-y-5">
          <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
            <div className="px-4 py-3 border-b border-gray-100 bg-gradient-to-r from-gray-50 to-slate-50">
              <h3 className="text-sm font-bold text-gray-800">Quick Filters</h3>
            </div>
            <div className="p-2">
              {FILTERS.map((f) => (
                <button
                  key={f.key}
                  onClick={() => setFilter(f.key)}
                  className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-sm transition ${
                    filter === f.key ? 'bg-green-50 text-[#3f6115] font-semibold' : 'text-gray-600 hover:bg-gray-50'
                  }`}
                >
                  <f.icon className="h-4 w-4" strokeWidth={1.9} aria-hidden="true" />
                  <span className="flex-1 text-left">{f.label}</span>
                  <span className={`px-2 py-0.5 rounded-full text-xs font-bold ${filter === f.key ? 'bg-[#3f6115] text-white' : 'bg-gray-100 text-gray-500'}`}>
                    {counts[f.key]}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
            <div className="px-4 py-3 border-b border-gray-100 bg-gradient-to-r from-gray-50 to-slate-50">
              <h3 className="text-sm font-bold text-gray-800">Recent Activity</h3>
            </div>
            <div className="divide-y divide-gray-100 max-h-80 overflow-y-auto">
              {(isLibrarian ? activity.slice(0, 8) : myLoans.slice(0, 8)).length === 0 ? (
                <p className="px-4 py-8 text-center text-xs text-gray-500">No recent activity.</p>
              ) : isLibrarian ? (
                activity.slice(0, 8).map((a, i) => (
                  <div key={i} className="px-4 py-2.5 flex items-center gap-2.5">
                    <span className={`w-2 h-2 rounded-full shrink-0 ${a.action === 'BORROWED' ? 'bg-blue-500' : a.action === 'RETURNED' ? 'bg-green-500' : 'bg-gray-400'}`}></span>
                    <div className="flex-1 min-w-0">
                      <p className="text-xs text-gray-700 truncate">
                        <span className="font-semibold">{a.title}</span> — {a.action.toLowerCase()}{a.student ? ` by ${a.student}` : ''}
                      </p>
                      <p className="text-2xs text-gray-500">{timeAgo(a.ts)}</p>
                    </div>
                  </div>
                ))
              ) : (
                myLoans.slice(0, 8).map((l) => (
                  <div key={l.id} className="px-4 py-2.5 flex items-center gap-2.5">
                    <span className={`w-2 h-2 rounded-full shrink-0 ${l.status === 'RETURNED' ? 'bg-green-500' : l.status === 'OVERDUE' ? 'bg-red-500' : 'bg-blue-500'}`}></span>
                    <div className="flex-1 min-w-0">
                      <p className="text-xs text-gray-700 truncate">
                        <span className="font-semibold">{l.title}</span> — {String(l.status).toLowerCase()}
                      </p>
                      <p className="text-2xs text-gray-500">{timeAgo(l.borrow_date)}</p>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Message detail modal */}
      <Modal open={!!selectedMsg} onClose={() => setSelectedMsg(null)} title={selectedMsg?.subject || 'Message'}>
        {selectedMsg && (
          <div>
            <p className="text-xs text-gray-500 mb-3">
              From {selectedMsg.sender_first_name} {selectedMsg.sender_last_name}
              {selectedMsg.sender_customer_id ? ` · ${selectedMsg.sender_customer_id}` : ''}
              {' · '}{timeAgo(selectedMsg.created_at)}
            </p>
            <p className="text-sm text-gray-800 whitespace-pre-wrap leading-relaxed">{selectedMsg.body}</p>
            <div className="flex justify-end gap-2 mt-5">
              <button
                onClick={() => { setSelectedMsg(null); openCompose({ recipient_id: selectedMsg.sender_id, subject: `Re: ${selectedMsg.subject || ''}` }); }}
                className="px-4 py-2 bg-green-600 text-white rounded-lg text-sm font-semibold hover:bg-green-700 transition"
              >
                Reply
              </button>
              <button onClick={() => setSelectedMsg(null)} className="px-4 py-2 border rounded-lg text-sm text-gray-600 hover:bg-gray-50">Close</button>
            </div>
          </div>
        )}
      </Modal>

      {/* Full notice. This is what the member reopens later, so it carries the whole
          message and the charge's current state — not just the summary on the
          card. */}
      <Modal
        open={!!selectedNotif}
        onClose={() => setSelectedNotif(null)}
        title={selectedNotif?.title || 'Notification'}
        zIndex={60}
      >
        {selectedNotif && (
          <div>
            <div className="flex flex-wrap items-center gap-2 mb-3">
              <span className="text-xs text-gray-500">
                {new Date(selectedNotif.created_at).toLocaleDateString('en-GB', {
                  weekday: 'short', month: 'long', day: 'numeric', year: 'numeric'
                })}
              </span>
              <span className={`px-2 py-0.5 rounded-full text-2xs font-semibold ${
                selectedNotif.is_read ? 'bg-gray-100 text-gray-500' : 'bg-red-100 text-red-700'
              }`}
              >
                {selectedNotif.is_read ? 'Read' : 'Unread'}
              </span>
              {selectedNotif.is_bookmarked && (
                <span className="px-2 py-0.5 rounded-full text-2xs font-semibold bg-amber-50 text-amber-700">
                  Saved
                </span>
              )}
            </div>

            <ChargeFacts charge={selectedNotif.charge} />

            <p className="mt-4 text-sm text-gray-800 whitespace-pre-wrap leading-relaxed">
              {selectedNotif.message}
            </p>

            <div className="flex flex-wrap justify-end gap-2 mt-5">
              {!isLibrarian && selectedNotif.charge?.available && !selectedNotif.charge.paid_out && (
                <button
                  onClick={() => navigate('/my-fines')}
                  className="px-4 py-2 bg-red-600 text-white rounded-lg text-sm font-semibold hover:bg-red-700 transition"
                >
                  View and settle this charge
                </button>
              )}
              {selectedNotif.is_read ? (
                <button
                  onClick={() => { markNotifUnread(selectedNotif); setSelectedNotif(null); }}
                  className="px-4 py-2 border rounded-lg text-sm text-gray-600 hover:bg-gray-50"
                >
                  Mark unread
                </button>
              ) : null}
              <button
                onClick={() => toggleNotifBookmark(selectedNotif)}
                className={`px-4 py-2 border rounded-lg text-sm font-semibold transition ${
                  selectedNotif.is_bookmarked
                    ? 'bg-amber-50 text-amber-700 border-amber-200'
                    : 'text-gray-600 hover:bg-gray-50'
                }`}
              >
                <Bookmark className="mr-1 inline h-4 w-4" aria-hidden="true" />{selectedNotif.is_bookmarked ? 'Remove from saved' : 'Save for later'}
              </button>
              <button onClick={() => setSelectedNotif(null)} className="px-4 py-2 border rounded-lg text-sm text-gray-600 hover:bg-gray-50">Close</button>
            </div>
          </div>
        )}
      </Modal>

      {/* Compose modal */}
      <Modal open={compose} onClose={() => setCompose(false)} title="New Message">
        <form onSubmit={handleSend}>
          <div className="mb-3">
            <label className="block text-xs font-semibold text-gray-600 mb-1">To *</label>
            <select
              value={form.recipient_id}
              onChange={(e) => setForm({ ...form, recipient_id: e.target.value })}
              className="w-full px-3 py-2 border rounded-lg text-sm bg-white focus:ring-2 focus:ring-primary-500 focus:outline-none"
              required
            >
              <option value="">-- Select recipient --</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.first_name} {u.last_name} · {u.customer_id} · {u.role}
                </option>
              ))}
            </select>
          </div>
          <div className="mb-3">
            <label className="block text-xs font-semibold text-gray-600 mb-1">Subject</label>
            <input
              value={form.subject}
              onChange={(e) => setForm({ ...form, subject: e.target.value })}
              placeholder="Message subject"
              className="w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-primary-500 focus:outline-none"
            />
          </div>
          <div className="mb-4">
            <label className="block text-xs font-semibold text-gray-600 mb-1">Message *</label>
            <textarea
              value={form.body}
              onChange={(e) => setForm({ ...form, body: e.target.value })}
              rows="4"
              placeholder="Write your message..."
              className="w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-primary-500 focus:outline-none"
              required
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setCompose(false)} className="px-4 py-2 border rounded-lg text-sm text-gray-600 hover:bg-gray-50">Cancel</button>
            <button type="submit" disabled={sending} className="px-5 py-2 bg-green-600 text-white rounded-lg text-sm font-semibold hover:bg-green-700 transition disabled:opacity-60">
              {sending ? 'Sending…' : 'Send Message'}
            </button>
          </div>
        </form>
      </Modal>
    </Layout>
  );
};

export default Notifications;
