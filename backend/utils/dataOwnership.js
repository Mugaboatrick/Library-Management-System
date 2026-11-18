const { isConfirmedSuperAdmin } = require('./userRoles');

const isScopedAdmin = (user) => Boolean(user?.is_admin) && !isConfirmedSuperAdmin(user);

const adminOwnerScope = (user, ownerColumn) => {
  if (!isScopedAdmin(user)) return { clause: '', params: [] };
  return { clause: `${ownerColumn} = ?`, params: [user.id] };
};

const adminOwnerFilters = (user, ownerColumns) => {
  const scopes = ownerColumns
    .map((ownerColumn) => adminOwnerScope(user, ownerColumn))
    .filter((scope) => scope.clause);
  return {
    clause: scopes.map((scope) => scope.clause).join(' AND '),
    params: scopes.flatMap((scope) => scope.params)
  };
};

const adminOwnerId = (user) => (user?.is_admin ? Number(user.id) : null);

module.exports = { isScopedAdmin, adminOwnerScope, adminOwnerFilters, adminOwnerId };
