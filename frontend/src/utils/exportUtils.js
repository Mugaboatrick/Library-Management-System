// Export and print helpers shared by the Reports and Borrowings pages.
//
// Every helper takes the rows the page is currently showing, so an export can
// never disagree with what is on screen: the caller's filters are already
// applied to the data it passes in.
//
// Libraries: jspdf (already a project dependency) for PDF, SheetJS "xlsx" for
// Excel. No new runtime dependencies beyond those two.

import { jsPDF } from 'jspdf';
import * as XLSX from 'xlsx';
import { BRAND } from '../config/branding';

export const BRAND_GREEN = [141, 198, 64]; // #8DC640
const BRAND_DARK = [45, 67, 14];           // #2D430E
const INK = [30, 41, 59];                  // slate-800
const MUTED = [100, 116, 139];              // slate-500
const BORDER = [226, 232, 240];

// A4 portrait in millimetres, with the margins the layouts are built for.
const A4 = { w: 210, h: 297, margin: 14 };

const fmtDate = (v) => {
  if (!v) return '';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return String(v);
  return d.toLocaleString(undefined, {
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false
  });
};

const fmtDay = (v) => {
  if (!v) return '';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return String(v);
  return d.toLocaleDateString(undefined, { year: 'numeric', month: '2-digit', day: '2-digit' });
};

// Strip characters that break a CSV cell, and neutralise spreadsheet formula
// injection (a value starting = + - @ is executed by Excel on open).
const csvCell = (v) => {
  if (v === null || v === undefined) return '';
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
};

/* ------------------------------------------------------------------ Excel -- */

/**
 * Build a multi-sheet workbook and hand it to the browser as a download.
 *
 * @param {Array<{name:string, rows:Array<object>, columns?:Array<{header:string,key:string,width?:number}>}>} sheets
 */
export function downloadExcel(sheets, fileName) {
  const wb = XLSX.utils.book_new();

  sheets.forEach((sheet) => {
    const rows = sheet.rows || [];
    const columns = sheet.columns
      || Object.keys(rows[0] || {}).map((key) => ({ header: key, key }));

    const aoa = [
      columns.map((c) => c.header),
      ...rows.map((row) => columns.map((c) => {
        const v = row[c.key];
        return v === null || v === undefined ? '' : v;
      })),
    ];

    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!cols'] = columns.map((c) => ({ wch: c.width || Math.max(12, c.header.length + 2) }));
    // Freeze the header row so long sheets stay readable while scrolling.
    ws['!freeze'] = { xSplit: 0, ySplit: 1 };
    XLSX.utils.book_append_sheet(wb, ws, sheet.name.slice(0, 31) || 'Sheet1');
  });

  XLSX.writeFile(wb, fileName.endsWith('.xlsx') ? fileName : `${fileName}.xlsx`);
}

/* -------------------------------------------------------------------- PDF -- */

/** Shared page furniture: green header band, title, generation line. */
function paintHeader(doc, meta) {
  // Landscape pages are wider than A4 portrait, so the band must span
  // whatever width this document actually has.
  const pageW = doc.internal.pageSize.getWidth();

  doc.setFillColor(...BRAND_GREEN);
  doc.rect(0, 0, pageW, 26, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text(BRAND.name, A4.margin, 11);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(11);
  doc.text(meta.title, A4.margin, 17.5);

  doc.setFontSize(8);
  doc.text(meta.subtitle || '', A4.margin, 22.5);

  let y = 26 + 8;

  // Filter / range lines, the same ones the print document shows.
  const lines = (meta.meta || []).filter((m) => m && m.value !== undefined && m.value !== null && m.value !== '');
  if (lines.length) {
    doc.setTextColor(...MUTED);
    doc.setFontSize(7.5);
    lines.forEach((m, i) => {
      doc.text(`${String(m.label).toUpperCase()}: ${m.value}`, A4.margin, y + i * 3.6);
    });
    y += lines.length * 3.6 + 3;
  }

  return y; // content start Y
}

/** Footer with page numbers, drawn on every page. */
function paintFooters(doc, note) {
  const pages = doc.getNumberOfPages();
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  for (let p = 1; p <= pages; p += 1) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(...MUTED);
    if (note) doc.text(note, A4.margin, pageH - 8);
    doc.text(`Page ${p} of ${pages}`, pageW - A4.margin, pageH - 8, { align: 'right' });
  }
}

