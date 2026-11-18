const express = require('express');
const rateLimit = require('express-rate-limit');
const router = express.Router();
const controller = require('../controllers/adminManagementController');
const { auth, requireConfirmedSuperAdmin } = require('../middleware/auth');
const { passwordResetLimiter } = require('../middleware/passwordFlowRateLimiters');

const smtpTestLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 3,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'SMTP test limit reached. Try again later.' }
});

router.use(auth, requireConfirmedSuperAdmin);
router.get('/smtp/status', controller.smtpStatus);
router.post('/smtp/test', smtpTestLimiter, controller.testSmtp);
router.get('/roles', controller.listRoles);
router.get('/admins', controller.listAdmins);
router.get('/admins/:id/invitations', controller.listAdminInvitations);
router.post('/admins/:id/invitations', controller.reissueAdminInvitation);
router.post('/admins/:id/invitations/:invitationId/revoke', controller.revokeAdminInvitation);
router.post('/admins', controller.createAdmin);
router.patch('/admins/:id', controller.updateAdmin);
router.post('/admins/:id/password-reset', passwordResetLimiter, controller.resetAdminPassword);
router.post('/admins/:id/deactivate', controller.deactivateAdmin);
router.delete('/admins/:id', controller.deleteAdmin);
router.get('/audit-logs', controller.listAuditLogs);

module.exports = router;
