import React, { useEffect, useState } from 'react';
import { BookOpen } from 'lucide-react';
import { publicUrl } from '../../services';
import { formatCurrency } from '../../utils/currency';

/** Availability pill. Derived from the copy counts on the book record. */
export const availabilityBadge = (book) => {
  if (book.available_copies > 0) {
    return (
      <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-100 text-emerald-700">
        {book.available_copies} of {book.total_copies} available
      </span>
    );
  }
  if (book.total_copies > 0) {
    return (
      <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-amber-100 text-amber-700">All copies borrowed</span>
    );
  }
  return (
    <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-gray-100 text-gray-500">No copies registered</span>
  );
};

export const BookCover = ({ item, className }) => {
  // A stored cover whose file has gone missing must not leave a broken image
  // on a public page: fall back to the generated cover / e-book placeholder.
  const [failed, setFailed] = useState(false);
  useEffect(() => { setFailed(false); }, [item.cover_image]);

  if (item.cover_image && !failed) {
    return (
      <div className={`flex items-center justify-center bg-white ${className}`}>
        <img
          src={publicUrl(item.cover_image)}
          alt={item.title}
          className="h-full w-full object-contain p-2"
          onError={() => setFailed(true)}
        />
      </div>
    );
  }
  return (
    <div
      className={`flex items-center justify-center bg-gray-50 ${className}`}
      role="img"
      aria-label="Book cover not available"
    >
      <BookOpen className="h-10 w-10 text-gray-300" aria-hidden="true" />
    </div>
  );
};

// The details the catalog shows, read straight from the main book/e-book
// record (never from an individual copy). A missing value is shown as an
// explicit dash rather than invented.
const hasAuthor = (item) => Boolean(String(item.author || '').trim());

const authorOf = (item) => (hasAuthor(item) ? String(item.author).trim() : 'Author not specified');

const yearOf = (item) => {
  const y = item.publish_year;
  if (y === null || y === undefined || String(y).trim() === '') return '—';
  const n = parseInt(y, 10);
  return Number.isFinite(n) ? String(n) : String(y);
};

const typeOf = (item) => (item._type === 'ebook' ? 'E-Book' : 'Hard Copy');

// Hard copies carry a category code (CCB, NOV, REF, BIB…); e-books carry a
// reading section instead.
const categoryCodeOf = (item) => (
  item._type === 'ebook' ? (item.section || item.subject || '') : (item.category || '')
);

// Labelled detail lines, shown one per line on the card. An empty value is
// printed as a dash rather than dropped, so the card always has the same
// shape and nothing is silently invented.
const DetailLine = ({ label, value, missing }) => (
  <p className="text-xs leading-snug break-words">
    <span className="text-gray-500">{label}: </span>
    <span className={missing ? 'text-gray-500' : 'text-gray-600'}>{value}</span>
  </p>
);

const DetailLines = ({ item }) => {
  const level = String(item.grade_level || '').trim();
  const code = categoryCodeOf(item);
  return (
    <>
      <DetailLine label="Year" value={yearOf(item)} missing={!item.publish_year} />
      <DetailLine label="Level" value={level || '—'} missing={!level} />
      <DetailLine label="Category" value={code || '—'} missing={!code} />
      {item._type !== 'ebook' && (
        <DetailLine
          label="Price"
          value={item.price == null ? '—' : formatCurrency(item.price, item.currency_code || 'RWF')}
          missing={item.price == null}
        />
      )}
    </>
  );
};

// "By <author>", except when the database genuinely has no author, where the
// "By" prefix would read oddly and is dropped.
const authorLine = (item) => (hasAuthor(item) ? `By ${authorOf(item)}` : 'Author not specified');

const TypeBadge = ({ item }) => (
  <span className="px-2 py-0.5 bg-primary-50 text-[#3f6115] rounded text-2xs font-bold uppercase tracking-wide">
    {typeOf(item)}
  </span>
);

export const GridCard = ({ item, onOpen }) => (
  <article className="flex min-w-0 flex-col items-center text-center">
    <div className="flex h-52 w-full items-center justify-center">
      <BookCover item={item} className="h-48 w-36 max-w-full overflow-hidden rounded-sm shadow-sm" />
    </div>
    <div className="flex w-full flex-1 flex-col items-center">
      <p
        className={`mt-2 min-h-5 w-full truncate text-xs font-semibold uppercase tracking-widest ${hasAuthor(item) ? 'text-gray-500' : 'italic text-gray-500'}`}
        title={item.author || ''}
      >
        {authorOf(item)}
      </p>
      <h4
        className="mt-1 line-clamp-2 min-h-10 w-full break-words text-sm font-bold uppercase leading-5 tracking-wide text-amber-700"
        title={item.title}
      >
        {item.title || 'Untitled book'}
      </h4>
      <div className="mt-2 flex min-h-6 flex-wrap items-center justify-center gap-1.5">
        <TypeBadge item={item} />
        {availabilityBadge(item)}
      </div>
      <button
        type="button"
        onClick={() => onOpen(item)}
        className="mt-3 w-full rounded-md bg-[#8DC640] px-3 py-2 text-sm font-semibold text-white transition hover:bg-[#7ab332] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3f6115]"
      >
        View Details
      </button>
    </div>
  </article>
);

export const ListRow = ({ item, onOpen }) => (
  <div className="bg-white rounded-xl border border-gray-200 shadow-sm hover:shadow-md transition p-3 flex items-center gap-4">
    <BookCover item={item} className="w-16 h-20 rounded-lg overflow-hidden shrink-0" />
    <div className="flex-1 min-w-0">
      <h4 className="font-bold text-gray-800 text-sm leading-snug break-words">{item.title}</h4>
      <p className={`text-xs mt-0.5 leading-snug break-words ${hasAuthor(item) ? 'text-gray-600' : 'text-gray-500 italic'}`}>
        {authorLine(item)}
      </p>
      <div className="mt-1 space-y-0.5">
        <DetailLines item={item} />
      </div>
    </div>
    <div className="shrink-0 flex flex-col items-end gap-2">
      <div className="flex flex-wrap items-center justify-end gap-2">
        <TypeBadge item={item} />
        {availabilityBadge(item)}
      </div>
      <button
        type="button"
        onClick={() => onOpen(item)}
        className="px-4 py-2 rounded-lg bg-[#8DC640] hover:bg-[#7ab332] text-white text-xs font-bold transition"
      >
        View Details
      </button>
    </div>
  </div>
);

export { authorOf, yearOf, typeOf, categoryCodeOf };