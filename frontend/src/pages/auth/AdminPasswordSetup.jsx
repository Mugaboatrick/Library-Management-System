import { useEffect, useState } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import PasswordInput from '../../components/common/PasswordInput';
import { authService } from '../../services';
import { notifications as toast } from '../../utils/notifications';
import { BRAND } from '../../config/branding';

const validationErrorMessage = (error) => {
  if (error.response?.data?.message) return error.response.data.message;
  if (error.response) return `The password setup service returned an unexpected error (${error.response.status}).`;
  return 'Could not reach the password setup service. Check your connection and try again.';
};

const AdminPasswordSetup = () => {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [saving, setSaving] = useState(false);
  const [complete, setComplete] = useState(false);
  const [validating, setValidating] = useState(true);
  const [invitation, setInvitation] = useState(null);
  const [linkError, setLinkError] = useState('');
  const hashToken = new URLSearchParams(window.location.hash.replace(/^#/, '')).get('token');
  const token = hashToken || params.get('token') || '';

  useEffect(() => {
    let active = true;
    if (!token) {
      setLinkError('This invitation link does not contain a token.');
      setValidating(false);
      return () => { active = false; };
    }

    setValidating(true);
    setLinkError('');
    authService.validateAdminPasswordSetup({ token })
      .then((response) => {
        if (active) setInvitation(response.data.data);
      })
      .catch((error) => {
        if (active) {
          setInvitation(null);
          setLinkError(validationErrorMessage(error));
        }
      })
      .finally(() => {
        if (active) setValidating(false);
      });

    return () => { active = false; };
  }, [token]);

  const submit = async (event) => {
    event.preventDefault();
    if (!token || !invitation || validating) {
      toast.error(linkError || 'Validate your invitation link before setting a password.');
      return;
    }
    if (password !== confirmation) {
      toast.error('The passwords do not match.');
      return;
    }
    setSaving(true);
    try {
      await authService.completeAdminPasswordSetup({ token, password });
      setComplete(true);
      toast.success('Password set. You can now sign in.');
      window.history.replaceState({}, '', '/admin/setup-password');
    } catch (error) {
      toast.error(error.response?.data?.message || 'Password could not be set.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-gradient-to-br from-green-50 via-white to-emerald-50/60 px-4 py-10">
      <section className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <img src={BRAND.logoPath} alt={BRAND.logoAlt} className="mx-auto mb-4 h-16 w-16 object-contain" />
        <p className="text-center text-sm font-bold tracking-wide text-[#3f6115]">{BRAND.name}</p>
        <p className="mt-1 text-center text-xs font-semibold uppercase tracking-wider text-slate-500">Secure Administrator Password Setup</p>
        <h1 className="text-center text-2xl font-bold text-slate-900">
          {complete ? 'Password ready' : 'Set your administrator password'}
        </h1>
        {complete ? (
          <div className="mt-5 text-center">
            <p className="text-sm text-slate-600">Your password has been saved securely.</p>
            <button type="button" onClick={() => navigate('/login/admin', { replace: true })} className="mt-5 rounded-lg bg-[#3f6115] px-4 py-2 font-semibold text-white">
              Go to administrator sign in
            </button>
          </div>
        ) : (
          <div className="mt-5">
            {validating ? (
              <p className="text-center text-sm text-slate-500">Validating invitation…</p>
            ) : linkError ? (
              <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{linkError}</p>
            ) : invitation && (
              <>
                <section className="mb-4 rounded-lg bg-slate-50 p-3 text-sm text-slate-700">
                  <p><span className="font-semibold">Invited administrator:</span> {invitation.first_name} {invitation.last_name} · {invitation.email}</p>
                  <p className="mt-1"><span className="font-semibold">Role:</span> {String(invitation.role || '').replaceAll('_', ' ')}</p>
                  <p className="mt-1"><span className="font-semibold">Educational responsibility:</span> {invitation.responsibility || 'Not assigned'}</p>
                  <p className="mt-1"><span className="font-semibold">Invitation status:</span> {invitation.status}</p>
                  {invitation.expires_at && <p className="mt-1 text-xs text-slate-500">Expires {new Date(invitation.expires_at).toLocaleString()}</p>}
                </section>
                <form onSubmit={submit} className="space-y-4">
                  <label className="block text-sm font-medium text-slate-700">
                    New password
                    <PasswordInput value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="new-password" className="mt-1 w-full rounded-lg border px-3 py-2" />
                  </label>
                  <label className="block text-sm font-medium text-slate-700">
                    Confirm password
                    <PasswordInput value={confirmation} onChange={(event) => setConfirmation(event.target.value)} autoComplete="new-password" className="mt-1 w-full rounded-lg border px-3 py-2" />
                  </label>
                  <p className="text-xs text-slate-500">Use at least 8 characters and choose a unique password. This link can be used once and expires after the period configured by the library administrator.</p>
                  <button disabled={saving || !invitation} type="submit" className="w-full rounded-lg bg-[#3f6115] px-4 py-2.5 font-semibold text-white disabled:opacity-60">
                    {saving ? 'Saving…' : 'Set password'}
                  </button>
                </form>
              </>
            )}
          </div>
        )}
      </section>
    </main>
  );
};

export default AdminPasswordSetup;
