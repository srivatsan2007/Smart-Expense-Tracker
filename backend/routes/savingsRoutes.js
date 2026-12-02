const express = require('express');
const router = express.Router();
const {
  getSavingsGoals,
  createSavingsGoal,
  updateSavingsGoal,
  deleteSavingsGoal,
  addContribution,
  withdrawFromGoal,
  getPassbook,
} = require('../controllers/savingsController');
const { protect } = require('../middleware/authMiddleware');

router.route('/')
  .get(protect, getSavingsGoals)
  .post(protect, createSavingsGoal);

router.post('/:id/contributions', protect, addContribution);
router.post('/:id/withdrawals', protect, withdrawFromGoal);
router.get('/:id/passbook', protect, getPassbook);

router.route('/:id')
  .put(protect, updateSavingsGoal)
  .delete(protect, deleteSavingsGoal);

module.exports = router;
