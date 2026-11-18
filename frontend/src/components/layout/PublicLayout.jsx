import React, { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { getRoleHomePath } from '../../utils/userRoles';
import { GENERAL_CONTACT, SCHOOL } from '../public/publicContent';
import { BRAND } from '../../config/branding';
import { useInsideLayoutSlot } from './layoutSlot';
import { Menu, X } from 'lucide-react';

// The public website's own navigation. Each entry is a real route, so a deep
// link, a refresh and Back/Forward all behave like any other page.
export const PUBLIC_NAV = [
  { id: 'home', label: 'Home', to: '/' },
  { id: 'catalog', label: 'Catalog', to: '/catalog' },
  { id: 'about', label: 'About Us', to: '/about' },
  { id: 'features', label: 'Features', to: '/features' },
  { id: 'how', label: 'How It Works', to: '/how-it-works' },
  { id: 'contact', label: 'Contact Us', to: '/contact' }
];

/**
 * Shared shell for every public page: the sticky navbar and the footer.
 * Keeping them here is what guarantees the public website looks and navigates
 * identically no matter which page is open.
 *
 * There is no sidebar. Every destination is a real route listed in the navbar,
 * so a second column of links duplicated them and only stole horizontal space
 * from the content. On small screens the same links collapse into the menu
 * button, which is why navigation is unaffected by the sidebar's removal.
 *
 * `transparentNav` is used on Home, where the bright hero runs underneath the
 * bar; every other page gets a solid white bar so the links stay readable.
 */
const PublicLayoutFrame = ({ children, transparentNav = false, activeId }) => {
  const { user } = useAuth();
  const location = useLocation();
  const [scrolled, setScrolled] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef(null);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Route changes reset the scroll position, so the bar must re-evaluate and
  // the mobile menu must close whenever the page changes.
  useEffect(() => {
    setScrolled(window.scrollY > 24);
    setMenuOpen(false);
  }, [location.pathname]);

  // Close the menu on Escape or when clicking outside it.
  useEffect(() => {
    if (!menuOpen) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setMenuOpen(false); };
    const onClick = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) setMenuOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onClick);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onClick);
    };
  }, [menuOpen]);

  const overHero = transparentNav && !scrolled;
  const current = activeId
    || PUBLIC_NAV.find((n) => (n.to === '/' ? location.pathname === '/' : location.pathname.startsWith(n.to)))?.id
    || 'home';

  const navLinkClass = (active) => `px-3 py-2 rounded-lg text-sm font-semibold transition ${
    active
      ? 'bg-[#8DC640] text-white'
      : 'text-slate-600 hover:text-[#3f6115] hover:bg-gray-100'
  }`;

  return (
    <div className="min-h-screen bg-white text-slate-800">
      {/* ===== Public navbar — full width, no sidebar beside it ===== */}
      <header
        className={`fixed top-0 left-0 right-0 z-30 transition-all duration-300 ease-out ${
          overHero
            ? 'bg-transparent border-b border-transparent'
            : 'bg-white/95 backdrop-blur border-b border-gray-100 shadow-[0_1px_12px_rgba(15,23,42,0.05)]'
        }`}
      >
        {/* Full-width row: the brand sits flush against the far-left corner of
            the bar, with the navigation keeping to the right. */}
        <div className="w-full flex items-center justify-between h-16 pl-4 sm:pl-6 lg:pl-8 pr-4 sm:pr-6 lg:pr-8 gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <Link to="/" className="flex items-center gap-2 min-w-0">
              <img src="/hope-haven-library-logo.png" alt="" className="w-8 h-8 object-contain shrink-0" />
              <span className="hidden sm:block font-bold text-lg truncate text-slate-900">{BRAND.name}</span>
            </Link>
          </div>

          {/* Section links — active item is filled with the brand green */}
          <nav className="hidden xl:flex items-center gap-1" aria-label="Public pages">
            {PUBLIC_NAV.map((item) => (
              <Link
                key={item.id}
                to={item.to}
                aria-current={current === item.id ? 'page' : undefined}
                className={navLinkClass(current === item.id)}
              >
                {item.label}
              </Link>
            ))}
          </nav>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <Link
              to={user ? getRoleHomePath(user.role, user.is_admin) : '/login'}
              className="px-4 sm:px-5 py-2 rounded-full text-sm font-semibold text-white bg-[#8DC640] hover:bg-[#7ab332] shadow-sm hover:shadow-md transition whitespace-nowrap"
            >
              {user ? 'Go to Dashboard' : 'Sign In'}
            </Link>

            {/* Menu button carries the navigation on tablet and mobile */}
            <button
              type="button"
              onClick={() => setMenuOpen((v) => !v)}
              aria-label={menuOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={menuOpen}
              className={`xl:hidden w-10 h-10 rounded-lg flex items-center justify-center transition shrink-0 ${
                overHero
                  ? 'bg-white/70 text-slate-700 border border-slate-200 backdrop-blur-sm hover:bg-white'
                  : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
              }`}
            >
              {menuOpen
                ? <X className="h-5 w-5" strokeWidth={1.9} aria-hidden="true" />
                : <Menu className="h-5 w-5" strokeWidth={1.9} aria-hidden="true" />}
            </button>
          </div>
        </div>

        {/* Mobile / tablet navigation panel */}
        {menuOpen && (
          <div
            ref={menuRef}
            className="xl:hidden border-t border-gray-100 bg-white shadow-lg"
          >
            <nav className="mx-auto w-full max-w-7xl px-4 sm:px-6 py-3 grid gap-1" aria-label="Public pages">
              {PUBLIC_NAV.map((item) => (
                <Link
                  key={item.id}
                  to={item.to}
                  aria-current={current === item.id ? 'page' : undefined}
                  className={`${navLinkClass(current === item.id)} block text-center`}
                >
                  {item.label}
                </Link>
              ))}
            </nav>
          </div>
        )}
      </header>

      {/* Content spans the full width that the sidebar used to occupy */}
      <main className="pt-16">
        {children}
      </main>

      <PublicFooter />
    </div>
  );
};

