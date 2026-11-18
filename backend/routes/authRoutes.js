const express = require('express');
const router = express.Router();
const { register, login, loginWithQR, getMe, changePassword, logout, uploadProfileImage, removeProfileImage } = require('../controllers/authController');
const { auth, requireRole } = require('../middleware/auth');
const { uploadProfile } = require('../middleware/upload');
const adminManagementController = require('../controllers/adminManagementController');
const {
  loginLimiter,
  passwordSetupLimiter
} = require('../middleware/passwordFlowRateLimiters');

// Account creation is librarian-only. Members (students/teachers/guests)
// sign in by scanning their QR access cards.
router.post('/register', auth, requireRole('LIBRARIAN'), register);
router.post('/login', loginLimiter, login);
router.post('/login/qr', loginWithQR);
router.post('/admin-password-setup/validate', passwordSetupLimiter, adminManagementController.validatePasswordSetup);
router.post('/admin-password-setup', passwordSetupLimiter, adminManagementController.completePasswordSetup);
router.get('/me', auth, getMe);
router.post('/logout', logout);
router.put('/profile-image', auth, uploadProfile.single('image'), uploadProfileImage);
router.delete('/profile-image', auth, removeProfileImage);
router.put('/change-password', auth, passwordSetupLimiter, changePassword);

module.exports = router;
