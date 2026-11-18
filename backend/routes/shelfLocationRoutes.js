const express = require('express');
const router = express.Router();
const shelfLocationController = require('../controllers/shelfLocationController');
const { auth, requireRole } = require('../middleware/auth');

router.use(auth, requireRole('LIBRARIAN'));
router.get('/', shelfLocationController.listShelfLocations);
router.post('/', shelfLocationController.createShelfLocation);
router.put('/:id', shelfLocationController.updateShelfLocation);
router.delete('/:id', shelfLocationController.deleteShelfLocation);

module.exports = router;
