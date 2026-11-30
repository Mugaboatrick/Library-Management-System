import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import AdminLayout from '../../components/layout/AdminLayout';
import Modal from '../../components/common/Modal';
import ExportButtons from '../../components/admin/ExportButtons';
import { dearBookClubService } from '../../services';
import { notifications as toast } from '../../utils/notifications';
import { useNotifications } from '../../context/NotificationContext';
import { useAuth } from '../../context/AuthContext';
import { isSuperAdmin } from '../../utils/userRoles';
import { buildPdf, downloadExcel, fmtDay, printDocument } from '../../utils/exportUtils';
import { BRAND } from '../../config/branding';
import {
  ArrowLeft,
  BookHeart,
  BookOpen,
  Check,
  ChessKnight,
  Clock3,
  GraduationCap,
  LoaderCircle,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
  UserRound,
  UsersRound,
  UserRoundCheck,
  UserRoundMinus,
  Users
} from 'lucide-react';

const CLUBS = [
  { key: 'reading', name: 'Reading', Icon: BookOpen, color: 'text-blue-700', surface: 'bg-blue-50' },
  { key: 'writing', name: 'Writing', Icon: Pencil, color: 'text-violet-700', surface: 'bg-violet-50' },
  { key: 'chess', name: 'Chess', Icon: ChessKnight, color: 'text-amber-700', surface: 'bg-amber-50' },
  { key: 'scrabble', name: 'Scrabble', Icon: Sparkles, color: 'text-emerald-700', surface: 'bg-emerald-50' }
];
const STATUS_TABS = [
  { value: 'ALL', label: 'All students', Icon: Users },
  { value: 'ACTIVE', label: 'Active', Icon: UserRoundCheck },
  { value: 'COMPLETED', label: 'Completed', Icon: GraduationCap },
  { value: 'TRANSFERRED', label: 'Transferred', Icon: UserRoundMinus }
];
const inputClass = 'w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-800 outline-none transition focus:border-[#8DC640] focus:ring-2 focus:ring-[#8DC640]/30 dark:border-slate-600 dark:bg-slate-800 dark:text-gray-100';
const panelClass = 'rounded-xl border border-gray-200 bg-white shadow-sm dark:border-slate-700 dark:bg-slate-900';
const statusClass = {
  ACTIVE: 'bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:ring-emerald-900',
  COMPLETED: 'bg-blue-50 text-blue-700 ring-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:ring-blue-900',
  TRANSFERRED: 'bg-amber-50 text-amber-700 ring-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:ring-amber-900'
};

const dateValue = (value) => (value ? fmtDay(value) : '—');
const humanStatus = (value) => String(value || '').toLowerCase().replace(/^./, (letter) => letter.toUpperCase());
const memberName = (member) => [member.first_name, member.last_name].filter(Boolean).join(' ');

const CountTile = ({ label, count, Icon, tone }) => (
  <div className="flex items-center gap-3 rounded-xl border border-gray-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900">
    <span className={`flex h-10 w-10 items-center justify-center rounded-lg ${tone}`}>
      <Icon className="h-5 w-5" aria-hidden="true" />
    </span>
    <span className="min-w-0">
      <span className="block text-xl font-bold leading-tight text-gray-900 dark:text-gray-100">{count}</span>
      <span className="text-xs text-gray-500 dark:text-gray-400">{label}</span>
    </span>
  </div>
);

