import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import {
  Activity,
  ArchiveRestore,
  ArrowLeftRight,
  Bell,
  Bot,
  BookCopy,
  BookOpen,
  BookHeart,
  ChartNoAxesCombined,
  IdCard,
  LayoutDashboard,
  LibraryBig,
  QrCode,
  Settings,
  Tags,
  UserRound,
  Users,
  WalletCards,
  X,
} from 'lucide-react';
import { getRoleHomePath } from '../../utils/userRoles';
import { isAdminRole, isSuperAdmin } from '../../utils/userRoles';
import { useSidebarPreferences } from '../../context/SidebarPreferencesContext';
import { ADMIN_QUICK_ACCESS } from '../../navigation/adminQuickAccess';
import { prefetchRoute } from '../../navigation/routePrefetch';
import { OPEN_LIBRARY_ASSISTANT_EVENT } from '../../utils/assistantEvents';

const NavLink = ({ to, icon: Icon, label, onClick, active = false, asButton = false, variant = 'default' }) => {
  // The admin sidebar opts into the light-green navigation treatment; member
  // sidebars keep their existing neutral styling.
  const isAdmin = variant === 'admin';
  const stateClasses = isAdmin
    ? active
      ? 'border-[#8DC640] bg-[#F8FBED] text-[#16223A] shadow-sm ring-1 ring-[#8DC640]/25 dark:border-slate-600 dark:bg-slate-800 dark:text-white dark:ring-0'
      : 'border-[#E7EFD6] bg-[#F8FBED] text-[#24324A] hover:border-[#CFE0A8] hover:bg-[#EFF6DE] hover:text-[#13203A] dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-slate-700 dark:hover:bg-slate-800 dark:hover:text-white'
    : active
      ? 'border-slate-200 bg-white text-slate-900 shadow-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white'
      : 'border-transparent text-slate-700 hover:bg-slate-100 hover:text-slate-950 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white';
  const iconClasses = isAdmin
    ? active
      ? 'text-[#3f6115] dark:text-blue-300'
      : 'text-[#33445F] group-hover:text-[#16223A] dark:text-slate-400 dark:group-hover:text-slate-200'
    : active
      ? 'text-blue-700 dark:text-blue-300'
      : 'text-slate-500 group-hover:text-slate-800 dark:text-slate-400 dark:group-hover:text-slate-200';
  const className = `group flex items-center gap-3 px-2.5 py-2.5 rounded-xl text-sm font-medium transition-all duration-200 border ${stateClasses}`;
  const content = (
    <>
      <span className="flex h-9 w-9 shrink-0 items-center justify-center">
        <Icon
          className={`h-[21px] w-[21px] transition-colors duration-150 ${iconClasses}`}
          strokeWidth={1.9}
          aria-hidden="true"
        />
      </span>
      <span className="min-w-0 leading-none">
        <span className="block truncate">{label}</span>
      </span>
      {active && (
        <span className={`ml-auto h-1.5 w-1.5 shrink-0 rounded-full dark:bg-blue-300 ${isAdmin ? 'bg-[#3f6115]' : 'bg-blue-600'}`}></span>
      )}
    </>
  );

  return asButton ? (
    <button type="button" onClick={onClick} title={label} className={`${className} w-full text-left`}>
      {content}
    </button>
  ) : (
    <Link
      to={to}
      onClick={onClick}
      title={label}
      onMouseEnter={() => prefetchRoute(to)}
      onFocus={() => prefetchRoute(to)}
      className={className}
    >
      {content}
    </Link>
  );
};

const SectionLabel = ({ children }) => (
  <p className="px-2.5 pt-4 pb-1 text-xl font-extrabold tracking-normal text-slate-500 dark:text-slate-400">{children}</p>
);

