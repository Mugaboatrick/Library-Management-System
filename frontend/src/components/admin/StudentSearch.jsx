import React, { useEffect, useState } from 'react';
import { Loader2, Search } from 'lucide-react';
import UserAvatar from '../common/UserAvatar';
import { borrowService } from '../../services';

const studentSearchErrorMessage = (error) => {
  const status = error?.response?.status;
  if (status === 401) return 'Your session has expired. Sign in again.';
  if (status === 403) return 'You do not have permission to search students.';
  if (status === 400 || status === 422) {
    return error.response?.data?.message || 'Enter a valid student search.';
  }
  if (status === 503) return 'Student search service is temporarily unavailable.';
  if (status >= 500) return 'Unable to retrieve student records. Try again.';
  if (error?.request) return 'Unable to reach the student search service. Check the server and try again.';
  return error?.response?.data?.message || 'Student search failed because of an application error.';
};

const studentName = (student) =>
  `${student.first_name || ''} ${student.last_name || ''}`.trim() || 'Unnamed student';

const StudentSearch = ({
  onSelect,
  selectingId = null,
  selectedId = null,
  label = 'Search Student by Name or Student ID',
  placeholder = 'Enter student name, student ID, or email...',
  hint = 'Partial names are accepted. Only registered student accounts are shown.',
  inputId = 'student-manual-search',
  disabled = false
}) => {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const value = query.trim().replace(/\s+/g, ' ');
    if (value.length < 2) {
      setResults([]);
      setSearching(false);
      setError('');
      return undefined;
    }

    let cancelled = false;
    setSearching(true);
    setError('');
    const timer = window.setTimeout(async () => {
      try {
        const response = await borrowService.searchStudents(value);
        if (!Array.isArray(response.data?.data)) {
          throw new Error('The student search response did not contain a result list.');
        }
        if (!cancelled) setResults(response.data.data);
      } catch (err) {
        if (!cancelled) {
          setResults([]);
          setError(studentSearchErrorMessage(err));
        }
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 300);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query]);

  const trimmedQuery = query.trim().replace(/\s+/g, ' ');
  const hasQuery = trimmedQuery.length >= 2;

  return (
    <div className="space-y-2">
      <div>
        <label htmlFor={inputId} className="block text-sm font-medium text-gray-700 mb-1">
          {label}
        </label>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" aria-hidden="true" />
          <input
            id={inputId}
            type="text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={placeholder}
            autoComplete="off"
            spellCheck={false}
            disabled={disabled}
            className="w-full rounded-lg border border-gray-200 py-2 pl-9 pr-9 text-sm focus:border-green-500 focus:outline-none focus:ring-2 focus:ring-green-500 disabled:bg-gray-50 disabled:text-gray-500"
          />
          {searching && (
            <Loader2 className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-green-600" aria-hidden="true" />
          )}
        </div>
        <p className="mt-1 text-xs text-gray-500">{hint}</p>
      </div>

      {!hasQuery && (
        <p className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-xs text-gray-600">
          Type at least 2 characters of a first name, last name, full name, student ID, or email.
        </p>
      )}

      {searching && (
        <p role="status" className="text-xs text-gray-500">Searching registered students…</p>
      )}

      {error && (
        <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
          {error}
        </p>
      )}

      {!searching && !error && hasQuery && results.length > 0 && (
        <div
          role="listbox"
          aria-label="Matching students"
          className="max-h-80 divide-y divide-gray-100 overflow-y-auto rounded-lg border border-gray-200 bg-white shadow-sm"
        >
          {results.map((student) => {
            const busy = selectingId === student.id;
            const selected = selectedId === student.id;
            const blocked = student.status !== 'ACTIVE';
            return (
              <button
                key={student.id}
                type="button"
                role="option"
                aria-selected={selected}
                onClick={() => onSelect?.(student)}
                disabled={disabled || busy || !!selectingId}
                className={`flex w-full items-start gap-2.5 px-3 py-2.5 text-left transition disabled:cursor-wait disabled:opacity-60 ${
                  selected ? 'bg-green-50' : 'hover:bg-green-50/70'
                }`}
              >
                <UserAvatar user={student} size="sm" />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="text-sm font-semibold text-gray-800">{studentName(student)}</span>
                    <span className={`rounded-full px-2 py-0.5 text-2xs font-bold ring-1 ${
                      blocked
                        ? 'bg-red-50 text-red-700 ring-red-200'
                        : 'bg-green-50 text-green-700 ring-green-200'
                    }`}>
                      {busy ? 'VERIFYING…' : student.status}
                    </span>
                  </span>
                  <span className="mt-0.5 block truncate font-mono text-xs text-gray-600">
                    {student.customer_id || 'No student ID'}
                    {student.email ? ` · ${student.email}` : ''}
                  </span>
                  <span className="mt-0.5 block truncate text-xs text-gray-600">
                    <span className="font-medium text-gray-700">Class / Level:</span> {student.education_label || student.class_name || '—'}
                    {' · '}
                    <span className="font-medium text-gray-700">Combination / Program:</span> {student.combination_label || '—'}
                  </span>
                  <span className="mt-0.5 block text-2xs text-gray-500">
                    {student.active_borrowings} book{student.active_borrowings === 1 ? '' : 's'} borrowed
                    {student.overdue_borrowings > 0 ? ` · ${student.overdue_borrowings} overdue` : ''}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      )}

      {!searching && !error && hasQuery && results.length === 0 && (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          No registered student matches “{trimmedQuery}”. Check the spelling or try a student ID or email.
        </p>
      )}
    </div>
  );
};

export default StudentSearch;
