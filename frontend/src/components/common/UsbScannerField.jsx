import React from 'react';
import { ScanLine } from 'lucide-react';

const UsbScannerField = ({ scanner, label, description, className = '' }) => {
  if (!scanner.active) return null;
  return (
    <div className={`rounded-xl border border-emerald-200 bg-emerald-50 p-3 ${className}`}>
      <div className="flex items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-sm font-semibold text-emerald-800">
          <ScanLine className="h-4 w-4" aria-hidden="true" />
          USB scanner ready
        </p>
        <label className="flex items-center gap-1 text-xs text-gray-600">
          End key
          <select
            value={scanner.suffix}
            onChange={(event) => scanner.setSuffix(event.target.value)}
            className="rounded-md border border-gray-300 bg-white px-1.5 py-1 text-xs"
            aria-label="USB scanner suffix"
          >
            <option value="ENTER">Enter</option>
            <option value="TAB">Tab</option>
            <option value="IDLE">Auto detect</option>
            <option value="CUSTOM">Custom</option>
          </select>
        </label>
      </div>
      {scanner.suffix === 'CUSTOM' && (
        <label className="mt-2 flex items-center gap-2 text-xs text-gray-600">
          Suffix character
          <input
            type="text"
            value={scanner.customSuffix}
            onChange={(event) => scanner.setCustomSuffix(event.target.value)}
            maxLength={1}
            aria-label="Custom scanner suffix character"
            className="h-7 w-10 rounded-md border border-gray-300 bg-white text-center"
          />
        </label>
      )}
      <p className="mt-2 text-xs text-emerald-700">{description || 'Ready to scan. Please scan now.'}</p>
      <input
        ref={scanner.inputRef}
        type="text"
        {...scanner.inputProps}
        aria-label={label}
        placeholder="Scanner input is focused — scan now"
        className="mt-2 h-10 w-full rounded-lg border border-emerald-300 bg-white px-3 text-xs text-gray-700 outline-none focus:ring-2 focus:ring-emerald-200"
      />
      {scanner.status && (
        <p role="status" aria-live="polite" className={`mt-2 text-xs ${/could not|not accepted|no complete|error/i.test(scanner.status) ? 'text-red-700' : 'text-emerald-700'}`}>
          {scanner.status}
        </p>
      )}
    </div>
  );
};

export default UsbScannerField;
