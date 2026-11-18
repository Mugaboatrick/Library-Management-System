import React, { useEffect, useMemo, useRef, useState } from 'react';
import AdminLayout from '../../components/layout/AdminLayout';
import Modal from '../../components/common/Modal';
import UserAvatar from '../../components/common/UserAvatar';
import EducationManager from '../../components/admin/EducationManager';
import BulkTransferWizard from '../../components/admin/BulkTransferWizard';
import { userService, settingsService, accountRequestService, educationService } from '../../services';
import { useAuth } from '../../context/AuthContext';
import { isAdminRole } from '../../utils/userRoles';
import { useNotifications } from '../../context/NotificationContext';
import { notifications as toast } from '../../utils/notifications';
import { Ban, Check, ChevronRight, GraduationCap, KeyRound, Plus, QrCode, Trash2, Wrench } from 'lucide-react';
import TemporaryPasswordResetModal from '../../components/admin/TemporaryPasswordResetModal';
import { isSuperAdmin } from '../../utils/userRoles';

const STRONG_PASSWORD_RE = /.{8,}/;
const passwordStrengthError = (password) => (
  STRONG_PASSWORD_RE.test(password) ? null : 'Password must be at least 8 characters'
);

const roleBadge = (role) => {
  const map = {
    STUDENT: 'bg-green-50 text-green-700 border-green-200',
    TEACHER: 'bg-purple-50 text-purple-700 border-purple-200',
    GUEST: 'bg-blue-50 text-blue-700 border-blue-200',
    LIBRARIAN: 'bg-emerald-50 text-emerald-700 border-emerald-200'
  };
  return `px-2 py-0.5 rounded-full text-2xs font-semibold border ${map[role] || 'bg-gray-50 text-gray-600 border-gray-200'}`;
};

const statusBadge = (status) => {
  const map = {
    ACTIVE: 'bg-green-100 text-green-700',
    PENDING: 'bg-amber-100 text-amber-700',
    APPROVED: 'bg-green-100 text-green-700',
    REJECTED: 'bg-red-100 text-red-700',
    BLOCKED: 'bg-red-100 text-red-700',
    SUSPENDED: 'bg-amber-100 text-amber-700',
    REPLACED: 'bg-gray-100 text-gray-500',
    GRADUATED: 'bg-gray-100 text-gray-600 border border-gray-200'
  };
  return `px-2 py-0.5 rounded-full text-2xs font-semibold ${map[status] || 'bg-gray-100 text-gray-500'}`;
};

const eduSelectCls = 'w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-green-500 focus:border-green-500';

// A student needs review when their saved record cannot be placed under a
// configured category and class/level. This mirrors the Users page rule.
const needsReview = (u) => {
  if (u.role !== 'STUDENT') return false;
  if (u.status === 'GRADUATED') return false;
  if (!u.educational_category_id) return true;
  if (u.educational_pathway === 'SECONDARY' && !u.secondary_class_id) return true;
  if (u.educational_pathway === 'VOCATIONAL' && !u.vocational_level_id) return true;
  return false;
};

// Graduation happens when a student finishes the last stage of their pathway:
// Secondary S6 or vocational Level 5. Graduated accounts stay in the database
// with all history intact; they simply leave the active class lists.
const isFinalStage = (pathway, name) => {
  const n = String(name || '').trim().toUpperCase();
  if (pathway === 'SECONDARY') return n === 'S6';
  if (pathway === 'VOCATIONAL') return /^LEVEL\s*5$/.test(n);
  return false;
};

const EmptyState = ({ message }) => (
  <div className="text-center py-10 px-4 bg-gray-50 border border-dashed border-gray-200 rounded-xl">
    <p className="text-sm text-gray-500">{message}</p>
  </div>
);

const countLabel = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

const BackButton = ({ onClick }) => (
  <button
    type="button"
    onClick={onClick}
    className="px-3 py-1.5 border border-gray-200 text-gray-600 rounded-lg text-xs font-medium hover:bg-gray-50 transition"
  >
    &larr; Back
  </button>
);

