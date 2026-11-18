const rateLimit = require('express-rate-limit');

const createLimiter = (max, message, skipSuccessfulRequests = false) => rateLimit({
  windowMs: 15 * 60 * 1000,
  max,
  skipSuccessfulRequests,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message }
});

module.exports = {
  loginLimiter: createLimiter(10, 'Too many unsuccessful sign-in attempts. Try again later.', true),
  passwordResetLimiter: createLimiter(10, 'Too many password resets. Try again later.'),
  passwordSetupLimiter: createLimiter(10, 'Too many password setup attempts. Try again later.')
};
