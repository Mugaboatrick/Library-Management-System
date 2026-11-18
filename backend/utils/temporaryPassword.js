const TEMPORARY_PASSWORD_EXPIRY_HOURS = 24;
const TEMPORARY_PASSWORD_PATTERN = /^Temp!1[a-f0-9]{48}$/;

const isTemporaryPasswordFormatValid = (password) => (
  typeof password === 'string' && TEMPORARY_PASSWORD_PATTERN.test(password)
);

module.exports = {
  TEMPORARY_PASSWORD_EXPIRY_HOURS,
  isTemporaryPasswordFormatValid
};
