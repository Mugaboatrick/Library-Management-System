const express = require('express');
const router = express.Router();
const reportController = require('../controllers/reportController');
const { auth, requireRole } = require('../middleware/auth');
const { calculateDailyFines, sendDueDateReminders } = require('../cron/fineCron');

// Public summary (any authenticated user) - used by the Welcome page
router.get('/public-summary', auth, reportController.publicSummary);

router.use(auth, requireRole('LIBRARIAN'));

router.get('/dashboard', reportController.dashboard);
router.get('/analytics', reportController.analytics);
// Complete filtered set for one dashboard section, used by Download / Print.
router.get('/section-records', reportController.sectionRecords);
router.get('/most-borrowed', reportController.mostBorrowedBooks);
router.get('/monthly-trends', reportController.monthlyTrends);
router.get('/users', reportController.userReport);
router.get('/fines', reportController.fineReport);
router.get('/audit-logs', reportController.auditLogs);

// Manual run of the daily sweep. Both jobs are idempotent — running this twice
// changes nothing the second time — so it is safe to use for testing, or to
// catch up after the server was down at midnight.
router.post('/run-fine-cron', async (req, res) => {
  const reminders = await sendDueDateReminders();
  const fines = await calculateDailyFines();
  res.json({
    success: true,
    message: `Due-date reminders: ${reminders.sent} sent. Overdue loans processed: ${fines.processed}.`,
    reminders,
    fines
  });
});

module.exports = router;
