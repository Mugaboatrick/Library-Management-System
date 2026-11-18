import React from 'react';

// Shown inside the persistent shell while a route's code chunk or first data
// request is still loading. It mirrors the page header + card rhythm so the
// transition does not flash a blank screen or shift the layout.
const PageSkeleton = ({ rows = 4 }) => (
  <div className="w-full px-4 pb-8 pt-2 sm:px-6 lg:px-8" aria-busy="true" aria-live="polite">
    <div className="animate-pulse">
      <div className="h-3 w-24 rounded bg-slate-200 dark:bg-slate-700" />
      <div className="mt-3 h-7 w-64 max-w-full rounded bg-slate-200 dark:bg-slate-700" />
      <div className="mt-2 h-3 w-96 max-w-full rounded bg-slate-100 dark:bg-slate-800" />
      <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="h-20 rounded-xl border border-slate-100 bg-slate-50 dark:border-slate-800 dark:bg-slate-900" />
        ))}
      </div>
      <div className="mt-4 rounded-xl border border-slate-100 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="flex items-center gap-4 border-b border-slate-50 py-3 last:border-0 dark:border-slate-800">
            <div className="h-9 w-9 shrink-0 rounded-full bg-slate-100 dark:bg-slate-800" />
            <div className="h-3 flex-1 rounded bg-slate-100 dark:bg-slate-800" />
            <div className="h-3 w-24 rounded bg-slate-100 dark:bg-slate-800" />
          </div>
        ))}
      </div>
    </div>
    <span className="sr-only">Loading page…</span>
  </div>
);

export default PageSkeleton;