/** Small key/value grid, used for the summary statistics block. */
function paintSummary(doc, items, startY) {
  if (!items || items.length === 0) return startY;
  const cols = 3;
  const pageW = doc.internal.pageSize.getWidth();
  const cellW = (pageW - A4.margin * 2) / cols;
  const cellH = 15;
  const rows = Math.ceil(items.length / cols);

  items.forEach((item, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = A4.margin + col * cellW;
    const y = startY + row * cellH;

    doc.setDrawColor(...BORDER);
    doc.setFillColor(250, 250, 250);
    doc.roundedRect(x + 1, y + 1, cellW - 3, cellH - 3, 1.5, 1.5, 'FD');

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(...MUTED);
    doc.text(String(item.label).toUpperCase(), x + 4, y + 6.5);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(...INK);
    doc.text(String(item.value), x + 4, y + 13);
  });

  return startY + rows * cellH + 6;
}

/**
 * Render a titled table to PDF with repeating headers on every page.
 *
 * @returns {jsPDF}
 */
export function buildPdf({ title, subtitle, meta, summary, columns, rows, note, landscape }) {
  const doc = landscape ? new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' }) : new jsPDF({ unit: 'mm', format: 'a4' });

  // A landscape sheet fits many more columns; widen the usable area to match.
  const width = doc.internal.pageSize.getWidth();
  const usable = width - A4.margin * 2;

  let y = paintHeader(doc, { title, subtitle, meta });

  y = paintSummary(doc, summary, y);

  // ---- table ----
  const header = columns.map((c) => String(c.header));
  const body = rows.map((row, rIdx) => columns.map((c) => {
    const raw = c.value ? c.value(row, rIdx) : row[c.key];
    return raw === null || raw === undefined ? '' : String(raw);
  }));

  // Column widths: honour a per-column hint, otherwise share the space.
  const widths = columns.map((c) => (c.width ? c.width : usable / columns.length));
  const totalW = widths.reduce((a, b) => a + b, 0);
  const scale = usable / totalW;
  const finalWidths = widths.map((w) => w * scale);

  const drawHeader = () => {
    doc.setFillColor(...BRAND_GREEN);
    doc.rect(A4.margin, y, usable, 8, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(255, 255, 255);
    let x = A4.margin + 1.5;
    header.forEach((h, i) => {
      doc.text(h, x, y + 5.2, { maxWidth: finalWidths[i] - 2.5 });
      x += finalWidths[i];
    });
    y += 8;
  };

  drawHeader();

  // Scale the bottom limit to the actual page orientation: A4.h is portrait,
  // so a landscape sheet would use the wrong (much taller) limit and let rows
  // run off the bottom of the page instead of starting a new one.
  const pageHeight = doc.internal.pageSize.getHeight();
  const bottomLimit = pageHeight - 14;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);

  body.forEach((cells, rowIdx) => {
    // A cell can wrap, so measure before deciding whether the row still fits.
    const wrapped = cells.map((value, i) => doc.splitTextToSize(value, finalWidths[i] - 2.5));
    const lineCount = Math.max(1, ...wrapped.map((w) => w.length));
    const rowH = Math.max(7, lineCount * 3.6 + 2.4);

    if (y + rowH > bottomLimit) {
      doc.addPage();
      y = 20; // a fresh page needs a little breathing room at the top
      drawHeader();
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
    }

    if (rowIdx % 2 === 1) {
      doc.setFillColor(248, 250, 248);
      doc.rect(A4.margin, y, usable, rowH, 'F');
    }

    doc.setDrawColor(...BORDER);
    doc.setLineWidth(0.1);
    doc.line(A4.margin, y + rowH, A4.margin + usable, y + rowH);

    doc.setTextColor(...INK);
    let x = A4.margin + 1.5;
    wrapped.forEach((lines, i) => {
      doc.text(lines, x, y + 4.6);
      x += finalWidths[i];
    });

    y += rowH;
  });

  if (body.length === 0) {
    doc.setFont('helvetica', 'italic');
    doc.setTextColor(...MUTED);
    doc.text('No records match the current filters.', A4.margin, y + 6);
  }

  paintFooters(doc, note);
  return doc;
}

