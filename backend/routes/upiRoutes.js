'use strict';

const express = require('express');
const multer = require('multer');
const router = express.Router();
const c = require('../controllers/upiController');
const { protect } = require('../middleware/authMiddleware');
const { rateLimit } = require('../middleware/rateLimit');
const { MAX_FILE_BYTES } = require('../services/upi/receiptStorage');

// Files are held in memory only long enough to validate (magic bytes) and store them privately.
// Nothing is written to a public folder.
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_FILE_BYTES, files: 1 } });

const uploadLimiter = rateLimit({ windowMs: 60 * 1000, max: 20 });
const checkLimiter = rateLimit({ windowMs: 60 * 1000, max: 120 });

const receiveFile = (req, res, next) => {
  upload.single('file')(req, res, (err) => {
    if (!err) return next();
    const tooBig = err.code === 'LIMIT_FILE_SIZE';
    res.status(tooBig ? 413 : 400).json({ message: tooBig ? 'File is too large (maximum 5 MB)' : 'Invalid file upload' });
  });
};

// Static paths first so they are never captured by /:id
router.get('/summary', protect, c.summary);
router.get('/report', protect, c.report);
router.get('/check-reference', protect, checkLimiter, c.checkReference);

router.route('/').get(protect, c.list).post(protect, c.create);

router.route('/:id').get(protect, c.getOne).put(protect, c.update).delete(protect, c.remove);

router.get('/:id/linkable', protect, c.linkable);
router.route('/:id/link').post(protect, c.link).delete(protect, c.unlink);

router.post('/:id/attachments', protect, uploadLimiter, receiveFile, c.uploadAttachment);
router.route('/:id/attachments/:attId').get(protect, c.downloadAttachment).delete(protect, c.deleteAttachment);

module.exports = router;
