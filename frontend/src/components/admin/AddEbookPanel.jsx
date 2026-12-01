import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Modal from '../common/Modal';
import CategoryManager from './CategoryManager';
import EbookEducationFields from './EbookEducationFields';
import { ebookService, categoryService, bookService } from '../../services';
import { notifications as toast } from '../../utils/notifications';
import { BookOpen, FileText, Smartphone } from 'lucide-react';
import { useNotifications } from '../../context/NotificationContext';

// Supported e-book file formats (mirrors backend accepted extensions).
const EBOOK_FORMATS = [
  { value: 'PDF', label: 'PDF', accept: '.pdf', icon: FileText },
  { value: 'EPUB', label: 'EPUB', accept: '.epub', icon: BookOpen },
  { value: 'MOBI', label: 'MOBI', accept: '.mobi', icon: Smartphone }
];

const MAX_FILE_SIZE_MB = 100;
const MAX_FILE_SIZE_BYTES = MAX_FILE_SIZE_MB * 1024 * 1024;

const EMPTY_FORM = {
  title: '',
  author: '',
  category: '',
  subject: '',
  grade_level: '',
  educational_category_id: '',
  secondary_class_id: '',
  vocational_level_id: '',
  isbn: '',
  link_existing_book: false,
  existing_book_id: '',
  format: 'PDF',
  access_mode: 'ALL_MEMBERS'
};

const ACCESS_MODES = [
  { value: 'ALL_MEMBERS', label: 'All Members', hint: 'Any logged-in member can view/download' },
  { value: 'ADMINS_ONLY', label: 'Admins Only', hint: 'Restricted to librarian/administrator accounts' },
  { value: 'READ_ONLY', label: 'Read Only', hint: 'Read online — borrowing & download disabled' },
  { value: 'READ_BORROW', label: 'Read & Borrow', hint: 'Read online and borrow for download' }
];

// Local file size helper
const formatFileSize = (bytes) => {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
};

// Subjects are stored once per level (S1..S6), so the same name can appear
// several times. The dropdown stores only the name, hence the de-duplication.
const groupSubjectsByCategory = (categories = []) => {
  const grouped = {};
  categories.forEach((category) => {
    const byName = {};
    (category.subjects || []).forEach((subject) => {
      const name = String(subject.name ?? '').trim();
      const key = name.toLowerCase();
      if (key && !byName[key]) byName[key] = name;
    });
    grouped[category.name] = Object.values(byName).sort((a, b) => a.localeCompare(b));
  });
  return grouped;
};

