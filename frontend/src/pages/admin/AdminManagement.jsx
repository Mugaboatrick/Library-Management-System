import { useCallback, useEffect, useState } from 'react';
import { Ban, ClipboardList, Copy, KeyRound, Pencil, Plus, RefreshCw, Shield, Trash2, UserRoundCog, UserX } from 'lucide-react';
import AdminLayout from '../../components/layout/AdminLayout';
import { adminManagementService } from '../../services';
import { useAuth } from '../../context/AuthContext';
import { notifications as toast } from '../../utils/notifications';
import TemporaryPasswordResetModal from '../../components/admin/TemporaryPasswordResetModal';
import { isSuperAdmin } from '../../utils/userRoles';

const EMPTY_FORM = {
  first_name: '',
  last_name: '',
  email: '',
  role: 'SECONDARY_ADMIN',
  role_title: '',
  educational_responsibility: ''
};
const ROLE_LABELS = {
  SUPER_ADMIN: 'Super Admin',
  SECONDARY_ADMIN: 'Secondary Education Admin',
  TVET_ADMIN: 'TVET Admin',
  LIBRARIAN: 'Legacy Librarian'
};

const roleLabel = (role) => ROLE_LABELS[role] || String(role || '').replaceAll('_', ' ');
const statusClass = (status) => ({
  ACTIVE: 'bg-emerald-100 text-emerald-800',
  INVITED: 'bg-sky-100 text-sky-800',
  SUSPENDED: 'bg-amber-100 text-amber-800',
  INACTIVE: 'bg-slate-100 text-slate-700',
  DELETED: 'bg-red-100 text-red-800'
}[status] || 'bg-slate-100 text-slate-700');
const invitationStatusClass = (status) => ({
  PENDING: 'bg-sky-100 text-sky-800',
  ACCEPTED: 'bg-emerald-100 text-emerald-800',
  EXPIRED: 'bg-amber-100 text-amber-800',
  REVOKED: 'bg-red-100 text-red-800'
}[status] || 'bg-slate-100 text-slate-700');

