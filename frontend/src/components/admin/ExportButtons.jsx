import React from 'react';
import { FileDown, Printer } from 'lucide-react';

// Download / Print controls shared by the Reports and Borrowings pages so both
// look and behave identically. Every button is print-hidden: printing happens
// from a dedicated document, so these must never appear on paper.
const btnBase =
  'print:hidden inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition disabled:opacity-60 disabled:cursor-not-allowed shadow-sm';

const styles = {
  excel: 'bg-[#1d6f42] text-white hover:bg-[#175c35]',
  pdf: 'bg-[#b3261e] text-white hover:bg-[#8f1e17]',
  print: 'bg-[#8DC640] text-white hover:bg-[#7ab332]',
};

const Spinner = () => (
  <span className="inline-block w-3 h-3 border-2 border-white/40 border-t-white rounded-full animate-spin" />
);

// Simple wrapper: icon + label + busy state, used for every export action.
const ActionButton = ({ icon: Icon, label, busyLabel, busy, onClick, variant, disabled, title }) => (
  <button
    type="button"
    onClick={onClick}
    disabled={disabled || busy}
    title={title || label}
    className={`${btnBase} ${styles[variant]}`}
  >
    {busy ? <Spinner /> : <Icon className="h-4 w-4" strokeWidth={1.9} aria-hidden="true" />}
    <span>{busy ? (busyLabel || 'Working…') : label}</span>
  </button>
);

// The group shown on both pages: Excel, PDF and Print.
const ExportButtons = ({
  onExcel,
  onPdf,
  onPrint,
  busy,          // 'excel' | 'pdf' | 'print' | null
  disabled,
  excelLabel = 'Excel',
  pdfLabel = 'PDF',
  printLabel = 'Print',
}) => (
  <div className="print:hidden flex flex-wrap items-center gap-2">
    <ActionButton variant="excel" icon={FileDown} label={excelLabel} busyLabel="Preparing…" busy={busy === 'excel'} onClick={onExcel} disabled={disabled} title={`Download as Excel (.xlsx) — ${excelLabel}`} />
    <ActionButton variant="pdf" icon={FileDown} label={pdfLabel} busyLabel="Preparing…" busy={busy === 'pdf'} onClick={onPdf} disabled={disabled} title="Download as PDF" />
    <ActionButton variant="print" icon={Printer} label={printLabel} busyLabel="Opening…" busy={busy === 'print'} onClick={onPrint} disabled={disabled} title="Print this view" />
  </div>
);

export default ExportButtons;