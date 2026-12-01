'use strict';

const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/authMiddleware');
const { rateLimit } = require('../middleware/rateLimit');
const {
  listMonthlyReports,
  getPendingReports,
  getMonthlyReport,
  downloadMonthlyReportPdf,
  acknowledgeMonthlyReport,
  retryMonthlyReport,
} = require('../controllers/monthlyReportController');

router.use(protect);
router.use(rateLimit({ windowMs: 60 * 1000, max: 60 }));

router.get('/', listMonthlyReports);
router.get('/pending', getPendingReports);
router.get('/:key', getMonthlyReport);
router.get('/:key/pdf', downloadMonthlyReportPdf);
router.post('/:key/ack', acknowledgeMonthlyReport);
router.post('/:key/retry', retryMonthlyReport);

module.exports = router;
