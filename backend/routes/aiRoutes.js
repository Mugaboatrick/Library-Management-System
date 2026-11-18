const express = require('express');
const { auth } = require('../middleware/auth');
const { askAssistant, getContext } = require('../controllers/aiController');

const router = express.Router();

router.get('/context', auth, getContext);
router.post('/chat', auth, askAssistant);

module.exports = router;
