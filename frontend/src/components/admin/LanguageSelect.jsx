import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Search } from 'lucide-react';

// A searchable combobox backed by the Languages registered in
// Categories & Subjects. It never invents an option: if the list is empty the
// librarian is told where to add one, and no default is silently selected.
const LanguageSelect = ({
  languages = [],
  value = '',
  onChange,
  loading = false,
  error = '',
  disabled = false,
  required = false,
  id = 'book-language',
  placeholder = 'Search languages…',
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const containerRef = useRef(null);
  const selected = languages.find((language) => String(language.id) === String(value)) || null;

  useEffect(() => {
    if (!open) setQuery(selected?.name || '');
  }, [selected?.name, open]);

  useEffect(() => {
    if (!open) return undefined;
    const handleOutside = (event) => {
      if (containerRef.current && !containerRef.current.contains(event.target)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [open]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle || !open) return languages;
    return languages.filter((language) => {
      const name = String(language.name || '').toLowerCase();
      const code = String(language.code || '').toLowerCase();
      return name.includes(needle) || code.includes(needle);
    });
  }, [languages, query, open]);

  const choose = (language) => {
    onChange?.(String(language.id));
    setQuery(language.name || '');
    setOpen(false);
  };

  const displayValue = open ? query : (selected?.name || '');

  return (
    <div ref={containerRef} className="relative">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" aria-hidden="true" />
        <input
          id={id}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={`${id}-options`}
          aria-autocomplete="list"
          autoComplete="off"
          value={displayValue}
          placeholder={loading ? 'Loading languages…' : (selected?.name || placeholder)}
          disabled={disabled || loading}
          required={required && !selected}
          onFocus={() => { if (!disabled && !loading) { setOpen(true); setQuery(''); } }}
          onChange={(event) => { setOpen(true); setQuery(event.target.value); }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') { setOpen(false); setQuery(selected?.name || ''); }
            if (event.key === 'Enter' && open && filtered.length === 1) {
              event.preventDefault();
              choose(filtered[0]);
            }
          }}
          className={`w-full rounded-lg border px-3 py-2.5 pl-9 pr-9 text-sm focus:outline-none focus:ring-2 focus:ring-[#8DC640] disabled:cursor-not-allowed disabled:bg-gray-50 ${
            error ? 'border-red-300' : 'border-gray-300'
          }`}
        />
        <ChevronDown
          className={`pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400 transition ${open ? 'rotate-180' : ''}`}
          aria-hidden="true"
        />
      </div>

      {open && (
        <ul
          id={`${id}-options`}
          role="listbox"
          className="absolute z-30 mt-1 max-h-56 w-full overflow-y-auto rounded-lg border border-gray-200 bg-white py-1 shadow-lg"
        >
          {loading && <li className="px-3 py-2 text-xs text-gray-500">Loading languages…</li>}
          {!loading && filtered.map((language) => (
            <li key={language.id} role="option" aria-selected={String(language.id) === String(value)}>
              <button
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => choose(language)}
                className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-[#f6fbe7] ${
                  String(language.id) === String(value) ? 'bg-[#f6fbe7] font-semibold text-[#2c430e]' : 'text-gray-700'
                }`}
              >
                <span>{language.name}</span>
                <span className="flex items-center gap-2">
                  {language.code && <span className="rounded bg-gray-100 px-1.5 py-0.5 font-mono text-2xs uppercase text-gray-500">{language.code}</span>}
                  {Number(language.is_active) === 0 && (
                    <span className="rounded bg-amber-100 px-1.5 py-0.5 text-2xs font-semibold text-amber-700">Inactive</span>
                  )}
                </span>
              </button>
            </li>
          ))}
          {!loading && filtered.length === 0 && (
            <li className="px-3 py-2 text-xs text-gray-500">No language matches your search.</li>
          )}
        </ul>
      )}

      {error && <p className="mt-1 text-xs text-red-600">{error}</p>}
      {!loading && languages.length === 0 && (
        <p className="mt-1 text-xs text-amber-700">
          No languages available. Add a language in Categories &amp; Subjects.
        </p>
      )}
    </div>
  );
};

export default LanguageSelect;
