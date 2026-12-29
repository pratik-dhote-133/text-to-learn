const express = require('express');
const router  = express.Router();
const {
  registerUser,
  verifyEmail,
  resendVerification,
  loginUser,
  googleAuth,
  guestAuth,
  forgotPassword,
  resetPassword,
  getMe,
} = require('../controllers/authController');
const { protect } = require('../middleware/authMiddleware');
const { guestAuthLimiter } = require('../middleware/rateLimiter');

// Registration & email verification
router.post('/register',             registerUser);
router.get('/verify-email/:token',   verifyEmail);
router.post('/resend-verification',  resendVerification);

// Login
router.post('/login',  loginUser);
router.post('/google', googleAuth);
router.post('/guest',  guestAuthLimiter, guestAuth);

// Password reset (two-step, token-based)
router.post('/forgot-password',        forgotPassword);
router.post('/reset-password/:token',  resetPassword);

// Protected
router.get('/me', protect, getMe);

module.exports = router;
