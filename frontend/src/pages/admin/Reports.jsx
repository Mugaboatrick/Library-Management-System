import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import AdminLayout from '../../components/layout/AdminLayout';
import ExportButtons from '../../components/admin/ExportButtons';
import { reportService } from '../../services';
import { useLibraryUpdates } from '../../hooks/useLibraryUpdates';
import { downloadExcel, buildPdf, printDocument, fmtDate, fmtDay } from '../../utils/exportUtils';
import useSectionExport from '../../hooks/useSectionExport';
import { notifications as toast } from '../../utils/notifications';
import { BRAND } from '../../config/branding';
import {
  AlertTriangle, BookCopy, BookOpen, ChartNoAxesCombined, Clock3, Inbox, Package,
  RotateCcw, UsersRound
} from 'lucide-react';

const DATE_PRESETS = [
  { key: 'today', label: 'Today' },
  { key: 'week', label: 'This Week' },
  { key: 'month', label: 'This Month' },
  { key: 'year', label: 'This Year' },
  { key: 'all', label: 'All Time' },
  { key: 'custom', label: 'Custom Range' }
];

const BUCKETS = [
  { key: 'daily', label: 'Daily' },
  { key: 'weekly', label: 'Weekly' },
  { key: 'monthly', label: 'Monthly' },
  { key: 'yearly', label: 'Yearly' }
];

const ACTIVITY_TYPES = [
  { key: 'BORROWED', label: 'Latest Borrowing Records', icon: BookCopy, tone: 'blue' },
  { key: 'RETURNED', label: 'Latest Returning Records', icon: RotateCcw, tone: 'emerald' },
  { key: 'RETIRED', label: 'Latest Retirement Records', icon: Package, tone: 'amber' }
];

// The extra "status" filter means something different per record type: a loan
// status, the condition the book came back in, or why a copy was retired.
const ACTIVITY_STATUS = {
  BORROWED: [
    { value: 'BORROWED', label: 'Currently borrowed' },
    { value: 'OVERDUE', label: 'Overdue' },
    { value: 'RETURNED', label: 'Returned' }
  ],
  RETURNED: [
    { value: 'GOOD', label: 'Returned in good condition' },
    { value: 'DAMAGED', label: 'Returned damaged' },
    { value: 'LOST', label: 'Reported lost' }
  ],
  RETIRED: [
    { value: 'DAMAGED', label: 'Retired — damaged' },
    { value: 'LOST', label: 'Retired — lost' },
    { value: 'DECOMMISSIONED', label: 'Decommissioned' }
  ]
};

const local = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const rangeFor = (preset, customFrom, customTo) => {
  const today = new Date();
  if (preset === 'custom') {
    return { from: customFrom || local(today), to: customTo || local(today) };
  }
  if (preset === 'today') return { from: local(today), to: local(today) };
  if (preset === 'week') {
    const d = new Date(today);
    d.setDate(d.getDate() - 6);
    return { from: local(d), to: local(today) };
  }
  if (preset === 'month') return { from: `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-01`, to: local(today) };
  if (preset === 'year') return { from: `${today.getFullYear()}-01-01`, to: local(today) };
  return { from: '1970-01-01', to: '2100-12-31' };
};

