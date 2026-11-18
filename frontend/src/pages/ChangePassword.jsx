import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { authService } from '../services';
import { authStorage } from '../services/authStorage';
import PasswordInput from '../components/common/PasswordInput';
import { notifications as toast } from '../utils/notifications';
import { getRoleHomePath } from '../utils/userRoles';
import { BRAND } from '../config/branding';
import { Check } from 'lucide-react';

// Mandatory first-login password setup.
//
// A member signs in with the temporary password the librarian issued; the
// backend refuses every protected route until this is completed, so this page
// is the only place they can go. Until the change succeeds there is no Sign Out
// and no way onward — which is exactly the point.
const ChangePassword = () => {
  const navigate = useNavigate();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);

  const storedUser = authStorage.getUser();
  const name = storedUser ? `${storedUser.first_name || ''}`.trim() : '';

  const validate = () => {
    const next = {};
    if (!currentPassword) next.currentPassword = 'Enter the temporary password you were given';
    if (!newPassword) {
      next.newPassword = 'Enter your new password';
    } else if (newPassword.length < 8) {
      next.newPassword = 'Password must be at least 8 characters';
    }
    if (!confirmPassword) {
      next.confirmPassword = 'Confirm your new password';
    } else if (confirmPassword !== newPassword) {
      next.confirmPassword = 'The two passwords do not match';
    }
    // The temporary password the librarian knows must never become the
    // permanent one.
    if (newPassword && newPassword === currentPassword) {
      next.newPassword = 'Choose a password different from your temporary password';
    }
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (saving || done) return;
    if (!validate()) return;
    setSaving(true);
    try {
      const res = await authService.changePassword({
        old_password: currentPassword,
        new_password: newPassword
      });

      const user = authStorage.getUser();
      if (user) authStorage.setUser({ ...user, must_change_password: false });
      window.dispatchEvent(new Event('auth-storage-change'));

      setDone(true);
      toast.success('Your password has been updated. Welcome to the library!');
      // Send them to their own home: a member must never land in the
      // librarian's dashboard.
      setTimeout(() => navigate(getRoleHomePath(storedUser?.role, storedUser?.is_admin), { replace: true }), 1200);
    } catch (err) {
      const message = err.response?.data?.message || 'Could not change your password';
      // A wrong temporary password belongs on the first field; anything else is
      // a general problem with the new password.
      if (/incorrect|temporary/i.test(message) && /incorrect/i.test(message)) {
        setErrors({ currentPassword: 'That is not your temporary password' });
      } else {
        toast.error(message);
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-green-50 via-white to-emerald-50/60 flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-md">
        <div className="text-center mb-6">
          <img src={BRAND.logoPath} alt={BRAND.logoAlt} className="w-16 h-16 object-contain mx-auto mb-3" />
          <p className="text-sm font-bold tracking-wide text-[#3f6115]">{BRAND.name}</p>
          <p className="mt-1 text-xs font-semibold uppercase tracking-wider text-slate-500">Secure Account Password Reset</p>
          <h1 className="text-2xl font-extrabold text-[#2c430e]">
            {done ? 'Password updated' : `Welcome${name ? `, ${name}` : ''}!`}
          </h1>
        </div>

        <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-6 sm:p-7">
          {!done ? (
            <>
              {/* The exact wording the requirement asks members to see */}
              <div className="mb-5 rounded-xl bg-primary-50 border border-primary-100 px-4 py-3">
                <p className="text-sm text-[#3f6115] font-semibold leading-relaxed">
                  Welcome! For your security, please create a new password before continuing.
                </p>
              </div>

              <form onSubmit={handleSubmit} className="space-y-4" autoComplete="off">
                <div>
                  <label htmlFor="temporary-password" className="block text-xs font-semibold text-gray-600 mb-1">Temporary password</label>
                  <PasswordInput
                    id="temporary-password"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    placeholder="The password from the librarian"
                    autoComplete="current-password"
                    className="w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-primary-500 focus:outline-none"
                  />
                  {errors.currentPassword && (
                    <p className="mt-1 text-xs text-red-600">{errors.currentPassword}</p>
                  )}
                </div>

                <div>
                  <label htmlFor="new-password" className="block text-xs font-semibold text-gray-600 mb-1">New password</label>
                  <PasswordInput
                    id="new-password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="At least 8 characters"
                    autoComplete="new-password"
                    className="w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-primary-500 focus:outline-none"
                  />
                  {errors.newPassword ? (
                    <p className="mt-1 text-xs text-red-600">{errors.newPassword}</p>
                  ) : (
                    <p className="mt-1 text-xs text-gray-500">
                      Use at least 8 characters. It must be different from your temporary password.
                    </p>
                  )}
                </div>

                <div>
                  <label htmlFor="confirm-new-password" className="block text-xs font-semibold text-gray-600 mb-1">Confirm new password</label>
                  <PasswordInput
                    id="confirm-new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter your new password"
                    autoComplete="new-password"
                    className="w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-primary-500 focus:outline-none"
                  />
                  {errors.confirmPassword && (
                    <p className="mt-1 text-xs text-red-600">{errors.confirmPassword}</p>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={saving}
                  className="w-full py-2.5 rounded-lg bg-[#8DC640] hover:bg-[#7ab332] text-white text-sm font-bold transition disabled:opacity-60"
                >
                  {saving ? 'Saving…' : 'Save password and continue'}
                </button>
              </form>

              <p className="mt-4 text-xs text-gray-500 leading-relaxed">
                You cannot open the dashboard or any other page until your new password is saved. If you
                have forgotten your temporary password, ask the librarian to issue a new one.
              </p>
            </>
          ) : (
            <div className="text-center py-4">
              <span className="inline-flex w-14 h-14 rounded-full bg-green-100 text-green-600 items-center justify-center mb-3">
                <Check className="h-7 w-7" strokeWidth={2} aria-hidden="true" />
              </span>
              <p className="text-sm text-gray-600 leading-relaxed">
                Your password has been changed. Taking you to your dashboard…
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default ChangePassword;