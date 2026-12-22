const express = require('express');
const router = express.Router();
const { getBudget, setBudget, getDailySpendingLimit } = require('../controllers/budgetController');
const { protect } = require('../middleware/authMiddleware');

router.get('/daily-limit', protect, getDailySpendingLimit);

router.route('/')
  .get(protect, getBudget)
  .post(protect, setBudget);

module.exports = router;
