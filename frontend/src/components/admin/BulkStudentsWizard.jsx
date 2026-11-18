import React, { useEffect, useMemo, useState } from 'react';
import Modal from '../common/Modal';
import { userService } from '../../services';
import { notifications as toast } from '../../utils/notifications';
import { Check, CircleAlert, CircleCheck, CircleX } from 'lucide-react';

const inputCls =
  'w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-green-500 focus:border-green-500';

const passwordStrengthError = (p) => {
  if (!p || p.length < 8) return 'Password must be at least 8 characters';
  return null;
};

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const hasAnyValue = (row) => [
  row.first_name, row.last_name, row.email
].some((value) => (value || '').trim());

const createRow = (values = {}) => ({
  id: `bulk-${Date.now()}-${Math.random().toString(36).slice(2)}`,
  first_name: values.first_name || '',
  last_name: values.last_name || '',
  email: values.email || ''
});

const emptyRows = () => [createRow(), createRow(), createRow()];

const bulkStepMeta = [
  { number: 1, label: 'Category' },
  { number: 2, label: 'Class / Level' },
  { number: 3, label: 'Students' },
  { number: 4, label: 'Review' },
  { number: 5, label: 'Results' }
];

const ReviewRow = ({ label, value }) => (
  <div className="flex items-start justify-between gap-4 py-1.5 border-b border-gray-100 last:border-0">
    <span className="text-xs font-semibold uppercase tracking-wide text-gray-500">{label}</span>
    <span className="text-sm text-gray-800 text-right break-words">{value || '—'}</span>
  </div>
);

