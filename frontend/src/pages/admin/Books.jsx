import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import AdminLayout from '../../components/layout/AdminLayout';
import Modal from '../../components/common/Modal';
import { bookService, ebookService, fetchAllPages } from '../../services';
import { notifications as toast } from '../../utils/notifications';
import {
  Pencil,
  Layers,
  Plus,
  ArrowLeft,
  ArrowRight,
  AlertTriangle,
  BookOpen,
  Copy,
  Filter,
  RotateCcw,
  Search,
  Trash2,
  FileSpreadsheet,
  Archive,
  ArchiveRestore,
  Download,
  Printer,
} from 'lucide-react';
import AddBookForm from '../../components/admin/AddBookForm';
import AddBookCopyModal from '../../components/admin/AddBookCopyModal';
import AddEbookPanel from '../../components/admin/AddEbookPanel';
import BulkImportWizard from '../../components/admin/BulkImportWizard';
import BarcodeLabel from '../../components/common/BarcodeLabel';
import { BookCover } from '../../components/common/BookCard';
import { renderBarcodeLabelBarsDataUrl, downloadBarcodeLabels, printBarcodeLabels } from '../../utils/barcode';
import { useManagedCategories } from '../../hooks/useManagedCategories';
import { useNotifications } from '../../context/NotificationContext';
import { formatCurrency } from '../../utils/currency';
import { useAuth } from '../../context/AuthContext';
import { isSuperAdmin } from '../../utils/userRoles';