const AdminManagement = () => {
  const { user } = useAuth();
  const [admins, setAdmins] = useState([]);
  const [roles, setRoles] = useState([]);
  const [auditLogs, setAuditLogs] = useState([]);
  const [activeTab, setActiveTab] = useState('accounts');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [smtpTesting, setSmtpTesting] = useState(false);
  const [smtpStatus, setSmtpStatus] = useState(null);
  const [invitationResult, setInvitationResult] = useState(null);
  const [invitationAdmin, setInvitationAdmin] = useState(null);
  const [invitations, setInvitations] = useState([]);
  const [invitationLoading, setInvitationLoading] = useState(false);
  const [issuingInvitation, setIssuingInvitation] = useState(false);
  const [replacementLink, setReplacementLink] = useState(null);
  const [confirmationAction, setConfirmationAction] = useState(null);
  const [confirmationValue, setConfirmationValue] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [editing, setEditing] = useState(null);
  const [passwordResetAdmin, setPasswordResetAdmin] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [adminResponse, roleResponse, auditResponse, smtpResponse] = await Promise.all([
        adminManagementService.admins(),
        adminManagementService.roles(),
        adminManagementService.auditLogs({ limit: 150 }),
        adminManagementService.smtpStatus()
      ]);
      setAdmins(adminResponse.data.data || []);
      setRoles(roleResponse.data.data || []);
      setAuditLogs(auditResponse.data.data || []);
      setSmtpStatus(smtpResponse.data.data || { configured: false });
    } catch (error) {
      toast.error(error.response?.data?.message || 'Could not load administrator management data.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const createAdmin = async (event) => {
    event.preventDefault();
    if (saving) return;
    const deliveryMethod = event.nativeEvent.submitter?.value || 'LINK';
    setSaving(true);
    try {
      const response = await adminManagementService.create({ ...form, delivery_method: deliveryMethod });
      const result = response.data.data;
      if (result?.invitation_url) {
        setInvitationResult({
          url: result.invitation_url,
          message: response.data.message,
          expiresInMinutes: result.expires_in_minutes
        });
        try {
          await navigator.clipboard.writeText(result.invitation_url);
          toast.success('Invitation created and copied. Share it securely with the administrator.');
        } catch {
          toast.success('Invitation created. Copy the secure link shown on this page.');
        }
      } else {
        toast.success(response.data.message || 'Invitation email delivered.');
      }
      setForm(EMPTY_FORM);
      setShowCreate(false);
      await load();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Administrator could not be created.');
      const data = error.response?.data;
      if (data?.created && data.data?.invitation_url) {
        setInvitationResult({
          url: data.data.invitation_url,
          message: data.message,
          expiresInMinutes: data.data.expires_in_minutes
        });
        setShowCreate(false);
        await load();
      }
    } finally {
      setSaving(false);
    }
  };

  const testSmtp = async () => {
    if (smtpTesting) return;
    setSmtpTesting(true);
    try {
      const response = await adminManagementService.testSmtp();
      toast.success(response.data.message || 'SMTP test email delivered.');
    } catch (error) {
      toast.error(error.response?.data?.message || 'SMTP test delivery failed.');
    } finally {
      setSmtpTesting(false);
    }
  };

  const copyInvitation = async () => {
    if (!invitationResult?.url) return;
    try {
      await navigator.clipboard.writeText(invitationResult.url);
      toast.success('Invitation link copied.');
    } catch {
      toast.error('Clipboard access is unavailable. Select and copy the invitation link below.');
    }
  };

  const loadInvitations = async (admin) => {
    setInvitationLoading(true);
    try {
      const response = await adminManagementService.invitations(admin.id);
      setInvitations(response.data.data || []);
    } catch (error) {
      toast.error(error.response?.data?.message || 'Invitation history could not be loaded.');
    } finally {
      setInvitationLoading(false);
    }
  };

  const openInvitations = async (admin) => {
    setInvitationAdmin(admin);
    setInvitations([]);
    setReplacementLink(null);
    await loadInvitations(admin);
  };

  const revokeInvitation = async (invitation) => {
    if (!invitationAdmin) return;
    setConfirmationValue('');
    setConfirmationAction({ type: 'REVOKE_INVITATION', admin: invitationAdmin, invitation });
  };

  const createReplacementInvitation = async () => {
    if (!invitationAdmin || issuingInvitation) return;
    setIssuingInvitation(true);
    try {
      const response = await adminManagementService.reissueInvitation(invitationAdmin.id);
      const result = response.data.data;
      setReplacementLink({ url: result.invitation_url, expiresInMinutes: result.expires_in_minutes });
      try {
        await navigator.clipboard.writeText(result.invitation_url);
        toast.success('Replacement invitation created and copied.');
      } catch {
        toast.success('Replacement invitation created. Copy the link below.');
      }
      await loadInvitations(invitationAdmin);
    } catch (error) {
      toast.error(error.response?.data?.message || 'Replacement invitation could not be created.');
    } finally {
      setIssuingInvitation(false);
    }
  };

  const copyReplacementInvitation = async () => {
    if (!replacementLink?.url) return;
    try {
      await navigator.clipboard.writeText(replacementLink.url);
      toast.success('Invitation link copied.');
    } catch {
      toast.error('Clipboard access is unavailable. Select and copy the invitation link below.');
    }
  };

  const saveEdit = async (event) => {
    event.preventDefault();
    if (!editing || saving) return;
    setSaving(true);
    try {
      await adminManagementService.update(editing.id, {
        first_name: editing.first_name,
        last_name: editing.last_name,
        email: editing.email,
        role: editing.role,
        role_title: editing.role_title,
        educational_responsibility: editing.educational_responsibility
      });
      toast.success('Administrator details updated.');
      setEditing(null);
      await load();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Administrator could not be updated.');
    } finally {
      setSaving(false);
    }
  };

  const changeStatus = async (admin) => {
    setConfirmationValue('');
    setConfirmationAction({ type: admin.status === 'ACTIVE' ? 'SUSPEND' : 'REACTIVATE', admin });
  };

  const resetPassword = async (admin) => {
    setPasswordResetAdmin(admin);
  };

  const deactivateAdmin = async (admin) => {
    setConfirmationValue('');
    setConfirmationAction({ type: 'DEACTIVATE', admin });
  };

  const deleteAdmin = async (admin) => {
    setConfirmationValue('');
    setConfirmationAction({ type: 'PERMANENT_DELETE', admin });
  };

  const confirmAdminAction = async () => {
    if (!confirmationAction || confirming) return;
    const { type, admin, invitation } = confirmationAction;
    const requiresCustomerId = ['DEACTIVATE', 'PERMANENT_DELETE'].includes(type);
    if (requiresCustomerId && confirmationValue.trim() !== admin.customer_id) {
      toast.error('Enter the administrator Customer ID exactly as shown to confirm this action.');
      return;
    }
    setConfirming(true);
    try {
      if (type === 'SUSPEND' || type === 'REACTIVATE') {
        const status = type === 'SUSPEND' ? 'SUSPENDED' : 'ACTIVE';
        await adminManagementService.update(admin.id, { status });
        toast.success(type === 'SUSPEND' ? 'Administrator account suspended.' : 'Administrator account reactivated.');
        await load();
      } else if (type === 'DEACTIVATE') {
        const response = await adminManagementService.deactivate(admin.id, confirmationValue.trim());
        toast.success(response.data.message || 'Administrator account deactivated.');
        await load();
      } else if (type === 'PERMANENT_DELETE') {
        const response = await adminManagementService.remove(admin.id, confirmationValue.trim());
        toast.success(response.data.message || 'Administrator account permanently removed.');
        if (invitationAdmin?.id === admin.id) setInvitationAdmin(null);
        await load();
      } else if (type === 'REVOKE_INVITATION') {
        const response = await adminManagementService.revokeInvitation(admin.id, invitation.id);
        toast.success(response.data.message || 'Invitation revoked.');
        await loadInvitations(admin);
      }
    } catch (error) {
      toast.error(error.response?.data?.message || 'The requested administrator action could not be completed.');
    } finally {
      setConfirming(false);
      setConfirmationAction(null);
      setConfirmationValue('');
    }
  };

  const confirmationCopy = {
    SUSPEND: {
      title: 'Suspend Administrator Account',
      description: 'Are you sure you want to suspend this administrator’s account? The administrator will immediately lose access to Hope Haven Library, and all active sessions will be invalidated.',
      details: ['A Super Admin can reactivate this account at any time.'],
      confirmLabel: 'Suspend Account'
    },
    REACTIVATE: {
      title: 'Reactivate Administrator Account',
      description: 'Are you sure you want to restore this administrator’s access to Hope Haven Library?',
      details: ['A new sign-in will be required; previously invalidated sessions will not be restored.'],
      confirmLabel: 'Reactivate Account'
    },
    DEACTIVATE: {
      title: 'Deactivate Administrator Account',
      description: 'Are you sure you want to deactivate this administrator? They will no longer be able to sign in to Hope Haven Library. Their account records and associated activity history will be retained.',
      instruction: 'To confirm this action, enter the administrator’s Customer ID.',
      confirmLabel: 'Deactivate Account',
      destructive: true,
      requiresCustomerId: true
    },
    PERMANENT_DELETE: {
      title: 'Permanently Delete Administrator',
      description: 'This action will permanently remove the selected administrator account from Hope Haven Library. The administrator will lose access immediately, and the account cannot be restored through the application.',
      details: ['Before proceeding, ensure that any required records have been reviewed and that the administrator’s responsibilities have been reassigned.'],
      instruction: 'To confirm this action, enter the administrator’s Customer ID.',
      confirmLabel: 'Permanently Delete',
      destructive: true,
      requiresCustomerId: true
    },
    REVOKE_INVITATION: {
      title: 'Revoke Administrator Invitation',
      description: 'Are you sure you want to revoke this pending invitation? Its link will stop working immediately.',
      confirmLabel: 'Revoke Invitation',
      destructive: true
    }
  }[confirmationAction?.type];

  return (
    <AdminLayout>
      <main className="min-w-0 flex-1 bg-slate-50 px-4 py-6 dark:bg-slate-950 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-7xl">
          <header className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                <UserRoundCog className="h-6 w-6" aria-hidden="true" />
              </span>
              <div>
                <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Admin Management</h1>
                <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                  Super Admin controls for administrator accounts, responsibilities, access, and audit history.
                </p>
              </div>
            </div>
            <button type="button" onClick={() => { setForm(EMPTY_FORM); setShowCreate(true); }} className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#3f6115] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#2c430e]">
              <Plus className="h-4 w-4" aria-hidden="true" /> Create administrator
            </button>
          </header>

          <section className={`mt-5 flex flex-col gap-3 rounded-xl border p-4 sm:flex-row sm:items-center sm:justify-between ${smtpStatus?.configured ? 'border-emerald-200 bg-emerald-50 dark:border-emerald-900 dark:bg-emerald-950/30' : 'border-amber-200 bg-amber-50 dark:border-amber-900 dark:bg-amber-950/30'}`}>
            <div>
              <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                {smtpStatus === null ? 'Checking SMTP configuration…' : smtpStatus.configured ? 'SMTP settings are present' : 'SMTP email is not configured'}
              </p>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                {smtpStatus?.configured
                  ? `Use the test action to verify connection and delivery to your Super Admin address. Sender: ${smtpStatus.senderName || 'Hope Haven Library'}.`
                  : `Email invitations are unavailable. Manual invitation links remain available.${smtpStatus?.missing?.length ? ` Missing: ${smtpStatus.missing.join(', ')}.` : ''}${smtpStatus?.invalid?.length ? ` Invalid: ${smtpStatus.invalid.join(', ')}.` : ''}`}
              </p>
            </div>
            <button type="button" onClick={testSmtp} disabled={!smtpStatus?.configured || smtpTesting} className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200">
              <RefreshCw className={`h-4 w-4 ${smtpTesting ? 'animate-spin' : ''}`} aria-hidden="true" />
              {smtpTesting ? 'Sending test…' : 'Test email delivery'}
            </button>
          </section>

          {invitationResult && (
            <section className="mt-4 rounded-xl border border-sky-200 bg-sky-50 p-4 dark:border-sky-900 dark:bg-sky-950/30">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">Administrator invitation link</p>
                  <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                    {invitationResult.message} This single-use link expires in {invitationResult.expiresInMinutes} minutes. Share it only with the intended administrator.
                  </p>
                  <input aria-label="Administrator invitation link" readOnly value={invitationResult.url} onFocus={(event) => event.target.select()} className="mt-3 w-full rounded-lg border border-sky-200 bg-white px-3 py-2 font-mono text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200" />
                </div>
                <div className="flex shrink-0 gap-2">
                  <button type="button" onClick={copyInvitation} className="inline-flex items-center gap-2 rounded-lg bg-[#3f6115] px-3 py-2 text-sm font-semibold text-white">
                    <Copy className="h-4 w-4" aria-hidden="true" /> Copy link
                  </button>
                  <button type="button" onClick={() => setInvitationResult(null)} aria-label="Dismiss invitation link" className="rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-700 dark:border-slate-700 dark:text-slate-200">Dismiss</button>
                </div>
              </div>
            </section>
          )}

          <div className="mt-6 flex gap-2 border-b border-slate-200 dark:border-slate-800">
            <button type="button" onClick={() => setActiveTab('accounts')} className={`border-b-2 px-4 py-3 text-sm font-semibold ${activeTab === 'accounts' ? 'border-[#3f6115] text-[#3f6115] dark:text-emerald-300' : 'border-transparent text-slate-500'}`}>
              Administrator accounts
            </button>
            <button type="button" onClick={() => setActiveTab('audit')} className={`border-b-2 px-4 py-3 text-sm font-semibold ${activeTab === 'audit' ? 'border-[#3f6115] text-[#3f6115] dark:text-emerald-300' : 'border-transparent text-slate-500'}`}>
              Activity & audit log
            </button>
          </div>

          {loading ? (
            <div className="py-16 text-center text-sm text-slate-500">Loading administrator records…</div>
          ) : activeTab === 'accounts' ? (
            <section className="mt-5 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-200 text-sm dark:divide-slate-800">
                  <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500 dark:bg-slate-950">
                    <tr>
                      <th className="px-4 py-3">Administrator</th>
                      <th className="px-4 py-3">Role / responsibility</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3">Permissions</th>
                      <th className="px-4 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {admins.map((admin) => (
                      <tr key={admin.id}>
                        <td className="px-4 py-4">
                          <p className="font-semibold text-slate-900 dark:text-white">{admin.first_name} {admin.last_name}</p>
                          <p className="text-xs text-slate-500">{admin.email} · {admin.customer_id}</p>
                        </td>
                        <td className="px-4 py-4">
                          <p className="font-medium text-slate-800 dark:text-slate-200">{admin.role_title || roleLabel(admin.role)}</p>
                          <p className="text-xs text-slate-500">{admin.responsibility || 'Not scoped'}</p>
                        </td>
                        <td className="px-4 py-4">
                          <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${statusClass(admin.status)}`}>{admin.status}</span>
                          {admin.must_change_password ? <p className="mt-1 text-xs text-amber-700">Password setup required</p> : null}
                        </td>
                        <td className="px-4 py-4 text-xs text-slate-600 dark:text-slate-300">
                          {admin.role === 'SUPER_ADMIN' ? 'All system permissions' : admin.role_description || 'Inherited from role'}
                        </td>
                        <td className="px-4 py-4">
                          <div className="flex justify-end gap-1">
                            <button type="button" onClick={() => openInvitations(admin)} aria-label={`View invitations for ${admin.first_name}`} title="View invitation history" className="rounded-md p-2 text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"><ClipboardList className="h-4 w-4" /></button>
                            <button type="button" onClick={() => setEditing({ ...admin })} aria-label={`Edit ${admin.first_name} ${admin.last_name}`} title="Edit account" className="rounded-md p-2 text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"><Pencil className="h-4 w-4" /></button>
                            <button type="button" onClick={() => resetPassword(admin)} disabled={admin.status !== 'ACTIVE'} aria-label={`Reset password for ${admin.first_name}`} title={admin.status !== 'ACTIVE' ? 'Reactivate this administrator before resetting the password' : 'Generate a temporary password'} className="rounded-md p-2 text-slate-600 hover:bg-slate-100 disabled:opacity-40 dark:text-slate-300 dark:hover:bg-slate-800"><KeyRound className="h-4 w-4" /></button>
                            <button type="button" onClick={() => changeStatus(admin)} disabled={admin.status === 'DELETED' || admin.role === 'SUPER_ADMIN'} aria-label={`${admin.status === 'ACTIVE' ? 'Suspend' : 'Reactivate'} ${admin.first_name}`} title={admin.status === 'ACTIVE' ? 'Suspend account' : 'Reactivate account'} className="rounded-md p-2 text-slate-600 hover:bg-slate-100 disabled:opacity-40 dark:text-slate-300 dark:hover:bg-slate-800"><RefreshCw className="h-4 w-4" /></button>
                            <button type="button" onClick={() => deactivateAdmin(admin)} disabled={admin.status === 'DELETED' || admin.status === 'INACTIVE' || admin.customer_id === 'LIB0001'} aria-label={`Deactivate ${admin.first_name}`} title="Deactivate account" className="rounded-md p-2 text-amber-700 hover:bg-amber-50 disabled:opacity-40 dark:hover:bg-amber-950"><UserX className="h-4 w-4" /></button>
                            <button type="button" onClick={() => deleteAdmin(admin)} disabled={admin.status === 'DELETED' || admin.customer_id === 'LIB0001'} aria-label={`Permanently delete ${admin.first_name}`} title="Permanently delete administrator" className="rounded-md p-2 text-red-700 hover:bg-red-50 disabled:opacity-40 dark:hover:bg-red-950"><Trash2 className="h-4 w-4" /></button>
                          </div>
                        </td>
                      </tr>
                    ))}
                    {admins.length === 0 && <tr><td colSpan="5" className="px-4 py-12 text-center text-slate-500">No administrator records found.</td></tr>}
                  </tbody>
                </table>
              </div>
              <div className="border-t border-slate-100 bg-slate-50 px-4 py-3 text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-950">
                Administrator account type controls permissions; role titles and educational responsibilities are descriptive. Deactivation preserves account history.
              </div>
            </section>
          ) : (
            <section className="mt-5 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center gap-2 border-b border-slate-100 px-4 py-3 font-semibold text-slate-800 dark:border-slate-800 dark:text-white">
                <Shield className="h-4 w-4" aria-hidden="true" /> Recent administrator activity
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {auditLogs.map((entry) => (
                  <article key={entry.id} className="grid gap-1 px-4 py-3 sm:grid-cols-[180px_1fr_auto] sm:items-start">
                    <time className="text-xs text-slate-500">{new Date(entry.created_at).toLocaleString()}</time>
                    <div>
                      <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">{entry.action}</p>
                      <p className="break-all text-xs text-slate-500">{entry.details || 'No details recorded'}</p>
                    </div>
                    <span className="text-xs text-slate-500">{[entry.actor_first_name, entry.actor_last_name].filter(Boolean).join(' ') || 'System'}{entry.actor_customer_id ? ` · ${entry.actor_customer_id}` : ''}</span>
                  </article>
                ))}
                {auditLogs.length === 0 && <p className="px-4 py-12 text-center text-sm text-slate-500">No administrator activity has been recorded yet.</p>}
              </div>
            </section>
          )}
        </div>

        {(showCreate || editing) && (
          <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/50 p-4" role="presentation">
            <section role="dialog" aria-modal="true" aria-labelledby="admin-form-title" className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-xl bg-white p-5 shadow-xl dark:bg-slate-900">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h2 id="admin-form-title" className="text-lg font-bold text-slate-900 dark:text-white">{editing ? 'Edit administrator' : 'Create administrator'}</h2>
                  <p className="mt-1 text-xs text-slate-500">{editing ? 'Changing the role changes its backend authorization. Account history is preserved.' : 'Choose email delivery when SMTP is configured, or create a secure manual invitation link.'}</p>
                </div>
                <button type="button" onClick={() => { setEditing(null); setShowCreate(false); }} className="rounded-md px-2 py-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800">Close</button>
              </div>
              <form onSubmit={editing ? saveEdit : createAdmin} className="mt-5 space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="text-sm font-medium text-slate-700 dark:text-slate-200">First name
                    <input required value={editing ? editing.first_name : form.first_name} onChange={(event) => editing ? setEditing({ ...editing, first_name: event.target.value }) : setForm({ ...form, first_name: event.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 dark:border-slate-700 dark:bg-slate-950" />
                  </label>
                  <label className="text-sm font-medium text-slate-700 dark:text-slate-200">Last name
                    <input required value={editing ? editing.last_name : form.last_name} onChange={(event) => editing ? setEditing({ ...editing, last_name: event.target.value }) : setForm({ ...form, last_name: event.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 dark:border-slate-700 dark:bg-slate-950" />
                  </label>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-200">Email address
                    <input required type="email" disabled={isSuperAdmin(editing)} value={editing ? editing.email : form.email} onChange={(event) => editing ? setEditing({ ...editing, email: event.target.value }) : setForm({ ...form, email: event.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 disabled:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:disabled:bg-slate-800" />
                  </label>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-200">Administrator account type
                    <select required value={editing ? editing.role : form.role} onChange={(event) => editing ? setEditing({ ...editing, role: event.target.value }) : setForm({ ...form, role: event.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-950">
                      {roles.filter((role) =>
                        (role.name !== 'LIBRARIAN' || editing?.role === 'LIBRARIAN') &&
                        (role.name !== 'SUPER_ADMIN' || isSuperAdmin(editing))
                      ).map((role) => <option key={role.name} value={role.name}>{roleLabel(role.name)}</option>)}
                    </select>
                  </label>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-200">Role title
                    <input required maxLength={100} value={editing ? (editing.role_title ?? roleLabel(editing.role)) : form.role_title} onChange={(event) => editing ? setEditing({ ...editing, role_title: event.target.value }) : setForm({ ...form, role_title: event.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 dark:border-slate-700 dark:bg-slate-950" />
                  </label>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-200">Educational responsibility
                    <input required maxLength={255} value={editing ? (editing.educational_responsibility ?? editing.responsibility ?? '') : form.educational_responsibility} onChange={(event) => editing ? setEditing({ ...editing, educational_responsibility: event.target.value }) : setForm({ ...form, educational_responsibility: event.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 dark:border-slate-700 dark:bg-slate-950" />
                  </label>
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button type="button" onClick={() => { setEditing(null); setShowCreate(false); }} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-200">Cancel</button>
                  {editing ? (
                    <button disabled={saving} type="submit" className="rounded-lg bg-[#3f6115] px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">{saving ? 'Saving…' : 'Save changes'}</button>
                  ) : (
                    <>
                      <button disabled={saving || !smtpStatus?.configured} type="submit" value="EMAIL" className="rounded-lg border border-[#3f6115] px-4 py-2 text-sm font-semibold text-[#3f6115] disabled:cursor-not-allowed disabled:opacity-50">{saving ? 'Creating…' : 'Send Invitation by Email'}</button>
                      <button disabled={saving} type="submit" value="LINK" className="rounded-lg bg-[#3f6115] px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">{saving ? 'Creating…' : 'Create and Copy Invitation Link'}</button>
                    </>
                  )}
                </div>
              </form>
            </section>
          </div>
        )}

        {invitationAdmin && (
          <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/50 p-4" role="presentation">
            <section role="dialog" aria-modal="true" aria-labelledby="invitation-history-title" className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-xl bg-white p-5 shadow-xl dark:bg-slate-900">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h2 id="invitation-history-title" className="text-lg font-bold text-slate-900 dark:text-white">Invitation history</h2>
                  <p className="mt-1 text-sm text-slate-500">{invitationAdmin.first_name} {invitationAdmin.last_name} · {invitationAdmin.email}</p>
                </div>
                <button type="button" onClick={() => { setInvitationAdmin(null); setReplacementLink(null); }} className="rounded-md px-2 py-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800">Close</button>
              </div>

              {invitationAdmin.status === 'INVITED' && invitationAdmin.must_change_password ? (
                <button type="button" onClick={createReplacementInvitation} disabled={issuingInvitation} className="mt-4 inline-flex items-center gap-2 rounded-lg bg-[#3f6115] px-3 py-2 text-sm font-semibold text-white disabled:opacity-60">
                  <RefreshCw className={`h-4 w-4 ${issuingInvitation ? 'animate-spin' : ''}`} aria-hidden="true" />
                  {issuingInvitation ? 'Creating link…' : 'Generate replacement invitation'}
                </button>
              ) : null}

              {replacementLink && (
                <div className="mt-4 rounded-lg border border-sky-200 bg-sky-50 p-3 dark:border-sky-900 dark:bg-sky-950/30">
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">New invitation link</p>
                  <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">Expires in {replacementLink.expiresInMinutes} minutes. Previous pending invitation links for this administrator were revoked.</p>
                  <div className="mt-2 flex gap-2">
                    <input aria-label="Replacement administrator invitation link" readOnly value={replacementLink.url} onFocus={(event) => event.target.select()} className="min-w-0 flex-1 rounded-lg border border-sky-200 bg-white px-3 py-2 font-mono text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200" />
                    <button type="button" onClick={copyReplacementInvitation} className="inline-flex items-center gap-2 rounded-lg border border-sky-300 px-3 py-2 text-sm font-semibold text-sky-900 dark:border-sky-800 dark:text-sky-200"><Copy className="h-4 w-4" aria-hidden="true" /> Copy</button>
                  </div>
                </div>
              )}

              <div className="mt-5 overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
                {invitationLoading ? (
                  <p className="px-4 py-8 text-center text-sm text-slate-500">Loading invitation history…</p>
                ) : (
                  <table className="min-w-full divide-y divide-slate-200 text-left text-sm dark:divide-slate-800">
                    <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500 dark:bg-slate-950">
                      <tr><th className="px-3 py-2">Type</th><th className="px-3 py-2">Status</th><th className="px-3 py-2">Created</th><th className="px-3 py-2">Expires</th><th className="px-3 py-2 text-right">Action</th></tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {invitations.map((invitation) => (
                        <tr key={invitation.id}>
                          <td className="px-3 py-3">{invitation.purpose === 'INVITE' ? 'Account invitation' : 'Password reset'}</td>
                          <td className="px-3 py-3"><span className={`rounded-full px-2 py-1 text-xs font-semibold ${invitationStatusClass(invitation.status)}`}>{invitation.status}</span></td>
                          <td className="px-3 py-3 text-xs text-slate-500">{new Date(invitation.created_at).toLocaleString()}</td>
                          <td className="px-3 py-3 text-xs text-slate-500">{new Date(invitation.expires_at).toLocaleString()}</td>
                          <td className="px-3 py-3 text-right">
                            {invitation.purpose === 'INVITE' && invitation.status === 'PENDING' ? (
                              <button type="button" onClick={() => revokeInvitation(invitation)} className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold text-red-700 hover:bg-red-50 dark:text-red-300 dark:hover:bg-red-950"><Ban className="h-3.5 w-3.5" aria-hidden="true" /> Revoke</button>
                            ) : <span className="text-xs text-slate-400">—</span>}
                          </td>
                        </tr>
                      ))}
                      {!invitations.length && <tr><td colSpan="5" className="px-4 py-8 text-center text-sm text-slate-500">No invitation records found.</td></tr>}
                    </tbody>
                  </table>
                )}
              </div>
            </section>
          </div>
        )}

        {confirmationAction && confirmationCopy && (
          <div className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/60 p-4" role="presentation">
            <section role="dialog" aria-modal="true" aria-labelledby="admin-confirmation-title" className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-700 dark:bg-slate-900">
              <h2 id="admin-confirmation-title" className="text-xl font-bold text-slate-900 dark:text-white">{confirmationCopy.title}</h2>
              <p className="mt-3 text-sm leading-6 text-slate-600 dark:text-slate-300">{confirmationCopy.description}</p>
              {confirmationCopy.details?.length ? (
                <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-slate-600 dark:text-slate-300">
                  {confirmationCopy.details.map((detail) => <li key={detail}>{detail}</li>)}
                </ul>
              ) : null}
              {confirmationCopy.instruction ? (
                <div className={`mt-4 rounded-lg p-3 ${confirmationAction.type === 'PERMANENT_DELETE' ? 'border border-red-200 bg-red-50 text-red-900 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200' : 'border border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200'}`}>
                  <p className="text-sm font-semibold">{confirmationCopy.instruction}</p>
                  <p className="mt-1 font-mono text-sm">{confirmationAction.admin.customer_id}</p>
                  <input
                    autoComplete="off"
                    autoFocus
                    value={confirmationValue}
                    onChange={(event) => setConfirmationValue(event.target.value)}
                    aria-label="Administrator Customer ID confirmation"
                    placeholder="Enter Customer ID"
                    className="mt-3 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#3f6115] focus:outline-none focus:ring-2 focus:ring-[#3f6115]/20 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                </div>
              ) : null}
              {confirmationAction.type === 'PERMANENT_DELETE' ? (
                <p role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200">
                  This is a permanent account removal. Historical transactions and audit records are retained using an anonymized deleted-account reference.
                </p>
              ) : null}
              <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <button
                  type="button"
                  disabled={confirming}
                  onClick={() => { setConfirmationAction(null); setConfirmationValue(''); }}
                  className="rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={confirming || (confirmationCopy.requiresCustomerId && confirmationValue.trim() !== confirmationAction.admin.customer_id)}
                  onClick={confirmAdminAction}
                  className={`rounded-lg px-4 py-2.5 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50 ${confirmationCopy.destructive ? 'bg-red-700 hover:bg-red-800' : 'bg-[#3f6115] hover:bg-[#2c430e]'}`}
                >
                  {confirming ? 'Processing…' : confirmationCopy.confirmLabel}
                </button>
              </div>
            </section>
          </div>
        )}
        {passwordResetAdmin && (
          <TemporaryPasswordResetModal
            account={passwordResetAdmin}
            administrator
            onClose={() => setPasswordResetAdmin(null)}
            onReset={(id, password) => adminManagementService.resetPassword(id, password)}
            onResetSuccess={() => {
              if (Number(passwordResetAdmin.id) !== Number(user?.id)) load();
            }}
          />
        )}
      </main>
    </AdminLayout>
  );
};

export default AdminManagement;
