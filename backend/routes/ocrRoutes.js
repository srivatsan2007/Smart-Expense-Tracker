const express = require('express');
const router = express.Router();
const { upload, scanReceipt } = require('../controllers/ocrController');
const { protect } = require('../middleware/authMiddleware');

router.post(
  '/scan',
  protect,
  (req, res, next) => {
    upload.single('receipt')(req, res, (err) => {
      if (err) {
        return res.status(400).json({
          success: false,
          message: err.message || 'Invalid receipt file upload',
        });
      }
      next();
    });
  },
  scanReceipt
);

module.exports = router;
