import React, { useEffect, useState } from 'react';
import { publicUrl } from '../../services';
import { BookOpen } from 'lucide-react';

/**
 * Small cover thumbnail for the Books table.
 *
 * Deliberately neutral: when a book has no cover, or the stored file can no
 * longer be read, a plain book icon is shown. A generated cover would show
 * something the library never uploaded and could misrepresent the book.
 */
const BookCoverThumb = ({ src, alt, size = 'md' }) => {
  const [failed, setFailed] = useState(false);

  // A new src is a new image - the previous failure no longer applies.
  useEffect(() => { setFailed(false); }, [src]);

  const dims = size === 'lg'
    ? 'h-24 w-16'
    : size === 'sm'
      ? 'h-12 w-9'
      : 'h-16 w-12';   // 48 x 64 - the default table thumbnail

  if (!src || failed) {
    return (
      <div
        className={`${dims} flex flex-shrink-0 items-center justify-center rounded-md border border-gray-200 bg-gray-50`}
        role="img"
        aria-label="No cover image"
      >
        <BookOpen className="h-6 w-6 text-gray-300" strokeWidth={1.9} aria-hidden="true" />
      </div>
    );
  }

  return (
    <img
      src={publicUrl(src)}
      alt={alt || 'Book cover'}
      loading="lazy"
      onError={() => setFailed(true)}
      className={`${dims} flex-shrink-0 rounded-md border border-gray-200 bg-white object-cover`}
    />
  );
};

export default BookCoverThumb;
