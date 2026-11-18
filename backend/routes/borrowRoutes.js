const express = require('express');
const router = express.Router();
const borrowController = require('../controllers/borrowController');
const { auth, requireRole } = require('../middleware/auth');

// Members use the same endpoint to place a physical-book request or borrow a
// digital e-book for themselves. A librarian also uses it to issue a copy at the
// desk after scanning the member card and book. The controller ignores any
// borrower fields supplied by a member, so nobody can borrow on another account.
router.post('/borrow', auth, borrowController.borrowBook);
router.get('/return/scan', auth, requireRole('LIBRARIAN'), borrowController.lookupReturnByCopy);
router.post('/return', auth, requireRole('LIBRARIAN'), borrowController.returnBook);
router.get('/borrowers/:userId/status', auth, requireRole('LIBRARIAN'), borrowController.getBorrowerBorrowingStatus);
// Teacher borrowing without a QR card: search registered TEACHER accounts,
// then the desk verifies the selected account by user ID.
router.get('/teachers/search', auth, requireRole('LIBRARIAN'), borrowController.searchTeachers);
// Student borrowing without scanning the QR card: search registered STUDENT
// accounts by name, student ID or email, then verify the selected account.
router.get('/students/search', auth, requireRole('LIBRARIAN'), borrowController.searchStudents);
router.post('/return-my', auth, borrowController.returnMyBook);
router.get('/', auth, requireRole('LIBRARIAN'), borrowController.listBorrowings);
// Loan policy (fine rate, default period) — read by the desk so the numbers it
// shows are the numbers the server charges. Declared before /:id routes.
router.get('/policy', auth, requireRole('LIBRARIAN'), borrowController.getLoanPolicy);
router.post('/:id/approve', auth, requireRole('LIBRARIAN'), borrowController.approveBorrow);
router.post('/:id/reject', auth, requireRole('LIBRARIAN'), borrowController.rejectBorrow);

// Moving a return deadline is a desk decision, so it sits behind the same
// librarian guard as issuing and receiving a book.
router.patch('/:id/due-date', auth, requireRole('LIBRARIAN'), borrowController.updateDueDate);

// User's own history and current borrowing position
router.get('/mine/status', auth, borrowController.getMyBorrowingStatus);
router.get('/mine', auth, borrowController.myBorrowings);

module.exports = router;
