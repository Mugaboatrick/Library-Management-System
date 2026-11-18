import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Modal from '../common/Modal';
import BarcodeLabel from '../common/BarcodeLabel';
import RelabelScannerModal from './RelabelScannerModal';
import BarcodeEntryMode from './BarcodeEntryMode';
import { bookService } from '../../services';
import { notifications as toast } from '../../utils/notifications';
import { fillMissingBarcodes } from '../../utils/barcodeAssignments';
import { renderBarcodeLabelBarsDataUrl } from '../../utils/barcode';
import { ArrowLeft, RefreshCw, ScanLine } from 'lucide-react';

// ============================================================================
// Add Copies of Book — multi-step workflow
//
// Step 1 (Select Book):  Search for an existing hard-copy book, pick it, or
//                        scan its ISBN/copy barcode to resolve it.
// Step 2 (Copies):       Choose how many copies to add. The backend previews
//                        missing codes, then assigns final codes transactionally
//                        when saving and returns the values actually persisted.
// ============================================================================
const STEP_SELECT = 'select';
const STEP_COPIES = 'copies';
const MAX_COPIES = 20;

const AddBookCopyModal = ({ open, onClose, onSaved, initialBook = null }) => {
  const [step, setStep] = useState(STEP_SELECT);
  const [search, setSearch] = useState('');
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [book, setBook] = useState(null);
  const [count, setCount] = useState(1);
  const [barcodeMode, setBarcodeMode] = useState('auto');
  const [codes, setCodes] = useState([]);
  const [codesLoading, setCodesLoading] = useState(false);
  const [codeError, setCodeError] = useState('');
  const [codeProblems, setCodeProblems] = useState({});
  const [reloadKey, setReloadKey] = useState(0);
  const [shelfLocation, setShelfLocation] = useState('');
  const [initialCondition, setInitialCondition] = useState('GOOD');
  const [damageDescription, setDamageDescription] = useState('');
  const [saving, setSaving] = useState(false);
  const [validatingCodes, setValidatingCodes] = useState(false);
  const [scanTarget, setScanTarget] = useState(null); // 'find' | 'copy'
  const [scanCopyIndex, setScanCopyIndex] = useState(0);
  const [scanError, setScanError] = useState('');
  const [lastSaved, setLastSaved] = useState(null);
  const searchTimer = useRef(null);
  // One ref per manual copy field so a USB scanner (HID keyboard) can type into
  // the focused barcode input without the librarian clicking first.
  const copyCodeInputRefs = useRef([]);
  const copyCodeCheckSeq = useRef({});

  // Render the exact codes returned by the server. Nothing here regenerates or
  // changes a barcode; it only prepares the Code 128 label for viewing,
  // downloading, and printing while the Add Copy workflow stays open.
  const savedBarcodeLabels = useMemo(() => (lastSaved?.codes || []).map((code) => {
    const value = String(code || '').trim();
    if (!value) return null;
    try {
      return { code: value, dataUrl: renderBarcodeLabelBarsDataUrl(value) };
    } catch {
      return { code: value, dataUrl: '' };
    }
  }).filter(Boolean), [lastSaved]);

  const initForBook = useCallback((selected) => {
    setCount(1);
    setBarcodeMode('auto');
    setCodes([]);
    setCodeProblems({});
    setShelfLocation(selected?.shelf_location || '');
    setInitialCondition('GOOD');
    setDamageDescription('');
    setCodeError('');
  }, []);

  // Reset every time the modal opens; a pre-selected book skips straight to step 2.
  useEffect(() => {
    if (!open) return undefined;
    setSearch('');
    setResults([]);
    setBook(initialBook || null);
    if (initialBook) {
      initForBook(initialBook);
      setStep(STEP_COPIES);
    } else {
      setCount(1);
      setBarcodeMode('auto');
      setCodes([]);
      setCodeProblems({});
      setShelfLocation('');
      setInitialCondition('GOOD');
      setDamageDescription('');
      setStep(STEP_SELECT);
    }
    setScanError('');
    setLastSaved(null);
    setScanTarget(null);
    setScanCopyIndex(0);
    return undefined;
  }, [open, initialBook, initForBook]);

  // Live book search (title, author or ISBN) — step 1 only.
  useEffect(() => {
    if (!open || step !== STEP_SELECT || book) return undefined;
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await bookService.list({ search: search.trim(), limit: 8 });
        setResults((res.data.data || []).filter((b) => (b.category || '').toLowerCase() !== 'digital'));
      } catch {
        setResults([]);
      } finally {
        setSearching(false);
      }
    }, 300);
    return () => clearTimeout(searchTimer.current);
  }, [search, step, open, book]);

  // Preview only missing labels without reserving suffixes. The save response
  // remains authoritative if another librarian saves concurrently.
  useEffect(() => {
    if (!open || step !== STEP_COPIES || !book || barcodeMode !== 'auto') return undefined;
    const currentCodes = Array.from({ length: count }, (_, index) => String(codes[index] || ''));
    const missing = currentCodes.filter((code) => !code.trim()).length;
    if (missing === 0) return undefined;
    let active = true;
    setCodesLoading(true);
    setCodeError('');
    setCodeProblems({});
    bookService.previewCopyCodes(book.id, missing, currentCodes.filter((code) => code.trim()))
      .then((response) => {
        if (!active) return;
        const nextCodes = response.data?.codes || [];
        if (nextCodes.length !== missing) {
          throw new Error(`The server returned ${nextCodes.length} barcode(s) for ${missing} missing copy/copies.`);
        }
        setCodes((previous) => fillMissingBarcodes(previous, nextCodes, count));
      })
      .catch((err) => {
        if (!active) return;
        setCodeError(err.response?.data?.message || err.message || 'Unable to generate barcodes.');
      })
      .finally(() => {
        if (active) setCodesLoading(false);
      });
    return () => { active = false; };
  }, [open, step, book?.id, count, reloadKey, barcodeMode, codes]);

  // In manual mode every copy needs its own input. Raise/lower the number of
  // fields when the copy count changes without discarding values already typed.
  useEffect(() => {
    if (barcodeMode !== 'manual') return;
    setCodes((prev) => {
      const next = Array.from({ length: count }, (_, index) => String(prev[index] || ''));
      return next.length === prev.length && next.every((value, index) => value === prev[index])
        ? prev
        : next;
    });
  }, [barcodeMode, count]);

  // Focus the first empty manual field once Step 2 is ready. That is what makes
  // "point the scanner at the paper label" work without clicking the input.
  useEffect(() => {
    if (!open || step !== STEP_COPIES || !book || barcodeMode !== 'manual') return undefined;
    const firstEmpty = Array.from({ length: count }, (_, index) => String(codes[index] || '').trim())
      .findIndex((code) => !code);
    const target = firstEmpty >= 0 ? firstEmpty : 0;
    const timer = setTimeout(() => {
      const input = copyCodeInputRefs.current[target];
      if (input && document.activeElement !== input) input.focus();
    }, 50);
    return () => clearTimeout(timer);
    // `codes` is intentionally omitted: typing/scans must not steal focus.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, step, book?.id, barcodeMode, count]);

  const pickBook = (selected) => {
    setBook(selected);
    setResults([]);
    setScanError('');
    initForBook(selected);
    setLastSaved(null);
    setStep(STEP_COPIES);
  };

  // Camera handling: 'find' resolves the scanned label to a book (step 1);
  // 'copy' replaces the first generated barcode with the scanned one.
  const handleScanned = async (raw) => {
    const scanned = String(raw || '').trim();
    if (!scanned) return;
    if (scanTarget === 'find') {
      setScanTarget(null);
      try {
        const res = await bookService.resolveScan(scanned);
        const hit = res.data;
        if (hit?.kind === 'ebook') {
          setScanError('That is a digital e-book — copies can only be added to hard copy books.');
          return;
        }
        const bookId = hit.book_id;
        if (!bookId) {
          setScanError(`Scanned "${scanned}" does not match any book or copy.`);
          return;
        }
        const res2 = await bookService.get(bookId);
        pickBook(res2.data.book);
        toast.success(`Found "${res2.data.book.title}" — add copies below.`);
      } catch {
        setScanError(`Scanned "${scanned}" does not match any book or copy.`);
      }
      return;
    }
    if (scanTarget === 'copy') {
      if (scanned.length > 30) {
        setScanError(`That barcode is ${scanned.length} characters long. Only 30 or fewer can be used.`);
        return;
      }
      setCodes((prev) => {
        const next = Array.from({ length: count }, (_, index) => String(prev[index] || ''));
        next[scanCopyIndex] = scanned.toUpperCase();
        return next;
      });
      setCodeProblems((prev) => {
        if (!prev[scanCopyIndex]) return prev;
        const next = { ...prev };
        delete next[scanCopyIndex];
        return next;
      });
      setScanTarget(null);
      setScanError('');
      validateCodeWithServer(scanCopyIndex, scanned.toUpperCase());
      toast.success(`Barcode captured for Copy ${scanCopyIndex + 1}: ${scanned}`, { autoClose: 3000 });
    }
  };

  const goBackToBookSelection = () => {
    setStep(STEP_SELECT);
    setBook(null);
    setBarcodeMode('auto');
    setCodes([]);
    setCodeProblems({});
    setLastSaved(null);
    setScanError('');
    setScanTarget(null);
    setScanCopyIndex(0);
    setSearch('');
    setResults([]);
  };

  const updateCode = (index, value) => {
    setCodes((prev) => prev.map((code, position) => (position === index ? value : code)));
    setCodeProblems((prev) => {
      if (!prev[index]) return prev;
      const next = { ...prev };
      delete next[index];
      return next;
    });
  };

  // Immediate feedback after a scan. The same backend check also runs on save;
  // this one is only a warning and never replaces what was scanned.
  const validateCodeWithServer = async (index, code) => {
    const normalized = String(code || '').trim().toUpperCase();
    if (!normalized) return;
    // Invalidate any earlier in-flight check for this field before the local
    // format checks, so an old response can never clear a newer warning.
    const token = (copyCodeCheckSeq.current[index] || 0) + 1;
    copyCodeCheckSeq.current[index] = token;
    if (normalized.length > 30) {
      setCodeProblems((prev) => ({ ...prev, [index]: `That barcode is ${normalized.length} characters long. Use 30 or fewer.` }));
      return;
    }
    if (!/^[A-Z0-9._-]+$/i.test(normalized)) {
      setCodeProblems((prev) => ({ ...prev, [index]: 'Barcodes may contain only letters A-Z, digits 0-9, dot, dash or underscore.' }));
      return;
    }

    const checked = Array.from({ length: count }, (_, position) => ({
      value: position === index ? normalized : String(codes[position] || '').trim().toUpperCase(),
      entryIndex: position
    })).filter((item) => item.value);
    if (checked.length === 0) return;

    try {
      const response = await bookService.checkCopyCodes(checked.map((item) => item.value));
      if (copyCodeCheckSeq.current[index] !== token) return;
      const problems = response.data?.problems || [];
      setCodeProblems((prev) => {
        const next = { ...prev };
        checked.forEach((item) => { delete next[item.entryIndex]; });
        problems.forEach((problem) => {
          const entryIndex = checked[problem.index]?.entryIndex;
          if (entryIndex !== undefined) next[entryIndex] = problem.reason;
        });
        return next;
      });
    } catch {
      // Leave the final check to the save step; never drop a scanned value.
    }
  };

  // Enter and Tab are the suffixes USB scanners usually send. Use the DOM value
  // so fast HID input is never lost, then advance to the next empty copy field
  // for continuous scanning of several paper labels.
  const finishCodeEntry = (index, event) => {
    if (event.key !== 'Enter' && event.key !== 'Tab') return;
    if (event.key === 'Tab' && event.shiftKey) return;
    const scanned = String(event.currentTarget.value || '').trim().toUpperCase();

    const filled = Array.from({ length: count }, (_, position) => (
      position === index ? scanned : String(codes[position] || '').trim()
    ));
    let target = -1;
    for (let position = index + 1; position < count; position += 1) {
      if (!filled[position]) { target = position; break; }
    }
    if (target < 0) {
      for (let position = 0; position < index; position += 1) {
        if (!filled[position]) { target = position; break; }
      }
    }
    const focusIndex = target >= 0 ? target : index;
    // A Tab on the last field has nowhere to advance to, so let the browser
    // keep normal keyboard navigation; the value is still accepted below.
    const keepTabNavigation = event.key === 'Tab' && target < 0;
    if (!keepTabNavigation) event.preventDefault();

    if (scanned !== String(codes[index] || '')) updateCode(index, scanned);
    setScanError('');
    if (scanned) validateCodeWithServer(index, scanned);
    if (keepTabNavigation) return;

    requestAnimationFrame(() => {
      const input = copyCodeInputRefs.current[focusIndex];
      if (!input) return;
      input.focus();
      if (focusIndex === index && scanned) input.select();
    });
  };

  const changeBarcodeMode = (mode) => {
    setBarcodeMode(mode);
    setCodeError('');
    setCodeProblems({});
    if (mode === 'manual') {
      // Start manual entry with one empty field per copy. Nothing is generated
      // or silently substituted when the librarian chooses this option.
      setCodes(Array.from({ length: count }, () => ''));
      return;
    }
    // Returning to automatic mode discards manual values and asks the backend
    // for fresh, unique HHR labels.
    setCodes([]);
    setReloadKey((key) => key + 1);
  };

  const validate = () => {
    if (!book) return 'Select a book first.';
    const cleaned = codes.map((code) => String(code || '').trim());
    if (cleaned.length !== count) {
      return barcodeMode === 'manual'
        ? 'Enter a barcode for every copy before saving.'
        : 'Generate the barcodes again before saving.';
    }
    if (cleaned.some((code) => !code)) {
      return barcodeMode === 'manual'
        ? 'Enter or scan a barcode for every copy.'
        : 'Every copy needs a barcode. Press Regenerate.';
    }
    if (cleaned.some((code) => code.length > 30)) return 'Barcodes cannot be longer than 30 characters.';
    if (cleaned.some((code) => !/^[A-Z0-9._-]+$/i.test(code))) {
      return 'Barcodes may contain only letters A-Z, digits 0-9, dots, dashes and underscores.';
    }
    const duplicateIndex = cleaned.findIndex(
      (code, index) => cleaned.slice(0, index).some((seen) => seen.toUpperCase() === code.toUpperCase())
    );
    if (duplicateIndex >= 0) {
      return `Copy ${duplicateIndex + 1} repeats barcode "${cleaned[duplicateIndex]}". Each physical copy needs its own barcode.`;
    }
    if ((initialCondition === 'DAMAGED' || initialCondition === 'NEEDS_REPAIR') && !damageDescription.trim()) {
      return 'Please provide a description of the pre-existing damage.';
    }
    return '';
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    const problem = validate();
    if (problem) {
      toast.error(problem);
      return;
    }

    setValidatingCodes(true);
    try {
      const cleaned = codes.map((code) => String(code || '').trim());

      // Both modes run the same pre-save check. For manual entry this is where
      // an existing barcode in the library is caught, with its exact value, and
      // the librarian is asked for a different code. Nothing is auto-replaced.
      if (barcodeMode === 'manual') {
        const check = await bookService.checkCopyCodes(cleaned);
        if (!check.data?.valid) {
          const problems = check.data?.problems || [];
          setCodeProblems(problems.reduce((acc, problem) => {
            acc[problem.index] = problem.reason;
            return acc;
          }, {}));
          toast.error(problems[0]?.reason || 'One or more barcodes are invalid. Correct them and try again.');
          return;
        }
      }
      setCodeProblems({});

      setSaving(true);
      const payload = {
        copies: cleaned.length,
        barcode_mode: barcodeMode,
        ...(barcodeMode === 'manual' ? { codes: cleaned } : {}),
        shelf_location: shelfLocation.trim(),
        initial_condition: initialCondition,
        initial_damage_description: (initialCondition === 'DAMAGED' || initialCondition === 'NEEDS_REPAIR')
          ? damageDescription.trim()
          : null
      };
      const res = await bookService.addCopies(book.id, payload);
      const savedCodes = res.data?.codes || cleaned;
      if (savedCodes.length !== cleaned.length) {
        throw new Error(`The server saved ${savedCodes.length} barcode(s) for ${cleaned.length} copies.`);
      }
      toast.success(res.data.message || `${savedCodes.length} cop${savedCodes.length === 1 ? 'y' : 'ies'} added.`);
      try {
        const fresh = await bookService.get(book.id);
        setBook(fresh.data.book);
      } catch { /* keep stale */ }
      onSaved?.();
      setLastSaved({ codes: savedCodes, title: book.title });
      // Prepare the next batch: one copy, fresh labels for the same book.
      setCount(1);
      setBarcodeMode('auto');
      setCodes([]);
      setCodeProblems({});
      setInitialCondition('GOOD');
      setDamageDescription('');
      setScanError('');
      setScanCopyIndex(0);
      setReloadKey((key) => key + 1);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to add copies');
    } finally {
      setSaving(false);
      setValidatingCodes(false);
    }
  };

  const handleAddAnother = () => {
    setLastSaved(null);
    setCount(1);
    setBarcodeMode('auto');
    setCodes([]);
    setCodeProblems({});
    setInitialCondition('GOOD');
    setDamageDescription('');
    setScanError('');
    setScanCopyIndex(0);
    setReloadKey((key) => key + 1);
  };

  // ============================================================================
  // Step indicator
  // ============================================================================
  const stepSubtitle =
    step === STEP_SELECT
      ? 'Find the existing book you want to add copies for.'
      : `Adding physical copies for "${book?.title || ''}".`;

  return (
    <Modal open={open} onClose={onClose} title="Add Copies of Book" size="xl">
      <form onSubmit={handleSubmit}>
        {/* ===== Step Indicator ===== */}
        <div className="mb-4 flex items-center gap-2 text-sm font-medium text-gray-700">
          <span className={`px-2 py-1 rounded-md text-xs font-semibold ${
            step === STEP_SELECT ? 'bg-[#8DC640] text-white' : 'bg-gray-100 text-gray-500'
          }`}>Step 1</span>
          <span className="w-16 h-px bg-gray-300 mx-2" />
          <span className={`px-2 py-1 rounded-md text-xs font-semibold ${
            step === STEP_COPIES ? 'bg-[#8DC640] text-white' : 'bg-gray-100 text-gray-500'
          }`}>Step 2</span>
        </div>
        <p className="text-xs text-gray-500 mb-4">{stepSubtitle}</p>

        {/* ====================================================================
            STEP 1 — Select Book
            ==================================================================== */}
        {step === STEP_SELECT && (
          <div className="mb-6">
            <div className="rounded-lg border border-[#8DC640]/20 bg-[#f6fbe7] px-3.5 py-3 flex items-center gap-3">
              <span className="w-6 h-6 rounded-full bg-[#8DC640] text-white text-2xs font-bold flex items-center justify-center">1</span>
              <h4 className="text-sm font-bold text-gray-900">Select Book</h4>
            </div>
            <p className="text-xs text-gray-500 mb-3">
              Search for an existing book to add copies to, or scan its ISBN barcode.
            </p>

            <div className="flex gap-2 mb-3">
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Type the book title, author or ISBN..."
                className="flex-1 px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-[#8DC640] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => { setScanError(''); setScanTarget('find'); }}
                className="shrink-0 px-4 py-2 rounded-lg text-sm font-semibold text-white bg-[#3f6115] hover:bg-[#2c430e] transition"
              >
                Scan ISBN / barcode
              </button>
            </div>
            {scanError && <p className="mt-1.5 text-xs text-amber-700">{scanError}</p>}
            <div className="mt-2 max-h-64 overflow-y-auto divide-y divide-gray-100 rounded-lg border border-gray-100">
              {searching && <p className="px-3 py-3 text-xs text-gray-500">Searching...</p>}
              {!searching && results.length === 0 && (
                <p className="px-3 py-3 text-xs text-gray-500">
                  {search.trim() ? 'No hard copy books match.' : 'Start typing to find the book, or scan its ISBN.'}
                </p>
              )}
              {results.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => pickBook(b)}
                  className="w-full text-left px-3 py-2.5 hover:bg-[#f6fbe7] transition"
                >
                  <p className="text-sm font-semibold text-gray-800 truncate">{b.title}</p>
                  <p className="text-xs text-gray-500 truncate">
                    {[b.author, b.category, b.isbn ? `ISBN ${b.isbn}` : null].filter(Boolean).join(' · ')}
                    {' · '}{b.total_copies ?? 0} cop{(b.total_copies ?? 0) === 1 ? 'y' : 'ies'}
                  </p>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* ====================================================================
            STEP 2 — Generated barcodes & copy details
            ==================================================================== */}
        {step === STEP_COPIES && book && (
          <>
            <div className="flex items-center gap-2 mb-2">
              <button
                type="button"
                onClick={goBackToBookSelection}
                className="inline-flex items-center gap-1 text-xs font-medium text-gray-600 hover:text-gray-900"
              >
                <ArrowLeft className="mr-1 inline h-3.5 w-3.5" strokeWidth={1.9} aria-hidden="true" /> Back to book selection
              </button>
            </div>

            <div className="rounded-lg border border-[#8DC640]/20 bg-[#f6fbe7] px-3.5 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <span className="w-6 h-6 rounded-full bg-[#8DC640] text-white text-2xs font-bold flex items-center justify-center">2</span>
                <div>
                  <h4 className="text-sm font-bold text-gray-900 leading-tight">{book.title}</h4>
                  <p className="text-xs text-gray-600">{[book.author, book.category].filter(Boolean).join(' · ')}</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <label htmlFor="copy-count" className="text-xs font-semibold text-gray-600">Copies</label>
                <input
                  id="copy-count"
                  type="number"
                  min={1}
                  max={MAX_COPIES}
                  value={count}
                  onChange={(e) => {
                    const next = Math.min(Math.max(parseInt(e.target.value, 10) || 1, 1), MAX_COPIES);
                    setCount(next);
                    setCodes((previous) => Array.from(
                      { length: next },
                      (_, index) => String(previous[index] || '')
                    ));
                  }}
                  className="w-20 px-2 py-1.5 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-[#8DC640] focus:outline-none"
                />
              </div>
            </div>

            <div className="mt-3 rounded-xl border border-gray-200 overflow-hidden shadow-sm">
              <div className="px-4 py-3 bg-white border-b border-gray-200 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-sm font-bold text-gray-800 leading-tight">Barcode Entry</h4>
                  <p className="text-xs text-gray-500 mt-0.5">Choose how each physical copy will be identified.</p>
                </div>
                {barcodeMode === 'auto' && (
                  <button
                    type="button"
                    onClick={() => {
                      if (codes.slice(0, count).every((code) => String(code || '').trim())) {
                        toast.info('All copies already have barcodes.');
                        return;
                      }
                      setCodeProblems({});
                      setReloadKey((key) => key + 1);
                    }}
                    disabled={codesLoading || saving || validatingCodes}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#8DC640]/60 bg-[#f6fbe7] px-3 py-1.5 text-xs font-semibold text-[#2c430e] hover:bg-[#eef7d6] disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${codesLoading ? 'animate-spin' : ''}`} strokeWidth={2} aria-hidden="true" />
                    Regenerate
                  </button>
                )}
              </div>
              <div className="p-4 space-y-3">
                <BarcodeEntryMode
                  value={barcodeMode}
                  onChange={changeBarcodeMode}
                  disabled={saving || validatingCodes}
                  name="add-copies-barcode-mode"
                />

                {barcodeMode === 'auto' ? (
                  <>
                    {codeError && <p className="text-xs text-amber-700">{codeError}</p>}
                    {codesLoading && <p className="text-xs text-gray-500">Generating barcodes…</p>}
                    {!codesLoading && codes.length > 0 && (
                      <div className="max-h-56 space-y-2 overflow-y-auto pr-1">
                        {codes.map((code, index) => (
                          <div key={`${index}-${code}`} className="flex items-start gap-2">
                            <span className="w-16 shrink-0 pt-2 text-2xs font-semibold text-gray-500">Copy {index + 1}</span>
                            <div className="min-w-0 flex-1">
                              <input
                                value={code}
                                readOnly
                                aria-label={`Generated barcode for copy ${index + 1}`}
                                className="w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-1.5 font-mono text-sm tracking-wide text-gray-700 focus:outline-none"
                              />
                              {codeProblems[index] && <p className="mt-1 text-xs text-red-600">{codeProblems[index]}</p>}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                    {!codesLoading && !codeError && codes.length === 0 && (
                      <p className="text-xs text-gray-500">No barcodes generated yet. Press Regenerate.</p>
                    )}
                    <p className="text-2xs text-gray-500">
                      HHR + category code + author surname + 3-digit suffix. The shared backend service guarantees every copy gets a different code.
                    </p>
                  </>
                ) : (
                  <>
                    <div className="max-h-64 space-y-2 overflow-y-auto pr-1">
                      {Array.from({ length: count }).map((_, index) => (
                        <div key={index} className="flex items-start gap-2">
                          <span className="w-16 shrink-0 pt-2 text-2xs font-semibold text-gray-500">Copy {index + 1}</span>
                          <div className="min-w-0 flex-1">
                            <div className="flex gap-2">
                              <input
                                ref={(element) => { copyCodeInputRefs.current[index] = element; }}
                                value={codes[index] || ''}
                                onChange={(e) => updateCode(index, e.target.value.toUpperCase())}
                                onKeyDown={(e) => finishCodeEntry(index, e)}
                                maxLength={30}
                                autoComplete="off"
                                placeholder="Scan or type existing barcode"
                                aria-label={`Existing barcode for copy ${index + 1}`}
                                aria-invalid={Boolean(codeProblems[index])}
                                className="min-w-0 flex-1 rounded-lg border border-gray-300 px-3 py-1.5 font-mono text-sm tracking-wide focus:ring-2 focus:ring-[#8DC640] focus:outline-none"
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  setScanCopyIndex(index);
                                  setScanError('');
                                  setScanTarget('copy');
                                }}
                                disabled={saving || validatingCodes}
                                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[#8DC640]/60 bg-[#f6fbe7] px-2.5 py-1.5 text-2xs font-semibold text-[#2c430e] hover:bg-[#eef7d6] disabled:opacity-50"
                              >
                                <ScanLine className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
                                Scan
                              </button>
                            </div>
                            {codeProblems[index] && <p className="mt-1 text-xs text-red-600">{codeProblems[index]}</p>}
                          </div>
                        </div>
                      ))}
                    </div>
                    <p className="text-2xs text-gray-500">
                      Use a USB/Bluetooth scanner or type the barcode printed on the book. Duplicate codes are rejected and never replaced automatically.
                    </p>
                  </>
                )}
                {scanError && <p className="text-xs text-amber-700">{scanError}</p>}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2">
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1">Shelf Location</label>
                    <input
                      value={shelfLocation}
                      onChange={(e) => setShelfLocation(e.target.value)}
                      placeholder="e.g. Shelf B3"
                      className="w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-[#8DC640] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1">Initial Condition</label>
                    <select
                      value={initialCondition}
                      onChange={(e) => {
                        const value = e.target.value;
                        setInitialCondition(value);
                        if (value === 'GOOD') setDamageDescription('');
                      }}
                      className="w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-[#8DC640] focus:outline-none"
                    >
                      <option value="GOOD">Good — No visible damage</option>
                      <option value="FAIR">Fair — Minor wear or damage</option>
                      <option value="DAMAGED">Damaged — Visible damage that may affect use</option>
                      <option value="NEEDS_REPAIR">Needs Repair — Damage requiring repair before use</option>
                    </select>
                  </div>
                </div>
                {(initialCondition === 'DAMAGED' || initialCondition === 'NEEDS_REPAIR') && (
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1">Description of Pre-Existing Damage *</label>
                    <textarea
                      value={damageDescription}
                      onChange={(e) => setDamageDescription(e.target.value)}
                      placeholder="e.g. Torn pages, missing cover, water damage..."
                      rows="2"
                      className="w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-[#8DC640] focus:outline-none"
                    />
                  </div>
                )}
              </div>
              <div className="px-4 py-3 bg-gray-50/60 border-t border-gray-200 flex flex-wrap justify-end gap-2">
                <button type="button" onClick={goBackToBookSelection} className="px-4 py-2 border rounded-lg text-sm text-gray-600 hover:bg-gray-50">Back</button>
                <button type="button" onClick={onClose} className="px-4 py-2 border rounded-lg text-sm text-gray-600 hover:bg-gray-50">Cancel</button>
                <button
                  type="submit"
                  disabled={saving || validatingCodes || (barcodeMode === 'auto' && codesLoading) || codes.length !== count}
                  className="px-5 py-2 bg-[#8DC640] text-white rounded-lg text-sm font-semibold hover:bg-[#7ab332] transition disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {validatingCodes ? 'Checking barcodes…' : saving ? 'Saving...' : `Save ${count} cop${count === 1 ? 'y' : 'ies'}`}
                </button>
              </div>
            </div>
          </>
        )}

        {/* ====================================================================
            Success state after saving
            ==================================================================== */}
        {book && lastSaved && step === STEP_COPIES && (
          <div className="mt-4 rounded-xl border border-[#8DC640]/60 bg-[#f6fbe7] overflow-hidden shadow-sm">
            <div className="px-4 py-3 border-b border-[#8DC640]/40">
              <h4 className="text-sm font-bold text-[#2c430e] leading-tight">Copies saved successfully</h4>
              <p className="text-xs text-[#3f6115] mt-0.5">Each copy was registered with its own barcode against the selected book.</p>
            </div>
            <div className="p-4 space-y-3">
              <p className="text-sm text-gray-800"><span className="font-semibold">Book:</span> {lastSaved.title}</p>
              <div>
                <p className="text-sm text-gray-800 font-semibold">
                  {savedBarcodeLabels.length === 1 ? 'Saved barcode' : `Saved barcodes (${savedBarcodeLabels.length})`}
                </p>
                <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {savedBarcodeLabels.map((label) => (
                    <BarcodeLabel
                      key={label.code}
                      code={label.code}
                      dataUrl={label.dataUrl}
                      title={lastSaved.title}
                      compact
                    />
                  ))}
                </div>
              </div>
              <p className="text-xs text-[#3f6115]">Updated copy count: {book.total_copies ?? 0} cop{(book.total_copies ?? 0) === 1 ? 'y' : 'ies'} on record.</p>
            </div>
            <div className="px-4 py-3 bg-white/60 border-t border-[#8DC640]/40 flex flex-wrap justify-end gap-2">
              <button type="button" onClick={handleAddAnother} className="px-5 py-2 bg-[#8DC640] text-white rounded-lg text-sm font-semibold hover:bg-[#7ab332] transition">Add More Copies</button>
              <button type="button" onClick={onClose} className="px-4 py-2 border border-[#8DC640]/60 rounded-lg text-sm text-[#2c430e] hover:bg-[#f6fbe7]">Done</button>
            </div>
          </div>
        )}

        {/* Camera scanner for 'find' (ISBN/copy) or 'copy' barcode capture */}
        <RelabelScannerModal
          mode="capture"
          zIndex={60}
          open={scanTarget !== null}
          error=""
          onClose={() => setScanTarget(null)}
          onDetected={handleScanned}
        />
      </form>
    </Modal>
  );
};

export default AddBookCopyModal;
