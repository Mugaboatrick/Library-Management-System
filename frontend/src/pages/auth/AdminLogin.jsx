import React, { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { notifications as toast } from '../../utils/notifications';
import BackButton from '../../components/common/BackButton';
import PasswordInput from '../../components/common/PasswordInput';
import { BRAND } from '../../config/branding';
import { isAdminRole } from '../../utils/userRoles';

const AdminLogin = () => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const { login, logout } = useAuth();
  const navigate = useNavigate();

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    try {
      const user = await login(email, password);
      if (!isAdminRole(user.role, user.is_admin)) {
        await logout();
        toast.error('Librarian access only — members sign in by scanning their QR card');
        return;
      }
      toast.success(`Welcome back, ${user.first_name}!`);
      navigate('/admin');
    } catch (err) {
      toast.error(err.response?.data?.message || 'Login failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-primary-900 to-primary-700 p-4 relative">
      <div className="w-full max-w-[440px] relative z-10">
        <div className="mb-3 sm:mb-4">
          <BackButton />
        </div>
        <div className="bg-white rounded-3xl shadow-2xl ring-1 ring-black/5 p-4 sm:p-6 animate-zoom-in">
          <div className="text-center mb-5 animate-fade-up">
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-primary-50 ring-1 ring-primary-100">
              <img src={BRAND.logoPath} alt={BRAND.logoAlt} className="h-9 w-9 object-contain" />
            </div>
            <h1 className="text-base sm:text-lg font-bold leading-tight text-primary-800">Librarian Sign In</h1>
            <p className="mt-1 text-2xs sm:text-xs text-gray-500">{BRAND.name} — {BRAND.description}</p>
          </div>

          <form onSubmit={handleSubmit} autoComplete="off" className="space-y-4">
            <div>
              <label className="mb-1.5 block text-sm font-semibold text-gray-700">Email</label>
              <input
                type="email"
                autoComplete="off"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="h-11 w-full rounded-xl border border-gray-300 px-3.5 text-sm text-gray-800 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-100"
                placeholder="Enter your email address"
                required
              />
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-semibold text-gray-700">Password</label>
              <PasswordInput
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="h-11 w-full rounded-xl border border-gray-300 px-3.5 text-sm text-gray-800 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-100"
                placeholder="Enter your password"
                required
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="h-11 w-full rounded-xl bg-primary-700 text-sm font-semibold text-white transition hover:bg-primary-800 disabled:opacity-50"
            >
              {loading ? 'Signing in...' : 'Sign In'}
            </button>
          </form>

          <div className="mt-5 border-t border-gray-200 pt-5 text-center">
            <p className="text-xs text-gray-500">Members sign in by scanning their library card.</p>
            <Link
              to="/login"
              className="mt-2 inline-block text-sm font-semibold text-primary-700 hover:text-primary-800"
            >
              Scan QR Card
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
};

export default AdminLogin;