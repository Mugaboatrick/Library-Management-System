import React from 'react';
import { Link } from 'react-router-dom';
import UserLayout from '../components/layout/UserLayout';
import { useAuth } from '../context/AuthContext';
import { BookOpen, IdCard, LibraryBig } from 'lucide-react';
import { BRAND } from '../config/branding';

const UserDashboard = () => {
  const { user } = useAuth();

  // "STUDENT" -> "Student". Derived from the session, so it stays correct
  // without a request.
  const roleLabel = user?.role ? user.role.charAt(0) + user.role.slice(1).toLowerCase() : '';
  const memberId = user?.customer_id || '';

  return (
    <UserLayout>
      <div className="w-full overflow-hidden rounded-lg bg-[#eaf6cd] dark:bg-[#202a38]">
        {/* Mirrors the administrator dashboard: one full-bleed hero with the
            library photo and the same scale of type, so the two dashboards feel
            like the same product. Only the actions differ, since a member
            browses, shows a card to borrow, and reads e-books. */}
        <section className="relative isolate flex min-h-[calc(100dvh-120px)] w-full">
          <img
            src="/library-bg.jpg"
            alt="Bookshelves in the Hope Haven library"
            className="absolute inset-0 -z-20 block h-full w-full object-cover object-center"
          />
          <div className="absolute inset-0 -z-10 bg-gradient-to-r from-[#f6fbe7]/95 via-[#f6fbe7]/88 to-[#f6fbe7]/45 sm:via-[#f6fbe7]/80 sm:to-transparent dark:from-[#202a38]/95 dark:via-[#202a38]/85 dark:to-[#151c27]/50" />

          <div className="flex w-full max-w-3xl flex-col items-start justify-center px-6 py-8 sm:px-10">
            <span className="inline-flex items-center gap-2 rounded-full bg-[#d7efa2] px-4 py-1.5 text-sm font-extrabold uppercase tracking-wide text-[#57841f] dark:bg-[#2a4035] dark:text-[#c9ee8d] sm:text-base">
              <LibraryBig className="h-4 w-4 sm:h-5 sm:w-5" strokeWidth={1.9} aria-hidden="true" /> {BRAND.name}
            </span>

            <h1 className="mt-4 text-4xl font-extrabold leading-[1.05] tracking-tight text-[#3f6115] dark:text-[#c9ee8d] sm:text-5xl lg:text-6xl">
              Welcome to<br />{BRAND.name}
            </h1>

            <p className="mt-4 text-lg font-semibold text-[#57841f] dark:text-[#c9ee8d] sm:text-xl lg:text-2xl">
              {BRAND.tagline}
            </p>

            {/* Shown only when the session has both, so a half-loaded profile
                never renders a dangling separator. */}
            {(roleLabel || memberId) && (
              <p className="mt-3 text-sm font-medium text-[#57841f]/85 dark:text-[#c9ee8d]/90 sm:text-base">
                {[roleLabel, memberId].filter(Boolean).join(' \u00b7 ')}
              </p>
            )}

            <div className="mt-6 flex flex-wrap gap-3">
              <Link to="/books" className="inline-flex items-center gap-2.5 rounded-full bg-[#8DC640] px-6 py-3 text-base font-bold text-white transition hover:bg-[#a2cf52] dark:bg-[#8DC640] dark:hover:bg-[#74a831] dark:text-white">
                <LibraryBig className="h-5 w-5" strokeWidth={1.9} aria-hidden="true" /> Explore Books
              </Link>
              <Link to="/my-qr" className="inline-flex items-center gap-2.5 rounded-full border border-[#8DC640] bg-white/80 px-6 py-3 text-base font-bold text-[#57841f] transition hover:bg-white dark:border-[#8DC640] dark:bg-[#293547] dark:text-[#c9ee8d] dark:hover:bg-[#293547]">
                <IdCard className="h-5 w-5" strokeWidth={1.9} aria-hidden="true" /> My QR Card
              </Link>
              <Link to="/reader" className="inline-flex items-center gap-2.5 rounded-full border border-[#8DC640] bg-white/80 px-6 py-3 text-base font-bold text-[#57841f] transition hover:bg-white dark:border-[#8DC640] dark:bg-[#293547] dark:text-[#c9ee8d] dark:hover:bg-[#293547]">
                <BookOpen className="h-5 w-5" strokeWidth={1.9} aria-hidden="true" /> Read E-Books
              </Link>
            </div>
          </div>
        </section>
      </div>
    </UserLayout>
  );
};

export default UserDashboard;
