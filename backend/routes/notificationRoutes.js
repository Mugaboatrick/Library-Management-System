const router = require('express').Router();
const { auth } = require('../middleware/auth');
const notificationController = require('../controllers/notificationController');

// Notifications are private to their owner. Every route here takes the account
// from the auth token only — there is no user id in any path or query, so there
// is nothing for a caller to tamper with. The single-notification route 404s
// rather than 403s on someone else's id, which would otherwise confirm that it
// exists.
router.get('/', auth, notificationController.getMyNotifications);
router.get('/read-all', auth, notificationController.markAllRead);
router.get('/:id', auth, notificationController.getNotification);
router.post('/:id/read', auth, notificationController.markRead);
router.post('/:id/unread', auth, notificationController.markUnread);
router.post('/:id/bookmark', auth, notificationController.toggleBookmark);

module.exports = router;