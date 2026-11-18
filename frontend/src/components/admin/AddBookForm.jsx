import React, { useCallback, useEffect, useRef, useState, forwardRef, useImperativeHandle } from 'react';
import { bookService, ebookService, educationService, languageService, shelfLocationService } from '../../services';
import { notifications as toast } from '../../utils/notifications';
import { isValidISBN } from '../../utils/isbn';
import { useManagedCategories } from '../../hooks/useManagedCategories';
import { publicUrl } from '../../services';
import { ACCESS_MODES } from '../../utils/ebookAccess';
import { formatCurrency } from '../../utils/currency';
import { fillMissingBarcodes } from '../../utils/barcodeAssignments';
import { useNotifications } from '../../context/NotificationContext';
import { Link } from 'react-router-dom';
import { ChevronRight, Plus, RefreshCw, ScanLine } from 'lucide-react';
import BarcodeEntryMode from './BarcodeEntryMode';
import LanguageSelect from './LanguageSelect';
import RelabelScannerModal from './RelabelScannerModal';

const initialForm = {
  title: '',
  author: '',
  category: '',
  subject: '',
  language_id: '',
  publisher: '',
  description: '',
  grade_level: '',
  publish_year: '',
  isbn: '',
  price: '',
  shelf_location: '',
  barcode: ''
};

