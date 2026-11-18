import { useCallback, useState } from 'react';
import { notifications as toast } from '../utils/notifications';
import { reportService } from '../services';
import { downloadExcel, buildPdf, printDocument } from '../utils/exportUtils';
import { sectionOf } from '../utils/sectionExports';
import { BRAND } from '../config/branding';

const stampOf = () => new Date().toISOString().slice(0, 10);

// Everything one section export needs, assembled from a single API response.
const compose = (key, payload, filters) => {
  const section = sectionOf(key);
  const rows = payload.rows || [];
  const range = payload.range || {};
  const truncated = payload.truncated
    ? `Showing the first ${payload.exported} of ${payload.total_matching} matching records.`
    : null;

  const ctx = { shown: rows.length, range };
  const summary = section.summary(payload.totals || {}, ctx);

  const meta = [
    { label: 'Date range', value: `${range.from || '—'} to ${range.to || '—'}` },
    { label: 'Filters', value: [
      filters.search ? `search “${filters.search}”` : null,
      filters.status ? `status ${filters.status}` : null
    ].filter(Boolean).join(' · ') || 'None' },
    { label: 'Records in export', value: `${rows.length} of ${payload.total_matching ?? rows.length} matching` }
  ];

  return { section, rows, summary, meta, range, truncated, totals: payload.totals || {} };
};

/**
 * Download / Print for one dashboard section.
 *
 * Records come from the server on demand rather than from whatever rows the
 * dashboard happens to hold, so an export always contains every record that
 * matches the active filters — not just the visible ones. The request is a
 * plain GET: exporting can never change a fine, a payment or a loan.
 */
const useSectionExport = ({ type, from, to, status, search, label }) => {
  const [busy, setBusy] = useState(null);

  const fetchPayload = useCallback(async () => {
    const res = await reportService.sectionRecords({
      type,
      from,
      to,
      status: status || undefined,
      search: search || undefined
    });
    return compose(type, res.data.data || {}, { search, status });
  }, [type, from, to, status, search]);

  const run = useCallback(async (kind, action) => {
    setBusy(kind);
    try {
      const built = await fetchPayload();

      if (built.rows.length === 0) {
        toast.error('No records match the current filters — nothing to export.');
        return;
      }

      await action(built);

      if (built.truncated) {
        toast.warn(built.truncated);
      } else {
        toast.success(
          kind === 'print'
            ? 'Print view opened in a new tab.'
            : `${label || built.section.title} downloaded — ${built.rows.length} record${built.rows.length === 1 ? '' : 's'}.`
        );
      }
    } catch (err) {
      if (err?.message === 'POPUP_BLOCKED') {
        toast.error('Allow pop-ups for this site to use Print, or use the PDF download instead.');
      } else {
        toast.error(`Export failed: ${err?.response?.data?.message || err?.message || 'unknown error'}`);
      }
    } finally {
      setBusy(null);
    }
  }, [fetchPayload, label]);

  const excel = useCallback(() => run('excel', (built) => {
    const { section, rows, summary, meta, range } = built;

    // Flatten through the very same column definitions the PDF and the print
    // document use, so the three outputs can never disagree on a value.
    const flat = rows.map((row) => section.columns.reduce((acc, c) => {
      const v = c.value ? c.value(row) : row[c.key];
      acc[c.header] = v === null || v === undefined ? '' : v;
      return acc;
    }, {}));

    downloadExcel(
      [
        {
          name: 'Summary',
          rows: [
            { Field: 'Section', Value: section.title },
            { Field: 'Generated', Value: new Date().toLocaleString() },
            ...meta.map((m) => ({ Field: m.label, Value: m.value })),
            { Field: '', Value: '' },
            ...summary.map((s) => ({ Field: s.label, Value: s.value }))
          ]
        },
        { name: section.sheetName, rows: flat }
      ],
      `hope-haven-${section.fileStem}-${range.from || stampOf()}-to-${range.to || stampOf()}.xlsx`
    );
  }), [run]);

  const pdf = useCallback(() => run('pdf', (built) => {
    const { section, rows, summary, meta } = built;
    const doc = buildPdf({
      title: section.title,
      subtitle: `Generated ${new Date().toLocaleString()}`,
      meta,
      summary,
      columns: section.columns,
      rows,
      note: `${BRAND.name} — ${BRAND.description}`,
      landscape: section.landscape
    });
    doc.save(`hope-haven-${section.fileStem}-${stampOf()}.pdf`);
  }), [run]);

  const print = useCallback(() => run('print', (built) => {
    const { section, rows, summary, meta, truncated } = built;
    printDocument({
      title: section.title,
      meta,
      summary,
      columns: section.columns,
      rows,
      note: truncated || `${BRAND.name} — ${BRAND.description}`,
      landscape: section.landscape
    });
  }), [run]);

  return { excel, pdf, print, busy };
};

export default useSectionExport;