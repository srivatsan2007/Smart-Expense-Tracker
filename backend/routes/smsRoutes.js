const express = require('express');
const router = express.Router();
const { importSms } = require('../controllers/smsController');
const { protect } = require('../middleware/authMiddleware');

router.post('/import', protect, importSms);

module.exports = router;
