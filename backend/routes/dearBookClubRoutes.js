const express = require('express');
const { auth, requireRole } = require('../middleware/auth');
const controller = require('../controllers/dearBookClubController');

const router = express.Router();
router.use(auth, requireRole('LIBRARIAN'));

router.get('/categories', controller.listCategories);
router.get('/students/search', controller.searchStudents);
router.get('/students/:studentId/history', controller.getStudentHistory);
router.get('/:category/members', controller.listMembers);
router.post('/:category/members', controller.addMember);
router.put('/:category/members/:id', controller.updateMember);
router.post('/:category/members/:id/complete', controller.completeMember);
router.post('/:category/members/:id/transfer', controller.transferMember);
router.delete('/:category/members/:id', controller.removeMember);

module.exports = router;