// Pathway-aware selectors shared by the create and edit account forms.
// The options shown depend entirely on the chosen educational category:
// secondary => classes + combinations; vocational => levels + programs.
const EducationFields = ({ form, setForm, categories, classes, combinations, levels, programs }) => {
  const category = categories.find((c) => Number(c.id) === Number(form.educational_category_id));
  const pathway = category?.pathway || '';
  const secClasses = classes.filter((c) => Number(c.educational_category_id) === Number(form.educational_category_id));
  const combos = combinations.filter((c) => Number(c.secondary_class_id) === Number(form.secondary_class_id));
  const vocLevels = levels.filter((l) => Number(l.educational_category_id) === Number(form.educational_category_id));
  const progs = programs.filter((p) => Number(p.vocational_level_id) === Number(form.vocational_level_id));
  const change = (patch) => setForm({ ...form, ...patch });

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-emerald-50/40 border border-emerald-100 rounded-xl p-3">
      <div className="sm:col-span-2">
        <label className="block text-xs font-semibold text-gray-600 mb-1">Educational pathway</label>
        <select
          value={form.educational_category_id || ''}
          onChange={(e) => change({
            educational_category_id: e.target.value,
            secondary_class_id: '',
            academic_combination_id: '',
            vocational_level_id: '',
            vocational_program_id: '',
            class_name: ''
          })}
          className={eduSelectCls}
        >
          <option value="">— Not assigned —</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </select>
      </div>

      {pathway === 'SECONDARY' && (
        <>
          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1">Class</label>
            <select
              value={form.secondary_class_id || ''}
              onChange={(e) => {
                const cls = secClasses.find((c) => String(c.id) === e.target.value);
                change({
                  secondary_class_id: e.target.value,
                  academic_combination_id: '',
                  class_name: cls?.name || ''
                });
              }}
              className={eduSelectCls}
            >
              <option value="">— Select class —</option>
              {secClasses.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1">Academic combination</label>
            <select
              value={form.academic_combination_id || ''}
              onChange={(e) => change({ academic_combination_id: e.target.value })}
              className={eduSelectCls}
              disabled={!form.secondary_class_id}
            >
              <option value="">— None —</option>
              {combos.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </div>
        </>
      )}

      {pathway === 'VOCATIONAL' && (
        <>
          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1">Level</label>
            <select
              value={form.vocational_level_id || ''}
              onChange={(e) => change({
                vocational_level_id: e.target.value,
                vocational_program_id: '',
                class_name: ''
              })}
              className={eduSelectCls}
            >
              <option value="">— Select level —</option>
              {vocLevels.map((l) => (
                <option key={l.id} value={l.id}>{l.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1">Program</label>
            <select
              value={form.vocational_program_id || ''}
              onChange={(e) => change({ vocational_program_id: e.target.value })}
              className={eduSelectCls}
              disabled={!form.vocational_level_id}
            >
              <option value="">— None —</option>
              {progs.map((p) => (
                <option key={p.id} value={p.id}>{p.name}{p.code ? ` (${p.code})` : ''}</option>
              ))}
            </select>
          </div>
        </>
      )}

      {!pathway && (
        <p className="sm:col-span-2 text-xs text-gray-500">
          Choose a pathway to show the matching classes, levels, combinations and programs.
        </p>
      )}
    </div>
  );
};

const AdminMembers = () => {
  const { confirm } = useNotifications();
  const { user } = useAuth();
  const [showCreate, setShowCreate] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createForm, setCreateForm] = useState({ first_name: '', last_name: '', email: '', phone: '', role: 'STUDENT', password: '', class_name: '', educational_category_id: '', secondary_class_id: '', academic_combination_id: '', vocational_level_id: '', vocational_program_id: '' });
  const [allowEmailLogin, setAllowEmailLogin] = useState(false);
  const [savingLogin, setSavingLogin] = useState(false);
  const [requests, setRequests] = useState([]);
  const [requestsLoading, setRequestsLoading] = useState(false);
  const [pendingRequestId, setPendingRequestId] = useState(null);
  const [members, setMembers] = useState([]);
  const [allMembers, setAllMembers] = useState([]);
  const [membersLoading, setMembersLoading] = useState(false);
  const [memberSearch, setMemberSearch] = useState('');
  // Managed Accounts navigation: account type -> education category ->
  // class/level -> combination/program. Filtering is sent to the server and
  // uses the same assignment columns shown on the Users page.
  const [accountTab, setAccountTab] = useState('STUDENT');
  const [memberStatus, setMemberStatus] = useState('');
  const [mnav, setMnav] = useState({ categoryId: '', groupId: '', itemId: '' });
  // Managed Accounts education categories render as collapsible cards; only
  // one may be expanded at a time to keep the view tidy.
  const [expandedEduCat, setExpandedEduCat] = useState(null);
  // Bulk class transfer: checkbox selection inside a class/level list.
  const [selectedIds, setSelectedIds] = useState([]);
  const [showTransfer, setShowTransfer] = useState(false);
  const [showGraduate, setShowGraduate] = useState(false);
  const [graduating, setGraduating] = useState(false);
  const [editUser, setEditUser] = useState(null);
  const [editForm, setEditForm] = useState({ first_name: '', last_name: '', email: '', phone: '', role: 'STUDENT', status: 'ACTIVE', class_name: '', educational_category_id: '', secondary_class_id: '', academic_combination_id: '', vocational_level_id: '', vocational_program_id: '' });
  const [savingEdit, setSavingEdit] = useState(false);
  const [resetUser, setResetUser] = useState(null);
  const [qrUser, setQrUser] = useState(null);
  const [qrCards, setQrCards] = useState([]);
  const [qrLoading, setQrLoading] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  const [justCreated, setJustCreated] = useState(null);
  const [eduCategories, setEduCategories] = useState([]);
  const [eduClasses, setEduClasses] = useState([]);
  const [eduCombinations, setEduCombinations] = useState([]);
  const [eduLevels, setEduLevels] = useState([]);
  const [eduPrograms, setEduPrograms] = useState([]);

  const isLibrarian = isAdminRole(user?.role, user?.is_admin);
  const pendingCount = requests.filter((r) => r.status === 'PENDING').length;
  const memberRequest = useRef(0);

  // Managed Accounts derives every card and count from the same educational
  // structure records used by the Users page. Graduated students keep their
  // record but no longer count towards active classes or lists.
  const studentsAll = useMemo(
    () => allMembers.filter((u) => u.role === 'STUDENT' && u.status !== 'GRADUATED'),
    [allMembers]
  );
  const isUnassignedView = mnav.categoryId === '__UNASSIGNED__';
  const selectedCategory = eduCategories.find((c) => String(c.id) === String(mnav.categoryId));
  const groupSource = selectedCategory?.pathway === 'VOCATIONAL' ? eduLevels : eduClasses;
  const groups = selectedCategory
    ? groupSource.filter((g) => String(g.educational_category_id) === String(selectedCategory.id))
    : [];
  const selectedGroup = groups.find((g) => String(g.id) === String(mnav.groupId));
  const items = selectedGroup
    ? (selectedCategory.pathway === 'VOCATIONAL'
      ? eduPrograms.filter((p) => String(p.vocational_level_id) === String(selectedGroup.id))
      : eduCombinations.filter((c) => String(c.secondary_class_id) === String(selectedGroup.id)))
    : [];
  const selectedItem = items.find((i) => String(i.id) === String(mnav.itemId));
  const unassignedStudents = useMemo(
    () => studentsAll.filter(needsReview),
    [studentsAll]
  );
  const countForCategory = (id) => Number(
    eduCategories.find((category) => String(category.id) === String(id))?.student_count || 0
  );
  const countForGroupInCategory = (_categoryId, group) => Number(group.student_count || 0);
  const countForGroup = (group) => Number(group.student_count || 0);
  const countForItem = (item) => Number(item.student_count || 0);
  const tabCounts = {
    STUDENT: studentsAll.length,
    TEACHER: allMembers.filter((u) => u.role === 'TEACHER').length,
    GUEST: allMembers.filter((u) => u.role === 'GUEST').length,
    LIBRARIAN: allMembers.filter((u) => isAdminRole(u.role, u.is_admin)).length,
    ALL: allMembers.length
  };

  const loadRequests = async () => {
    setRequestsLoading(true);
    try {
      const res = await accountRequestService.list();
      setRequests(res.data.requests);
    } catch (err) {
      // ignore — only the librarian can load these
    } finally {
      setRequestsLoading(false);
    }
  };

  // Unfiltered snapshot used for the summary cards and the counts shown on
  // the category/class/level cards.
  const loadDirectory = async () => {
    try {
      const res = await userService.list({ limit: 500 });
      setAllMembers(res.data.data || []);
    } catch (err) {
      // Account management still works with the current snapshot.
    }
  };

  // The visible account list is filtered by the server using the selected
  // account type, status and real education assignment columns.
  const loadMembers = async () => {
    if (!isLibrarian) return;
    const seq = ++memberRequest.current;
    setMembersLoading(true);
    try {
      const params = { limit: 500 };
      if (accountTab !== 'ALL') params.role = accountTab;
      if (memberStatus) params.status = memberStatus;
      if (memberSearch.trim()) params.search = memberSearch.trim();
      if (accountTab === 'STUDENT') {
        if (isUnassignedView) {
          params.unassigned = 1;
        } else {
          if (mnav.categoryId) params.educational_category_id = mnav.categoryId;
          if (mnav.groupId) {
            if (selectedCategory?.pathway === 'VOCATIONAL') params.vocational_level_id = mnav.groupId;
            else params.secondary_class_id = mnav.groupId;
          }
          if (mnav.itemId) {
            if (selectedCategory?.pathway === 'VOCATIONAL') params.vocational_program_id = mnav.itemId;
            else params.academic_combination_id = mnav.itemId;
          }
        }
      }
      const res = await userService.list(params);
      if (seq === memberRequest.current) {
        setMembers(res.data.data || []);
        // The selection only covers rows the librarian can actually see in
        // this class list. Prune it whenever the list is refreshed so a
        // re-filtered view cannot keep invisible students selected.
        setSelectedIds((prev) => prev.filter((key) => (res.data.data || []).some((m) => String(m.id) === key)));
      }
    } catch (err) {
      if (seq === memberRequest.current) setMembers([]);
    } finally {
      if (seq === memberRequest.current) setMembersLoading(false);
    }
  };

  const loadEducation = async () => {
    try {
      const [cats, cls, combos, lvls, progs] = await Promise.all([
        educationService.listEducationalCategories(),
        educationService.listSecondaryClasses(),
        educationService.listAcademicCombinations(),
        educationService.listVocationalLevels(),
        educationService.listVocationalPrograms()
      ]);
      setEduCategories(cats.data.data || []);
      setEduClasses(cls.data.data || []);
      setEduCombinations(combos.data.data || []);
      setEduLevels(lvls.data.data || []);
      setEduPrograms(progs.data.data || []);
    } catch (err) {
      // Structure may not be configured yet; account management still works.
    }
  };

  useEffect(() => {
    settingsService.getEmailLogin()
      .then((res) => setAllowEmailLogin(res.data.allowEmailLogin === true))
      .catch(() => {});
    if (isLibrarian) {
      loadRequests();
      loadDirectory();
    }
  }, [isLibrarian]);

  // Educational structure options for the account forms and card navigation.
  // Only the librarian can reach these endpoints, so skip the call otherwise.
  useEffect(() => {
    if (!isLibrarian) return;
    loadEducation();
  }, [isLibrarian]);

  // Reload the visible accounts whenever the account type, status, search or
  // education selection changes. The server applies the filters; search is
  // lightly debounced so typing does not flood the API.
  useEffect(() => {
    if (!isLibrarian) return;
    const timer = setTimeout(() => loadMembers(), memberSearch.trim() ? 300 : 0);
    return () => clearTimeout(timer);
  }, [isLibrarian, accountTab, memberStatus, memberSearch, mnav.categoryId, mnav.groupId, mnav.itemId, eduCategories]);

  // Re-sync the navigation and counts when the educational structure changes
  // in the manager above.
  const handleStructureChanged = () => {
    setMnav({ categoryId: '', groupId: '', itemId: '' });
    loadEducation();
    loadDirectory();
  };

  const refreshAccounts = async () => {
    await Promise.all([loadMembers(), loadDirectory()]);
  };

  const filteredMembers = memberSearch.trim()
    ? members.filter((m) => {
        const q = memberSearch.toLowerCase();
        return [
          `${m.first_name} ${m.last_name}`,
          m.email, m.phone, m.customer_id, m.class_name,
          m.educational_category_name, m.secondary_class_name,
          m.academic_combination_name, m.vocational_level_name, m.vocational_program_name
        ].filter(Boolean).join(' ').toLowerCase().includes(q);
      })
    : members;

  // In student class views graduated students have left the active lists.
  // They remain reachable through the All Accounts tab and the status filter.
  const canSelect = accountTab === 'STUDENT' && !!selectedGroup && !isUnassignedView;
  const visibleMembers = accountTab === 'STUDENT'
    ? filteredMembers.filter((m) => m.status !== 'GRADUATED')
    : filteredMembers;

  const selectableStudents = useMemo(
    () => visibleMembers.filter((m) => m.role === 'STUDENT'),
    [visibleMembers]
  );
  // Selection is scoped to the class list being viewed; use the live
  // server-filtered rows so a just-created or just-transferred student is
  // selected with their current assignment, not a stale directory snapshot.
  const selectedStudents = useMemo(
    () => members.filter((u) => (
      selectedIds.includes(String(u.id)) && u.role === 'STUDENT' && u.status !== 'GRADUATED'
    )),
    [members, selectedIds]
  );
  const allSelected = selectableStudents.length > 0
    && selectableStudents.every((m) => selectedIds.includes(String(m.id)));

  const toggleStudentSelected = (id) => {
    setSelectedIds((prev) => {
      const key = String(id);
      if (prev.includes(key)) return prev.filter((k) => k !== key);
      return [...prev, key];
    });
  };

  const toggleAllSelected = () => {
    if (allSelected) setSelectedIds([]);
    else setSelectedIds(selectableStudents.map((m) => String(m.id)));
  };

  // Selection belongs to the class list being viewed; clear it when the
  // librarian navigates elsewhere so a stale selection cannot be transferred.
  // Category card expansion resets with the same navigation change.
  useEffect(() => {
    setSelectedIds([]);
    setExpandedEduCat(null);
  }, [accountTab, mnav.categoryId, mnav.groupId, mnav.itemId, memberStatus]);

  const handleTransferCompleted = async () => {
    setSelectedIds([]);
    await refreshAccounts();
  };

  const handleConfirmGraduate = async () => {
    setGraduating(true);
    try {
      const res = await userService.graduateStudents({
        student_ids: selectedStudents.map((s) => s.id)
      });
      const data = res.data || {};
      if (data.summary?.graduated > 0) {
        toast.success(data.summary.failed > 0
          ? `${data.summary.graduated} student(s) graduated, ${data.summary.failed} failed`
          : `All ${data.summary.graduated} student(s) graduated — they remain searchable under status "Graduated"`);
      }
      if (data.failed?.length > 0) {
        toast.error(data.failed.map((f) => `${f.name}: ${f.message}`).join(' | '));
      }
      setShowGraduate(false);
      setSelectedIds([]);
      await refreshAccounts();
    } catch (err) {
      toast.error(err.response?.data?.message || 'The graduation failed');
    } finally {
      setGraduating(false);
    }
  };

  const openCreateModal = () => {
    setPendingRequestId(null);
    setCreateForm({ first_name: '', last_name: '', email: '', phone: '', role: 'STUDENT', password: '', class_name: '', educational_category_id: '', secondary_class_id: '', academic_combination_id: '', vocational_level_id: '', vocational_program_id: '' });
    setShowCreate(true);
  };

  const openCreateFromRequest = (req) => {
    setPendingRequestId(req.id);
    setCreateForm({
      first_name: req.first_name,
      last_name: req.last_name,
      email: req.email,
      phone: req.phone || '',
      role: req.role,
      password: '',
      class_name: '',
      educational_category_id: '',
      secondary_class_id: '',
      academic_combination_id: '',
      vocational_level_id: '',
      vocational_program_id: ''
    });
    setShowCreate(true);
  };

  const handleCreateAccount = async (e) => {
    e.preventDefault();
    const pwError = passwordStrengthError(createForm.password);
    if (pwError) {
      toast.error(pwError);
      return;
    }
    setCreating(true);
    try {
      const res = await userService.create({
        first_name: createForm.first_name,
        last_name: createForm.last_name,
        email: createForm.email,
        phone: createForm.phone || null,
        role: createForm.role,
        password: createForm.password,
        class_name: createForm.role === 'STUDENT' ? (createForm.class_name || null) : null,
        educational_category_id: createForm.role === 'STUDENT' ? (createForm.educational_category_id || null) : null,
        secondary_class_id: createForm.role === 'STUDENT' ? (createForm.secondary_class_id || null) : null,
        academic_combination_id: createForm.role === 'STUDENT' ? (createForm.academic_combination_id || null) : null,
        vocational_level_id: createForm.role === 'STUDENT' ? (createForm.vocational_level_id || null) : null,
        vocational_program_id: createForm.role === 'STUDENT' ? (createForm.vocational_program_id || null) : null
      });
      toast.success(`Account created for ${createForm.first_name} ${createForm.last_name} — QR card issued.`);
      setShowCreate(false);
      if (pendingRequestId) {
        try {
          await accountRequestService.updateStatus(pendingRequestId, { status: 'APPROVED' });
        } catch (err) {}
        setPendingRequestId(null);
        await loadRequests();
      }
      await refreshAccounts();
      // Immediately hand over full control of the account that was just created
      try {
        const detail = await userService.get(res.user.id);
        setJustCreated({ ...detail.user, _card: detail.card });
      } catch (err) {};
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to create account');
    } finally {
      setCreating(false);
    }
  };

  const handleRejectRequest = async (id) => {
    try {
      await accountRequestService.updateStatus(id, { status: 'REJECTED' });
      toast.success('Request rejected');
      await loadRequests();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to reject request');
    }
  };

  const handleDeleteRequest = async (id) => {
    try {
      await accountRequestService.remove(id);
      toast.success('Request removed');
      await loadRequests();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to remove request');
    }
  };

  const openEditMember = (m) => {
    setEditUser(m);
    setEditForm({
      first_name: m.first_name,
      last_name: m.last_name,
      email: m.email,
      phone: m.phone || '',
      role: m.role,
      status: m.status,
      class_name: m.class_name || '',
      educational_category_id: m.educational_category_id || '',
      secondary_class_id: m.secondary_class_id || '',
      academic_combination_id: m.academic_combination_id || '',
      vocational_level_id: m.vocational_level_id || '',
      vocational_program_id: m.vocational_program_id || ''
    });
  };

  const handleSaveEdit = async (e) => {
    e.preventDefault();
    setSavingEdit(true);
    try {
      const res = await userService.update(editUser.id, editForm);
      toast.success(res.data.message || 'Account updated');
      setEditUser(null);
      await refreshAccounts();
      if (justCreated?.id === editUser.id) {
        try {
          const d = await userService.get(editUser.id);
          setJustCreated({ ...d.user, _card: d.card });
        } catch (err) {}
      }
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to update account');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleToggleBlock = async (m) => {
    const next = m.status === 'BLOCKED' ? 'ACTIVE' : 'BLOCKED';
    try {
      const res = await userService.block(m.id, {
        status: next,
        reason: next === 'BLOCKED' ? 'Blocked by the library manager' : null
      });
      toast.success(res.data.message);
      await refreshAccounts();
      if (justCreated?.id === m.id) {
        try {
          const d = await userService.get(m.id);
          setJustCreated({ ...d.user, _card: d.card });
        } catch (err) {}
      }
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to update status');
    }
  };

  const openQRCards = async (m) => {
    setQrUser(m);
    setQrCards([]);
    setQrLoading(true);
    try {
      const res = await userService.getQRCards(m.id);
      setQrCards(res.data.data || []);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not load QR cards');
    } finally {
      setQrLoading(false);
    }
  };

  const handleRegenerate = async () => {
    if (!qrUser) return;
    setRegenerating(true);
    try {
      const res = await userService.regenerateQR(qrUser.id);
      toast.success(`New card ${res.data.card.card_number} issued — old cards deactivated.`);
      const cards = await userService.getQRCards(qrUser.id);
      setQrCards(cards.data.data || []);
      await refreshAccounts();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to regenerate QR');
    } finally {
      setRegenerating(false);
    }
  };

  const handleDeleteMember = async (m) => {
    if (!(await confirm({
      title: 'Delete member account?',
      message: `Delete the account of ${m.first_name} ${m.last_name} (${m.customer_id || m.email})?\n\nThis action cannot be undone.`,
      confirmText: 'Delete account',
      tone: 'destructive'
    }))) return;
    try {
      const res = await userService.remove(m.id);
      toast.success(res.data.message);
      if (justCreated?.id === m.id) setJustCreated(null);
      await refreshAccounts();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to delete account');
    }
  };

  const toggleEmailLogin = async () => {
    setSavingLogin(true);
    const next = !allowEmailLogin;
    try {
      const res = await settingsService.setEmailLogin({ allowEmailLogin: next });
      setAllowEmailLogin(res.data.allowEmailLogin === true);
      toast.success(res.data.message);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to update setting');
    } finally {
      setSavingLogin(false);
    }
  };

  // Summary cards stay based on the full member directory (excluding the
  // librarian account, as before), not on the current Managed Accounts filter.
  const statsMembers = allMembers.filter((m) => !isAdminRole(m.role, m.is_admin));
  const activeCount = statsMembers.filter((m) => m.status === 'ACTIVE').length;
  const blockedCount = statsMembers.filter((m) => m.status === 'BLOCKED').length;
  const studentCount = statsMembers.filter((m) => m.role === 'STUDENT' && m.status !== 'GRADUATED').length;
  const teacherCount = statsMembers.filter((m) => m.role === 'TEACHER').length;
  const guestCount = statsMembers.filter((m) => m.role === 'GUEST').length;

  const breakdown = [
    { label: ' Students', count: studentCount, color: 'bg-blue-500', tile: 'bg-blue-50 border-blue-200 text-blue-600' },
    { label: ' Teachers', count: teacherCount, color: 'bg-purple-500', tile: 'bg-purple-50 border-purple-200 text-purple-600' },
    { label: ' Guests', count: guestCount, color: 'bg-teal-500', tile: 'bg-teal-50 border-teal-200 text-teal-600' },
    { label: ' Total', count: statsMembers.length, color: 'bg-[#3f6115]', tile: 'bg-green-50 border-green-200 text-[#3f6115]' }
  ];
  const totalMembers = statsMembers.length || 1;

  const sectionCard = (title, icon, gradient, children) => (
    <div className="bg-white rounded-xl border border-gray-200 overflow-hidden shadow-sm">
      <div className={`px-4 py-2.5 ${gradient} border-b border-gray-100 flex items-center gap-2`}>
        <span className="text-lg">{icon}</span>
        <h4 className="text-sm font-bold text-gray-800">{title}</h4>
      </div>
      <div className="p-4 sm:p-5">{children}</div>
    </div>
  );

  const accountEmptyMessage = (memberSearch || memberStatus)
    ? 'No accounts match your search or status filter.'
    : isUnassignedView
      ? 'Every student has a valid education assignment.'
      : selectedGroup
        ? `No students are assigned to ${selectedGroup.name}${selectedItem ? ` · ${selectedItem.name}` : ''} yet.`
        : 'No accounts found.';

  const accountsTable = (
    <div className="table-wrap">
      <table className="w-full text-sm">
        <thead className="bg-gray-50">
          <tr>
            {canSelect && (
              <th className="text-left px-4 py-3 font-semibold text-gray-600 w-10">
                <input
                  type="checkbox"
                  checked={allSelected}
                  onChange={toggleAllSelected}
                  title="Select all students in this class list"
                  className="w-4 h-4 accent-[#3f6115] cursor-pointer"
                  aria-label="Select all students"
                />
              </th>
            )}
            <th className="text-left px-4 py-3 font-semibold text-gray-600">Member</th>
            <th className="text-left px-4 py-3 font-semibold text-gray-600">Type</th>
            <th className="text-left px-4 py-3 font-semibold text-gray-600">Education</th>
            <th className="text-left px-4 py-3 font-semibold text-gray-600">Contact</th>
            <th className="text-left px-4 py-3 font-semibold text-gray-600">Status</th>
            <th className="text-left px-4 py-3 font-semibold text-gray-600">Borrowing</th>
            <th className="text-right px-4 py-3 font-semibold text-gray-600">Actions</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100">
          {membersLoading ? (
            <tr><td colSpan={canSelect ? 8 : 7} className="text-center py-10 text-gray-500">Loading accounts...</td></tr>
          ) : visibleMembers.length === 0 ? (
            <tr>
              <td colSpan={canSelect ? 8 : 7} className="text-center py-10 text-gray-500">
                {accountEmptyMessage}
                {!memberSearch && !memberStatus && !selectedGroup && !isUnassignedView && accountTab === 'STUDENT' && (
                  <span className="block text-xs text-gray-500 mt-1">
                    Choose a category and class or level to see its assigned students.
                  </span>
                )}
              </td>
            </tr>
          ) : (
            visibleMembers.map((m) => (
              <tr key={m.id} className={`transition ${justCreated?.id === m.id ? 'bg-green-50/60 hover:bg-green-50' : 'hover:bg-blue-50/40'}`}>
                {canSelect && (
                  <td className="px-4 py-3">
                    <input
                      type="checkbox"
                      checked={selectedIds.includes(String(m.id))}
                      onChange={() => toggleStudentSelected(m.id)}
                      className="w-4 h-4 accent-[#3f6115] cursor-pointer"
                      aria-label={`Select ${m.first_name} ${m.last_name}`}
                    />
                  </td>
                )}
                <td className="px-4 py-3">
                  <div className="flex items-center gap-2">
                    <UserAvatar user={m} size="sm" />
                    <div>
                      <div className="font-medium flex items-center gap-1.5">
                        {m.first_name} {m.last_name}
                        {justCreated?.id === m.id && (
                          <span className="px-1.5 py-0.5 rounded bg-green-600 text-white text-2xs font-bold uppercase">NEW</span>
                        )}
                      </div>
                      <div className="text-xs text-gray-500 font-mono">{m.customer_id}</div>
                    </div>
                  </div>
                </td>
                <td className="px-4 py-3"><span className={roleBadge(m.role)}>{m.role}</span></td>
                <td className="px-4 py-3">
                  {m.role === 'STUDENT' ? (
                    <div className="space-y-0.5">
                      <div className="text-xs font-medium text-gray-700">
                        {m.educational_category_name || 'Unclassified'}
                      </div>
                      <div className="text-xs text-gray-500">
                        {m.secondary_class_name || m.vocational_level_name || m.class_name || 'No class / level'}
                      </div>
                      {(m.academic_combination_name || m.vocational_program_name) && (
                        <div className="text-xs text-gray-500">
                          {m.academic_combination_name || m.vocational_program_name}
                        </div>
                      )}
                    </div>
                  ) : (
                    <span className="text-xs text-gray-500">—</span>
                  )}
                </td>
                <td className="px-4 py-3 text-xs text-gray-600">
                  {m.email}
                  {m.phone && <span className="block text-gray-500">{m.phone}</span>}
                </td>
                <td className="px-4 py-3"><span className={statusBadge(m.status)}>{m.status}</span></td>
                <td className="px-4 py-3">
                  {m.active_borrowings > 0 ? (
                    <span className="px-2 py-0.5 rounded-full text-2xs font-semibold bg-amber-100 text-amber-700"> {m.active_borrowings} active</span>
                  ) : (
                    <span className="text-xs text-gray-500">—</span>
                  )}
                </td>
                <td className="px-4 py-3">
                  <div className="flex justify-end gap-1.5">
                    <button
                      onClick={() => openEditMember(m)}
                      className="px-2 py-1 border border-gray-200 text-gray-600 rounded-lg text-xs font-medium hover:bg-gray-50 transition"
                      title="Edit account info"
                    >
                      Edit
                    </button>
                    {isSuperAdmin(user) && m.status !== 'DELETED' && (
                      <button
                        type="button"
                        onClick={() => setResetUser(m)}
                        className="px-2 py-1 border border-gray-200 text-gray-600 rounded-lg text-xs font-medium hover:bg-gray-50 transition"
                        title="Reset password"
                        aria-label={`Reset password for ${m.first_name} ${m.last_name}`}
                      >
                        <KeyRound className="h-4 w-4" strokeWidth={1.9} aria-hidden="true" />
                      </button>
                    )}
                    <button
                      onClick={() => openQRCards(m)}
                      className="px-2 py-1 border border-gray-200 text-gray-600 rounded-lg text-xs font-medium hover:bg-gray-50 transition"
                      title="View QR cards"
                    >
                      <QrCode className="h-4 w-4" strokeWidth={1.9} aria-hidden="true" />
                    </button>
                    {!isAdminRole(m.role, m.is_admin) && (
                      <>
                        <button
                          onClick={() => handleToggleBlock(m)}
                          className={`px-2 py-1 rounded-lg text-xs font-semibold transition ${
                            m.status === 'BLOCKED'
                              ? 'bg-green-100 text-green-700 hover:bg-green-200'
                              : 'bg-red-100 text-red-700 hover:bg-red-200'
                          }`}
                          title={m.status === 'BLOCKED' ? 'Unblock' : 'Block'}
                        >
                          {m.status === 'BLOCKED'
                            ? <Check className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                            : <Ban className="h-4 w-4" strokeWidth={1.9} aria-hidden="true" />}
                        </button>
                        <button
                          onClick={() => handleDeleteMember(m)}
                          className="px-2 py-1 border border-red-200 text-red-400 rounded-lg text-xs hover:bg-red-50 transition"
                          title="Delete account"
                        >
                          <Trash2 className="h-4 w-4" strokeWidth={1.9} aria-hidden="true" />
                        </button>
                      </>
                    )}
                  </div>
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );

  return (
    <AdminLayout>
      <div className="flex flex-wrap justify-between items-center mb-6 gap-3">
        <div>
          <h1 className="text-3xl sm:text-4xl font-bold text-[#3f6115]">Members &amp; Login</h1>
          <p className="text-gray-500 text-base mt-1">Create accounts, manage members and control login options</p>
        </div>
        <button onClick={openCreateModal} className="px-5 py-2.5 bg-[#3f6115] text-white rounded-lg hover:bg-green-700 shadow font-semibold transition"><Plus className="mr-1 inline h-4 w-4" aria-hidden="true" />Create Account</button>
      </div>

      {/* Stats cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-6">
        <div className="bg-white rounded-xl border border-gray-200 p-4 flex items-center gap-3 shadow-sm">
          <div>
            <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Pending Requests</p>
            <p className="text-2xl font-bold text-amber-600">{pendingCount}</p>
          </div>
        </div>
        <div className="bg-white rounded-xl border border-gray-200 p-4 flex items-center gap-3 shadow-sm">
          <div>
            <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Total Members</p>
            <p className="text-2xl font-bold text-[#3f6115]">{statsMembers.length}</p>
          </div>
        </div>
        <div className="bg-white rounded-xl border border-gray-200 p-4 flex items-center gap-3 shadow-sm">
          <div>
            <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Active</p>
            <p className="text-2xl font-bold text-emerald-600">{activeCount}</p>
          </div>
        </div>
        <div className="bg-white rounded-xl border border-gray-200 p-4 flex items-center gap-3 shadow-sm">
          <div>
            <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Blocked</p>
            <p className="text-2xl font-bold text-red-600">{blockedCount}</p>
          </div>
        </div>
      </div>

      <div className="space-y-6">
        {/* Just-created account — full control right away */}
        {justCreated && (
          <div className="bg-white rounded-xl border-2 border-green-300 shadow-sm p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <div className="flex items-center gap-3">
                <UserAvatar user={justCreated} />
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-bold text-gray-800">Account created — now under your control</h3>
                    <span className="px-2 py-0.5 rounded-full bg-green-600 text-white text-2xs font-bold uppercase">New</span>
                  </div>
                  <p className="text-sm text-gray-600 flex flex-wrap items-center gap-2">
                    {justCreated.first_name} {justCreated.last_name} · {justCreated.role} ·{' '}
                    <span className="font-mono">{justCreated.customer_id}</span> ·{' '}
                    <span className={statusBadge(justCreated.status)}>{justCreated.status}</span>
                  </p>
                </div>
              </div>
              <button onClick={() => setJustCreated(null)} className="text-xs text-gray-500 hover:text-green-700 font-medium"> Done</button>
            </div>

            {justCreated._card && (
              <div className="flex flex-wrap items-center gap-4 bg-green-50/60 border border-green-100 rounded-xl p-4 mb-4">
                <img src={justCreated._card.qr_code_url} alt="QR card" className="w-20 h-20 rounded-lg border border-gray-200 object-contain bg-white" />
                <div className="text-sm">
                  <div className="text-xs text-gray-500">QR access card issued</div>
                  <div className="font-mono font-bold text-gray-800">{justCreated._card.card_number}</div>
                  <span className={`inline-block mt-1 ${statusBadge(justCreated._card.status)}`}>{justCreated._card.status}</span>
                </div>
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              <button
                onClick={() => openEditMember(justCreated)}
                className="px-3 py-1.5 rounded-lg border border-gray-200 bg-white text-gray-600 text-xs font-medium hover:bg-gray-50 transition"
              >
                Edit
              </button>
              <button
                onClick={() => { setResetUser(justCreated); setResetPw(''); }}
                className="px-3 py-1.5 rounded-lg border border-gray-200 bg-white text-gray-600 text-xs font-medium hover:bg-gray-50 transition"
              >
                Reset Password
              </button>
              <button
                onClick={() => openQRCards(justCreated)}
                className="px-3 py-1.5 rounded-lg border border-gray-200 bg-white text-gray-600 text-xs font-medium hover:bg-gray-50 transition"
              >
                QR Cards
              </button>
              <button
                onClick={() => handleToggleBlock(justCreated)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                  justCreated.status === 'BLOCKED'
                    ? 'bg-green-100 text-green-700 hover:bg-green-200'
                    : 'bg-red-100 text-red-700 hover:bg-red-200'
                }`}
              >
                {justCreated.status === 'BLOCKED' ? ' Unblock' : ' Block'}
              </button>
              <button
                onClick={() => handleDeleteMember(justCreated)}
                className="px-3 py-1.5 rounded-lg border border-red-200 bg-white text-red-500 text-xs font-medium hover:bg-red-50 transition"
              >
                Delete
              </button>
            </div>
          </div>
        )}

        {/* Account requests from members */}
        <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
          <div className="relative px-5 py-4 bg-gradient-to-r from-amber-50 to-orange-50/60 border-b border-amber-100">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex-1">
                <h2 className="font-bold text-gray-800">Account Requests</h2>
                <p className="text-xs text-gray-500">
                  Members ask for an account from the sign-in page when they need another way to enter the library.
                </p>
              </div>
              <div className="flex items-center gap-2">
                {pendingCount > 0 && (
                  <span className="px-2.5 py-1 bg-red-500 text-white rounded-full text-xs font-semibold">{pendingCount} pending</span>
                )}
                <span className="px-2.5 py-1 bg-white ring-1 ring-amber-200 text-amber-700 rounded-full text-xs font-semibold">{requests.length} requests</span>
              </div>
            </div>
          </div>
          <div className="table-wrap">
            <table className="w-full text-sm">
              <thead className="bg-gray-50">
                <tr>
                  <th className="text-left px-4 py-3 font-semibold text-gray-600">Member</th>
                  <th className="text-left px-4 py-3 font-semibold text-gray-600">Role</th>
                  <th className="text-left px-4 py-3 font-semibold text-gray-600">Requested</th>
                  <th className="text-left px-4 py-3 font-semibold text-gray-600">Status</th>
                  <th className="text-right px-4 py-3 font-semibold text-gray-600">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {requestsLoading ? (
                  <tr><td colSpan="5" className="text-center py-10 text-gray-500">Loading requests...</td></tr>
                ) : requests.length === 0 ? (
                  <tr>
                    <td colSpan="5" className="text-center py-10 text-gray-500">
                      No account requests yet.<br />
                      <span className="text-xs text-gray-500">When a student, teacher or guest needs an account, their request will appear here.</span>
                    </td>
                  </tr>
                ) : (
                  requests.map((r) => (
                    <tr key={r.id} className="hover:bg-amber-50/40 transition">
                      <td className="px-4 py-3">
                        <div className="font-medium">{r.first_name} {r.last_name}</div>
                        <div className="text-xs text-gray-500">{r.email}{r.phone ? ` · ${r.phone}` : ''}</div>
                      </td>
                      <td className="px-4 py-3"><span className={roleBadge(r.role)}>{r.role}</span></td>
                      <td className="px-4 py-3 text-xs">{new Date(r.created_at).toLocaleString()}</td>
                      <td className="px-4 py-3"><span className={statusBadge(r.status)}>{r.status}</span></td>
                      <td className="px-4 py-3">
                        <div className="flex justify-end gap-2">
                          {r.status === 'PENDING' && (
                            <>
                              <button
                                onClick={() => openCreateFromRequest(r)}
                                className="px-2.5 py-1 bg-green-600 text-white rounded-lg text-xs font-medium hover:bg-green-700 transition"
                              >
                                Approve &amp; Create
                              </button>
                              <button
                                onClick={() => handleRejectRequest(r.id)}
                                className="px-2.5 py-1 border border-red-200 text-red-600 rounded-lg text-xs font-medium hover:bg-red-50 transition"
                              >
                                Reject
                              </button>
                            </>
                          )}
                          <button
                            onClick={() => handleDeleteRequest(r.id)}
                            className="px-2 py-1 border border-gray-200 text-gray-500 rounded-lg text-xs hover:text-red-500 hover:border-red-200 transition"
                            title="Remove request"
                          >
                            <Trash2 className="h-4 w-4" strokeWidth={1.9} aria-hidden="true" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        

        {/* Educational Structure, with Managed Accounts embedded as a
            subsection so account management sits alongside categories,
            classes, levels, combinations and programs. */}
        <EducationManager onChanged={handleStructureChanged}>
          {/* Managed Accounts header */}
          <div className="relative px-5 py-4 bg-gradient-to-r from-blue-50 to-indigo-50/60 border-b border-blue-100">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex-1 min-w-[200px]">
                <h2 className="font-bold text-gray-800">Managed Accounts</h2>
                <p className="text-xs text-gray-500">
                  Full control over every student, teacher and guest account you created.
                  {memberSearch && (
                    <span className="ml-1 font-medium text-blue-700">Showing results for "{memberSearch}".</span>
                  )}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={memberSearch}
                  onChange={(e) => setMemberSearch(e.target.value)}
                  placeholder="Search name, email or ID..."
                  className="w-full sm:w-64 px-3 py-2 border border-gray-200 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-green-500 focus:border-green-500"
                />
                <span className="px-2.5 py-1 bg-white ring-1 ring-blue-200 text-blue-700 rounded-full text-xs font-semibold">
                  {countLabel(visibleMembers.length, 'account')}
                </span>
              </div>
            </div>
          </div>

          {/* Account type tabs and status filter */}
          <div className="border-t border-gray-100 px-5 py-3">
            <div className="flex flex-wrap items-center gap-2">
              {[
                { key: 'STUDENT', label: 'Students' },
                { key: 'TEACHER', label: 'Teachers' },
                { key: 'GUEST', label: 'Guests' },
                { key: 'LIBRARIAN', label: 'Librarians' },
                { key: 'ALL', label: 'All Accounts' }
              ].map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => {
                    setAccountTab(tab.key);
                    setMemberSearch('');
                    if (tab.key !== 'STUDENT') setMnav({ categoryId: '', groupId: '', itemId: '' });
                  }}
                  className={`px-3 py-1.5 rounded-full text-xs font-semibold transition ${
                    accountTab === tab.key
                      ? 'bg-[#3f6115] text-white shadow-sm'
                      : 'bg-white border border-gray-200 text-gray-600 hover:bg-gray-50'
                  }`}
                >
                  {tab.label}
                  <span className={`ml-1.5 ${accountTab === tab.key ? 'text-white/80' : 'text-gray-500'}`}>
                    {tabCounts[tab.key]}
                  </span>
                </button>
              ))}
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <label htmlFor="managed-status" className="text-xs font-semibold uppercase tracking-wide text-gray-500">Status</label>
              <select
                id="managed-status"
                value={memberStatus}
                onChange={(e) => setMemberStatus(e.target.value)}
                className="px-3 py-1.5 border border-gray-200 rounded-lg text-xs bg-white focus:outline-none focus:ring-2 focus:ring-green-500 focus:border-green-500"
              >
                <option value="">All statuses</option>
                <option value="ACTIVE">Active</option>
                <option value="BLOCKED">Blocked</option>
                <option value="SUSPENDED">Suspended</option>
                <option value="GRADUATED">Graduated</option>
              </select>
              {accountTab !== 'STUDENT' && (
                <span className="text-xs text-gray-500">
                  Non-student accounts are managed here and never appear in class lists.
                </span>
              )}
            </div>
          </div>

          <div className="p-4 sm:p-5">
            {accountTab === 'STUDENT' ? (
              <div>
                {/* Breadcrumb: Students / Category / Class or Level / Combination or Program */}
                <nav className="flex items-center flex-wrap gap-1.5 text-xs mb-4">
                  <button
                    type="button"
                    onClick={() => setMnav({ categoryId: '', groupId: '', itemId: '' })}
                    className="font-semibold text-[#3f6115] hover:underline"
                  >
                    Students
                  </button>
                  {isUnassignedView && (
                    <>
                      <span className="text-gray-300">/</span>
                      <span className="font-medium text-amber-700">Needs review</span>
                    </>
                  )}
                  {selectedCategory && (
                    <>
                      <span className="text-gray-300">/</span>
                      <button
                        type="button"
                        onClick={() => setMnav({ categoryId: selectedCategory.id, groupId: '', itemId: '' })}
                        className="font-medium text-gray-700 hover:text-[#3f6115] hover:underline"
                      >
                        {selectedCategory.name}
                      </button>
                    </>
                  )}
                  {selectedGroup && (
                    <>
                      <span className="text-gray-300">/</span>
                      <button
                        type="button"
                        onClick={() => setMnav({ categoryId: selectedCategory.id, groupId: selectedGroup.id, itemId: '' })}
                        className="font-medium text-gray-700 hover:text-[#3f6115] hover:underline"
                      >
                        {selectedGroup.name}
                      </button>
                    </>
                  )}
                  {selectedItem && (
                    <>
                      <span className="text-gray-300">/</span>
                      <span className="font-semibold text-gray-800">{selectedItem.name}</span>
                    </>
                  )}
                </nav>

                {isUnassignedView ? (
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="font-bold text-gray-800">Students needing review</h3>
                      <p className="text-xs text-gray-500">
                        Accounts without a valid category, class or level. Use Edit to complete their assignment.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="px-2.5 py-1 rounded-full bg-amber-100 text-amber-800 text-xs font-semibold">
                        {unassignedStudents.length}
                      </span>
                      <BackButton onClick={() => setMnav({ categoryId: '', groupId: '', itemId: '' })} />
                    </div>
                  </div>
                ) : !selectedCategory ? (
                  <div>
                    <h3 className="font-bold text-gray-800 mb-1">Education categories</h3>
                    <p className="text-xs text-gray-500 mb-4">
                      Click a category to expand it and choose a class or level. Click again to collapse it.
                    </p>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-start">
                      {eduCategories.map((cat) => {
                        const isVocational = cat.pathway === 'VOCATIONAL';
                        const expanded = String(expandedEduCat) === String(cat.id);
                        const catGroups = (isVocational ? eduLevels : eduClasses)
                          .filter((g) => String(g.educational_category_id) === String(cat.id));
                        return (
                          <div
                            key={cat.id}
                            className={`rounded-xl border shadow-sm overflow-hidden transition ${
                              isVocational ? 'border-purple-200 bg-purple-50/40' : 'border-emerald-200 bg-emerald-50/40'
                            }`}
                          >
                            {/* Whole header toggles expansion; class tiles inside navigate */}
                            <button
                              type="button"
                              onClick={() => setExpandedEduCat(expanded ? null : cat.id)}
                              aria-expanded={expanded}
                              aria-controls={`ma-cat-body-${cat.id}`}
                              className="w-full text-left p-4 focus:outline-none focus-visible:ring-2 focus-visible:ring-green-500 transition hover:bg-white/40"
                            >
                              <div className="flex items-start gap-3">
                                <span
                                  className={`w-9 h-9 shrink-0 rounded-lg flex items-center justify-center text-lg ${
                                    isVocational ? 'bg-purple-100' : 'bg-emerald-100'
                                  }`}
                                  aria-hidden="true"
                                >
                                  {isVocational
                                    ? <Wrench className="h-5 w-5" strokeWidth={1.9} aria-hidden="true" />
                                    : <GraduationCap className="h-5 w-5" strokeWidth={1.9} aria-hidden="true" />}
                                </span>
                                <span className="flex-1 min-w-0">
                                  <span className="block font-bold text-gray-800">{cat.name}</span>
                                  {cat.description && (
                                    <span className="block text-xs text-gray-500 mt-0.5">{cat.description}</span>
                                  )}
                                  <span className="block mt-1.5 text-xs font-semibold text-gray-600">
                                    {catGroups.length} {isVocational ? `level${catGroups.length === 1 ? '' : 's'}` : `class${catGroups.length === 1 ? '' : 'es'}`} · {countLabel(countForCategory(cat.id), 'student')}
                                  </span>
                                </span>
                                <ChevronRight
                                  aria-hidden="true"
                                  strokeWidth={1.9}
                                  className={`w-4 h-4 shrink-0 mt-1.5 transition-transform duration-300 ${expanded ? 'rotate-90' : ''} ${
                                    isVocational ? 'text-purple-400' : 'text-emerald-400'
                                  }`}
                                />
                              </div>
                            </button>

                            {/* Classes/levels appear inside the expanded card and
                                continue into the existing class navigation. */}
                            <div
                              id={`ma-cat-body-${cat.id}`}
                              className={`grid transition-[grid-template-rows] duration-300 ease-in-out ${
                                expanded ? 'grid-rows-[1fr]' : 'grid-rows-[0fr] invisible'
                              }`}
                            >
                              <div className="overflow-hidden min-h-0">
                                <div className={`px-4 pb-4 border-t ${isVocational ? 'border-purple-100 bg-purple-50/20' : 'border-emerald-100 bg-emerald-50/20'}`}>
                                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-3">
                                    {catGroups.map((g) => (
                                      <button
                                        key={g.id}
                                        type="button"
                                        onClick={() => setMnav({ categoryId: cat.id, groupId: g.id, itemId: '' })}
                                        className={`text-left rounded-lg border p-2.5 shadow-sm transition hover:shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-green-500 ${
                                          isVocational ? 'border-purple-200 bg-white hover:bg-purple-50/40' : 'border-blue-200 bg-white hover:bg-emerald-50/40'
                                        }`}
                                      >
                                        <span className="flex items-center justify-between gap-1">
                                          <span className="font-bold text-sm text-gray-800">{g.name}</span>
                                          <span className="text-2xs text-gray-500 whitespace-nowrap">{countForGroupInCategory(cat.id, g)}</span>
                                        </span>
                                        <span className="block mt-1 text-2xs font-medium text-gray-500">
                                          {(isVocational
                                            ? eduPrograms.filter((p) => String(p.vocational_level_id) === String(g.id))
                                            : eduCombinations.filter((c) => String(c.secondary_class_id) === String(g.id))
                                          ).length} {isVocational
                                            ? `program${(eduPrograms.filter((p) => String(p.vocational_level_id) === String(g.id)).length === 1) ? '' : 's'}`
                                            : `combination${(eduCombinations.filter((c) => String(c.secondary_class_id) === String(g.id)).length === 1) ? '' : 's'}`}
                                        </span>
                                      </button>
                                    ))}
                                  </div>
                                  {catGroups.length === 0 && (
                                    <p className="text-xs text-gray-500 pt-3">
                                      No {isVocational ? 'levels' : 'classes'} configured yet. Add them in the Educational Structure manager above.
                                    </p>
                                  )}
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      })}

                      {unassignedStudents.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setMnav({ categoryId: '__UNASSIGNED__', groupId: '', itemId: '' })}
                          className="text-left rounded-xl border border-amber-300 bg-amber-50/60 p-4 shadow-sm transition hover:shadow-md hover:-translate-y-0.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="px-2 py-0.5 rounded-full text-2xs font-bold uppercase tracking-wide bg-amber-100 text-amber-700">Needs review</span>
                            <span className="text-xs text-gray-500">{countLabel(unassignedStudents.length, 'student')}</span>
                          </div>
                          <h4 className="mt-3 font-bold text-gray-800">Unclassified students</h4>
                          <p className="text-xs text-gray-500 mt-1">
                            Accounts without a valid category, class or level. Assign them so they appear under the right class.
                          </p>
                        </button>
                      )}
                    </div>
                    {eduCategories.length === 0 && (
                      <div className="mt-4">
                        <EmptyState message="No education categories are configured. Add them in the Educational Structure manager above." />
                      </div>
                    )}
                  </div>
                ) : !selectedGroup ? (
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                      <div>
                        <h3 className="font-bold text-gray-800">{selectedCategory.name}</h3>
                        <p className="text-xs text-gray-500">
                          {selectedCategory.pathway === 'VOCATIONAL'
                            ? 'Choose a level to see its programs and accounts.'
                            : 'Choose a class to see its combinations and accounts.'}
                        </p>
                      </div>
                      <BackButton onClick={() => setMnav({ categoryId: '', groupId: '', itemId: '' })} />
                    </div>
                    {groups.length === 0 ? (
                      <EmptyState message={`No ${selectedCategory.pathway === 'VOCATIONAL' ? 'levels' : 'classes'} configured under ${selectedCategory.name}.`} />
                    ) : (
                      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
                        {groups.map((g) => {
                          const itemCount = (selectedCategory.pathway === 'VOCATIONAL'
                            ? eduPrograms.filter((p) => String(p.vocational_level_id) === String(g.id))
                            : eduCombinations.filter((c) => String(c.secondary_class_id) === String(g.id))).length;
                          return (
                            <button
                              key={g.id}
                              type="button"
                              onClick={() => setMnav({ categoryId: selectedCategory.id, groupId: g.id, itemId: '' })}
                              className={`text-left rounded-xl border p-3 shadow-sm transition hover:shadow-md ${
                                selectedCategory.pathway === 'VOCATIONAL' ? 'border-purple-200 bg-purple-50/40' : 'border-blue-200 bg-blue-50/40'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-bold text-gray-800">{g.name}</span>
                                <span className="text-xs text-gray-500">{countLabel(countForGroup(g), 'student')}</span>
                              </div>
                              {g.description && <p className="text-xs text-gray-500 mt-0.5 truncate">{g.description}</p>}
                              <p className="mt-2 text-xs font-medium text-gray-600">
                                {itemCount} {selectedCategory.pathway === 'VOCATIONAL' ? `program${itemCount === 1 ? '' : 's'}` : `combination${itemCount === 1 ? '' : 's'}`}
                              </p>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                ) : (
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                      <div>
                        <h3 className="font-bold text-gray-800">{selectedGroup.name}</h3>
                        <p className="text-xs text-gray-500">
                          {selectedCategory.name} · {selectedGroup.name}
                          {selectedItem ? ` · ${selectedItem.name}` : ''}
                        </p>
                      </div>
                      <BackButton onClick={() => setMnav({ categoryId: selectedCategory.id, groupId: '', itemId: '' })} />
                    </div>

                    <div className="mb-4">
                      <p className="text-xs font-semibold uppercase tracking-wide text-gray-500 mb-2">
                        {selectedCategory.pathway === 'VOCATIONAL' ? 'Filter by program' : 'Filter by academic combination'}
                      </p>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => setMnav({ ...mnav, itemId: '' })}
                          className={`px-3 py-1.5 rounded-lg border text-xs font-semibold transition ${
                            !mnav.itemId ? 'border-[#3f6115] bg-[#3f6115] text-white' : 'border-gray-200 text-gray-600 bg-white hover:bg-gray-50'
                          }`}
                        >
                          All students
                          <span className={`ml-1 ${!mnav.itemId ? 'text-white/80' : 'text-gray-500'}`}>{countForGroup(selectedGroup)}</span>
                        </button>
                        {items.map((item) => (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => setMnav({ ...mnav, itemId: item.id })}
                            className={`px-3 py-1.5 rounded-lg border text-xs font-semibold transition ${
                              String(mnav.itemId) === String(item.id)
                                ? 'border-[#3f6115] bg-[#3f6115] text-white'
                                : 'border-gray-200 text-gray-600 bg-white hover:bg-gray-50'
                            }`}
                          >
                            {item.name}
                            <span className={`ml-1 ${String(mnav.itemId) === String(item.id) ? 'text-white/80' : 'text-gray-500'}`}>{countForItem(item)}</span>
                          </button>
                        ))}
                      </div>
                      {items.length === 0 && (
                        <p className="text-xs text-gray-500 mt-2">
                          No {selectedCategory.pathway === 'VOCATIONAL' ? 'programs' : 'combinations'} configured for {selectedGroup.name} yet. Accounts assigned to {selectedGroup.name} are listed below.
                        </p>
                      )}
                    </div>

                    {/* Bulk selection toolbar: transfer, promote or graduate */}
                    <div className="mb-3 rounded-xl border border-gray-200 bg-gray-50/60 px-3 py-2.5 flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold text-gray-700">
                        {selectedStudents.length === 0
                          ? '0 students selected'
                          : `${selectedStudents.length} student${selectedStudents.length === 1 ? '' : 's'} selected`}
                      </span>
                      {selectedStudents.length === 0 ? (
                        <span className="text-xs text-gray-500">
                          Tick the checkbox beside a student (or Select all) to prepare a transfer or graduation.
                        </span>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => setShowTransfer(true)}
                            className="px-3 py-1.5 bg-[#3f6115] text-white rounded-lg text-xs font-semibold hover:bg-green-700 transition"
                          >
                            Transfer / Promote Selected Students
                          </button>
                          {isFinalStage(selectedCategory?.pathway, selectedGroup?.name) && (
                            <button
                              type="button"
                              onClick={() => setShowGraduate(true)}
                              className="px-3 py-1.5 bg-white border border-amber-200 text-amber-700 rounded-lg text-xs font-semibold hover:bg-amber-50 transition"
                            >
                              <GraduationCap className="mr-1 inline h-4 w-4" strokeWidth={1.9} aria-hidden="true" />Graduate Selected
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setSelectedIds([])}
                            className="px-3 py-1.5 border border-gray-200 text-gray-500 rounded-lg text-xs font-medium hover:bg-gray-100 transition"
                          >
                            Clear selection
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                )}

                {(isUnassignedView || selectedGroup) && (
                  <div className="mt-2">{accountsTable}</div>
                )}
              </div>
            ) : (
              <div>
                <div className="mb-3">
                  <h3 className="font-bold text-gray-800">
                    {accountTab === 'ALL'
                      ? 'All accounts'
                      : `${accountTab.charAt(0)}${accountTab.slice(1).toLowerCase()} accounts`}
                  </h3>
                  <p className="text-xs text-gray-500">
                    Non-student accounts are managed separately from student class lists.
                  </p>
                </div>
                {accountsTable}
              </div>
            )}
          </div>
        </EducationManager>

        {/* Email & password login permission */}
        {sectionCard('Login Options', '', 'bg-gradient-to-r from-violet-50 to-purple-50', (
          <div className="flex items-start justify-between gap-4">
            <div>
              <h3 className="font-bold text-gray-800 flex items-center gap-2">Email &amp; Password login</h3>
              <p className="text-sm text-gray-500 mt-1 max-w-md">
                Members normally sign in by scanning their QR card. When QR scanning is not available, the manager can
                allow members to sign in with their email &amp; password instead.
              </p>
              <span className={`inline-block mt-3 px-3 py-1 rounded-full text-xs font-semibold ${
                allowEmailLogin ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-500'
              }`}>
                {allowEmailLogin ? 'Members CAN use email & password' : 'Members use QR scanning only'}
              </span>
            </div>
            <button
              type="button"
              onClick={toggleEmailLogin}
              disabled={savingLogin}
              className={`relative w-12 h-7 rounded-full transition shrink-0 disabled:opacity-50 ${
                allowEmailLogin ? 'bg-green-500' : 'bg-gray-300'
              }`}
              aria-label="Toggle email & password login"
            >
              <span className={`absolute top-0.5 w-6 h-6 rounded-full bg-white shadow transition-all ${allowEmailLogin ? 'left-[22px]' : 'left-0.5'}`}></span>
            </button>
          </div>
        ))}

        {/* Member breakdown */}
        <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
          <div className="relative px-5 py-4 bg-gradient-to-r from-green-50 to-emerald-50/60 border-b border-green-100">
            <div className="flex items-center gap-3">
              <div className="flex-1">
                <h2 className="font-bold text-gray-800">Member Breakdown</h2>
                <p className="text-xs text-gray-500">Who uses the library — by account type</p>
              </div>
              <span className="px-2.5 py-1 bg-white ring-1 ring-green-200 text-[#3f6115] rounded-full text-xs font-semibold">{statsMembers.length} members</span>
            </div>
          </div>
          <div className="table-wrap">
            <table className="w-full text-sm">
              <thead className="bg-gray-50">
                <tr>
                  <th className="text-left px-4 py-3 font-semibold text-gray-600">Account Type</th>
                  <th className="text-left px-4 py-3 font-semibold text-gray-600">Count</th>
                  <th className="text-left px-4 py-3 font-semibold text-gray-600">Share</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {breakdown.map((b) => (
                  <tr key={b.label} className="hover:bg-gray-50 transition">
                    <td className="px-4 py-3">
                      <span className={`inline-flex w-8 h-8 items-center justify-center rounded-lg border text-sm ${b.tile}`}> </span>
                      <span className="ml-2 font-medium">{b.label}</span>
                    </td>
                    <td className="px-4 py-3 font-semibold text-gray-800">{b.count}</td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        <div className="flex-1 max-w-[240px] h-2 rounded-full bg-gray-100 overflow-hidden">
                          <div className={`h-full rounded-full ${b.color}`} style={{ width: `${Math.round((b.count / totalMembers) * 100)}%` }}></div>
                        </div>
                        <span className="text-xs text-gray-500 whitespace-nowrap">{Math.round((b.count / totalMembers) * 100)}%</span>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <BulkTransferWizard
        open={showTransfer}
        onClose={() => setShowTransfer(false)}
        students={selectedStudents}
        sourceCategory={selectedCategory}
        sourceGroup={selectedGroup}
        sourceItem={selectedItem}
        categories={eduCategories}
        classes={eduClasses}
        combinations={eduCombinations}
        levels={eduLevels}
        programs={eduPrograms}
        onCompleted={handleTransferCompleted}
      />

      {/* Graduation confirm modal for S6 / Level 5 students */}
      <Modal open={showGraduate} onClose={() => { if (!graduating) setShowGraduate(false); }} title="Graduate selected students" size="md">
        <div className="space-y-4">
          <p className="text-sm text-gray-600">
            Graduate {selectedStudents.length} student{selectedStudents.length === 1 ? '' : 's'} who finished{' '}
            <span className="font-semibold text-gray-800">{selectedCategory?.name} · {selectedGroup?.name}</span>?
          </p>
          <ul className="text-sm text-gray-700 bg-gray-50 border border-gray-100 rounded-xl p-3 max-h-48 overflow-y-auto space-y-1">
            {selectedStudents.map((s) => (
              <li key={s.id} className="flex justify-between gap-2">
                <span>{s.first_name} {s.last_name}</span>
                <span className="font-mono text-xs text-gray-500">{s.customer_id}</span>
              </li>
            ))}
          </ul>
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            Graduated students leave the active class lists immediately and can no longer sign in. Their accounts,
            student IDs, education assignment and borrowing history are kept so their records stay available — nothing is deleted.
            You can find them later in All Accounts with the status filter set to Graduated, and restore them via Edit if ever needed.
          </div>
          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowGraduate(false)}
              disabled={graduating}
              className="px-4 py-2 border border-gray-200 text-gray-600 rounded-lg text-sm font-medium hover:bg-gray-50 transition disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleConfirmGraduate}
              disabled={graduating || selectedStudents.length === 0}
              className="px-4 py-2 bg-[#3f6115] text-white rounded-lg text-sm font-semibold hover:bg-green-700 transition disabled:opacity-50"
            >
              {graduating ? 'Graduating...' : 'Confirm Graduation'}
            </button>
          </div>
        </div>
      </Modal>

      <Modal open={showCreate} onClose={() => setShowCreate(false)} title="Create a new account" size="lg">
        <form onSubmit={handleCreateAccount} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">First name</label>
              <input
                type="text"
                value={createForm.first_name}
                onChange={(e) => setCreateForm({ ...createForm, first_name: e.target.value })}
                className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-green-500 focus:border-green-500"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">Last name</label>
              <input
                type="text"
                value={createForm.last_name}
                onChange={(e) => setCreateForm({ ...createForm, last_name: e.target.value })}
                className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-green-500 focus:border-green-500"
                required
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1">Email</label>
            <input
              type="email"
              value={createForm.email}
              onChange={(e) => setCreateForm({ ...createForm, email: e.target.value })}
              className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-green-500 focus:border-green-500"
              required
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1">Account type</label>
            <select
              value={createForm.role}
              onChange={(e) => setCreateForm({ ...createForm, role: e.target.value, class_name: e.target.value === 'STUDENT' ? createForm.class_name : '' })}
              className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-green-500 focus:border-green-500"
            >
              <option value="STUDENT">Student</option>
              <option value="TEACHER">Teacher</option>
              <option value="GUEST">Guest</option>
            </select>
          </div>
          {createForm.role === 'STUDENT' && (
            <EducationFields
              form={createForm}
              setForm={setCreateForm}
              categories={eduCategories}
              classes={eduClasses}
              combinations={eduCombinations}
              levels={eduLevels}
              programs={eduPrograms}
            />
          )}
          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1">Password *</label>
            <input
              type="password"
              autoComplete="new-password"
              value={createForm.password}
              onChange={(e) => setCreateForm({ ...createForm, password: e.target.value })}
              placeholder="Min 8 characters"
              pattern={STRONG_PASSWORD_RE.source}
              title="At least 8 characters"
              className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-green-500 focus:border-green-500"
              required
            />
          </div>
          <button
            type="submit"
            disabled={creating}
            className="w-full px-6 py-2.5 rounded-lg font-semibold text-white bg-[#3f6115] hover:bg-green-700 disabled:opacity-50 transition"
          >
            {creating ? 'Creating...' : ' Create Account'}
          </button>
        </form>
      </Modal>

      <Modal open={!!editUser} onClose={() => setEditUser(null)} title={`Edit account — ${editUser?.first_name || ''} ${editUser?.last_name || ''}`} size="lg">
        <form onSubmit={handleSaveEdit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">First name</label>
              <input
                type="text"
                value={editForm.first_name}
                onChange={(e) => setEditForm({ ...editForm, first_name: e.target.value })}
                className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-green-500 focus:border-green-500"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">Last name</label>
              <input
                type="text"
                value={editForm.last_name}
                onChange={(e) => setEditForm({ ...editForm, last_name: e.target.value })}
                className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-green-500 focus:border-green-500"
                required
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1">Email</label>
            <input
              type="email"
              value={editForm.email}
              onChange={(e) => setEditForm({ ...editForm, email: e.target.value })}
              className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-green-500 focus:border-green-500"
              required
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">Account type</label>
              <select
                value={editForm.role}
                onChange={(e) => setEditForm({ ...editForm, role: e.target.value, class_name: e.target.value === 'STUDENT' ? editForm.class_name : '' })}
                className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-green-500 focus:border-green-500"
              >
                <option value="STUDENT">Student</option>
                <option value="TEACHER">Teacher</option>
                <option value="GUEST">Guest</option>
              </select>
            </div>
            {editForm.role === 'STUDENT' && (
              <div className="sm:col-span-2">
                <EducationFields
                  form={editForm}
                  setForm={setEditForm}
                  categories={eduCategories}
                  classes={eduClasses}
                  combinations={eduCombinations}
                  levels={eduLevels}
                  programs={eduPrograms}
                />
              </div>
            )}
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">Status</label>
              <select
                value={editForm.status}
                onChange={(e) => setEditForm({ ...editForm, status: e.target.value })}
                className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-green-500 focus:border-green-500"
              >
                <option value="ACTIVE">Active</option>
                <option value="SUSPENDED">Suspended</option>
                <option value="BLOCKED">Blocked</option>
                <option value="GRADUATED">Graduated</option>
              </select>
            </div>
          </div>
          <button
            type="submit"
            disabled={savingEdit}
            className="w-full px-6 py-2.5 rounded-lg font-semibold text-white bg-[#3f6115] hover:bg-green-700 disabled:opacity-50 transition"
          >
            {savingEdit ? 'Saving...' : ' Save Changes'}
          </button>
        </form>
      </Modal>

      {resetUser && (
        <TemporaryPasswordResetModal
          account={resetUser}
          onClose={() => setResetUser(null)}
          onReset={(id, password) => userService.resetPassword(id, password)}
          onResetSuccess={refreshAccounts}
        />
      )}

      <Modal open={!!qrUser} onClose={() => setQrUser(null)} title={`QR cards — ${qrUser?.first_name || ''} ${qrUser?.last_name || ''} (${qrUser?.customer_id || ''})`} size="sm">
        <div className="space-y-4">
          <button
            type="button"
            onClick={handleRegenerate}
            disabled={regenerating}
            className="w-full px-4 py-2.5 rounded-lg font-semibold text-white bg-[#3f6115] hover:bg-green-700 disabled:opacity-50 text-sm transition"
          >
            {regenerating ? 'Generating new card...' : ' Issue a New Card'}
          </button>
          {qrLoading ? (
            <p className="text-sm text-gray-500 py-4 text-center">Loading cards...</p>
          ) : qrCards.length === 0 ? (
            <p className="text-sm text-gray-500 py-4 text-center">No QR cards on this account.</p>
          ) : (
            qrCards.map((c) => (
              <div key={c.id} className="bg-gray-50 border border-gray-200 rounded-xl p-4 flex flex-col sm:flex-row items-center gap-4">
                <img src={c.qr_code_url} alt="QR card" className="w-24 h-24 rounded-lg border border-gray-200 object-contain bg-white" />
                <div className="text-sm min-w-0 flex-1 text-center sm:text-left">
                  <div className="font-mono font-semibold text-gray-800">{c.card_number}</div>
                  <span className={`inline-block mt-1 ${statusBadge(c.status)}`}>{c.status}</span>
                </div>
              </div>
            ))
          )}
        </div>
      </Modal>
    </AdminLayout>
  );
};

export default AdminMembers;