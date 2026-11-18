import React, { useEffect, useMemo, useState } from 'react';
import AdminLayout from '../../components/layout/AdminLayout';
import Modal from '../../components/common/Modal';
import UserAvatar from '../../components/common/UserAvatar';
import EducationFields from '../../components/admin/EducationFields';
import PatronImportWizard from '../../components/admin/PatronImportWizard';
import BulkStudentsWizard from '../../components/admin/BulkStudentsWizard';
import { userService, educationService } from '../../services';
import { notifications as toast } from '../../utils/notifications';
import { Check, FileSpreadsheet, GraduationCap, IdCard, KeyRound, Plus, UserRound } from 'lucide-react';
import { useNotifications } from '../../context/NotificationContext';
import { BRAND } from '../../config/branding';
import { isAdminRole, isSuperAdmin } from '../../utils/userRoles';
import { useAuth } from '../../context/AuthContext';
import TemporaryPasswordResetModal from '../../components/admin/TemporaryPasswordResetModal';

const passwordStrengthError = (p) => {
  if (!p || p.length < 8) return 'Password must be at least 8 characters';
  return null;
};

const inputCls =
  'w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-green-500 focus:border-green-500';

const roleBadge = (role) => {
  const map = {
    LIBRARIAN: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    STUDENT: 'bg-blue-50 text-blue-700 border-blue-200',
    TEACHER: 'bg-purple-50 text-purple-700 border-purple-200',
    GUEST: 'bg-gray-50 text-gray-600 border-gray-200'
  };
  return `px-2 py-0.5 rounded-full text-2xs font-semibold border ${map[role] || 'bg-gray-50 text-gray-600 border-gray-200'}`;
};

const statusColors = {
  ACTIVE: 'bg-green-100 text-green-700',
  BLOCKED: 'bg-red-100 text-red-700',
  SUSPENDED: 'bg-amber-100 text-amber-700',
  GRADUATED: 'bg-gray-100 text-gray-600 border border-gray-200'
};

const emptyEduForm = {
  class_name: '',
  educational_category_id: '',
  secondary_class_id: '',
  academic_combination_id: '',
  vocational_level_id: '',
  vocational_program_id: ''
};

const emptyCreateForm = {
  first_name: '',
  last_name: '',
  email: '',
  phone: '',
  password: '',
  role: '',
  ...emptyEduForm
};

const accountTypeOptions = [
  {
    role: 'STUDENT',
    label: 'Student',
    icon: GraduationCap,
    description: 'Create a student account with an education category, class or level, and program.'
  },
  {
    role: 'TEACHER',
    label: 'Teacher',
    icon: UserRound,
    description: 'Create a teacher account with teacher contact details and library access.'
  },
  {
    role: 'GUEST',
    label: 'Guest',
    icon: IdCard,
    description: 'Create a guest account for visitors who need library access.'
  }
];

const createStepMeta = [
  { number: 1, label: 'Account Type' },
  { number: 2, label: 'Account Information' },
  { number: 3, label: 'Review' },
  { number: 4, label: 'Complete' }
];

const accountRoleLabel = (role) => (
  role === 'STUDENT' ? 'Student' : role === 'TEACHER' ? 'Teacher' : role === 'GUEST' ? 'Guest' : 'Account'
);

const ReviewRow = ({ label, value }) => (
  <div className="flex items-start justify-between gap-4 py-1.5 border-b border-gray-100 last:border-0">
    <span className="text-xs font-semibold uppercase tracking-wide text-gray-500">{label}</span>
    <span className="text-sm text-gray-800 text-right break-words">{value || '—'}</span>
  </div>
);

// Flat-view description of a student's education (used for non-student-role
// views and for the "All accounts" table).
const educationSummary = (u) => {
  if (u.role !== 'STUDENT') return null;
  if (u.educational_pathway === 'SECONDARY' || u.secondary_class_name) {
    const parts = [u.secondary_class_name, u.academic_combination_name].filter(Boolean);
    return { pathway: 'Secondary', detail: parts.join(' · ') || 'Not assigned' };
  }
  if (u.educational_pathway === 'VOCATIONAL' || u.vocational_level_name) {
    const parts = [u.vocational_level_name, u.vocational_program_name].filter(Boolean);
    return { pathway: 'Technical & Vocational', detail: parts.join(' · ') || 'Not assigned' };
  }
  const legacyClass = (u.class_name || '').trim();
  if (/^S[1-6]$/i.test(legacyClass)) return { pathway: 'Secondary', detail: legacyClass.toUpperCase() };
  return { pathway: 'Not assigned', detail: legacyClass || '—' };
};

// A student needs administrator review when we cannot place them under a
// category/class (or level) from their saved record.
const needsReview = (u) => {
  if (u.role !== 'STUDENT') return false;
  if (!u.educational_category_id) return true;
  if (u.educational_pathway === 'SECONDARY' && !u.secondary_class_id) return true;
  if (u.educational_pathway === 'VOCATIONAL' && !u.vocational_level_id) return true;
  return false;
};

const EmptyState = ({ message }) => (
  <div className="text-center py-10 px-4 bg-gray-50 border border-dashed border-gray-200 rounded-xl">
    <p className="text-sm text-gray-500">{message}</p>
  </div>
);

const BackButton = ({ onClick }) => (
  <button
    type="button"
    onClick={onClick}
    className="px-3 py-1.5 border border-gray-200 text-gray-600 rounded-lg text-xs font-medium hover:bg-gray-50 transition"
  >
    &larr; Back
  </button>
);

const StatusPill = ({ status }) => (
  <span className={`px-2 py-0.5 rounded-full text-2xs font-semibold ${statusColors[status] || statusColors.ACTIVE}`}>
    {status || 'ACTIVE'}
  </span>
);