const AddEbookPanel = ({ open, onClose, onSaved, managedCats }) => {
  const { confirm } = useNotifications();
  const [form, setForm] = useState(EMPTY_FORM);
  const [file, setFile] = useState(null);
  const [cover, setCover] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [localCats, setLocalCats] = useState([]);
  const [subjectsByCategory, setSubjectsByCategory] = useState({});
  const [catalogLoaded, setCatalogLoaded] = useState(false);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catManagerOpen, setCatManagerOpen] = useState(false);
  const [existingBookSearch, setExistingBookSearch] = useState('');
  const [existingBookResults, setExistingBookResults] = useState([]);
  const [searchingExisting, setSearchingExisting] = useState(false);
  const searchTimer = useRef(null);

  const cats = catalogLoaded ? localCats : (Array.isArray(managedCats) ? managedCats : []);

  const loadCatalog = useCallback(async () => {
    setCatalogLoading(true);
    try {
      const [catsRes, treeRes] = await Promise.all([
        categoryService.categories(),
        categoryService.list()
      ]);
      const categories = catsRes.data.data || [];
      const grouped = groupSubjectsByCategory(treeRes.data.data || []);
      setLocalCats(categories);
      setSubjectsByCategory(grouped);
      setCatalogLoaded(true);
      return { cats: categories, grouped };
    } catch {
      setSubjectsByCategory({});
      setCatalogLoaded(false);
      return null;
    } finally {
      setCatalogLoading(false);
    }
  }, []);

  // Refresh categories and subjects whenever the dialog opens, so a subject
  // added elsewhere is immediately available.
  useEffect(() => {
    if (open) loadCatalog();
  }, [open, loadCatalog]);

  const subjects = useMemo(
    () => (form.category ? subjectsByCategory[form.category] || [] : []),
    [form.category, subjectsByCategory]
  );

  const noSubjects = Boolean(form.category) && !catalogLoading && subjects.length === 0;

  // Lock background scroll while panel is open
  useEffect(() => {
    if (!open) return undefined;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, [open]);

  const setField = useCallback((key) => (e) => {
    setForm((f) => ({ ...f, [key]: e.target.value }));
    setError('');
  }, []);

  const handleCatalogSaved = useCallback(async () => {
    const result = await loadCatalog();
    if (!result) return;
    setForm((current) => {
      const category = result.cats.some((cat) => cat.name === current.category)
        ? current.category
        : '';
      const available = category ? result.grouped[category] || [] : [];
      return {
        ...current,
        category,
        subject: available.includes(current.subject) ? current.subject : ''
      };
    });
  }, [loadCatalog]);

  const reset = () => {
    setForm(EMPTY_FORM);
    setFile(null);
    setCover(null);
    setError('');
    setExistingBookSearch('');
    setExistingBookResults([]);
    setCatManagerOpen(false);
  };

  // Close with confirmation when there are unsaved changes
  const requestClose = async () => {
    if (saving) return;
    const isDirty =
      file ||
      cover ||
      JSON.stringify(form) !== JSON.stringify(EMPTY_FORM) ||
      existingBookSearch.trim() !== '' ||
      existingBookResults.length > 0;
    if (isDirty && !(await confirm({
      title: 'Discard e-book changes?',
      message: 'You have unsaved changes. Discard them?',
      confirmText: 'Discard changes',
      tone: 'warning'
    }))) return;
    reset();
    onClose();
  };

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') requestClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, saving]);

  // Live search for existing books to link (only when link_existing_book is true)
  useEffect(() => {
    if (!open || !form.link_existing_book) {
      setExistingBookResults([]);
      return undefined;
    }
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(async () => {
      const q = existingBookSearch.trim();
      if (!q) {
        setExistingBookResults([]);
        setSearchingExisting(false);
        return;
      }
      setSearchingExisting(true);
      try {
        const res = await bookService.list({ search: q, limit: 8 });
        setExistingBookResults((res.data.data || []).filter((b) => (b.category || '').toLowerCase() !== 'digital'));
      } catch {
        setExistingBookResults([]);
      } finally {
        setSearchingExisting(false);
      }
    }, 300);
    return () => clearTimeout(searchTimer.current);
  }, [existingBookSearch, open, form.link_existing_book]);

  const pickExistingBook = (b) => {
    setForm((f) => ({
      ...f,
      existing_book_id: String(b.id),
      title: b.title || '',
      author: b.author || '',
      isbn: b.isbn || '',
      category: b.category || '',
      subject: b.subject || '',
      grade_level: b.grade_level || ''
    }));
    setExistingBookSearch('');
    setExistingBookResults([]);
  };

  const validate = () => {
    if (!form.title?.trim()) return 'Title is required';
    if (!file) return 'Please select a digital book file (PDF, EPUB, or MOBI)';
    if (file.size > MAX_FILE_SIZE_BYTES) return `File too large. Maximum size is ${MAX_FILE_SIZE_MB} MB.`;
    const ext = file.name.split('.').pop()?.toLowerCase();
    if (!['pdf', 'epub', 'mobi'].includes(ext)) return 'Unsupported file format. Use PDF, EPUB, or MOBI.';
    if (form.subject.trim() && !form.category) return 'Select a category before choosing a subject';
    if (form.subject.trim() && !subjects.includes(form.subject)) {
      return 'Choose a subject that belongs to the selected category';
    }
    if (form.link_existing_book && !form.existing_book_id) return 'Please select an existing book to link';
    return null;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (saving) return;

    const validationError = validate();
    if (validationError) {
      toast.error(validationError);
      return;
    }

    setSaving(true);
    setError('');
    try {
      const fd = new FormData();
      fd.append('file', file);
      if (cover) fd.append('cover', cover);
      if (form.title) fd.append('title', form.title.trim());
      if (form.author) fd.append('author', form.author.trim());
      if (form.subject) fd.append('subject', form.subject.trim());
      if (form.category) fd.append('section', form.category);
      if (form.grade_level) fd.append('grade_level', form.grade_level);
      if (form.educational_category_id) fd.append('educational_category_id', form.educational_category_id);
      if (form.secondary_class_id) fd.append('secondary_class_id', form.secondary_class_id);
      if (form.vocational_level_id) fd.append('vocational_level_id', form.vocational_level_id);
      if (form.isbn) fd.append('isbn', form.isbn.trim());
      if (form.format) fd.append('format', form.format);
      if (form.access_mode) fd.append('access_mode', form.access_mode);
      if (form.link_existing_book && form.existing_book_id) {
        fd.append('link_existing_book', 'true');
        fd.append('existing_book_id', form.existing_book_id);
      }

      const res = await ebookService.upload(fd);
      toast.success(res.data.message || 'E-book uploaded successfully');
      reset();
      onClose();
      onSaved?.();
    } catch (err) {
      const msg = err.response?.data?.message || 'Upload failed. Please check your file and try again.';
      setError(msg);
      toast.error(msg);
    } finally {
      setSaving(false);
    }
  };

  if (!open) return null;

  const inputCls = 'w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-primary-500 focus:outline-none';
  const labelCls = 'block text-xs font-semibold text-gray-600 mb-1';
  const sectionCls = 'text-xs font-bold uppercase tracking-wider text-gray-500 mb-3';

  const selectedFormat = EBOOK_FORMATS.find((f) => f.value === form.format) || EBOOK_FORMATS[0];

  return (
    <Modal open={open} onClose={onClose} title="Add New E-Book" size="xl">
      <form onSubmit={handleSubmit}>
        {error && (
          <div role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            {error}
          </div>
        )}

        {/* ===================== Book Details ===================== */}
        <div className="mb-6">
          <p className={sectionCls}>Book Details</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={labelCls}>Title *</label>
              <input
                value={form.title}
                onChange={setField('title')}
                placeholder="Enter e-book title"
                className={inputCls}
                required
              />
            </div>
            <div>
              <label className={labelCls}>Author</label>
              <input
                value={form.author}
                onChange={setField('author')}
                placeholder="Author name"
                className={inputCls}
              />
            </div>
            <div>
              <label className={labelCls}>ISBN / ID</label>
              <input
                value={form.isbn}
                onChange={setField('isbn')}
                placeholder="e.g. 9780132350884"
                className={`${inputCls} font-mono`}
              />
            </div>
            <div className="sm:col-span-2">
              <label className={labelCls}>Book Category</label>
              <select
                value={form.category}
                onChange={(e) => {
                  const category = e.target.value;
                  setForm((current) => ({ ...current, category, subject: '' }));
                  setError('');
                }}
                className={inputCls}
              >
                <option value="">-- Select category --</option>
                {form.category && !cats.some((cat) => cat.name === form.category) && (
                  <option value={form.category}>{form.category}</option>
                )}
                {cats.map((c) => (
                  <option key={c.id} value={c.name}>
                    {c.name} {c.code ? `(${c.code})` : ''}
                  </option>
                ))}
              </select>
            </div>
            <EbookEducationFields
              educationalCategoryId={form.educational_category_id}
              secondaryClassId={form.secondary_class_id}
              vocationalLevelId={form.vocational_level_id}
              onEducationCategoryChange={(id) => setForm((current) => ({
                ...current,
                educational_category_id: id,
                secondary_class_id: '',
                vocational_level_id: '',
                grade_level: ''
              }))}
              onClassChange={(classFields) => setForm((current) => ({
                ...current,
                ...classFields
              }))}
            />
            <div className="sm:col-span-2">
              <div className="mb-1 flex items-center justify-between gap-3">
                <label className={`${labelCls} mb-0`}>Subject</label>
                <button
                  type="button"
                  onClick={() => setCatManagerOpen(true)}
                  className="text-xs font-semibold text-primary-700 hover:underline"
                >
                  Manage subjects
                </button>
              </div>
              <select
                value={form.subject}
                onChange={setField('subject')}
                disabled={!form.category || catalogLoading || noSubjects}
                className={`${inputCls} disabled:bg-gray-50 disabled:text-gray-500 disabled:cursor-not-allowed`}
              >
                {!form.category ? (
                  <option value="">Select a category first</option>
                ) : catalogLoading ? (
                  <option value="">Loading subjects…</option>
                ) : noSubjects ? (
                  <option value="">No subjects configured for this category</option>
                ) : (
                  <>
                    <option value="">Select a subject</option>
                    {form.subject && !subjects.includes(form.subject) && (
                      <option value={form.subject}>{form.subject} (not in this category)</option>
                    )}
                    {subjects.map((subject) => (
                      <option key={subject} value={subject}>{subject}</option>
                    ))}
                  </>
                )}
              </select>
              {noSubjects && (
                <p className="mt-1 text-xs text-amber-700">
                  No subjects are configured for <span className="font-semibold">{form.category}</span>.
                  Use <span className="font-semibold">Manage subjects</span> to add one, then choose it here.
                </p>
              )}
            </div>
          </div>

          {/* Link to existing book */}
          <div className="mt-4 pt-4 border-t border-gray-100">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={form.link_existing_book}
                onChange={(e) => {
                  setForm((f) => ({
                    ...f,
                    link_existing_book: e.target.checked,
                    existing_book_id: e.target.checked ? f.existing_book_id : ''
                  }));
                }}
                className="rounded text-primary-600 focus:ring-primary-500"
              />
              <span className="text-sm font-medium text-gray-700">
                Link this e-book to an existing book record
              </span>
            </label>
            {form.link_existing_book && (
              <div className="mt-3">
                <div className="flex gap-2 mb-2">
                  <input
                    value={existingBookSearch}
                    onChange={(e) => setExistingBookSearch(e.target.value)}
                    placeholder="Search books by title, author, or ISBN..."
                    className="flex-1 px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-primary-500 focus:outline-none"
                  />
                  {searchingExisting && (
                    <span className="text-2xs text-gray-500">Searching...</span>
                  )}
                </div>
                {existingBookSearch.trim() && existingBookResults.length === 0 && !searchingExisting && (
                  <p className="text-xs text-gray-500">No matching books found.</p>
                )}
                <div className="max-h-48 overflow-y-auto divide-y divide-gray-100 rounded-lg border border-gray-100">
                  {searchingExisting && (
                    <p className="px-3 py-3 text-xs text-gray-500">Searching...</p>
                  )}
                  {!searchingExisting && existingBookResults.length === 0 && !existingBookSearch.trim() && (
                    <p className="px-3 py-3 text-xs text-gray-500">Type to search for a book to link.</p>
                  )}
                  {existingBookResults.map((b) => (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => pickExistingBook(b)}
                      className="w-full text-left px-3 py-2.5 hover:bg-[#f6fbe7] transition border-b border-gray-50 last:border-b-0"
                    >
                      <p className="text-sm font-semibold text-gray-800 truncate">{b.title}</p>
                      <p className="text-xs text-gray-500 truncate">
                        {[b.author, b.category, b.isbn ? `ISBN ${b.isbn}` : null].filter(Boolean).join(' · ')}
                        {' · '}{b.total_copies ?? 0} cop{(b.total_copies ?? 0) === 1 ? 'y' : 'ies'}
                      </p>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* ===================== File Upload ===================== */}
        <div className="mb-6">
          <p className={sectionCls}>Digital File</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={labelCls}>E-Book File *</label>
              <input
                type="file"
                accept=".pdf,.epub,.mobi,application/pdf,application/epub+zip,application/x-mobipocket-ebook"
                onChange={(e) => {
                  const f = e.target.files?.[0] || null;
                  setFile(f);
                  if (f) {
                    const ext = f.name.split('.').pop()?.toLowerCase();
                    const fmt = EBOOK_FORMATS.find((x) => x.accept === `.${ext}`);
                    if (fmt) setForm((prev) => ({ ...prev, format: fmt.value }));
                    setError('');
                  }
                }}
                className="w-full text-xs text-gray-600 file:mr-3 file:px-3 file:py-2 file:rounded-md file:border-0 file:bg-primary-100 file:text-primary-800 file:text-xs file:font-semibold hover:file:bg-primary-200 cursor-pointer"
                required
              />
              {file && (
                <div className="mt-2 p-3 rounded-lg bg-blue-50 border border-blue-100">
                  <p className="text-xs font-semibold text-blue-800 mb-1">Selected file</p>
                  <p className="text-xs text-blue-700 truncate" title={file.name}>
                    {file.name}
                  </p>
                  <p className="text-2xs text-blue-600 mt-1">{formatFileSize(file.size)} · {selectedFormat.label}</p>
                </div>
              )}
              <p className="mt-1 text-2xs text-gray-500">
                PDF, EPUB, or MOBI — max {MAX_FILE_SIZE_MB} MB.
              </p>
            </div>
            <div>
              <label className={labelCls}>Cover Image <span className="font-normal text-gray-500">(optional)</span></label>
              <input
                type="file"
                accept="image/*"
                onChange={(e) => setCover(e.target.files?.[0] || null)}
                className="w-full text-xs text-gray-600 file:mr-3 file:px-3 file:py-2 file:rounded-md file:border-0 file:bg-primary-100 file:text-primary-800 file:text-xs file:font-semibold hover:file:bg-primary-200 cursor-pointer"
              />
              {cover && (
                <div className="mt-2 p-3 rounded-lg bg-green-50 border border-green-100">
                  <p className="text-xs font-semibold text-green-800 mb-1">Cover image selected</p>
                  <p className="text-xs text-green-700 truncate" title={cover.name}>{cover.name}</p>
                </div>
              )}
              <p className="mt-1 text-2xs text-gray-500">JPG, PNG, or WebP — max 5 MB.</p>
            </div>
          </div>
        </div>

        {/* ===================== Format & Access ===================== */}
        <div className="mb-6">
          <p className={sectionCls}>Format & Access</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={labelCls}>File Format</label>
              <select value={form.format} onChange={setField('format')} className={inputCls}>
                {EBOOK_FORMATS.map((fmt) => (
                  <option key={fmt.value} value={fmt.value}>
                    <fmt.icon className="mr-1 inline h-4 w-4" strokeWidth={1.9} aria-hidden="true" /> {fmt.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelCls}>Access / Permissions</label>
              <select value={form.access_mode} onChange={setField('access_mode')} className={inputCls}>
                {ACCESS_MODES.map((m) => (
                  <option key={m.value} value={m.value}>{m.label}</option>
                ))}
              </select>
              <p className="mt-1 text-2xs text-gray-500">
                {ACCESS_MODES.find((m) => m.value === form.access_mode)?.hint}
              </p>
            </div>
          </div>
        </div>

        {/* ===================== Footer ===================== */}
        <div className="border-t border-gray-200 bg-white px-6 py-4 flex items-center justify-end gap-3 rounded-b-xl">
          <button
            type="button"
            onClick={requestClose}
            disabled={saving}
            className="px-4 py-2 rounded-lg border border-gray-300 text-sm font-semibold text-gray-600 hover:bg-gray-50 transition disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2 rounded-lg text-sm font-semibold text-white bg-[#8DC640] hover:bg-[#7ab332] transition shadow-sm disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {saving ? 'Saving…' : 'Save E-Book'}
          </button>
        </div>
      </form>

      <CategoryManager
        open={catManagerOpen}
        onClose={() => setCatManagerOpen(false)}
        onSaved={handleCatalogSaved}
        zIndex={60}
      />
    </Modal>
  );
};

export default AddEbookPanel;