/* ------------------------------------------------------------------ Print -- */

const PRINT_CSS = `
  @page { size: A4 ${'{portrait}'}; margin: 14mm 12mm; }
  * { box-sizing: border-box; }
  body {
    margin: 0; padding: 0; color: #1e293b; background: #fff;
    font-family: Inter, "Segoe UI", Arial, Helvetica, sans-serif;
    font-size: 11px; -webkit-print-color-adjust: exact; print-color-adjust: exact;
  }
  .hh-header { border-bottom: 3px solid #8DC640; padding-bottom: 8px; margin-bottom: 14px; }
  .hh-brand { font-size: 18px; font-weight: 800; color: #2D430E; letter-spacing: -0.2px; }
  .hh-title { font-size: 13px; font-weight: 700; color: #334155; margin-top: 2px; }
  .hh-meta { font-size: 9.5px; color: #64748b; margin-top: 5px; }
  .hh-meta span { margin-right: 12px; white-space: nowrap; }
  h2 { font-size: 11px; font-weight: 700; color: #2D430E; margin: 14px 0 6px;
       text-transform: uppercase; letter-spacing: 0.6px; }
  .hh-summary { width: 100%; border-collapse: collapse; margin-bottom: 10px; }
  .hh-summary td { border: 1px solid #e2e8f0; padding: 5px 7px; width: 33.33%; vertical-align: top; }
  .hh-summary .lbl { font-size: 8px; text-transform: uppercase; letter-spacing: 0.4px; color: #64748b; }
  .hh-summary .val { font-size: 15px; font-weight: 800; color: #1e293b; margin-top: 2px; }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; }  /* honor per-column widths */
  thead { display: table-header-group; }  /* repeat headers on every page */
  tr { page-break-inside: avoid; }
  th { background: #8DC640; color: #fff; font-size: 9px; font-weight: 700;
       text-transform: uppercase; letter-spacing: 0.3px;
       padding: 5px 6px; text-align: left; border: 1px solid #8DC640; }
  td { padding: 4px 6px; border: 1px solid #e2e8f0; font-size: 9.5px; vertical-align: top; word-break: normal; overflow-wrap: break-word; }
  tbody tr:nth-child(even) td { background: #f7faf7; }
  .num { text-align: right; font-variant-numeric: tabular-nums; }
  .mono { font-family: ui-monospace, "SFMono-Regular", Consolas, monospace; font-size: 9px; }
  .muted { color: #94a3b8; }
  .hh-empty { padding: 18px; text-align: center; color: #64748b; font-style: italic;
              border: 1px dashed #cbd5e1; }
  .hh-footer { margin-top: 12px; padding-top: 6px; border-top: 1px solid #e2e8f0;
               font-size: 8px; color: #94a3b8; display: flex; justify-content: space-between; }
`;

const esc = (v) => String(v === null || v === undefined ? '' : v)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * Open a clean, print-ready document in a new window and trigger the browser
 * print dialog.
 *
 * The document is built from scratch, so the sidebar, navbar, filter controls
 * and buttons never reach the page — they simply are not in it.
 */