// Guided bulk registration for STUDENT accounts only. The education options
// and the final assignment fields reuse the same Educational Structure that
// powers Add New User, but the table, shared temporary password and per-row
// result reporting are specific to bulk student registration.
const BulkStudentsWizard = ({
  open,
  onClose,
  categories = [],
  classes = [],
  combinations = [],
  levels = [],
  programs = [],
  existingUsers = [],
  onCreated
}) => {
  const [bulkStep, setBulkStep] = useState(1);
  const [bulkCategoryId, setBulkCategoryId] = useState('');
  const [bulkGroupId, setBulkGroupId] = useState('');
  const [bulkItemId, setBulkItemId] = useState('');
  const [bulkRows, setBulkRows] = useState(emptyRows);
  const [bulkRowErrors, setBulkRowErrors] = useState({});
  const [bulkFormError, setBulkFormError] = useState('');
  const [bulkPassword, setBulkPassword] = useState('');
  const [bulkConfirmPassword, setBulkConfirmPassword] = useState('');
  const [bulkPasswordError, setBulkPasswordError] = useState('');
  const [bulkConfirmError, setBulkConfirmError] = useState('');
  const [submittingBulk, setSubmittingBulk] = useState(false);
  const [bulkSubmitError, setBulkSubmitError] = useState('');
  const [bulkResult, setBulkResult] = useState(null);
  const [bulkRetryNote, setBulkRetryNote] = useState('');

  useEffect(() => {
    if (!open) return;
    setBulkStep(1);
    setBulkCategoryId('');
    setBulkGroupId('');
    setBulkItemId('');
    setBulkRows(emptyRows());
    setBulkRowErrors({});
    setBulkFormError('');
    setBulkPassword('');
    setBulkConfirmPassword('');
    setBulkPasswordError('');
    setBulkConfirmError('');
    setSubmittingBulk(false);
    setBulkSubmitError('');
    setBulkResult(null);
    setBulkRetryNote('');
  }, [open]);

  const chosenCategory = categories.find((c) => String(c.id) === String(bulkCategoryId));
  const isVocational = chosenCategory?.pathway === 'VOCATIONAL';
  const groupSource = isVocational ? levels : classes;
  const groupOptions = chosenCategory
    ? groupSource.filter((g) => String(g.educational_category_id) === String(chosenCategory.id))
    : [];
  const chosenGroup = groupOptions.find((g) => String(g.id) === String(bulkGroupId));
  const itemOptions = chosenGroup
    ? (isVocational
      ? programs.filter((p) => String(p.vocational_level_id) === String(chosenGroup.id))
      : combinations.filter((c) => String(c.secondary_class_id) === String(chosenGroup.id)))
    : [];
  const chosenItem = itemOptions.find((i) => String(i.id) === String(bulkItemId));

  const existingEmails = useMemo(() => new Set(
    existingUsers
      .map((user) => String(user.email || '').trim().toLowerCase())
      .filter(Boolean)
  ), [existingUsers]);

  const enteredRows = useMemo(() => bulkRows.filter(hasAnyValue), [bulkRows]);
  const errorRowCount = Object.keys(bulkRowErrors).length;

  const closeBulk = () => {
    if (submittingBulk) return;
    onClose?.();
  };

  const selectBulkCategory = (id) => {
    if (String(id) === String(bulkCategoryId)) return;
    setBulkCategoryId(String(id));
    setBulkGroupId('');
    setBulkItemId('');
    setBulkFormError('');
  };

  const selectBulkGroup = (id) => {
    if (String(id) === String(bulkGroupId)) return;
    setBulkGroupId(String(id));
    setBulkItemId('');
    setBulkFormError('');
  };

  const selectBulkItem = (id) => {
    if (String(id) === String(bulkItemId)) return;
    setBulkItemId(String(id));
    setBulkFormError('');
  };

  const goToBulkStructure = () => {
    if (!bulkCategoryId) {
      setBulkFormError('Select an educational category to continue.');
      return;
    }
    setBulkFormError('');
    setBulkStep(2);
  };

  const goToBulkStudents = () => {
    if (!bulkGroupId) {
      setBulkFormError(isVocational ? 'Select a vocational level to continue.' : 'Select a class to continue.');
      return;
    }
    if (itemOptions.length > 0 && !bulkItemId) {
      setBulkFormError(isVocational ? 'Select a program to continue.' : 'Select an academic combination to continue.');
      return;
    }
    setBulkFormError('');
    setBulkRetryNote('');
    setBulkStep(3);
  };

  const updateBulkRow = (id, patch) => {
    setBulkRows((prev) => prev.map((row) => (
      row.id === id ? { ...row, ...patch } : row
    )));

    setBulkRowErrors((prev) => {
      const current = prev[id];
      if (!current) return prev;
      const next = { ...current };
      Object.keys(patch).forEach((key) => delete next[key]);
      if (Object.keys(next).length === 0) {
        const remaining = { ...prev };
        delete remaining[id];
        return remaining;
      }
      return { ...prev, [id]: next };
    });
    setBulkSubmitError('');
  };

  const addBulkRow = () => {
    setBulkRows((prev) => [...prev, createRow()]);
    setBulkFormError('');
  };

  const removeBulkRow = (id) => {
    setBulkRows((prev) => prev.filter((row) => row.id !== id));
    setBulkRowErrors((prev) => {
      const remaining = { ...prev };
      delete remaining[id];
      return remaining;
    });
    setBulkFormError('');
  };

  // Front-end pre-validation. The backend repeats these checks so no bad row
  // can slip through by bypassing the modal.
  const validateBulkRows = () => {
    const rowsToCheck = bulkRows
      .map((row, index) => ({ ...row, rowNumber: index + 1 }))
      .filter(hasAnyValue);

    if (rowsToCheck.length === 0) {
      setBulkRowErrors({});
      setBulkFormError('Add at least one student.');
      return null;
    }

    const emailCounts = new Map();
    rowsToCheck.forEach((row) => {
      const key = row.email.trim().toLowerCase();
      if (key) emailCounts.set(key, (emailCounts.get(key) || 0) + 1);
    });

    const errors = {};
    rowsToCheck.forEach((row) => {
      const emailKey = row.email.trim().toLowerCase();
      const rowErrors = {};

      if (!row.first_name.trim()) rowErrors.first_name = 'First name is required.';
      else if (row.first_name.trim().length > 100) rowErrors.first_name = 'First name is too long.';

      if (!row.last_name.trim()) rowErrors.last_name = 'Last name is required.';
      else if (row.last_name.trim().length > 100) rowErrors.last_name = 'Last name is too long.';

      if (!row.email.trim()) rowErrors.email = 'Email is required.';
      else if (!emailPattern.test(row.email.trim())) rowErrors.email = 'Enter a valid email address.';
      else if (row.email.trim().length > 150) rowErrors.email = 'Email is too long.';
      else if (emailCounts.get(emailKey) > 1) rowErrors.email = 'Duplicate email in this batch.';
      else if (existingEmails.has(emailKey)) rowErrors.email = 'An account with this email already exists.';

      if (Object.keys(rowErrors).length > 0) errors[row.id] = rowErrors;
    });

    setBulkRowErrors(errors);
    setBulkFormError('');
    if (Object.keys(errors).length > 0) return null;
    return rowsToCheck;
  };

  const validateBulkPassword = () => {
    let ok = true;
    const pwError = passwordStrengthError(bulkPassword);
    setBulkPasswordError(pwError || '');
    if (pwError) ok = false;

    if (!bulkConfirmPassword) {
      setBulkConfirmError('Confirm the temporary password.');
      ok = false;
    } else if (bulkConfirmPassword !== bulkPassword) {
      setBulkConfirmError('Passwords do not match.');
      ok = false;
    } else if (!pwError) {
      setBulkConfirmError('');
    }
    return ok;
  };

  const goToBulkReview = () => {
    const validRows = validateBulkRows();
    const passwordOk = validateBulkPassword();
    if (!validRows || !passwordOk) return;
    setBulkStep(4);
  };

  const submitBulk = async () => {
    const validRows = validateBulkRows();
    const passwordOk = validateBulkPassword();
    if (!validRows || !passwordOk) {
      setBulkStep(3);
      return;
    }

    setSubmittingBulk(true);
    setBulkSubmitError('');

    try {
      const res = await userService.bulkCreateStudents({
        students: validRows.map((row) => ({
          row: row.rowNumber,
          first_name: row.first_name.trim(),
          last_name: row.last_name.trim(),
          email: row.email.trim()
        })),
        password: bulkPassword,
        educational_category_id: chosenCategory.id,
        secondary_class_id: isVocational ? null : chosenGroup.id,
        academic_combination_id: isVocational ? null : (bulkItemId || null),
        vocational_level_id: isVocational ? chosenGroup.id : null,
        vocational_program_id: isVocational ? (bulkItemId || null) : null
      });

      const data = res.data || {
        summary: { total: validRows.length, created: 0, failed: validRows.length },
        created: [],
        failed: []
      };
      setBulkResult(data);
      setBulkStep(5);

      if (data.summary?.created > 0) {
        onCreated?.();
        toast.success(data.summary.failed > 0
          ? `${data.summary.created} account(s) created, ${data.summary.failed} failed`
          : 'All student accounts were created');
      } else {
        toast.error(data.message || 'No student accounts were created');
      }
    } catch (err) {
      const message = err.response?.data?.message || 'Failed to create student accounts';
      setBulkSubmitError(message);
      toast.error(message);
    } finally {
      setSubmittingBulk(false);
    }
  };

  const retryBulkFailedRows = () => {
    const failed = bulkResult?.failed || [];
    if (failed.length === 0) return;
    setBulkRows(failed.map((row) => createRow(row)));
    setBulkRowErrors({});
    setBulkResult(null);
    setBulkSubmitError('');
    setBulkStep(3);
    setBulkRetryNote(`Retrying ${failed.length} failed row${failed.length === 1 ? '' : 's'}. Correct the details and submit again.`);
  };

  const bulkFieldCls = (rowId, field) => `
    ${inputCls}
    ${bulkRowErrors[rowId]?.[field] ? 'border-red-300 ring-1 ring-red-300' : ''}
  `;

  const bulkTitle = bulkStep === 1 ? 'Add group of students'
    : bulkStep === 2 ? 'Choose class or level'
      : bulkStep === 3 ? 'Enter student details'
        : bulkStep === 4 ? 'Review group'
          : 'Registration results';

  return (
    <Modal open={open} onClose={closeBulk} title={bulkTitle} size="xl">
      <div className="space-y-4">
        <div>
          <div className="flex items-center">
            {bulkStepMeta.map((step, index) => {
              const complete = bulkStep > step.number;
              const active = bulkStep === step.number;
              return (
                <React.Fragment key={step.number}>
                  <div className="flex items-center gap-2 min-w-0">
                    <span className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold shrink-0 ${
                      complete || active ? 'bg-[#3f6115] text-white' : 'bg-gray-100 text-gray-500'
                    } ${active ? 'ring-4 ring-green-100' : ''}`}>
                      {complete ? <Check className="h-4 w-4" aria-hidden="true" /> : step.number}
                    </span>
                    <span className={`hidden md:inline text-xs font-semibold ${
                      complete || active ? 'text-gray-800' : 'text-gray-500'
                    }`}>{step.label}</span>
                  </div>
                  {index < bulkStepMeta.length - 1 && (
                    <div className={`flex-1 h-0.5 mx-1.5 ${complete ? 'bg-[#3f6115]' : 'bg-gray-200'}`} />
                  )}
                </React.Fragment>
              );
            })}
          </div>
          <p className="md:hidden text-center text-xs font-semibold text-gray-500 mt-2">
            Step {bulkStep} of 5: {bulkStepMeta[bulkStep - 1].label}
          </p>
        </div>

        {bulkStep === 1 && (
          <div className="space-y-3">
            <div>
              <h3 className="text-sm font-bold text-gray-800">Which education category are these students in?</h3>
              <p className="text-xs text-gray-500 mt-0.5">
                Options come from the configured Educational Structure, not from a fixed list.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {categories.map((category) => {
                const selected = String(category.id) === String(bulkCategoryId);
                return (
                  <button
                    key={category.id}
                    type="button"
                    onClick={() => selectBulkCategory(category.id)}
                    className={`text-left rounded-xl border p-3.5 transition ${
                      selected
                        ? 'border-[#3f6115] bg-green-50 ring-2 ring-green-500/20'
                        : 'border-gray-200 hover:border-green-300 hover:bg-gray-50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="px-2 py-0.5 rounded-full text-2xs font-bold uppercase tracking-wide bg-gray-100 text-gray-600">
                        {category.pathway === 'VOCATIONAL' ? 'Technical & Vocational' : 'Secondary'}
                      </span>
                      <span className={`w-5 h-5 rounded-full border flex items-center justify-center text-2xs font-bold ${
                        selected ? 'bg-[#3f6115] border-[#3f6115] text-white' : 'border-gray-300 text-transparent'
                      }`}><Check className="h-3.5 w-3.5" aria-hidden="true" /></span>
                    </div>
                    <h4 className="mt-2 font-bold text-gray-800">{category.name}</h4>
                    {category.description && (
                      <p className="mt-1 text-xs text-gray-500 leading-relaxed">{category.description}</p>
                    )}
                  </button>
                );
              })}
            </div>
            {categories.length === 0 && (
              <p className="text-center py-8 text-sm text-gray-500 bg-gray-50 border border-dashed border-gray-200 rounded-xl">
                No education categories are configured. Add them in Members & Login first.
              </p>
            )}
            {bulkCategoryId && !categories.some((c) => String(c.id) === String(bulkCategoryId)) && (
              <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                The selected category is no longer available. Pick a current category to continue.
              </p>
            )}
            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-1">
              <button type="button" onClick={closeBulk} className="px-4 py-2 border border-gray-200 text-gray-600 rounded-lg text-sm font-medium hover:bg-gray-50 transition">Cancel</button>
              <button
                type="button"
                onClick={goToBulkStructure}
                disabled={!bulkCategoryId}
                className="px-4 py-2 bg-[#3f6115] text-white rounded-lg text-sm font-semibold hover:bg-green-700 transition disabled:opacity-60"
              >
                Continue
              </button>
            </div>
          </div>
        )}

        {bulkStep === 2 && (
          <div className="space-y-3">
            <div>
              <h3 className="text-sm font-bold text-gray-800">
                Choose {isVocational ? 'a vocational level' : 'a class'}
              </h3>
              <p className="text-xs text-gray-500 mt-0.5">
                Filtered to {chosenCategory?.name}. If this group needs a combination or program, select it here.
              </p>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
              {groupOptions.map((group) => {
                const selected = String(group.id) === String(bulkGroupId);
                return (
                  <button
                    key={group.id}
                    type="button"
                    onClick={() => selectBulkGroup(group.id)}
                    className={`text-left rounded-xl border p-3 transition ${
                      selected
                        ? 'border-[#3f6115] bg-green-50 ring-2 ring-green-500/20'
                        : isVocational
                          ? 'border-purple-200 bg-purple-50/30 hover:border-purple-300'
                          : 'border-blue-200 bg-blue-50/30 hover:border-blue-300'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-gray-800">{group.name}</span>
                      <span className={`w-5 h-5 rounded-full border flex items-center justify-center text-2xs font-bold ${
                        selected ? 'bg-[#3f6115] border-[#3f6115] text-white' : 'border-gray-300 text-transparent'
                      }`}><Check className="h-3.5 w-3.5" aria-hidden="true" /></span>
                    </div>
                    {group.description && (
                      <p className="mt-1 text-xs text-gray-500 truncate">{group.description}</p>
                    )}
                  </button>
                );
              })}
            </div>
            {groupOptions.length === 0 && (
              <p className="text-center py-8 text-sm text-gray-500 bg-gray-50 border border-dashed border-gray-200 rounded-xl">
                No {isVocational ? 'levels' : 'classes'} are configured under {chosenCategory?.name} yet.
              </p>
            )}

            {chosenGroup && itemOptions.length > 0 && (
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-gray-500 mb-2">
                  {isVocational ? 'Program' : 'Academic combination'}
                </p>
                <div className="flex flex-wrap gap-2">
                  {itemOptions.map((item) => {
                    const selected = String(item.id) === String(bulkItemId);
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => selectBulkItem(item.id)}
                        className={`px-3 py-1.5 rounded-lg border text-xs font-semibold transition ${
                          selected
                            ? 'border-[#3f6115] bg-[#3f6115] text-white'
                            : 'border-gray-200 text-gray-600 bg-white hover:bg-gray-50'
                        }`}
                      >
                        {item.name}{item.code ? ` (${item.code})` : ''}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
            {chosenGroup && itemOptions.length === 0 && (
              <p className="text-xs text-gray-500 bg-gray-50 border border-gray-100 rounded-lg px-3 py-2">
                No {isVocational ? 'program is' : 'academic combination is'} configured for {chosenGroup.name}. These students can continue without one.
              </p>
            )}

            {bulkFormError && <p className="text-xs text-red-600">{bulkFormError}</p>}
            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-1">
              <button type="button" onClick={closeBulk} className="px-4 py-2 border border-gray-200 text-gray-600 rounded-lg text-sm font-medium hover:bg-gray-50 transition">Cancel</button>
              <button
                type="button"
                onClick={() => { setBulkFormError(''); setBulkStep(1); }}
                className="px-4 py-2 border border-gray-200 text-gray-600 rounded-lg text-sm font-medium hover:bg-gray-50 transition"
              >
                Back
              </button>
              <button
                type="button"
                onClick={goToBulkStudents}
                disabled={!bulkGroupId || (itemOptions.length > 0 && !bulkItemId)}
                className="px-4 py-2 bg-[#3f6115] text-white rounded-lg text-sm font-semibold hover:bg-green-700 transition disabled:opacity-60"
              >
                Continue
              </button>
            </div>
          </div>
        )}

        {bulkStep === 3 && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-gray-800">Bulk student registration</h3>
                <p className="text-xs text-gray-500 mt-0.5">
                  {chosenCategory?.name} · {chosenGroup?.name}
                  {chosenItem ? ` · ${chosenItem.name}` : ''}
                </p>
              </div>
              <span className="text-2xs font-semibold uppercase tracking-wide text-[#3f6115] bg-green-50 border border-green-200 rounded-full px-2 py-0.5">
                Students only
              </span>
            </div>

            {bulkRetryNote && (
              <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                {bulkRetryNote}
              </p>
            )}

            <div className="overflow-x-auto border border-gray-200 rounded-xl">
              <table className="w-full min-w-[640px] divide-y divide-gray-100">
                <thead className="bg-gray-50">
                  <tr className="text-xs uppercase tracking-wide text-gray-500">
                    <th className="px-2 py-2 text-left font-semibold w-12">Row</th>
                    <th className="px-2 py-2 text-left font-semibold">First name</th>
                    <th className="px-2 py-2 text-left font-semibold">Last name</th>
                    <th className="px-2 py-2 text-left font-semibold">Email</th>
                    <th className="px-2 py-2 text-right font-semibold w-24">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-50">
                  {bulkRows.map((row, index) => {
                    const hasErrors = !!bulkRowErrors[row.id];
                    return (
                      <tr key={row.id} className={hasErrors ? 'bg-red-50/40' : ''}>
                        <td className="px-2 py-2 text-gray-500">{index + 1}</td>
                        <td className="px-2 py-2 align-top">
                          <input
                            value={row.first_name}
                            onChange={(e) => updateBulkRow(row.id, { first_name: e.target.value })}
                            placeholder="First name"
                            className={bulkFieldCls(row.id, 'first_name')}
                          />
                          {bulkRowErrors[row.id]?.first_name && (
                            <p className="text-xs text-red-600 mt-1">{bulkRowErrors[row.id].first_name}</p>
                          )}
                        </td>
                        <td className="px-2 py-2 align-top">
                          <input
                            value={row.last_name}
                            onChange={(e) => updateBulkRow(row.id, { last_name: e.target.value })}
                            placeholder="Last name"
                            className={bulkFieldCls(row.id, 'last_name')}
                          />
                          {bulkRowErrors[row.id]?.last_name && (
                            <p className="text-xs text-red-600 mt-1">{bulkRowErrors[row.id].last_name}</p>
                          )}
                        </td>
                        <td className="px-2 py-2 align-top">
                          <input
                            value={row.email}
                            onChange={(e) => updateBulkRow(row.id, { email: e.target.value })}
                            placeholder="student@example.com"
                            className={bulkFieldCls(row.id, 'email')}
                          />
                          {bulkRowErrors[row.id]?.email && (
                            <p className="text-xs text-red-600 mt-1">{bulkRowErrors[row.id].email}</p>
                          )}
                        </td>
                        <td className="px-2 py-2 text-right">
                          <button
                            type="button"
                            onClick={() => removeBulkRow(row.id)}
                            className="px-2.5 py-1 border border-red-200 text-red-500 rounded-lg text-xs font-medium hover:bg-red-50 transition"
                          >
                            Remove
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                  {bulkRows.length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-2 py-6 text-center text-sm text-gray-500">
                        No rows yet. Click Add Row to start the batch.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap justify-between items-center gap-2">
              <button
                type="button"
                onClick={addBulkRow}
                className="px-3 py-1.5 border border-gray-200 text-gray-600 rounded-lg text-xs font-medium hover:bg-gray-50 transition"
              >
                + Add Row
              </button>
              <div className="flex items-center gap-3 text-xs">
                <span className="text-gray-500">{enteredRows.length} student row{enteredRows.length === 1 ? '' : 's'}</span>
                {errorRowCount > 0 && (
                  <span className="text-red-600 font-semibold">{errorRowCount} row{errorRowCount === 1 ? '' : 's'} need correction.</span>
                )}
                {bulkFormError && <span className="text-red-600">{bulkFormError}</span>}
              </div>
            </div>

            <div className="rounded-xl border border-gray-200 bg-gray-50/50 p-3 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">Temporary password for all students *</label>
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={bulkPassword}
                    onChange={(e) => { setBulkPassword(e.target.value); setBulkPasswordError(''); }}
                    className={`${inputCls} ${bulkPasswordError ? 'border-red-300 ring-1 ring-red-300' : ''}`}
                    placeholder="At least 8 characters"
                  />
                  {bulkPasswordError && <p className="text-xs text-red-600 mt-1">{bulkPasswordError}</p>}
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">Confirm temporary password *</label>
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={bulkConfirmPassword}
                    onChange={(e) => { setBulkConfirmPassword(e.target.value); setBulkConfirmError(''); }}
                    className={`${inputCls} ${bulkConfirmError ? 'border-red-300 ring-1 ring-red-300' : ''}`}
                    placeholder="Enter the same password again"
                  />
                  {bulkConfirmError && <p className="text-xs text-red-600 mt-1">{bulkConfirmError}</p>}
                </div>
              </div>
              <p className="text-xs text-gray-500">
                This password is applied to every account created in this batch. For security it is never shown in the table, review step or result summary.
              </p>
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-1">
              <button type="button" onClick={closeBulk} className="px-4 py-2 border border-gray-200 text-gray-600 rounded-lg text-sm font-medium hover:bg-gray-50 transition">Cancel</button>
              <button
                type="button"
                onClick={() => { setBulkFormError(''); setBulkRetryNote(''); setBulkStep(2); }}
                className="px-4 py-2 border border-gray-200 text-gray-600 rounded-lg text-sm font-medium hover:bg-gray-50 transition"
              >
                Back
              </button>
              <button
                type="button"
                onClick={goToBulkReview}
                className="px-4 py-2 bg-[#3f6115] text-white rounded-lg text-sm font-semibold hover:bg-green-700 transition"
              >
                Continue
              </button>
            </div>
          </div>
        )}

        {bulkStep === 4 && (
          <div className="space-y-3">
            <div className="rounded-xl border border-gray-200 p-4">
              <h4 className="text-xs font-bold uppercase tracking-wide text-gray-500 mb-2">Education assignment</h4>
              <ReviewRow label="Educational category" value={chosenCategory?.name} />
              <ReviewRow
                label={isVocational ? 'Vocational level' : 'Class'}
                value={chosenGroup?.name}
              />
              <ReviewRow
                label={isVocational ? 'Program' : 'Academic combination'}
                value={chosenItem?.name || 'Not applicable'}
              />
              <ReviewRow label="Students to create" value={enteredRows.length} />
              <ReviewRow label="Temporary password" value="••••••••" />
            </div>

            <div className="rounded-xl border border-gray-200 p-4">
              <h4 className="text-xs font-bold uppercase tracking-wide text-gray-500 mb-2">Student rows</h4>
              <div className="overflow-x-auto border border-gray-100 rounded-lg">
                <table className="w-full min-w-[520px] divide-y divide-gray-100 text-sm">
                  <thead className="bg-gray-50 text-xs uppercase tracking-wide text-gray-500">
                    <tr>
                      <th className="px-2 py-2 text-left font-semibold w-12">Row</th>
                      <th className="px-2 py-2 text-left font-semibold">First name</th>
                      <th className="px-2 py-2 text-left font-semibold">Last name</th>
                      <th className="px-2 py-2 text-left font-semibold">Email</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-50">
                    {bulkRows.map((row, index) => hasAnyValue(row) && (
                      <tr key={row.id}>
                        <td className="px-2 py-2 text-gray-500">{index + 1}</td>
                        <td className="px-2 py-2">{row.first_name}</td>
                        <td className="px-2 py-2">{row.last_name}</td>
                        <td className="px-2 py-2">{row.email}</td>
                      </tr>
                    ))}
                    {enteredRows.length === 0 && (
                      <tr><td colSpan={4} className="px-2 py-4 text-center text-sm text-gray-500">No students entered.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {bulkSubmitError && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {bulkSubmitError}
              </div>
            )}

            <p className="text-xs text-gray-500 bg-gray-50 border border-gray-100 rounded-lg px-3 py-2">
              Each valid row creates one active student account with a QR card and the shared temporary password. Accounts must change that password at first sign-in.
            </p>

            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-1">
              <button type="button" onClick={closeBulk} className="px-4 py-2 border border-gray-200 text-gray-600 rounded-lg text-sm font-medium hover:bg-gray-50 transition">Cancel</button>
              <button
                type="button"
                onClick={() => { setBulkSubmitError(''); setBulkStep(3); }}
                className="px-4 py-2 border border-gray-200 text-gray-600 rounded-lg text-sm font-medium hover:bg-gray-50 transition"
              >
                Back
              </button>
              <button
                type="button"
                onClick={submitBulk}
                disabled={submittingBulk || enteredRows.length === 0}
                className="px-4 py-2 bg-[#3f6115] text-white rounded-lg text-sm font-semibold hover:bg-green-700 transition disabled:opacity-60"
              >
                {submittingBulk ? 'Creating...' : 'Create Student Accounts'}
              </button>
            </div>
          </div>
        )}

        {bulkStep === 5 && bulkResult && (() => {
          const summary = bulkResult.summary || { total: 0, created: 0, failed: 0 };
          const created = bulkResult.created || [];
          const failed = bulkResult.failed || [];
          const allOk = failed.length === 0;
          const someOk = created.length > 0 && failed.length > 0;

          return (
            <div className="space-y-3">
              <div className="text-center">
                <div className={`w-14 h-14 rounded-full flex items-center justify-center mx-auto ${
                  allOk ? 'bg-green-100 text-[#3f6115]' : someOk ? 'bg-amber-100 text-amber-700' : 'bg-red-100 text-red-600'
                }`}>
                  {allOk
                    ? <CircleCheck className="h-7 w-7" strokeWidth={1.9} aria-hidden="true" />
                    : someOk
                      ? <CircleAlert className="h-7 w-7" strokeWidth={1.9} aria-hidden="true" />
                      : <CircleX className="h-7 w-7" strokeWidth={1.9} aria-hidden="true" />}
                </div>
                <h3 className="mt-3 text-base font-bold text-gray-800">
                  {allOk ? 'All student accounts were created' : someOk ? 'Some student accounts were created' : 'No student accounts were created'}
                </h3>
                <p className="text-xs text-gray-500 mt-1">{bulkResult.message || `${summary.created} succeeded, ${summary.failed} failed.`}</p>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-xl border border-green-200 bg-green-50 p-3 text-center">
                  <p className="text-xs font-semibold uppercase tracking-wide text-green-700">Created</p>
                  <p className="text-xl font-bold text-green-700">{summary.created}</p>
                </div>
                <div className="rounded-xl border border-gray-200 bg-gray-50 p-3 text-center">
                  <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Requested</p>
                  <p className="text-xl font-bold text-gray-700">{summary.total}</p>
                </div>
                <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-center">
                  <p className="text-xs font-semibold uppercase tracking-wide text-red-600">Failed</p>
                  <p className="text-xl font-bold text-red-600">{summary.failed}</p>
                </div>
              </div>

              {created.length > 0 && (
                <div>
                  <h4 className="text-xs font-bold uppercase tracking-wide text-gray-500 mb-1.5">Created accounts</h4>
                  <div className="overflow-x-auto border border-gray-100 rounded-lg">
                    <table className="w-full min-w-[520px] divide-y divide-gray-100 text-sm">
                      <thead className="bg-gray-50 text-xs uppercase tracking-wide text-gray-500">
                        <tr>
                          <th className="px-2 py-2 text-left font-semibold">Row</th>
                          <th className="px-2 py-2 text-left font-semibold">Name</th>
                          <th className="px-2 py-2 text-left font-semibold">Email</th>
                          <th className="px-2 py-2 text-left font-semibold">Student ID</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-50">
                        {created.map((account) => (
                          <tr key={account.id || account.row}>
                            <td className="px-2 py-2 text-gray-500">{account.row}</td>
                            <td className="px-2 py-2">{account.first_name} {account.last_name}</td>
                            <td className="px-2 py-2 text-gray-500">{account.email}</td>
                            <td className="px-2 py-2 font-mono text-xs">{account.customer_id}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {failed.length > 0 && (
                <div>
                  <h4 className="text-xs font-bold uppercase tracking-wide text-gray-500 mb-1.5">Not created</h4>
                  <div className="overflow-x-auto border border-red-100 rounded-lg">
                    <table className="w-full min-w-[620px] divide-y divide-gray-100 text-sm">
                      <thead className="bg-red-50 text-xs uppercase tracking-wide text-red-600">
                        <tr>
                          <th className="px-2 py-2 text-left font-semibold">Row</th>
                          <th className="px-2 py-2 text-left font-semibold">Name</th>
                          <th className="px-2 py-2 text-left font-semibold">Email</th>
                          <th className="px-2 py-2 text-left font-semibold">Reason</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-red-50">
                        {failed.map((row) => (
                          <tr key={`${row.row}-${row.email || row.first_name || row.last_name}`}>
                            <td className="px-2 py-2 text-red-600">{row.row}</td>
                            <td className="px-2 py-2">{[row.first_name, row.last_name].filter(Boolean).join(' ') || '—'}</td>
                            <td className="px-2 py-2 text-gray-500">{row.email || '—'}</td>
                            <td className="px-2 py-2 text-red-600">{row.message}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              <div className="flex flex-col-reverse sm:flex-row sm:justify-center gap-2 pt-1">
                {failed.length > 0 && (
                  <button
                    type="button"
                    onClick={retryBulkFailedRows}
                    className="px-4 py-2 border border-amber-200 text-amber-700 bg-amber-50 rounded-lg text-sm font-semibold hover:bg-amber-100 transition"
                  >
                    Fix {failed.length} failed row{failed.length === 1 ? '' : 's'} and retry
                  </button>
                )}
                <button
                  type="button"
                  onClick={closeBulk}
                  className="px-4 py-2 bg-[#3f6115] text-white rounded-lg text-sm font-semibold hover:bg-green-700 transition"
                >
                  Done
                </button>
              </div>
            </div>
          );
        })()}
      </div>
    </Modal>
  );
};

export default BulkStudentsWizard;
