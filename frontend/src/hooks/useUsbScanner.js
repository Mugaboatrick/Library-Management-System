import { useCallback, useEffect, useRef, useState } from 'react';

const SUFFIXES = ['ENTER', 'TAB', 'IDLE', 'CUSTOM'];
const MAX_SCAN_LENGTH = 2048;
// IDLE is only used when the scanner sends no terminator at all. A modern 2D
// imager emits its complete code in one burst, so 120 ms is enough to decide the
// burst ended while still tolerating a slower Bluetooth link.
const IDLE_COMPLETION_MS = 120;
const KEY_GAP_MS = 700;

const readSetting = (key, fallback) => {
  try {
    return localStorage.getItem(key) || fallback;
  } catch {
    return fallback;
  }
};

const useUsbScanner = ({ onScan, minLength = 3, maxLength = MAX_SCAN_LENGTH } = {}) => {
  const [active, setActive] = useState(false);
  const [value, setValue] = useState('');
  const [status, setStatus] = useState('');
  const [suffix, setSuffixState] = useState(() => {
    const saved = readSetting('scanner_suffix', readSetting('qr_scanner_suffix', 'ENTER'));
    return SUFFIXES.includes(saved) ? saved : 'ENTER';
  });
  const [customSuffix, setCustomSuffixState] = useState(() => {
    const saved = readSetting('scanner_custom_suffix', readSetting('qr_scanner_custom_suffix', ''));
    return saved.length === 1 ? saved : '';
  });
  const inputRef = useRef(null);
  const activeRef = useRef(false);
  const onScanRef = useRef(onScan);
  const suffixRef = useRef(suffix);
  const customSuffixRef = useRef(customSuffix);
  const bufferRef = useRef('');
  const startedAtRef = useRef(0);
  const lastKeyAtRef = useRef(0);
  const keyCountRef = useRef(0);
  const timerRef = useRef(null);
  const noInputTimerRef = useRef(null);
  const completingRef = useRef(false);
  const queuedRef = useRef('');
  const completeRef = useRef(null);
  const lastScanRef = useRef({ value: '', at: 0 });

  onScanRef.current = onScan;
  suffixRef.current = suffix;
  customSuffixRef.current = customSuffix;

  const clearScan = useCallback(() => {
    bufferRef.current = '';
    startedAtRef.current = 0;
    lastKeyAtRef.current = 0;
    keyCountRef.current = 0;
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
    if (noInputTimerRef.current) clearTimeout(noInputTimerRef.current);
    noInputTimerRef.current = null;
  }, []);

  const deactivate = useCallback(() => {
    activeRef.current = false;
    completingRef.current = false;
    queuedRef.current = '';
    clearScan();
    setActive(false);
    setValue('');
  }, [clearScan]);

  const complete = useCallback(async (candidate, meta = null) => {
    if (!activeRef.current) return;
    const text = String(candidate ?? inputRef.current?.value ?? bufferRef.current).trim();
    // A second scan can finish while the first lookup is still awaiting the
    // network. Keep the newest value instead of dropping it, then run it as
    // soon as the current lookup settles. Only one value is queued so a held
    // trigger or duplicated suffix cannot build a backlog.
    if (completingRef.current) {
      if (text) {
        queuedRef.current = {
          text,
          count: keyCountRef.current,
          duration: startedAtRef.current && lastKeyAtRef.current
            ? lastKeyAtRef.current - startedAtRef.current
            : Number.POSITIVE_INFINITY
        };
      }
      clearScan();
      setValue('');
      return;
    }
    const duration = meta?.duration ?? (startedAtRef.current && lastKeyAtRef.current
      ? lastKeyAtRef.current - startedAtRef.current
      : Number.POSITIVE_INFINITY);
    const count = meta?.count ?? keyCountRef.current;
    clearScan();
    setValue('');

    if (text.length < minLength || text.length > maxLength || count < minLength ||
        duration > Math.max(1000, count * 120)) {
      setStatus('No complete scanner input was received. Retry, or check the scanner connection and suffix setting.');
      inputRef.current?.focus();
      return;
    }
    const now = Date.now();
    if (lastScanRef.current.value === text && now - lastScanRef.current.at < 1200) {
      setStatus('Duplicate scan ignored. Wait briefly before scanning the same code again.');
      inputRef.current?.focus();
      return;
    }
    lastScanRef.current = { value: text, at: now };

    completingRef.current = true;
    setStatus('Scan received. Processing…');
    try {
      const result = await onScanRef.current?.(text);
      setStatus(typeof result === 'string'
        ? result
        : result === false
          ? 'The scanned value was not accepted. Scan again or check the code.'
          : 'Scan processed.');
    } catch (error) {
      setStatus(error?.message || 'The scanned value could not be processed. Please scan again.');
    } finally {
      completingRef.current = false;
      const queued = queuedRef.current;
      queuedRef.current = '';
      if (activeRef.current) {
        if (queued) completeRef.current?.(queued.text, queued);
        else inputRef.current?.focus();
      }
    }
  }, [clearScan, maxLength, minLength]);
  completeRef.current = complete;

  const activate = useCallback(() => {
    clearScan();
    queuedRef.current = '';
    completingRef.current = false;
    activeRef.current = true;
    setValue('');
    setStatus('USB scanner ready. Scan a QR code or barcode now.');
    setActive(true);
    noInputTimerRef.current = window.setTimeout(() => {
      if (activeRef.current && !keyCountRef.current) {
        setStatus('No scanner input received yet. Check the USB connection, focus, and scanner suffix setting.');
      }
    }, 12000);
    window.setTimeout(() => inputRef.current?.focus(), 0);
  }, [clearScan]);

  const setSuffix = useCallback((next) => {
    if (!SUFFIXES.includes(next)) return;
    setSuffixState(next);
    try {
      localStorage.setItem('scanner_suffix', next);
      localStorage.setItem('qr_scanner_suffix', next);
    } catch {
      setStatus('Could not save the scanner suffix preference.');
    }
  }, []);

  const setCustomSuffix = useCallback((next) => {
    const valueToSave = String(next || '').slice(-1);
    setCustomSuffixState(valueToSave);
    try {
      localStorage.setItem('scanner_custom_suffix', valueToSave);
      localStorage.setItem('qr_scanner_custom_suffix', valueToSave);
    } catch {
      setStatus('Could not save the custom scanner suffix.');
    }
  }, []);

  const handleKeyDown = useCallback((event) => {
    if (!activeRef.current) return;
    const key = event.key;
    // Enter and Tab are both accepted as end-of-scan suffixes regardless of the
    // configured preference: cheap USB scanners ship with either wired in, and
    // a mismatched suffix used to swallow the whole barcode. A custom suffix is
    // still honoured in addition.
    const isSuffix = key === 'Enter'
      || key === 'Tab'
      || (suffixRef.current === 'CUSTOM' && customSuffixRef.current && key === customSuffixRef.current);
    if (isSuffix) {
      event.preventDefault();
      // The ref buffer is updated on every key event, so it is never behind a
      // fast scanner. The DOM value is only a fallback if no key passed through.
      complete(bufferRef.current || event.currentTarget.value);
      return;
    }
    if (key.length !== 1 || event.ctrlKey || event.altKey || event.metaKey) return;
    const now = performance.now();
    if (!startedAtRef.current || now - lastKeyAtRef.current > KEY_GAP_MS) {
      clearScan();
      startedAtRef.current = now;
    }
    lastKeyAtRef.current = now;
    keyCountRef.current += 1;
    bufferRef.current = `${bufferRef.current}${key}`.slice(0, MAX_SCAN_LENGTH);
    if (suffixRef.current === 'IDLE') {
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => complete(bufferRef.current || inputRef.current?.value), IDLE_COMPLETION_MS);
    }
  }, [clearScan, complete]);

  const handleChange = useCallback((event) => {
    const next = String(event.target.value || '').slice(0, maxLength);
    bufferRef.current = next;
    setValue(next);
    if (suffixRef.current === 'IDLE' && next) {
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => complete(next), IDLE_COMPLETION_MS);
    }
  }, [complete, maxLength]);

  // Some scanners (and keyboard-wedge drivers configured in "paste" mode)
  // deliver the whole code as one clipboard event instead of keystrokes.
  // Treat that exactly like a completed scan instead of dropping it.
  const handlePaste = useCallback((event) => {
    if (!activeRef.current) return;
    const pasted = String(event.clipboardData?.getData('text') || '').slice(0, maxLength);
    if (!pasted.trim()) return;
    event.preventDefault();
    clearScan();
    bufferRef.current = pasted;
    setValue(pasted);
    startedAtRef.current = performance.now();
    lastKeyAtRef.current = performance.now();
    keyCountRef.current = Math.max(minLength, pasted.trim().length);
    complete(pasted);
  }, [clearScan, complete, maxLength, minLength]);

  useEffect(() => () => {
    activeRef.current = false;
    if (timerRef.current) clearTimeout(timerRef.current);
    if (noInputTimerRef.current) clearTimeout(noInputTimerRef.current);
  }, []);

  return {
    active,
    value,
    status,
    setStatus,
    suffix,
    setSuffix,
    customSuffix,
    setCustomSuffix,
    inputRef,
    activate,
    deactivate,
    inputProps: {
      value,
      onChange: handleChange,
      onKeyDown: handleKeyDown,
      onPaste: handlePaste,
      autoComplete: 'off',
      autoCapitalize: 'off',
      spellCheck: false
    }
  };
};

export default useUsbScanner;
