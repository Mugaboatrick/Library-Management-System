import React, { useEffect, useRef, useState } from 'react';
import Modal from '../common/Modal';
import * as XLSX from 'xlsx';
import { bookService, categoryService, educationService, languageService, shelfLocationService } from '../../services';
import { downloadBookImportTemplate, BOOK_IMPORT_SHEET_NAME } from '../../utils/bookImportTemplate';
import { renderBarcodeDataUrl, downloadBarcodeImage } from '../../utils/barcode';
import { notifications as toast } from '../../utils/notifications';

const WIZARD_STEPS = ['Upload', 'Validation', 'Preview', 'Import', 'Results'];

const normalizeHeader = (value) => String(value ?? '')
  .trim()
  .toLowerCase()
  .replace(/[^a-z0-9]/g, '');

const getCellValue = (row, index) => {
  const cell = row?.[index];
  if (cell === null || cell === undefined || cell === '') return '';
  if (typeof cell === 'number' && Number.isFinite(cell)) {
    return Number.isInteger(cell) ? String(cell) : String(cell);
  }
  const value = typeof cell === 'object' ? cell.w ?? cell.v ?? cell.value ?? '' : cell;
  return String(value ?? '').trim();
};

const EXCEL_HEADER_ALIASES = {
  title: 'title',
  author: 'author',
  category: 'category',
  subject: 'subject',
  language: 'language',
  publisher: 'publisher',
  description: 'description',
  isbn: 'isbn',
  publicationyear: 'publish_year',
  educationalcategory: 'educational_category',
  classlevel: 'class_level',
  shelflocation: 'shelf_location',
  bookpricerwf: 'price_rwf',
  pricerwf: 'price_rwf',
  bookpriceusd: 'price_usd',
  priceusd: 'price_usd',
  bookprice: 'price',
  price: 'price',
  numberofcopies: 'copies',
  copies: 'copies',
};

const isExampleRow = (mapped) => /^\[example\]/i.test(String(mapped.title ?? '').trim());

const emptyValidation = () => ({
  totalRows: 0,
  validRows: [],
  invalidRows: 0,
  totalCopies: 0,
  valid: [],
  errors: [],
  duplicates: [],
});