const Sidebar = ({ open = false, onClose = () => {} }) => {
  const location = useLocation();
  const { user } = useAuth();
  const { links: sidebarLinks } = useSidebarPreferences();

  const isAdministrator = isAdminRole(user?.role, user?.is_admin);
  const superAdmin = isSuperAdmin(user);
  const isStudent = user?.role === 'STUDENT';
  const dashboardPath = getRoleHomePath(user?.role, user?.is_admin);

  const isActivePath = (path) => {
    if (path === '/admin') return location.pathname === '/admin';
    return location.pathname === path || location.pathname.startsWith(`${path}/`);
  };

  const groups = isAdministrator ? [
    {
      title: 'Overview',
      links: [
        { to: '/admin', icon: LayoutDashboard, label: 'Dashboard' }
      ]
    },
    {
      title: 'Members & Access',
      links: [
        { to: '/admin/users', icon: Users, label: 'Patron' },
        { to: '/admin/dear-book-club', icon: BookHeart, label: 'DEAR Book Club' },
        { to: '/admin/members', icon: UserRound, label: 'Members & Login' },
        { to: '/admin/qr-cards', icon: QrCode, label: 'QR Cards' }
      ]
    },
    {
      title: 'Library & Operations',
      links: [
        { to: '/admin/books', icon: LibraryBig, label: 'Books' },
        { to: '/admin/retired-books', icon: ArchiveRestore, label: 'Replacement Copy' },
        { to: '/admin/categories', icon: Tags, label: 'Categories & Subjects' },
        { to: '/admin/borrow', icon: ArrowLeftRight, label: 'Borrow / Return' },
        { to: '/admin/borrowings', icon: BookCopy, label: 'Circulation Records' },
        { to: '/admin/fines', icon: WalletCards, label: 'Fines & Payments' },
        { to: '/admin/notifications', icon: Bell, label: 'Notifications Center' },
        { to: '/admin/reports', icon: ChartNoAxesCombined, label: 'Reports' }
      ]
    },
    {
      title: 'Account',
      links: [
        { to: '/settings', icon: Settings, label: 'Settings' }
      ]
    }
  ] : [
    {
      title: 'Overview',
      links: [
        { to: dashboardPath, icon: LayoutDashboard, label: 'Dashboard' }
      ]
    },
    {
      title: 'My Library',
      links: [
        ...(isStudent ? [{ to: '/recent-activity', icon: Activity, label: 'Recent Activity' }] : []),
        { to: '/books', icon: LibraryBig, label: 'Borrow Books' },
        { to: '/reader', icon: BookOpen, label: 'My E-books' },
        { to: '/my-fines', icon: WalletCards, label: 'My Fines' }
      ]
    },
    {
      title: 'Account',
      links: [
        { to: '/notifications', icon: Bell, label: 'Notifications Center' },
        { to: '/my-qr', icon: IdCard, label: 'My QR Card' },
        { to: '/settings', icon: Settings, label: 'Settings' }
      ]
    }
  ];

  const librarianLinks = [
    { to: '/admin', icon: LayoutDashboard, label: 'Dashboard' },
    ...(superAdmin ? [{ to: '/admin/management', icon: Users, label: 'Admin Management' }] : []),
    { key: 'library-ai-assistant', icon: Bot, label: 'Library AI Assistant', asButton: true },
    ...ADMIN_QUICK_ACCESS
      .filter((item) => sidebarLinks.includes(item.key))
      .map((item) => ({ key: item.key, to: item.to, icon: item.icon, label: item.title }))
  ];

  return (
    <aside
      // On desktop the green must fill the WHOLE sidebar column, not just the
      // first viewport. The parent is a flex row that grows with the page, so
      // capping the height at h-screen left white space underneath on any long
      // page. self-stretch lets it match the row, and min-h-screen on the parent
      // still guarantees a full viewport when the page is short.
      // On mobile it stays a fixed h-screen drawer, which is what it needs to be
      // to slide over the content.
      className={`fixed z-50 inset-y-0 left-0 w-[272px] h-screen overflow-hidden bg-white text-slate-800 dark:bg-slate-950 dark:text-slate-100 flex flex-col transform transition-transform duration-300 ease-in-out lg:static lg:translate-x-0 lg:h-auto lg:self-stretch ${
        open ? 'translate-x-0 shadow-2xl' : '-translate-x-full'
      }`}
    >
      {/* Brand */}
      <div className="relative border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-center justify-center w-full min-h-[130px] bg-white px-3 py-4 shadow-sm ring-0 dark:bg-slate-950">
          <img
            src="/hope-haven-library-logo.png"
            alt="Hope Haven Library logo"
            className="w-24 h-auto object-contain drop-shadow-lg"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close menu"
            className="lg:hidden absolute right-5 flex h-8 w-8 items-center justify-center rounded-full bg-slate-100 text-slate-700 transition hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <X className="h-4 w-4" strokeWidth={1.9} aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Links */}
      <nav className="sidebar-nav-scroll relative min-h-0 flex-1 bg-white px-3 py-3 overflow-y-auto dark:bg-slate-950">
        {isAdministrator ? (
          <div className="space-y-1">
            {librarianLinks.map((link) => (
              <NavLink
                key={link.key || link.to}
                to={link.to}
                icon={link.icon}
                label={link.label}
                active={link.to ? isActivePath(link.to) : false}
                asButton={link.asButton}
                variant="admin"
                onClick={link.asButton
                  ? () => {
                    window.dispatchEvent(new Event(OPEN_LIBRARY_ASSISTANT_EVENT));
                    onClose();
                  }
                  : onClose}
              />
            ))}
          </div>
        ) : groups.map((group, gi) => (
          <div key={group.title} className={gi > 0 ? 'mt-1 border-t border-slate-200 pt-1 dark:border-slate-800' : ''}>
            <SectionLabel>{group.title}</SectionLabel>
            <div className="space-y-1">
              {group.links.map((link) => (
                <NavLink
                  key={link.to}
                  to={link.to}
                  icon={link.icon}
                  label={link.label}
                  active={isActivePath(link.to)}
                  onClick={onClose}
                />
              ))}
            </div>
          </div>
        ))}
      </nav>
    </aside>
  );
};

export default Sidebar;