import React from 'react';

const selectCls =
  'w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-green-500 focus:border-green-500';

// Pathway-aware selectors for a student's educational assignment.
// Secondary Education shows classes + academic combinations; Technical and
// Vocational Education shows levels + programs. The two pathways are never
// mixed, and the options come from the structure managed in Members & Login.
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
          className={selectCls}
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
              className={selectCls}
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
              className={selectCls}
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
              className={selectCls}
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
              className={selectCls}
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

export default EducationFields;
