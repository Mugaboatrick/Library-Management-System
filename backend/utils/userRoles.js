const BUILT_IN_ROLES = Object.freeze([
  'SUPER_ADMIN',
  'SECONDARY_ADMIN',
  'TVET_ADMIN',
  'LIBRARIAN',
  'STUDENT',
  'TEACHER',
  'GUEST'
]);
const VALID_ROLES = BUILT_IN_ROLES;
const CONFIRMED_SUPER_ADMIN = Object.freeze({
  customer_id: 'LIB0001',
  email: 'librarian@hopehavenschool.org'
});

const normalizeRole = (role) => String(role || '').trim().toUpperCase();
const isLibraryAdminRole = (role, isAdmin = false) => Boolean(isAdmin) || [
  'LIBRARIAN', 'SUPER_ADMIN', 'SECONDARY_ADMIN', 'TVET_ADMIN'
].includes(normalizeRole(role));
const isConfirmedSuperAdmin = (user) => (
  normalizeRole(user?.role) === 'SUPER_ADMIN' &&
  String(user?.customer_id || '').trim().toUpperCase() === CONFIRMED_SUPER_ADMIN.customer_id &&
  String(user?.email || '').trim().toLowerCase() === CONFIRMED_SUPER_ADMIN.email
);

const isValidRole = (role) => VALID_ROLES.includes(normalizeRole(role));

async function getRoleId(db, role) {
  const normalizedRole = normalizeRole(role);
  const [rows] = await db.query(
    'SELECT id, is_admin FROM roles WHERE name = ? LIMIT 1',
    [normalizedRole]
  );
  if (rows.length === 0 || (!isValidRole(normalizedRole) && Number(rows[0].is_admin) !== 1)) {
    throw new Error(`The ${normalizedRole} role is missing from the roles table.`);
  }
  return rows[0].id;
}

async function resolveUserRole(db, user) {
  const role = normalizeRole(user.role);
  if (!user.id || !role) return null;
  if (role === 'SUPER_ADMIN' && !isConfirmedSuperAdmin(user)) return null;
  const [roleRows] = await db.query(
    'SELECT id, is_admin, responsibility FROM roles WHERE name = ? LIMIT 1',
    [role]
  );
  if (roleRows.length === 0 || (!isValidRole(role) && Number(roleRows[0].is_admin) !== 1)) return null;
  const roleId = roleRows[0].id;
  user.is_admin = Number(roleRows[0].is_admin) === 1;
  user.responsibility = roleRows[0].responsibility || null;
  if (user.role_id !== null && user.role_id !== undefined) {
    return Number(user.role_id) === Number(roleId) ? role : null;
  }

  await db.query(
    'UPDATE users SET role_id = ? WHERE id = ? AND role_id IS NULL',
    [roleId, user.id]
  );

  const [rows] = await db.query(
    `SELECT r.name
     FROM users u
     JOIN roles r ON r.id = u.role_id
     WHERE u.id = ?`,
    [user.id]
  );
  return rows.length > 0 && normalizeRole(rows[0].name) === role ? role : null;
}

module.exports = {
  VALID_ROLES,
  CONFIRMED_SUPER_ADMIN,
  normalizeRole,
  isLibraryAdminRole,
  isConfirmedSuperAdmin,
  isValidRole,
  getRoleId,
  resolveUserRole
};
