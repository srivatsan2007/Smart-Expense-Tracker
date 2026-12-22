'use strict';

const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/authMiddleware');
const {
  getMemories,
  getSuggestion,
  updateSettings,
  updateMemory,
  removeMemory,
  clearMemories,
  confirmLearning,
} = require('../controllers/merchantMemoryController');

router.use(protect);

router.get('/', getMemories);
router.get('/suggest', getSuggestion);
router.post('/suggest', getSuggestion);
router.post('/learn', confirmLearning);
router.put('/settings', updateSettings);
router.put('/:id', updateMemory);
router.delete('/', clearMemories);
router.delete('/:id', removeMemory);

module.exports = router;
