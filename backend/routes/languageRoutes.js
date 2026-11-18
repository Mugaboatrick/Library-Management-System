const express = require('express');
const router = express.Router();
const languageController = require('../controllers/languageController');
const { auth, requireRole } = require('../middleware/auth');

// Authenticated reads: the full management list and the active-only list used
// by Add New Book, Edit Book and the Excel template.
router.get('/', auth, languageController.listLanguages);
router.get('/active', auth, languageController.listActiveLanguages);

// Librarian-only mutations, matching Categories & Subjects permissions.
router.post('/', auth, requireRole('LIBRARIAN'), languageController.addLanguage);
router.put('/:id', auth, requireRole('LIBRARIAN'), languageController.updateLanguage);
router.delete('/:id', auth, requireRole('LIBRARIAN'), languageController.deleteLanguage);

module.exports = router;
