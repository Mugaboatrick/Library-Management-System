const express = require('express');
const router = express.Router();
const ebookController = require('../controllers/ebookController');
const { auth, requireRole } = require('../middleware/auth');
const { uploadEbookBundle, coverUpload } = require('../middleware/upload');

// E-reader / reading - any authenticated user
router.get('/', auth, ebookController.listEbooks);

// Protected file streaming (serves file through auth API)
// Read-session must be issued first (from My E-books); capture its POST route
// before the /:id/read GET so the signed token gate is in place.
router.post('/:id/read-session', auth, ebookController.issueReadSession);
router.get('/:id/read', auth, ebookController.readEbook);

// Download a local copy to the device (works for borrowed books)
router.get('/:id/download', auth, ebookController.downloadEbook);

// Bookmarks
router.get('/bookmarks/mine', auth, ebookController.myBookmarks);
router.post('/bookmarks', auth, ebookController.addBookmark);
router.delete('/bookmarks/:id', auth, ebookController.deleteBookmark);

// Admin-only
router.post('/', auth, requireRole('LIBRARIAN'), uploadEbookBundle.fields([{ name: 'file', maxCount: 1 }, { name: 'cover', maxCount: 1 }]), ebookController.uploadEbook);
router.put('/:id', auth, requireRole('LIBRARIAN'), ebookController.updateEbook);
// Cover image, same rules and same storage as hard-copy book covers: a
// multipart file replaces it, { remove: true } clears it, and nothing else on
// the e-book record is touched.
router.put('/:id/cover', auth, requireRole('LIBRARIAN'), coverUpload, ebookController.updateEbookCover);
router.put('/:id/access-mode', auth, requireRole('LIBRARIAN'), ebookController.updateAccessMode);
router.delete('/:id', auth, requireRole('LIBRARIAN'), ebookController.deleteEbook);

module.exports = router;
