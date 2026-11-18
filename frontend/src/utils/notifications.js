import { toast } from 'react-toastify';

const safeErrorMessage = (message) => {
  if (typeof message !== 'string') return message;
  const looksSensitive = /(?:\bSELECT\b.+\bFROM\b|\bINSERT\b.+\bINTO\b|\bUPDATE\b.+\bSET\b|\bDELETE\b.+\bFROM\b|SQLSTATE\[|ER_[A-Z_]+|using password:\s*(?:yes|no)|\b(?:password|secret|credential)\s*[:=]|^\s*at\s+\S+\s+\()/i.test(message);
  return looksSensitive
    ? 'An unexpected server error occurred. Please try again or contact the library administrator.'
    : message;
};

export const notifications = {
  success: (message, options) => toast.success(message, options),
  error: (message, options) => toast.error(safeErrorMessage(message), options),
  warn: (message, options) => toast.warning(message, options),
  warning: (message, options) => toast.warning(message, options),
  info: (message, options) => toast.info(message, options),
  loading: (message, options) => toast.loading(message, options),
  promise: (promise, messages, options) => toast.promise(promise, messages, options),
  dismiss: (toastId) => toast.dismiss(toastId),
  dismissAll: () => toast.dismiss()
};
