import React, { useEffect, useMemo, useState } from 'react';
import Modal from '../common/Modal';
import { educationService } from '../../services';
import { notifications as toast } from '../../utils/notifications';
import { ChevronRight, GraduationCap, Plus, Wrench, X } from 'lucide-react';
import { useNotifications } from '../../context/NotificationContext';
import { useAuth } from '../../context/AuthContext';

const inputCls =
  'w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-green-500 focus:border-green-500';
const labelCls = 'block text-xs font-semibold text-gray-600 mb-1';

const emptyForm = {
  name: '',
  description: '',
  pathway: 'SECONDARY',
  educational_category_id: '',
  secondary_class_id: '',
  vocational_level_id: '',
  code: ''
};

// Central place to manage educational categories, secondary classes,
// academic combinations, vocational levels and vocational programs. It lives
// inside Members & Login so the administrator never has to touch source code
// or the database to change the school's structure. Managed account
// management is rendered as a subsection through `children`, keeping account
// control and structure configuration in one place.
const EducationManager = ({ children, onChanged }) => {
  const { confirm } = useNotifications();
  const { isSuperAdmin } = useAuth();
  const [categories, setCategories] = useState([]);
  const [classes, setClasses] = useState([]);
  const [combinations, setCombinations] = useState([]);
  const [levels, setLevels] = useState([]);
  const [programs, setPrograms] = useState([]);
  const [loading, setLoading] = useState(true);
  // Categories render as collapsible cards: collapsed on first load, one at a
  // time expanded so the structure stays tidy.
  const [expandedCat, setExpandedCat] = useState(null);

  const [editing, setEditing] = useState(null); // { kind, mode, record }
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const ownerLabel = (record) => record.owner_admin_name
    || (record.owner_admin_id ? `Admin #${record.owner_admin_id}` : 'Unassigned historical record');

  const load = async () => {
    setLoading(true);
    try {
      const [catRes, classRes, comboRes, levelRes, programRes] = await Promise.all([
        educationService.listEducationalCategories(),
        educationService.listSecondaryClasses(),
        educationService.listAcademicCombinations(),
        educationService.listVocationalLevels(),
        educationService.listVocationalPrograms()
      ]);
      setCategories(catRes.data.data || []);
      setClasses(classRes.data.data || []);
      setCombinations(comboRes.data.data || []);
      setLevels(levelRes.data.data || []);
      setPrograms(programRes.data.data || []);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to load the educational structure');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const secondaryCategories = useMemo(
    () => categories.filter((c) => c.pathway === 'SECONDARY'),
    [categories]
  );
  const vocationalCategories = useMemo(
    () => categories.filter((c) => c.pathway === 'VOCATIONAL'),
    [categories]
  );
  const secondaryClasses = useMemo(
    () => classes.filter((c) => secondaryCategories.some((cat) => cat.id === c.educational_category_id)),
    [classes, secondaryCategories]
  );
  const vocationalLevels = useMemo(
    () => levels.filter((l) => vocationalCategories.some((cat) => cat.id === l.educational_category_id)),
    [levels, vocationalCategories]
  );

  const openAdd = (kind, parent = {}) => {
    const next = { ...emptyForm };
    if (kind === 'class') next.educational_category_id = parent.category?.id || '';
    if (kind === 'combination') next.secondary_class_id = parent.secondaryClass?.id || '';
    if (kind === 'level') next.educational_category_id = parent.category?.id || '';
    if (kind === 'program') next.vocational_level_id = parent.vocationalLevel?.id || '';
    if (kind === 'category') next.pathway = parent.pathway || 'SECONDARY';
    setForm(next);
    setEditing({ kind, mode: 'add', record: null });
  };

  const openEdit = (kind, record) => {
    setForm({
      ...emptyForm,
      name: record.name || '',
      description: record.description || '',
      pathway: record.pathway || 'SECONDARY',
      educational_category_id: record.educational_category_id || '',
      secondary_class_id: record.secondary_class_id || '',
      vocational_level_id: record.vocational_level_id || '',
      code: record.code || ''
    });
    setEditing({ kind, mode: 'edit', record });
  };

  const closeModal = () => {
    if (saving) return;
    setEditing(null);
    setForm(emptyForm);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!form.name.trim()) {
      toast.error('Name is required');
      return;
    }
    setSaving(true);
    try {
      const { kind, mode, record } = editing;
      let res;
      if (kind === 'category') {
        const payload = {
          name: form.name.trim(),
          pathway: form.pathway,
          description: form.description || null
        };
        res = mode === 'edit'
          ? await educationService.updateEducationalCategory(record.id, payload)
          : await educationService.createEducationalCategory(payload);
      } else if (kind === 'class') {
        const payload = {
          name: form.name.trim(),
          educational_category_id: form.educational_category_id || null,
          description: form.description || null
        };
        res = mode === 'edit'
          ? await educationService.updateSecondaryClass(record.id, payload)
          : await educationService.createSecondaryClass(payload);
      } else if (kind === 'combination') {
        const payload = {
          name: form.name.trim(),
          secondary_class_id: form.secondary_class_id || null,
          description: form.description || null
        };
        res = mode === 'edit'
          ? await educationService.updateAcademicCombination(record.id, payload)
          : await educationService.createAcademicCombination(payload);
      } else if (kind === 'level') {
        const payload = {
          name: form.name.trim(),
          educational_category_id: form.educational_category_id || null,
          description: form.description || null
        };
        res = mode === 'edit'
          ? await educationService.updateVocationalLevel(record.id, payload)
          : await educationService.createVocationalLevel(payload);
      } else if (kind === 'program') {
        const payload = {
          name: form.name.trim(),
          vocational_level_id: form.vocational_level_id || null,
          code: form.code || null,
          description: form.description || null
        };
        res = mode === 'edit'
          ? await educationService.updateVocationalProgram(record.id, payload)
          : await educationService.createVocationalProgram(payload);
      }
      toast.success(res?.data?.message || 'Saved');
      closeModal();
      await load();
      onChanged?.();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to save');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (kind, record) => {
    if (!(await confirm({
      title: 'Delete educational record?',
      message: `Delete "${record.name}"? This action cannot be undone.`,
      confirmText: 'Delete record',
      tone: 'destructive'
    }))) return;
    try {
      let res;
      if (kind === 'category') res = await educationService.deleteEducationalCategory(record.id);
      else if (kind === 'class') res = await educationService.deleteSecondaryClass(record.id);
      else if (kind === 'combination') res = await educationService.deleteAcademicCombination(record.id);
      else if (kind === 'level') res = await educationService.deleteVocationalLevel(record.id);
      else if (kind === 'program') res = await educationService.deleteVocationalProgram(record.id);
      toast.success(res?.data?.message || 'Deleted');
      load();
      onChanged?.();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Cannot delete this item');
    }
  };

  const Chip = ({ children, tone = 'gray' }) => {
    const tones = {
      green: 'bg-green-50 text-green-700 border-green-200',
      blue: 'bg-blue-50 text-blue-700 border-blue-200',
      purple: 'bg-purple-50 text-purple-700 border-purple-200',
      amber: 'bg-amber-50 text-amber-700 border-amber-200',
      gray: 'bg-gray-50 text-gray-600 border-gray-200'
    };
    return (
      <span className={`px-2 py-0.5 rounded-full text-2xs font-semibold border ${tones[tone]}`}>
        {children}
      </span>
    );
  };

  const ActionBtn = ({ onClick, children, danger }) => (
    <button
      type="button"
      onClick={onClick}
      className={`px-2 py-0.5 rounded-md text-xs font-medium border transition ${
        danger
          ? 'border-red-200 text-red-600 hover:bg-red-50'
          : 'border-gray-200 text-gray-600 hover:bg-gray-50'
      }`}
    >
      {children}
    </button>
  );

  const AddBtn = ({ onClick, children }) => (
    <button
      type="button"
      onClick={onClick}
      className="px-2.5 py-1 rounded-lg bg-[#3f6115] text-white text-xs font-semibold hover:bg-green-700 transition"
    >
      {children}
    </button>
  );

  const renderClasses = (category) => {
    const catClasses = classes.filter((c) => c.educational_category_id === category.id);
    return (
      <div className="mt-3 pl-3 border-l-2 border-blue-100 space-y-3">
        <span className="text-xs font-bold uppercase tracking-wide text-blue-700">Classes</span>
        {catClasses.length === 0 ? (
          <p className="text-xs text-gray-500">No classes added yet.</p>
        ) : (
          catClasses.map((cls) => {
            const clsCombos = combinations.filter((c) => c.secondary_class_id === cls.id);
            return (
              <div key={cls.id} className="bg-blue-50/40 border border-blue-100 rounded-lg p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-sm text-gray-800">{cls.name}</span>
                    <Chip tone="blue">{clsCombos.length} combination{clsCombos.length === 1 ? '' : 's'}</Chip>
                    <Chip>
                      {Number(cls.student_count || 0)} student{Number(cls.student_count || 0) === 1 ? '' : 's'}
                    </Chip>
                  </div>
                  <div className="flex gap-1">
                    <ActionBtn onClick={() => openEdit('class', cls)}>Edit</ActionBtn>
                    <ActionBtn danger onClick={() => handleDelete('class', cls)}>Delete</ActionBtn>
                  </div>
                </div>
                {cls.description && <p className="text-xs text-gray-500 mt-0.5">{cls.description}</p>}
                {isSuperAdmin && <p className="mt-0.5 text-xs text-gray-500">Owner: {ownerLabel(cls)}</p>}
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  {clsCombos.map((combo) => (
                    <span
                      key={combo.id}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white border border-blue-200 text-xs text-gray-700"
                    >
                      {combo.name} · {Number(combo.student_count || 0)} student{Number(combo.student_count || 0) === 1 ? '' : 's'}
                      {isSuperAdmin && ` · Owner: ${ownerLabel(combo)}`}
                      <button
                        type="button"
                        onClick={() => openEdit('combination', combo)}
                        className="text-blue-500 hover:text-blue-700"
                        title="Edit combination"
                      >
                        edit
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete('combination', combo)}
                        className="text-red-400 hover:text-red-600"
                        title="Delete combination"
                      >
                        <X className="h-3.5 w-3.5" strokeWidth={1.9} aria-hidden="true" />
                      </button>
                    </span>
                  ))}
                  <AddBtn onClick={() => openAdd('combination', { secondaryClass: cls })}><Plus className="mr-1 inline h-4 w-4" aria-hidden="true" />Combination</AddBtn>
                </div>
              </div>
            );
          })
        )}
      </div>
    );
  };

  const renderLevels = (category) => {
    const catLevels = levels.filter((l) => l.educational_category_id === category.id);
    return (
      <div className="mt-3 pl-3 border-l-2 border-purple-100 space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-bold uppercase tracking-wide text-purple-700">Levels</span>
          <AddBtn onClick={() => openAdd('level', { category })}><Plus className="mr-1 inline h-4 w-4" aria-hidden="true" />Level</AddBtn>
        </div>
        {catLevels.length === 0 ? (
          <p className="text-xs text-gray-500">No levels yet.</p>
        ) : (
          catLevels.map((lvl) => {
            const levelPrograms = programs.filter((p) => p.vocational_level_id === lvl.id);
            return (
              <div key={lvl.id} className="bg-purple-50/40 border border-purple-100 rounded-lg p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-sm text-gray-800">{lvl.name}</span>
                    <Chip tone="purple">{levelPrograms.length} program{levelPrograms.length === 1 ? '' : 's'}</Chip>
                    <Chip>
                      {Number(lvl.student_count || 0)} student{Number(lvl.student_count || 0) === 1 ? '' : 's'}
                    </Chip>
                  </div>
                  <div className="flex gap-1">
                    <ActionBtn onClick={() => openEdit('level', lvl)}>Edit</ActionBtn>
                    <ActionBtn danger onClick={() => handleDelete('level', lvl)}>Delete</ActionBtn>
                  </div>
                </div>
                {lvl.description && <p className="text-xs text-gray-500 mt-0.5">{lvl.description}</p>}
                {isSuperAdmin && <p className="mt-0.5 text-xs text-gray-500">Owner: {ownerLabel(lvl)}</p>}
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  {levelPrograms.map((prog) => (
                    <span
                      key={prog.id}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white border border-purple-200 text-xs text-gray-700"
                    >
                      {prog.name}{prog.code ? ` · ${prog.code}` : ''} · {Number(prog.student_count || 0)} student{Number(prog.student_count || 0) === 1 ? '' : 's'}
                      {isSuperAdmin && ` · Owner: ${ownerLabel(prog)}`}
                      <button
                        type="button"
                        onClick={() => openEdit('program', prog)}
                        className="text-purple-500 hover:text-purple-700"
                        title="Edit program"
                      >
                        edit
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete('program', prog)}
                        className="text-red-400 hover:text-red-600"
                        title="Delete program"
                      >
                        <X className="h-3.5 w-3.5" strokeWidth={1.9} aria-hidden="true" />
                      </button>
                    </span>
                  ))}
                  <AddBtn onClick={() => openAdd('program', { vocationalLevel: lvl })}><Plus className="mr-1 inline h-4 w-4" aria-hidden="true" />Program</AddBtn>
                </div>
              </div>
            );
          })
        )}
      </div>
    );
  };

  const modalTitle = () => {
    if (!editing) return '';
    const names = {
      category: 'Educational Category',
      class: 'Secondary Class',
      combination: 'Academic Combination',
      level: 'Vocational Level',
      program: 'Vocational Program'
    };
    return `${editing.mode === 'edit' ? 'Edit' : 'Add'} ${names[editing.kind]}`;
  };

  return (
    <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
      <div className="relative px-5 py-3 bg-gradient-to-r from-emerald-50 to-green-50/60 border-b border-emerald-100 flex flex-wrap items-center gap-3">
        <div className="flex-1">
          <h2 className="font-bold text-gray-800">Educational Structure</h2>
          <p className="text-xs text-gray-500">
            Manage education pathways and add classes, levels, combinations, and programs as needed.
          </p>
        </div>
        <AddBtn onClick={() => openAdd('category')}><Plus className="mr-1 inline h-4 w-4" aria-hidden="true" />Educational Category</AddBtn>
      </div>

      <div className="p-4 sm:p-5">
        {loading ? (
          <p className="text-sm text-gray-500">Loading educational structure…</p>
        ) : categories.length === 0 ? (
          <p className="text-sm text-gray-500">
            No educational categories yet. Add one to start building the structure.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
            {categories.map((cat) => {
              const expanded = String(expandedCat) === String(cat.id);
              const isVocational = cat.pathway === 'VOCATIONAL';
              const catClasses = classes.filter((c) => String(c.educational_category_id) === String(cat.id));
              const catLevels = levels.filter((l) => String(l.educational_category_id) === String(cat.id));
              const catCombos = combinations.filter((c) => catClasses.some((cls) => cls.id === c.secondary_class_id));
              const catPrograms = programs.filter((p) => catLevels.some((lvl) => lvl.id === p.vocational_level_id));
              const childWord = isVocational
                ? `${catLevels.length} level${catLevels.length === 1 ? '' : 's'} · ${catPrograms.length} program${catPrograms.length === 1 ? '' : 's'}`
                : `${catClasses.length} class${catClasses.length === 1 ? '' : 'es'} · ${catCombos.length} combination${catCombos.length === 1 ? '' : 's'}`;
              const categoryStudentCount = Number(cat.student_count || 0);
              return (
                <div
                  key={cat.id}
                  className={`bg-white border rounded-xl shadow-sm overflow-hidden transition ${
                    isVocational ? 'border-purple-200' : 'border-emerald-200'
                  }`}
                >
                  {/* Whole header is the toggle: click (or keyboard) expands/collapses */}
                  <div className={`flex items-start gap-2 px-4 py-4 transition ${
                    expanded ? (isVocational ? 'bg-purple-50/40' : 'bg-emerald-50/40') : 'hover:bg-gray-50/60'
                  }`}>
                    <button
                      type="button"
                      onClick={() => setExpandedCat(expanded ? null : cat.id)}
                      aria-expanded={expanded}
                      aria-controls={`edu-cat-body-${cat.id}`}
                      className="min-w-0 flex-1 text-left flex items-start gap-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-green-500"
                    >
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
                        <span className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-sm text-gray-800">{cat.name}</span>
                          <Chip tone={isVocational ? 'purple' : 'green'}>
                            {isVocational ? 'Technical & Vocational' : 'Secondary'}
                          </Chip>
                        </span>
                        {cat.description && <span className="block text-xs text-gray-500 mt-0.5">{cat.description}</span>}
                        {isSuperAdmin && <span className="block text-xs text-gray-500">Owner: {ownerLabel(cat)}</span>}
                        <span className="block mt-1.5 text-xs font-semibold text-gray-600">
                          {childWord} · {categoryStudentCount} student{categoryStudentCount === 1 ? '' : 's'}
                        </span>
                      </span>
                      {/* Chevron flips with expansion to show the card state */}
                      <ChevronRight
                        aria-hidden="true"
                        strokeWidth={1.9}
                        className={`w-4 h-4 shrink-0 mt-1.5 transition-transform duration-300 ${
                          expanded ? 'rotate-90' : ''
                        } ${isVocational ? 'text-purple-400' : 'text-emerald-400'}`}
                      />
                    </button>
                    {!isVocational && (
                      <div className="pt-1 shrink-0">
                        <AddBtn onClick={() => openAdd('class', { category: cat })}>
                          <Plus className="mr-1 inline h-4 w-4" aria-hidden="true" />Add Class
                        </AddBtn>
                      </div>
                    )}
                  </div>

                  {/* Smooth height animation via the grid-rows 0fr -> 1fr trick */}
                  <div
                    id={`edu-cat-body-${cat.id}`}
                    className={`grid transition-[grid-template-rows] duration-300 ease-in-out ${
                      expanded ? 'grid-rows-[1fr]' : 'grid-rows-[0fr] invisible'
                    }`}
                  >
                    <div className="overflow-hidden min-h-0">
                      <div className={`px-4 pb-4 border-t ${isVocational ? 'border-purple-100 bg-purple-50/20' : 'border-emerald-100 bg-emerald-50/20'}`}>
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5">
                          <span className="text-xs font-bold uppercase tracking-wide text-gray-500">
                            {isVocational ? 'Levels & programs' : 'Classes & combinations'}
                          </span>
                          <div className="flex gap-1">
                            <ActionBtn onClick={() => openEdit('category', cat)}>Edit</ActionBtn>
                            <ActionBtn danger onClick={() => handleDelete('category', cat)}>Delete</ActionBtn>
                          </div>
                        </div>
                        {isVocational ? renderLevels(cat) : renderClasses(cat)}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Remaining combos/programs not attached to anything (defensive) */}
      {!loading &&
        (combinations.some((c) => !secondaryClasses.some((sc) => sc.id === c.secondary_class_id)) ||
          programs.some((p) => !vocationalLevels.some((l) => l.id === p.vocational_level_id))) && (
          <div className="px-4 pb-4">
            <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-2">
              Some combinations or programs are no longer attached to a class or level. Edit them to assign a parent,
              or delete them if they are no longer needed.
            </p>
          </div>
        )}

      {/* Managed Accounts — supplied by Members & Login, which owns the
          account state, actions and permissions. Rendering it here keeps
          account management and educational structure management together. */}
      {children && (
        <div className="border-t border-gray-200 bg-gray-50/40 p-4 sm:p-5">
          <div className="bg-white rounded-xl border border-blue-100 shadow-sm overflow-hidden">
            {children}
          </div>
        </div>
      )}

      <Modal open={!!editing} onClose={closeModal} title={modalTitle()} size="md">
        {editing && (
          <form onSubmit={handleSubmit} className="space-y-3">
            <div>
              <label className={labelCls}>{editing.kind === 'class' ? 'Class name *' : 'Name *'}</label>
              <input
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className={inputCls}
                maxLength={
                  editing.kind === 'level' ? 20
                    : editing.kind === 'combination' ? 50
                    : 100
                }
                required
              />
            </div>

            {editing.kind === 'category' && (
              <div>
                <label className={labelCls}>Pathway *</label>
                <select
                  value={form.pathway}
                  onChange={(e) => setForm({ ...form, pathway: e.target.value })}
                  className={inputCls}
                >
                  <option value="SECONDARY">Secondary Education</option>
                  <option value="VOCATIONAL">Technical &amp; Vocational Education</option>
                </select>
              </div>
            )}

            {editing.kind === 'class' && (
              <div>
                <label className={labelCls}>Secondary category *</label>
                <select
                  value={form.educational_category_id}
                  onChange={(e) => setForm({ ...form, educational_category_id: e.target.value })}
                  className={inputCls}
                  required
                  disabled={editing.mode === 'add' && Boolean(form.educational_category_id)}
                >
                  <option value="">— Select category —</option>
                  {secondaryCategories.map((cat) => (
                    <option key={cat.id} value={cat.id}>{cat.name}</option>
                  ))}
                </select>
              </div>
            )}

            {editing.kind === 'combination' && (
              <div>
                <label className={labelCls}>Secondary class *</label>
                <select
                  value={form.secondary_class_id}
                  onChange={(e) => setForm({ ...form, secondary_class_id: e.target.value })}
                  className={inputCls}
                  required
                >
                  <option value="">— Select class —</option>
                  {secondaryClasses.map((cls) => (
                    <option key={cls.id} value={cls.id}>{cls.name}</option>
                  ))}
                </select>
              </div>
            )}

            {editing.kind === 'level' && (
              <div>
                <label className={labelCls}>Vocational category *</label>
                <select
                  value={form.educational_category_id}
                  onChange={(e) => setForm({ ...form, educational_category_id: e.target.value })}
                  className={inputCls}
                  required
                >
                  <option value="">— Select category —</option>
                  {vocationalCategories.map((cat) => (
                    <option key={cat.id} value={cat.id}>{cat.name}</option>
                  ))}
                </select>
              </div>
            )}

            {editing.kind === 'program' && (
              <>
                <div>
                  <label className={labelCls}>Vocational level *</label>
                  <select
                    value={form.vocational_level_id}
                    onChange={(e) => setForm({ ...form, vocational_level_id: e.target.value })}
                    className={inputCls}
                    required
                  >
                    <option value="">— Select level —</option>
                    {vocationalLevels.map((lvl) => (
                      <option key={lvl.id} value={lvl.id}>{lvl.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Program code</label>
                  <input
                    value={form.code}
                    onChange={(e) => setForm({ ...form, code: e.target.value })}
                    className={inputCls}
                    placeholder="e.g. SOD"
                    maxLength={20}
                  />
                </div>
              </>
            )}

            <div>
              <label className={labelCls}>Description</label>
              <textarea
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                rows={2}
                className={inputCls}
                maxLength={255}
              />
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-gray-100">
              <button
                type="button"
                onClick={closeModal}
                className="px-4 py-2 border border-gray-200 rounded-lg text-sm text-gray-600 hover:bg-gray-50 transition"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 bg-[#3f6115] text-white rounded-lg text-sm font-semibold hover:bg-green-700 disabled:opacity-50 transition"
              >
                {saving ? 'Saving…' : 'Save'}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
};

export default EducationManager;
