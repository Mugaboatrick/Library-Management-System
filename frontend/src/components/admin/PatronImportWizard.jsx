import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Download, FileSpreadsheet, Loader2, Upload } from 'lucide-react';
import Modal from '../common/Modal';
import { userService } from '../../services';
import { notifications as toast } from '../../utils/notifications';
import {
  downloadPatronImportErrorReport,
  downloadPatronImportTemplate
} from '../../utils/patronImportTemplate';

const PatronImportWizard = ({
  open,
  onClose,
  categories,
  classes,
  combinations,
  levels,
  programs,
  onImported
}) => {
  const fileInput = useRef(null);
  const [file, setFile] = useState(null);
  const [commonPassword, setCommonPassword] = useState('');
  const [preview, setPreview] = useState(null);
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState('');
  const [uploadProgress, setUploadProgress] = useState(0);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setFile(null);
    setCommonPassword('');
    setPreview(null);
    setResult(null);
    setBusy('');
    setUploadProgress(0);
    setError('');
  }, [open]);

  const downloadTemplate = async () => {
    try {
      await downloadPatronImportTemplate({ categories, classes, combinations, levels, programs });
    } catch (err) {
      toast.error('Could not generate the Excel template');
    }
  };

  const chooseFile = (event) => {
    const selected = event.target.files?.[0] || null;
    setFile(selected);
    setPreview(null);
    setResult(null);
    setError('');
    setUploadProgress(0);
  };

  const validate = async (event) => {
    event.preventDefault();
    if (!file) {
      setError('Choose the completed .xlsx workbook first.');
      return;
    }
    setBusy('preview');
    setUploadProgress(0);
    setPreview(null);
    setResult(null);
    setError('');
    try {
      const response = await userService.previewPatronImport(file, commonPassword, (event) => {
        if (event.total) setUploadProgress(Math.round((event.loaded / event.total) * 100));
      });
      setPreview(response.data);
    } catch (err) {
      setError(err.response?.data?.message || 'Could not validate this workbook.');
    } finally {
      setBusy('');
    }
  };

  const importAccounts = async () => {
    if (!file || !preview?.summary?.valid) return;
    setBusy('import');
    setUploadProgress(0);
    setResult(null);
    setError('');
    try {
      const response = await userService.importPatrons(file, commonPassword, (event) => {
        if (event.total) setUploadProgress(Math.round((event.loaded / event.total) * 100));
      });
      setResult(response.data);
      onImported?.();
    } catch (err) {
      setError(err.response?.data?.message || 'Could not import accounts from this workbook.');
    } finally {
      setBusy('');
    }
  };

  const failedRows = result?.failed || preview?.records?.filter((row) => row.errors?.length) || [];
  const downloadErrors = async () => {
    try {
      await downloadPatronImportErrorReport(failedRows);
    } catch {
      toast.error('Could not generate the error report');
    }
  };

  return (
    <Modal open={open} onClose={busy ? () => {} : onClose} title="Import Patrons from Excel" size="xl">
      <div className="space-y-5">
        <div className="rounded-xl border border-emerald-100 bg-emerald-50/60 p-4">
          <div className="flex items-start gap-3">
            <FileSpreadsheet className="mt-0.5 h-5 w-5 shrink-0 text-[#3f6115]" aria-hidden="true" />
            <div className="flex-1">
              <p className="font-semibold text-gray-800">Download the live template</p>
              <p className="mt-1 text-sm text-gray-600">
                Includes separate Students, Teachers and Guests sheets with configured education options.
              </p>
              <button
                type="button"
                onClick={downloadTemplate}
                className="mt-3 inline-flex items-center gap-2 rounded-lg border border-[#3f6115] bg-white px-3 py-2 text-sm font-semibold text-[#3f6115] hover:bg-green-50"
              >
                <Download className="h-4 w-4" aria-hidden="true" /> Download Excel Template
              </button>
            </div>
          </div>
        </div>

        <form onSubmit={validate} className="space-y-3">
          <label className="block text-sm font-semibold text-gray-700" htmlFor="patron-import-file">
            Upload completed Excel file (.xlsx)
          </label>
          <input
            ref={fileInput}
            id="patron-import-file"
            type="file"
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={chooseFile}
            disabled={!!busy}
            className="block w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm file:mr-3 file:rounded-md file:border-0 file:bg-green-50 file:px-3 file:py-1.5 file:font-semibold file:text-[#3f6115]"
          />
          {file && <p className="text-xs text-gray-500">{file.name}</p>}

          <div>
            <label className="mb-1 block text-sm font-semibold text-gray-700" htmlFor="patron-common-password">
              Common temporary password <span className="font-normal text-gray-500">(optional)</span>
            </label>
            <input
              id="patron-common-password"
              type="password"
              autoComplete="new-password"
              value={commonPassword}
              onChange={(event) => {
                setCommonPassword(event.target.value);
                setPreview(null);
                setResult(null);
              }}
              disabled={!!busy}
              placeholder="Used only for rows with a blank password cell"
              className="w-full rounded-lg border border-gray-200 px-3 py-2 text-sm focus:border-green-500 focus:outline-none focus:ring-2 focus:ring-green-500"
            />
            <p className="mt-1 text-xs text-gray-500">
              Passwords must be at least 8 characters. Use either a password in each row or this common password.
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <p className="text-xs text-gray-500">The server checks required fields, duplicates and education relationships.</p>
            <button
              type="submit"
              disabled={!!busy || !file}
              className="inline-flex items-center gap-2 rounded-lg bg-[#3f6115] px-4 py-2 text-sm font-semibold text-white hover:bg-green-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy === 'preview' ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
              {busy === 'preview' ? 'Validating...' : 'Preview & Validate'}
            </button>
          </div>
        </form>

        {!!busy && (
          <div role="status" aria-live="polite" className="space-y-2 rounded-lg border border-blue-100 bg-blue-50 p-3">
            <div className="flex items-center gap-2 text-sm font-medium text-blue-800">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              {busy === 'preview'
                ? (uploadProgress < 100 ? `Uploading workbook (${uploadProgress}%)...` : 'Checking every row against the live library data...')
                : (uploadProgress < 100 ? `Uploading workbook (${uploadProgress}%)...` : 'Creating accounts in safe batches...')}
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-blue-100">
              {uploadProgress < 100
                ? <div className="h-full bg-blue-600 transition-all" style={{ width: `${uploadProgress}%` }} />
                : <div className="h-full w-1/3 animate-pulse rounded-full bg-blue-600" />}
            </div>
          </div>
        )}

        {error && (
          <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> {error}
          </div>
        )}

        {preview && !result && (
          <section aria-label="Import preview" className="space-y-3">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
              {[
                ['Records', preview.summary.total],
                ['Valid', preview.summary.valid],
                ['Invalid', preview.summary.invalid],
                ['Duplicates', preview.summary.duplicates],
                ['Missing info', preview.summary.missing]
              ].map(([label, value]) => (
                <div key={label} className="rounded-lg border border-gray-200 bg-gray-50 p-3">
                  <p className="text-xs font-medium text-gray-500">{label}</p>
                  <p className="text-xl font-bold text-gray-800">{value}</p>
                </div>
              ))}
            </div>
            <div className="max-h-64 overflow-auto rounded-lg border border-gray-200">
              <table className="min-w-full text-left text-xs">
                <thead className="sticky top-0 bg-gray-50 text-gray-600">
                  <tr>
                    <th className="px-3 py-2">Worksheet / Row</th>
                    <th className="px-3 py-2">Type</th>
                    <th className="px-3 py-2">Patron</th>
                    <th className="px-3 py-2">Validation</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {preview.records.map((record) => (
                    <tr key={`${record.sheet}-${record.row}`}>
                      <td className="whitespace-nowrap px-3 py-2">{record.sheet} · {record.row}</td>
                      <td className="px-3 py-2">{record.role}</td>
                      <td className="px-3 py-2">{record.first_name} {record.last_name}<br /><span className="text-gray-500">{record.email}</span></td>
                      <td className={`px-3 py-2 ${record.errors.length ? 'text-red-700' : 'text-green-700'}`}>
                        {record.errors.length ? record.errors.join('; ') : 'Ready'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {preview.records.some((record) => record.errors.length > 0) && (
              <button type="button" onClick={downloadErrors} className="text-sm font-semibold text-[#3f6115] underline">
                Download rows requiring correction
              </button>
            )}
            <div className="flex justify-end border-t border-gray-100 pt-4">
              <button
                type="button"
                onClick={importAccounts}
                disabled={!preview.summary.valid || !!busy}
                className="inline-flex items-center gap-2 rounded-lg bg-[#3f6115] px-5 py-2.5 text-sm font-semibold text-white hover:bg-green-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Upload className="h-4 w-4" aria-hidden="true" /> Import Accounts ({preview.summary.valid})
              </button>
            </div>
          </section>
        )}

        {result && (
          <section aria-label="Import results" className="space-y-4 rounded-xl border border-gray-200 p-4">
            <div className="flex items-center gap-2">
              {result.summary.created > 0
                ? <CheckCircle2 className="h-5 w-5 text-green-700" aria-hidden="true" />
                : <AlertCircle className="h-5 w-5 text-amber-600" aria-hidden="true" />}
              <h4 className="font-semibold text-gray-800">Import results</h4>
            </div>
            <p className="text-sm text-gray-600">{result.message}</p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
              {[
                ['Submitted', result.summary.total],
                ['Created', result.summary.created],
                ['Failed', result.summary.failed],
                ['Duplicates', result.summary.duplicates],
                ['Needs correction', result.summary.needs_correction]
              ].map(([label, value]) => (
                <div key={label} className="rounded-lg bg-gray-50 p-3">
                  <p className="text-xs text-gray-500">{label}</p>
                  <p className="text-lg font-bold text-gray-800">{value}</p>
                </div>
              ))}
            </div>
            {failedRows.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3">
                <p className="text-sm text-amber-900">Download the failed rows, correct the workbook, then upload it again.</p>
                <button type="button" onClick={downloadErrors} className="text-sm font-semibold text-[#3f6115] underline">
                  Download Error Report
                </button>
              </div>
            )}
            <div className="flex justify-end">
              <button type="button" onClick={onClose} className="rounded-lg bg-[#3f6115] px-4 py-2 text-sm font-semibold text-white">
                Done
              </button>
            </div>
          </section>
        )}
      </div>
    </Modal>
  );
};

export default PatronImportWizard;
