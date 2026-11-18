export const USER_ROLES = Object.freeze([
  'SUPER_ADMIN', 'SECONDARY_ADMIN', 'TVET_ADMIN',
  'LIBRARIAN', 'STUDENT', 'TEACHER', 'GUEST'
]);

export const normalizeRole = (role) => String(role || '').trim().toUpperCase();
export const isAdminRole = (role, isAdmin = false) => Boolean(isAdmin) || [
  'SUPER_ADMIN', 'SECONDARY_ADMIN', 'TVET_ADMIN', 'LIBRARIAN'
].includes(normalizeRole(role));
export const isSuperAdmin = (user) => (
  normalizeRole(user?.role) === 'SUPER_ADMIN' &&
  String(user?.customer_id || '').trim().toUpperCase() === 'LIB0001' &&
  String(user?.email || '').trim().toLowerCase() === 'librarian@hopehavenschool.org'
);

export const getRoleHomePath = (role, isAdmin = false) => {
  if (isAdmin) return '/admin';
  switch (normalizeRole(role)) {
    case 'SUPER_ADMIN':
    case 'SECONDARY_ADMIN':
    case 'TVET_ADMIN':
    case 'LIBRARIAN': return '/admin';
    case 'STUDENT': return '/student';
    case 'TEACHER': return '/teacher';
    case 'GUEST': return '/guest';
    default: return '/login';
  }
};
