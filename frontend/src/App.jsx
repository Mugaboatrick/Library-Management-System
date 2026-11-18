import React, { lazy, Suspense, useEffect } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate, Outlet, useLocation } from 'react-router-dom';
import { ToastContainer } from 'react-toastify';
import 'react-toastify/dist/ReactToastify.css';
import { CheckCircle2, Info, LoaderCircle, TriangleAlert, XCircle } from 'lucide-react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ThemeProvider, useTheme } from './context/ThemeContext';
import { NotificationProvider } from './context/NotificationContext';
import { SidebarPreferencesProvider } from './context/SidebarPreferencesContext';
import { getRoleHomePath, isAdminRole } from './utils/userRoles';
import ProtectedRoute from './components/common/ProtectedRoute';
import ScrollToTop from './components/common/ScrollToTop';
import Spinner from './components/common/Spinner';
import PageSkeleton from './components/common/PageSkeleton';
import { AdminLayoutFrame } from './components/layout/AdminLayout';
import { UserLayoutFrame } from './components/layout/UserLayout';
import { PublicLayoutFrame } from './components/layout/PublicLayout';
import { LayoutSlotContext } from './components/layout/layoutSlot';
import { prefetchRoute } from './navigation/routePrefetch';

const Login = lazy(() => import('./pages/auth/Login'));
const AdminLogin = lazy(() => import('./pages/auth/AdminLogin'));
const Register = lazy(() => import('./pages/auth/Register'));

// Public website — one page per navigation item, so deep links, refresh and
// Back/Forward all behave normally.
const Home = lazy(() => import('./pages/public/Home'));
const PublicCatalog = lazy(() => import('./pages/public/Catalog'));
const PublicAbout = lazy(() => import('./pages/public/About'));
const PublicFeatures = lazy(() => import('./pages/public/Features'));
const PublicHowItWorks = lazy(() => import('./pages/public/HowItWorks'));
const PublicContact = lazy(() => import('./pages/public/Contact'));

const AdminDashboard = lazy(() => import('./pages/admin/Dashboard'));
const AdminManagement = lazy(() => import('./pages/admin/AdminManagement'));
const AdminPasswordSetup = lazy(() => import('./pages/auth/AdminPasswordSetup'));
const AdminUsers = lazy(() => import('./pages/admin/Users'));
const AdminBooks = lazy(() => import('./pages/admin/Books'));
const AdminRetiredBooks = lazy(() => import('./pages/admin/RetiredBooks'));
const AdminEbooks = lazy(() => import('./pages/admin/Ebooks'));
const AdminAddBook = lazy(() => import('./pages/admin/AdminAddBook'));
const AdminBorrow = lazy(() => import('./pages/admin/Borrow'));
const AdminBorrowings = lazy(() => import('./pages/admin/Borrowings'));
const AdminFines = lazy(() => import('./pages/admin/Fines'));
const AdminReports = lazy(() => import('./pages/admin/Reports'));
const AdminQRCards = lazy(() => import('./pages/admin/QRCards'));
const AdminCategories = lazy(() => import('./pages/admin/Categories'));
const AdminMembers = lazy(() => import('./pages/admin/Members'));
const AdminDearBookClub = lazy(() => import('./pages/admin/DearBookClub'));
const Notifications = lazy(() => import('./pages/Notifications'));

const UserDashboard = lazy(() => import('./pages/UserDashboard'));
const RecentActivity = lazy(() => import('./pages/RecentActivity'));
const BrowseBooks = lazy(() => import('./pages/BrowseBooks'));
const MyFines = lazy(() => import('./pages/MyFines'));
const MyEbooks = lazy(() => import('./pages/MyEbooks'));
const EReader = lazy(() => import('./pages/EReader'));
const MyQRCode = lazy(() => import('./pages/MyQRCode'));
const Settings = lazy(() => import('./pages/Settings'));
const Welcome = lazy(() => import('./pages/Welcome'));
const ChangePassword = lazy(() => import('./pages/ChangePassword'));

const ShellOutlet = () => (
  <Suspense fallback={<PageSkeleton />}>
    <Outlet />
  </Suspense>
);