const StudentTable = ({ students, actionButtons, showCategory = false, showOwner = false }) => (
  <div className="overflow-x-auto">
    <table className="w-full text-sm">
      <thead>
        <tr className="border-b border-gray-200 text-left text-xs uppercase tracking-wide text-gray-500">
          <th className="px-3 py-2.5 font-semibold">Student</th>
          <th className="px-3 py-2.5 font-semibold">Contact</th>
          {showOwner && <th className="px-3 py-2.5 font-semibold">Owner</th>}
          <th className="px-3 py-2.5 font-semibold">Class / Level</th>
          <th className="px-3 py-2.5 font-semibold">Combination / Program</th>
          <th className="px-3 py-2.5 font-semibold">Status</th>
          <th className="px-3 py-2.5 font-semibold">Borrowing</th>
          <th className="px-3 py-2.5 font-semibold text-right">Actions</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-gray-100">
        {students.map((u) => {
          const cls = u.secondary_class_name || u.vocational_level_name || u.class_name || '—';
          const item = u.academic_combination_name || u.vocational_program_name || '—';
          return (
            <tr key={u.id} className="hover:bg-gray-50/70">
              <td className="px-3 py-2.5">
                <div className="flex items-center gap-2 min-w-0">
                  <UserAvatar user={u} size="sm" />
                  <div className="min-w-0">
                    <p className="font-medium text-gray-800 truncate">{u.first_name} {u.last_name}</p>
                    <p className="text-xs text-gray-500">{u.customer_id}</p>
                  </div>
                </div>
              </td>
              <td className="px-3 py-2.5">
                <p className="text-gray-600 truncate max-w-[200px]">{u.email || '—'}</p>
                <p className="text-xs text-gray-500">{u.phone || '—'}</p>
              </td>
              {showOwner && (
                <td className="px-3 py-2.5 text-gray-600 text-xs">
                  {u.owner_admin_name || (u.owner_admin_id ? `Former admin #${u.owner_admin_id}` : 'Unassigned historical record')}
                </td>
              )}
              <td className="px-3 py-2.5">
                <p className="text-gray-700">{cls}</p>
                {showCategory && (
                  <p className="text-xs text-gray-500">{u.educational_category_name || 'Unclassified'}</p>
                )}
              </td>
              <td className="px-3 py-2.5 text-gray-600">{item}</td>
              <td className="px-3 py-2.5"><StatusPill status={u.status} /></td>
              <td className="px-3 py-2.5 text-gray-600 text-xs">
                {u.active_borrowings ? `${u.active_borrowings} active` : 'None'}
              </td>
              <td className="px-3 py-2.5">{actionButtons(u)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  </div>
);

const FlatTable = ({ users, actionButtons, showOwner = false }) => (
  <div className="overflow-x-auto">
    <table className="w-full text-sm">
      <thead>
        <tr className="border-b border-gray-200 text-left text-xs uppercase tracking-wide text-gray-500">
          <th className="px-3 py-2.5 font-semibold">Member</th>
          <th className="px-3 py-2.5 font-semibold">Contact</th>
          {showOwner && <th className="px-3 py-2.5 font-semibold">Owner</th>}
          <th className="px-3 py-2.5 font-semibold">Account Type</th>
          <th className="px-3 py-2.5 font-semibold">Education</th>
          <th className="px-3 py-2.5 font-semibold">Status</th>
          <th className="px-3 py-2.5 font-semibold">Borrowing</th>
          <th className="px-3 py-2.5 font-semibold text-right">Actions</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-gray-100">
        {users.map((u) => {
          const edu = educationSummary(u);
          return (
            <tr key={u.id} className="hover:bg-gray-50/70">
              <td className="px-3 py-2.5">
                <div className="flex items-center gap-2 min-w-0">
                  <UserAvatar user={u} size="sm" />
                  <div className="min-w-0">
                    <p className="font-medium text-gray-800 truncate">{u.first_name} {u.last_name}</p>
                    <p className="text-xs text-gray-500">{u.customer_id}</p>
                  </div>
                </div>
              </td>
              <td className="px-3 py-2.5">
                <p className="text-gray-600 truncate max-w-[200px]">{u.email || '—'}</p>
                <p className="text-xs text-gray-500">{u.phone || '—'}</p>
              </td>
              {showOwner && (
                <td className="px-3 py-2.5 text-gray-600 text-xs">
                  {u.owner_admin_name || (u.owner_admin_id ? `Former admin #${u.owner_admin_id}` : 'Unassigned historical record')}
                </td>
              )}
              <td className="px-3 py-2.5"><span className={roleBadge(u.role)}>{u.role}</span></td>
              <td className="px-3 py-2.5">
                {edu ? (
                  <>
                    <p className="text-gray-700">{edu.pathway}</p>
                    <p className="text-xs text-gray-500">{edu.detail}</p>
                  </>
                ) : (
                  <span className="text-gray-300">—</span>
                )}
              </td>
              <td className="px-3 py-2.5"><StatusPill status={u.status} /></td>
              <td className="px-3 py-2.5 text-gray-600 text-xs">
                {u.active_borrowings ? `${u.active_borrowings} active` : 'None'}
              </td>
              <td className="px-3 py-2.5">{actionButtons(u)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
    {users.length === 0 && (
      <p className="text-center py-8 text-sm text-gray-500">No accounts match your filters.</p>
    )}
  </div>
);

const AdminUsers = () => {
  const { confirm } = useNotifications();
  const { user } = useAuth();
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [roleTab, setRoleTab] = useState('STUDENT');
  const [statusFilter, setStatusFilter] = useState('');
  // Education navigation: category -> class/level -> combination/program.
  const [nav, setNav] = useState({ categoryId: '', groupId: '', itemId: '' });
  const [showCreate, setShowCreate] = useState(false);
  const [showPatronImport, setShowPatronImport] = useState(false);
  const [showBulkStudents, setShowBulkStudents] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createStep, setCreateStep] = useState(1);
  const [createErrors, setCreateErrors] = useState({});
  const [createError, setCreateError] = useState('');
  const [createdAccount, setCreatedAccount] = useState(null);
  const [detailUser, setDetailUser] = useState(null);
  const [createForm, setCreateForm] = useState({ ...emptyCreateForm });
  const [editUser, setEditUser] = useState(null);
  const [editForm, setEditForm] = useState({
    first_name: '', last_name: '', email: '', phone: '', role: 'STUDENT', status: 'ACTIVE',
    physical_card_no: '', ...emptyEduForm
  });
  const [savingEdit, setSavingEdit] = useState(false);
  const [regeneratingQR, setRegeneratingQR] = useState(null);
  const [passwordResetUser, setPasswordResetUser] = useState(null);

  const [eduCategories, setEduCategories] = useState([]);
  const [eduClasses, setEduClasses] = useState([]);
  const [eduCombinations, setEduCombinations] = useState([]);
  const [eduLevels, setEduLevels] = useState([]);
  const [eduPrograms, setEduPrograms] = useState([]);

  const loadUsers = async () => {
    setLoading(true);
    try {
      const res = await userService.list({ limit: 500 });
      setUsers((res.data.data || []).filter((record) => !isAdminRole(record.role, record.is_admin)));
    } catch (err) {
      toast.error('Failed to load users');
    } finally {
      setLoading(false);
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
    loadUsers();
    loadEducation();
  }, []);

  const matchesFilters = (u) => {
    if (statusFilter && (u.status || 'ACTIVE') !== statusFilter) return false;
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return [
      u.first_name, u.last_name, u.email, u.phone, u.customer_id, u.class_name,
      u.educational_category_name, u.secondary_class_name, u.academic_combination_name,
      u.vocational_level_name, u.vocational_program_name
    ].filter(Boolean).join(' ').toLowerCase().includes(q);
  };

  // Graduated students keep their record but no longer appear in the active
  // class lists, category counts or the Students tab — they remain reachable
  // through the All Accounts tab or the "Graduated" status filter.
  const students = useMemo(
    () => users.filter((u) => u.role === 'STUDENT' && u.status !== 'GRADUATED'),
    [users]
  );

  const counts = useMemo(() => ({
    ALL: users.length,
    STUDENT: students.length,
    TEACHER: users.filter((u) => u.role === 'TEACHER').length,
    GUEST: users.filter((u) => u.role === 'GUEST').length
  }), [users, students]);

  const isReviewView = nav.categoryId === '__REVIEW__';
  const selectedCategory = eduCategories.find((c) => String(c.id) === String(nav.categoryId));
  const groupSource = selectedCategory?.pathway === 'VOCATIONAL' ? eduLevels : eduClasses;
  const groups = selectedCategory
    ? groupSource.filter((g) => String(g.educational_category_id) === String(selectedCategory.id))
    : [];
  const selectedGroup = groups.find((g) => String(g.id) === String(nav.groupId));
  const items = selectedGroup
    ? (selectedCategory.pathway === 'VOCATIONAL'
      ? eduPrograms.filter((p) => String(p.vocational_level_id) === String(selectedGroup.id))
      : eduCombinations.filter((c) => String(c.secondary_class_id) === String(selectedGroup.id)))
    : [];
  const selectedItem = items.find((i) => String(i.id) === String(nav.itemId));

  const reviewStudents = useMemo(
    () => students.filter(needsReview).filter(matchesFilters),
    [students, search, statusFilter]
  );
  const groupStudents = useMemo(() => {
    if (!selectedGroup) return [];
    const isVocational = selectedCategory?.pathway === 'VOCATIONAL';
    return students
      .filter((u) => (isVocational
        ? String(u.vocational_level_id) === String(selectedGroup.id)
        : String(u.secondary_class_id) === String(selectedGroup.id)))
      .filter((u) => (nav.itemId
        ? (isVocational
          ? String(u.vocational_program_id) === String(nav.itemId)
          : String(u.academic_combination_id) === String(nav.itemId))
        : true))
      .filter(matchesFilters);
  }, [students, selectedCategory, selectedGroup, nav.itemId, search, statusFilter]);

  const flatUsers = useMemo(() => users
    .filter((u) => (roleTab === 'ALL' ? true : u.role === roleTab))
    .filter(matchesFilters), [users, roleTab, search, statusFilter]);

  const countForCategory = (id) => students.filter((u) => String(u.educational_category_id) === String(id)).length;
  const countForGroup = (g) => students.filter((u) => (
    selectedCategory?.pathway === 'VOCATIONAL'
      ? String(u.vocational_level_id) === String(g.id)
      : String(u.secondary_class_id) === String(g.id)
  )).length;
  const countForItem = (item) => students.filter((u) => (
    selectedCategory?.pathway === 'VOCATIONAL'
      ? String(u.vocational_program_id) === String(item.id)
      : String(u.academic_combination_id) === String(item.id)
  )).length;
  const reviewCount = students.filter(needsReview).length;

  const resetNav = () => setNav({ categoryId: '', groupId: '', itemId: '' });

  const updateCreateForm = (patch) => {
    setCreateForm((prev) => ({ ...prev, ...patch }));
    setCreateErrors((prev) => {
      const next = { ...prev };
      Object.keys(patch).forEach((key) => delete next[key]);
      return next;
    });
    setCreateError('');
  };

  const selectAccountType = (role) => {
    if (role === createForm.role) return;
    setCreateForm((prev) => ({ ...prev, role, ...emptyEduForm }));
    setCreateErrors({});
    setCreateError('');
  };

  const openCreateUser = () => {
    setCreateForm({ ...emptyCreateForm });
    setCreateStep(1);
    setCreateErrors({});
    setCreateError('');
    setCreatedAccount(null);
    setShowCreate(true);
  };

  const closeCreateUser = () => {
    if (creating) return;
    setShowCreate(false);
    setCreateStep(1);
    setCreateErrors({});
    setCreateError('');
    setCreatedAccount(null);
  };

  const resetCreateWizard = () => {
    setCreateForm({ ...emptyCreateForm });
    setCreateStep(1);
    setCreateErrors({});
    setCreateError('');
    setCreatedAccount(null);
  };

  const createTypeError = () => (
    ['STUDENT', 'TEACHER', 'GUEST'].includes(createForm.role)
      ? ''
      : 'Select an account type to continue.'
  );

  const validateCreateInfo = () => {
    const errs = {};
    if (!createForm.first_name.trim()) errs.first_name = 'First name is required.';
    if (!createForm.last_name.trim()) errs.last_name = 'Last name is required.';
    const email = createForm.email.trim();
    if (!email) errs.email = 'Email is required.';
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errs.email = 'Enter a valid email address.';
    const pwError = passwordStrengthError(createForm.password);
    if (pwError) errs.password = pwError;

    if (createForm.role === 'STUDENT') {
      if (!createForm.educational_category_id) {
        errs.educational_category_id = 'Select an educational pathway.';
      } else {
        const category = eduCategories.find(
          (c) => String(c.id) === String(createForm.educational_category_id)
        );
        if (!category) {
          errs.educational_category_id = 'Select a valid educational pathway.';
        } else if (category.pathway === 'SECONDARY') {
          if (!createForm.secondary_class_id) {
            errs.secondary_class_id = 'Select a class.';
          } else {
            const classCombos = eduCombinations.filter(
              (c) => String(c.secondary_class_id) === String(createForm.secondary_class_id)
            );
            if (classCombos.length > 0 && !createForm.academic_combination_id) {
              errs.academic_combination_id = 'Select an academic combination.';
            }
          }
        } else if (category.pathway === 'VOCATIONAL') {
          if (!createForm.vocational_level_id) {
            errs.vocational_level_id = 'Select a vocational level.';
          } else {
            const levelPrograms = eduPrograms.filter(
              (p) => String(p.vocational_level_id) === String(createForm.vocational_level_id)
            );
            if (levelPrograms.length > 0 && !createForm.vocational_program_id) {
              errs.vocational_program_id = 'Select a program.';
            }
          }
        }
      }
    }
    return errs;
  };

  const goToCreateInfo = () => {
    const typeError = createTypeError();
    if (typeError) {
      setCreateErrors({ role: typeError });
      return;
    }
    setCreateErrors({});
    setCreateError('');
    setCreateStep(2);
  };

  const goToCreateReview = () => {
    const errs = validateCreateInfo();
    if (Object.keys(errs).length > 0) {
      setCreateErrors(errs);
      return;
    }
    setCreateErrors({});
    setCreateError('');
    setCreateStep(3);
  };

  const submitCreate = async () => {
    const typeError = createTypeError();
    const infoErrors = validateCreateInfo();
    if (typeError || Object.keys(infoErrors).length > 0) {
      setCreateErrors({ ...(typeError ? { role: typeError } : {}), ...infoErrors });
      setCreateStep(typeError ? 1 : 2);
      return;
    }

    setCreating(true);
    setCreateError('');
    const role = createForm.role;
    const selectedCategory = eduCategories.find(
      (c) => String(c.id) === String(createForm.educational_category_id)
    );
    const selectedGroup = selectedCategory?.pathway === 'VOCATIONAL'
      ? eduLevels.find((l) => String(l.id) === String(createForm.vocational_level_id))
      : eduClasses.find((c) => String(c.id) === String(createForm.secondary_class_id));
    const selectedItem = selectedCategory?.pathway === 'VOCATIONAL'
      ? eduPrograms.find((p) => String(p.id) === String(createForm.vocational_program_id))
      : eduCombinations.find((c) => String(c.id) === String(createForm.academic_combination_id));

    try {
      const res = await userService.create({
        first_name: createForm.first_name.trim(),
        last_name: createForm.last_name.trim(),
        email: createForm.email.trim(),
        phone: createForm.phone.trim() || null,
        password: createForm.password,
        role,
        require_education: role === 'STUDENT',
        class_name: role === 'STUDENT' ? (createForm.class_name || null) : null,
        educational_category_id: role === 'STUDENT' ? (createForm.educational_category_id || null) : null,
        secondary_class_id: role === 'STUDENT' ? (createForm.secondary_class_id || null) : null,
        academic_combination_id: role === 'STUDENT' ? (createForm.academic_combination_id || null) : null,
        vocational_level_id: role === 'STUDENT' ? (createForm.vocational_level_id || null) : null,
        vocational_program_id: role === 'STUDENT' ? (createForm.vocational_program_id || null) : null
      });

      setCreatedAccount({
        role,
        first_name: createForm.first_name.trim(),
        last_name: createForm.last_name.trim(),
        email: createForm.email.trim(),
        customer_id: res.data?.user?.customer_id || '',
        card_number: res.data?.user?.card_number || '',
        education: role === 'STUDENT' ? {
          pathway: selectedCategory?.pathway || '',
          category: selectedCategory?.name || '',
          group: selectedGroup?.name || '',
          item: selectedItem?.name || ''
        } : null
      });
      toast.success(res.data?.message || 'Account created successfully');
      setCreateStep(4);
      loadUsers();
    } catch (err) {
      const message = err.response?.data?.message || 'Failed to create account';
      setCreateError(message);
      toast.error(message);
    } finally {
      setCreating(false);
    }
  };

  const loadDetail = async (id) => {
    try {
      const res = await userService.get(id);
      setDetailUser(res.data);
    } catch (err) {
      toast.error('Failed to load user details');
    }
  };

  const handleBlock = async (u) => {
    const next = u.status === 'BLOCKED' ? 'ACTIVE' : 'BLOCKED';
    try {
      await userService.block(u.id, {
        status: next,
        reason: next === 'BLOCKED' ? 'Blocked by the library manager' : null
      });
      toast.success(`User ${next === 'BLOCKED' ? 'blocked' : 'activated'}`);
      loadUsers();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Operation failed');
    }
  };

  const handleDeleteUser = async (u) => {
    if (!(await confirm({
      title: 'Permanently delete user?',
      message: `Delete ${u.first_name} ${u.last_name}? Their cards, borrowings and fines will be removed. This cannot be undone.`,
      confirmText: 'Delete user',
      tone: 'destructive'
    }))) return;
    try {
      await userService.remove(u.id);
      toast.success('User deleted permanently');
      loadUsers();
      if (detailUser?.user?.id === u.id) setDetailUser(null);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to delete user');
    }
  };

  const handleRegenerateQR = async (userId) => {
    if (!(await confirm({
      title: 'Regenerate QR card?',
      message: 'Generate a new QR card? The old card will stop working.',
      confirmText: 'Regenerate card',
      tone: 'warning'
    }))) return;
    setRegeneratingQR(userId);
    try {
      await userService.regenerateQR(userId);
      toast.success('QR card regenerated');
      loadDetail(userId);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to regenerate QR card');
    } finally {
      setRegeneratingQR(null);
    }
  };

  const openEdit = (u) => {
    setEditForm({
      first_name: u.first_name || '',
      last_name: u.last_name || '',
      email: u.email || '',
      phone: u.phone || '',
      role: u.role || 'STUDENT',
      status: u.status || 'ACTIVE',
      physical_card_no: u.physical_card_no || '',
      class_name: u.class_name || '',
      educational_category_id: u.educational_category_id || '',
      secondary_class_id: u.secondary_class_id || '',
      academic_combination_id: u.academic_combination_id || '',
      vocational_level_id: u.vocational_level_id || '',
      vocational_program_id: u.vocational_program_id || ''
    });
    setEditUser(u);
    setTempPassword('');
  };

  const handleSaveEdit = async (e) => {
    e.preventDefault();
    setSavingEdit(true);
    try {
      await userService.update(editUser.id, {
        ...editForm,
        class_name: editForm.role === 'STUDENT' ? (editForm.class_name || null) : null,
        educational_category_id: editForm.role === 'STUDENT' ? (editForm.educational_category_id || null) : null,
        secondary_class_id: editForm.role === 'STUDENT' ? (editForm.secondary_class_id || null) : null,
        academic_combination_id: editForm.role === 'STUDENT' ? (editForm.academic_combination_id || null) : null,
        vocational_level_id: editForm.role === 'STUDENT' ? (editForm.vocational_level_id || null) : null,
        vocational_program_id: editForm.role === 'STUDENT' ? (editForm.vocational_program_id || null) : null
      });
      toast.success('User updated successfully');
      setEditUser(null);
      loadUsers();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to update user');
    } finally {
      setSavingEdit(false);
    }
  };

  const handlePrintUser = (u) => {
    const name = `${u.first_name || ''} ${u.last_name || ''}`.trim();
    const esc = (v) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const edu = educationSummary(u);
    const rows = [
      ['Member ID', u.customer_id],
      ['Name', name],
      ['Email', u.email],
      ['Phone', u.phone],
      ['Account type', u.role],
      ['Education', edu ? `${edu.pathway} — ${edu.detail}` : '—'],
      ['Status', u.status],
      ['Registered', u.created_at ? new Date(u.created_at).toLocaleDateString() : '']
    ];
    const body = rows.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join('');
    const w = window.open('', '_blank');
    if (!w) return toast.error('Allow pop-ups to print this member');
    w.document.write(`
      <html><head><title>${esc(name)} - Member Record</title>
      <style>
        body { font-family: system-ui, sans-serif; color:#1f2937; margin:32px; }
        h1 { font-size:20px; margin:0 0 2px; }
        p.sub { color:#6b7280; margin:0 0 20px; font-size:13px; }
        table { border-collapse:collapse; width:100%; max-width:520px; }
        th { text-align:left; width:150px; padding:8px 10px; background:#f3f4f6;
             border:1px solid #e5e7eb; font-size:12px; text-transform:uppercase; color:#4b5563; }
        td { padding:8px 10px; border:1px solid #e5e7eb; font-size:14px; }
      </style></head>
      <body>
        <h1>${esc(name)}</h1>
        <p class="sub">${esc(BRAND.name)} - Member Record</p>
        <table>${body}</table>
      </body></html>
    `);
    w.document.close();
    w.focus();
    w.print();
  };

  const actionButtons = (u) => (
    <div className="flex justify-end flex-wrap gap-1.5">
      <button onClick={() => loadDetail(u.id)} className="px-2.5 py-1 border border-gray-200 text-gray-600 rounded-lg text-xs font-medium hover:bg-gray-50 transition">View</button>
      <button onClick={() => openEdit(u)} className="px-2.5 py-1 border border-gray-200 text-gray-600 rounded-lg text-xs font-medium hover:bg-gray-50 transition">Edit</button>
      {isSuperAdmin(user) && u.status !== 'DELETED' && (
        <button
          type="button"
          onClick={() => setPasswordResetUser(u)}
          disabled={u.status === 'DELETED'}
          title="Reset password"
          aria-label={`Reset password for ${u.first_name} ${u.last_name}`}
          className="inline-flex items-center gap-1 px-2.5 py-1 border border-gray-200 text-gray-600 rounded-lg text-xs font-medium hover:bg-gray-50 transition disabled:opacity-50"
        >
          <KeyRound className="h-3.5 w-3.5" aria-hidden="true" /> Reset Password
        </button>
      )}
      <button onClick={() => handlePrintUser(u)} className="px-2.5 py-1 border border-gray-200 text-gray-600 rounded-lg text-xs font-medium hover:bg-gray-50 transition">Print</button>
      {!isAdminRole(u.role, u.is_admin) && (
        <button
          onClick={() => handleBlock(u)}
          className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition ${
            u.status === 'BLOCKED' ? 'bg-green-100 text-green-700 hover:bg-green-200' : 'bg-red-100 text-red-700 hover:bg-red-200'
          }`}
        >
          {u.status === 'BLOCKED' ? 'Unblock' : 'Block'}
        </button>
      )}
      <button onClick={() => handleDeleteUser(u)} className="px-2.5 py-1 border border-red-200 text-red-500 rounded-lg text-xs font-medium hover:bg-red-50 transition">Delete</button>
    </div>
  );

  const createCategory = eduCategories.find(
    (c) => String(c.id) === String(createForm.educational_category_id)
  );
  const createGroup = createCategory?.pathway === 'VOCATIONAL'
    ? eduLevels.find((l) => String(l.id) === String(createForm.vocational_level_id))
    : eduClasses.find((c) => String(c.id) === String(createForm.secondary_class_id));
  const createItem = createCategory?.pathway === 'VOCATIONAL'
    ? eduPrograms.find((p) => String(p.id) === String(createForm.vocational_program_id))
    : eduCombinations.find((c) => String(c.id) === String(createForm.academic_combination_id));
  const createEducationError =
    createErrors.educational_category_id ||
    createErrors.secondary_class_id ||
    createErrors.academic_combination_id ||
    createErrors.vocational_level_id ||
    createErrors.vocational_program_id;

  const statCards = [
    { label: 'Total Patrons', value: counts.ALL, tone: 'bg-green-50 border-green-200 text-[#3f6115]', key: 'ALL' },
    { label: 'Students', value: counts.STUDENT, tone: 'bg-blue-50 border-blue-200 text-blue-600', key: 'STUDENT' },
    { label: 'Teachers', value: counts.TEACHER, tone: 'bg-purple-50 border-purple-200 text-purple-600', key: 'TEACHER' },
    { label: 'Guests', value: counts.GUEST, tone: 'bg-gray-50 border-gray-200 text-gray-600', key: 'GUEST' }
  ];

  const tabs = [
    { key: 'STUDENT', label: 'Students' },
    { key: 'TEACHER', label: 'Teachers' },
    { key: 'GUEST', label: 'Guests' },
    { key: 'ALL', label: 'All accounts' }
  ];

  return (
    <AdminLayout>
      <div className="flex flex-wrap justify-between items-center mb-6 gap-3">
        <div>
          <h1 className="text-3xl sm:text-4xl font-bold text-[#3f6115]">Patron</h1>
          <p className="text-gray-500 text-base mt-1">Manage student, teacher and guest patron accounts</p>
        </div>
        <div className="flex flex-col sm:flex-row gap-2">
          <button
            onClick={openCreateUser}
            className="px-5 py-2.5 bg-[#3f6115] text-white rounded-lg hover:bg-green-700 shadow font-semibold transition"
          >
            <Plus className="mr-1 inline h-4 w-4" aria-hidden="true" /> Add New User
          </button>
          <button
            onClick={() => setShowBulkStudents(true)}
            className="px-5 py-2.5 bg-white border border-[#3f6115] text-[#3f6115] rounded-lg hover:bg-gray-50 shadow font-semibold transition"
          >
            <GraduationCap className="mr-1 inline h-4 w-4" aria-hidden="true" /> Add New Group of Students
          </button>
          <button
            onClick={() => setShowPatronImport(true)}
            className="px-5 py-2.5 bg-white border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50 shadow font-semibold transition"
          >
            <FileSpreadsheet className="mr-1 inline h-4 w-4" aria-hidden="true" /> Import
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-6">
        {statCards.map((c) => (
          <button
            key={c.label}
            type="button"
            onClick={() => { setRoleTab(c.key); resetNav(); }}
            className={`${c.tone} rounded-xl border p-4 text-left shadow-sm transition hover:shadow-md ${
              roleTab === c.key ? 'ring-2 ring-[#3f6115] ring-offset-1' : ''
            }`}
          >
            <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">{c.label}</p>
            <p className={`text-2xl font-bold ${c.tone.split(' ').pop()}`}>{c.value}</p>
          </button>
        ))}
      </div>

      <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
        <div className="px-4 pt-3 border-b border-gray-100 flex flex-wrap gap-1.5">
          {tabs.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => { setRoleTab(t.key); resetNav(); }}
              className={`px-3 py-1.5 rounded-t-lg text-xs font-semibold border-b-2 transition ${
                roleTab === t.key
                  ? 'border-[#3f6115] text-[#3f6115] bg-green-50/60'
                  : 'border-transparent text-gray-500 hover:text-gray-700'
              }`}
            >
              {t.label}
              <span className="ml-1.5 text-2xs text-gray-500">{counts[t.key]}</span>
            </button>
          ))}
        </div>

        <div className="flex flex-col lg:flex-row gap-2 px-4 py-3 bg-gray-50/60 border-b border-gray-100">
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name, email, phone, customer ID, class, level or program..."
            className="flex-1 px-3 py-2 border border-gray-200 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-green-500 focus:border-green-500"
          />
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-3 py-2 border border-gray-200 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-green-500 focus:border-green-500"
          >
            <option value="">All Status</option>
            <option value="ACTIVE">Active</option>
            <option value="BLOCKED">Blocked</option>
            <option value="SUSPENDED">Suspended</option>
            <option value="GRADUATED">Graduated</option>
          </select>
        </div>

        <div className="p-4 sm:p-5">
          {loading ? (
            <p className="text-center py-12 text-gray-500">Loading patrons...</p>
          ) : roleTab !== 'STUDENT' ? (
            <FlatTable users={flatUsers} actionButtons={actionButtons} showOwner={isSuperAdmin(user)} />
          ) : (
            <div>
              {/* Breadcrumb — always shows where the administrator is. */}
              <nav className="flex items-center flex-wrap gap-1.5 text-xs mb-4">
                <button type="button" onClick={resetNav} className="font-semibold text-[#3f6115] hover:underline">Students</button>
                {isReviewView && (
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
                      onClick={() => setNav({ categoryId: selectedCategory.id, groupId: '', itemId: '' })}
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
                      onClick={() => setNav({ categoryId: selectedCategory.id, groupId: selectedGroup.id, itemId: '' })}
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

              {isReviewView ? (
                <div>
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <div>
                      <h2 className="font-bold text-gray-800">Students needing review</h2>
                      <p className="text-xs text-gray-500">These accounts have no valid education category or class. Use Edit to complete their assignment.</p>
                    </div>
                    <span className="px-2.5 py-1 rounded-full bg-amber-100 text-amber-800 text-xs font-semibold">{reviewStudents.length}</span>
                  </div>
                  {reviewStudents.length === 0 ? (
                    <EmptyState message="Every student has a valid education assignment." />
                  ) : (
                    <StudentTable students={reviewStudents} actionButtons={actionButtons} showCategory showOwner={isSuperAdmin(user)} />
                  )}
                </div>
              ) : !selectedCategory ? (
                <div>
                  <h2 className="font-bold text-gray-800 mb-1">Education categories</h2>
                  <p className="text-xs text-gray-500 mb-4">Choose a category to browse its classes, levels, programs and students.</p>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {eduCategories.map((cat) => {
                      const isVocational = cat.pathway === 'VOCATIONAL';
                      const catGroups = (isVocational ? eduLevels : eduClasses)
                        .filter((g) => String(g.educational_category_id) === String(cat.id));
                      return (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() => setNav({ categoryId: cat.id, groupId: '', itemId: '' })}
                          className={`text-left rounded-xl border p-4 shadow-sm transition hover:shadow-md hover:-translate-y-0.5 ${
                            isVocational ? 'border-purple-200 bg-purple-50/40' : 'border-emerald-200 bg-emerald-50/40'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className={`px-2 py-0.5 rounded-full text-2xs font-bold uppercase tracking-wide ${
                              isVocational ? 'bg-purple-100 text-purple-700' : 'bg-emerald-100 text-emerald-700'
                            }`}>
                              {isVocational ? 'Technical & Vocational' : 'Secondary'}
                            </span>
                            <span className="text-xs text-gray-500">{countForCategory(cat.id)} students</span>
                          </div>
                          <h3 className="mt-3 font-bold text-gray-800">{cat.name}</h3>
                          {cat.description && <p className="text-xs text-gray-500 mt-1">{cat.description}</p>}
                          <p className="mt-3 text-xs font-medium text-gray-600">
                            {catGroups.length} {isVocational ? `level${catGroups.length === 1 ? '' : 's'}` : `class${catGroups.length === 1 ? '' : 'es'}`}
                          </p>
                          <div className="mt-2 flex flex-wrap gap-1">
                            {catGroups.slice(0, 8).map((g) => (
                              <span key={g.id} className="px-2 py-0.5 rounded-full bg-white border border-gray-200 text-xs text-gray-600">{g.name}</span>
                            ))}
                            {catGroups.length > 8 && <span className="text-xs text-gray-500">+{catGroups.length - 8} more</span>}
                          </div>
                        </button>
                      );
                    })}

                    {reviewCount > 0 && (
                      <button
                        type="button"
                        onClick={() => setNav({ categoryId: '__REVIEW__', groupId: '', itemId: '' })}
                        className="text-left rounded-xl border border-amber-300 bg-amber-50/60 p-4 shadow-sm transition hover:shadow-md hover:-translate-y-0.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="px-2 py-0.5 rounded-full text-2xs font-bold uppercase tracking-wide bg-amber-100 text-amber-700">Needs review</span>
                          <span className="text-xs text-gray-500">{reviewCount} students</span>
                        </div>
                        <h3 className="mt-3 font-bold text-gray-800">Unclassified students</h3>
                        <p className="text-xs text-gray-500 mt-1">
                          Accounts without a valid category, class or level. Assign them so they appear under the right class.
                        </p>
                      </button>
                    )}
                  </div>
                  {eduCategories.length === 0 && (
                    <EmptyState message="No education categories are configured. Add them in Members & Login." />
                  )}
                </div>
              ) : !selectedGroup ? (
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                    <div>
                      <h2 className="font-bold text-gray-800">{selectedCategory.name}</h2>
                      <p className="text-xs text-gray-500">
                        {selectedCategory.pathway === 'VOCATIONAL' ? 'Choose a level to see its programs and students.' : 'Choose a class to see its combinations and students.'}
                      </p>
                    </div>
                    <BackButton onClick={resetNav} />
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
                            onClick={() => setNav({ categoryId: selectedCategory.id, groupId: g.id, itemId: '' })}
                            className={`text-left rounded-xl border p-3 shadow-sm transition hover:shadow-md ${
                              selectedCategory.pathway === 'VOCATIONAL' ? 'border-purple-200 bg-purple-50/40' : 'border-blue-200 bg-blue-50/40'
                            }`}
                          >
                            <div className="flex items-center justify-between">
                              <span className="font-bold text-gray-800">{g.name}</span>
                              <span className="text-xs text-gray-500">{countForGroup(g)} students</span>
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
                      <h2 className="font-bold text-gray-800">{selectedGroup.name}</h2>
                      <p className="text-xs text-gray-500">
                        {selectedCategory.name} · {selectedGroup.name}
                        {selectedItem ? ` · ${selectedItem.name}` : ''}
                      </p>
                    </div>
                    <BackButton onClick={() => setNav({ categoryId: selectedCategory.id, groupId: '', itemId: '' })} />
                  </div>

                  {(items.length > 0 || selectedCategory.pathway === 'VOCATIONAL') && (
                    <div className="mb-4">
                      <p className="text-xs font-semibold uppercase tracking-wide text-gray-500 mb-2">
                        {selectedCategory.pathway === 'VOCATIONAL' ? 'Filter by program' : 'Filter by academic combination'}
                      </p>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => setNav({ ...nav, itemId: '' })}
                          className={`px-3 py-1.5 rounded-lg border text-xs font-semibold transition ${
                            !nav.itemId ? 'border-[#3f6115] bg-[#3f6115] text-white' : 'border-gray-200 text-gray-600 bg-white hover:bg-gray-50'
                          }`}
                        >
                          All students <span className={`ml-1 ${!nav.itemId ? 'text-white/80' : 'text-gray-500'}`}>{countForGroup(selectedGroup)}</span>
                        </button>
                        {items.map((item) => (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => setNav({ ...nav, itemId: item.id })}
                            className={`px-3 py-1.5 rounded-lg border text-xs font-semibold transition ${
                              String(nav.itemId) === String(item.id)
                                ? 'border-[#3f6115] bg-[#3f6115] text-white'
                                : 'border-gray-200 text-gray-600 bg-white hover:bg-gray-50'
                            }`}
                          >
                            {item.name} <span className={`ml-1 ${String(nav.itemId) === String(item.id) ? 'text-white/80' : 'text-gray-500'}`}>{countForItem(item)}</span>
                          </button>
                        ))}
                      </div>
                      {items.length === 0 && (
                        <p className="text-xs text-gray-500 mt-2">
                          No {selectedCategory.pathway === 'VOCATIONAL' ? 'programs' : 'combinations'} configured for {selectedGroup.name} yet.
                        </p>
                      )}
                    </div>
                  )}

                  {groupStudents.length === 0 ? (
                    <EmptyState
                      message={search || statusFilter
                        ? 'No students match your search or status filter.'
                        : `No students are assigned to ${selectedGroup.name}${selectedItem ? ` · ${selectedItem.name}` : ''} yet.`}
                    />
                  ) : (
                    <StudentTable students={groupStudents} actionButtons={actionButtons} showCategory showOwner={isSuperAdmin(user)} />
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* ------------------------------ Detail modal ------------------------------ */}
      <Modal open={!!detailUser} onClose={() => setDetailUser(null)} title="Member details" size="lg">
        {detailUser?.user && (
          <div className="space-y-4">
            <div className="flex items-start gap-3">
              <UserAvatar user={detailUser.user} size="md" />
              <div className="min-w-0">
                <p className="font-bold text-gray-800">{detailUser.user.first_name} {detailUser.user.last_name}</p>
                <p className="text-xs text-gray-500">{detailUser.user.customer_id} · {detailUser.user.email || 'No email'}</p>
                <div className="flex items-center gap-1.5 mt-1.5">
                  <span className={roleBadge(detailUser.user.role)}>{detailUser.user.role}</span>
                  <StatusPill status={detailUser.user.status} />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2 text-sm border-t border-gray-100 pt-3">
              <div><span className="text-xs font-semibold uppercase text-gray-500">Phone</span><p>{detailUser.user.phone || '—'}</p></div>
              <div><span className="text-xs font-semibold uppercase text-gray-500">Card number</span><p>{detailUser.card?.card_number || detailUser.user.physical_card_no || '—'}</p></div>
              <div>
                <span className="text-xs font-semibold uppercase text-gray-500">Education category</span>
                <p>{detailUser.user.educational_category_name || 'Unclassified'}</p>
              </div>
              <div>
                <span className="text-xs font-semibold uppercase text-gray-500">Class / Level</span>
                <p>{detailUser.user.secondary_class_name || detailUser.user.vocational_level_name || detailUser.user.class_name || '—'}</p>
              </div>
              <div>
                <span className="text-xs font-semibold uppercase text-gray-500">Combination / Program</span>
                <p>{detailUser.user.academic_combination_name || detailUser.user.vocational_program_name || '—'}</p>
              </div>
              <div><span className="text-xs font-semibold uppercase text-gray-500">Registered</span><p>{detailUser.user.created_at ? new Date(detailUser.user.created_at).toLocaleDateString() : '—'}</p></div>
            </div>

            <div>
              <h4 className="text-xs font-bold uppercase tracking-wide text-gray-500 mb-1.5">Recent borrowings</h4>
              {detailUser.borrowings?.length ? (
                <div className="overflow-x-auto border border-gray-100 rounded-lg">
                  <table className="w-full text-xs">
                    <thead className="bg-gray-50 text-gray-500">
                      <tr><th className="px-2 py-1.5 text-left font-semibold">Book</th><th className="px-2 py-1.5 text-left font-semibold">Copy</th><th className="px-2 py-1.5 text-left font-semibold">Due</th><th className="px-2 py-1.5 text-left font-semibold">Status</th></tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {detailUser.borrowings.map((b) => (
                        <tr key={b.id}>
                          <td className="px-2 py-1.5">{b.title}</td>
                          <td className="px-2 py-1.5 text-gray-500">{b.copy_code}</td>
                          <td className="px-2 py-1.5 text-gray-500">{b.due_date ? new Date(b.due_date).toLocaleDateString() : '—'}</td>
                          <td className="px-2 py-1.5">{b.status}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : <p className="text-xs text-gray-500">No borrowings recorded.</p>}
            </div>

            <div>
              <h4 className="text-xs font-bold uppercase tracking-wide text-gray-500 mb-1.5">Fines</h4>
              {detailUser.fines?.length ? (
                <div className="overflow-x-auto border border-gray-100 rounded-lg">
                  <table className="w-full text-xs">
                    <thead className="bg-gray-50 text-gray-500">
                      <tr><th className="px-2 py-1.5 text-left font-semibold">Type</th><th className="px-2 py-1.5 text-left font-semibold">Amount</th><th className="px-2 py-1.5 text-left font-semibold">Status</th></tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {detailUser.fines.map((f) => (
                        <tr key={f.id}>
                          <td className="px-2 py-1.5">{f.fine_type}</td>
                          <td className="px-2 py-1.5">{Number(f.amount || 0).toLocaleString()}</td>
                          <td className="px-2 py-1.5">{f.status}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : <p className="text-xs text-gray-500">No fines recorded.</p>}
            </div>

            <div className="flex flex-wrap justify-between items-center gap-2 border-t border-gray-100 pt-3">
              <p className="text-xs text-gray-500">Active QR card: {detailUser.card?.card_number || 'none'}</p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => handleRegenerateQR(detailUser.user.id)}
                  disabled={regeneratingQR === detailUser.user.id}
                  className="px-3 py-1.5 border border-gray-200 text-gray-600 rounded-lg text-xs font-medium hover:bg-gray-50 transition disabled:opacity-50"
                >
                  {regeneratingQR === detailUser.user.id ? 'Generating...' : 'Regenerate QR card'}
                </button>
                <button
                  type="button"
                  onClick={() => { setDetailUser(null); openEdit(detailUser.user); }}
                  className="px-3 py-1.5 bg-[#3f6115] text-white rounded-lg text-xs font-semibold hover:bg-green-700 transition"
                >
                  Edit member
                </button>
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* ------------------------------ Create modal ------------------------------ */}
      <Modal
        open={showCreate}
        onClose={closeCreateUser}
        title={
          createStep === 1 ? 'Add new user'
            : createStep === 2 ? `Add new ${accountRoleLabel(createForm.role).toLowerCase()}`
              : createStep === 3 ? 'Review account'
                : 'Account created'
        }
        size="lg"
      >
        <div className="space-y-4">
          <div>
            <div className="flex items-center">
              {createStepMeta.map((step, index) => {
                const complete = createStep > step.number;
                const active = createStep === step.number;
                return (
                  <React.Fragment key={step.number}>
                    <div className="flex items-center gap-2 min-w-0">
                      <span className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold shrink-0 ${
                        complete || active ? 'bg-[#3f6115] text-white' : 'bg-gray-100 text-gray-500'
                      } ${active ? 'ring-4 ring-green-100' : ''}`}>
                        {complete ? <Check className="h-4 w-4" aria-hidden="true" /> : step.number}
                      </span>
                      <span className={`hidden sm:inline text-xs font-semibold ${
                        complete || active ? 'text-gray-800' : 'text-gray-500'
                      }`}>{step.label}</span>
                    </div>
                    {index < createStepMeta.length - 1 && (
                      <div className={`flex-1 h-0.5 mx-1.5 ${complete ? 'bg-[#3f6115]' : 'bg-gray-200'}`} />
                    )}
                  </React.Fragment>
                );
              })}
            </div>
            <p className="sm:hidden text-center text-xs font-semibold text-gray-500 mt-2">
              Step {createStep} of 4: {createStepMeta[createStep - 1].label}
            </p>
          </div>

          {createStep === 1 && (
            <div className="space-y-3">
              <div>
                <h3 className="text-sm font-bold text-gray-800">What kind of account are you creating?</h3>
                <p className="text-xs text-gray-500 mt-0.5">The account type controls the information collected in the next step.</p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {accountTypeOptions.map((option) => {
                  const selected = createForm.role === option.role;
                  return (
                    <button
                      key={option.role}
                      type="button"
                      onClick={() => selectAccountType(option.role)}
                      className={`text-left rounded-xl border p-3.5 transition ${
                        selected
                          ? 'border-[#3f6115] bg-green-50 ring-2 ring-green-500/20'
                          : 'border-gray-200 hover:border-green-300 hover:bg-gray-50'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <option.icon className="h-7 w-7 text-[#3f6115]" strokeWidth={1.9} aria-hidden="true" />
                        <span className={`w-5 h-5 rounded-full border flex items-center justify-center text-2xs font-bold ${
                          selected ? 'bg-[#3f6115] border-[#3f6115] text-white' : 'border-gray-300 text-transparent'
                        }`}><Check className="h-3.5 w-3.5" aria-hidden="true" /></span>
                      </div>
                      <p className="mt-2 text-sm font-bold text-gray-800">{option.label}</p>
                      <p className="mt-1 text-xs leading-relaxed text-gray-500">{option.description}</p>
                    </button>
                  );
                })}
              </div>
              {createErrors.role && <p className="text-xs text-red-600">{createErrors.role}</p>}
              {!createForm.role && <p className="text-xs text-gray-500">Select an account type to continue.</p>}
              <div className="flex justify-end gap-2 pt-1">
                <button type="button" onClick={closeCreateUser} className="px-4 py-2 border border-gray-200 text-gray-600 rounded-lg text-sm font-medium hover:bg-gray-50 transition">Cancel</button>
                <button
                  type="button"
                  onClick={goToCreateInfo}
                  disabled={!createForm.role}
                  className="px-4 py-2 bg-[#3f6115] text-white rounded-lg text-sm font-semibold hover:bg-green-700 transition disabled:opacity-60"
                >
                  Continue
                </button>
              </div>
            </div>
          )}

          {createStep === 2 && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-gray-800">Personal information</h3>
                <span className="text-2xs font-semibold uppercase tracking-wide text-[#3f6115] bg-green-50 border border-green-200 rounded-full px-2 py-0.5">
                  {accountRoleLabel(createForm.role)} account
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">First name *</label>
                  <input
                    value={createForm.first_name}
                    onChange={(e) => updateCreateForm({ first_name: e.target.value })}
                    aria-invalid={!!createErrors.first_name}
                    className={`${inputCls} ${createErrors.first_name ? 'ring-1 ring-red-300' : ''}`}
                  />
                  {createErrors.first_name && <p className="text-xs text-red-600 mt-1">{createErrors.first_name}</p>}
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">Last name *</label>
                  <input
                    value={createForm.last_name}
                    onChange={(e) => updateCreateForm({ last_name: e.target.value })}
                    aria-invalid={!!createErrors.last_name}
                    className={`${inputCls} ${createErrors.last_name ? 'ring-1 ring-red-300' : ''}`}
                  />
                  {createErrors.last_name && <p className="text-xs text-red-600 mt-1">{createErrors.last_name}</p>}
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">Email *</label>
                  <input
                    type="email"
                    autoComplete="email"
                    value={createForm.email}
                    onChange={(e) => updateCreateForm({ email: e.target.value })}
                    aria-invalid={!!createErrors.email}
                    className={`${inputCls} ${createErrors.email ? 'ring-1 ring-red-300' : ''}`}
                    placeholder="name@example.com"
                  />
                  {createErrors.email && <p className="text-xs text-red-600 mt-1">{createErrors.email}</p>}
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">Phone <span className="font-normal text-gray-500">(optional)</span></label>
                  <input
                    value={createForm.phone}
                    onChange={(e) => updateCreateForm({ phone: e.target.value })}
                    className={inputCls}
                    placeholder="Phone number"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">Temporary password *</label>
                <input
                  type="password"
                  autoComplete="new-password"
                  value={createForm.password}
                  onChange={(e) => updateCreateForm({ password: e.target.value })}
                  aria-invalid={!!createErrors.password}
                  className={`${inputCls} ${createErrors.password ? 'ring-1 ring-red-300' : ''}`}
                  placeholder="At least 8 characters"
                />
                {createErrors.password
                  ? <p className="text-xs text-red-600 mt-1">{createErrors.password}</p>
                  : <p className="text-xs text-gray-500 mt-1">The member must change this password at first sign-in.</p>}
              </div>

              {createForm.role === 'STUDENT' ? (
                <div className="rounded-xl border border-gray-200 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-xs font-bold uppercase tracking-wide text-gray-500">Educational information</h4>
                    <span className="text-2xs font-semibold text-[#3f6115]">Required</span>
                  </div>
                  <EducationFields
                    form={createForm}
                    setForm={updateCreateForm}
                    categories={eduCategories}
                    classes={eduClasses}
                    combinations={eduCombinations}
                    levels={eduLevels}
                    programs={eduPrograms}
                  />
                  {createEducationError && <p className="text-xs text-red-600">{createEducationError}</p>}
                </div>
              ) : (
                <p className="text-xs text-gray-500 bg-gray-50 border border-gray-100 rounded-lg px-3 py-2">
                  Teacher and guest accounts do not use student education categories, classes, combinations or programs.
                </p>
              )}

              <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={closeCreateUser}
                  className="px-4 py-2 border border-gray-200 text-gray-600 rounded-lg text-sm font-medium hover:bg-gray-50 transition sm:mr-auto"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => { setCreateErrors({}); setCreateError(''); setCreateStep(1); }}
                  className="px-4 py-2 border border-gray-200 text-gray-600 rounded-lg text-sm font-medium hover:bg-gray-50 transition"
                >
                  Back
                </button>
                <button
                  type="button"
                  onClick={goToCreateReview}
                  className="px-4 py-2 bg-[#3f6115] text-white rounded-lg text-sm font-semibold hover:bg-green-700 transition"
                >
                  Continue
                </button>
              </div>
            </div>
          )}

          {createStep === 3 && (
            <div className="space-y-3">
              <div className="rounded-xl border border-gray-200 p-4">
                <h4 className="text-xs font-bold uppercase tracking-wide text-gray-500 mb-2">Account information</h4>
                <ReviewRow label="Account type" value={accountRoleLabel(createForm.role)} />
                <ReviewRow label="First name" value={createForm.first_name} />
                <ReviewRow label="Last name" value={createForm.last_name} />
                <ReviewRow label="Email" value={createForm.email} />
                <ReviewRow label="Phone" value={createForm.phone || 'Not provided'} />
                <ReviewRow label="Temporary password" value="••••••••" />
              </div>

              {createForm.role === 'STUDENT' && (
                <div className="rounded-xl border border-gray-200 p-4">
                  <h4 className="text-xs font-bold uppercase tracking-wide text-gray-500 mb-2">Educational assignment</h4>
                  <ReviewRow label="Educational pathway" value={createCategory?.name} />
                  <ReviewRow
                    label={createCategory?.pathway === 'VOCATIONAL' ? 'Vocational level' : 'Class'}
                    value={createGroup?.name}
                  />
                  <ReviewRow
                    label={createCategory?.pathway === 'VOCATIONAL' ? 'Program' : 'Academic combination'}
                    value={createItem?.name || 'Not applicable'}
                  />
                </div>
              )}

              <p className="text-xs text-gray-500 bg-gray-50 border border-gray-100 rounded-lg px-3 py-2">
                The temporary password is hidden for security. The member must change it at first sign-in.
              </p>

              {createError && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {createError}
                  {createError.toLowerCase().includes('email already') && ' Use a different email address and try again.'}
                </div>
              )}

              <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={closeCreateUser}
                  className="px-4 py-2 border border-gray-200 text-gray-600 rounded-lg text-sm font-medium hover:bg-gray-50 transition"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => { setCreateError(''); setCreateStep(2); }}
                  className="px-4 py-2 border border-gray-200 text-gray-600 rounded-lg text-sm font-medium hover:bg-gray-50 transition"
                >
                  Back
                </button>
                <button
                  type="button"
                  onClick={submitCreate}
                  disabled={creating}
                  className="px-4 py-2 bg-[#3f6115] text-white rounded-lg text-sm font-semibold hover:bg-green-700 transition disabled:opacity-60"
                >
                  {creating ? 'Creating...' : 'Create Account'}
                </button>
              </div>
            </div>
          )}

          {createStep === 4 && createdAccount && (
            <div className="text-center space-y-3">
              <div className="w-14 h-14 rounded-full bg-green-100 text-[#3f6115] flex items-center justify-center mx-auto"><Check className="h-7 w-7" strokeWidth={2} aria-hidden="true" /></div>
              <div>
                <h3 className="text-base font-bold text-gray-800">Account created successfully</h3>
                <p className="text-xs text-gray-500 mt-1">The account is active and ready to use.</p>
              </div>

              <div className="text-left rounded-xl border border-gray-200 p-4">
                <ReviewRow label="Name" value={`${createdAccount.first_name} ${createdAccount.last_name}`} />
                <ReviewRow label="Account type" value={accountRoleLabel(createdAccount.role)} />
                <ReviewRow label="Email" value={createdAccount.email} />
                {createdAccount.customer_id && <ReviewRow label="Customer ID" value={createdAccount.customer_id} />}
                {createdAccount.card_number && <ReviewRow label="Library card" value={createdAccount.card_number} />}
                {createdAccount.education && (
                  <>
                    <ReviewRow label="Educational pathway" value={createdAccount.education.category} />
                    <ReviewRow
                      label={createdAccount.education.pathway === 'VOCATIONAL' ? 'Vocational level' : 'Class'}
                      value={createdAccount.education.group}
                    />
                    <ReviewRow
                      label={createdAccount.education.pathway === 'VOCATIONAL' ? 'Program' : 'Academic combination'}
                      value={createdAccount.education.item || 'Not applicable'}
                    />
                  </>
                )}
              </div>

              <p className="text-xs text-gray-500">
                The temporary password was stored securely. The member must change it at first sign-in.
              </p>

              <div className="flex flex-col-reverse sm:flex-row sm:justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={resetCreateWizard}
                  className="px-4 py-2 border border-gray-200 text-gray-600 rounded-lg text-sm font-medium hover:bg-gray-50 transition"
                >
                  Create another account
                </button>
                <button
                  type="button"
                  onClick={closeCreateUser}
                  className="px-4 py-2 bg-[#3f6115] text-white rounded-lg text-sm font-semibold hover:bg-green-700 transition"
                >
                  Done
                </button>
              </div>
            </div>
          )}
        </div>
      </Modal>

      <PatronImportWizard
        open={showPatronImport}
        onClose={() => setShowPatronImport(false)}
        categories={eduCategories}
        classes={eduClasses}
        combinations={eduCombinations}
        levels={eduLevels}
        programs={eduPrograms}
        onImported={loadUsers}
      />
      <BulkStudentsWizard
        open={showBulkStudents}
        onClose={() => setShowBulkStudents(false)}
        categories={eduCategories}
        classes={eduClasses}
        combinations={eduCombinations}
        levels={eduLevels}
        programs={eduPrograms}
        existingUsers={users}
        onCreated={loadUsers}
      />

      {/* ------------------------------- Edit modal ------------------------------- */}
      <Modal
        open={!!editUser}
        onClose={() => setEditUser(null)}
        title={`Edit ${editUser?.first_name || ''} ${editUser?.last_name || ''}`.trim()}
        size="lg"
      >
        {editUser && (
          <form onSubmit={handleSaveEdit} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">First name</label>
                <input required value={editForm.first_name} onChange={(e) => setEditForm({ ...editForm, first_name: e.target.value })} className={inputCls} />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">Last name</label>
                <input required value={editForm.last_name} onChange={(e) => setEditForm({ ...editForm, last_name: e.target.value })} className={inputCls} />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">Email</label>
                <input required type="email" value={editForm.email} onChange={(e) => setEditForm({ ...editForm, email: e.target.value })} className={inputCls} />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">Phone</label>
                <input value={editForm.phone} onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })} className={inputCls} />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">Account type</label>
                <select value={editForm.role} onChange={(e) => setEditForm({ ...editForm, role: e.target.value })} className={inputCls}>
                  <option value="STUDENT">Student</option>
                  <option value="TEACHER">Teacher</option>
                  <option value="GUEST">Guest</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">Status</label>
                <select value={editForm.status} onChange={(e) => setEditForm({ ...editForm, status: e.target.value })} className={inputCls}>
                  <option value="ACTIVE">Active</option>
                  <option value="BLOCKED">Blocked</option>
                  <option value="SUSPENDED">Suspended</option>
                  <option value="GRADUATED">Graduated</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">Physical card no.</label>
                <input value={editForm.physical_card_no} onChange={(e) => setEditForm({ ...editForm, physical_card_no: e.target.value })} className={inputCls} />
              </div>
            </div>

            {editForm.role === 'STUDENT' ? (
              <EducationFields
                form={editForm}
                setForm={setEditForm}
                categories={eduCategories}
                classes={eduClasses}
                combinations={eduCombinations}
                levels={eduLevels}
                programs={eduPrograms}
              />
            ) : (
              <p className="text-xs text-gray-500 bg-gray-50 border border-gray-100 rounded-lg px-3 py-2">
                Non-student accounts cannot hold an education category, class or program. Saving will clear any old assignment.
              </p>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setEditUser(null)} className="px-4 py-2 border border-gray-200 text-gray-600 rounded-lg text-sm font-medium hover:bg-gray-50 transition">Cancel</button>
              <button type="submit" disabled={savingEdit} className="px-4 py-2 bg-[#3f6115] text-white rounded-lg text-sm font-semibold hover:bg-green-700 transition disabled:opacity-60">
                {savingEdit ? 'Saving...' : 'Save changes'}
              </button>
            </div>
          </form>
        )}
      </Modal>
      {passwordResetUser && (
        <TemporaryPasswordResetModal
          account={passwordResetUser}
          onClose={() => setPasswordResetUser(null)}
          onReset={(id, password) => userService.resetPassword(id, password)}
          onResetSuccess={loadUsers}
        />
      )}
    </AdminLayout>
  );
};

export default AdminUsers;