export function printDocument({ title, subtitle, meta, summary, columns, rows, note, landscape, targetWindow }) {
  const orientation = landscape ? 'landscape' : 'portrait';

  const summaryRows = [];
  if (summary && summary.length) {
    const perRow = 3;
    for (let i = 0; i < summary.length; i += perRow) {
      summaryRows.push(summary.slice(i, i + perRow));
    }
  }
  const summaryHtml = summaryRows.length
    ? `<h2>Summary</h2><table class="hh-summary"><tbody>${summaryRows.map((group) =>
        `<tr>${group.map((s) => `<td><div class="lbl">${esc(s.label)}</div><div class="val">${esc(s.value)}</div></td>`).join('')}</tr>`).join('')}</tbody></table>`
    : '';

  // Use the same relative column widths for Print that the PDF generator uses,
  // so the two outputs share one logical table layout instead of the user
  // agent auto-sizing each table independently.
  const widthTotal = columns.reduce((sum, c) => sum + (c.width ? c.width : 1), 0) || 1;
  const headHtml = columns.map((c) => {
    const pct = ((c.width ? c.width : 1) / widthTotal * 100).toFixed(2);
    const styles = [`width: ${pct}%`];
    if (c.align === 'right') styles.push('text-align: right');
    return `<th style="${styles.join('; ')}">${esc(c.header)}</th>`;
  }).join('');

  const bodyHtml = rows.length
    ? rows.map((row, rIdx) => `<tr>${columns.map((c) => {
        const raw = c.value ? c.value(row, rIdx) : row[c.key];
        const text = raw === null || raw === undefined ? '' : String(raw);
        const cls = [c.align === 'right' ? 'num' : '', c.mono ? 'mono' : '', !text ? 'muted' : ''].filter(Boolean).join(' ');
        return `<td${cls ? ` class="${cls}"` : ''}>${esc(text)}</td>`;
      }).join('')}</tr>`).join('')
    : `<tr><td colspan="${columns.length}"><div class="hh-empty">No records match the current filters.</div></td></tr>`;

  const metaHtml = (meta || [])
    .filter((m) => m && m.value !== undefined && m.value !== null && m.value !== '')
    .map((m) => `<span><strong>${esc(m.label)}:</strong> ${esc(m.value)}</span>`)
    .join('');

  const html = `<!DOCTYPE html><html><head><meta charset="utf-8">
<title>${esc(title)} — ${esc(BRAND.name)}</title>
<style>${PRINT_CSS.replace('{portrait}', orientation)}</style></head><body>
<div class="hh-header">
  <div class="hh-brand">${esc(BRAND.name)}</div>
  <div class="hh-title">${esc(title)}</div>
  <div class="hh-meta">
    ${metaHtml}
    <span><strong>Generated:</strong> ${esc(new Date().toLocaleString())}</span>
  </div>
</div>
${summaryHtml}
${rows.length ? `<table><thead><tr>${headHtml}</tr></thead><tbody>${bodyHtml}</tbody></table>` : ''}
<div class="hh-footer">
  <span>${esc(note || `${BRAND.name} — ${BRAND.description}`)}</span>
  <span>${rows.length} record${rows.length === 1 ? '' : 's'}</span>
</div>
</body></html>`;

  const win = targetWindow || window.open('', '_blank', 'width=980,height=760');
  if (!win) {
    // Pop-up blocked: tell the caller so it can surface a real message rather
    // than silently doing nothing.
    throw new Error('POPUP_BLOCKED');
  }
  win.document.open();
  win.document.write(html);
  win.document.close();
  win.focus();

  // Wait for layout (fonts/tables) before handing over to the print dialog.
  const start = () => {
    if (win.document.readyState === 'complete') {
      setTimeout(() => win.print(), 250);
    } else {
      win.addEventListener('load', () => setTimeout(() => win.print(), 250), { once: true });
    }
  };
  if (win.document.readyState === 'complete') start();
  else win.addEventListener('load', start, { once: true });
}

export { fmtDate, fmtDay, csvCell };