const DearBookClub = () => {
  const { user } = useAuth();
  const showOwners = isSuperAdmin(user);
  const { category: categoryParam } = useParams();
  const navigate = useNavigate();
  const { confirm } = useNotifications();
  const categoryKey = String(categoryParam || '').toLowerCase();
  const category = CLUBS.find((club) => club.key === categoryKey);
  const [categories, setCategories] = useState([]);
  const [categoriesLoading, setCategoriesLoading] = useState(true);
  const [members, setMembers] = useState([]);
  const [membersTotal, setMembersTotal] = useState(0);
  const [membersLoading, setMembersLoading] = useState(false);
  const [pageError, setPageError] = useState('');
  const [status, setStatus] = useState('ACTIVE');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [classFilter, setClassFilter] = useState('');
  const [joinedFrom, setJoinedFrom] = useState('');
  const [joinedTo, setJoinedTo] = useState('');
  const [page, setPage] = useState(1);
  const [addOpen, setAddOpen] = useState(false);
  const [studentSearch, setStudentSearch] = useState('');
  const [studentSearchDebounced, setStudentSearchDebounced] = useState('');
  const [studentResults, setStudentResults] = useState([]);
  const [studentSearching, setStudentSearching] = useState(false);
  const [selectedStudent, setSelectedStudent] = useState(null);
  const [joinedAt, setJoinedAt] = useState(new Date().toISOString().slice(0, 10));
  const [membershipNotes, setMembershipNotes] = useState('');
  const [favoriteGenre, setFavoriteGenre] = useState('');
  const [saving, setSaving] = useState(false);
  const [editingMember, setEditingMember] = useState(null);
  const [editJoinedAt, setEditJoinedAt] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [editFavoriteGenre, setEditFavoriteGenre] = useState('');
  const [transferMember, setTransferMember] = useState(null);
  const [transferDestination, setTransferDestination] = useState('');
  const [transferReason, setTransferReason] = useState('');
  const [historyStudent, setHistoryStudent] = useState(null);
  const [historyRows, setHistoryRows] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [exporting, setExporting] = useState(null);
  const memberRequestId = useRef(0);
  const pageSize = 50;

  const loadCategories = async () => {
    setCategoriesLoading(true);
    try {
      const response = await dearBookClubService.categories();
      setCategories(response.data?.data || []);
    } catch (error) {
      toast.error(error.response?.data?.message || 'Unable to load DEAR Book Club categories.');
    } finally {
      setCategoriesLoading(false);
    }
  };

  useEffect(() => { loadCategories(); }, []);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search.trim()), 250);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    const timer = setTimeout(() => setStudentSearchDebounced(studentSearch.trim()), 250);
    return () => clearTimeout(timer);
  }, [studentSearch]);

  useEffect(() => {
    if (!addOpen || studentSearchDebounced.length < 2) {
      setStudentResults([]);
      return undefined;
    }
    let active = true;
    setStudentSearching(true);
    dearBookClubService.searchStudents(studentSearchDebounced)
      .then((response) => {
        if (active) setStudentResults(response.data?.data || []);
      })
      .catch((error) => {
        if (active) {
          setStudentResults([]);
          toast.error(error.response?.data?.message || 'Unable to search student accounts.');
        }
      })
      .finally(() => { if (active) setStudentSearching(false); });
    return () => { active = false; };
  }, [addOpen, studentSearchDebounced]);

  const loadMembers = async () => {
    if (!category) return;
    const requestId = memberRequestId.current + 1;
    memberRequestId.current = requestId;
    setMembersLoading(true);
    setPageError('');
    const params = {
      page,
      limit: pageSize,
      ...(status !== 'ALL' ? { status } : {}),
      ...(debouncedSearch ? { search: debouncedSearch } : {}),
      ...(classFilter.trim() ? { class_name: classFilter.trim() } : {}),
      ...(joinedFrom ? { joined_from: joinedFrom } : {}),
      ...(joinedTo ? { joined_to: joinedTo } : {})
    };
    try {
      const response = await dearBookClubService.members(category.key, params);
      if (requestId === memberRequestId.current) {
        setMembers(response.data?.data || []);
        setMembersTotal(Number(response.data?.pagination?.total || 0));
      }
    } catch (error) {
      const message = error.response?.data?.message || 'Unable to load club memberships.';
      if (requestId === memberRequestId.current) {
        setPageError(message);
        toast.error(message);
      }
    } finally {
      if (requestId === memberRequestId.current) setMembersLoading(false);
    }
  };

  useEffect(() => {
    loadMembers();
  // loadMembers is intentionally recreated so params always reflect current filters.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [category?.key, status, debouncedSearch, classFilter, joinedFrom, joinedTo, page]);

  const categoryCounts = useMemo(() => (
    categories.find((item) => item.key === categoryKey) || { active: 0, completed: 0, transferred: 0 }
  ), [categories, categoryKey]);
  const pageCount = Math.max(1, Math.ceil(membersTotal / pageSize));
  const categoryTitle = category?.name || '';
  const exportRows = (rows) => rows.map((row) => ({
    student_id: row.customer_id || '',
    student_name: memberName(row),
    class_or_level: row.class_or_level || row.class_name || '',
    combination_or_program: row.combination_or_program || '',
    favorite_genre: row.favorite_genre || 'Not specified',
    joined_at: dateValue(row.joined_at),
    status: humanStatus(row.status),
    ...(showOwners ? {
      created_by: row.owner_admin_name || (row.owner_admin_id ? `Former admin #${row.owner_admin_id}` : 'Unassigned historical record')
    } : {}),
    completed_at: dateValue(row.completed_at),
    transferred_at: dateValue(row.transferred_at),
    transfer_reason: row.transfer_reason || ''
  }));
  const exportColumns = [
    { key: 'student_id', header: 'Club Student ID', width: 17 },
    { key: 'student_name', header: 'Student Name', width: 24 },
    { key: 'class_or_level', header: 'Class / Level', width: 16 },
    { key: 'combination_or_program', header: 'Combination / Program', width: 22 },
    { key: 'favorite_genre', header: 'Favorite Genre', width: 18 },
    { key: 'joined_at', header: 'Date Joined', width: 14 },
    { key: 'status', header: 'Status', width: 13 },
    ...(showOwners ? [{ key: 'created_by', header: 'Created By', width: 24 }] : []),
    { key: 'completed_at', header: 'Completed Date', width: 15 },
    { key: 'transferred_at', header: 'Transfer Date', width: 15 },
    { key: 'transfer_reason', header: 'Transfer Notes', width: 30 }
  ];

  const getAllFilteredRows = async () => {
    const params = {
      page: 1,
      limit: 1000,
      ...(status !== 'ALL' ? { status } : {}),
      ...(debouncedSearch ? { search: debouncedSearch } : {}),
      ...(classFilter.trim() ? { class_name: classFilter.trim() } : {}),
      ...(joinedFrom ? { joined_from: joinedFrom } : {}),
      ...(joinedTo ? { joined_to: joinedTo } : {})
    };
    const response = await dearBookClubService.members(category.key, params);
    const rows = response.data?.data || [];
    if (Number(response.data?.pagination?.total || 0) > rows.length) {
      throw new Error('This filtered list exceeds 1,000 records. Apply additional filters before exporting.');
    }
    return rows;
  };

  const runExport = async (format) => {
    if (!category) return;
    const printWindow = format === 'print' ? window.open('', '_blank', 'width=980,height=760') : null;
    if (format === 'print' && !printWindow) {
      toast.error('The print window was blocked. Allow pop-ups for this site and try again.');
      return;
    }
    setExporting(format);
    try {
      const rows = exportRows(await getAllFilteredRows());
      const stamp = new Date().toISOString().slice(0, 10);
      const base = `dear-book-club-${category.key}-${status.toLowerCase()}-${stamp}`;
      const meta = [
        { label: 'Category', value: `${categoryTitle} Club` },
        { label: 'Membership status', value: status === 'ALL' ? 'All statuses' : humanStatus(status) },
        { label: 'Export date', value: new Date().toLocaleString() },
        ...(debouncedSearch ? [{ label: 'Search', value: debouncedSearch }] : []),
        ...(classFilter ? [{ label: 'Class / level', value: classFilter }] : []),
        ...(joinedFrom ? [{ label: 'Joined from', value: joinedFrom }] : []),
        ...(joinedTo ? [{ label: 'Joined to', value: joinedTo }] : [])
      ];
      const title = `DEAR Book Club — ${categoryTitle} Club`;
      if (format === 'excel') {
        downloadExcel([{
          name: categoryTitle,
          rows,
          columns: exportColumns
        }], `${base}.xlsx`);
      } else if (format === 'pdf') {
        buildPdf({
          title,
          subtitle: `${categoryTitle} Club student list`,
          meta,
          columns: exportColumns,
          rows,
          landscape: true,
          note: `${BRAND.name} — DEAR Book Club`
        }).save(`${base}.pdf`);
      } else {
        printDocument({
          title,
          subtitle: `${categoryTitle} Club student list`,
          meta,
          columns: exportColumns,
          rows,
          landscape: true,
          note: `${BRAND.name} — DEAR Book Club`,
          targetWindow: printWindow
        });
      }
    } catch (error) {
      printWindow?.close();
      toast.error(error.response?.data?.message || error.message || 'Unable to prepare this student list.');
    } finally {
      setExporting(null);
    }
  };

  const openAdd = () => {
    setStudentSearch('');
    setStudentSearchDebounced('');
    setStudentResults([]);
    setSelectedStudent(null);
    setJoinedAt(new Date().toISOString().slice(0, 10));
    setMembershipNotes('');
    setFavoriteGenre('');
    setAddOpen(true);
  };

  const addSelectedStudent = async (event) => {
    event.preventDefault();
    if (!selectedStudent || !category || saving) return;
    setSaving(true);
    try {
      const response = await dearBookClubService.addMember(category.key, {
        student_user_id: selectedStudent.id,
        joined_at: joinedAt,
        notes: membershipNotes.trim() || null,
        favorite_genre: favoriteGenre.trim() || null
      });
      toast.success(response.data?.message || 'Student added to the club.');
      setAddOpen(false);
      await Promise.all([loadMembers(), loadCategories()]);
    } catch (error) {
      toast.error(error.response?.data?.message || 'Unable to add this student.');
    } finally {
      setSaving(false);
    }
  };

  const openEdit = (member) => {
    setEditingMember(member);
    setEditJoinedAt(String(member.joined_at || '').slice(0, 10));
    setEditNotes(member.notes || '');
    setEditFavoriteGenre(member.favorite_genre || '');
  };

  const saveMembership = async (event) => {
    event.preventDefault();
    if (!editingMember || saving) return;
    setSaving(true);
    try {
      const response = await dearBookClubService.updateMember(category.key, editingMember.id, {
        joined_at: editJoinedAt,
        notes: editNotes,
        favorite_genre: editFavoriteGenre.trim() || null
      });
      toast.success(response.data?.message || 'Club membership updated.');
      setEditingMember(null);
      await loadMembers();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Unable to update this membership.');
    } finally {
      setSaving(false);
    }
  };

  const completeMembership = async (member) => {
    const approved = await confirm({
      title: 'Mark student as completed?',
      message: `This will archive ${memberName(member)} in the ${categoryTitle} Club Completed Students list. Their student account and membership record will remain intact.`,
      confirmText: 'Mark as completed',
      tone: 'warning'
    });
    if (!approved) return;
    try {
      const response = await dearBookClubService.completeMember(category.key, member.id);
      toast.success(response.data?.message || 'Student marked as completed.');
      await Promise.all([loadMembers(), loadCategories()]);
    } catch (error) {
      toast.error(error.response?.data?.message || 'Unable to complete this membership.');
    }
  };

  const openTransfer = (member) => {
    setTransferMember(member);
    setTransferDestination('');
    setTransferReason('');
  };

  const submitTransfer = async (event) => {
    event.preventDefault();
    if (!transferMember || saving) return;
    setSaving(true);
    try {
      const response = await dearBookClubService.transferMember(category.key, transferMember.id, {
        ...(transferDestination ? { destination_category: transferDestination } : {}),
        transfer_reason: transferReason.trim() || null
      });
      toast.success(response.data?.message || 'Student transferred.');
      setTransferMember(null);
      await Promise.all([loadMembers(), loadCategories()]);
    } catch (error) {
      toast.error(error.response?.data?.message || 'Unable to transfer this student.');
    } finally {
      setSaving(false);
    }
  };

  const removeMembership = async (member) => {
    const approved = await confirm({
      title: 'Remove club membership?',
      message: `Remove ${memberName(member)} from this membership record? Their Hope Haven student account will not be deleted.`,
      confirmText: 'Remove membership',
      tone: 'destructive'
    });
    if (!approved) return;
    try {
      const response = await dearBookClubService.removeMember(category.key, member.id);
      toast.success(response.data?.message || 'Membership removed.');
      await Promise.all([loadMembers(), loadCategories()]);
    } catch (error) {
      toast.error(error.response?.data?.message || 'Unable to remove this membership.');
    }
  };

  const openStudentHistory = async (member) => {
    setHistoryStudent(member);
    setHistoryRows([]);
    setHistoryLoading(true);
    try {
      const response = await dearBookClubService.studentHistory(member.student_user_id);
      setHistoryRows(response.data?.data || []);
    } catch (error) {
      toast.error(error.response?.data?.message || 'Unable to load student membership history.');
    } finally {
      setHistoryLoading(false);
    }
  };

  if (!categoryParam) {
    return (
      <AdminLayout>
        <div className="mx-auto max-w-7xl space-y-6 p-4 sm:p-6">
          <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <div className="flex items-center gap-2 text-[#3f6115] dark:text-[#a3d45a]">
                <BookHeart className="h-6 w-6" aria-hidden="true" />
                <span className="text-xs font-bold uppercase tracking-[0.16em]">Student Activities</span>
              </div>
              <h1 className="mt-1 text-2xl font-bold text-gray-900 dark:text-white sm:text-3xl">DEAR Book Club</h1>
              <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">
                Manage students participating in Reading, Writing, Chess and Scrabble clubs.
              </p>
            </div>
          </header>

          {categoriesLoading ? (
            <div className={`${panelClass} flex items-center justify-center gap-2 p-12 text-sm text-gray-500`}>
              <LoaderCircle className="h-5 w-5 animate-spin" aria-hidden="true" /> Loading club categories…
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {CLUBS.map(({ key, name, Icon, color, surface }) => {
                const counts = categories.find((item) => item.key === key) || {};
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => navigate(`/admin/dear-book-club/${key}`)}
                    className={`${panelClass} group p-5 text-left transition hover:-translate-y-0.5 hover:border-[#8DC640] hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8DC640]`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <span className={`flex h-12 w-12 items-center justify-center rounded-xl ${surface} ${color}`}>
                        <Icon className="h-6 w-6" aria-hidden="true" />
                      </span>
                      <span className="text-xs font-semibold text-[#3f6115] group-hover:underline dark:text-[#a3d45a]">Open club →</span>
                    </div>
                    <h2 className="mt-4 text-lg font-bold text-gray-900 dark:text-white">{name}</h2>
                    <div className="mt-4 grid grid-cols-3 gap-2 border-t border-gray-100 pt-4 dark:border-slate-700">
                      {[
                        ['Active', counts.active || 0, 'text-emerald-700 dark:text-emerald-300'],
                        ['Completed', counts.completed || 0, 'text-blue-700 dark:text-blue-300'],
                        ['Transferred', counts.transferred || 0, 'text-amber-700 dark:text-amber-300']
                      ].map(([label, count, tone]) => (
                        <span key={label}>
                          <span className={`block text-lg font-bold ${tone}`}>{count}</span>
                          <span className="block text-[10px] text-gray-500 dark:text-gray-400">{label}</span>
                        </span>
                      ))}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </AdminLayout>
    );
  }

  if (!category) {
    return (
      <AdminLayout>
        <div className="mx-auto max-w-4xl p-6">
          <div className={`${panelClass} p-8 text-center`}>
            <h1 className="text-xl font-bold text-gray-900 dark:text-white">Club category not found</h1>
            <button type="button" onClick={() => navigate('/admin/dear-book-club')} className="mt-4 rounded-lg bg-[#3f6115] px-4 py-2 text-sm font-semibold text-white">Back to DEAR Book Club</button>
          </div>
        </div>
      </AdminLayout>
    );
  }

  const onTabChange = (nextStatus) => {
    setStatus(nextStatus);
    setPage(1);
  };

  return (
    <AdminLayout>
      <div className="mx-auto max-w-7xl space-y-5 p-4 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <button
              type="button"
              onClick={() => navigate('/admin/dear-book-club')}
              className="mb-3 inline-flex items-center gap-1.5 text-xs font-semibold text-gray-500 hover:text-[#3f6115] dark:text-gray-400 dark:hover:text-[#a3d45a]"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" /> All clubs
            </button>
            <div className="flex items-center gap-3">
              <span className={`flex h-11 w-11 items-center justify-center rounded-xl ${CLUBS.find((item) => item.key === category.key)?.surface} ${CLUBS.find((item) => item.key === category.key)?.color}`}>
                {React.createElement(CLUBS.find((item) => item.key === category.key)?.Icon || BookHeart, { className: 'h-5 w-5', 'aria-hidden': true })}
              </span>
              <div>
                <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{categoryTitle} Club</h1>
                <p className="text-sm text-gray-500 dark:text-gray-400">Manage membership and student history.</p>
              </div>
            </div>
          </div>
          <button type="button" onClick={openAdd} className="inline-flex items-center gap-2 rounded-lg bg-[#3f6115] px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-[#2f4a10] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8DC640]">
            <Plus className="h-4 w-4" aria-hidden="true" /> Add Student
          </button>
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <CountTile label="Active Students" count={categoryCounts.active || 0} Icon={UsersRound} tone="bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300" />
          <CountTile label="Completed Students" count={categoryCounts.completed || 0} Icon={GraduationCap} tone="bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300" />
          <CountTile label="Transferred Students" count={categoryCounts.transferred || 0} Icon={UserRoundMinus} tone="bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300" />
        </div>

        <section className={panelClass}>
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200 px-4 py-3 dark:border-slate-700">
            <div className="flex max-w-full gap-1 overflow-x-auto" role="tablist" aria-label="Membership status">
              {STATUS_TABS.map(({ value, label, Icon }) => (
                <button
                  key={value}
                  type="button"
                  role="tab"
                  aria-selected={status === value}
                  onClick={() => onTabChange(value)}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition ${
                    status === value
                      ? 'bg-[#f1f8e7] text-[#345111] dark:bg-[#263528] dark:text-[#c9ee8d]'
                      : 'text-gray-500 hover:bg-gray-50 dark:text-gray-400 dark:hover:bg-slate-800'
                  }`}
                >
                  <Icon className="h-4 w-4" aria-hidden="true" />{label}
                </button>
              ))}
            </div>
            <ExportButtons
              onExcel={() => runExport('excel')}
              onPdf={() => runExport('pdf')}
              onPrint={() => runExport('print')}
              busy={exporting}
              disabled={membersLoading}
              excelLabel="Excel"
              pdfLabel="PDF"
              printLabel="Print list"
            />
          </div>

          <div className="grid gap-3 border-b border-gray-100 p-4 sm:grid-cols-2 xl:grid-cols-5 dark:border-slate-700">
            <label className="relative sm:col-span-2 xl:col-span-2">
              <span className="sr-only">Search club students</span>
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-gray-400" aria-hidden="true" />
              <input value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} placeholder="Search name, student ID, class or program" className={`${inputClass} pl-9`} />
            </label>
            <label>
              <span className="sr-only">Filter by class or level</span>
              <input value={classFilter} onChange={(event) => { setClassFilter(event.target.value); setPage(1); }} placeholder="Class / level" className={inputClass} />
            </label>
            <label>
              <span className="sr-only">Joined from</span>
              <input type="date" value={joinedFrom} onChange={(event) => { setJoinedFrom(event.target.value); setPage(1); }} aria-label="Joined from" className={inputClass} />
            </label>
            <label>
              <span className="sr-only">Joined to</span>
              <input type="date" value={joinedTo} onChange={(event) => { setJoinedTo(event.target.value); setPage(1); }} aria-label="Joined to" className={inputClass} />
            </label>
          </div>

          {pageError && (
            <div role="alert" className="m-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300">{pageError}</div>
          )}
          {membersLoading ? (
            <div className="flex min-h-48 items-center justify-center gap-2 text-sm text-gray-500 dark:text-gray-400">
              <LoaderCircle className="h-5 w-5 animate-spin" aria-hidden="true" /> Loading students…
            </div>
          ) : members.length === 0 ? (
            <div className="flex min-h-48 flex-col items-center justify-center px-4 text-center">
              <UserRound className="h-9 w-9 text-gray-300 dark:text-slate-600" aria-hidden="true" />
              <p className="mt-3 text-sm font-semibold text-gray-700 dark:text-gray-200">No {status === 'ALL' ? '' : `${humanStatus(status).toLowerCase()} `}students found</p>
              <p className="mt-1 max-w-md text-xs text-gray-500 dark:text-gray-400">
                {debouncedSearch || classFilter || joinedFrom || joinedTo
                  ? 'Try adjusting the search or filters.'
                  : status === 'ACTIVE' ? 'Add an existing student to this club to get started.' : 'There are no membership records in this section yet.'}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className={`w-full text-left text-sm ${showOwners ? 'min-w-[1610px]' : 'min-w-[1460px]'}`}>
                <thead className="bg-gray-50 text-[11px] uppercase tracking-wide text-gray-500 dark:bg-slate-800 dark:text-gray-400">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Club Student ID</th>
                    <th className="px-4 py-3 font-semibold">Student Name</th>
                    <th className="px-4 py-3 font-semibold">Class / Level</th>
                    <th className="px-4 py-3 font-semibold">Combination / Program</th>
                    <th className="px-4 py-3 font-semibold">Favorite Genre</th>
                    <th className="px-4 py-3 font-semibold">Date Joined</th>
                    <th className="px-4 py-3 font-semibold">Status</th>
                    {showOwners && <th className="px-4 py-3 font-semibold">Created By</th>}
                    <th className="px-4 py-3 font-semibold">Completed Date</th>
                    <th className="px-4 py-3 font-semibold">Transfer Date</th>
                    <th className="px-4 py-3 font-semibold">Transfer Notes</th>
                    <th className="px-4 py-3 text-right font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 dark:divide-slate-800">
                  {members.map((member) => (
                    <tr key={member.id} className="hover:bg-gray-50/70 dark:hover:bg-slate-800/50">
                      <td className="px-4 py-3 font-mono text-xs text-gray-700 dark:text-gray-300">{member.customer_id || '—'}</td>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-gray-900 dark:text-gray-100">{memberName(member)}</div>
                        <div className="text-xs text-gray-500 dark:text-gray-400">{member.email || ''}</div>
                      </td>
                      <td className="px-4 py-3 text-gray-700 dark:text-gray-300">{member.class_or_level || member.class_name || '—'}</td>
                      <td className="px-4 py-3 text-gray-700 dark:text-gray-300">{member.combination_or_program || '—'}</td>
                      <td className="px-4 py-3 text-gray-700 dark:text-gray-300">{member.favorite_genre || 'Not specified'}</td>
                      <td className="px-4 py-3 text-gray-700 dark:text-gray-300">{dateValue(member.joined_at)}</td>
                      <td className="px-4 py-3">
                        <span className={`inline-flex rounded-full px-2 py-1 text-[10px] font-bold ring-1 ${statusClass[member.status] || ''}`}>{humanStatus(member.status)}</span>
                      </td>
                      {showOwners && (
                        <td className="px-4 py-3 text-gray-700 dark:text-gray-300">
                          {member.owner_admin_name || (member.owner_admin_id ? `Former admin #${member.owner_admin_id}` : 'Unassigned historical record')}
                        </td>
                      )}
                      <td className="px-4 py-3 text-gray-700 dark:text-gray-300">{dateValue(member.completed_at)}</td>
                      <td className="px-4 py-3 text-gray-700 dark:text-gray-300">{dateValue(member.transferred_at)}</td>
                      <td className="max-w-[220px] whitespace-pre-wrap break-words px-4 py-3 text-gray-700 dark:text-gray-300">{member.transfer_reason || '—'}</td>
                      <td className="px-4 py-3">
                        <div className="flex justify-end gap-1">
                          <button type="button" onClick={() => openStudentHistory(member)} title="View club history" aria-label={`View ${memberName(member)}'s club history`} className="rounded-lg p-2 text-gray-500 hover:bg-gray-100 hover:text-[#3f6115] dark:hover:bg-slate-700">
                            <Clock3 className="h-4 w-4" aria-hidden="true" />
                          </button>
                          <button type="button" onClick={() => openEdit(member)} title="Edit membership" aria-label={`Edit ${memberName(member)}'s membership`} className="rounded-lg p-2 text-gray-500 hover:bg-gray-100 hover:text-[#3f6115] dark:hover:bg-slate-700">
                            <Pencil className="h-4 w-4" aria-hidden="true" />
                          </button>
                          {member.status === 'ACTIVE' && (
                            <>
                              <button type="button" onClick={() => completeMembership(member)} title="Mark as completed" aria-label={`Mark ${memberName(member)} as completed`} className="rounded-lg p-2 text-emerald-700 hover:bg-emerald-50 dark:hover:bg-emerald-950/40">
                                <Check className="h-4 w-4" aria-hidden="true" />
                              </button>
                              <button type="button" onClick={() => openTransfer(member)} title="Transfer student" aria-label={`Transfer ${memberName(member)}`} className="rounded-lg p-2 text-amber-700 hover:bg-amber-50 dark:hover:bg-amber-950/40">
                                <ArrowLeft className="h-4 w-4 rotate-180" aria-hidden="true" />
                              </button>
                            </>
                          )}
                          <button type="button" onClick={() => removeMembership(member)} title="Remove membership" aria-label={`Remove ${memberName(member)}'s membership`} className="rounded-lg p-2 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40">
                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-gray-100 px-4 py-3 text-xs text-gray-500 dark:border-slate-700 dark:text-gray-400">
            <span>{membersTotal} membership record{membersTotal === 1 ? '' : 's'}</span>
            {pageCount > 1 && (
              <div className="flex items-center gap-2">
                <button type="button" disabled={page <= 1} onClick={() => setPage((current) => current - 1)} className="rounded-md border border-gray-300 px-3 py-1.5 font-semibold disabled:opacity-40 dark:border-slate-600">Previous</button>
                <span>Page {page} of {pageCount}</span>
                <button type="button" disabled={page >= pageCount} onClick={() => setPage((current) => current + 1)} className="rounded-md border border-gray-300 px-3 py-1.5 font-semibold disabled:opacity-40 dark:border-slate-600">Next</button>
              </div>
            )}
          </footer>
        </section>
      </div>

      <Modal open={addOpen} onClose={() => !saving && setAddOpen(false)} title={`Add Student to ${categoryTitle} Club`} size="lg">
        <form onSubmit={addSelectedStudent} className="space-y-4">
          <p className="text-sm text-gray-600 dark:text-gray-300">Search and select an existing active student. Their library account will not be changed.</p>
          <label className="relative block">
            <span className="sr-only">Search students</span>
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-gray-400" aria-hidden="true" />
            <input autoFocus value={studentSearch} onChange={(event) => { setStudentSearch(event.target.value); setSelectedStudent(null); }} placeholder="Name, student ID, email or class (2+ characters)" className={`${inputClass} pl-9`} />
          </label>
          <div className="max-h-56 space-y-2 overflow-y-auto rounded-lg border border-gray-200 p-2 dark:border-slate-700">
            {studentSearching ? (
              <p className="flex items-center gap-2 p-3 text-sm text-gray-500"><LoaderCircle className="h-4 w-4 animate-spin" />Searching students…</p>
            ) : studentSearchDebounced.length < 2 ? (
              <p className="p-3 text-sm text-gray-500">Enter at least two characters to search registered students.</p>
            ) : studentResults.length === 0 ? (
              <p className="p-3 text-sm text-gray-500">No active student accounts matched.</p>
            ) : studentResults.map((student) => (
              <button key={student.id} type="button" onClick={() => setSelectedStudent(student)} className={`w-full rounded-lg border p-3 text-left transition ${selectedStudent?.id === student.id ? 'border-[#8DC640] bg-[#f7fbef] dark:bg-[#263528]' : 'border-transparent hover:bg-gray-50 dark:hover:bg-slate-800'}`}>
                <span className="flex items-start justify-between gap-3">
                  <span>
                    <span className="block text-sm font-semibold text-gray-900 dark:text-white">{student.first_name} {student.last_name}</span>
                    <span className="block font-mono text-xs text-gray-500">{student.customer_id} · {student.email || 'No email'}</span>
                    <span className="block text-xs text-gray-500">{student.class_or_level || student.class_name || 'Class not assigned'}{student.combination_or_program ? ` · ${student.combination_or_program}` : ''}</span>
                  </span>
                  {selectedStudent?.id === student.id && <Check className="h-5 w-5 text-[#3f6115]" aria-label="Selected" />}
                </span>
              </button>
            ))}
          </div>
          {selectedStudent && (
            <div className="grid gap-3 rounded-lg bg-gray-50 p-3 sm:grid-cols-2 dark:bg-slate-800">
              <p className="text-xs text-gray-600 dark:text-gray-300"><strong>Student ID:</strong> {selectedStudent.customer_id}</p>
              <p className="text-xs text-gray-600 dark:text-gray-300"><strong>Name:</strong> {selectedStudent.first_name} {selectedStudent.last_name}</p>
              <p className="text-xs text-gray-600 dark:text-gray-300"><strong>Class/Level:</strong> {selectedStudent.class_or_level || selectedStudent.class_name || '—'}</p>
              <p className="text-xs text-gray-600 dark:text-gray-300"><strong>Combination/Program:</strong> {selectedStudent.combination_or_program || '—'}</p>
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="text-xs font-semibold text-gray-600 dark:text-gray-300">Date joined<input required type="date" value={joinedAt} onChange={(event) => setJoinedAt(event.target.value)} className={`${inputClass} mt-1`} /></label>
            <label className="text-xs font-semibold text-gray-600 dark:text-gray-300">Favorite genre (optional)<input maxLength={100} value={favoriteGenre} onChange={(event) => setFavoriteGenre(event.target.value)} placeholder="Not specified" className={`${inputClass} mt-1`} /></label>
            <label className="text-xs font-semibold text-gray-600 dark:text-gray-300">Membership notes (optional)<input maxLength={5000} value={membershipNotes} onChange={(event) => setMembershipNotes(event.target.value)} className={`${inputClass} mt-1`} /></label>
          </div>
          <div className="flex flex-col-reverse gap-2 border-t border-gray-100 pt-4 sm:flex-row sm:justify-end dark:border-slate-700">
            <button type="button" disabled={saving} onClick={() => setAddOpen(false)} className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold text-gray-700 dark:border-slate-600 dark:text-gray-200">Cancel</button>
            <button type="submit" disabled={!selectedStudent || saving} className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#3f6115] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{saving && <LoaderCircle className="h-4 w-4 animate-spin" />}Add to {categoryTitle}</button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(editingMember)} onClose={() => !saving && setEditingMember(null)} title="Edit Club Membership">
        <form onSubmit={saveMembership} className="space-y-4">
          <p className="text-sm text-gray-600 dark:text-gray-300">Editing membership for <strong>{editingMember ? memberName(editingMember) : ''}</strong>. The student account profile is not modified.</p>
          <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300">Date joined<input required type="date" value={editJoinedAt} onChange={(event) => setEditJoinedAt(event.target.value)} className={`${inputClass} mt-1`} /></label>
          <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300">Favorite genre<input maxLength={100} value={editFavoriteGenre} onChange={(event) => setEditFavoriteGenre(event.target.value)} placeholder="Not specified" className={`${inputClass} mt-1`} /></label>
          <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300">Membership notes<textarea maxLength={5000} rows={3} value={editNotes} onChange={(event) => setEditNotes(event.target.value)} className={`${inputClass} mt-1`} /></label>
          <div className="flex flex-col-reverse gap-2 border-t border-gray-100 pt-4 sm:flex-row sm:justify-end dark:border-slate-700">
            <button type="button" disabled={saving} onClick={() => setEditingMember(null)} className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold text-gray-700 dark:border-slate-600 dark:text-gray-200">Cancel</button>
            <button type="submit" disabled={saving} className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#3f6115] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{saving && <LoaderCircle className="h-4 w-4 animate-spin" />}Save membership</button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(transferMember)} onClose={() => !saving && setTransferMember(null)} title="Transfer Student">
        <form onSubmit={submitTransfer} className="space-y-4">
          <p className="text-sm text-gray-600 dark:text-gray-300">Transfer <strong>{transferMember ? memberName(transferMember) : ''}</strong> out of {categoryTitle}. The original membership will remain in the Transferred Students archive.</p>
          <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300">Destination category (optional)
            <select value={transferDestination} onChange={(event) => setTransferDestination(event.target.value)} className={`${inputClass} mt-1`}>
              <option value="">Outside DEAR Book Club</option>
              {CLUBS.filter((club) => club.key !== category.key).map((club) => <option key={club.key} value={club.key}>{club.name}</option>)}
            </select>
          </label>
          <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300">Transfer reason or note (optional)<textarea maxLength={2000} rows={3} value={transferReason} onChange={(event) => setTransferReason(event.target.value)} className={`${inputClass} mt-1`} /></label>
          <div className="flex flex-col-reverse gap-2 border-t border-gray-100 pt-4 sm:flex-row sm:justify-end dark:border-slate-700">
            <button type="button" disabled={saving} onClick={() => setTransferMember(null)} className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold text-gray-700 dark:border-slate-600 dark:text-gray-200">Cancel</button>
            <button type="submit" disabled={saving} className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#3f6115] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{saving && <LoaderCircle className="h-4 w-4 animate-spin" />}Transfer student</button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(historyStudent)} onClose={() => setHistoryStudent(null)} title={`${historyStudent ? memberName(historyStudent) : ''} — Club History`} size="lg">
        {historyLoading ? (
          <div className="flex items-center justify-center gap-2 py-10 text-sm text-gray-500"><LoaderCircle className="h-5 w-5 animate-spin" />Loading membership history…</div>
        ) : historyRows.length === 0 ? (
          <p className="py-8 text-center text-sm text-gray-500">No DEAR Book Club history found.</p>
        ) : (
          <div className="max-h-[60vh] space-y-3 overflow-y-auto">
            {historyRows.map((row) => (
              <article key={row.id} className="rounded-lg border border-gray-200 p-4 dark:border-slate-700">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-semibold text-gray-900 dark:text-white">{humanStatus(row.category)} Club</h3>
                  <span className={`rounded-full px-2 py-1 text-[10px] font-bold ring-1 ${statusClass[row.status]}`}>{humanStatus(row.status)}</span>
                </div>
                <p className="mt-2 text-xs text-gray-500">Joined {dateValue(row.joined_at)}{row.completed_at ? ` · Completed ${dateValue(row.completed_at)}` : ''}{row.transferred_at ? ` · Transferred ${dateValue(row.transferred_at)}` : ''}</p>
                {(row.destination_category || row.previous_category) && <p className="mt-1 text-xs text-gray-500">{row.previous_category ? `From ${humanStatus(row.previous_category)} ` : ''}{row.destination_category ? `To ${humanStatus(row.destination_category)}` : ''}</p>}
                {row.transfer_reason && <p className="mt-2 whitespace-pre-wrap text-sm text-gray-700 dark:text-gray-300">{row.transfer_reason}</p>}
                {row.notes && <p className="mt-2 whitespace-pre-wrap text-sm text-gray-700 dark:text-gray-300">{row.notes}</p>}
              </article>
            ))}
          </div>
        )}
      </Modal>
    </AdminLayout>
  );
};

export default DearBookClub;