const BulkImportWizard = ({ open, onClose, onCompleted, managedCats = [] }) => {
  const [phase, setPhase] = useState('upload');
  const [fileName, setFileName] = useState('');
  const [fileSize, setFileSize] = useState(0);
  const [validation, setValidation] = useState(emptyValidation());
  const [rowsToImport, setRowsToImport] = useState([]);
  const [duplicateHandling, setDuplicateHandling] = useState('block');
  const [importing, setImporting] = useState(false);
  const [progress, setProgress] = useState('');
  const [result, setResult] = useState(null);
  const [barcodes, setBarcodes] = useState([]);
  const [completed, setCompleted] = useState(false);
  const [error, setError] = useState('');
  const fileInputRef = useRef(null);

  const [shelfLocations, setShelfLocations] = useState([]);
  const [shelfLocationsLoading, setShelfLocationsLoading] = useState(true);
  const [eduCategories, setEduCategories] = useState([]);
  const [eduSecondaryClasses, setEduSecondaryClasses] = useState([]);
  const [eduVocationalLevels, setEduVocationalLevels] = useState([]);
  const [subjectsByCategory, setSubjectsByCategory] = useState({});
  const [managedCategories, setManagedCategories] = useState(managedCats);
  const [languages, setLanguages] = useState([]);

  useEffect(() => {
    if (!open) return undefined;
    let active = true;

    const loadOptions = async () => {
      setShelfLocationsLoading(true);
      try {
        const [shelfResponse, educationResponse, categoryTreeResponse, categoryListResponse, secondaryRes, vocationalRes, languageResponse] = await Promise.all([
          shelfLocationService.list(),
          educationService.listEducationalCategories(),
          categoryService.list(),
          categoryService.categories(),
          educationService.listSecondaryClasses(),
          educationService.listVocationalLevels(),
          languageService.active(),
        ]);
        if (!active) return;
        setShelfLocations(shelfResponse?.data?.data || []);
        setLanguages(languageResponse?.data?.data || []);
        setEduCategories(educationResponse?.data?.data || []);
        setEduSecondaryClasses(secondaryRes?.data?.data || []);
        setEduVocationalLevels(vocationalRes?.data?.data || []);
        setManagedCategories(categoryListResponse?.data?.data || managedCats || []);
        const grouped = {};
        (categoryTreeResponse?.data?.data || []).forEach((category) => {
          const byName = {};
          (category.subjects || []).forEach((subject) => {
            const key = String(subject.name).trim().toLowerCase();
            if (key && !byName[key]) byName[key] = subject.name;
          });
          grouped[category.name] = Object.values(byName).sort((a, b) => a.localeCompare(b));
        });
        setSubjectsByCategory(grouped);
      } catch (err) {
        if (active) toast.error('Failed to load bulk import reference data.');
      } finally {
        if (active) setShelfLocationsLoading(false);
      }
    };

    loadOptions();
    return () => { active = false; };
  }, [open, managedCats]);

  useEffect(() => {
    if (open) {
      setPhase('upload');
      setFileName('');
      setFileSize(0);
      setValidation(emptyValidation());
      setRowsToImport([]);
      setDuplicateHandling('block');
      setImporting(false);
      setProgress('');
      setResult(null);
      setBarcodes([]);
      setCompleted(false);
      setError('');
    }
  }, [open]);

  const downloadTemplate = async () => {
    try {
      await downloadBookImportTemplate({
        categories: managedCategories.length ? managedCategories : managedCats,
        subjectsByCategory,
        eduCategories,
        secondaryClasses: eduSecondaryClasses,
        vocationalLevels: eduVocationalLevels,
        shelfLocations,
        languages,
      });
      toast.success('Excel template downloaded.');
    } catch (err) {
      toast.error(err?.message || 'Unable to download the Excel template.');
    }
  };

  const parseExcelFile = async (file) => {
    const buffer = await file.arrayBuffer();
    const workbook = XLSX.read(buffer, { type: 'array' });
    const sheetName = workbook.SheetNames.find((name) => name.toLowerCase() === BOOK_IMPORT_SHEET_NAME.toLowerCase())
      || workbook.SheetNames.find((name) => name.toLowerCase() === 'books')
      || workbook.SheetNames.find((name) => name.toLowerCase() !== 'instructions' && name.toLowerCase() !== 'lists')
      || workbook.SheetNames[0];
    if (!sheetName) throw new Error('The workbook has no sheets.');
    const sheet = workbook.Sheets[sheetName];
    const sheetRows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: true });
    if (!sheetRows.length) throw new Error('The Books Import sheet is empty.');

    const headers = sheetRows[0].map((cell, index) => {
      const normalized = normalizeHeader(cell);
      return EXCEL_HEADER_ALIASES[normalized] || normalized;
    });
    const rows = [];
    for (let index = 1; index < sheetRows.length; index += 1) {
      const values = sheetRows[index] || [];
      const mapped = { rowNumber: index + 1 };
      headers.forEach((header, cellIndex) => {
        mapped[header] = getCellValue(values, cellIndex);
      });
      if (isExampleRow(mapped)) continue;
      if (['title', 'category', 'copies'].every((key) => !String(mapped[key] ?? '').trim())) continue;
      rows.push(mapped);
    }
    return rows;
  };

  const findShelfLocation = (value) => {
    const raw = String(value ?? '').trim();
    if (!raw) return null;
    const normalized = raw.toLowerCase();
    const labelMatch = raw.match(/^(.*)\(([^)]+)\)\s*$/);
    const numeric = Number(raw);
    return shelfLocations.find((location) => {
      if (Number(location.is_active) !== 1) return false;
      if (String(location.id) === String(numeric)) return true;
      if (String(location.code ?? '').toLowerCase() === normalized) return true;
      if (String(location.name ?? '').toLowerCase() === normalized) return true;
      if (`${location.name} (${location.code})`.toLowerCase() === normalized) return true;
      if (labelMatch) {
        const name = labelMatch[1].trim().toLowerCase();
        const code = labelMatch[2].trim().toLowerCase();
        return String(location.name ?? '').toLowerCase() === name || String(location.code ?? '').toLowerCase() === code;
      }
      return false;
    }) || null;
  };

  const buildBackendRows = (rows) => rows.map((mapped) => {
    const title = String(mapped.title ?? '').trim();
    const author = String(mapped.author ?? '').trim();
    const category = String(mapped.category ?? '').trim();
    const subject = String(mapped.subject ?? '').trim();
    const language = String(mapped.language ?? '').trim();
    const publisher = String(mapped.publisher ?? '').trim();
    const description = String(mapped.description ?? '').trim();
    const isbn = String(mapped.isbn ?? '').trim();
    const publishYear = String(mapped.publish_year ?? '').trim();
    const educationalCategory = String(mapped.educational_category ?? mapped.educationalcategory ?? '').trim();
    const classLevel = String(mapped.class_level ?? mapped.classlevel ?? mapped.grade_level ?? '').trim();
    const shelfLocation = String(mapped.shelf_location ?? mapped.shelflocation ?? '').trim();
    const copies = Number(mapped.copies);
    // Send the raw price so an invalid value reaches the backend and is
    // reported, instead of becoming NaN -> null in JSON and being ignored.
    const rawPrice = mapped.price_usd ?? mapped.price_rwf ?? mapped.price;
    const price = rawPrice === '' || rawPrice === null || rawPrice === undefined ? null : rawPrice;
    const currency_code = mapped.price_rwf !== undefined ? 'RWF' : 'USD';

    let educationalCategoryId = null;
    let educationalClassId = null;
    let vocationalLevelId = null;
    let gradeLevel = classLevel || null;

    const matchedEduCategory = educationalCategory
      ? eduCategories.find((item) => String(item.name ?? '').toLowerCase() === educationalCategory.toLowerCase())
      : null;
    if (matchedEduCategory) {
      educationalCategoryId = matchedEduCategory.id;
      if (matchedEduCategory.pathway === 'SECONDARY') {
        const selectedClass = eduSecondaryClasses.find((item) =>
          String(item.educational_category_id) === String(matchedEduCategory.id) &&
          String(item.name ?? '').toLowerCase() === classLevel.toLowerCase()
        );
        if (selectedClass) {
          educationalClassId = selectedClass.id;
          gradeLevel = selectedClass.name;
        }
      } else if (matchedEduCategory.pathway === 'VOCATIONAL') {
        const selectedLevel = eduVocationalLevels.find((item) =>
          String(item.educational_category_id) === String(matchedEduCategory.id) &&
          String(item.name ?? '').toLowerCase() === classLevel.toLowerCase()
        );
        if (selectedLevel) {
          vocationalLevelId = selectedLevel.id;
          gradeLevel = selectedLevel.name;
        }
      }
    }

    const shelf = findShelfLocation(shelfLocation);
    // Send both the name and the resolved id. The backend still re-validates,
    // so an unknown name produces a row-specific error instead of a silent
    // substitution or a different language being assigned.
    const matchedLanguage = language
      ? languages.find((item) => String(item.name ?? '').trim().toLowerCase() === language.toLowerCase())
      : null;

    return {
      row: mapped.rowNumber,
      title,
      author: author || null,
      category,
      subject: subject || null,
      language: language || null,
      language_id: matchedLanguage?.id ?? null,
      isbn: isbn || null,
      grade_level: gradeLevel || null,
      publisher: publisher || null,
      publish_year: publishYear || null,
      price,
      currency_code,
      shelf_location: shelfLocation || null,
      shelf_location_id: shelf?.id ?? null,
      description: description || null,
      condition: 'GOOD',
      copies,
      educational_category: educationalCategory || null,
      educational_category_id: educationalCategoryId,
      educational_class_id: educationalClassId,
      vocational_level_id: vocationalLevelId,
      class_level: classLevel || null,
    };
  });

  const runDryRun = async (rows) => {
    const response = await bookService.bulkImportBooks({
      books: rows,
      duplicate_handling: duplicateHandling,
      dryRun: true,
    });
    return response.data?.validation || emptyValidation();
  };

  const handleFileSelected = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setFileName(file.name);
    setFileSize(file.size);
    setError('');
    try {
      const rows = await parseExcelFile(file);
      if (!rows.length) {
        throw new Error('No book rows found. Fill the Books Import sheet. Rows whose Title starts with [EXAMPLE] are ignored.');
      }
      const backendRows = buildBackendRows(rows);
      const validationResult = await runDryRun(backendRows);
      setValidation(validationResult);
      const validRows = validationResult.valid || [];
      const duplicates = validationResult.duplicates || [];

      if ((validationResult.errors || []).length) {
        setPhase('validation');
        return;
      }
      if (duplicates.length && duplicateHandling === 'block') {
        setPhase('validation');
        return;
      }

      const rowsToImport = duplicateHandling === 'skip'
        ? validRows.filter((row) => !duplicates.some((duplicate) => Number(duplicate.row) === Number(row.row)))
        : validRows;
      setRowsToImport(rowsToImport);
      setPhase('validation');
    } catch (err) {
      setError(err?.response?.data?.message || err?.message || 'Unable to read the uploaded Excel file.');
      setPhase('validation');
    }
  };

  const handleReviewImport = () => {
    const validRows = validation.valid || [];
    const duplicates = validation.duplicates || [];
    if ((validation.errors || []).length) return;
    if (duplicates.length && duplicateHandling === 'block') return;

    const rowsToImport = duplicateHandling === 'skip'
      ? validRows.filter((row) => !duplicates.some((duplicate) => Number(duplicate.row) === Number(row.row)))
      : validRows;
    setRowsToImport(rowsToImport);
    setPhase('preview');
  };

  const startImport = async () => {
    if (!rowsToImport.length || importing) return;
    setImporting(true);
    setPhase('importing');
    setProgress('Creating book records and physical copies…');
    try {
      const books = rowsToImport.map((row) => ({
        ...row,
        preview_codes: Array.isArray(row.preview_codes) ? row.preview_codes : []
      }));
      const response = await bookService.bulkImportBooks({
        books,
        duplicate_handling: duplicateHandling,
        dryRun: false,
      });
      const data = response.data;
      if (!data?.success) {
        setError(data?.message || 'The bulk import could not be completed.');
        setPhase('validation');
        if (data?.validation) setValidation(data.validation);
        return;
      }

      setResult(data);
      setPhase('success');
      setProgress('Finalizing import…');
      const nextBarcodes = [];
      for (const book of data.books || []) {
        for (const copy of book.copies || []) {
          const label = {
            book_id: book.book_id,
            title: book.title,
            author: book.author,
            category: book.category,
            copy_id: copy.id,
            copy_code: copy.copy_code,
            barcode_payload: copy.barcode_payload,
            status: copy.status,
            dataUrl: null,
          };
          try {
            label.dataUrl = await renderBarcodeDataUrl(String(copy.copy_code), 'CODE128');
          } catch (err) {
            label.error = 'Barcode image could not be rendered.';
          }
          nextBarcodes.push(label);
        }
      }
      setBarcodes(nextBarcodes);
      setProgress('Import complete.');
      toast.success(data.message || 'Books imported successfully.');
    } catch (err) {
      setError(err?.response?.data?.message || err?.message || 'The bulk import failed.');
      setPhase('error');
    } finally {
      setImporting(false);
    }
  };

  const printLabels = async (labelsToPrint) => {
    if (!labelsToPrint.length) return;
    const printWindow = window.open('', 'HopeHavenBulkBarcodes');
    if (!printWindow) {
      toast.error('Your browser blocked the barcode print window.');
      return;
    }
    const items = labelsToPrint.map((label) => `
      <div class="label">
        <div class="title">${label.title || 'Untitled book'}</div>
        <img src="${label.dataUrl}" alt="Barcode ${label.copy_code}" />
        <div class="meta">${label.copy_code} · ${label.title || 'Untitled book'}</div>
      </div>
    `).join('');
    printWindow.document.write(`<!doctype html><html><head><style>
      @page { size: auto; margin: 8mm; }
      body { font-family: Arial, sans-serif; margin: 0; padding: 0; color: #111; }
      .sheet { display: grid; grid-template-columns: repeat(2, 90mm); gap: 6mm; }
      .label { border: 1px solid #999; border-radius: 4px; padding: 3mm; text-align: center; page-break-inside: avoid; }
      .label .title { font-size: 9px; font-weight: bold; margin-bottom: 1.5mm; }
      .label img { width: 82mm; height: 30mm; display: block; margin: 0 auto; }
      .label .meta { font-size: 8px; margin-top: 1.5mm; word-break: break-all; }
    </style></head><body><div class="sheet">${items}</div></body></html>`);
    printWindow.document.close();
    printWindow.focus();
    printWindow.onload = () => setTimeout(() => printWindow.print(), 250);
  };

  const handleDone = () => {
    setCompleted(true);
    onCompleted?.();
    onClose?.();
  };

  const hasBlockingValidationIssues = (validation.errors || []).length > 0 || ((validation.duplicates || []).length > 0 && duplicateHandling === 'block');
  const canImport = phase === 'preview' && !importing && rowsToImport.length > 0 && !hasBlockingValidationIssues;

  const summary = result?.summary || {};
  const createdBooks = Number(summary.createdBooks ?? result?.books?.length ?? 0);
  const createdCopies = Number(summary.createdCopies ?? 0);
  const barcodesGenerated = Number(summary.barcodesGenerated ?? createdCopies);
  const skippedOrRejected = Number(summary.skippedDuplicates ?? 0) + Number(summary.invalid ?? 0);

  const content = (() => {
    if (phase === 'upload') {
      return (
        <div className="space-y-6">
          <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
            <h3 className="text-sm font-bold uppercase tracking-wide text-[#3f6115]">Download Excel Template</h3>
            <p className="mt-1 text-xs text-gray-500">Download the current Add New Book template, fill in real books, then upload it back. Dropdowns use live Category, Subject, Educational Category, Class / Level, and Shelf Location values. Row 2 is an [EXAMPLE] row and is ignored on import.</p>
            <button type="button" onClick={downloadTemplate} disabled={shelfLocationsLoading} className="mt-4 rounded-lg bg-[#8DC640] px-4 py-2 text-sm font-semibold text-white hover:bg-[#7ab332] disabled:opacity-50">Download Excel Template</button>
          </div>
          <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
            <h3 className="text-sm font-bold uppercase tracking-wide text-[#3f6115]">Upload Completed Excel File</h3>
            <p className="mt-1 text-xs text-gray-500">Support: .xlsx and .csv. Book covers are not Excel columns — after import, open the book in Manage Books to upload a cover (maximum 5 MB). Barcodes are generated automatically for each physical copy.</p>
            <input ref={fileInputRef} type="file" accept=".xlsx,.xls,.csv" className="mt-4 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm file:mr-4 file:rounded-md file:border-0 file:bg-[#8DC640] file:px-3 file:py-2 file:text-white hover:bg-gray-50" onChange={handleFileSelected} />
            {fileName && <p className="mt-2 text-xs text-gray-500">{fileName} · {fileSize ? `${Math.max(1, Math.round(fileSize / 1024))} KB` : ''}</p>}
          </div>
        </div>
      );
    }

    if (phase === 'validation') {
      return (
        <div className="space-y-6">
          <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
            <h3 className="text-sm font-bold uppercase tracking-wide text-[#3f6115]">Validation Report</h3>
            <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="rounded-lg bg-gray-50 p-3"><p className="text-xs font-semibold text-gray-500">Valid books</p><p className="text-2xl font-bold text-gray-900">{(validation.valid || []).length}</p></div>
              <div className="rounded-lg bg-gray-50 p-3"><p className="text-xs font-semibold text-gray-500">Invalid rows</p><p className="text-2xl font-bold text-red-600">{validation.invalidRows}</p></div>
              <div className="rounded-lg bg-gray-50 p-3"><p className="text-xs font-semibold text-gray-500">Potential duplicates</p><p className="text-2xl font-bold text-amber-600">{validation.duplicates.length}</p></div>
            </div>
            <p className="mt-3 text-sm text-gray-600">Physical copies queued for import: <span className="font-bold text-gray-900">{validation.totalCopies}</span></p>
            {(validation.errors || []).length > 0 && (
              <div className="mt-4">
                <p className="text-sm font-semibold text-red-800">Invalid rows must be corrected before importing.</p>
                <div className="mt-2 max-h-72 overflow-y-auto rounded-lg border border-red-200">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-red-50"><tr><th className="px-3 py-2">Excel row</th><th className="px-3 py-2">Field</th><th className="px-3 py-2">Problem</th><th className="px-3 py-2">Correction</th></tr></thead>
                    <tbody>
                      {validation.errors.map((error, index) => (
                        <tr key={`${error.row}-${error.field}-${index}`} className="border-t border-red-100">
                          <td className="px-3 py-2">{error.row}</td><td className="px-3 py-2">{error.field}</td><td className="px-3 py-2">{error.problem}</td><td className="px-3 py-2">{error.correction}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
            {!(validation.errors || []).length && (validation.duplicates || []).length > 0 && (
              <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3">
                <p className="text-sm font-semibold text-amber-800">Potential duplicates found.</p>
                <div className="mt-2 space-y-1">
                  {validation.duplicates.map((duplicate, index) => (
                    <p key={`${duplicate.row}-${index}`} className="text-xs text-amber-900">{duplicate.row}: {duplicate.problem} Correction: {duplicate.correction}</p>
                  ))}
                </div>
                <label className="mt-3 block text-xs font-semibold text-gray-700">Duplicate handling</label>
                <select value={duplicateHandling} onChange={(event) => setDuplicateHandling(event.target.value)} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm">
                  <option value="block">Block import and review duplicates</option>
                  <option value="skip">Skip duplicate rows and import valid rows</option>
                </select>
              </div>
            )}
            {!(validation.errors || []).length && !(validation.duplicates || []).length && (
              <div className="mt-4 rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800">Validation completed successfully.</div>
            )}
            {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
            <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button type="button" onClick={() => setPhase('upload')} disabled={importing} className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50">Back to Upload</button>
              <button type="button" onClick={handleReviewImport} disabled={importing || (validation.errors || []).length > 0 || ((validation.duplicates || []).length > 0 && duplicateHandling === 'block')} className="rounded-lg bg-[#8DC640] px-4 py-2 text-sm font-semibold text-white hover:bg-[#7ab332] disabled:opacity-50">Review Import</button>
            </div>
          </div>
        </div>
      );
    }

    if (phase === 'preview') {
      return (
        <div className="space-y-6">
          <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
            <h3 className="text-sm font-bold uppercase tracking-wide text-[#3f6115]">Bulk Import Preview</h3>
            <p className="mt-1 text-xs text-gray-500">Review the rows that will be saved. No records are created until you confirm the import.</p>
            <div className="mt-4 overflow-x-auto rounded-lg border border-gray-200">
              <table className="w-full min-w-[1100px] text-left text-sm">
                <thead className="bg-gray-50">
                  <tr>
                    {['Title', 'Author', 'Category', 'Subject', 'Publisher', 'Educational Category', 'Class / Level', 'Shelf Location', 'Year', 'ISBN', 'Price (USD)', 'Copies', 'Generated Barcodes'].map((heading) => (
                      <th key={heading} className="px-3 py-2">{heading}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rowsToImport.map((row) => (
                    <tr key={row.row} className="border-t border-gray-100">
                      <td className="px-3 py-2 font-medium text-gray-900">{row.title}</td>
                      <td className="px-3 py-2 text-gray-700">{row.author || '—'}</td>
                      <td className="px-3 py-2 text-gray-700">{row.category}</td>
                      <td className="px-3 py-2 text-gray-700">{row.subject || '—'}</td>
                      <td className="px-3 py-2 text-gray-700">{row.publisher || '—'}</td>
                      <td className="px-3 py-2 text-gray-700">{row.educational_category || '—'}</td>
                      <td className="px-3 py-2 text-gray-700">{row.grade_level || row.class_level || '—'}</td>
                      <td className="px-3 py-2 text-gray-700">{row.shelf_location || '—'}</td>
                      <td className="px-3 py-2 text-gray-700">{row.publish_year || '—'}</td>
                      <td className="px-3 py-2 font-mono text-gray-700">{row.isbn || '—'}</td>
                      <td className="px-3 py-2 text-gray-700">{row.price == null ? '—' : `${row.currency_code === 'USD' ? '$' : ''}${Number(row.price).toLocaleString('en-US', { minimumFractionDigits: row.currency_code === 'USD' ? 2 : 0, maximumFractionDigits: 2 })} ${row.currency_code || 'USD'}`}</td>
                      <td className="px-3 py-2 font-semibold text-gray-900">{row.copies}</td>
                      <td className="px-3 py-2">
                        {Array.isArray(row.preview_codes) && row.preview_codes.length > 0 ? (
                          <div className="flex max-w-[260px] flex-wrap gap-1">
                            {row.preview_codes.map((code) => (
                              <span key={code} className="rounded bg-gray-100 px-1.5 py-0.5 font-mono text-2xs text-gray-700">{code}</span>
                            ))}
                          </div>
                        ) : (
                          <span className="text-xs text-gray-500">Generated at import</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {rowsToImport.some((row) => row.price != null && Number.isFinite(Number(row.price))) && (
              <p className="mt-3 text-xs text-gray-500">Compensation uses the book price and its recorded currency: Damaged = 50%, Severely Damaged = 100%, Lost = 100%. Those amounts are not imported as separate fields.</p>
            )}
            <div className="mt-4 flex flex-wrap gap-4 text-sm text-gray-700">
              <p>Book records to create: <span className="font-bold text-gray-900">{rowsToImport.length}</span></p>
              <p>Physical copies to create: <span className="font-bold text-gray-900">{rowsToImport.reduce((sum, row) => sum + Number(row.copies || 0), 0)}</span></p>
            </div>
          </div>
          <div className="flex flex-col-reverse gap-3 pt-4 sm:flex-row sm:justify-between">
            <button type="button" onClick={onClose} disabled={importing} className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50">Cancel</button>
            <button type="button" onClick={() => setPhase('upload')} disabled={importing} className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50">Back to Upload</button>
            <button type="button" onClick={startImport} disabled={!canImport || importing} className={`rounded-lg px-5 py-2 text-sm font-semibold text-white transition ${canImport && !importing ? 'bg-[#8DC640] hover:bg-[#7ab332]' : 'bg-gray-400'}`}>
              {importing ? 'Importing…' : 'Import Books and Generate Barcodes'}
            </button>
          </div>
        </div>
      );
    }

    if (phase === 'importing') {
      return (
        <div className="rounded-xl border border-gray-200 bg-white p-8 text-center shadow-sm">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[#8DC640]/15"><div className="h-8 w-8 animate-spin rounded-full border-4 border-[#8DC640]/30 border-t-[#8DC640]" /></div>
          <h3 className="mt-4 text-lg font-bold text-gray-900">Importing books…</h3>
          <p className="mt-1 text-sm text-gray-600">{progress}</p>
          <p className="mt-2 text-xs text-gray-500">The librarian is creating bibliographic records and physical copies in a single database transaction.</p>
        </div>
      );
    }

    if (phase === 'success') {
      const doneReady = Boolean(barcodes.length) && Boolean(result?.success);
      return (
        <div className="space-y-6">
          <div className="rounded-xl border border-green-300 bg-green-50 p-5">
            <h3 className="text-lg font-bold text-green-900">Bulk Import Successful</h3>
            <p className="mt-1 text-sm text-green-800">{result?.message || 'The books and physical copies were saved.'}</p>
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="rounded-lg bg-white p-3"><p className="text-xs font-semibold text-gray-500">Book records created</p><p className="text-2xl font-bold text-gray-900">{createdBooks}</p></div>
              <div className="rounded-lg bg-white p-3"><p className="text-xs font-semibold text-gray-500">Physical copies created</p><p className="text-2xl font-bold text-gray-900">{createdCopies}</p></div>
              <div className="rounded-lg bg-white p-3"><p className="text-xs font-semibold text-gray-500">Barcodes generated</p><p className="text-2xl font-bold text-gray-900">{barcodesGenerated}</p></div>
            </div>
            <p className="mt-3 text-xs text-green-700">Skipped or rejected rows: {skippedOrRejected}. Warnings requiring attention: none.</p>
          </div>

          <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold uppercase tracking-wide text-[#3f6115]">Barcode Review and Printing</h3>
                <p className="mt-1 text-xs text-gray-500">Every physical copy has a persistent database barcode. Use these labels for the shelf or circulation desk.</p>
              </div>
              <button type="button" onClick={() => printLabels(barcodes)} disabled={!barcodes.length} className="rounded-lg bg-[#8DC640] px-4 py-2 text-sm font-semibold text-white hover:bg-[#7ab332] disabled:opacity-50">Print Barcodes</button>
            </div>
            <div className="mt-4 max-h-96 overflow-y-auto rounded-lg border border-gray-200">
              <table className="w-full text-left text-sm">
                <thead className="bg-gray-50"><tr><th className="px-3 py-2">Title</th><th className="px-3 py-2">Copy</th><th className="px-3 py-2">Barcode</th><th className="px-3 py-2">Image</th></tr></thead>
                <tbody>
                  {barcodes.map((label) => (
                    <tr key={label.copy_id} className="border-t border-gray-100">
                      <td className="px-3 py-2 font-medium text-gray-900">{label.title}</td>
                      <td className="px-3 py-2 font-mono text-gray-700">{label.copy_code}</td>
                      <td className="px-3 py-2 font-mono text-gray-700">{label.copy_code}</td>
                      <td className="px-3 py-2"><img src={label.dataUrl} alt={`Barcode ${label.copy_code}`} className="h-10 w-24 object-contain" /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              <button type="button" onClick={() => downloadBarcodeImage(barcodes[0])} disabled={!barcodes[0]} className="rounded-lg border border-gray-300 px-3 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50">Download Barcode PNG</button>
              {barcodes.map((label) => (
                <button key={label.copy_id} type="button" onClick={() => printLabels([label])} disabled={!label.dataUrl} className="rounded-lg border border-gray-300 px-3 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50">Print Label {label.copy_code}</button>
              ))}
            </div>
          </div>

          <div className="flex justify-end">
            <button type="button" onClick={handleDone} disabled={!doneReady} className="rounded-lg bg-[#3f6115] px-6 py-3 text-sm font-bold text-white hover:bg-green-800 disabled:bg-gray-400">Done</button>
          </div>
        </div>
      );
    }

    if (phase === 'error') {
      return (
        <div className="space-y-6">
          <div className="rounded-xl border border-red-300 bg-red-50 p-5">
            <h3 className="text-lg font-bold text-red-900">Bulk Import Failed</h3>
            <p className="mt-1 text-sm text-red-800">{error}</p>
          </div>
          <div className="flex justify-end">
            <button type="button" onClick={() => setPhase('upload')} className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50">Back to Upload</button>
          </div>
        </div>
      );
    }

    return null;
  })();

  return (
    <Modal open={open} onClose={onClose} title="Import Books from Excel" size="xl">
      <div className="space-y-6">
        <div className="flex flex-wrap items-center gap-2">
          {WIZARD_STEPS.map((step) => (
            <span key={step} className={`rounded-full px-3 py-1 text-xs font-semibold ${phase === step.toLowerCase() || (step === 'Import' && phase === 'importing') || (step === 'Results' && phase === 'success') ? 'bg-[#8DC640] text-white' : 'bg-gray-100 text-gray-500'}`}>{step}</span>
          ))}
        </div>
        {content}
      </div>
    </Modal>
  );
};

export default BulkImportWizard;
