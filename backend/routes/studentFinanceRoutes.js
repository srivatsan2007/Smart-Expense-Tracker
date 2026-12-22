'use strict';

const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/authMiddleware');
const {
  getOverview,
  saveSettings,
  addAllowance,
  getFees,
  addFee,
  editFee,
  removeFee,
} = require('../controllers/studentFinanceController');

router.use(protect);

router.get('/overview', getOverview);
router.get('/settings', async (req, res) => {
  const { admin } = require('../db');
  const { getStudentSettings } = require('../services/studentFinanceService');
  try {
    const settings = await getStudentSettings(admin.firestore(), req.user.id);
    res.json({ success: true, settings });
  } catch {
    res.status(500).json({ success: false, message: 'Failed to load student settings.' });
  }
});
router.put('/settings', saveSettings);
router.post('/allowance', addAllowance);
router.get('/fees', getFees);
router.post('/fees', addFee);
router.put('/fees/:id', editFee);
router.delete('/fees/:id', removeFee);

module.exports = router;
