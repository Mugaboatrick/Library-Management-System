import React, { useCallback, useEffect, useState } from 'react';
import { ArchiveRestore, BookOpen, Eye, LoaderCircle, Search } from 'lucide-react';
import AdminLayout from '../../components/layout/AdminLayout';
import Modal from '../../components/common/Modal';
import { BookCover } from '../../components/common/BookCard';
import { bookService } from '../../services';
import { notifications as toast } from '../../utils/notifications';
import { useNotifications } from '../../context/NotificationContext';
import { useAuth } from '../../context/AuthContext';
import { isSuperAdmin } from '../../utils/userRoles';

const PAGE_SIZE = 20;

const formatDate = (value) => {
  if (!value) return 'Not recorded';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Not recorded' : date.toLocaleDateString();
};

const RetiredBooks = () => {
  const { user } = useAuth();
  const showOwners = isSuperAdmin(user);
  const { confirm } = useNotifications();
  const [rows, setRows] = useState([]);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [details, setDetails] = useState(null);
  const [loadingDetails, setLoadingDetails] = useState(false);
  const [restoringBookId, setRestoringBookId] = useState(null);

  const loadRetired = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await bookService.retired({ page, limit: PAGE_SIZE, search: search.trim() });
      setRows(Array.isArray(response?.data?.data) ? response.data.data : []);
      setTotal(Number(response?.data?.pagination?.total || 0));
      const currentPage = Number(response?.data?.pagination?.page);
      if (currentPage > 0 && currentPage !== page) setPage(currentPage);
    } catch (err) {
      const message = err.response?.data?.message || 'Could not retrieve retired books.';
      setError(message);
      toast.error(message);
    } finally {
      setLoading(false);
    }
  }, [page, search]);

  useEffect(() => {
    loadRetired();
  }, [loadRetired]);

  const openDetails = async (row) => {
    setLoadingDetails(true);
    try {
      const response = await bookService.get(row.book_id);
      setDetails({
        book: response?.data?.book || response?.data?.data?.book || response?.data?.data || {},
        copies: response?.data?.copies || response?.data?.data?.copies || [],
        retirement: row
      });
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not retrieve book details.');
    } finally {
      setLoadingDetails(false);
    }
  };

  const restoreBook = async (row) => {
    if (restoringBookId) return;
    const approved = await confirm({
      title: 'Restore This Book?',
      message: `Restore all retired copies of "${row.title}" to the active catalogue? Previous retirement and lending history will be preserved.`,
      confirmText: 'Restore Book',
      cancelText: 'Cancel',
      tone: 'warning'
    });
    if (!approved) return;

    setRestoringBookId(row.book_id);
    try {
      const response = await bookService.restore(row.book_id);
      toast.success(response?.data?.message || `"${row.title}" restored to the active catalogue.`);
      setDetails(null);
      await loadRetired();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not restore this book.');
    } finally {
      setRestoringBookId(null);
    }
  };

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <AdminLayout>
      <main className="min-w-0 flex-1 overflow-y-auto bg-gray-50 p-4 sm:p-6">
        <header className="mb-6">
          <h1 className="text-2xl font-bold text-gray-900 sm:text-3xl">Replacement Copy</h1>
          <p className="mt-1 text-sm text-gray-600">
            Review replacement copies, their barcodes and retirement history. Restoring a title keeps its history intact.
          </p>
        </header>

        <section className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm sm:p-5">
          <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <label htmlFor="retired-book-search" className="w-full sm:max-w-md">
              <span className="mb-1 block text-xs font-semibold text-gray-600">Search retired books</span>
              <span className="relative block">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                <input
                  id="retired-book-search"
                  type="search"
                  value={search}
                  onChange={(event) => {
                    setSearch(event.target.value);
                    setPage(1);
                  }}
                  placeholder="Title, author, ISBN, barcode or reason"
                  className="w-full rounded-lg border border-gray-300 py-2 pl-9 pr-3 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500"
                />
              </span>
            </label>
            <span className="text-sm text-gray-500">{total} retired {total === 1 ? 'copy' : 'copies'}</span>
          </div>

          {error && (
            <div role="alert" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
              <span>{error}</span>
              <button type="button" onClick={loadRetired} className="font-semibold underline">Retry</button>
            </div>
          )}

          {loading ? (
            <div className="flex items-center justify-center gap-2 py-16 text-sm text-gray-500">
              <LoaderCircle className="h-5 w-5 animate-spin" /> Loading retired books…
            </div>
          ) : rows.length === 0 ? (
            <div className="py-16 text-center text-gray-500">
              <ArchiveRestore className="mx-auto h-8 w-8 text-gray-300" />
              <p className="mt-3 font-semibold text-gray-800">No retired copies found</p>
              <p className="mt-1 text-sm">Try another search or retire a book from the Books page.</p>
            </div>
          ) : (
            <>
              <div className="space-y-3 md:hidden">
                {rows.map((row) => (
                  <article key={row.copy_id} className="flex min-w-0 gap-3 rounded-xl border border-gray-200 p-3">
                    <BookCover item={row} className="h-24 w-[4.5rem] shrink-0 rounded-lg border border-gray-100" />
                    <div className="min-w-0 flex-1">
                      <h2 className="line-clamp-2 text-sm font-semibold text-gray-900" title={row.title}>{row.title}</h2>
                      <p className="mt-0.5 truncate text-xs text-gray-600">{row.author || 'Author not specified'}</p>
                      <p className="mt-1 break-all font-mono text-xs text-gray-700">{row.copy_code}</p>
                      <p className="mt-1 text-xs text-gray-500">{row.reason || 'Reason not recorded'} · {formatDate(row.retired_at)}</p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        <button type="button" onClick={() => openDetails(row)} className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-gray-300 px-2.5 text-xs font-semibold text-gray-700 hover:bg-gray-50">
                          <Eye className="h-4 w-4" /> View
                        </button>
                        <button
                          type="button"
                          onClick={() => restoreBook(row)}
                          disabled={restoringBookId !== null}
                          className="inline-flex min-h-9 items-center gap-1 rounded-lg bg-primary-600 px-2.5 text-xs font-semibold text-white hover:bg-primary-700 disabled:opacity-50"
                        >
                          <ArchiveRestore className="h-4 w-4" /> Restore
                        </button>
                      </div>
                    </div>
                  </article>
                ))}
              </div>

              <div className="hidden overflow-x-auto md:block">
                <table className="w-full min-w-[760px] text-left text-sm">
                  <thead className="border-b border-gray-200 bg-gray-50 text-xs uppercase tracking-wide text-gray-500">
                    <tr>
                      <th className="px-3 py-3">Book</th>
                      {showOwners && <th className="px-3 py-3">Owner</th>}
                      <th className="px-3 py-3">Barcode</th>
                      <th className="px-3 py-3">Reason</th>
                      <th className="px-3 py-3">Retired</th>
                      <th className="px-3 py-3">Retired by</th>
                      <th className="px-3 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {rows.map((row) => (
                      <tr key={row.copy_id} className="align-middle">
                        <td className="max-w-xs px-3 py-3">
                          <p className="truncate font-semibold text-gray-900" title={row.title}>{row.title}</p>
                          <p className="truncate text-xs text-gray-500">{row.author || 'Author not specified'}</p>
                        </td>
                        {showOwners && (
                          <td className="px-3 py-3 text-xs text-gray-600">
                            {row.owner_admin_name || (row.owner_admin_id ? `Former admin #${row.owner_admin_id}` : 'Unassigned historical record')}
                          </td>
                        )}
                        <td className="px-3 py-3 font-mono text-xs text-gray-700">{row.copy_code || '—'}</td>
                        <td className="px-3 py-3 text-gray-700">{row.reason || 'Not recorded'}</td>
                        <td className="whitespace-nowrap px-3 py-3 text-gray-600">{formatDate(row.retired_at)}</td>
                        <td className="px-3 py-3 text-gray-600">{row.retired_by_name || 'Not recorded'}</td>
                        <td className="px-3 py-3">
                          <div className="flex justify-end gap-2">
                            <button type="button" onClick={() => openDetails(row)} className="inline-flex h-9 items-center gap-1 rounded-lg border border-gray-300 px-2.5 text-xs font-semibold text-gray-700 hover:bg-gray-50">
                              <Eye className="h-4 w-4" /> View
                            </button>
                            <button
                              type="button"
                              onClick={() => restoreBook(row)}
                              disabled={restoringBookId !== null}
                              className="inline-flex h-9 items-center gap-1 rounded-lg bg-primary-600 px-2.5 text-xs font-semibold text-white hover:bg-primary-700 disabled:opacity-50"
                            >
                              <ArchiveRestore className="h-4 w-4" /> Restore
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {totalPages > 1 && (
                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-gray-200 pt-4">
                  <p className="text-sm text-gray-500">
                    Showing {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, total)} of {total} copies
                  </p>
                  <div className="flex items-center gap-2">
                    <button type="button" disabled={page <= 1} onClick={() => setPage((value) => value - 1)} className="rounded-lg border border-gray-300 px-3 py-2 text-sm disabled:opacity-40">Previous</button>
                    <span className="text-sm text-gray-600">Page {page} of {totalPages}</span>
                    <button type="button" disabled={page >= totalPages} onClick={() => setPage((value) => value + 1)} className="rounded-lg border border-gray-300 px-3 py-2 text-sm disabled:opacity-40">Next</button>
                  </div>
                </div>
              )}
            </>
          )}
        </section>

        {details && (
          <Modal open onClose={() => setDetails(null)} title="Retired Book Details" size="lg">
            <div className="max-h-[75vh] space-y-4 overflow-y-auto">
              <div className="flex min-w-0 gap-4">
                <BookCover item={details.book} className="h-36 w-28 shrink-0 rounded-lg border border-gray-200" />
                <div className="min-w-0">
                  <h2 className="break-words text-lg font-bold text-gray-900">{details.book.title || details.retirement.title}</h2>
                  <p className="mt-1 text-sm text-gray-600">{details.book.author || details.retirement.author || 'Author not specified'}</p>
                  <p className="mt-2 text-sm text-gray-600">ISBN: {details.book.isbn || '—'}</p>
                  <p className="text-sm text-gray-600">Category: {details.book.category || '—'}</p>
                  <p className="text-sm text-gray-600">Subject: {details.book.subject || '—'}</p>
                </div>
              </div>
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                <p><span className="font-semibold">Retirement:</span> {details.retirement.reason || 'Not recorded'} · {formatDate(details.retirement.retired_at)}</p>
                <p className="mt-1"><span className="font-semibold">Copy barcode:</span> <span className="break-all font-mono">{details.retirement.copy_code || 'Not recorded'}</span></p>
                {details.retirement.notes && <p className="mt-1"><span className="font-semibold">Notes:</span> {details.retirement.notes}</p>}
              </div>
              <div>
                <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold text-gray-900">
                  <BookOpen className="h-4 w-4" /> Physical copies and barcodes
                </h3>
                <ul className="space-y-2">
                  {details.copies.map((copy) => (
                    <li key={copy.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-gray-200 px-3 py-2 text-sm">
                      <span className="break-all font-mono text-gray-800">{copy.copy_code}</span>
                      <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${copy.status === 'RETIRED' ? 'bg-amber-100 text-amber-800' : 'bg-gray-100 text-gray-700'}`}>{copy.status}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </Modal>
        )}
        {loadingDetails && (
          <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/20" role="status" aria-label="Loading book details">
            <LoaderCircle className="h-8 w-8 animate-spin text-primary-700" />
          </div>
        )}
      </main>
    </AdminLayout>
  );
};

export default RetiredBooks;
