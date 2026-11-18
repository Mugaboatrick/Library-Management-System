import React, { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';

// A password input with an eye toggle sitting inside the field on the right.
// The password stays hidden by default; clicking the icon reveals it, and
// clicking again hides it. The button is type="button" so it can never
// submit the surrounding form, and the px-3 hit area keeps it tappable on
// phones as well as clickable on desktop.
const PasswordInput = ({ className = '', ...props }) => {
  const [visible, setVisible] = useState(false);
  return (
    <div className="relative">
      <input
        {...props}
        type={visible ? 'text' : 'password'}
        className={`${className} pr-10`}
      />
      <button
        type="button"
        onClick={() => setVisible((v) => !v)}
        aria-label={visible ? 'Hide password' : 'Show password'}
        title={visible ? 'Hide password' : 'Show password'}
        className="absolute inset-y-0 right-0 flex items-center px-3 text-gray-500 hover:text-gray-600 focus:outline-none focus:text-primary-600 transition"
      >
        {visible
          ? <EyeOff className="h-5 w-5" strokeWidth={1.9} aria-hidden="true" />
          : <Eye className="h-5 w-5" strokeWidth={1.9} aria-hidden="true" />}
      </button>
    </div>
  );
};

export default PasswordInput;
