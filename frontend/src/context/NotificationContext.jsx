import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState
} from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, CircleHelp, LoaderCircle, Trash2, X } from 'lucide-react';

const NotificationContext = createContext(null);

const DEFAULT_OPTIONS = {
  title: 'Please confirm',
  message: '',
  confirmText: 'Continue',
  cancelText: 'Cancel',
  tone: 'neutral',
  busy: false
};

const toneStyles = {
  destructive: {
    Icon: Trash2,
    iconClass: 'bg-red-50 text-red-600 dark:bg-red-950/50 dark:text-red-300',
    confirmClass: 'bg-red-600 hover:bg-red-700 focus-visible:ring-red-500'
  },
  warning: {
    Icon: AlertTriangle,
    iconClass: 'bg-amber-50 text-amber-600 dark:bg-amber-950/50 dark:text-amber-300',
    confirmClass: 'bg-[#3f6115] hover:bg-[#2f4a10] focus-visible:ring-[#8DC640]'
  },
  neutral: {
    Icon: CircleHelp,
    iconClass: 'bg-[#f6fbe7] text-[#3f6115] dark:bg-[#263528] dark:text-[#c9ee8d]',
    confirmClass: 'bg-[#3f6115] hover:bg-[#2f4a10] focus-visible:ring-[#8DC640]'
  }
};

function ConfirmationDialog({ options, onResolve }) {
  const dialogRef = useRef(null);
  const cancelRef = useRef(null);
  const resolverRef = useRef(onResolve);
  resolverRef.current = onResolve;
  const style = toneStyles[options.tone] || toneStyles.neutral;
  const Icon = style.Icon;

  useEffect(() => {
    const previousFocus = document.activeElement;
    cancelRef.current?.focus();
    const dialog = dialogRef.current;

    const handleKeyDown = (event) => {
      if (event.key === 'Escape' && !options.busy) {
        event.preventDefault();
        resolverRef.current(false);
        return;
      }
      if (event.key !== 'Tab' || !dialog) return;
      const focusable = [...dialog.querySelectorAll(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      )];
      if (focusable.length === 0) {
        event.preventDefault();
        dialog.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
    };
  }, [options.busy]);

  return createPortal(
    <div className="fixed inset-0 z-[10000] flex items-center justify-center overflow-y-auto p-4 sm:p-6">
      <div className="absolute inset-0 bg-slate-950/45 backdrop-blur-[2px]" aria-hidden="true" />
      <section
        ref={dialogRef}
        role={options.tone === 'destructive' ? 'alertdialog' : 'dialog'}
        aria-modal="true"
        aria-labelledby="hh-confirm-title"
        aria-describedby="hh-confirm-message"
        tabIndex={-1}
        className="relative my-auto w-full max-w-md overflow-hidden rounded-2xl border border-gray-100 bg-white shadow-2xl shadow-slate-950/20 outline-none dark:border-slate-700 dark:bg-slate-900"
      >
        <div className="flex items-start gap-4 px-5 pb-2 pt-6 sm:px-6">
          <span className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-full ${style.iconClass}`}>
            <Icon className="h-6 w-6" strokeWidth={2} aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1 pt-0.5">
            <h2 id="hh-confirm-title" className="text-lg font-bold leading-6 text-gray-900 dark:text-gray-100">
              {options.title}
            </h2>
            <p id="hh-confirm-message" className="mt-2 whitespace-pre-line text-sm leading-6 text-gray-600 dark:text-gray-300">
              {options.message}
            </p>
          </div>
          <button
            type="button"
            disabled={options.busy}
            onClick={() => resolverRef.current(false)}
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-gray-400 transition hover:bg-gray-100 hover:text-gray-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8DC640] disabled:opacity-50 dark:hover:bg-slate-800 dark:hover:text-gray-100"
            aria-label="Close confirmation"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
        <div className="flex flex-col-reverse gap-2 border-t border-gray-100 bg-gray-50/80 px-5 py-4 sm:flex-row sm:justify-end sm:px-6 dark:border-slate-700 dark:bg-slate-900">
          <button
            ref={cancelRef}
            type="button"
            disabled={options.busy}
            onClick={() => resolverRef.current(false)}
            className="inline-flex min-h-11 items-center justify-center rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-semibold text-gray-700 transition hover:bg-gray-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8DC640] disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-600 dark:bg-slate-800 dark:text-gray-100 dark:hover:bg-slate-700"
          >
            {options.cancelText}
          </button>
          <button
            type="button"
            disabled={options.busy}
            onClick={() => resolverRef.current(true)}
            className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold text-white transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60 ${style.confirmClass}`}
          >
            {options.busy && <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />}
            {options.confirmText}
          </button>
        </div>
      </section>
    </div>,
    document.body
  );
}

export function NotificationProvider({ children }) {
  const [dialog, setDialog] = useState(null);
  const resolverRef = useRef(null);

  const resolveDialog = useCallback((confirmed) => {
    const resolve = resolverRef.current;
    resolverRef.current = null;
    setDialog(null);
    resolve?.(confirmed);
  }, []);

  const confirm = useCallback((options = {}) => {
    if (resolverRef.current) return Promise.resolve(false);
    const settings = { ...DEFAULT_OPTIONS, ...options };
    return new Promise((resolve) => {
      resolverRef.current = resolve;
      setDialog(settings);
    });
  }, []);

  return (
    <NotificationContext.Provider value={{ confirm }}>
      {children}
      {dialog && <ConfirmationDialog options={dialog} onResolve={resolveDialog} />}
    </NotificationContext.Provider>
  );
}

export function useNotifications() {
  const context = useContext(NotificationContext);
  if (!context) throw new Error('useNotifications must be used within NotificationProvider.');
  return context;
}
