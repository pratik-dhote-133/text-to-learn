const rateLimit = require('express-rate-limit');

// Rate limiter per user (identified by req.user._id). Uses a sliding window of 1 hour.
// Adjust limits as needed (e.g., 10 requests per hour for generation endpoints).
const generateLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 10, // limit each user to 10 requests per windowMs
  message: { error: 'Too many requests, please try again later.' },
  keyGenerator: (req) => {
    // If user is authenticated, use user ID, else fallback to IP.
    return req.user && req.user._id ? req.user._id.toString() : req.ip;
  },
  skipFailedRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
});

module.exports = {
  generateLimiter,
};
