'use strict';

const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/authMiddleware');
const { rateLimit } = require('../middleware/rateLimit');
const {
  getPreferences,
  updatePreferences,
  resetPreferences,
} = require('../controllers/preferencesController');

router.use(protect);

router.get('/', rateLimit({ windowMs: 60 * 1000, max: 120 }), getPreferences);
router.put('/', rateLimit({ windowMs: 60 * 1000, max: 60 }), updatePreferences);
router.post('/reset', rateLimit({ windowMs: 60 * 1000, max: 30 }), resetPreferences);

module.exports = router;