const AdminBooks = () => {
  const { user } = useAuth();
  const showOwners = isSuperAdmin(user);
  const { confirm } = useNotifications();
  const location = useLocation();
  const navigate = useNavigate();
  const handledOpenBookId = useRef(null);
  const [books, setBooks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [addBookOpen, setAddBookOpen] = useState(false);
  const [addCopyOpen, setAddCopyOpen] = useState(false);
  const [addEbookOpen, setAddEbookOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [manageCopiesBook, setManageCopiesBook] = useState(null);
  const [editBook, setEditBook] = useState(null);
  const [viewRow, setViewRow] = useState(false);
  const [viewData, setViewData] = useState(null);
  const [selectedBarcodeCodes, setSelectedBarcodeCodes] = useState([]);
  const [repairAssessment, setRepairAssessment] = useState({ copyId: null, reason: '', confirmed: false });
  const [repairBusyCopyId, setRepairBusyCopyId] = useState(null);
  const { managedCats } = useManagedCategories();

  const inputCls = 'w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-700 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500';
  const labelCls = 'mb-1 block text-xs font-semibold text-gray-600';

  // Filters
  const [filters, setFilters] = useState({
    search: '',
    category: '',
    level: '',
    year: '',
    availability: '',
  });

  // Pagination
  const [currentPage, setCurrentPage] = useState(1);
  const PAGE_SIZE = 10;

  // Auth error state
  const [authError, setAuthError] = useState(false);

  // Load books from API
  const loadBooks = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [booksData, ebooksData] = await Promise.all([
        fetchAllPages((page, limit) => bookService.list({ page, limit, include_retired: true }), 100),
        fetchAllPages(
          (page, limit) => ebookService.list({ page, limit, include_inactive: true }),
          100
        )
      ]);

      const allBooks = booksData.map((b) => {
        const totalCopies = Number(b.totalCopies ?? b.total_copies ?? 0);
        const availableCopies = Number(b.available ?? b.availableCopies ?? b.available_copies ?? 0);
        const borrowedCopies = Number(b.borrowed ?? b.borrowedCopies ?? b.borrowed_copies ?? 0);
        const retiredCopies = Number(b.retired ?? b.retiredCopies ?? b.retired_copies ?? 0);

        return {
          ...b,
          key: `book-${b.id}`,
          type: 'book',
          title: b.title || '',
          author: b.author || '',
          category: b.category || '',
          isbn: b.isbn || '',
          tableFormat: 'Physical',
          tableStatus: totalCopies > 0 && retiredCopies >= totalCopies
            ? 'RETIRED'
            : availableCopies > 0
              ? 'AVAILABLE'
              : borrowedCopies > 0
                ? 'BORROWED'
                : 'UNAVAILABLE',
          level: b.level || b.grade_level || '',
          year: b.year || b.publish_year || '',
          totalCopies,
          availableCopies,
          borrowedCopies,
          overdueCopies: Number(b.overdueCopies ?? b.overdue_copies ?? b.overdue ?? 0),
          retiredCopies,
        };
      });

      const ebooksWithType = ebooksData.map((e) => ({
        ...e,
        key: `ebook-${e.id}`,
        type: 'ebook',
        title: e.title || '',
        author: e.author || '',
        category: e.section || '',
        isbn: e.isbn || '',
        tableFormat: 'Digital',
        tableStatus: e.status || '—',
        level: e.grade_level || '',
        year: e.year || e.publish_year || '',
      }));

      setBooks([...allBooks, ...ebooksWithType]);
    } catch (err) {
      console.error('Failed to load books:', err);
      if (err.response?.status === 401) {
        setAuthError(true);
        toast.error('Session expired. Please log in again.');
      } else if (!err.response) {
        setError('Cannot reach the backend server. Please check that the backend is running on port 5000.');
        toast.error('Cannot reach the backend server.');
      } else {
        setError(err.response?.data?.message || 'Failed to load books');
        toast.error(err.response?.data?.message || 'Failed to load books');
      }
      setBooks([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadBooks();
  }, [loadBooks]);

  const categoryOptions = [...new Set([
    ...managedCats.map((category) => category.name),
    ...books.map((book) => book.category).filter(Boolean),
  ])].sort((a, b) => a.localeCompare(b));
  const years = [...new Set(books.map((book) => book.year).filter(Boolean))]
    .sort((a, b) => Number(b) - Number(a));
  const physicalCount = books.filter((book) => book.type === 'book').length;
  const ebookCount = books.filter((book) => book.type === 'ebook').length;

  const setFilter = (name, value) => {
    setFilters((current) => ({ ...current, [name]: value }));
    setCurrentPage(1);
  };
  const applyFilters = () => setCurrentPage(1);
  const resetFilters = () => {
    setFilters({ search: '', category: '', level: '', year: '', availability: '' });
    setCurrentPage(1);
  };

  const openView = useCallback(async (book) => {
    try {
      let detailBook = book;
      let copies = [];
      if (book.type === 'book') {
        const response = await bookService.get(book.id);
        const detail = response?.data?.data || response?.data;
        detailBook = detail?.book || detail;
        copies = detail?.copies || detailBook?.copies || [];
      }
      setViewData({
        book: {
          ...detailBook,
          copies,
        },
      });
      setViewRow(true);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to load book details');
    }
  }, []);

  // Barcode labels are rendered from the exact copy_code stored in the
  // database. The map powers both the per-copy card and the bulk toolbar.
  const detailBarcodeImages = useMemo(() => {
    const images = {};
    (viewData?.book?.copies || []).forEach((copy) => {
      const code = String(copy.copy_code || '').trim();
      if (!code) return;
      try {
        images[code] = renderBarcodeLabelBarsDataUrl(code);
      } catch {
        images[code] = '';
      }
    });
    return images;
  }, [viewData?.book?.copies]);

  const selectedBarcodeLabels = useMemo(() => {
    const selected = new Set(selectedBarcodeCodes);
    return (viewData?.book?.copies || [])
      .filter((copy) => selected.has(copy.copy_code))
      .map((copy) => ({
        code: copy.copy_code,
        dataUrl: detailBarcodeImages[copy.copy_code] || '',
        title: viewData?.book?.title || ''
      }));
  }, [viewData?.book?.copies, viewData?.book?.title, detailBarcodeImages, selectedBarcodeCodes]);

  const readySelectedBarcodeLabels = selectedBarcodeLabels.filter((label) => label.dataUrl);

  useEffect(() => {
    setSelectedBarcodeCodes([]);
  }, [viewRow, viewData?.book?.id]);

  const toggleBarcodeSelection = (code, checked) => {
    setSelectedBarcodeCodes((previous) => {
      if (checked) return previous.includes(code) ? previous : [...previous, code];
      return previous.filter((value) => value !== code);
    });
  };

  const selectAllBarcodes = () => {
    const codes = (viewData?.book?.copies || []).map((copy) => copy.copy_code).filter(Boolean);
    if (codes.length > 0 && selectedBarcodeCodes.length === codes.length) {
      setSelectedBarcodeCodes([]);
      return;
    }
    setSelectedBarcodeCodes(codes);
  };

  const handleDownloadSelectedBarcodes = async () => {
    if (!readySelectedBarcodeLabels.length) return;
    try {
      const downloaded = await downloadBarcodeLabels(readySelectedBarcodeLabels);
      if (!downloaded) toast.error('The barcode images are not ready yet. Try again in a moment.');
    } catch {
      toast.error('Could not download the selected barcodes. Please try again.');
    }
  };

  const handlePrintSelectedBarcodes = () => {
    if (!readySelectedBarcodeLabels.length) return;
    const opened = printBarcodeLabels(readySelectedBarcodeLabels);
    if (!opened) {
      toast.error('Your browser blocked the barcode print window. Allow pop-ups for this site and try again.');
    }
  };

  const saveCopyRepair = async (copy) => {
    const reason = repairAssessment.reason.trim();
    if (!repairAssessment.confirmed || !reason || repairBusyCopyId) return;
    setRepairBusyCopyId(copy.id);
    try {
      await bookService.setCopyCondition(copy.id, {
        condition: 'GOOD',
        action: 'REPAIR',
        repair_confirmed: true,
        reason
      });
      const response = await bookService.get(viewData.book.id);
      const detail = response?.data?.data || response?.data;
      const detailBook = detail?.book || detail;
      setViewData({
        book: {
          ...detailBook,
          copies: detail?.copies || detailBook?.copies || []
        }
      });
      setRepairAssessment({ copyId: null, reason: '', confirmed: false });
      await loadBooks();
      toast.success(`${copy.copy_code} repair recorded and its condition updated to GOOD.`);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not record this repair.');
    } finally {
      setRepairBusyCopyId(null);
    }
  };

  useEffect(() => {
    const bookId = location.state?.openBookId;
    if (!bookId || loading || handledOpenBookId.current === String(bookId)) return;

    handledOpenBookId.current = String(bookId);
    navigate(`${location.pathname}${location.search}`, { replace: true, state: null });
    const requestedBook = books.find(
      (book) => book.type === 'book' && String(book.id) === String(bookId)
    );
    if (requestedBook) {
      openView(requestedBook);
    } else {
      toast.error('The selected book could not be found in the Books list.');
    }
  }, [books, loading, location.pathname, location.search, location.state, navigate, openView]);

  const handleDeleteBook = async (book) => {
    if (!(await confirm({
      title: 'Delete book?',
      message: `Are you sure you want to delete "${book.title}"? This action cannot be undone.`,
      confirmText: 'Delete book',
      tone: 'destructive'
    }))) return;
    try {
      if (book.type === 'ebook') {
        await ebookService.remove(book.id);
      } else {
        await bookService.remove(book.id);
      }
      toast.success('Book deleted');
      loadBooks();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to delete book');
    }
  };

  const handleRetireBook = async (book) => {
    if (!(await confirm({
      title: 'Retire This Book?',
      message: `Are you sure you want to retire "${book.title}"? This book will be removed from the active book catalogue but its historical records will be preserved.`,
      confirmText: 'Retire Book',
      cancelText: 'Cancel',
      tone: 'warning'
    }))) return;
    try {
      const response = await bookService.retireAll(book.id, { reason: 'DECOMMISSIONED' });
      toast.success(response?.data?.message || `"${book.title}" retired. Historical records were preserved.`);
      await loadBooks();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not retire this book.');
    }
  };

  const openEdit = (book) => {
    setEditBook(book);
  };

  const formatPill = (format) => (
    <span className="inline-flex whitespace-nowrap rounded-full bg-indigo-50 px-2.5 py-1 text-xs font-medium text-indigo-700">
      {format || 'Physical'}
    </span>
  );
  const statusPill = (status) => {
    const label = status || 'UNAVAILABLE';
    const tone = label === 'AVAILABLE'
      ? 'bg-green-50 text-green-700'
      : label === 'BORROWED'
        ? 'bg-amber-50 text-amber-700'
        : label === 'UNAVAILABLE' || label === 'RETIRED'
          ? 'bg-red-50 text-red-700'
          : 'bg-gray-100 text-gray-700';
    return <span className={`inline-flex whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium ${tone}`}>{label}</span>;
  };

  // Normalize values for filtering
  const norm = (v) => String(v ?? '').trim().toLowerCase();

  // Filter books
  const filteredBooks = useMemo(() => {
    const q = filters.search.trim().toLowerCase();
    const cat = filters.category.trim().toLowerCase();
    const lvl = filters.level.trim().toLowerCase();
    const yr = filters.year.trim().toLowerCase();
    const avail = filters.availability.trim().toUpperCase();

    return books.filter((book) => {
      if (
        book.type === 'book'
        && book.totalCopies > 0
        && book.retiredCopies >= book.totalCopies
        && avail !== 'RETIRED'
      ) return false;

      // Search
      if (q) {
        const hay = `${book.title || ''} ${book.author || ''} ${book.isbn || ''} ${book.subject || ''} ${book.level || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }

      // Category filter
      if (cat && norm(book.category) !== norm(cat)) return false;

      // Level filter
      if (lvl && norm(book.level) !== norm(lvl)) return false;

      // Year filter
      if (yr && norm(book.year) !== norm(yr)) return false;

      // Availability filter
      if (avail && avail !== 'ALL') {
        if (book.type === 'book') {
          if (avail === 'AVAILABLE' && book.availableCopies <= 0) return false;
          if (avail === 'BORROWED' && book.borrowedCopies <= 0) return false;
          if (avail === 'OVERDUE' && book.overdueCopies <= 0) return false;
          if (avail === 'RETIRED' && book.retiredCopies <= 0) return false;
        } else {
          return false;
        }
      }

      return true;
    });
  }, [books, filters]);

  const totalPages = Math.max(1, Math.ceil(filteredBooks.length / PAGE_SIZE));
  const safePage = Math.min(Math.max(1, currentPage), totalPages);
  const pageStart = (safePage - 1) * PAGE_SIZE;
  const visibleBooks = filteredBooks.slice(pageStart, pageStart + PAGE_SIZE);
  const from = filteredBooks.length ? pageStart + 1 : 0;
  const to = Math.min(pageStart + PAGE_SIZE, filteredBooks.length);

  // Calculate summary stats
  const totalTitles = books.length;
  const totalCopies = books.reduce((sum, book) => sum + (book.totalCopies || 0), 0);
  const availableCopies = books.reduce((sum, book) => sum + (book.availableCopies || 0), 0);
  const borrowedCopies = books.reduce((sum, book) => sum + (book.borrowedCopies || 0), 0);

  return (
    <AdminLayout>
      <main className="p-6 flex-1 overflow-y-auto bg-gray-50">
        {/* ============ Header + action buttons ============ */}
        <header className="mb-6 flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold text-gray-900">Manage Books</h1>
            <p className="text-sm text-gray-600 mt-1">
              Manage your library collection, book details, and individual copies.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => navigate('/admin/retired-books')}
              className="inline-flex items-center rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm font-semibold text-amber-800 transition hover:bg-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:ring-amber-500"
            >
              <ArchiveRestore className="mr-2 h-4 w-4" /> Replacement Copy
            </button>
            <button
              type="button"
              onClick={() => setImportOpen(true)}
              className="inline-flex items-center rounded-md border border-[#8DC640] bg-[#f6fbe7] px-4 py-2.5 text-sm font-semibold text-[#3f6115] transition hover:bg-[#8DC640] hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:ring-[#8DC640]"
            >
              <FileSpreadsheet className="mr-2 h-4 w-4" /> Import Books from Excel
            </button>
            <button
              type="button"
              onClick={() => setAddBookOpen(true)}
              className="inline-flex items-center rounded-md bg-[#8DC640] text-white px-4 py-2.5 text-sm font-semibold transition hover:bg-[#7ab332] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:ring-[#8DC640]"
            >
              <Plus className="mr-2 h-4 w-4" /> Add New Book
            </button>
            <button
              type="button"
              onClick={() => setAddCopyOpen(true)}
              className="inline-flex items-center rounded-lg bg-primary-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-primary-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:ring-primary-500"
            >
              <Copy className="mr-2 h-4 w-4" /> Add New Copy
            </button>
            <button
              type="button"
              onClick={() => setAddEbookOpen(true)}
              className="inline-flex items-center rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:ring-indigo-500"
            >
              <BookOpen className="mr-2 h-4 w-4" /> Add New E-Book
            </button>
          </div>
        </header>

        {error && (
          <div role="alert" className="mb-6 flex items-start gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3">
            <AlertTriangle className="h-5 w-5 text-red-600 flex-shrink-0" />
            <div className="flex-1">
              <p className="text-sm font-medium text-red-800">{error}</p>
            </div>
            <button onClick={loadBooks} className="text-sm font-semibold text-red-700 underline underline-offset-2">
              Retry
            </button>
          </div>
        )}

        {/* Summary cards */}
        <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {[
            { label: 'Total Book Titles', value: totalTitles, sub: `${physicalCount} physical · ${ebookCount} e-book`, tone: 'text-gray-900' },
            { label: 'Total Copies', value: totalCopies, sub: 'registered copies', tone: 'text-gray-900' },
            { label: 'Available Copies', value: availableCopies, sub: 'ready to lend', tone: 'text-green-600' },
            { label: 'Borrowed Copies', value: borrowedCopies, sub: 'currently on loan', tone: 'text-red-600' },
          ].map((c) => (
            <div key={c.label} className="bg-white rounded-xl border border-gray-200 p-4 shadow-sm">
              <p className="text-sm text-gray-500">{c.label}</p>
              <p className={`text-3xl font-bold ${c.tone}`}>{c.value}</p>
              <p className="mt-1 text-xs text-gray-500">{c.sub}</p>
            </div>
          ))}
        </div>

        {/* Search & filters */}
        <div className="mb-6 rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-6">
            <div className="xl:col-span-2">
              <label htmlFor="book-search" className={labelCls}>Search</label>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
                <input
                  id="book-search"
                  type="search"
                  value={filters.search}
                  onChange={(e) => setFilter('search', e.target.value)}
                  placeholder="Title, author, ISBN, subject..."
                  className={`${inputCls} pl-9`}
                />
              </div>
            </div>
            <div>
              <label htmlFor="f-category" className={labelCls}>Category</label>
              <select
                id="f-category"
                value={filters.category}
                onChange={(e) => setFilter('category', e.target.value)}
                className={inputCls}
              >
                <option value="">All Categories</option>
                {categoryOptions.map((name) => (
                  <option key={name} value={name}>{name}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="f-level" className={labelCls}>Level</label>
              <select
                id="f-level"
                value={filters.level}
                onChange={(e) => setFilter('level', e.target.value)}
                className={inputCls}
              >
                <option value="">All Levels</option>
                {['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'UNASSIGNED'].map((l) => (
                  <option key={l} value={l}>{l}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="f-year" className={labelCls}>Year</label>
              <select
                id="f-year"
                value={filters.year}
                onChange={(e) => setFilter('year', e.target.value)}
                className={inputCls}
              >
                <option value="">All Years</option>
                {years.map((y) => <option key={y} value={y}>{y}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="f-availability" className={labelCls}>Availability</label>
              <select
                id="f-availability"
                value={filters.availability}
                onChange={(e) => setFilter('availability', e.target.value)}
                className={inputCls}
              >
                <option value="">All</option>
                <option value="AVAILABLE">Available</option>
                <option value="BORROWED">Borrowed</option>
                <option value="OVERDUE">Overdue</option>
                <option value="RETIRED">Retired</option>
              </select>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-gray-200 pt-4">
            <button
              type="button"
              onClick={applyFilters}
              className="inline-flex items-center rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-primary-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:ring-primary-500"
            >
              <Filter className="mr-2 h-4 w-4" /> Apply Filters
            </button>
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex items-center rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-semibold text-gray-600 transition hover:bg-gray-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:ring-gray-500"
            >
              <RotateCcw className="mr-2 h-4 w-4" /> Reset Filters
            </button>
            <span className="text-sm text-gray-500">
              {filteredBooks.length} of {books.length} titles
            </span>
          </div>
        </div>

        {/* Book catalog */}
        <section className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm sm:p-5">
          <div className="mb-5 flex items-center justify-between gap-3">
            <h2 className="text-xl font-bold text-gray-900">Books</h2>
            {loading && (
              <span className="inline-flex items-center gap-2 text-sm text-gray-500">
                <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-gray-300 border-t-primary-600" />
                Loading…
              </span>
            )}
          </div>

          {visibleBooks.length > 0 ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
              {visibleBooks.map((book) => (
                <article key={book.key} className="flex min-w-0 flex-col overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm transition hover:-translate-y-0.5 hover:shadow-md">
                  <div className="flex h-36 w-full items-center justify-center border-b border-gray-100 bg-gray-50 sm:h-40">
                      <BookCover
                        item={{ ...book, _type: book.type === 'ebook' ? 'ebook' : 'book' }}
                        className="aspect-[3/4] h-32 w-24 max-w-full overflow-hidden rounded-sm shadow-sm sm:h-36 sm:w-[6.75rem]"
                      />
                  </div>
                    <div className="flex flex-1 flex-col p-3">
                      <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
                      {formatPill(book.tableFormat)}
                      {statusPill(book.tableStatus)}
                    </div>
                      <h3 className="line-clamp-2 min-h-9 break-words text-sm font-semibold leading-[1.125rem] text-gray-900" title={book.title}>
                      {book.title || 'Untitled book'}
                    </h3>
                      <p className="mt-1 truncate text-xs text-gray-600" title={book.author || ''}>
                      {book.author || 'Author not specified'}
                    </p>
                      <dl className="mt-2 space-y-1 text-xs">
                      <div className="flex min-w-0 gap-1">
                        <dt className="shrink-0 text-gray-500">Year</dt>
                        <dd className="truncate text-gray-700">{book.year || '—'}</dd>
                      </div>
                      <div className="flex min-w-0 gap-1">
                        <dt className="shrink-0 text-gray-500">Level</dt>
                        <dd className="truncate text-gray-700">{book.level || '—'}</dd>
                      </div>
                      <div className="flex min-w-0 gap-1">
                        <dt className="shrink-0 text-gray-500">Category</dt>
                        <dd className="truncate text-gray-700" title={book.category}>{book.category || '—'}</dd>
                      </div>
                      {book.type === 'book' && (
                        <div className="flex min-w-0 gap-1">
                          <dt className="shrink-0 text-gray-500">Price</dt>
                          <dd className="truncate text-gray-700">
                            {book.price == null ? '—' : formatCurrency(book.price, book.currency_code || 'RWF')}
                          </dd>
                        </div>
                      )}
                      <div className="flex min-w-0 gap-1">
                        <dt className="shrink-0 text-gray-500">Availability</dt>
                        <dd className="truncate text-gray-700">
                          {book.type === 'book'
                            ? `${book.availableCopies} of ${book.totalCopies} copies available`
                            : book.tableStatus || '—'}
                        </dd>
                      </div>
                      {showOwners && (
                        <div className="flex min-w-0 gap-1">
                          <dt className="shrink-0 text-gray-500">Owner</dt>
                          <dd className="truncate text-gray-700">
                            {book.owner_admin_name || (book.owner_admin_id ? `Former admin #${book.owner_admin_id}` : 'Unassigned historical record')}
                          </dd>
                        </div>
                      )}
                    </dl>
                    <button
                      type="button"
                      onClick={() => openView(book)}
                      className="mt-3 w-full rounded-lg bg-primary-600 px-3 py-1.5 text-sm font-semibold text-white transition hover:bg-primary-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-600"
                    >
                      View Details
                    </button>
                    <div className="mt-2 flex flex-wrap items-center justify-center gap-1.5 border-t border-gray-100 pt-2">
                      <button
                        type="button"
                        onClick={() => openEdit(book)}
                        aria-label={`Edit ${book.title || 'book'}`}
                        title="Edit"
                        className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-gray-500 transition hover:bg-primary-50 hover:text-primary-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-600"
                      >
                        <Pencil className="h-4 w-4" />
                      </button>
                      {book.type === 'book' && (
                        <button
                          type="button"
                          onClick={() => {
                            setManageCopiesBook(book);
                            setAddCopyOpen(true);
                          }}
                          aria-label={`Manage copies for ${book.title || 'book'}`}
                          title="Manage Copies"
                          className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-gray-500 transition hover:bg-purple-50 hover:text-purple-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-600"
                        >
                          <Layers className="h-4 w-4" />
                        </button>
                      )}
                      {book.type === 'book' && book.tableStatus !== 'RETIRED' && (
                        <button
                          type="button"
                          onClick={() => handleRetireBook(book)}
                          aria-label={`Retire ${book.title || 'book'}`}
                          title={book.totalCopies > 0 ? 'Retire book' : 'Add at least one physical copy before retiring'}
                          disabled={book.totalCopies === 0}
                          className="inline-flex h-9 items-center justify-center gap-1 rounded-lg px-2 text-xs font-semibold text-amber-700 transition hover:bg-amber-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-600 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <Archive className="h-4 w-4" />
                          <span>Retire</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleDeleteBook(book)}
                        aria-label={`Delete ${book.title || 'book'}`}
                        title="Delete"
                        className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-gray-500 transition hover:bg-red-50 hover:text-red-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          ) : !loading ? (
            <div className="px-4 py-16 text-center text-gray-500">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-gray-100">
                <BookOpen className="h-6 w-6 text-gray-500" />
              </div>
              <p className="mb-2 mt-3 text-base font-semibold text-gray-800">
                {books.length === 0 ? 'No books found' : 'No books match your search'}
              </p>
              <p className="text-sm text-gray-500">
                {books.length === 0 ? 'Use "Add New Book" or "Add New E-Book" to get started.' : 'Try a different search or filter.'}
              </p>
              {books.length > 0 && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="mt-4 inline-flex items-center rounded-md border border-gray-300 bg-white px-4 py-2 text-sm font-semibold text-gray-600 transition hover:bg-gray-50"
                >
                  <RotateCcw className="mr-2 h-4 w-4" /> Reset Filters
                </button>
              )}
            </div>
          ) : null}

          {/* Pagination */}
          {filteredBooks.length > 0 && (
            <div className="mt-6 pt-6 border-t border-gray-200 flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-gray-500">
                Showing <span className="font-semibold text-gray-900">{from}</span> -{' '}
                <span className="font-semibold text-gray-900">{to}</span> of{' '}
                <span className="font-semibold text-gray-900">{filteredBooks.length}</span> titles
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  className={`inline-flex items-center rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-500 transition hover:bg-gray-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:ring-gray-500 ${safePage <= 1 ? 'cursor-not-allowed opacity-40' : ''}`}
                  disabled={safePage <= 1}
                >
                  <ArrowLeft className="h-4 w-4" /> Previous
                </button>
                <span className="px-2 text-sm text-gray-500">
                  Page {safePage} of {totalPages}
                </span>
                <button
                  type="button"
                  onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                  className={`inline-flex items-center rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-600 transition hover:bg-gray-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:ring-primary-500 ${safePage >= totalPages ? 'cursor-not-allowed opacity-40' : ''}`}
                  disabled={safePage >= totalPages}
                >
                  Next <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          )}
        </section>

        {/* Modals */}
        <Modal open={addBookOpen} onClose={() => setAddBookOpen(false)} title="Add New Book">
          <AddBookForm
            onCancel={() => setAddBookOpen(false)}
            onBookCreated={loadBooks}
            onSave={() => { setAddBookOpen(false); loadBooks(); }}
          />
        </Modal>
        {editBook && (
          <Modal
            open
            onClose={() => setEditBook(null)}
            title={`Edit ${editBook.type === 'ebook' ? 'E-Book' : 'Book'}`}
            size="xl"
          >
            <div className="max-h-[75vh] overflow-y-auto">
              <AddBookForm
                key={`${editBook.type}-${editBook.id}`}
                book={editBook}
                onCancel={() => setEditBook(null)}
                onSave={() => {
                  setEditBook(null);
                  loadBooks();
                }}
              />
            </div>
          </Modal>
        )}
        <AddBookCopyModal
          open={addCopyOpen}
          onClose={() => { setAddCopyOpen(false); setManageCopiesBook(null); }}
          onSaved={() => { loadBooks(); }}
          initialBook={manageCopiesBook}
        />
        <AddEbookPanel
          open={addEbookOpen}
          onClose={() => setAddEbookOpen(false)}
          onSaved={() => { setAddEbookOpen(false); loadBooks(); }}
          managedCats={managedCats}
        />
        <BulkImportWizard
          open={importOpen}
          onClose={() => setImportOpen(false)}
          onCompleted={() => { setImportOpen(false); loadBooks(); }}
          managedCats={managedCats}
        />
        {viewRow && (
          <Modal open={viewRow} onClose={() => setViewRow(null)} title="Book Details" size="xl">
            <div className="max-h-[75vh] overflow-y-auto p-6">
              <h3 className="text-lg font-bold text-gray-900 mb-4">{viewData.book.title}</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="bg-white rounded-xl border border-gray-200 p-4 shadow-sm">
                  <p className="text-xs font-medium text-gray-500">Title</p>
                  <p className="text-sm text-gray-900">{viewData.book.title}</p>
                </div>
                <div className="bg-white rounded-xl border border-gray-200 p-4 shadow-sm">
                  <p className="text-xs font-medium text-gray-500">Author</p>
                  <p className="text-sm text-gray-900">{viewData.book.author}</p>
                </div>
                <div className="bg-white rounded-xl border border-gray-200 p-4 shadow-sm">
                  <p className="text-xs font-medium text-gray-500">Category</p>
                  <p className="text-sm text-gray-900">{viewData.book.category}</p>
                </div>
                <div className="bg-white rounded-xl border border-gray-200 p-4 shadow-sm">
                  <p className="text-xs font-medium text-gray-500">Language</p>
                  <p className="text-sm text-gray-900">
                    {viewData.book.language_name
                      ? `${viewData.book.language_name}${viewData.book.language_code ? ` (${viewData.book.language_code})` : ''}`
                      : '—'}
                    {viewData.book.language_name && Number(viewData.book.language_is_active) === 0 && (
                      <span className="ml-2 rounded-full bg-amber-100 px-1.5 py-0.5 text-2xs font-semibold text-amber-700">Inactive</span>
                    )}
                  </p>
                </div>
                <div className="bg-white rounded-xl border border-gray-200 p-4 shadow-sm">
                  <p className="text-xs font-medium text-gray-500">ISBN</p>
                  <p className="text-sm text-gray-900 font-mono">{viewData.book.isbn}</p>
                </div>
                <div className="bg-white rounded-xl border border-gray-200 p-4 shadow-sm">
                  <p className="text-xs font-medium text-gray-500">Level</p>
                  <p className="text-sm text-gray-900">{viewData.book.grade_level}</p>
                </div>
                <div className="bg-white rounded-xl border border-gray-200 p-4 shadow-sm">
                  <p className="text-xs font-medium text-gray-500">Publish Year</p>
                  <p className="text-sm text-gray-900">{viewData.book.publish_year}</p>
                </div>
                <div className="bg-white rounded-xl border border-gray-200 p-4 shadow-sm">
                  <p className="text-xs font-medium text-gray-500">Shelf Location</p>
                  <p className="text-sm text-gray-900">
                    {viewData.book.shelf_location_name
                      ? `${viewData.book.shelf_location_name} (${viewData.book.shelf_location_code})`
                      : viewData.book.shelf_location || '—'}
                  </p>
                </div>
              </div>
              <div className="mt-6 grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="bg-white rounded-xl border border-gray-200 p-4 shadow-sm">
                  <p className="text-xs font-medium text-gray-500">Total Copies</p>
                  <p className="text-sm text-gray-900">{viewData.book.copies?.length || 0}</p>
                </div>
                <div className="bg-white rounded-xl border border-gray-200 p-4 shadow-sm">
                  <p className="text-xs font-medium text-gray-500">Available</p>
                  <p className="text-sm text-gray-900">{viewData.book.copies?.filter((c) => c.status === 'AVAILABLE').length || 0}</p>
                </div>
                <div className="bg-white rounded-xl border border-gray-200 p-4 shadow-sm">
                  <p className="text-xs font-medium text-gray-500">Borrowed Copies</p>
                  <p className="text-sm text-gray-900">{viewData.book.copies?.filter((c) => c.status === 'BORROWED').length || 0}</p>
                </div>
              </div>
              <div className="mt-6">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                  <div>
                    <h4 className="text-sm font-semibold text-gray-600 uppercase tracking-wide">Copies, Barcodes and Condition</h4>
                    <p className="text-xs text-gray-500">
                      Every label uses Code 128 and the exact copy code stored in the database. Select copies to download or print several labels together.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-medium text-gray-500">{selectedBarcodeCodes.length} selected</span>
                    <button
                      type="button"
                      onClick={selectAllBarcodes}
                      disabled={!(viewData.book.copies || []).length}
                      className="rounded-lg border border-gray-300 px-3 py-2 text-xs font-semibold text-gray-700 transition hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {(viewData.book.copies || []).length > 0 && selectedBarcodeCodes.length === (viewData.book.copies || []).length
                        ? 'Clear selection'
                        : 'Select all'}
                    </button>
                    <button
                      type="button"
                      onClick={handleDownloadSelectedBarcodes}
                      disabled={!readySelectedBarcodeLabels.length}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#3f6115] px-3 py-2 text-xs font-semibold text-white transition hover:bg-[#2c430e] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <Download className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
                      Download Barcode
                    </button>
                    <button
                      type="button"
                      onClick={handlePrintSelectedBarcodes}
                      disabled={!readySelectedBarcodeLabels.length}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#8DC640]/70 bg-[#f6fbe7] px-3 py-2 text-xs font-semibold text-[#2c430e] transition hover:bg-[#eef7d6] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <Printer className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
                      Print Barcode
                    </button>
                  </div>
                </div>
                <ul className="mt-3 space-y-3">
                  {(viewData.book.copies || []).map((copy) => {
                    const currentCondition = copy.current_condition ?? copy.initial_condition ?? null;
                    const initialCondition = copy.initial_condition || null;
                    const history = Array.isArray(copy.condition_history) ? copy.condition_history : [];
                    return (
                      <li key={copy.id} className="rounded-xl border border-gray-200 p-4 shadow-sm">
                        <div className="flex justify-between items-center mb-3">
                          <span className="font-mono text-sm text-gray-800">{copy.copy_code}</span>
                          <span className={`text-xs font-semibold ${copy.status === 'UNAVAILABLE' ? 'text-amber-700' : 'text-gray-600'}`}>
                            Circulation: {copy.status || 'Status unknown'}
                          </span>
                        </div>
                        <div className="mb-3">
                          <BarcodeLabel
                            code={copy.copy_code}
                            dataUrl={detailBarcodeImages[copy.copy_code]}
                            title={viewData.book.title}
                            selectable
                            selected={selectedBarcodeCodes.includes(copy.copy_code)}
                            onSelectedChange={(checked) => toggleBarcodeSelection(copy.copy_code, checked)}
                            compact
                          />
                        </div>
                        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                          <div className="rounded-lg border border-emerald-100 bg-emerald-50/60 px-3 py-2">
                            <dt className="font-medium text-emerald-700">Current Condition</dt>
                            <dd className="font-semibold text-gray-900">{currentCondition || 'Not assessed'}</dd>
                          </div>
                          <div className="rounded-lg border border-gray-100 bg-gray-50 px-3 py-2">
                            <dt className="font-medium text-gray-500">Initial Condition</dt>
                            <dd className="font-semibold text-gray-800">{initialCondition || 'Not assessed'}</dd>
                          </div>
                        </dl>
                        {copy.last_return_condition && (
                          <p className="mt-2 text-xs text-gray-600">
                            Last returned as <span className="font-semibold">{copy.last_return_condition}</span>
                            {copy.last_return_date ? ` on ${new Date(copy.last_return_date).toLocaleDateString()}` : ''}
                          </p>
                        )}
                        {history.length > 0 && (
                          <details className="mt-2">
                            <summary className="cursor-pointer text-xs font-medium text-gray-500 hover:text-gray-700">
                              Condition history ({history.length})
                            </summary>
                            <ul className="mt-1.5 space-y-1">
                              {history.map((entry, index) => (
                                <li
                                  key={`${copy.id}-${entry.changed_at || index}-${index}`}
                                  className="flex items-start justify-between gap-2 text-xs text-gray-600"
                                >
                                  <div className="min-w-0">
                                    <p className="font-semibold">
                                      {entry.previous_condition || 'Not assessed'} → {entry.condition}
                                      {entry.action === 'REPAIR' ? ' · REPAIR' : ''}
                                    </p>
                                    <p>{entry.reason || entry.description || 'No reason recorded'}</p>
                                    {(entry.changed_by_first_name || entry.changed_by_customer_id) && (
                                      <p className="text-gray-500">
                                        By {`${entry.changed_by_first_name || ''} ${entry.changed_by_last_name || ''}`.trim()}
                                        {entry.changed_by_customer_id ? ` (${entry.changed_by_customer_id})` : ''}
                                      </p>
                                    )}
                                  </div>
                                  <span className="shrink-0 text-gray-500">
                                    {entry.changed_at ? new Date(entry.changed_at).toLocaleString() : ''}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          </details>
                        )}
                        {['DAMAGED', 'SEVERELY_DAMAGED', 'NEEDS_REPAIR'].includes(currentCondition) && !['BORROWED', 'RETIRED'].includes(copy.status) && (
                          <details
                            className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3"
                            open={repairAssessment.copyId === copy.id}
                            onToggle={(event) => {
                              if (event.currentTarget.open) {
                                setRepairAssessment((current) => current.copyId === copy.id
                                  ? current
                                  : { copyId: copy.id, reason: '', confirmed: false });
                              } else if (repairAssessment.copyId === copy.id) {
                                setRepairAssessment({ copyId: null, reason: '', confirmed: false });
                              }
                            }}
                          >
                            <summary className="cursor-pointer text-sm font-semibold text-amber-900">
                              Record repair and assess as GOOD
                            </summary>
                            <div className="mt-3 space-y-3">
                              <p className="text-xs text-amber-900">
                                Use only after this physical copy has genuinely been repaired. The previous condition remains in its audit history.
                              </p>
                              <label className="block text-xs font-medium text-amber-950">
                                Repair details / reason
                                <textarea
                                  value={repairAssessment.copyId === copy.id ? repairAssessment.reason : ''}
                                  onChange={(event) => setRepairAssessment((current) => ({
                                    ...current,
                                    copyId: copy.id,
                                    reason: event.target.value
                                  }))}
                                  maxLength={1000}
                                  required
                                  rows={2}
                                  className="mt-1 w-full rounded-lg border border-amber-300 bg-white px-3 py-2 text-sm text-gray-800"
                                  placeholder="Describe the repair completed..."
                                />
                              </label>
                              <label className="flex items-start gap-2 text-xs text-amber-950">
                                <input
                                  type="checkbox"
                                  checked={repairAssessment.copyId === copy.id && repairAssessment.confirmed}
                                  onChange={(event) => setRepairAssessment((current) => ({
                                    ...current,
                                    copyId: copy.id,
                                    confirmed: event.target.checked
                                  }))}
                                  className="mt-0.5"
                                />
                                <span>I confirm this copy was genuinely repaired and is now in good physical condition.</span>
                              </label>
                              <button
                                type="button"
                                onClick={() => saveCopyRepair(copy)}
                                disabled={repairBusyCopyId === copy.id || repairAssessment.copyId !== copy.id || !repairAssessment.confirmed || !repairAssessment.reason.trim()}
                                className="rounded-lg bg-[#3f6115] px-3 py-2 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
                              >
                                {repairBusyCopyId === copy.id ? 'Saving repair...' : 'Save repair assessment'}
                              </button>
                            </div>
                          </details>
                        )}
                        {!currentCondition && !initialCondition && history.length === 0 && (
                          <p className="mt-2 text-xs text-gray-500">
                            No assessment has been recorded for this copy yet.
                          </p>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            </div>
          </Modal>
        )}

      </main>
        </AdminLayout>
      );
    };

  export default AdminBooks;