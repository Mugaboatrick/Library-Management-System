import React from 'react';
import { Download, Printer } from 'lucide-react';
import { notifications as toast } from '../../utils/notifications';
import { downloadBarcodeLabels, printBarcodeLabels } from '../../utils/barcode';

// Shared Code 128 label card used by Book Details and the Add Copy success
// panel. The stored copy code is passed through unchanged; only the Code 128
// symbol is rendered from it.
const BarcodeLabel = ({
  code,
  dataUrl,
  title = '',
  selectable = false,
  selected = false,
  onSelectedChange,
  compact = false
}) => {
  const value = String(code || '').trim();
  if (!value) return null;
  const label = { code: value, dataUrl, title };

  const handleDownload = async () => {
    if (!dataUrl) return;
    try {
      const downloaded = await downloadBarcodeLabels([label]);
      if (!downloaded) toast.error('The barcode image is not ready yet. Try again in a moment.');
    } catch {
      toast.error('Could not download the barcode PNG. Please try again.');
    }
  };

  const handlePrint = () => {
    if (!dataUrl) return;
    const opened = printBarcodeLabels([label]);
    if (!opened) {
      toast.error('Your browser blocked the barcode print window. Allow pop-ups for this site and try again.');
    }
  };

  return (
    <div
      className={`rounded-xl border bg-white shadow-sm transition ${
        selected ? 'border-[#8DC640] ring-2 ring-[#8DC640]/30' : 'border-gray-200'
      } ${compact ? 'p-3' : 'p-4'}`}
    >
      {selectable && (
        <label className="mb-2 flex items-center gap-2 text-xs font-semibold text-gray-600">
          <input
            type="checkbox"
            checked={selected}
            onChange={(event) => onSelectedChange?.(event.target.checked)}
            aria-label={`Select barcode ${value}`}
            className="h-4 w-4 rounded border-gray-300 text-[#8DC640] focus:ring-2 focus:ring-[#8DC640]"
          />
          Select this barcode
        </label>
      )}

      <div className="rounded-lg border border-gray-100 bg-white px-2 pb-2 pt-1 text-center">
        {dataUrl ? (
          <img
            src={dataUrl}
            alt={`Code 128 barcode for ${value}`}
            className="mx-auto block h-auto w-full max-w-[380px]"
          />
        ) : (
          <p className="py-8 text-xs text-red-600">
            This value cannot be rendered as a Code 128 barcode.
          </p>
        )}
        <p className="mt-1 break-all font-mono text-sm font-semibold tracking-wide text-gray-900">
          {value}
        </p>
      </div>

      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={handleDownload}
          disabled={!dataUrl}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#3f6115] px-3 py-2 text-xs font-semibold text-white transition hover:bg-[#2c430e] disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Download className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
          Download Barcode
        </button>
        <button
          type="button"
          onClick={handlePrint}
          disabled={!dataUrl}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#8DC640]/70 bg-[#f6fbe7] px-3 py-2 text-xs font-semibold text-[#2c430e] transition hover:bg-[#eef7d6] disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Printer className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
          Print Barcode
        </button>
      </div>
    </div>
  );
};

export default BarcodeLabel;