// One persistent shell for every signed-in route. Admin and member pages share
// this position in the tree, which is what keeps the sidebar, navbar, socket
// listeners and notification polling mounted across page changes (including
// admin <-> Settings) instead of tearing down and rebuilding them each time.
const AuthenticatedShell = () => {
  const { user, loading } = useAuth();
  const admin = isAdminRole(user?.role, user?.is_admin);

  useEffect(() => {
    if (!user) return undefined;
    const warm = () => {
      if (admin) {
        prefetchRoute('/admin/books');
        prefetchRoute('/admin/users');
        prefetchRoute('/admin/borrow');
      } else {
        prefetchRoute('/books');
        prefetchRoute('/notifications');
      }
    };
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(warm, { timeout: 2500 });
      return () => window.cancelIdleCallback?.(id);
    }
    const id = setTimeout(warm, 1200);
    return () => clearTimeout(id);
  }, [user, admin]);

  if (loading) return <Spinner full />;
  // Let ProtectedRoute decide where an anonymous visit goes; no shell flash.
  if (!user) return <Outlet />;

  return (
    <LayoutSlotContext.Provider value={admin ? 'admin' : 'member'}>
      {admin
        ? <AdminLayoutFrame><ShellOutlet /></AdminLayoutFrame>
        : <UserLayoutFrame><ShellOutlet /></UserLayoutFrame>}
    </LayoutSlotContext.Provider>
  );
};

const PublicShell = () => {
  const { pathname } = useLocation();
  return (
    <LayoutSlotContext.Provider value="public">
      <PublicLayoutFrame transparentNav={pathname === '/'}>
        <Suspense fallback={<PageSkeleton />}>
          <Outlet />
        </Suspense>
      </PublicLayoutFrame>
    </LayoutSlotContext.Provider>
  );
};

const HomeRedirect = () => {
  const { user, loading } = useAuth();
  if (loading) return <Spinner full />;
  if (!user) return <Navigate to="/login" replace />;
  return <Navigate to={getRoleHomePath(user.role, user.is_admin)} replace />;
};

const DashboardRedirect = () => {
  const { user } = useAuth();
  return <Navigate to={getRoleHomePath(user?.role, user?.is_admin)} replace />;
};

