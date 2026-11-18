import React, { useEffect, useMemo, useState } from 'react';
import Modal from '../common/Modal';
import { userService } from '../../services';
import { notifications as toast } from '../../utils/notifications';
import { Check, CircleAlert, CircleCheck, CircleX } from 'lucide-react';

const selectCls =
  'w-full px-3 py-2 border border-gray-200 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-green-500 focus:border-green-500';

const transferStepMeta = [
  { number: 1, label: 'Source class' },
  { number: 2, label: 'Destination' },
  { number: 3, label: 'Review' },
  { number: 4, label: 'Results' }
];

const TransferReviewRow = ({ label, value }) => (
  <div className="flex items-start justify-between gap-4 py-1.5 border-b border-gray-100 last:border-0">
    <span className="text-xs font-semibold uppercase tracking-wide text-gray-500 shrink-0">{label}</span>
    <span className="text-sm text-gray-800 text-right break-words">{value || '—'}</span>
  </div>
);

// Guided bulk class transfer for STUDENT accounts selected inside Managed
// Accounts. Step 1 is automatic (the class list the librarian browsed), step 2
// picks the destination anywhere in the Educational Structure, step 3 reviews,
// and step 4 reports per-student outcomes from the actual backend response.
const BulkTransferWizard = ({
  open,
  onClose,
  students = [],
  sourceCategory = null,
  sourceGroup = null,
  sourceItem = null,
  categories = [],
  classes = [],
  combinations = [],
  levels = [],
  programs = [],
  onCompleted
}) => {
  const [transferStep, setTransferStep] = useState(1);
  const [destCategoryId, setDestCategoryId] = useState('');
  const [destGroupId, setDestGroupId] = useState('');
  const [destItemId, setDestItemId] = useState('');
  const [transferError, setTransferError] = useState('');
  const [transferBusy, setTransferBusy] = useState(false);
  const [transferResult, setTransferResult] = useState(null);

  useEffect(() => {
    if (!open) return;
    setTransferStep(1);
    setDestCategoryId('');
    setDestGroupId('');
    setDestItemId('');
    setTransferError('');
    setTransferBusy(false);
    setTransferResult(null);
  }, [open]);

  const destCategory = categories.find((c) => String(c.id) === String(destCategoryId));
  const destPathway = destCategory?.pathway || '';
  const destGroupSource = destPathway === 'VOCATIONAL' ? levels : classes;
  const destGroups = destCategory
    ? destGroupSource.filter((g) => String(g.educational_category_id) === String(destCategoryId))
    : [];
  const destGroup = destGroups.find((g) => String(g.id) === String(destGroupId));
  const destItems = destGroup
    ? (destPathway === 'VOCATIONAL'
      ? programs.filter((p) => String(p.vocational_level_id) === String(destGroup.id))
      : combinations.filter((c) => String(c.secondary_class_id) === String(destGroup.id)))
    : [];
  const destItem = destItems.find((i) => String(i.id) === String(destItemId));

  const sourceLabel = [
    sourceCategory?.name,
    sourceGroup?.name,
    sourceItem?.name
  ].filter(Boolean).join(' · ') || 'No assignment';

  const destinationLabel = [
    destCategory?.name,
    destGroup?.name,
    destItem?.name
  ].filter(Boolean).join(' · ') || 'Not selected yet';

  const sameDestination = useMemo(() => (
    sourceCategory && destCategory
      && String(sourceCategory.id) === String(destCategoryId)
      && String(sourceGroup?.id || '') === String(destGroupId)
      && String(sourceItem?.id || '') === String(destItemId)
  ), [sourceCategory, sourceGroup, sourceItem, destCategoryId, destGroupId, destItemId]);

  // A selected student can only transfer together with their source class. If
  // the class list changed since the selection was made, flag them instead of
  // silently moving students the librarian did not see.
  const eligibleStudents = useMemo(() => students.filter((s) => (
    sourceCategory?.pathway === 'VOCATIONAL'
      ? String(s.vocational_level_id || '') === String(sourceGroup?.id || '')
      : String(s.secondary_class_id || '') === String(sourceGroup?.id || '')
  )), [students, sourceCategory, sourceGroup]);
  const ineligibleStudents = useMemo(() => students.filter(
    (s) => !eligibleStudents.some((e) => e.id === s.id)
  ), [students, eligibleStudents]);

  const selectDestCategory = (id) => {
    if (String(id) === String(destCategoryId)) return;
    setDestCategoryId(String(id));
    setDestGroupId('');
    setDestItemId('');
    setTransferError('');
  };

  const selectDestGroup = (id) => {
    if (String(id) === String(destGroupId)) return;
    setDestGroupId(String(id));
    setDestItemId('');
    setTransferError('');
  };

  const selectDestItem = (id) => {
    if (String(id) === String(destItemId)) return;
    setDestItemId(String(id));
    setTransferError('');
  };

  const goToDestination = () => {
    setTransferError('');
    setTransferStep(2);
  };

  const goToReview = () => {
    if (!destCategory) {
      setTransferError('Select a destination educational category.');
      return;
    }
    if (!destGroup) {
      setTransferError(destPathway === 'VOCATIONAL' ? 'Select a destination level.' : 'Select a destination class.');
      return;
    }
    if (destItems.length > 0 && !destItemId) {
      setTransferError(destPathway === 'VOCATIONAL' ? 'Select a destination program.' : 'Select an academic combination.');
      return;
    }
    if (sameDestination) {
      setTransferError('The destination is the same as the source class. Choose a different class or level.');
      return;
    }
    setTransferError('');
    setTransferStep(3);
  };

  const confirmTransfer = async () => {
    if (eligibleStudents.length === 0) {
      setTransferError('None of the selected students can be transferred. Reload the class list and select them again.');
      return;
    }
    setTransferBusy(true);
    setTransferError('');
    try {
      const res = await userService.bulkTransferStudents({
        student_ids: eligibleStudents.map((s) => s.id),
        educational_category_id: destCategory.id,
        secondary_class_id: destPathway === 'VOCATIONAL' ? null : (destGroup.id || null),
        academic_combination_id: destPathway === 'VOCATIONAL' ? null : (destItemId || null),
        vocational_level_id: destPathway === 'VOCATIONAL' ? (destGroup.id || null) : null,
        vocational_program_id: destPathway === 'VOCATIONAL' ? (destItemId || null) : null,
        source_secondary_class_id: sourceCategory?.pathway === 'VOCATIONAL' ? null : (sourceGroup?.id || null),
        source_vocational_level_id: sourceCategory?.pathway === 'VOCATIONAL' ? (sourceGroup?.id || null) : null
      });
      const data = res.data || { summary: {}, transferred: [], failed: [] };
      setTransferResult(data);
      setTransferStep(4);
      // Refresh the Managed Accounts lists right after a successful transfer but
  // keep the wizard open so the librarian can read the per-student results.
  // The wizard closes itself when the librarian clicks Done.
  if (data.summary?.transferred > 0) {
        onCompleted?.();
        toast.success(data.summary.failed > 0
          ? `${data.summary.transferred} student(s) transferred, ${data.summary.failed} failed`
          : `All ${data.summary.transferred} student(s) transferred`);
      } else {
        toast.error(data.message || 'No students were transferred');
      }
    } catch (err) {
      const message = err.response?.data?.message || 'The transfer failed';
      setTransferError(message);
      toast.error(message);
    } finally {
      setTransferBusy(false);
    }
  };

  const closeTransfer = () => {
    if (transferBusy) return;
    onClose?.();
  };

  const transferTitle = transferStep === 1 ? 'Transfer / promote students'
    : transferStep === 2 ? 'Choose destination class'
      : transferStep === 3 ? 'Review transfer'
        : 'Transfer results';

  return (
    <Modal open={open} onClose={closeTransfer} title={transferTitle} size="lg">
      <div className="space-y-4">
        <div>
          <div className="flex items-center">
            {transferStepMeta.map((step, index) => {
              const complete = transferStep > step.number;
              const active = transferStep === step.number;
              return (
                <React.Fragment key={step.number}>
                  <div className="flex items-center gap-2 min-w-0">
                    <span className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold shrink-0 ${
                      complete || active ? 'bg-[#3f6115] text-white' : 'bg-gray-100 text-gray-500'
                    } ${active ? 'ring-4 ring-green-100' : ''}`}>
                      {complete ? <Check className="h-4 w-4" aria-hidden="true" /> : step.number}
                    </span>
                    <span className={`hidden md:inline text-xs font-semibold whitespace-nowrap ${
                      complete || active ? 'text-gray-800' : 'text-gray-500'
                    }`}>{step.label}</span>
                  </div>
                  {index < transferStepMeta.length - 1 && (
                    <div className={`flex-1 h-0.5 mx-1.5 ${complete ? 'bg-[#3f6115]' : 'bg-gray-200'}`} />
                  )}
                </React.Fragment>
              );
            })}
          </div>
          <p className="md:hidden text-center text-xs font-semibold text-gray-500 mt-2">
            Step {transferStep} of 4: {transferStepMeta[transferStep - 1].label}
          </p>
        </div>

        {transferStep === 1 && (
          <div className="space-y-3">
            <div>
              <h3 className="text-sm font-bold text-gray-800">Source class</h3>
              <p className="text-xs text-gray-500 mt-0.5">
                Read from the class list you are viewing in Managed Accounts.
              </p>
            </div>
            <div className="rounded-xl border border-gray-200 bg-gray-50/60 p-4">
              <TransferReviewRow label="Educational category" value={sourceCategory?.name} />
              <TransferReviewRow
                label={sourceCategory?.pathway === 'VOCATIONAL' ? 'Vocational level' : 'Class'}
                value={sourceGroup?.name}
              />
              <TransferReviewRow
                label={sourceCategory?.pathway === 'VOCATIONAL' ? 'Program' : 'Academic combination'}
                value={sourceItem?.name || 'All students in this level'}
              />
              <TransferReviewRow label="Students selected" value={students.length} />
            </div>
            <div className="rounded-xl border border-blue-100 bg-blue-50/50 p-3">
              <p className="text-xs text-blue-800">
                Selected students: {students.map((s) => `${s.first_name} ${s.last_name}`).join(', ')}
              </p>
              <p className="text-xs text-blue-700 mt-1">
                Accounts, student IDs, login credentials and borrowing history are preserved — only the class assignment changes.
              </p>
            </div>
            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-1">
              <button type="button" onClick={closeTransfer} className="px-4 py-2 border border-gray-200 text-gray-600 rounded-lg text-sm font-medium hover:bg-gray-50 transition">Cancel</button>
              <button
                type="button"
                onClick={goToDestination}
                className="px-4 py-2 bg-[#3f6115] text-white rounded-lg text-sm font-semibold hover:bg-green-700 transition"
              >
                Continue
              </button>
            </div>
          </div>
        )}

        {transferStep === 2 && (
          <div className="space-y-3">
            <div>
              <h3 className="text-sm font-bold text-gray-800">Destination class or level</h3>
              <p className="text-xs text-gray-500 mt-0.5">
                Promote students to the next class or authorize a transfer to another class anywhere in the structure.
              </p>
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">Destination educational category *</label>
              <select
                value={destCategoryId}
                onChange={(e) => selectDestCategory(e.target.value)}
                className={selectCls}
              >
                <option value="">— Select category —</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}{c.pathway === 'VOCATIONAL' ? ' (Technical & Vocational)' : ' (Secondary)'}
                  </option>
                ))}
              </select>
            </div>

            {destCategory && (
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">
                  Destination {destPathway === 'VOCATIONAL' ? 'level' : 'class'} *
                </label>
                <select
                  value={destGroupId}
                  onChange={(e) => selectDestGroup(e.target.value)}
                  className={selectCls}
                >
                  <option value="">— Select {destPathway === 'VOCATIONAL' ? 'level' : 'class'} —</option>
                  {destGroups.map((g) => (
                    <option key={g.id} value={g.id}>{g.name}</option>
                  ))}
                </select>
              </div>
            )}

            {destGroup && destItems.length > 0 && (
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">
                  Destination {destPathway === 'VOCATIONAL' ? 'program' : 'academic combination'} *
                </label>
                <select
                  value={destItemId}
                  onChange={(e) => selectDestItem(e.target.value)}
                  className={selectCls}
                >
                  <option value="">— Select —</option>
                  {destItems.map((item) => (
                    <option key={item.id} value={item.id}>{item.name}</option>
                  ))}
                </select>
              </div>
            )}

            {destGroup && destItems.length === 0 && (
              <p className="text-xs text-gray-500 bg-gray-50 border border-gray-100 rounded-lg px-3 py-2">
                No {destPathway === 'VOCATIONAL' ? 'programs are' : 'academic combinations are'} configured for {destGroup.name}. Students continue without one.
              </p>
            )}

            {sameDestination && (
              <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                The selected destination matches the source class. Pick a different class or level to move these students.
              </p>
            )}

            {transferError && <p className="text-xs text-red-600">{transferError}</p>}

            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-1">
              <button type="button" onClick={closeTransfer} className="px-4 py-2 border border-gray-200 text-gray-600 rounded-lg text-sm font-medium hover:bg-gray-50 transition">Cancel</button>
              <button
                type="button"
                onClick={() => { setTransferError(''); setTransferStep(1); }}
                className="px-4 py-2 border border-gray-200 text-gray-600 rounded-lg text-sm font-medium hover:bg-gray-50 transition"
              >
                Back
              </button>
              <button
                type="button"
                onClick={goToReview}
                className="px-4 py-2 bg-[#3f6115] text-white rounded-lg text-sm font-semibold hover:bg-green-700 transition"
              >
                Continue
              </button>
            </div>
          </div>
        )}

        {transferStep === 3 && (
          <div className="space-y-3">
            <div className="rounded-xl border border-gray-200 p-4">
              <h4 className="text-xs font-bold uppercase tracking-wide text-gray-500 mb-2">Transfer summary</h4>
              <TransferReviewRow label="Students to transfer" value={eligibleStudents.length} />
              {ineligibleStudents.length > 0 && (
                <TransferReviewRow label="Not transferable" value={ineligibleStudents.length} />
              )}
              <TransferReviewRow label="Source class" value={sourceLabel} />
              <TransferReviewRow label="Destination" value={destinationLabel} />
            </div>

            {ineligibleStudents.length > 0 && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2">
                <p className="text-xs text-amber-800 font-semibold mb-1">
                  {ineligibleStudents.length} student{ineligibleStudents.length === 1 ? ' is' : 's are'} no longer in the source class and cannot be transferred:
                </p>
                <ul className="text-xs text-amber-800 list-disc list-inside">
                  {ineligibleStudents.map((s) => (
                    <li key={s.id}>
                      {s.first_name} {s.last_name} — currently in {[
                        s.educational_category_name,
                        s.secondary_class_name || s.vocational_level_name
                      ].filter(Boolean).join(' · ') || 'no class'}. Reload the class list and select again.
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="rounded-xl border border-gray-200 p-4">
              <h4 className="text-xs font-bold uppercase tracking-wide text-gray-500 mb-2">Students</h4>
              <div className="overflow-x-auto border border-gray-100 rounded-lg">
                <table className="w-full min-w-[480px] divide-y divide-gray-100 text-sm">
                  <thead className="bg-gray-50 text-xs uppercase tracking-wide text-gray-500">
                    <tr>
                      <th className="px-2 py-2 text-left font-semibold">Student</th>
                      <th className="px-2 py-2 text-left font-semibold">Student ID</th>
                      <th className="px-2 py-2 text-left font-semibold">Current class</th>
                      <th className="px-2 py-2 text-left font-semibold">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-50">
                    {students.map((s) => {
                      const eligible = eligibleStudents.some((e) => e.id === s.id);
                      return (
                        <tr key={s.id}>
                          <td className="px-2 py-2">{s.first_name} {s.last_name}</td>
                          <td className="px-2 py-2 font-mono text-xs">{s.customer_id}</td>
                          <td className="px-2 py-2 text-gray-500">
                            {[
                              s.educational_category_name,
                              s.secondary_class_name || s.vocational_level_name,
                              s.academic_combination_name || s.vocational_program_name
                            ].filter(Boolean).join(' · ') || 'Unassigned'}
                          </td>
                          <td className="px-2 py-2">
                            <span className={`px-1.5 py-0.5 rounded text-2xs font-bold uppercase ${
                              eligible ? 'bg-green-100 text-green-700' : 'bg-amber-100 text-amber-800'
                            }`}>
                              {eligible ? 'Eligible' : 'Not in source class'}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {sameDestination && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                The destination matches the source class. Go back and choose a different destination.
              </div>
            )}
            {transferError && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{transferError}</div>
            )}

            <p className="text-xs text-gray-500 bg-gray-50 border border-gray-100 rounded-lg px-3 py-2">
              Students keep their account, student ID, password and borrowing history. Their class counts on the Patron page and Managed Accounts update immediately after the transfer.
            </p>

            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-1">
              <button type="button" onClick={closeTransfer} className="px-4 py-2 border border-gray-200 text-gray-600 rounded-lg text-sm font-medium hover:bg-gray-50 transition">Cancel</button>
              <button
                type="button"
                onClick={() => { setTransferError(''); setTransferStep(2); }}
                className="px-4 py-2 border border-gray-200 text-gray-600 rounded-lg text-sm font-medium hover:bg-gray-50 transition"
              >
                Back
              </button>
              <button
                type="button"
                onClick={confirmTransfer}
                disabled={transferBusy || sameDestination || eligibleStudents.length === 0}
                className="px-4 py-2 bg-[#3f6115] text-white rounded-lg text-sm font-semibold hover:bg-green-700 transition disabled:opacity-60"
              >
                {transferBusy ? 'Transferring...' : 'Confirm Transfer'}
              </button>
            </div>
          </div>
        )}

        {transferStep === 4 && transferResult && (() => {
          const tSummary = transferResult.summary || { total: 0, transferred: 0, failed: 0 };
          const tTransferred = transferResult.transferred || [];
          const tFailed = transferResult.failed || [];
          const tAllOk = tFailed.length === 0;
          const tSomeOk = tTransferred.length > 0 && tFailed.length > 0;

          return (
            <div className="space-y-3">
              <div className="text-center">
                <div className={`w-14 h-14 rounded-full flex items-center justify-center mx-auto text-2xl font-bold ${
                  tAllOk ? 'bg-green-100 text-[#3f6115]' : tSomeOk ? 'bg-amber-100 text-amber-700' : 'bg-red-100 text-red-600'
                }`}>
                  {tAllOk
                    ? <CircleCheck className="h-7 w-7" strokeWidth={1.9} aria-hidden="true" />
                    : tSomeOk
                      ? <CircleAlert className="h-7 w-7" strokeWidth={1.9} aria-hidden="true" />
                      : <CircleX className="h-7 w-7" strokeWidth={1.9} aria-hidden="true" />}
                </div>
                <h3 className="mt-3 text-base font-bold text-gray-800">
                  {tAllOk ? 'Transfer complete' : tSomeOk ? 'Transfer partially complete' : 'No students were transferred'}
                </h3>
                <p className="text-xs text-gray-500 mt-1">
                  {transferResult.message || `${tSummary.transferred} transferred, ${tSummary.failed} failed.`}
                </p>
              </div>

              {tTransferred.length > 0 && (
                <div>
                  <h4 className="text-xs font-bold uppercase tracking-wide text-gray-500 mb-1.5">
                    Transferred to {tTransferred[0]?.to}
                  </h4>
                  <div className="overflow-x-auto border border-gray-100 rounded-lg">
                    <table className="w-full min-w-[480px] divide-y divide-gray-100 text-sm">
                      <thead className="bg-gray-50 text-xs uppercase tracking-wide text-gray-500">
                        <tr>
                          <th className="px-2 py-2 text-left font-semibold">Student</th>
                          <th className="px-2 py-2 text-left font-semibold">Student ID</th>
                          <th className="px-2 py-2 text-left font-semibold">From</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-50">
                        {tTransferred.map((s) => (
                          <tr key={s.id}>
                            <td className="px-2 py-2">{s.name}</td>
                            <td className="px-2 py-2 font-mono text-xs">{s.customer_id}</td>
                            <td className="px-2 py-2 text-gray-500">{s.from}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {tFailed.length > 0 && (
                <div>
                  <h4 className="text-xs font-bold uppercase tracking-wide text-gray-500 mb-1.5">Not transferred</h4>
                  <div className="overflow-x-auto border border-red-100 rounded-lg">
                    <table className="w-full min-w-[480px] divide-y divide-gray-100 text-sm">
                      <thead className="bg-red-50 text-xs uppercase tracking-wide text-red-600">
                        <tr>
                          <th className="px-2 py-2 text-left font-semibold">Student</th>
                          <th className="px-2 py-2 text-left font-semibold">Reason</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-red-50">
                        {tFailed.map((s) => (
                          <tr key={s.id || s.email}>
                            <td className="px-2 py-2">{s.name}</td>
                            <td className="px-2 py-2 text-red-600">{s.message}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              <div className="flex justify-center pt-1">
                <button
                  type="button"
                  onClick={closeTransfer}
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

export default BulkTransferWizard;
