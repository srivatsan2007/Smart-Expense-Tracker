const express = require('express');
const router = express.Router();
const { upload, previewStatement, importStatement } = require('../controllers/statementController');
const { protect } = require('../middleware/authMiddleware');

router.post('/preview', protect, (req, res, next) => {
  upload.single('statement')(req, res, (err) => {
    if (err) {
      const msg = err.code === 'LIMIT_FILE_SIZE'
        ? 'The file is too large. Please upload a file under 10 MB.'
        : (err.message || 'Invalid file upload');
      return res.status(400).json({ message: msg });
    }
    next();
  });
}, previewStatement);

router.post('/import', protect, importStatement);

module.exports = router;