/** Compact footer (black), shared by every public page. */
export const PublicFooter = () => {
  return (
    <footer className="w-full bg-black border-t border-white/10">
      <div className="w-full px-5 sm:px-6 lg:px-8 py-8">
        <div className="grid gap-7 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <div className="flex items-center gap-2.5">
              <img src={BRAND.logoPath} alt={BRAND.logoAlt} className="w-8 h-8 object-contain shrink-0" />
              <p className="font-bold text-white text-sm leading-tight">{BRAND.name}</p>
            </div>
            <p className="mt-2 text-sm text-[#8DC640] font-semibold">{BRAND.tagline}</p>
          </div>

          <div>
            <h4 className="text-xs font-bold uppercase tracking-wider text-white/80">Quick Links</h4>
            <ul className="mt-2.5 flex flex-wrap gap-x-5 gap-y-1.5 text-sm">
              {PUBLIC_NAV.slice(0, 4).map((n) => (
                <li key={n.id}>
                  <Link to={n.to} className="text-white/80 hover:text-white transition">{n.label}</Link>
                </li>
              ))}
            </ul>
          </div>

          {/* Same official details as the Contact page, kept compact. */}
          <div>
            <h4 className="text-xs font-bold uppercase tracking-wider text-white/80">Contact</h4>
            <ul className="mt-2.5 space-y-1.5 text-sm text-white/80">
              <li>{SCHOOL.location}</li>
              {GENERAL_CONTACT.map((row) => (
                <li key={row.key} className="break-words">
                  {row.href ? (
                    <a
                      href={row.href}
                      {...(row.external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
                      className="hover:text-white transition"
                    >
                      {row.value}
                    </a>
                  ) : (
                    row.value
                  )}
                </li>
              ))}
            </ul>
          </div>
        </div>

        <div className="mt-7 pt-4 border-t border-white/10">
          <p className="text-xs text-white/70">
            © {new Date().getFullYear()} {BRAND.name}. All rights reserved.
          </p>
        </div>
      </div>
    </footer>
  );
};

// The public shell is mounted once by the route group; pages keep their own
// <PublicLayout> wrapper for markup continuity, which forwards children here.
const PublicLayout = ({ children }) => {
  const insideShell = useInsideLayoutSlot();
  if (insideShell) return children;
  return <PublicLayoutFrame>{children}</PublicLayoutFrame>;
};

export { PublicLayoutFrame };
export default PublicLayout;