const express = require('express');
const router = express.Router();
const bookController = require('../controllers/bookController');
const { auth, requireRole } = require('../middleware/auth');
const { coverUpload } = require('../middleware/upload');

// Public reads for authenticated users
router.get('/', auth, bookController.listBooks);
router.get('/categories', auth, bookController.getCategories);
router.get('/retired', auth, requireRole('LIBRARIAN'), bookController.listRetired);
// Must stay above /:id or "resolve-scan" is parsed as a book id.
router.get('/resolve-scan', auth, bookController.resolveScan);
router.get('/metadata-suggestions', auth, requireRole('LIBRARIAN'), bookController.suggestBookMetadata);
// Preview the barcodes for a not-yet-saved book (Add New Book step 2). Uses
// the same shared allocator as the save, so preview and stored labels agree.
router.get('/copy-code-preview', auth, requireRole('LIBRARIAN'), bookController.previewNewCopyCodes);
// Validate manually typed/scanned barcodes before saving copies. Reports the
// exact duplicate or invalid value so the librarian can correct it.
router.post('/check-copy-codes', auth, requireRole('LIBRARIAN'), bookController.checkCopyCodes);
// Preview the next barcodes for new copies of an existing book, so the
// librarian can review the labels before saving them.
router.get('/:id/copy-codes', auth, requireRole('LIBRARIAN'), bookController.previewCopyBarcodes);
// Public catalog for the Welcome page — no login required. Must stay above
// /:id or "public-catalog" is parsed as a book id.
router.get('/public-catalog', bookController.publicCatalog);
router.get('/:id', auth, bookController.getBook);

// Admin-only mutations
router.post('/with-copies', auth, requireRole('LIBRARIAN'), bookController.createBookWithCopies);
router.post('/bulk-import', auth, requireRole('LIBRARIAN'), bookController.bulkImportBooks);
router.put('/restore/:id', auth, requireRole('LIBRARIAN'), bookController.restoreRetiredBook);
router.post('/', auth, requireRole('LIBRARIAN'), bookController.addBook);
router.put('/:id', auth, requireRole('LIBRARIAN'), bookController.updateBook);
// Cover image: multipart upload, or { remove: true } to clear it. Declared
// after /:id but on its own sub-path, so it never collides with the PUT above.
router.put('/:id/cover', auth, requireRole('LIBRARIAN'), coverUpload, bookController.updateBookCover);
router.post('/:id/copies', auth, requireRole('LIBRARIAN'), bookController.addCopies);
// Librarian re-labels one copy from the barcode printed on the book itself.
// Declared above the PUT routes below so "copies" is not read as a copy id.
router.put(
  '/copies/:copyId/code',
  auth,
  requireRole('LIBRARIAN'),
  bookController.setCopyCode
);
// Record the condition assessment of ONE physical copy. Declared next to the
// barcode route so "copies" is not read as a copy id.
router.put(
  '/copies/:copyId/condition',
  auth,
  requireRole('LIBRARIAN'),
  bookController.setCopyCondition
);
router.delete('/:id', auth, requireRole('LIBRARIAN'), bookController.deleteBook);
// Declared before /retire/:id so "retire-all" is not read as a copy id.
router.put('/retire-all/:id', auth, requireRole('LIBRARIAN'), bookController.retireAllCopies);
router.put('/retire/:id', auth, requireRole('LIBRARIAN'), bookController.retireBook);

module.exports = router;
