const express = require('express');
const router = express.Router();
const {
  registerUser,
  loginUser,
  getUserProfile,
  getEmailByMobile,
  updateUserProfile,
  deleteMyAccount,
} = require('../controllers/authController');
const { protect } = require('../middleware/authMiddleware');
const { rateLimit } = require('../middleware/rateLimit');

const loginLimiter = rateLimit({ windowMs: 60 * 1000, max: 20 });
const lookupLimiter = rateLimit({ windowMs: 60 * 1000, max: 10 });
const registerLimiter = rateLimit({ windowMs: 60 * 1000, max: 15 });

router.post('/register', registerLimiter, protect, registerUser);
router.post('/login', loginLimiter, loginUser);
router.post('/get-email', lookupLimiter, getEmailByMobile);
router.get('/profile', protect, getUserProfile);
router.put('/profile', protect, updateUserProfile);
router.delete('/profile', protect, deleteMyAccount);

module.exports = router;
