import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { GridCard, ListRow } from './BookCard';
import BookDetailsModal from './BookDetailsModal';
import { CATEGORY_TABS, LEVELS } from '../../hooks/usePublicCatalog';
import { AlertTriangle, BookOpen, Grid2X2, List } from 'lucide-react';

/**
 * The catalog browser: search, filters, category tabs and the grid/list
 * results, plus the details modal.
 *
 * Shared by the Home page's featured books and the dedicated Catalog page so
 * the filtering behaviour can only ever exist in one place.
 *
 * `limit` caps how many books are shown — the Home page passes a small number
 * for its "featured" strip and links onward to the full Catalog page.
 */
const CatalogBrowser = ({ catalog, limit, showToolbar = true, showTabs = true, showViewToggle = true, showAllLink = false }) => {
  const [view, setView] = useState('grid');
  const [detail, setDetail] = useState(null);

  const {
    books, ebooks, categories, totalTitles, loading, loadingMore, loadMoreError,
    hasMore, error, reload, loadMore, filters, setSearch, setCategory, setLevel,
    setAvailability, onTab
  } = catalog;

  // `limit` caps the COMBINED number shown, so a "featured" strip is really a
  // strip even when one of the two lists is shorter than the cap.
  let shownBooks = books;
  let shownEbooks = ebooks;
  if (limit) {
    const bookTake = Math.min(books.length, Math.ceil(limit / 2));
    shownBooks = books.slice(0, bookTake);
    shownEbooks = ebooks.slice(0, Math.max(0, limit - bookTake));
  }
  const total = shownBooks.length + shownEbooks.length;

  return (
    <div>
      {showToolbar && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
            <p className="text-sm text-gray-500">
              Search, filter and sort the full collection.
            </p>
            {showViewToggle && (
              <div className="flex gap-1 bg-gray-100 rounded-lg p-1">
                <button
                  type="button"
                  onClick={() => setView('grid')}
                  aria-label="Grid view"
                  className={`px-3.5 py-1.5 rounded-md text-sm font-semibold transition ${view === 'grid' ? 'bg-white text-[#3f6115] shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}
                >
                  <Grid2X2 className="mr-1 inline h-4 w-4" strokeWidth={1.9} aria-hidden="true" /> Grid
                </button>
                <button
                  type="button"
                  onClick={() => setView('list')}
                  aria-label="List view"
                  className={`px-3.5 py-1.5 rounded-md text-sm font-semibold transition ${view === 'list' ? 'bg-white text-[#3f6115] shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}
                >
                  <List className="mr-1 inline h-4 w-4" strokeWidth={1.9} aria-hidden="true" /> List
                </button>
              </div>
            )}
          </div>

          {/* Search + filters toolbar */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 mb-5">
            <input
              value={filters.search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search title, author, ISBN, subject..."
              className="px-4 py-2.5 rounded-lg border border-gray-300 focus:outline-none focus:ring-2 focus:ring-[#8DC640]/40 focus:border-[#8DC640] text-sm bg-white"
            />
            <select
              value={filters.category}
              onChange={(e) => setCategory(e.target.value)}
              className="px-4 py-2.5 rounded-lg border border-gray-300 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#8DC640]/40"
            >
              <option value="">All Categories</option>
              {categories.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
            </select>
            <select
              value={filters.level}
              onChange={(e) => setLevel(e.target.value)}
              className="px-4 py-2.5 rounded-lg border border-gray-300 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#8DC640]/40"
            >
              <option value="">All Levels</option>
              {LEVELS.map((l) => <option key={l} value={l}>{l}</option>)}
            </select>
            <select
              value={filters.availability}
              onChange={(e) => setAvailability(e.target.value)}
              className="px-4 py-2.5 rounded-lg border border-gray-300 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#8DC640]/40"
            >
              <option value="">All Availability</option>
              <option value="available">Available</option>
              <option value="borrowed">Currently Borrowed</option>
            </select>
          </div>
        </>
      )}

      {showTabs && (
        <div className="flex flex-wrap gap-2 mb-6">
          {CATEGORY_TABS.map((tab) => {
            const active = tab.key === 'all'
              ? (filters.type === 'all' && !filters.category)
              : (tab.key === 'book' ? filters.type === 'book' : tab.key === 'ebook' ? filters.type === 'ebook' : filters.category === tab.key);
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => onTab(tab.key)}
                className={`px-4 py-2 rounded-lg text-xs font-bold border transition ${
                  active
                    ? 'bg-[#8DC640] text-white border-[#8DC640] shadow-sm'
                    : 'bg-white text-gray-700 border-gray-300 hover:border-[#8DC640] hover:text-[#3f6115]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      )}

      {/* Results */}
      {loading ? (
        <div className="text-center py-16 text-gray-500">Loading catalog...</div>
      ) : error ? (
        <div className="text-center py-16">
          <AlertTriangle className="mx-auto mb-3 h-9 w-9 text-amber-500" strokeWidth={1.9} aria-hidden="true" />
          <p className="font-medium text-gray-600">Could not load the catalog</p>
          <button onClick={reload} className="mt-4 px-6 py-2 rounded-lg bg-[#8DC640] text-white text-sm font-bold hover:bg-[#7ab332] transition">
            Try Again
          </button>
        </div>
      ) : total === 0 ? (
        <div className="text-center py-16 text-gray-500">
          <BookOpen className="mx-auto mb-3 h-9 w-9 text-gray-400" strokeWidth={1.9} aria-hidden="true" />
          <p className="font-medium text-gray-500">No books found</p>
          <p className="text-sm mt-1 text-gray-500">Try a different search or category.</p>
        </div>
      ) : view === 'grid' ? (
        <div className="grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5">
          {shownBooks.map((book) => <GridCard key={`bk-${book.id}`} item={{ ...book, _type: 'book' }} onOpen={setDetail} />)}
          {shownEbooks.map((eb) => <GridCard key={`eb-${eb.id}`} item={{ ...eb, _type: 'ebook', total_copies: 1, available_copies: 1 }} onOpen={setDetail} />)}
        </div>
      ) : (
        <div className="space-y-3">
          {shownBooks.map((book) => <ListRow key={`bk-${book.id}`} item={{ ...book, _type: 'book' }} onOpen={setDetail} />)}
          {shownEbooks.map((eb) => <ListRow key={`eb-${eb.id}`} item={{ ...eb, _type: 'ebook', total_copies: 1, available_copies: 1 }} onOpen={setDetail} />)}
        </div>
      )}

      {showAllLink && total > 0 && (
        <div className="mt-5 text-center">
          <p className="text-sm text-gray-500 mb-2.5">
            Showing {total} of {totalTitles} title{totalTitles === 1 ? '' : 's'}.
          </p>
          <Link
            to="/catalog"
            className="inline-flex items-center gap-2 px-6 py-2.5 rounded-full bg-[#8DC640] hover:bg-[#7ab332] text-white text-sm font-bold transition"
          >
            View the full catalog
          </Link>
        </div>
      )}

      {!limit && !loading && hasMore && (
        <div className="mt-8 text-center">
          {loadMoreError && (
            <p className="mb-3 text-sm text-amber-700">More catalog results could not be loaded.</p>
          )}
          <button
            type="button"
            onClick={loadMore}
            disabled={loadingMore}
            className="inline-flex items-center gap-2 rounded-full border border-[#8DC640] px-6 py-2.5 text-sm font-bold text-[#3f6115] transition hover:bg-[#8DC640]/10 disabled:cursor-wait disabled:opacity-60"
          >
            {loadingMore ? 'Loading...' : loadMoreError ? 'Try Again' : 'Load More'}
          </button>
        </div>
      )}

      <BookDetailsModal item={detail} onClose={() => setDetail(null)} />
    </div>
  );
};

export default CatalogBrowser;