const AddBookForm = forwardRef(({ onSave, onCancel, onBookCreated, prefillTitle, prefillAuthor, book = null }, ref) => {
  const { confirm } = useNotifications();
  const isEditing = Boolean(book);
  const isEbook = book?.type === 'ebook';
  const isNewPhysicalBook = !isEditing && !isEbook;
  const originalIsbn = book?.isbn || '';
  const initialValues = {
    ...initialForm,
    title: book?.title || prefillTitle || '',
    author: book?.author || prefillAuthor || '',
    category: book?.category || book?.section || '',
    subject: book?.subject || '',
    language_id: book?.language_id ? String(book.language_id) : '',
    publisher: book?.publisher || '',
    description: book?.description || '',
    grade_level: book
      ? (book.grade_level || book.level || '')
      : initialForm.grade_level,
    publish_year: book?.publish_year ? String(book.publish_year) : '',
    isbn: originalIsbn,
    price: book?.currency_code === 'USD' && book?.price !== null && book?.price !== undefined
      ? String(book.price)
      : '',
    shelf_location: book?.shelf_location || '',
    shelf_location_id: book?.shelf_location_id ? String(book.shelf_location_id) : '',
    barcode: book?.book_barcode || book?.barcode || '',
    access_mode: book?.access_mode || 'READ_ONLY',
  };
  const { managedCats, subjectsFor, reload } = useManagedCategories();
  const [form, setForm] = useState(initialValues);
  const [step, setStep] = useState(1);
  const [stepOneErrors, setStepOneErrors] = useState({});
  const [copyEntries, setCopyEntries] = useState(() => [{
    copy_code: '',
    initial_condition: 'GOOD',
    initial_damage_description: ''
  }]);
  const [copyErrors, setCopyErrors] = useState([]);
  const initialCopyEntriesSnapshot = useRef(JSON.stringify(copyEntries));
  // One input ref per copy. USB scanners are HID keyboards, so the decoded
  // barcode is typed into whichever barcode field currently has focus.
  const copyCodeInputRefs = useRef([]);
  const copyCodeCheckSeq = useRef({});

  // Step 1 is persisted before the librarian reaches Step 2. The ref holds the
  // id synchronously so a double click can never create a second book record.
  const createdBookIdRef = useRef(null);
  const savedBookPayloadRef = useRef(null);
  const stepOneInFlightRef = useRef(false);
  const [createdBookId, setCreatedBookId] = useState(null);
  const [stepOneSaving, setStepOneSaving] = useState(false);
  const [stepOneSaveError, setStepOneSaveError] = useState('');

  const [barcodeMode, setBarcodeMode] = useState('auto');
  const [codeValidation, setCodeValidation] = useState({});
  const [codesLoading, setCodesLoading] = useState(false);
  const [autoReloadKey, setAutoReloadKey] = useState(0);
  const [copyCodeError, setCopyCodeError] = useState('');
  const [scanCopyIndex, setScanCopyIndex] = useState(null);
  const [scanError, setScanError] = useState('');

  const [saving, setSaving] = useState(false);
  const [scanningBarcode, setScanningBarcode] = useState(false);
  const [barcodePreview, setBarcodePreview] = useState('');
  const [barcodeError, setBarcodeError] = useState('');
  const [coverFile, setCoverFile] = useState(null);
  const [coverPreview, setCoverPreview] = useState(book?.cover_image ? publicUrl(book.cover_image) : '');
  const [isbnError, setIsbnError] = useState('');
  const coverInputRef = useRef(null);
  const [authorSuggestions, setAuthorSuggestions] = useState([]);
  const [authorSuggestionTitles, setAuthorSuggestionTitles] = useState({});
  const [authorSuggestionGroups, setAuthorSuggestionGroups] = useState({});
  const [publisherSuggestions, setPublisherSuggestions] = useState([]);
  const [titleSuggestions, setTitleSuggestions] = useState([]);
  const [metadataSearchStatus, setMetadataSearchStatus] = useState('idle');
  const [externalMetadataUnavailable, setExternalMetadataUnavailable] = useState(false);
  const [libraryMetadataUnavailable, setLibraryMetadataUnavailable] = useState(false);
  const [activeMetadataField, setActiveMetadataField] = useState('');
  const [suggestionIndex, setSuggestionIndex] = useState(-1);
  const metadataRequestId = useRef(0);
  const managedSubs = subjectsFor(form.category);
  const selectedCategoryCode = managedCats.find((category) => category.name === form.category)?.code || '';
  const [initialFormSnapshot, setInitialFormSnapshot] = useState(JSON.stringify(initialValues));
  const [eduCategories, setEduCategories] = useState([]);
  const [eduSecondaryClasses, setEduSecondaryClasses] = useState([]);
  const [eduVocationalLevels, setEduVocationalLevels] = useState([]);
  const [eduVocationalPrograms, setEduVocationalPrograms] = useState([]);
  const [eduLoading, setEduLoading] = useState(false);
  const [shelfLocations, setShelfLocations] = useState([]);
  const [shelfLocationsLoading, setShelfLocationsLoading] = useState(true);
  const [shelfLocationsError, setShelfLocationsError] = useState('');
  // All languages are loaded so a book whose language was later deactivated
  // still displays and keeps that assignment. New books only see active ones.
  const [languages, setLanguages] = useState([]);
  const [languagesLoading, setLanguagesLoading] = useState(true);
  const languageOptions = languages.filter(
    (language) => Number(language.is_active) === 1 || String(language.id) === String(form.language_id)
  );
  const [eduSelectedCategoryId, setEduSelectedCategoryId] = useState('');
  const [eduSelectedClassId, setEduSelectedClassId] = useState('');
  const [eduSelectedLevelId, setEduSelectedLevelId] = useState('');
  const [eduSelectedProgramId, setEduSelectedProgramId] = useState('');
  const hasUnsavedChanges = JSON.stringify(form) !== initialFormSnapshot ||
    JSON.stringify(copyEntries) !== initialCopyEntriesSnapshot.current || !!coverFile;
  const eduSelectedCategory = eduCategories.find((c) => String(c.id) === String(eduSelectedCategoryId)) || null;
  const eduSelectedClassOrLevel =
    eduSelectedCategory?.pathway === 'SECONDARY'
      ? eduSecondaryClasses.find((c) => String(c.id) === String(eduSelectedClassId)) || null
      : eduVocationalLevels.find((l) => String(l.id) === String(eduSelectedLevelId)) || null;
  const eduClassOptions =
    eduSelectedCategory?.pathway === 'SECONDARY'
      ? eduSecondaryClasses
          .filter((c) => String(c.educational_category_id) === String(eduSelectedCategoryId))
          .map((c) => ({ id: c.id, name: c.name }))
      : eduSelectedCategory?.pathway === 'VOCATIONAL'
        ? eduVocationalLevels
            .filter((l) => String(l.educational_category_id) === String(eduSelectedCategoryId))
            .map((l) => ({ id: l.id, name: l.name }))
        : [];
  const eduSelectedClassLevel =
    eduSelectedCategory?.pathway === 'SECONDARY'
      ? eduSelectedClassOrLevel?.name || ''
      : eduSelectedClassOrLevel?.name || '';
  const eduVocationalProgramsForLevel = eduVocationalPrograms.filter(
    (program) => String(program.vocational_level_id) === String(eduSelectedLevelId)
  );
  const eduSelectedProgram =
    eduVocationalProgramsForLevel.find((program) => String(program.id) === String(eduSelectedProgramId)) || null;

  useEffect(() => {
    if (!eduCategories.length) return;
    const grade = String(form.grade_level || '').trim();
    if (/^S[1-6]$/.test(grade)) {
      const secondaryCategory = eduCategories.find((c) => c.pathway === 'SECONDARY');
      const secondaryClass = secondaryCategory
        ? eduSecondaryClasses.find(
            (c) => String(c.educational_category_id) === String(secondaryCategory.id) && String(c.name) === grade
          )
        : null;
      if (secondaryCategory && secondaryClass) {
        setEduSelectedCategoryId(String(secondaryCategory.id));
        setEduSelectedClassId(String(secondaryClass.id));
        setEduSelectedLevelId('');
        setForm((prev) => ({ ...prev, grade_level: grade }));
      }
      return;
    }
    const vocationalMatch = /^Level [3-5]$/.exec(grade);
    if (vocationalMatch) {
      const vocationalCategory = eduCategories.find((c) => c.pathway === 'VOCATIONAL');
      const vocationalLevel = vocationalCategory
        ? eduVocationalLevels.find(
            (l) => String(l.educational_category_id) === String(vocationalCategory.id) && String(l.name) === grade
          )
        : null;
      if (vocationalCategory && vocationalLevel) {
        setEduSelectedCategoryId(String(vocationalCategory.id));
        setEduSelectedClassId('');
        setEduSelectedLevelId(String(vocationalLevel.id));
        setForm((prev) => ({ ...prev, grade_level: grade }));
      }
    }
  }, [eduCategories, eduSecondaryClasses, eduVocationalLevels, form.grade_level]);

  useEffect(() => {
    reload();
  }, [reload]);

  useEffect(() => {
    let active = true;
    languageService.list()
      .then((response) => {
        if (active) setLanguages(response.data?.data || []);
      })
      .catch((error) => {
        if (active) {
          toast.error(error.response?.data?.message || 'Unable to load languages.');
        }
      })
      .finally(() => {
        if (active) setLanguagesLoading(false);
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    shelfLocationService.list()
      .then((response) => {
        if (active) setShelfLocations(response.data?.data || []);
      })
      .catch((error) => {
        if (!active) return;
        const message = error.response?.data?.message || 'Unable to load shelf locations.';
        setShelfLocationsError(message);
        toast.error(message);
      })
      .finally(() => {
        if (active) setShelfLocationsLoading(false);
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const requestId = ++metadataRequestId.current;
    const title = form.title.trim();
    if (title.length < 3) {
      setTitleSuggestions([]);
      setAuthorSuggestions([]);
      setAuthorSuggestionTitles({});
      setAuthorSuggestionGroups({});
      setPublisherSuggestions([]);
      setMetadataSearchStatus('idle');
      setExternalMetadataUnavailable(false);
      setLibraryMetadataUnavailable(false);
      setSuggestionIndex(-1);
      return undefined;
    }

    setTitleSuggestions([]);
    setAuthorSuggestions([]);
    setAuthorSuggestionTitles({});
    setAuthorSuggestionGroups({});
    setPublisherSuggestions([]);
    setMetadataSearchStatus('loading');
    setExternalMetadataUnavailable(false);
    setLibraryMetadataUnavailable(false);
    setSuggestionIndex(-1);
    const timeout = setTimeout(async () => {
      try {
        const res = await bookService.metadataSuggestions(title, isValidISBN(form.isbn) ? form.isbn : '');
        if (metadataRequestId.current !== requestId) return;
        const {
          books = [],
          authors = [],
          author_matches: authorMatches = [],
          author_groups: authorGroups = [],
          publishers = [],
          external_unavailable: externalUnavailable = false,
          library_unavailable: libraryUnavailable = false
        } = res.data?.data || {};
        setTitleSuggestions(books);
        const individualAuthors = [...authors];
        const groupSuggestions = authorGroups
          .filter((group) => Array.isArray(group.authors) && group.authors.length > 1)
          .map((group) => ({
            value: group.authors.join(', '),
            title: group.title,
          }));
        const suggestions = [...individualAuthors];
        for (const group of groupSuggestions) {
          if (!suggestions.some((suggestion) => suggestion.toLowerCase() === group.value.toLowerCase())) {
            suggestions.push(group.value);
          }
        }
        setAuthorSuggestions(suggestions);
        setAuthorSuggestionTitles(Object.fromEntries(
          [
            ...authorMatches.map((match) => [
            String(match.name || '').toLowerCase(),
            Array.isArray(match.titles) ? match.titles : [],
            ]),
            ...groupSuggestions.map((group) => [group.value.toLowerCase(), [group.title]]),
          ]
        ));
        setAuthorSuggestionGroups(Object.fromEntries(
          groupSuggestions.map((group) => [group.value.toLowerCase(), true])
        ));
        setPublisherSuggestions(publishers);
        setExternalMetadataUnavailable(externalUnavailable);
        setLibraryMetadataUnavailable(libraryUnavailable);
        setMetadataSearchStatus(books.length || authors.length || publishers.length ? 'ready' : 'empty');
      } catch (error) {
        if (metadataRequestId.current !== requestId) return;
        console.error('Book metadata suggestions error:', error);
        setTitleSuggestions([]);
        setAuthorSuggestions([]);
        setAuthorSuggestionTitles({});
        setAuthorSuggestionGroups({});
        setPublisherSuggestions([]);
        setMetadataSearchStatus('error');
      }
    }, 450);

    return () => {
      clearTimeout(timeout);
      metadataRequestId.current += 1;
    };
  }, [form.title, form.isbn]);

  useEffect(() => {
    if (!coverFile) return undefined;
    const url = URL.createObjectURL(coverFile);
    setCoverPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [coverFile]);

  useEffect(() => {
    let active = true;
    const loadEducation = async () => {
      setEduLoading(true);
      try {
        const [categoriesRes, secondaryClassesRes, vocationalLevelsRes, vocationalProgramsRes] = await Promise.all([
          educationService.listEducationalCategories(),
          educationService.listSecondaryClasses(),
          educationService.listVocationalLevels(),
          educationService.listVocationalPrograms(),
        ]);
        if (!active) return;
        setEduCategories(categoriesRes.data?.data || []);
        setEduSecondaryClasses(secondaryClassesRes.data?.data || []);
        setEduVocationalLevels(vocationalLevelsRes.data?.data || []);
        setEduVocationalPrograms(vocationalProgramsRes.data?.data || []);
      } catch (err) {
        if (active) console.error('Failed to load educational structure for Add Book', err);
      } finally {
        if (active) setEduLoading(false);
      }
    };
    loadEducation();
    return () => { active = false; };
  }, []);

  const requestClose = async () => {
    const message = createdBookIdRef.current
      ? 'The book record is already saved. Close without adding its physical copies?'
      : 'Discard the unsaved book changes?';
    if (hasUnsavedChanges && !(await confirm({
      title: 'Discard book changes?',
      message,
      confirmText: 'Discard changes',
      tone: 'warning'
    }))) return;
    if (onCancel) onCancel();
  };

  useImperativeHandle(ref, () => ({
    requestClose
  }), [requestClose]);

  const applySuggestion = (field, value) => {
    setForm((current) => ({ ...current, [field]: value }));
    setActiveMetadataField('');
    setSuggestionIndex(-1);
  };

  // Selecting a title is the deliberate confirmation step. It changes only the
  // title and refreshes the author suggestions from that exact record; the
  // Author field is never overwritten until the librarian selects an author.
  const selectTitleSuggestion = (book) => {
    const title = String(book?.title || '').trim().slice(0, 255);
    setForm((current) => ({ ...current, title }));
    const authors = Array.isArray(book?.authors) ? book.authors : [];
    const groupSuggestion = authors.length > 1 ? authors.join(', ') : '';
    setAuthorSuggestions(groupSuggestion ? [...authors, groupSuggestion] : authors);
    setAuthorSuggestionTitles(Object.fromEntries(
      [
        ...authors.map((author) => [String(author).toLowerCase(), [title]]),
        ...(groupSuggestion ? [[groupSuggestion.toLowerCase(), [title]]] : []),
      ]
    ));
    setAuthorSuggestionGroups(groupSuggestion ? { [groupSuggestion.toLowerCase()]: true } : {});
    setPublisherSuggestions(book?.publisher ? [book.publisher] : []);
    setActiveMetadataField('');
    setSuggestionIndex(-1);
  };

  const moveSuggestion = (event, count) => {
    if (!count) return false;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setSuggestionIndex((current) => (current + 1) % count);
      return true;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      setSuggestionIndex((current) => (current <= 0 ? count - 1 : current - 1));
      return true;
    }
    return false;
  };

  const handleTitleKeyDown = (event) => {
    if (event.key === 'Escape') {
      setActiveMetadataField('');
      setSuggestionIndex(-1);
      return;
    }
    if (metadataSearchStatus !== 'ready' || titleSuggestions.length === 0) return;
    if (moveSuggestion(event, titleSuggestions.length)) return;
    if (event.key === 'Enter' && activeMetadataField === 'title' && suggestionIndex >= 0) {
      event.preventDefault();
      selectTitleSuggestion(titleSuggestions[suggestionIndex]);
    }
  };

  const handleFieldKeyDown = (event, values, field) => {
    if (event.key === 'Escape') {
      setActiveMetadataField('');
      setSuggestionIndex(-1);
      return;
    }
    if (moveSuggestion(event, values.length)) return;
    if (event.key === 'Enter' && activeMetadataField === field && suggestionIndex >= 0) {
      event.preventDefault();
      applySuggestion(field, values[suggestionIndex]);
    }
  };

  const renderSuggestions = (values, field, listId = `${field}-suggestions`) => (
    activeMetadataField === field && values.length > 0 && (
      <div id={listId} role="listbox" className="absolute z-20 mt-1 max-h-40 w-full overflow-y-auto rounded-lg border border-gray-200 bg-white py-1 shadow-lg">
        {values.map((value, index) => (
          <button
            key={value}
            id={`${field}-suggestion-${index}`}
            type="button"
            role="option"
            aria-selected={suggestionIndex === index}
            onMouseDown={(event) => event.preventDefault()}
            onMouseEnter={() => setSuggestionIndex(index)}
            onClick={() => applySuggestion(field, value)}
            className={`block w-full px-3 py-2 text-left text-sm transition ${
              suggestionIndex === index ? 'bg-green-50 text-[#3f6115]' : 'text-gray-700 hover:bg-green-50'
            }`}
          >
            {value}
          </button>
        ))}
      </div>
    )
  );

  const renderAuthorSuggestions = () => (
    activeMetadataField === 'author' && authorSuggestions.length > 0 && (
      <div id="author-suggestions" role="listbox" className="absolute z-20 mt-1 max-h-48 w-full overflow-y-auto rounded-lg border border-gray-200 bg-white py-1 shadow-lg">
        {authorSuggestions.map((author, index) => {
          const titles = authorSuggestionTitles[author.toLowerCase()] || [];
          return (
            <button
              key={author}
              id={`author-suggestion-${index}`}
              type="button"
              role="option"
              aria-selected={suggestionIndex === index}
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => setSuggestionIndex(index)}
              onClick={() => applySuggestion('author', author)}
              className={`block w-full px-3 py-2 text-left transition ${
                suggestionIndex === index ? 'bg-green-50 text-[#3f6115]' : 'text-gray-700 hover:bg-green-50'
              }`}
            >
              <span className="block text-sm">{author}</span>
              {authorSuggestionGroups[author.toLowerCase()] && (
                <span className="mt-0.5 block text-2xs font-medium text-[#3f6115]">
                  Select all listed authors
                </span>
              )}
              {titles.length > 0 && (
                <span className="mt-0.5 block truncate text-2xs text-gray-500">
                  {titles.join(' · ')}
                </span>
              )}
            </button>
          );
        })}
      </div>
    )
  );

  const renderTitleSuggestions = () => {
    if (activeMetadataField !== 'title' || form.title.trim().length < 3) return null;
    return (
      <div
        id="book-title-suggestions"
        role="listbox"
        aria-label="Book title suggestions"
        className="absolute z-30 mt-1 max-h-72 w-full overflow-y-auto rounded-lg border border-gray-200 bg-white shadow-lg"
      >
        {metadataSearchStatus === 'loading' && (
          <div role="status" className="flex items-center gap-2 px-3 py-2.5 text-sm text-gray-500">
            <RefreshCw className="h-4 w-4 animate-spin" strokeWidth={1.9} aria-hidden="true" />
            Searching Google Books…
          </div>
        )}
        {metadataSearchStatus === 'error' && (
          <p role="status" className="px-3 py-2.5 text-xs text-amber-700">
            Suggestions are temporarily unavailable. You can continue entering the title and author manually.
          </p>
        )}
        {metadataSearchStatus === 'empty' && (
          <p role="status" className="px-3 py-2.5 text-xs text-gray-500">
            {externalMetadataUnavailable
              ? libraryMetadataUnavailable
                ? 'Google Books and library suggestions are unavailable. You can enter the book manually.'
                : 'Google Books is unavailable and no matching library title was found. You can enter the book manually.'
              : 'No matching book titles found. Check the spelling or enter the book manually.'}
          </p>
        )}
        {metadataSearchStatus === 'ready' && titleSuggestions.map((book, index) => (
          <button
            key={`${book.title}-${book.author}-${book.publisher}-${index}`}
            id={`title-suggestion-${index}`}
            type="button"
            role="option"
            aria-selected={suggestionIndex === index}
            onMouseDown={(event) => event.preventDefault()}
            onMouseEnter={() => setSuggestionIndex(index)}
            onClick={() => selectTitleSuggestion(book)}
            className={`block w-full border-b border-gray-100 px-3 py-2 text-left transition last:border-b-0 ${
              suggestionIndex === index ? 'bg-green-50' : 'hover:bg-green-50'
            }`}
          >
            <span className="flex items-start justify-between gap-2">
              <span className="min-w-0 text-sm font-semibold text-gray-800">{book.title}</span>
              {book.source === 'library' && (
                <span className="shrink-0 rounded-full bg-emerald-50 px-2 py-0.5 text-2xs font-bold text-emerald-700 ring-1 ring-emerald-200">
                  IN LIBRARY
                </span>
              )}
            </span>
            <span className="mt-0.5 block text-xs text-gray-600">
              {book.authors?.length ? book.authors.join(', ') : 'No author information — enter manually'}
            </span>
            {(book.publisher || book.year) && (
              <span className="mt-0.5 block text-2xs text-gray-400">
                {[book.publisher, book.year].filter(Boolean).join(' · ')}
              </span>
            )}
          </button>
        ))}
        {metadataSearchStatus === 'ready' && externalMetadataUnavailable && (
          <p className="px-3 py-2 text-2xs text-gray-500">
            Google Books is unavailable; showing matching titles already in this library.
          </p>
        )}
      </div>
    );
  };

  const handleEduCategoryChange = (e) => {
    setEduSelectedCategoryId(e.target.value);
    setEduSelectedClassId('');
    setEduSelectedLevelId('');
    setEduSelectedProgramId('');
    setForm((prev) => ({ ...prev, grade_level: '' }));
  };

  const handleEduClassLevelChange = (e) => {
    const value = e.target.value;
    if (eduSelectedCategory?.pathway === 'SECONDARY') {
      const selectedClass =
        eduSecondaryClasses.find(
          (c) => String(c.educational_category_id) === String(eduSelectedCategoryId) && String(c.id) === String(value)
        ) || null;
      setEduSelectedClassId(value);
      setEduSelectedLevelId('');
      setEduSelectedProgramId('');
      setForm((prev) => ({ ...prev, grade_level: selectedClass?.name || '' }));
      return;
    }
    if (eduSelectedCategory?.pathway === 'VOCATIONAL') {
      const selectedLevel =
        eduVocationalLevels.find(
          (l) => String(l.educational_category_id) === String(eduSelectedCategoryId) && String(l.id) === String(value)
        ) || null;
      setEduSelectedClassId('');
      setEduSelectedLevelId(value);
      setEduSelectedProgramId('');
      setForm((prev) => ({ ...prev, grade_level: selectedLevel?.name || '' }));
    }
  };

  const handleEduProgramChange = (e) => {
    setEduSelectedProgramId(e.target.value);
  };

  const validateBookInformation = () => {
    const errors = {};
    if (!form.title.trim()) errors.title = 'Title is required.';
    if (!form.category && !isEbook) errors.category = 'Please choose a category.';
    // A new physical book must name one of the languages registered in
    // Categories & Subjects. Editing an older book without a language stays
    // valid so legacy records are never forced to invent a value.
    if (isNewPhysicalBook && !form.language_id) {
      errors.language_id = 'Please choose a language. Add one in Categories & Subjects if the list is empty.';
    }
    // ISBN is optional in this form. Only validate it when the librarian
    // actually entered something — requiring it here was what blocked the
    // Step 1 "Next" button for books without an ISBN.
    if (form.isbn.trim() && !isValidISBN(form.isbn)) {
      errors.isbn = 'Enter a valid ISBN-10 or ISBN-13, or leave the field blank.';
    }
    if (form.publish_year && !/^\d{4}$/.test(form.publish_year)) {
      errors.publish_year = 'Enter a valid four-digit publication year.';
    }
    if (form.price && (!/^\d{1,8}(?:\.\d{1,2})?$/.test(form.price) || Number(form.price) > 99999999.99)) {
      errors.price = 'Enter a non-negative USD amount with no more than two decimal places.';
    }
    if (eduSelectedCategory && eduSelectedClassOrLevel) {
      const selectedEduValue = eduSelectedClassOrLevel?.name || '';
      const belongsToSelectedCategory =
        eduSelectedCategory.pathway === 'SECONDARY'
          ? eduSecondaryClasses.some(
              (c) => String(c.educational_category_id) === String(eduSelectedCategoryId) && String(c.name) === String(selectedEduValue)
            )
          : eduVocationalLevels.some(
              (l) => String(l.educational_category_id) === String(eduSelectedCategoryId) && String(l.name) === String(selectedEduValue)
            );
      if (!belongsToSelectedCategory) {
        errors.educational = 'Selected class or level must belong to the selected educational category.';
      }
    }
    setStepOneErrors(errors);
    setIsbnError(errors.isbn || '');
    return Object.keys(errors).length === 0;
  };

  const buildBookPayload = () => {
    const payload = {
      title: form.title.trim(),
      author: form.author.trim(),
      category: form.category,
      subject: form.subject,
      grade_level: form.grade_level,
      publish_year: isEbook ? (form.publish_year || null) : form.publish_year
    };
    if (form.isbn.trim()) payload.isbn = form.isbn.trim();
    if (!isEbook) {
      Object.assign(payload, {
        language_id: form.language_id || null,
        publisher: form.publisher,
        description: form.description,
        shelf_location_id: form.shelf_location_id || null
      });
      if (!isEditing || book?.currency_code === 'USD' || form.price !== '') {
        payload.price = form.price;
        payload.currency_code = 'USD';
      }
    }
    return payload;
  };

  // Persist Step 1 before copies are registered. The first call creates the
  // book; every later call updates that same row, so clicking Next twice can
  // never create a duplicate book record.
  const saveBookInformation = async () => {
    const payload = buildBookPayload();
    if (createdBookIdRef.current) {
      if (savedBookPayloadRef.current !== JSON.stringify(payload)) {
        await bookService.update(createdBookIdRef.current, payload);
        savedBookPayloadRef.current = JSON.stringify(payload);
      }
      return createdBookIdRef.current;
    }
    const res = await bookService.create({ ...payload, copies: 0 });
    const bookId = res.data?.book_id;
    if (!bookId) {
      throw new Error('The server did not return a book ID, so the book was not created.');
    }
    createdBookIdRef.current = bookId;
    savedBookPayloadRef.current = JSON.stringify(payload);
    setCreatedBookId(bookId);
    if (onBookCreated) onBookCreated(res.data);
    return bookId;
  };

  const uploadCoverIfNeeded = async (bookId) => {
    if (!bookId || !coverFile) return;
    const formData = new FormData();
    formData.append('cover', coverFile);
    try {
      if (isEbook) await ebookService.updateCover(bookId, formData);
      else await bookService.updateCover(bookId, formData);
      setCoverFile(null);
    } catch (coverErr) {
      toast.warning(coverErr.response?.data?.message || 'The book was saved, but the cover could not be uploaded. You can try again.');
    }
  };

  const validateCopyEntries = () => {
    const errors = copyEntries.map((copy) => {
      const error = {};
      const code = copy.copy_code.trim();
      if (!code) {
        error.copy_code = barcodeMode === 'manual'
          ? 'Enter or scan the barcode for this copy.'
          : 'Generate a barcode for this copy before saving.';
      } else if (code.length > 30) {
        error.copy_code = 'Use 30 characters or fewer.';
      } else if (!/^[A-Z0-9._-]+$/i.test(code)) {
        error.copy_code = 'Use letters A-Z, digits 0-9, dot, dash or underscore only.';
      }
      if (['DAMAGED', 'NEEDS_REPAIR'].includes(copy.initial_condition) && !copy.initial_damage_description.trim()) {
        error.initial_damage_description = 'Describe the pre-existing damage.';
      }
      return error;
    });
    const seenCodes = new Set();
    errors.forEach((error, index) => {
      const normalized = copyEntries[index].copy_code.trim().toUpperCase();
      if (normalized && seenCodes.has(normalized)) error.copy_code = 'Each copy must have its own unique barcode.';
      if (normalized) seenCodes.add(normalized);
    });
    setCopyErrors(errors);
    return errors.every((error) => Object.keys(error).length === 0);
  };

  const updateCopyCode = (index, value) => {
    setCopyEntries((entries) => entries.map((entry, entryIndex) => (
      entryIndex === index ? { ...entry, copy_code: value } : entry
    )));
    setCodeValidation((prev) => {
      if (!prev[index]) return prev;
      const next = { ...prev };
      delete next[index];
      return next;
    });
    setCopyErrors((prev) => {
      if (!prev[index]?.copy_code) return prev;
      const next = [...prev];
      next[index] = { ...next[index], copy_code: undefined };
      return next;
    });
  };

  // A USB scanner only emits keystrokes. Focus the first empty copy field when
  // manual entry is ready, so scanning a paper label works without a click.
  useEffect(() => {
    if (!isNewPhysicalBook || step !== 2 || barcodeMode !== 'manual') return undefined;
    const firstEmpty = copyEntries.findIndex((entry) => !String(entry.copy_code || '').trim());
    const target = firstEmpty >= 0 ? firstEmpty : 0;
    const timer = setTimeout(() => {
      const input = copyCodeInputRefs.current[target];
      if (input && document.activeElement !== input) input.focus();
    }, 50);
    return () => clearTimeout(timer);
    // copyEntries is intentionally omitted: typing must not steal focus.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isNewPhysicalBook, step, barcodeMode, copyEntries.length]);

  // Validate the barcode that was just typed or scanned. The backend remains
  // authoritative, but this gives immediate duplicate-barcode feedback while
  // leaving the scanned value untouched.
  const validateCopyCodeWithServer = async (index, code) => {
    const normalized = String(code || '').trim().toUpperCase();
    if (!normalized) return;
    // Invalidate any earlier in-flight check for this field before the local
    // format checks, so an old response can never clear a newer warning.
    const token = (copyCodeCheckSeq.current[index] || 0) + 1;
    copyCodeCheckSeq.current[index] = token;
    if (normalized.length > 30) {
      setCodeValidation((prev) => ({ ...prev, [index]: `That barcode is ${normalized.length} characters long. Use 30 or fewer.` }));
      return;
    }
    if (!/^[A-Z0-9._-]+$/i.test(normalized)) {
      setCodeValidation((prev) => ({ ...prev, [index]: 'Barcodes may contain only letters A-Z, digits 0-9, dot, dash or underscore.' }));
      return;
    }

    const checked = copyEntries
      .map((entry, entryIndex) => ({
        value: entryIndex === index ? normalized : String(entry.copy_code || '').trim().toUpperCase(),
        entryIndex
      }))
      .filter((item) => item.value);
    if (checked.length === 0) return;

    try {
      const response = await bookService.checkCopyCodes(checked.map((item) => item.value));
      if (copyCodeCheckSeq.current[index] !== token) return;
      const problems = response.data?.problems || [];
      setCodeValidation((prev) => {
        const next = { ...prev };
        checked.forEach((item) => { delete next[item.entryIndex]; });
        problems.forEach((problem) => {
          const entryIndex = checked[problem.index]?.entryIndex;
          if (entryIndex !== undefined) next[entryIndex] = problem.reason;
        });
        return next;
      });
    } catch {
      // The save button runs the same authoritative check. A temporary network
      // failure must not discard or rewrite the barcode that was just scanned.
    }
  };

  // Enter and Tab are the usual suffixes sent by USB scanners. Accept the DOM
  // value (not a debounced state copy), trim it, and move to the next empty copy
  // field so several paper barcodes can be scanned in one go.
  const finishCopyCodeEntry = (index, event) => {
    if (event.key !== 'Enter' && event.key !== 'Tab') return;
    if (event.key === 'Tab' && event.shiftKey) return;
    const scanned = String(event.currentTarget.value || '').trim().toUpperCase();

    const filled = copyEntries.map((entry, entryIndex) => (
      entryIndex === index ? scanned : String(entry.copy_code || '').trim()
    ));
    let target = -1;
    for (let position = index + 1; position < filled.length; position += 1) {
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

    if (scanned !== copyEntries[index]?.copy_code) updateCopyCode(index, scanned);
    setScanError('');
    setCopyErrors((prev) => {
      if (!prev[index]?.copy_code) return prev;
      const next = [...prev];
      next[index] = { ...next[index], copy_code: undefined };
      return next;
    });
    if (scanned) validateCopyCodeWithServer(index, scanned);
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
    setCodeValidation({});
    setScanError('');
    setCopyCodeError('');
    if (mode === 'manual') {
      // Manual mode starts with empty fields; nothing is generated or silently
      // substituted. Values already typed are kept if the librarian toggles back.
      setCopyEntries((entries) => entries.map((entry) => ({ ...entry, copy_code: '' })));
      setCopyErrors((entries) => entries.map(() => ({})));
      return;
    }
    // Automatic mode discards manual values and asks the backend for fresh HHR
    // labels for every copy.
    setCopyEntries((entries) => entries.map((entry) => ({ ...entry, copy_code: '' })));
    setAutoReloadKey((key) => key + 1);
  };

  const regenerateAutomaticCodes = () => {
    if (!copyEntries.some((entry) => !String(entry.copy_code || '').trim())) {
      toast.info('All copies already have barcodes.');
      return;
    }
    setCodeValidation({});
    setCopyErrors((entries) => entries.map(() => ({})));
    setAutoReloadKey((key) => key + 1);
  };

  const continueToCopies = async () => {
    if (stepOneInFlightRef.current) return;
    if (!validateBookInformation()) return;
    stepOneInFlightRef.current = true;
    setStepOneSaving(true);
    setStepOneSaveError('');
    try {
      const bookId = await saveBookInformation();
      await uploadCoverIfNeeded(bookId);
      // Automatic labels are generated only after the book exists, from the
      // saved category and author. Clearing them here guarantees they match the
      // current Step 1 values if the librarian came back and edited the book.
      if (barcodeMode === 'auto') {
        setCopyEntries((entries) => entries.map((entry) => ({ ...entry, copy_code: '' })));
      }
      setStep(2);
    } catch (err) {
      const message = err.response?.data?.message || err.message || 'Unable to save the book information.';
      setStepOneSaveError(message);
      toast.error(message);
    } finally {
      stepOneInFlightRef.current = false;
      setStepOneSaving(false);
    }
  };

  // Automatic labels come from the shared backend allocator once the book row
  // exists. Only blank rows are filled, so adding another copy does not rewrite
  // the labels already shown for the other copies.
  useEffect(() => {
    if (!isNewPhysicalBook || step !== 2 || barcodeMode !== 'auto' || !createdBookId) return undefined;
    const missing = copyEntries.filter((entry) => !String(entry.copy_code || '').trim()).length;
    if (missing < 1) return undefined;
    let active = true;
    setCodesLoading(true);
    setCopyCodeError('');
    bookService.previewCopyCodes(
      createdBookId,
      missing,
      copyEntries.map((entry) => String(entry.copy_code || '').trim()).filter(Boolean)
    )
      .then((response) => {
        if (!active) return;
        const nextCodes = response.data?.codes || [];
        if (nextCodes.length !== missing) {
          throw new Error(`The server returned ${nextCodes.length} barcode(s) for ${missing} missing copy/copies.`);
        }
        setCopyEntries((entries) => {
          const assignedCodes = fillMissingBarcodes(
            entries.map((entry) => entry.copy_code),
            nextCodes
          );
          return entries.map((entry, index) => (
            assignedCodes[index] === entry.copy_code
              ? entry
              : { ...entry, copy_code: assignedCodes[index] }
          ));
        });
      })
      .catch((err) => {
        if (active) {
          const message = err.response?.data?.message || err.message || 'Unable to generate barcodes for the new copies.';
          setCopyCodeError(message);
          toast.error(message);
        }
      })
      .finally(() => {
        if (active) setCodesLoading(false);
      });
    return () => { active = false; };
  }, [isNewPhysicalBook, step, barcodeMode, createdBookId, copyEntries.length, autoReloadKey]);

  // Manual entries can also be filled with the camera scanner. A USB or
  // Bluetooth scanner works directly in any of the inputs.
  const handleCopyScan = (raw) => {
    const scanned = String(raw || '').trim().toUpperCase();
    if (!scanned) return;
    if (scanned.length > 30) {
      setScanError(`That barcode is ${scanned.length} characters long. Only 30 or fewer can be used.`);
      return;
    }
    updateCopyCode(scanCopyIndex ?? 0, scanned);
    setScanError('');
    validateCopyCodeWithServer(scanCopyIndex ?? 0, scanned);
    setScanCopyIndex(null);
  };

  const submit = async (event) => {
    event.preventDefault();
    if (isNewPhysicalBook && step === 1) {
      await continueToCopies();
      return;
    }
    if (!validateBookInformation()) {
      if (isNewPhysicalBook) setStep(1);
      return;
    }
    if (isNewPhysicalBook && step === 2) {
      if (!createdBookIdRef.current) {
        toast.error('Save the book information before adding copies.');
        setStep(1);
        return;
      }
      if (!validateCopyEntries()) return;
      setSaving(true);
      try {
        const cleaned = copyEntries.map((copy) => ({
          copy_code: copy.copy_code.trim(),
          initial_condition: copy.initial_condition,
          initial_damage_description: copy.initial_damage_description.trim()
        }));
        // The same pre-save check is used for automatic and manual entry. It
        // catches an existing barcode by value and never replaces it silently.
        if (barcodeMode === 'manual') {
          const check = await bookService.checkCopyCodes(cleaned.map((copy) => copy.copy_code));
          if (!check.data?.valid) {
            const problems = check.data?.problems || [];
            setCodeValidation(problems.reduce((acc, problem) => {
              acc[problem.index] = problem.reason;
              return acc;
            }, {}));
            toast.error(problems[0]?.reason || 'One or more barcodes are invalid. Correct them and try again.');
            return;
          }
        }
        setCodeValidation({});
        const addCopiesPayload = barcodeMode === 'auto'
          ? {
            barcode_mode: 'auto',
            entries: cleaned.map((copy) => ({ ...copy, copy_code: '' }))
          }
          : cleaned;
        const res = await bookService.addCopies(createdBookIdRef.current, addCopiesPayload);
        if (Array.isArray(res.data?.codes) && res.data.codes.length === copyEntries.length) {
          setCopyEntries((entries) => entries.map((entry, index) => ({
            ...entry,
            copy_code: res.data.codes[index]
          })));
        }
        setInitialFormSnapshot(JSON.stringify(form));
        initialCopyEntriesSnapshot.current = JSON.stringify(copyEntries);
        toast.success(res.data?.message || 'Book and copies created successfully.');
        if (onSave) onSave({ ...res.data, book_id: createdBookIdRef.current });
      } catch (err) {
        toast.error(err.response?.data?.message || 'The book was saved, but its copies could not be added. Correct the barcodes and try again.');
      } finally {
        setSaving(false);
      }
      return;
    }
    setSaving(true);
    const payload = {
      title: form.title.trim(),
      author: form.author.trim(),
      category: form.category,
      subject: form.subject,
      grade_level: form.grade_level,
      publish_year: isEbook ? (form.publish_year || null) : form.publish_year,
    };
    if (!isEditing || form.isbn !== originalIsbn) payload.isbn = form.isbn.trim();
    if (!isEbook) {
      Object.assign(payload, {
        language_id: form.language_id || null,
        publisher: form.publisher,
        description: form.description,
        shelf_location_id: form.shelf_location_id || null,
      });
      if (!isEditing || book?.currency_code === 'USD' || form.price !== '') {
        payload.price = form.price;
        payload.currency_code = 'USD';
      }
    }
    try {
      // New physical books are handled by the Step 1 / Step 2 branches above;
      // this path only edits an existing book or creates a new ebook.
      const res = isEditing
        ? isEbook
          ? await ebookService.update(book.id, { ...payload, section: payload.category })
          : await bookService.update(book.id, payload)
        : await bookService.create({ ...payload, copies: 0 });
      if (isEditing && isEbook && (book.access_mode || 'READ_ONLY') !== form.access_mode) {
        await ebookService.setAccessMode(book.id, { access_mode: form.access_mode });
      }
      const bookId = res.data?.book_id;
      const coverId = isEditing ? book.id : bookId;
      if (coverId && coverFile) {
        const formData = new FormData();
        formData.append('cover', coverFile);
        try {
          if (isEbook) await ebookService.updateCover(coverId, formData);
          else await bookService.updateCover(coverId, formData);
        } catch (coverErr) {
          const message = coverErr.response?.data?.message || 'Book details were saved, but the cover could not be uploaded.';
          if (isEditing) {
            toast.error(message);
            return;
          }
          toast.warning(message);
        }
      }
      if (coverFile) setCoverFile(null);
      setInitialFormSnapshot(JSON.stringify(form));
      initialCopyEntriesSnapshot.current = JSON.stringify(copyEntries);
      if (onSave) onSave(res.data);
      toast.success(res.data?.message || (isEditing ? 'Book updated' : 'Book record created'));
    } catch (err) {
      toast.error(err.response?.data?.message || (isEditing ? 'Failed to update the book' : 'Failed to add the book'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-6">
      {isNewPhysicalBook && (
        <div className="flex items-center gap-2 text-xs font-semibold">
          <span className={`rounded-full px-3 py-1 ${step === 1 ? 'bg-[#8DC640] text-white' : 'bg-gray-100 text-gray-500'}`}>Step 1: Book Information</span>
          <ChevronRight className="h-4 w-4 text-gray-400" strokeWidth={1.9} aria-hidden="true" />
          <span className={`rounded-full px-3 py-1 ${step === 2 ? 'bg-[#8DC640] text-white' : 'bg-gray-100 text-gray-500'}`}>Step 2: Add New Copy</span>
        </div>
      )}
      {(!isNewPhysicalBook || step === 1) && (
        <div className="space-y-6">
      <section className="space-y-4">
        <header className="border-b border-gray-100 pb-2">
          <h3 className="text-sm font-bold uppercase tracking-wide text-[#3f6115]">Book Information</h3>
          <p className="text-xs text-gray-500">{isEditing ? 'Update this book’s bibliographic details.' : 'Core bibliographic details for the new book.'}</p>
        </header>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="md:col-span-2">
            <label htmlFor="book-title" className="block text-xs font-semibold text-gray-600 mb-1">Title *</label>
            <div className="relative">
              <input
                id="book-title"
                value={form.title}
                onChange={(e) => {
                  setForm({ ...form, title: e.target.value });
                  setActiveMetadataField('title');
                  setSuggestionIndex(-1);
                }}
                onFocus={() => { setActiveMetadataField('title'); setSuggestionIndex(-1); }}
                onBlur={() => { setActiveMetadataField(''); setSuggestionIndex(-1); }}
                onKeyDown={handleTitleKeyDown}
                placeholder="Start typing a book title…"
                maxLength={255}
                autoComplete="off"
                role="combobox"
                aria-autocomplete="list"
                aria-expanded={activeMetadataField === 'title' && form.title.trim().length >= 3}
                aria-controls="book-title-suggestions"
                aria-activedescendant={suggestionIndex >= 0 ? `title-suggestion-${suggestionIndex}` : undefined}
                className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#8DC640]"
                required
              />
              {renderTitleSuggestions()}
            </div>
            {stepOneErrors.title && <p className="mt-1 text-xs text-red-600">{stepOneErrors.title}</p>}
            <p className="mt-1 text-2xs text-gray-500">
              Required. Suggestions appear from Google Books after 3 characters; you can also type the title manually.
            </p>
          </div>
          <div>
            <label htmlFor="book-author" className="block text-xs font-semibold text-gray-600 mb-1">Author</label>
            <div className="relative">
              <input
                id="book-author"
                value={form.author}
                onChange={(e) => {
                  setForm({ ...form, author: e.target.value });
                  setActiveMetadataField('author');
                  setSuggestionIndex(-1);
                }}
                onFocus={() => { setActiveMetadataField('author'); setSuggestionIndex(-1); }}
                onBlur={() => { setActiveMetadataField(''); setSuggestionIndex(-1); }}
                onKeyDown={(event) => handleFieldKeyDown(event, authorSuggestions, 'author')}
                placeholder="Author name"
                maxLength={255}
                autoComplete="off"
                role="combobox"
                aria-autocomplete="list"
                aria-expanded={activeMetadataField === 'author' && authorSuggestions.length > 0}
                aria-controls="author-suggestions"
                aria-activedescendant={suggestionIndex >= 0 ? `author-suggestion-${suggestionIndex}` : undefined}
                className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#8DC640]"
              />
              {renderAuthorSuggestions()}
            </div>
            {form.title.trim().length >= 3
              && authorSuggestions.length === 0
              && !form.author.trim()
              && (metadataSearchStatus === 'ready' || metadataSearchStatus === 'empty') && (
                <p className="mt-1 text-2xs text-gray-500">
                  {externalMetadataUnavailable
                    ? 'No author information was returned. Enter the author manually.'
                    : 'No author suggestions for the closest matching title. Enter the author manually.'}
                </p>
              )}
            {form.author.trim() && <p className="mt-1 text-2xs text-gray-500">Author is saved exactly as entered. Suggestions never overwrite it.</p>}
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1">Category {!isEbook && '*'}</label>
            <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value, subject: '' })} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#8DC640]" required={!isEbook}>
              <option value="">-- Select category --</option>
              {form.category && !managedCats.some((cat) => cat.name === form.category) && <option value={form.category}>{form.category}</option>}
              {managedCats.map((cat) => <option key={cat.id} value={cat.name}>{cat.name}</option>)}
            </select>
            {stepOneErrors.category && <p className="mt-1 text-xs text-red-600">{stepOneErrors.category}</p>}
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1">Subject</label>
            <select value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} disabled={!form.category} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#8DC640] disabled:bg-gray-50 disabled:cursor-not-allowed">
              {!form.category ? <option value="">-- Select a category first --</option> : (<>
                <option value="">{subjectsFor(form.category).length ? '-- Select subject --' : '-- No subjects available --'}</option>
                {form.subject && !subjectsFor(form.category).includes(form.subject) && <option value={form.subject}>{form.subject}</option>}
                {subjectsFor(form.category).map((s) => <option key={s} value={s}>{s}</option>)}
              </>)}
            </select>
          </div>
          {!isEbook && (
            <div>
              <label htmlFor="book-language" className="block text-xs font-semibold text-gray-600 mb-1">
                Language {isNewPhysicalBook ? '*' : ''}
              </label>
              <LanguageSelect
                id="book-language"
                languages={languageOptions}
                value={form.language_id}
                onChange={(languageId) => setForm((prev) => ({ ...prev, language_id: languageId }))}
                loading={languagesLoading}
                error={stepOneErrors.language_id}
                required={isNewPhysicalBook}
                disabled={saving || stepOneSaving}
              />
              <p className="mt-1 text-2xs text-gray-500">
                Options come from Categories &amp; Subjects → Languages. Only active languages are offered for new books.
              </p>
            </div>
          )}
          {isEditing && isEbook && (
            <div className="md:col-span-2">
              <label className="block text-xs font-semibold text-gray-600 mb-2">Access Status</label>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {ACCESS_MODES.map((mode) => (
                  <label key={mode.value} className="flex cursor-pointer items-start gap-2 rounded-lg border border-gray-200 p-3 text-xs">
                    <input
                      type="radio"
                      name="ebook-access-mode"
                      value={mode.value}
                      checked={form.access_mode === mode.value}
                      onChange={() => setForm({ ...form, access_mode: mode.value })}
                    />
                    <span>{mode.label}</span>
                  </label>
                ))}
              </div>
            </div>
          )}
          {!isEbook && <div>
            <label htmlFor="book-publisher" className="block text-xs font-semibold text-gray-600 mb-1">Publisher</label>
            <div className="relative">
              <input
                id="book-publisher"
                value={form.publisher}
                onChange={(e) => {
                  setForm({ ...form, publisher: e.target.value });
                  setActiveMetadataField('publisher');
                  setSuggestionIndex(-1);
                }}
                onFocus={() => { setActiveMetadataField('publisher'); setSuggestionIndex(-1); }}
                onBlur={() => { setActiveMetadataField(''); setSuggestionIndex(-1); }}
                onKeyDown={(event) => handleFieldKeyDown(event, publisherSuggestions, 'publisher')}
                placeholder="Publisher name"
                maxLength={255}
                autoComplete="off"
                role="combobox"
                aria-autocomplete="list"
                aria-expanded={activeMetadataField === 'publisher' && publisherSuggestions.length > 0}
                aria-controls="publisher-suggestions"
                aria-activedescendant={suggestionIndex >= 0 ? `publisher-suggestion-${suggestionIndex}` : undefined}
                className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#8DC640]"
              />
              {renderSuggestions(publisherSuggestions, 'publisher', 'publisher-suggestions')}
            </div>
          </div>}
          {!isEbook && <div className="md:col-span-2">
            <label className="block text-xs font-semibold text-gray-600 mb-1">Description</label>
            <textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows="3" placeholder="Optional book description" className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-[#8DC640]" />
          </div>}
        </div>
      </section>

      {isEditing && (
        <div>
          <label className="block text-xs font-semibold text-gray-600 mb-1">Format</label>
          <input
            value={isEbook ? 'Digital' : 'Physical'}
            readOnly
            className="w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2.5 text-sm text-gray-600"
          />
          <p className="mt-1 text-2xs text-gray-500">Format is determined by the stored book type.</p>
        </div>
      )}

      <section className="space-y-4">
        <header className="border-b border-gray-100 pb-2">
          <h3 className="text-sm font-bold uppercase tracking-wide text-[#3f6115]">Classification and Location</h3>
          <p className="text-xs text-gray-500">Educational category, class/level, publication year, value, and storage arrangement.</p>
        </header>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1">Educational Category</label>
            <select
              value={eduSelectedCategoryId}
              onChange={handleEduCategoryChange}
              disabled={eduLoading}
              className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#8DC640] disabled:bg-gray-50 disabled:cursor-not-allowed"
            >
              <option value="">Select educational category</option>
              {eduCategories.map((category) => (
                <option key={category.id} value={String(category.id)}>{category.name}</option>
              ))}
            </select>
            {eduLoading && <p className="mt-1 text-xs text-gray-500">Loading educational categories...</p>}
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1">Class / Level</label>
            <select
              value={eduSelectedCategory?.pathway === 'SECONDARY' ? String(eduSelectedClassId) : String(eduSelectedLevelId)}
              onChange={handleEduClassLevelChange}
              disabled={!eduSelectedCategory}
              className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#8DC640] disabled:bg-gray-50 disabled:cursor-not-allowed"
            >
              <option value="">Select class or level</option>
              {eduClassOptions.map((option) => (
                <option key={option.id} value={String(option.id)}>{option.name}</option>
              ))}
            </select>
            {!eduSelectedCategory && <p className="mt-1 text-xs text-gray-500">Select an educational category first.</p>}
            {eduSelectedCategory?.pathway === 'SECONDARY' && <p className="mt-1 text-xs text-gray-500">Secondary Education: S1-S6.</p>}
            {eduSelectedCategory?.pathway === 'VOCATIONAL' && <p className="mt-1 text-xs text-gray-500">Vocational Education: Level 3-5.</p>}
            {eduSelectedCategory && eduClassOptions.length === 0 && (
              <p className="mt-1 text-xs text-amber-600">No classes or levels are configured for this educational category yet.</p>
            )}
          </div>
          {eduSelectedCategory?.pathway === 'VOCATIONAL' && (
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">Program</label>
              <select
                value={eduSelectedProgramId}
                onChange={handleEduProgramChange}
                disabled={!eduSelectedLevelId}
                className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#8DC640] disabled:bg-gray-50 disabled:cursor-not-allowed"
              >
                <option value="">Select program (optional)</option>
                {eduVocationalProgramsForLevel.map((program) => (
                  <option key={program.id} value={String(program.id)}>
                    {program.name}
                    {program.code ? ` (${program.code})` : ''}
                  </option>
                ))}
              </select>
              {!eduSelectedLevelId && <p className="mt-1 text-xs text-gray-500">Select a class or level first.</p>}
              {eduSelectedLevelId && eduVocationalProgramsForLevel.length === 0 && (
                <p className="mt-1 text-xs text-amber-600">No programs are configured for the selected class or level yet.</p>
              )}
            </div>
          )}
          {!isEbook && (isEditing || isNewPhysicalBook) && (
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">Shelf Location</label>
              <select
                value={form.shelf_location_id}
                onChange={(e) => setForm({ ...form, shelf_location_id: e.target.value })}
                disabled={shelfLocationsLoading || Boolean(shelfLocationsError)}
                className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#8DC640] disabled:cursor-not-allowed disabled:bg-gray-50"
              >
                <option value="">
                  {shelfLocationsLoading ? 'Loading shelf locations...' : 'Select shelf location (optional)'}
                </option>
                {shelfLocations
                  .filter((location) => Number(location.is_active) === 1 || String(location.id) === form.shelf_location_id)
                  .map((location) => (
                    <option key={location.id} value={String(location.id)}>
                      {location.name} ({location.code}){!location.is_active ? ' — Inactive (current assignment)' : ''}
                    </option>
                  ))}
              </select>
              {shelfLocationsError && <p role="alert" className="mt-1 text-xs text-red-600">{shelfLocationsError}</p>}
              {!shelfLocationsLoading && !shelfLocationsError && !shelfLocations.some((location) => Number(location.is_active) === 1) && (
                <p className="mt-1 text-xs text-amber-700">
                  No active shelf locations are available. <Link to="/admin/shelf-locations" className="font-semibold underline">Create one in Shelf Locations</Link>.
                </p>
              )}
            </div>
          )}
          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1">Publication Year (optional)</label>
            <input value={form.publish_year} onChange={(e) => setForm({ ...form, publish_year: e.target.value.replace(/[^0-9]/g, '').slice(0, 4) })} placeholder="e.g. 2023" className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#8DC640]" />
            {stepOneErrors.publish_year && <p className="mt-1 text-xs text-red-600">{stepOneErrors.publish_year}</p>}
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1">ISBN (optional)</label>
            <input value={form.isbn} onChange={(e) => { setForm({ ...form, isbn: e.target.value }); setIsbnError(isValidISBN(e.target.value) ? '' : 'Enter a valid ISBN-10 or ISBN-13.'); }} placeholder="e.g. 9780132350884 or 0471958697" className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-[#8DC640]" />
            {isbnError && !stepOneErrors.isbn && <p className="mt-1 text-xs text-red-600">{isbnError}</p>}
            {stepOneErrors.isbn && <p className="mt-1 text-xs text-red-600">{stepOneErrors.isbn}</p>}
            <p className="mt-1 text-2xs text-gray-500">Official ISBN identification.</p>
            {!isEbook && <div className="mt-3 min-w-0 rounded-xl border border-gray-200 bg-gray-50 p-4 shadow-sm">
              <p className="break-words text-xs font-semibold uppercase tracking-wide text-gray-500">Damaged</p>
              <p className="mt-2 text-xl font-bold text-[#2D430E] leading-tight">{form.price ? formatCurrency(parseFloat(form.price) * 0.5, 'USD') : '—'}</p>
              <p className="text-xs text-gray-500 mt-1 leading-snug">50% of the official value</p>
            </div>}
            {!isEbook && <div className="mt-3 min-w-0 rounded-xl border border-gray-200 bg-gray-50 p-4 shadow-sm">
              <p className="break-words text-xs font-semibold uppercase tracking-wide text-gray-500">Severely Damaged</p>
              <p className="mt-2 text-xl font-bold text-[#2D430E] leading-tight">{form.price ? formatCurrency(parseFloat(form.price), 'USD') : '—'}</p>
              <p className="text-xs text-gray-500 mt-1 leading-snug">100% of the official value</p>
            </div>}
          </div>
          {!isEbook && <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1">Book Price (USD) (optional)</label>
            <div className="flex overflow-hidden rounded-lg border border-gray-300 focus-within:ring-2 focus-within:ring-[#8DC640]">
              <span className="flex items-center border-r border-gray-300 bg-gray-50 px-3 text-sm text-gray-600">$</span>
              <input type="number" min="0" max="99999999.99" step="0.01" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} placeholder="e.g. 12.50" inputMode="decimal" className="min-w-0 flex-1 px-3 py-2.5 text-sm focus:outline-none" />
            </div>
            {stepOneErrors.price && <p className="mt-1 text-xs text-red-600">{stepOneErrors.price}</p>}
            <p className="mt-1 text-2xs text-gray-500">Official replacement value used to calculate compensation.</p>
            {isEditing && book?.price !== null && book?.price !== undefined && book?.currency_code !== 'USD' && (
              <p className="mt-1 text-xs text-amber-700">
                Existing price: {formatCurrency(book.price, book.currency_code || 'RWF')}. It will remain unchanged unless you enter a replacement USD price.
              </p>
            )}
            <div className="mt-3 min-w-0 rounded-xl border border-gray-200 bg-gray-50 p-4 shadow-sm">
              <p className="break-words text-xs font-semibold uppercase tracking-wide text-gray-500">Lost</p>
              <p className="mt-2 text-xl font-bold text-[#2D430E] leading-tight">{form.price ? formatCurrency(parseFloat(form.price), 'USD') : '—'}</p>
              <p className="text-xs text-gray-500 mt-1 leading-snug">100% of the official value</p>
            </div>
          </div>}
        </div>
      </section>

      <section className="space-y-4">
        <header className="border-b border-gray-100 pb-2">
          <h3 className="text-sm font-bold uppercase tracking-wide text-[#3f6115]">Book Cover</h3>
          <p className="text-xs text-gray-500">{isEditing ? 'Replace this book’s cover image.' : 'Upload an image preview for the book.'}</p>
        </header>
        <div className="flex flex-col gap-4 md:flex-row md:items-center">
          <div className="h-32 w-24 overflow-hidden rounded-lg border border-gray-200 bg-gray-50">
            {coverPreview ? <img src={coverPreview} alt="Cover preview" className="h-full w-full object-contain" /> : <div className="flex h-full w-full items-center justify-center text-xs text-gray-500">No cover</div>}
          </div>
          <div className="flex-1 space-y-2">
            <input ref={coverInputRef} type="file" accept=".jpg,.jpeg,.png,.gif,.webp,image/*" className="hidden" onChange={(e) => setCoverFile(e.target.files?.[0] || null)} />
            <button type="button" onClick={() => coverInputRef.current?.click()} className="rounded-lg border border-[#8DC640]/40 bg-[#f6fbe7] px-4 py-2 text-sm font-medium text-[#3f6115] hover:bg-[#8DC640]/10">
              {coverFile ? 'Change Cover' : 'Upload Cover'}
            </button>
            {coverFile && (
              <button type="button" onClick={() => setCoverFile(null)} className="rounded-lg border border-gray-300 px-4 py-2 text-sm text-gray-700 hover:bg-gray-50">
                Remove Selected Cover
              </button>
            )}
            <p className="text-xs text-gray-500">Images up to 5 MB are accepted for hard-cover books.</p>
          </div>
        </div>
      </section>
        </div>
      )}

      {isNewPhysicalBook && step === 2 && (
        <section className="space-y-4">
          <header className="border-b border-gray-100 pb-2">
            <h3 className="text-sm font-bold uppercase tracking-wide text-[#3f6115]">Add New Copy</h3>
            <p className="text-xs text-gray-500">The book record is saved. Now choose how each physical copy will be identified.</p>
          </header>
          <div className="rounded-lg border border-[#dce9c8] bg-[#f7fbf1] p-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Book summary</p>
            <p className="mt-1 font-semibold text-gray-900">{form.title.trim() || 'Untitled book'}</p>
            <p className="text-sm text-gray-600">{form.author.trim() || 'Author not specified'}</p>
            {form.category && <p className="mt-1 text-xs text-gray-500">{form.category}{form.grade_level ? ` · ${form.grade_level}` : ''}</p>}
            {form.shelf_location_id && <p className="text-xs text-gray-500">Shelf: {shelfLocations.find((location) => String(location.id) === form.shelf_location_id)?.name || 'Selected shelf'}</p>}
            {createdBookId && (
              <p className="mt-2 text-xs font-semibold text-emerald-700">Book saved with ID #{createdBookId}. Copies will be linked to this record.</p>
            )}
          </div>

          <BarcodeEntryMode
            value={barcodeMode}
            onChange={changeBarcodeMode}
            disabled={saving || codesLoading}
            name="add-book-barcode-mode"
          />

          {barcodeMode === 'auto' ? (
            <div className="overflow-hidden rounded-xl border border-gray-200 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 bg-white px-4 py-3">
                <div>
                  <h4 className="text-sm font-bold leading-tight text-gray-800">Generated Barcodes</h4>
                  <p className="mt-0.5 text-xs text-gray-500">HHR + category code + author surname + 3-digit suffix. Every copy gets a different code.</p>
                </div>
                <button
                  type="button"
                  onClick={regenerateAutomaticCodes}
                  disabled={codesLoading || saving}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#8DC640]/60 bg-[#f6fbe7] px-3 py-1.5 text-xs font-semibold text-[#2c430e] hover:bg-[#eef7d6] disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${codesLoading ? 'animate-spin' : ''}`} strokeWidth={2} aria-hidden="true" />
                  Regenerate
                </button>
              </div>
              <div className="space-y-2 p-4">
                {codesLoading && <p className="text-xs text-gray-500">Generating barcodes…</p>}
                {copyEntries.map((copy, index) => (
                  <div key={index} className="flex items-start gap-2">
                    <span className="w-16 shrink-0 pt-2 text-2xs font-semibold text-gray-500">Copy {index + 1}</span>
                    <div className="min-w-0 flex-1">
                      <input
                        value={copy.copy_code}
                        readOnly
                        aria-label={`Generated barcode for copy ${index + 1}`}
                        placeholder={codesLoading ? 'Generating…' : 'Waiting for a barcode'}
                        className="w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 font-mono text-sm tracking-wide text-gray-700 focus:outline-none"
                      />
                      {(copyErrors[index]?.copy_code || codeValidation[index]) && (
                        <p className="mt-1 text-xs text-red-600">{copyErrors[index]?.copy_code || codeValidation[index]}</p>
                      )}
                    </div>
                  </div>
                ))}
                {!codesLoading && copyCodeError && (
                  <p role="alert" className="text-xs text-red-700">{copyCodeError}</p>
                )}
                {!codesLoading && !copyCodeError && copyEntries.some((copy) => !copy.copy_code.trim()) && (
                  <p className="text-xs text-amber-700">Some barcodes are still missing. Press Regenerate to retry.</p>
                )}
              </div>
            </div>
          ) : (
            <div className="overflow-hidden rounded-xl border border-gray-200 shadow-sm">
              <div className="border-b border-gray-200 bg-white px-4 py-3">
                <h4 className="text-sm font-bold leading-tight text-gray-800">Existing Barcodes</h4>
                <p className="mt-0.5 text-xs text-gray-500">Type or scan the barcode printed on each book. Duplicate codes are rejected and never replaced automatically.</p>
              </div>
              <div className="space-y-3 p-4">
                {copyEntries.map((copy, index) => (
                  <div key={index} className="flex items-start gap-2">
                    <span className="w-16 shrink-0 pt-2 text-2xs font-semibold text-gray-500">Copy {index + 1}</span>
                    <div className="min-w-0 flex-1">
                      <div className="flex gap-2">
                        <input
                          ref={(element) => { copyCodeInputRefs.current[index] = element; }}
                          value={copy.copy_code}
                          maxLength={30}
                          autoComplete="off"
                          onChange={(event) => updateCopyCode(index, event.target.value.toUpperCase())}
                          onKeyDown={(event) => finishCopyCodeEntry(index, event)}
                          placeholder="Scan or type existing barcode"
                          aria-label={`Existing barcode for copy ${index + 1}`}
                          aria-invalid={Boolean(copyErrors[index]?.copy_code || codeValidation[index])}
                          className="min-w-0 flex-1 rounded-lg border border-gray-300 px-3 py-2.5 font-mono text-sm tracking-wide focus:outline-none focus:ring-2 focus:ring-[#8DC640]"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            setScanCopyIndex(index);
                            setScanError('');
                          }}
                          disabled={saving}
                          className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[#8DC640]/60 bg-[#f6fbe7] px-3 py-2 text-xs font-semibold text-[#2c430e] hover:bg-[#eef7d6] disabled:opacity-50"
                        >
                          <ScanLine className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
                          Scan
                        </button>
                      </div>
                      {(copyErrors[index]?.copy_code || codeValidation[index]) && (
                        <p className="mt-1 text-xs text-red-600">{copyErrors[index]?.copy_code || codeValidation[index]}</p>
                      )}
                    </div>
                  </div>
                ))}
                {scanError && <p className="text-xs text-amber-700">{scanError}</p>}
              </div>
            </div>
          )}

          <div className="space-y-3">
            {copyEntries.map((copy, index) => (
              <div key={index} className="rounded-lg border border-gray-200 p-4">
                <div className="mb-3 flex items-center justify-between">
                  <h4 className="text-sm font-semibold text-gray-800">Copy {index + 1} details</h4>
                  {copyEntries.length > 1 && (
                    <button type="button" onClick={() => {
                      setCopyEntries((entries) => entries.filter((_, entryIndex) => entryIndex !== index));
                      setCopyErrors((errors) => errors.filter((_, entryIndex) => entryIndex !== index));
                      setCodeValidation({});
                    }} className="text-xs font-medium text-red-600 hover:text-red-700">Remove</button>
                  )}
                </div>
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-gray-600">Physical condition *</label>
                    <select value={copy.initial_condition} onChange={(event) => setCopyEntries((entries) => entries.map((entry, entryIndex) => entryIndex === index ? { ...entry, initial_condition: event.target.value } : entry))} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#8DC640]">
                      {['GOOD', 'FAIR', 'DAMAGED', 'NEEDS_REPAIR'].map((condition) => <option key={condition} value={condition}>{condition.replace(/_/g, ' ')}</option>)}
                    </select>
                  </div>
                  {['DAMAGED', 'NEEDS_REPAIR'].includes(copy.initial_condition) && (
                    <div className="md:col-span-2">
                      <label className="mb-1 block text-xs font-semibold text-gray-600">Pre-existing damage description *</label>
                      <textarea value={copy.initial_damage_description} onChange={(event) => setCopyEntries((entries) => entries.map((entry, entryIndex) => entryIndex === index ? { ...entry, initial_damage_description: event.target.value } : entry))} rows={2} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#8DC640]" placeholder="Describe the damage or repair needed" />
                      {copyErrors[index]?.initial_damage_description && <p className="mt-1 text-xs text-red-600">{copyErrors[index].initial_damage_description}</p>}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
          <button type="button" disabled={copyEntries.length >= 20 || saving} onClick={() => {
            setCopyEntries((entries) => ([...entries, { copy_code: '', initial_condition: 'GOOD', initial_damage_description: '' }]));
            setCopyErrors((errors) => [...errors, {}]);
          }} className="inline-flex items-center gap-1 rounded-lg border border-dashed border-gray-400 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"><Plus className="h-4 w-4" aria-hidden="true" />Add another copy</button>
          {copyEntries.length >= 20 && <p className="text-xs text-gray-500">A maximum of 20 copies can be added at once.</p>}

          <RelabelScannerModal
            mode="capture"
            zIndex={60}
            open={scanCopyIndex !== null}
            error=""
            onClose={() => setScanCopyIndex(null)}
            onDetected={handleCopyScan}
          />
        </section>
      )}

      {isNewPhysicalBook && step === 1 && stepOneSaveError && (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {stepOneSaveError}
        </div>
      )}

      <div className="flex flex-col-reverse gap-3 pt-4 sm:flex-row sm:justify-between">
        {isNewPhysicalBook && step === 2 ? (
          <button type="button" onClick={() => setStep(1)} disabled={saving || stepOneSaving} className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50">Back</button>
        ) : (
          <button type="button" onClick={requestClose} disabled={saving || stepOneSaving} className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50">Cancel</button>
        )}
        {isNewPhysicalBook && step === 1 ? (
          <button type="button" onClick={continueToCopies} disabled={stepOneSaving || saving} className="rounded-lg bg-[#8DC640] px-5 py-2 text-sm font-semibold text-white hover:bg-[#7ab332] disabled:opacity-50">
            {stepOneSaving ? 'Saving book…' : 'Next'}
          </button>
        ) : (
          <button
            type="submit"
            disabled={saving || (isNewPhysicalBook && barcodeMode === 'auto' && (codesLoading || copyEntries.some((copy) => !copy.copy_code.trim())))}
            className={`rounded-lg px-5 py-2 text-sm font-semibold text-white transition ${(saving || (isNewPhysicalBook && barcodeMode === 'auto' && (codesLoading || copyEntries.some((copy) => !copy.copy_code.trim())))) ? 'bg-gray-400 cursor-not-allowed' : 'bg-[#8DC640] hover:bg-[#7ab332]'}`}
          >
            {saving ? 'Saving...' : isEditing ? 'Save Changes' : 'Save Book and Copies'}
          </button>
        )}
      </div>
    </form>
  );
});

export default AddBookForm;
