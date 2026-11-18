import React from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { getRoleHomePath } from '../../utils/userRoles';

const BackButton = ({ to, label = 'Back', className = '' }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();

  const home = to || (user ? getRoleHomePath(user.role, user.is_admin) : '/');

  if (location.pathname === home) return null;

  return (
    <button
      type="button"
      onClick={() => navigate(home)}
      className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white text-[#3f6115] border border-[#3f6115]/30 shadow-sm text-sm font-semibold hover:bg-green-50 hover:border-[#3f6115] transition ${className}`}
    >
      <span aria-hidden="true" className="text-base leading-none"></span> {label}
    </button>
  );
};

export default BackButton;