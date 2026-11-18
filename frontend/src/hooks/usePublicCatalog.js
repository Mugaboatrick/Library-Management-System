import { useCallback, useEffect, useRef, useState } from 'react';
import { bookService } from '../services';

export const LEVELS = ['S1', 'S2', 'S3', 'S4', 'S5', 'S6'];

export const CATEGORY_TABS = [
  { key: 'all', label: 'All Books' },
  { key: 'book', label: 'Hard Copy Books' },
  { key: 'ebook', label: 'E-Books Online' },
  { key: 'CCB', label: 'CCB' },
  { key: 'NOV', label: 'NOV' },
  { key: 'REF', label: 'REF' },
  { key: 'BIB', label: 'BIB' }
];

/**
 * Data + filters for the public (no login) book catalog.
 *
 * Filtering happens in the API, so this hook simply holds the filter state,
 * fetches the matching records and hands both back. The Home page and the
 * dedicated Catalog page share it, which keeps one implementation of the
 * search/filter behaviour rather than two that can drift apart.
 */
const usePublicCatalog = () => {
  const [catalog, setCatalog] = useState({ books: [], ebooks: [], categories: [], pagination: null });
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState(false);
  const [catSearch, setCatSearch] = useState('');
  const [catCategory, setCatCategory] = useState('');
  const [catLevel, setCatLevel] = useState('');
  const [catAvailability, setCatAvailability] = useState('');
  const [catType, setCatType] = useState('all');
  const requestId = useRef(0);

  const load = useCallback((requestedPage = 1, append = false) => {
    const currentRequest = ++requestId.current;
    if (append) {
      setLoadingMore(true);
      setLoadMoreError(false);
    } else {
      setLoading(true);
      setError(false);
      setLoadMoreError(false);
    }
    const params = {};
    if (catSearch.trim()) params.search = catSearch.trim();
    if (catCategory) params.category = catCategory;
    if (catLevel) params.level = catLevel;
    if (catAvailability) params.availability = catAvailability;
    if (catType === 'book') params.type = 'book';
    if (catType === 'ebook') params.type = 'ebook';
    params.page = requestedPage;
    params.limit = 48;

    return bookService
      .publicCatalog(params)
      .then((res) => {
        if (currentRequest !== requestId.current) return;
        const next = res.data.data || { books: [], ebooks: [], categories: [], pagination: null };
        setCatalog((previous) => append
          ? {
            ...next,
            books: [...previous.books, ...(next.books || [])],
            ebooks: [...previous.ebooks, ...(next.ebooks || [])]
          }
          : next);
        setPage(requestedPage);
      })
      .catch(() => {
        if (currentRequest !== requestId.current) return;
        if (append) setLoadMoreError(true);
        else setError(true);
      })
      .finally(() => {
        if (currentRequest !== requestId.current) return;
        setLoading(false);
        setLoadingMore(false);
      });
  }, [catSearch, catCategory, catLevel, catAvailability, catType]);

  useEffect(() => {
    const t = setTimeout(() => load(1, false), 350); // debounce search typing
    return () => clearTimeout(t);
  }, [load]);

  // Category tab click: type tabs reset the category, code tabs reset the type
  // so the two never combine into an empty result.
  const onTab = useCallback((key) => {
    if (key === 'all') { setCatType('all'); setCatCategory(''); }
    else if (key === 'book') { setCatType('book'); setCatCategory(''); }
    else if (key === 'ebook') { setCatType('ebook'); setCatCategory(''); }
    else { setCatCategory(key); setCatType('all'); }
  }, []);

  const books = catalog.books || [];
  const ebooks = catalog.ebooks || [];
  const bookPages = Number(catalog.pagination?.books?.totalPages || 1);
  const ebookPages = Number(catalog.pagination?.ebooks?.totalPages || 1);
  const hasMore = catType === 'book'
    ? page < bookPages
    : catType === 'ebook'
      ? page < ebookPages
      : page < Math.max(bookPages, ebookPages);
  const totalTitles = catType === 'book'
    ? Number(catalog.pagination?.books?.total ?? books.length)
    : catType === 'ebook'
      ? Number(catalog.pagination?.ebooks?.total ?? ebooks.length)
      : Number(catalog.pagination?.books?.total ?? books.length)
        + Number(catalog.pagination?.ebooks?.total ?? ebooks.length);
  const loadMore = useCallback(() => {
    if (!hasMore || loadingMore) return Promise.resolve();
    return load(page + 1, true);
  }, [hasMore, loadingMore, load, page]);

  return {
    books,
    ebooks,
    categories: catalog.categories || [],
    totalTitles,
    loading,
    loadingMore,
    loadMoreError,
    hasMore,
    error,
    reload: () => load(1, false),
    loadMore,
    filters: {
      search: catSearch,
      category: catCategory,
      level: catLevel,
      availability: catAvailability,
      type: catType
    },
    setSearch: setCatSearch,
    setCategory: setCatCategory,
    setLevel: setCatLevel,
    setAvailability: setCatAvailability,
    onTab
  };
};

export default usePublicCatalog;