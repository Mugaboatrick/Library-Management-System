import React from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import Spinner from './Spinner';
import { getRoleHomePath, isAdminRole, isSuperAdmin, normalizeRole } from '../../utils/userRoles';

// Protect routes: require login, optionally require roles
const ProtectedRoute = ({ children, roles }) => {
  const { user, loading, sessionError, retrySession } = useAuth();

  if (loading) return <Spinner full />;
  if (sessionError) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 dark:bg-slate-950">
        <div className="max-w-md rounded-xl border border-amber-200 bg-white p-6 text-center shadow-sm dark:border-amber-900 dark:bg-slate-900">
          <h1 className="text-lg font-semibold text-slate-900 dark:text-white">Can’t verify your session</h1>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
            Your session has not been signed out. The library server could not be reached to restore it.
          </p>
          <button
            type="button"
            onClick={retrySession}
            className="mt-4 rounded-lg bg-[#3f6115] px-4 py-2 text-sm font-semibold text-white hover:bg-[#2c430e]"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  // An account still on the librarian's temporary password goes to the
  // mandatory change-password page instead of the page it asked for. The
  // backend refuses the data anyway; this keeps the UI honest about why.
  if (user.must_change_password) {
    return <Navigate to="/change-password" replace />;
  }

  const role = normalizeRole(user.role);
  const roleHome = getRoleHomePath(role, user.is_admin);
  if (roleHome === '/login') {
    return <Navigate to="/login" replace />;
  }

  const allowedRoles = roles?.map(normalizeRole) || [];
  const confirmedSuperAdmin = isSuperAdmin(user);
  const roleAllowed = (allowedRoles.includes(role) && (role !== 'SUPER_ADMIN' || confirmedSuperAdmin)) ||
    (allowedRoles.includes('LIBRARIAN') &&
      isAdminRole(user.role, user.is_admin) &&
      (role !== 'SUPER_ADMIN' || confirmedSuperAdmin)) ||
    (allowedRoles.includes('ADMIN') && Boolean(user.is_admin));
  if (roles && !roleAllowed) {
    return <Navigate to={roleHome} replace />;
  }

  return children;
};

export default ProtectedRoute;
