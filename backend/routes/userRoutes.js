const express = require('express');
const router = express.Router();
const userController = require('../controllers/userController');
const { auth, requireRole, requireConfirmedSuperAdmin } = require('../middleware/auth');
const { patronWorkbookUpload } = require('../middleware/upload');
const { passwordResetLimiter } = require('../middleware/passwordFlowRateLimiters');

router.get('/limits', auth, userController.getBorrowLimitInfo);
router.get('/librarian', auth, userController.getLibrarian);
router.get('/librarians', auth, userController.listLibrarians);

router.use(auth);
router.put('/:id/reset-password', requireConfirmedSuperAdmin, passwordResetLimiter, userController.resetPassword);

router.use(requireRole('LIBRARIAN'));

router.get('/', userController.listUsers);
router.post('/', userController.createUser);
router.post('/bulk-import/preview', patronWorkbookUpload, userController.previewPatronImport);
router.post('/bulk-import', patronWorkbookUpload, userController.importPatrons);
router.post('/bulk-students', userController.bulkCreateStudents);
router.post('/bulk-transfer', userController.bulkTransferStudents);
router.post('/graduate', userController.graduateStudents);
router.get('/:id', userController.getUser);
router.put('/:id', userController.updateUser);
router.put('/:id/block', userController.toggleBlock);
router.get('/:id/qrcards', userController.getQRCards);
router.post('/:user_id/qrcards/regenerate', userController.regenerateQR);
router.delete('/:id/qrcards/:cardId', userController.deleteCard);
router.put('/:id/qrcards/:cardId', userController.updateCard);
router.delete('/:id', userController.deleteUser);

module.exports = router;