function AppRoutes() {
  return (
    <Suspense fallback={<Spinner full />}>
      <Routes>
        {/* Public website pages */}
        <Route element={<PublicShell />}>
          <Route path="/" element={<Home />} />
          <Route path="/catalog" element={<PublicCatalog />} />
          <Route path="/about" element={<PublicAbout />} />
          <Route path="/features" element={<PublicFeatures />} />
          <Route path="/how-it-works" element={<PublicHowItWorks />} />
          <Route path="/contact" element={<PublicContact />} />
        </Route>

        <Route path="/login" element={<Login />} />
        <Route path="/login/admin" element={<AdminLogin />} />
        <Route path="/register" element={<Register />} />
        {/* Mandatory first-login password setup. Open to anyone with a token
            (that is how a member reaches it), but the backend still blocks every
            other protected route until it is done. */}
        <Route path="/change-password" element={<ChangePassword />} />
        <Route path="/admin/setup-password" element={<AdminPasswordSetup />} />
        <Route path="/dashboard" element={<ProtectedRoute roles={['STUDENT','TEACHER','GUEST']}><DashboardRedirect /></ProtectedRoute>} />
        <Route path="/welcome" element={<ProtectedRoute roles={['LIBRARIAN','STUDENT','TEACHER','GUEST']}><Welcome /></ProtectedRoute>} />
        <Route path="/messages" element={<Navigate to="/notifications" replace />} />

        {/* Signed-in application: one shell, many pages. */}
        <Route element={<AuthenticatedShell />}>
          {/* Admin routes */}
          <Route path="/admin" element={<ProtectedRoute roles={['ADMIN']}><AdminDashboard /></ProtectedRoute>} />
          <Route path="/admin/management" element={<ProtectedRoute roles={['SUPER_ADMIN']}><AdminManagement /></ProtectedRoute>} />
          <Route path="/admin/users" element={<ProtectedRoute roles={['LIBRARIAN']}><AdminUsers /></ProtectedRoute>} />
          <Route path="/admin/books" element={<ProtectedRoute roles={['LIBRARIAN']}><AdminBooks /></ProtectedRoute>} />
          <Route path="/admin/retired-books" element={<ProtectedRoute roles={['LIBRARIAN']}><AdminRetiredBooks /></ProtectedRoute>} />
          <Route path="/admin/books/new" element={<ProtectedRoute roles={['LIBRARIAN']}><AdminAddBook /></ProtectedRoute>} />
          <Route path="/admin/borrow" element={<ProtectedRoute roles={['LIBRARIAN']}><AdminBorrow /></ProtectedRoute>} />
          <Route path="/admin/borrowings" element={<ProtectedRoute roles={['LIBRARIAN']}><AdminBorrowings /></ProtectedRoute>} />
          <Route path="/admin/fines" element={<ProtectedRoute roles={['LIBRARIAN']}><AdminFines /></ProtectedRoute>} />
          <Route path="/admin/ebooks" element={<ProtectedRoute roles={['LIBRARIAN']}><AdminEbooks /></ProtectedRoute>} />
          <Route path="/admin/reports" element={<ProtectedRoute roles={['LIBRARIAN']}><AdminReports /></ProtectedRoute>} />
          <Route path="/admin/qr-cards" element={<ProtectedRoute roles={['LIBRARIAN']}><AdminQRCards /></ProtectedRoute>} />
          <Route path="/admin/categories" element={<ProtectedRoute roles={['LIBRARIAN']}><AdminCategories /></ProtectedRoute>} />
          <Route path="/admin/shelf-locations" element={<ProtectedRoute roles={['LIBRARIAN']}><Navigate to="/settings?section=shelf-locations" replace /></ProtectedRoute>} />
          <Route path="/admin/members" element={<ProtectedRoute roles={['LIBRARIAN']}><AdminMembers /></ProtectedRoute>} />
          <Route path="/admin/dear-book-club" element={<ProtectedRoute roles={['LIBRARIAN']}><AdminDearBookClub /></ProtectedRoute>} />
          <Route path="/admin/dear-book-club/:category" element={<ProtectedRoute roles={['LIBRARIAN']}><AdminDearBookClub /></ProtectedRoute>} />
          <Route path="/admin/messages" element={<ProtectedRoute roles={['LIBRARIAN']}><Navigate to="/admin/notifications" replace /></ProtectedRoute>} />
          <Route path="/admin/notifications" element={<ProtectedRoute roles={['LIBRARIAN']}><Notifications /></ProtectedRoute>} />

          {/* Each member role has a distinct dashboard URL and access guard. */}
          <Route path="/student" element={<ProtectedRoute roles={['STUDENT']}><UserDashboard /></ProtectedRoute>} />
          <Route path="/teacher" element={<ProtectedRoute roles={['TEACHER']}><UserDashboard /></ProtectedRoute>} />
          <Route path="/guest" element={<ProtectedRoute roles={['GUEST']}><UserDashboard /></ProtectedRoute>} />
          <Route path="/recent-activity" element={<ProtectedRoute roles={['STUDENT']}><RecentActivity /></ProtectedRoute>} />
          <Route path="/books" element={<ProtectedRoute roles={['STUDENT','TEACHER','GUEST']}><BrowseBooks /></ProtectedRoute>} />
          <Route path="/my-fines" element={<ProtectedRoute roles={['STUDENT','TEACHER','GUEST']}><MyFines /></ProtectedRoute>} />
          <Route path="/reader" element={<ProtectedRoute roles={['STUDENT','TEACHER','GUEST']}><MyEbooks /></ProtectedRoute>} />
          <Route path="/my-qr" element={<ProtectedRoute roles={['STUDENT','TEACHER','GUEST']}><MyQRCode /></ProtectedRoute>} />
          <Route path="/notifications" element={<ProtectedRoute roles={['STUDENT','TEACHER','GUEST']}><Notifications /></ProtectedRoute>} />
          <Route path="/settings" element={<ProtectedRoute roles={['LIBRARIAN','STUDENT','TEACHER','GUEST']}><Settings /></ProtectedRoute>} />
        </Route>

        {/* The e-reader takes over the viewport on purpose; it keeps its own
            full-screen chrome rather than the navigation shell. */}
        <Route path="/reader/:id" element={<ProtectedRoute roles={['STUDENT','TEACHER','GUEST','LIBRARIAN','SUPER_ADMIN']}><EReader /></ProtectedRoute>} />

        <Route path="*" element={<HomeRedirect />} />
      </Routes>
    </Suspense>
  );
}

function ToastCenter() {
  const { theme } = useTheme();
  const icons = {
    success: <CheckCircle2 className="h-5 w-5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />,
    error: <XCircle className="h-5 w-5 text-red-600 dark:text-red-400" aria-hidden="true" />,
    warning: <TriangleAlert className="h-5 w-5 text-amber-600 dark:text-amber-400" aria-hidden="true" />,
    info: <Info className="h-5 w-5 text-sky-600 dark:text-sky-400" aria-hidden="true" />
  };
  return (
    <ToastContainer
      position="top-right"
      autoClose={3500}
      closeButton
      newestOnTop
      pauseOnFocusLoss
      draggable
      theme={theme}
      icon={({ type, isLoading }) => (
        isLoading
          ? <LoaderCircle className="h-5 w-5 animate-spin text-[#3f6115] dark:text-[#c9ee8d]" aria-hidden="true" />
          : icons[type] || icons.info
      )}
      toastClassName="hh-toast"
      bodyClassName="hh-toast-body"
    />
  );
}

function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <Router>
          <NotificationProvider>
            <SidebarPreferencesProvider>
              <ScrollToTop />
              <AppRoutes />
            </SidebarPreferencesProvider>
          </NotificationProvider>
        </Router>
        <ToastCenter />
      </AuthProvider>
    </ThemeProvider>
  );
}

export default App;
