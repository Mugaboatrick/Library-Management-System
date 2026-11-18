import React from 'react';
import { BookCover, authorOf, yearOf, typeOf } from './BookCard';
import { formatCurrency } from '../../utils/currency';

/** Full details for one book or e-book. Opens from any catalog view. */
const BookDetailsModal = ({ item, onClose }) => {
  if (!item) return null;

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/50" onClick={onClose}>
      <div
        className="bg-white rounded-2xl shadow-2xl max-w-lg w-full max-h-[85vh] overflow-y-auto p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex gap-4">
          <div className="w-24 h-32 shrink-0 rounded-lg overflow-hidden">
            <BookCover item={item} className="h-full w-full" />
          </div>
          <div className="min-w-0 flex-1">
            <h3 className="font-extrabold text-gray-900 leading-snug break-words">{item.title}</h3>
            <p className={`text-sm mt-0.5 leading-snug break-words ${item.author ? 'text-gray-500' : 'text-gray-500 italic'}`}>
              {authorOf(item)}
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <span className="px-2 py-0.5 bg-amber-100 text-amber-700 rounded text-2xs font-semibold">
                {item._type === 'ebook' ? (item.section || 'E-Book') : (item.category || 'General')}
              </span>
              {item.grade_level && <span className="px-2 py-0.5 bg-blue-100 text-blue-700 rounded text-2xs font-semibold">{item.grade_level}</span>}
              <span className="px-2 py-0.5 bg-gray-100 text-gray-600 rounded text-2xs font-semibold">{typeOf(item)}</span>
            </div>
          </div>
        </div>

        <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-2.5 text-sm border-t border-gray-100 pt-4">
          {item._type === 'book' && (
            <>
              <div><dt className="text-xs text-gray-500 font-semibold uppercase">Language</dt><dd className="text-gray-800">{item.language || 'Not recorded'}</dd></div>
              <div><dt className="text-xs text-gray-500 font-semibold uppercase">ISBN</dt><dd className="text-gray-800">{item.isbn || '—'}</dd></div>
              <div><dt className="text-xs text-gray-500 font-semibold uppercase">Publisher</dt><dd className="text-gray-800">{item.publisher || '—'}</dd></div>
              <div><dt className="text-xs text-gray-500 font-semibold uppercase">Publication year</dt><dd className="text-gray-800">{yearOf(item)}</dd></div>
              <div><dt className="text-xs text-gray-500 font-semibold uppercase">Shelf</dt><dd className="text-gray-800">{item.shelf_location || '—'}</dd></div>
              <div><dt className="text-xs text-gray-500 font-semibold uppercase">Book price</dt><dd className="text-gray-800">{item.price == null ? '—' : formatCurrency(item.price, item.currency_code || 'RWF')}</dd></div>
            </>
          )}
          {item._type === 'ebook' && (
            <>
              <div><dt className="text-xs text-gray-500 font-semibold uppercase">Subject</dt><dd className="text-gray-800">{item.subject || '—'}</dd></div>
              <div><dt className="text-xs text-gray-500 font-semibold uppercase">Level</dt><dd className="text-gray-800">{item.grade_level || '—'}</dd></div>
              <div><dt className="text-xs text-gray-500 font-semibold uppercase">Publication year</dt><dd className="text-gray-800">{yearOf(item)}</dd></div>
              <div><dt className="text-xs text-gray-500 font-semibold uppercase">Format</dt><dd className="text-gray-800">{item.format || 'PDF'}</dd></div>
              <div><dt className="text-xs text-gray-500 font-semibold uppercase">Access</dt><dd className="text-gray-800">{(item.access_mode || 'READ_ONLY').replace(/_/g, ' ')}</dd></div>
            </>
          )}
        </dl>

        {item.description && (
          <div className="mt-4">
            <h4 className="text-xs text-gray-500 font-semibold uppercase mb-1">Description</h4>
            <p className="text-sm text-gray-600 whitespace-pre-wrap">{item.description}</p>
          </div>
        )}

        {item._type === 'book' && (
          <div className="mt-4 border-t border-gray-100 pt-4">
            <h4 className="text-xs text-gray-500 font-semibold uppercase mb-2">Copies</h4>
            <div className="flex flex-wrap gap-2">
              {(item.copies || []).map((c) => (
                <span key={c.id} className="px-2.5 py-1 rounded-lg bg-gray-50 border border-gray-200 text-xs font-mono text-gray-700 flex items-center gap-1.5">
                  {c.copy_code}
                  <span className={`w-1.5 h-1.5 rounded-full ${c.status === 'AVAILABLE' ? 'bg-emerald-500' : 'bg-amber-500'}`}></span>
                </span>
              ))}
              {(item.copies || []).length === 0 && <p className="text-xs text-gray-500">No copies registered.</p>}
            </div>
          </div>
        )}

        <div className="mt-6 flex justify-end">
          <button
            onClick={onClose}
            className="px-6 py-2.5 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-700 text-sm font-semibold transition"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};

export default BookDetailsModal;