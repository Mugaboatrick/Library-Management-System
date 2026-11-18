// Route chunk prefetching.
//
// Navigation links call prefetchRoute() on hover/focus (and the shell warms a
// couple of likely-next pages while idle). Vite's dynamic import is cached by
// the browser, so the later route navigation reuses the same module instead of
// downloading it again. All loaders mirror the lazy() imports in App.jsx.
const routeLoaders = {
  '/': () => import('../pages/public/Home'),
  '/catalog': () => import('../pages/public/Catalog'),
  '/about': () => import('../pages/public/About'),
  '/features': () => import('../pages/public/Features'),
  '/how-it-works': () => import('../pages/public/HowItWorks'),
  '/contact': () => import('../pages/public/Contact'),
  '/admin': () => import('../pages/admin/Dashboard'),
  '/admin/management': () => import('../pages/admin/AdminManagement'),
  '/admin/users': () => import('../pages/admin/Users'),
  '/admin/books/new': () => import('../pages/admin/AdminAddBook'),
  '/admin/books': () => import('../pages/admin/Books'),
  '/admin/retired-books': () => import('../pages/admin/RetiredBooks'),
  '/admin/ebooks': () => import('../pages/admin/Ebooks'),
  '/admin/borrow': () => import('../pages/admin/Borrow'),
  '/admin/borrowings': () => import('../pages/admin/Borrowings'),
  '/admin/fines': () => import('../pages/admin/Fines'),
  '/admin/reports': () => import('../pages/admin/Reports'),
  '/admin/qr-cards': () => import('../pages/admin/QRCards'),
  '/admin/categories': () => import('../pages/admin/Categories'),
  '/admin/members': () => import('../pages/admin/Members'),
  '/admin/dear-book-club': () => import('../pages/admin/DearBookClub'),
  '/admin/notifications': () => import('../pages/Notifications'),
  '/student': () => import('../pages/UserDashboard'),
  '/teacher': () => import('../pages/UserDashboard'),
  '/guest': () => import('../pages/UserDashboard'),
  '/recent-activity': () => import('../pages/RecentActivity'),
  '/books': () => import('../pages/BrowseBooks'),
  '/my-fines': () => import('../pages/MyFines'),
  '/reader': () => import('../pages/MyEbooks'),
  '/my-qr': () => import('../pages/MyQRCode'),
  '/notifications': () => import('../pages/Notifications'),
  '/settings': () => import('../pages/Settings')
};

const prefetched = new Set();
const prefetchKeys = Object.keys(routeLoaders).sort((a, b) => b.length - a.length);

export const prefetchRoute = (path) => {
  if (!path || prefetched.has(path)) return;
  const clean = String(path).split('?')[0].replace(/\/+$/, '') || '/';
  const key = prefetchKeys.find((candidate) => clean === candidate || clean.startsWith(`${candidate}/`));
  if (!key || prefetched.has(key)) return;
  prefetched.add(key);
  routeLoaders[key]().catch(() => prefetched.delete(key));
};
