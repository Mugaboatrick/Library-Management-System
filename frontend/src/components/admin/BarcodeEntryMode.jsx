import React from 'react';
import { Keyboard, Sparkles } from 'lucide-react';

// Two barcode-entry choices shared by Add Copies of Book and the Add New Book
// -> Add Copies step. Keeping one component means the two workflows always
// offer the same options and wording.
const OPTIONS = [
  {
    value: 'auto',
    title: 'Generate Barcode Automatically',
    description: 'The system assigns a unique HHR label to every physical copy.',
    icon: Sparkles
  },
  {
    value: 'manual',
    title: 'Enter Existing Barcode Manually',
    description: 'Type or scan the barcode already printed on each book.',
    icon: Keyboard
  }
];

const BarcodeEntryMode = ({ value, onChange, disabled = false, name = 'barcode-entry-mode' }) => (
  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Barcode entry method">
    {OPTIONS.map(({ value: optionValue, title, description, icon: Icon }) => {
      const selected = value === optionValue;
      return (
        <label
          key={optionValue}
          className={`flex items-start gap-3 rounded-xl border p-4 transition ${
            selected
              ? 'border-[#8DC640] bg-[#f6fbe7] ring-1 ring-[#8DC640]'
              : 'border-gray-200 bg-white hover:border-[#8DC640]/60'
          } ${disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}`}
        >
          <input
            type="radio"
            name={name}
            value={optionValue}
            checked={selected}
            onChange={() => onChange(optionValue)}
            disabled={disabled}
            className="mt-1 h-4 w-4 shrink-0 accent-[#8DC640]"
          />
          <span className="min-w-0">
            <span className="flex items-center gap-1.5 text-sm font-semibold text-gray-900">
              <Icon className="h-4 w-4 shrink-0 text-[#3f6115]" strokeWidth={1.9} aria-hidden="true" />
              {title}
            </span>
            <span className="mt-0.5 block text-xs text-gray-500">{description}</span>
          </span>
        </label>
      );
    })}
  </div>
);

export default BarcodeEntryMode;
