import React, { useState } from 'react';
import { Check, Copy, Eye, EyeOff, KeyRound } from 'lucide-react';
import Modal from '../common/Modal';
import { notifications as toast } from '../../utils/notifications';

const createTemporaryPassword = () => {
  const cryptoApi = globalThis.crypto;
  if (!cryptoApi || typeof cryptoApi.getRandomValues !== 'function') {
    throw new Error('Secure password generation is not available in this browser.');
  }
  const bytes = cryptoApi.getRandomValues(new Uint8Array(24));
  return `Temp!1${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
};

const TemporaryPasswordResetModal = ({
  account,
  onClose,
  onReset,
  onResetSuccess,
  administrator = false
}) => {
  const [busy, setBusy] = useState(false);
  const [temporaryPassword, setTemporaryPassword] = useState('');
  const [expiresAt, setExpiresAt] = useState(null);
  const [generated, setGenerated] = useState(false);
  const [revealed, setRevealed] = useState(true);
  const [savedConfirmed, setSavedConfirmed] = useState(false);

  if (!account) return null;

  const fullName = [account.first_name, account.last_name].filter(Boolean).join(' ') || 'Account holder';
  const accountType = account.role_title || account.role_description || account.role || 'Account';
  const close = () => {
    if (!busy && !generated) onClose();
  };
  const done = () => {
    if (generated && savedConfirmed && !busy) onClose();
  };

  const generatePassword = async () => {
    if (busy || generated) return;
    setBusy(true);
    try {
      const password = temporaryPassword || createTemporaryPassword();
      setTemporaryPassword(password);
      const response = await onReset(account.id, password);
      const expiry = response.data?.expires_at;
      if (!expiry || Number.isNaN(new Date(expiry).getTime())) {
        throw new Error('The server did not confirm the temporary password expiry. Retry without closing this dialog.');
      }
      setExpiresAt(expiry);
      setGenerated(true);
      setRevealed(true);
      onResetSuccess?.();
    } catch (error) {
      toast.error(error.response?.data?.message || error.message || 'The temporary password could not be generated.');
    } finally {
      setBusy(false);
    }
  };

  const copyPassword = async () => {
    try {
      await navigator.clipboard.writeText(temporaryPassword);
      setSavedConfirmed(true);
      toast.success('Temporary password copied.');
    } catch {
      toast.error('Clipboard access is unavailable. Select and copy the password shown here.');
    }
  };
  const formattedExpiry = expiresAt
    ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(expiresAt))
    : '';

  return (
    <Modal
      open
      onClose={close}
      title={generated
        ? 'Temporary Password Generated'
        : administrator ? 'Reset Administrator Password' : 'Reset Account Password'}
      size="sm"
      zIndex={120}
      closeOnBackdrop={!generated}
      showCloseButton={!generated}
    >
      <div className="space-y-4">
        <p className="text-sm leading-6 text-slate-600">
          {generated
            ? 'Share this temporary password securely with the intended account holder.'
            : administrator
              ? "Are you sure you want to reset this administrator's password? A temporary password will be generated, and the administrator will be required to create a new personal password when they next sign in."
              : 'Are you sure you want to reset the password for this account? A temporary password will be generated. The account holder must use it to sign in and create a new personal password.'}
        </p>

        <dl className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm dark:border-slate-700 dark:bg-slate-800">
          <div className="flex justify-between gap-3">
            <dt className="font-medium text-slate-500">Full name</dt>
            <dd className="text-right font-semibold text-slate-800 dark:text-slate-100">{fullName}</dd>
          </div>
          <div className="mt-2 flex justify-between gap-3">
            <dt className="font-medium text-slate-500">Customer ID</dt>
            <dd className="font-mono text-slate-800 dark:text-slate-100">{account.customer_id || '—'}</dd>
          </div>
          {account.email ? (
            <div className="mt-2 flex justify-between gap-3">
              <dt className="font-medium text-slate-500">Sign-in email</dt>
              <dd className="break-all text-right text-slate-800 dark:text-slate-100">{account.email}</dd>
            </div>
          ) : null}
          <div className="mt-2 flex justify-between gap-3">
            <dt className="font-medium text-slate-500">Account type</dt>
            <dd className="text-right text-slate-800 dark:text-slate-100">{accountType}</dd>
          </div>
        </dl>

        {generated ? (
          <>
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 dark:border-emerald-900 dark:bg-emerald-950/30">
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-emerald-800 dark:text-emerald-300">Temporary password</p>
              <code className="block break-all rounded bg-white px-3 py-2 font-mono text-sm text-slate-900 dark:bg-slate-900 dark:text-white">
                {revealed ? temporaryPassword : '•'.repeat(temporaryPassword.length)}
              </code>
              <div className="mt-2 flex items-center justify-between gap-2">
                <p className="text-xs text-emerald-800 dark:text-emerald-300">Expires {formattedExpiry}.</p>
                <button
                  type="button"
                  onClick={() => setRevealed((value) => !value)}
                  aria-label={revealed ? 'Hide temporary password' : 'Reveal temporary password'}
                  className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-semibold text-emerald-900 hover:bg-emerald-100 dark:text-emerald-200 dark:hover:bg-emerald-900/40"
                >
                  {revealed ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
                  {revealed ? 'Hide' : 'Reveal'}
                </button>
              </div>
            </div>
            <p className="text-xs leading-5 text-slate-600 dark:text-slate-300">
              Share this temporary password securely with the intended {administrator ? 'administrator' : 'account holder'}. They must use it to sign in and create a new personal password before accessing the system.
              {administrator ? ' Administrators sign in with the email shown above, not the Customer ID.' : ''}
            </p>
            <button type="button" onClick={copyPassword} className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#3f6115] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#2c430e]">
              <Copy className="h-4 w-4" aria-hidden="true" /> Copy Temporary Password
            </button>
            <label className="flex items-start gap-2 text-sm text-slate-700 dark:text-slate-200">
              <input
                type="checkbox"
                checked={savedConfirmed}
                onChange={(event) => setSavedConfirmed(event.target.checked)}
                className="mt-1 accent-[#3f6115]"
              />
              I have copied or safely saved this temporary password.
            </label>
            {savedConfirmed ? <p role="status" className="text-center text-sm font-medium text-emerald-700">Confirmed. Click Done when you are ready to close this dialog.</p> : null}
            <button type="button" disabled={!savedConfirmed || busy} onClick={done} aria-label="Done viewing temporary password" className="w-full rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800">
              Done
            </button>
          </>
        ) : (
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button type="button" disabled={busy} onClick={close} className="rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200">
              Cancel
            </button>
            <button type="button" disabled={busy} onClick={generatePassword} className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#3f6115] px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">
              {busy ? <KeyRound className="h-4 w-4 animate-pulse" aria-hidden="true" /> : <Check className="h-4 w-4" aria-hidden="true" />}
              {busy ? 'Generating…' : 'Generate Temporary Password'}
            </button>
          </div>
        )}
      </div>
    </Modal>
  );
};

export default TemporaryPasswordResetModal;
