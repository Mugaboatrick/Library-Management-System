// Password policy: minimum length only.
const STRONG_PASSWORD_RE = /.{8,}/;

// Returns an error message string when the password is invalid, or null when valid.
function passwordStrengthError(password) {
  if (!password || password.length < 8) {
    return 'Password must be at least 8 characters';
  }
  return null;
}

module.exports = { STRONG_PASSWORD_RE, passwordStrengthError };