const bucketLabel = (b) => {
  if (/^\d{4}-\d{2}-\d{2}$/.test(b)) {
    return new Date(`${b}T00:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }
  if (/^\d{4}-\d{2}$/.test(b)) {
    return new Date(`${b}-01T00:00:00`).toLocaleDateString(undefined, { month: 'short', year: '2-digit' });
  }
  if (b.includes('W')) return b.slice(b.indexOf('W'));
  return b;
};

const ACTION_BADGE = {
  BORROWED: 'bg-blue-50 text-blue-700 ring-1 ring-blue-100',
  RETURNED: 'bg-green-50 text-green-700 ring-1 ring-green-100',
  RETIRED: 'bg-gray-100 text-gray-600 ring-1 ring-gray-200'
};
const STATUS_BADGE = {
  BORROWED: 'bg-blue-50 text-blue-700 ring-1 ring-blue-100',
  OVERDUE: 'bg-red-50 text-red-700 ring-1 ring-red-100',
  RETURNED: 'bg-green-50 text-green-700 ring-1 ring-green-100',
  REQUESTED: 'bg-amber-50 text-amber-700 ring-1 ring-amber-100',
  REJECTED: 'bg-gray-100 text-gray-500 ring-1 ring-gray-200',
  RETIRED: 'bg-gray-100 text-gray-600 ring-1 ring-gray-200'
};

const KpiCard = ({ icon: Icon, iconTone, label, value, sub }) => (
  <div className="bg-white rounded-xl border border-gray-200 shadow-sm px-4 py-3.5 flex items-center gap-3">
    <div className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${iconTone}`}><Icon className="h-5 w-5" strokeWidth={1.9} aria-hidden="true" /></div>
    <div className="min-w-0">
      <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide truncate">{label}</p>
      <p className="text-2xl font-bold text-gray-900 leading-tight">{value}</p>
      {sub && <p className="text-xs text-gray-500 truncate">{sub}</p>}
    </div>
  </div>
);

const BarRow = ({ rank, label, sub, value, max, tone = 'bg-amber-400', onClick }) => (
  <div className={onClick ? 'rounded-md focus-within:ring-2 focus-within:ring-amber-400' : ''}>
    <div className="flex items-center justify-between text-sm mb-1">
      <span className="flex items-center gap-2 min-w-0">
        {rank != null && (
          <span className={`w-5 h-5 rounded-md flex items-center justify-center text-2xs font-bold shrink-0 ${rank === 1 ? 'bg-amber-100 text-amber-700' : 'bg-gray-100 text-gray-500'}`}>{rank}</span>
        )}
        {onClick ? (
          <button
            type="button"
            onClick={onClick}
            className="font-medium text-left text-gray-800 truncate hover:text-amber-800 hover:underline focus:outline-none"
            title={`View details for ${label}`}
          >
            {label}
          </button>
        ) : (
          <span className="font-medium text-gray-800 truncate" title={label}>{label}</span>
        )}
        {sub && <span className="text-xs text-gray-500 truncate">{sub}</span>}
      </span>
      <span className="font-bold text-gray-800 shrink-0 ml-2">{value}</span>
    </div>
    <div className="h-2.5 bg-gray-100 rounded-full overflow-hidden">
      <div className={`h-full rounded-full ${tone}`} style={{ width: `${Math.max(value > 0 ? 3 : 0, (value / Math.max(max, 1)) * 100)}%` }}></div>
    </div>
  </div>
);

const AdminReports = () => {
  const navigate = useNavigate();
  const [preset, setPreset] = useState('month');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [bucket, setBucket] = useState('daily');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [selectedActivity, setSelectedActivity] = useState('BORROWED');
  const [activitySearch, setActivitySearch] = useState('');
  const [activityStatus, setActivityStatus] = useState('');
  const [exporting, setExporting] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { from, to } = rangeFor(preset, customFrom, customTo);
      const res = await reportService.analytics({ from, to, bucket });
      setData(res.data.data);
    } catch (err) {
      toast.error('Failed to load reports');
    } finally {
      setLoading(false);
    }
  }, [preset, customFrom, customTo, bucket]);

  useEffect(() => { load(); }, [load]);

  // Figures refresh themselves when circulation changes anywhere.
  useLibraryUpdates(load);

  const kpis = data?.kpis;
  const series = data?.series || [];
  const maxSeries = Math.max(1, ...series.flatMap((s) => [s.borrowed, s.returned, s.overdue]));
  const maxBorrowed = Math.max(1, ...(data?.most_borrowed || []).map((b) => Number(b.borrow_count)));
  const maxLevel = Math.max(1, ...(data?.by_level || []).map((l) => Number(l.borrow_count)));
  const presetLabel = DATE_PRESETS.find((p) => p.key === preset)?.label || '';
  const selectedActivityLabel = ACTIVITY_TYPES.find((item) => item.key === selectedActivity)?.label || 'Library Activity';

  // The filters the on-screen table and the export both work from.
  const activityRange = rangeFor(preset, customFrom, customTo);

  const sectionExport = useSectionExport({
    type: selectedActivity,
    from: activityRange.from,
    to: activityRange.to,
    status: activityStatus,
    search: activitySearch,
    label: selectedActivityLabel
  });

  // Same status vocabulary as the export query: loan status, return condition
  // or retirement reason depending on the selected record type.
  const activityStatusValue = (record) => {
    if (selectedActivity === 'BORROWED') return record.status;
    if (selectedActivity === 'RETURNED') return record.return_condition || '';
    return String(record.details || '').split(' ')[0].toUpperCase();
  };

  const activityRecords = (data?.recent_activity || [])
    .filter((record) => record.action === selectedActivity)
    .filter((record) => {
      if (activityStatus && activityStatusValue(record) !== activityStatus) return false;
      const q = activitySearch.trim().toLowerCase();
      if (!q) return true;
      return `${record.title} ${record.student} ${record.customer_id} ${record.copy_code} ${record.details || ''}`
        .toLowerCase()
        .includes(q);
    });

  // ---- Export & print ------------------------------------------------------
  // Built from `data` — the payload for the CURRENT date filter — so an export
  // always matches the figures on screen.

  const range = data?.range || {};
  const exportMeta = () => ([
    { label: 'Date range', value: `${range.from || '—'} to ${range.to || '—'}` },
    { label: 'Period', value: presetLabel },
    { label: 'Grouping', value: bucket },
    { label: 'Generated', value: new Date().toLocaleString() }
  ]);

  const exportSummary = () => ([
    { label: 'Total titles', value: kpis?.total_titles ?? 0 },
    { label: 'Total copies', value: kpis?.total_copies ?? 0 },
    { label: 'E-books', value: kpis?.total_ebooks ?? 0 },
    { label: 'Borrowed', value: kpis?.borrowed ?? 0 },
    { label: 'Returned', value: kpis?.returned ?? 0 },
    { label: 'Overdue', value: kpis?.overdue ?? 0 }
  ]);

  // Sheets mirror the dashboard cards one-for-one.
  const buildSheets = () => {
    const sheets = [];

    sheets.push({
      name: 'Summary',
      rows: exportSummary().map((s) => ({ Metric: s.label, Value: s.value }))
    });

    if (series.length) {
      sheets.push({
        name: 'Circulation',
        rows: series.map((s) => ({
          Period: s.bucket,
          Borrowed: s.borrowed,
          Returned: s.returned,
          'Late returns': s.overdue
        }))
      });
    }

    if ((data?.most_borrowed || []).length) {
      sheets.push({
        name: 'Most Borrowed',
        rows: data.most_borrowed.map((b) => ({
          Title: b.title, Author: b.author || '', Category: b.category || '', Borrows: Number(b.borrow_count)
        }))
      });
    }

    if ((data?.by_level || []).length) {
      sheets.push({
        name: 'By Level',
        rows: data.by_level.map((l) => ({
          Level: l.label || `${l.category} · ${l.level}`,
          Borrows: Number(l.borrow_count)
        }))
      });
    }

    if ((data?.most_active_students || []).length) {
      sheets.push({
        name: 'Active Students',
        rows: data.most_active_students.map((s) => ({
          'First Name': s.first_name,
          'Last Name': s.last_name,
          'Customer ID': s.customer_id,
          Borrows: Number(s.borrow_count)
        }))
      });
    }

    if ((data?.recent_activity || []).length) {
      sheets.push({
        name: 'Recent Activity',
        rows: data.recent_activity.map((a) => ({
          Date: fmtDate(a.ts),
          Action: a.action,
          Book: a.title,
          Borrower: a.student || '',
          'Customer ID': a.customer_id || '',
          'Copy Barcode': a.copy_code || '',
          Details: a.details || '',
          Status: a.status || ''
        }))
      });
    }

    if ((data?.damaged_books || []).length) {
      sheets.push({
        name: 'Damaged Books',
        rows: data.damaged_books.map((d) => ({
          Book: d.title,
          'Copy Barcode': d.copy_code || '',
          'Responsible person': d.responsible || 'Not recorded',
          'Customer ID': d.customer_id || '',
          'Date damaged': fmtDate(d.damaged_at),
          Details: d.details || ''
        }))
      });
    }

    return sheets;
  };

  const runExport = (kind, fn) => {
    if (!data) {
      toast.error('Reports are still loading. Try again in a moment.');
      return;
    }
    setExporting(kind);
    try {
      fn();
      toast.success(kind === 'print' ? 'Print view opened in a new tab.' : 'Report downloaded.');
    } catch (err) {
      if (err?.message === 'POPUP_BLOCKED') {
        toast.error('Allow pop-ups for this site to use Print, or use the PDF download instead.');
      } else {
        toast.error(`Export failed: ${err?.message || 'unknown error'}`);
      }
    } finally {
      setExporting(null);
    }
  };

  const exportExcel = () => runExport('excel', () => {
    const stamp = new Date().toISOString().slice(0, 10);
    downloadExcel(buildSheets(), `hope-haven-reports-${range.from || stamp}-to-${range.to || stamp}.xlsx`);
  });

  const exportPdf = () => runExport('pdf', () => {
    const stamp = new Date().toISOString().slice(0, 10);
    const doc = buildPdf({
      title: 'Library Reports',
      subtitle: `Period: ${presetLabel} (${range.from || '—'} to ${range.to || '—'}) · grouped by ${bucket}`,
      summary: exportSummary(),
      meta: exportMeta(),
      columns: [
        { key: 'ts', header: 'Date', width: 1.4, value: (a) => fmtDate(a.ts) },
        { key: 'action', header: 'Action', width: 0.8, value: (a) => a.action },
        { key: 'title', header: 'Book', width: 2.2, value: (a) => a.title },
        { key: 'student', header: 'Borrower', width: 1.4, value: (a) => a.student || '' },
        { key: 'copy_code', header: 'Copy', width: 1.1, mono: true, value: (a) => a.copy_code || '' },
        { key: 'details', header: 'Details', width: 1.6, value: (a) => a.details || '' }
      ],
      rows: data?.recent_activity || [],
      note: `${BRAND.name} — ${BRAND.description} — Library Reports`,
      landscape: true
    });
    doc.save(`hope-haven-reports-${stamp}.pdf`);
  });

  const printReport = () => runExport('print', () => {
    printDocument({
      title: 'Library Reports',
      meta: exportMeta(),
      summary: exportSummary(),
      columns: [
        { key: 'ts', header: 'Date', width: 1.3, value: (a) => fmtDate(a.ts) },
        { key: 'action', header: 'Action', width: 0.8, value: (a) => a.action },
        { key: 'title', header: 'Book', width: 2.2, value: (a) => a.title },
        { key: 'student', header: 'Borrower', width: 1.3, value: (a) => a.student || '' },
        { key: 'copy_code', header: 'Copy', width: 1.1, mono: true, value: (a) => a.copy_code || '' },
        { key: 'details', header: 'Details', width: 1.6, value: (a) => a.details || '' }
      ],
      rows: data?.recent_activity || [],
      note: `${BRAND.name} — ${BRAND.description} — Library Reports`,
      landscape: true
    });
  });

  return (
    <AdminLayout>
      {/* Header + global date filter */}
      <div className="flex flex-wrap justify-between items-center gap-3 mb-6">
        <div>
          <h1 className="text-3xl sm:text-4xl font-bold text-[#3f6115]">Reports</h1>
          <p className="text-gray-500 text-base mt-1">Library performance and activity overview</p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          {/* Export & print — exports the figures for the selected date filter */}
          <div className="print:hidden">
            <span className="block text-xs font-semibold text-gray-500 mb-1">Export</span>
            <ExportButtons
              onExcel={exportExcel}
              onPdf={exportPdf}
              onPrint={printReport}
              busy={exporting}
              disabled={!data}
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1">Date Filter</label>
            <select
              value={preset}
              onChange={(e) => setPreset(e.target.value)}
              className="px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white focus:ring-2 focus:ring-primary-500 focus:outline-none"
            >
              {DATE_PRESETS.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
            </select>
          </div>
          {preset === 'custom' && (
            <>
              <div>
                <label className="block text-xs font-semibold text-gray-500 mb-1">From</label>
                <input type="date" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} className="px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-primary-500 focus:outline-none" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-500 mb-1">To</label>
                <input type="date" value={customTo} onChange={(e) => setCustomTo(e.target.value)} className="px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-primary-500 focus:outline-none" />
              </div>
            </>
          )}
        </div>
      </div>

      {/* KPI cards */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 mb-6">
        <KpiCard
          icon={BookOpen} iconTone="bg-amber-100"
          label="Total Books"
          value={kpis ? kpis.total_titles + kpis.total_ebooks : '…'}
          sub={kpis ? `${kpis.total_copies} hard copies · ${kpis.total_ebooks} e-books` : ''}
        />
        <KpiCard
          icon={BookCopy} iconTone="bg-blue-100"
          label="Borrowed"
          value={kpis ? kpis.borrowed : '…'}
          sub={preset === 'all' ? 'all time' : `in ${presetLabel.toLowerCase()}`}
        />
        <KpiCard
          icon={Inbox} iconTone="bg-emerald-100"
          label="Returned"
          value={kpis ? kpis.returned : '…'}
          sub={preset === 'all' ? 'all time' : `in ${presetLabel.toLowerCase()}`}
        />
        <KpiCard
          icon={Clock3} iconTone="bg-red-100"
          label="Overdue"
          value={kpis ? kpis.overdue : '…'}
          sub="out right now"
        />
        <KpiCard
          icon={AlertTriangle} iconTone="bg-rose-100"
          label="Damaged Books"
          value={data ? data.damaged_books?.length ?? 0 : '…'}
          sub="damaged in this period"
        />
      </div>

      {loading && !data ? (
        <div className="text-center py-12 text-gray-500">Loading reports...</div>
      ) : (
        <>
          {/* Main chart — Book Circulation Overview (full width, right under the KPIs) */}
          <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden mb-6">
            <div className="px-5 py-4 border-b border-gray-100 flex flex-wrap items-center gap-3">
              <div className="flex-1 min-w-0">
                <h2 className="flex items-center gap-2 font-bold text-gray-800"><ChartNoAxesCombined className="h-5 w-5" aria-hidden="true" />Book Circulation Overview</h2>
                <p className="text-xs text-gray-500 mt-0.5">Borrowed, returned and late returns over the selected period</p>
              </div>
              <div className="flex gap-1 bg-gray-100 rounded-lg p-1">
                {BUCKETS.map((b) => (
                  <button
                    key={b.key}
                    onClick={() => setBucket(b.key)}
                    className={`px-3 py-1 rounded-md text-xs font-semibold transition ${
                      bucket === b.key ? 'bg-white text-gray-800 shadow-sm' : 'text-gray-500 hover:text-gray-700'
                    }`}
                  >
                    {b.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="px-5 py-4">
              <div className="flex items-center gap-4 mb-3 text-xs text-gray-500">
                <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm bg-emerald-500"></span>Borrowed</span>
                <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm bg-sky-500"></span>Returned</span>
                <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm bg-red-400"></span>Late returns</span>
              </div>
              {series.length === 0 ? (
                <p className="text-center py-14 text-gray-500 text-sm">No circulation activity in this period.</p>
              ) : (
                <div className="flex items-end gap-[3px] h-56 overflow-x-auto">
                  {series.map((s) => (
                    <div key={s.bucket} className="flex flex-col items-center justify-end flex-1 min-w-[34px] h-56">
                      <div className="flex items-end gap-[2px] h-full">
                        <div
                          title={`${bucketLabel(s.bucket)} — Borrowed: ${s.borrowed}`}
                          className="w-2.5 bg-emerald-500 rounded-t transition-all"
                          style={{ height: `${(s.borrowed / maxSeries) * 100}%`, minHeight: s.borrowed > 0 ? '3px' : 0 }}
                        ></div>
                        <div
                          title={`${bucketLabel(s.bucket)} — Returned: ${s.returned}`}
                          className="w-2.5 bg-sky-500 rounded-t transition-all"
                          style={{ height: `${(s.returned / maxSeries) * 100}%`, minHeight: s.returned > 0 ? '3px' : 0 }}
                        ></div>
                        <div
                          title={`${bucketLabel(s.bucket)} — Late returns: ${s.overdue}`}
                          className="w-2.5 bg-red-400 rounded-t transition-all"
                          style={{ height: `${(s.overdue / maxSeries) * 100}%`, minHeight: s.overdue > 0 ? '3px' : 0 }}
                        ></div>
                      </div>
                      <span className="text-2xs text-gray-500 mt-1 whitespace-nowrap">{bucketLabel(s.bucket)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Detailed analytics */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-6 items-start">
            {/* Most borrowed books */}
            <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
              <div className="px-5 py-4 border-b border-gray-100">
                <h2 className="flex items-center gap-2 font-bold text-gray-800"><BookOpen className="h-5 w-5" aria-hidden="true" />Most Borrowed Books</h2>
                <p className="text-xs text-gray-500 mt-0.5">Highest borrowing frequency in the period</p>
              </div>
              <div className="p-5 space-y-4">
                {(data?.most_borrowed || []).length === 0 ? (
                  <p className="text-center py-8 text-gray-500 text-sm">No borrows in this period.</p>
                ) : (
                  data.most_borrowed.map((b, i) => (
                    <BarRow
                      key={b.id}
                      rank={i + 1}
                      label={b.title}
                      sub={[
                        b.author ? `Author: ${b.author}` : null,
                        `Category: ${b.category || 'Uncategorized'}`
                      ].filter(Boolean).join(' · ')}
                      value={Number(b.borrow_count)}
                      max={maxBorrowed}
                      onClick={() => navigate('/admin/books', { state: { openBookId: b.id } })}
                    />
                  ))
                )}
              </div>
            </div>

            {/* Borrowing by level + most active students */}
            <div className="space-y-6">
              <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
                <div className="px-5 py-4 border-b border-gray-100">
                  <h2 className="flex items-center gap-2 font-bold text-gray-800"><UsersRound className="h-5 w-5" aria-hidden="true" />Borrowing by Level</h2>
                  <p className="text-xs text-gray-500 mt-0.5">Activity by student class level</p>
                </div>
                <div className="p-5 space-y-4">
                  {(data?.by_level || []).length === 0 ? (
                    <p className="text-center py-8 text-gray-500 text-sm">No level data in this period.</p>
                  ) : (
                    data.by_level.map((l) => (
                      <BarRow
                        key={`${l.category}-${l.level}`}
                        label={l.label || `${l.category} · ${l.level}`}
                        value={Number(l.borrow_count)}
                        max={maxLevel}
                        tone="bg-indigo-400"
                      />
                    ))
                  )}
                </div>
              </div>

              <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
                <div className="px-5 py-4 border-b border-gray-100">
                  <h2 className="flex items-center gap-2 font-bold text-gray-800"><UsersRound className="h-5 w-5" aria-hidden="true" />Most Active Students</h2>
                  <p className="text-xs text-gray-500 mt-0.5">Members with the most borrows in the period</p>
                </div>
                <div className="divide-y divide-gray-100">
                  {(data?.most_active_students || []).length === 0 ? (
                    <p className="text-center py-8 text-gray-500 text-sm">No student activity in this period.</p>
                  ) : (
                    data.most_active_students.map((s, i) => (
                      <div key={s.id} className="px-5 py-2.5 flex items-center gap-3">
                        <span className={`w-5 h-5 rounded-md flex items-center justify-center text-2xs font-bold shrink-0 ${i === 0 ? 'bg-amber-100 text-amber-700' : 'bg-gray-100 text-gray-500'}`}>{i + 1}</span>
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-medium text-gray-800 truncate">{s.first_name} {s.last_name}</p>
                          <p className="text-xs text-gray-500 font-mono truncate">{s.customer_id}</p>
                        </div>
                        <span className="text-sm font-bold text-gray-800 shrink-0">{s.borrow_count}</span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Recent library activity */}
          <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
            <div className="px-5 py-4 border-b border-gray-100">
              <h2 className="flex items-center gap-2 font-bold text-gray-800"><Clock3 className="h-5 w-5" aria-hidden="true" />Recent Library Activity</h2>
              <p className="text-xs text-gray-500 mt-0.5">Choose a record type to review the latest activity in {presetLabel.toLowerCase()}.</p>
            </div>
            <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-3">
              {ACTIVITY_TYPES.map((type) => {
                const count = (data?.recent_activity || []).filter((item) => item.action === type.key).length;
                const active = selectedActivity === type.key;
                const tones = {
                  blue: active ? 'border-blue-400 bg-blue-50 ring-2 ring-blue-100' : 'border-gray-200 hover:border-blue-200',
                  emerald: active ? 'border-emerald-400 bg-emerald-50 ring-2 ring-emerald-100' : 'border-gray-200 hover:border-emerald-200',
                  amber: active ? 'border-amber-400 bg-amber-50 ring-2 ring-amber-100' : 'border-gray-200 hover:border-amber-200'
                };
                return (
                  <button
                    key={type.key}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setSelectedActivity(type.key);
                      // The status vocabulary changes with the record type.
                      setActivityStatus('');
                    }}
                    className={`rounded-xl border p-4 text-left shadow-sm transition hover:-translate-y-0.5 hover:shadow ${tones[type.tone]}`}
                  >
                    <span className="flex items-center justify-between gap-3">
                      <type.icon className="h-6 w-6" strokeWidth={1.9} aria-hidden="true" />
                      <span className="rounded-full bg-white px-2.5 py-1 text-xs font-bold text-gray-700 shadow-sm">{count}</span>
                    </span>
                    <span className="mt-3 block text-sm font-semibold text-gray-800">{type.label}</span>
                    <span className="mt-1 block text-xs text-gray-500">For {presetLabel.toLowerCase()}</span>
                  </button>
                );
              })}
            </div>
            <div className="border-y border-gray-100 bg-gray-50/70 px-5 py-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-gray-800">{selectedActivityLabel}</h3>
                  <span className="text-xs text-gray-500">
                    {activityRecords.length} latest record{activityRecords.length === 1 ? '' : 's'} shown · {presetLabel}
                  </span>
                </div>

                {/* Download & print for this section only — top right of its header */}
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <input
                    type="search"
                    value={activitySearch}
                    onChange={(e) => setActivitySearch(e.target.value)}
                    placeholder="Search this section..."
                    aria-label={`Search ${selectedActivityLabel}`}
                    className="print:hidden w-44 px-3 py-2 text-xs border border-gray-300 rounded-lg bg-white focus:ring-2 focus:ring-primary-500 focus:outline-none"
                  />
                  <select
                    value={activityStatus}
                    onChange={(e) => setActivityStatus(e.target.value)}
                    aria-label={`Filter ${selectedActivityLabel}`}
                    className="print:hidden px-3 py-2 text-xs border border-gray-300 rounded-lg bg-white focus:ring-2 focus:ring-primary-500 focus:outline-none"
                  >
                    <option value="">
                      {selectedActivity === 'BORROWED' ? 'All statuses' : selectedActivity === 'RETURNED' ? 'All conditions' : 'All reasons'}
                    </option>
                    {ACTIVITY_STATUS[selectedActivity].map((opt) => (
                      <option key={opt.value} value={opt.value}>{opt.label}</option>
                    ))}
                  </select>
                  <ExportButtons
                    onExcel={sectionExport.excel}
                    onPdf={sectionExport.pdf}
                    onPrint={sectionExport.print}
                    busy={sectionExport.busy}
                    excelLabel="Download Excel"
                    pdfLabel="Download PDF"
                    printLabel="Print"
                  />
                </div>
              </div>
            </div>
            <div className="table-wrap">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-gray-50/80 border-b border-gray-100">
                    <th className="text-left px-5 py-3 text-xs font-semibold uppercase tracking-wide text-gray-500">Borrower / recorded by</th>
                    <th className="text-left px-4 py-3 text-xs font-semibold uppercase tracking-wide text-gray-500">Book</th>
                    <th className="text-left px-4 py-3 text-xs font-semibold uppercase tracking-wide text-gray-500">Copy / details</th>
                    <th className="text-left px-5 py-3 text-xs font-semibold uppercase tracking-wide text-gray-500">Transaction date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {activityRecords.map((a, i) => (
                    <tr key={`${a.action}-${a.ts}-${a.copy_code || i}`} className="hover:bg-gray-50/60 transition">
                      <td className="px-5 py-2.5">
                        {a.student ? (
                          <>
                            <span className="font-medium text-gray-800">{a.student}</span>
                            {a.customer_id && <span className="block text-xs text-gray-500 font-mono">{a.customer_id}</span>}
                          </>
                        ) : <span className="text-gray-500">—</span>}
                      </td>
                      <td className="px-4 py-2.5">
                        <span className="font-medium text-gray-800">{a.title}</span>
                        <span className="mt-0.5 block text-xs text-gray-500">{a.action}</span>
                      </td>
                      <td className="px-4 py-2.5 text-xs text-gray-600">
                        {a.copy_code && <span className="block font-mono">{a.copy_code}</span>}
                        {a.details && <span className="block text-gray-500">{a.details}</span>}
                        {!a.copy_code && !a.details && <span className="text-gray-500">—</span>}
                      </td>
                      <td className="px-5 py-2.5 text-xs text-gray-600 whitespace-nowrap">
                        {new Date(a.ts).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
                      </td>
                    </tr>
                  ))}
                  {activityRecords.length === 0 && (
                    <tr><td colSpan="4" className="text-center py-10 text-gray-500">No {selectedActivityLabel.toLowerCase()} for this reporting period.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </AdminLayout>
  );
};

export default AdminReports;
