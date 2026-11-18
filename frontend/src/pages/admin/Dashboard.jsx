import { useMemo, useState } from 'react';
import { ArrowUpRight, Check, Plus, Search, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import AdminLayout from '../../components/layout/AdminLayout';
import { useAuth } from '../../context/AuthContext';
import { useSidebarPreferences } from '../../context/SidebarPreferencesContext';
import { ADMIN_QUICK_ACCESS } from '../../navigation/adminQuickAccess';
import { BRAND } from '../../config/branding';
import { isAdminRole } from '../../utils/userRoles';

const AdminDashboard = () => {
  const { user, isSuperAdmin } = useAuth();
  const isAdministrator = isAdminRole(user?.role, user?.is_admin);
  const { links, loading, savingKey, setLinkEnabled } = useSidebarPreferences();
  const [query, setQuery] = useState('');
  const librarianName = [user?.first_name, user?.last_name].filter(Boolean).join(' ').trim() || 'Librarian';
  const responsibilityLabel = user?.responsibility === 'SECONDARY'
    ? 'Secondary Education'
    : user?.responsibility === 'TVET'
      ? 'Technical and Vocational Education (TVET)'
      : user?.responsibility === 'ALL'
        ? 'Library Operations'
        : user?.responsibility || 'Not assigned';

  const search = query.trim().toLowerCase();
  const filteredLinks = useMemo(() => {
    if (!search) return ADMIN_QUICK_ACCESS;
    return ADMIN_QUICK_ACCESS.filter(({ key, title, description, to }) => (
      [title, description, key, to].join(' ').toLowerCase().includes(search)
    ));
  }, [search]);

  return (
    <AdminLayout>
      <div className="min-w-0 flex-1 bg-white px-4 pb-8 pt-2 dark:bg-slate-950 sm:px-6 lg:px-8">
        <section className="relative isolate flex min-h-[200px] flex-col justify-center overflow-hidden rounded-xl border border-gray-100 shadow-sm dark:border-slate-800 sm:min-h-[230px]">
          {/* Library photo used only as the Welcome section background. It is
              absolutely positioned and object-cover keeps it filling the card
              evenly, without stretching the image. */}
          <img
            src="/mmm.png"
            alt=""
            aria-hidden="true"
            className="absolute inset-0 -z-20 h-full w-full object-cover object-center"
          />
          {/* No overlay: the photograph is shown at its natural brightness,
              colours and clarity. */}

          <div className="relative px-5 py-7 sm:px-8 sm:py-9">
            <h1 className="mt-2 text-2xl font-bold tracking-tight text-white sm:text-3xl">
              Welcome, {librarianName}!
            </h1>
            <p className="mt-2 text-sm font-semibold text-slate-100 sm:text-base">
              {BRAND.name} — {BRAND.description}
            </p>
            <p className="mt-3 text-sm text-slate-200 sm:text-base">
              Together for a knowledgeable and brighter future.
            </p>
            {!isSuperAdmin && (
              <p className="mt-3 inline-flex rounded-full bg-white/80 px-3 py-1 text-xs font-semibold text-slate-700 dark:bg-slate-900/80 dark:text-slate-200">
                Assigned responsibility: {responsibilityLabel}
              </p>
            )}
          </div>
        </section>

        {isSuperAdmin && (
          <section className="mt-6 rounded-xl border border-emerald-200 bg-emerald-50 p-5 dark:border-emerald-900 dark:bg-emerald-950/30">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-white">Administrator accounts</h2>
                <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                  Manage administrator roles, responsibilities, account status, password setup, and audit history.
                </p>
              </div>
              <Link to="/admin/management" className="inline-flex items-center gap-2 self-start rounded-lg bg-[#3f6115] px-4 py-2 text-sm font-semibold text-white hover:bg-[#2c430e]">
                Open Admin Management <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </div>
          </section>
        )}

        {isAdministrator && <section className="mt-6" aria-labelledby="quick-access-heading">
          <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 id="quick-access-heading" className="text-xl font-bold text-slate-900 dark:text-white">
                Quick Access
              </h2>
              <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                Access your library management tools and important system pages.
              </p>
            </div>

            {/* Filters the quick-access cards below, so a librarian with many
                links can find one by name, description or route without
                scanning the whole grid. */}
            <div className="w-full sm:max-w-xs">
              <label htmlFor="dashboard-link-search" className="sr-only">
                Search dashboard links
              </label>
              <div className="relative">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400 dark:text-slate-500"
                  aria-hidden="true"
                />
                <input
                  id="dashboard-link-search"
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  onKeyDown={(event) => { if (event.key === 'Escape') setQuery(''); }}
                  placeholder="Search dashboard links…"
                  autoComplete="off"
                  className="h-10 w-full rounded-lg border border-[#DCE7C4] bg-white pl-9 pr-9 text-sm text-slate-900 shadow-sm outline-none transition placeholder:text-slate-400 focus:border-[#8DC640] focus:ring-2 focus:ring-[#8DC640]/30 dark:border-slate-700 dark:bg-slate-900 dark:text-white dark:placeholder:text-slate-500 [&::-webkit-search-cancel-button]:hidden"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery('')}
                    aria-label="Clear search"
                    title="Clear search"
                    className="absolute right-1.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-slate-500 transition hover:bg-slate-100 hover:text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8DC640] dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>
          </div>

          {search && (
            <p className="mb-3 text-xs font-medium text-slate-600 dark:text-slate-400" role="status" aria-live="polite">
              Showing {filteredLinks.length} of {ADMIN_QUICK_ACCESS.length} links matching “{query.trim()}”
            </p>
          )}

          {filteredLinks.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#DCE7C4] bg-[#F8FBED] px-6 py-12 text-center dark:border-slate-700 dark:bg-slate-900">
              <p className="text-base font-semibold text-slate-900 dark:text-white">No links match your search</p>
              <p className="mx-auto mt-1 max-w-md text-sm text-slate-600 dark:text-slate-400">
                Try a different word, or clear the search to see every dashboard link again.
              </p>
              <button
                type="button"
                onClick={() => setQuery('')}
                className="mt-4 inline-flex items-center gap-2 rounded-lg bg-[#3f6115] px-4 py-2 text-sm font-semibold text-white transition hover:bg-[#2c430e] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8DC640] focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-900"
              >
                <X className="h-4 w-4" aria-hidden="true" /> Clear search
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {filteredLinks.map(({ key, title, description, to, icon: Icon }) => {
                const added = links.includes(key);
                const saving = savingKey === key;
                return (
                  <article
                    key={key}
                    className="flex min-h-[180px] min-w-0 flex-col rounded-xl border border-[#E7EFD6] bg-[#F8FBED] p-5 shadow-sm transition duration-200 hover:-translate-y-0.5 hover:border-[#CFE0A8] hover:bg-[#F3F8E4] hover:shadow-md dark:border-slate-700 dark:bg-slate-900 dark:hover:border-slate-600"
                  >
                    <Link
                      to={to}
                      className="group flex flex-1 items-start gap-4 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-900"
                    >
                      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-blue-200">
                        <Icon className="h-5 w-5" strokeWidth={1.9} aria-hidden="true" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-start justify-between gap-2">
                          <span className="text-base font-semibold leading-5 text-slate-900 dark:text-white">{title}</span>
                          <ArrowUpRight className="mt-0.5 h-4 w-4 shrink-0 text-slate-400 transition group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-slate-700 dark:group-hover:text-slate-200" aria-hidden="true" />
                        </span>
                        <span className="mt-2 block text-sm leading-5 text-slate-600 dark:text-slate-400">{description}</span>
                      </span>
                    </Link>

                    <div className="mt-4 border-t border-[#E7EFD6] pt-3 dark:border-slate-800">
                      <button
                        type="button"
                        onClick={() => setLinkEnabled(key, !added)}
                        disabled={loading || savingKey !== null}
                        aria-pressed={added}
                        className={`inline-flex min-h-9 items-center gap-2 rounded-lg px-3 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 disabled:cursor-wait disabled:opacity-60 dark:focus-visible:ring-offset-slate-900 ${
                          added
                            ? 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                            : 'bg-blue-50 text-blue-800 hover:bg-blue-100 dark:bg-blue-950/50 dark:text-blue-200 dark:hover:bg-blue-900/60'
                        }`}
                      >
                        {added
                          ? <Check className="h-4 w-4" aria-hidden="true" />
                          : <Plus className="h-4 w-4" aria-hidden="true" />}
                        {loading ? 'Loading…' : saving ? 'Saving…' : added ? 'Remove from Sidebar' : 'Add to Sidebar'}
                      </button>
                      {added && (
                        <span className="ml-2 text-xs text-slate-500 dark:text-slate-400">Added to Sidebar</span>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>}
      </div>
    </AdminLayout>
  );
};

export default AdminDashboard;
