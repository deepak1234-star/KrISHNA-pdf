import { AlertTriangle, CheckCircle2, FileJson, Upload, X } from 'lucide-react';
import { useState } from 'react';
import { formatDate } from '../utils/formatters.js';

export default function BackupImportModal({ preview, fileName, onConfirm, onCancel }) {
  const [importMode, setImportMode] = useState('skip_duplicates');
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (!preview) return null;

  const handleConfirm = async () => {
    if (importMode === 'replace' && !confirmReplace) {
      setError('Please confirm that you want to replace all existing local data.');
      return;
    }
    setError('');
    setBusy(true);
    try {
      await onConfirm(importMode);
    } catch (err) {
      setError(err.message || 'Import failed.');
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <div className="w-full max-w-lg rounded-xl bg-white p-6 shadow-xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
              <FileJson className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">Import JSON Backup</h2>
              <p className="text-xs text-slate-500">
                {fileName} • Schema v{preview.schemaVersion}
                {preview.exportedAt ? ` • Exported ${formatDate(preview.exportedAt)}` : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-label="Close backup import modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 grid grid-cols-3 gap-2.5 text-center">
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
            <div className="text-lg font-bold text-slate-900">{preview.pdfs.length}</div>
            <div className="text-[11px] font-medium text-slate-500">PDFs</div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
            <div className="text-lg font-bold text-slate-900">{preview.quizzes.length}</div>
            <div className="text-[11px] font-medium text-slate-500">Saved Quizzes</div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
            <div className="text-lg font-bold text-slate-900">{preview.attempts.length}</div>
            <div className="text-[11px] font-medium text-slate-500">Quiz Attempts</div>
          </div>
        </div>

        {preview.totalDuplicates > 0 && (
          <div className="mt-3 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <span>
              Detected <strong>{preview.totalDuplicates}</strong> duplicate ID(s) already stored
              locally ({preview.duplicatePdfIds} PDF, {preview.duplicateQuizIds} quiz,{' '}
              {preview.duplicateAttemptIds} attempt).
            </span>
          </div>
        )}

        <div className="mt-4 space-y-2">
          <div className="text-xs font-semibold text-slate-700 uppercase">Import Mode</div>

          <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-slate-200 p-3 hover:bg-slate-50">
            <input
              type="radio"
              name="backupImportMode"
              value="skip_duplicates"
              checked={importMode === 'skip_duplicates'}
              onChange={() => {
                setImportMode('skip_duplicates');
                setConfirmReplace(false);
                setError('');
              }}
              className="mt-0.5"
            />
            <div>
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                Merge &amp; Skip Duplicates (Recommended)
              </div>
              <p className="text-[11px] text-slate-500">
                Preserves all existing data and adds only new records not already in IndexedDB.
              </p>
            </div>
          </label>

          <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-slate-200 p-3 hover:bg-slate-50">
            <input
              type="radio"
              name="backupImportMode"
              value="merge"
              checked={importMode === 'merge'}
              onChange={() => {
                setImportMode('merge');
                setConfirmReplace(false);
                setError('');
              }}
              className="mt-0.5"
            />
            <div>
              <div className="text-xs font-semibold text-slate-900">
                Merge &amp; Overwrite Matching IDs
              </div>
              <p className="text-[11px] text-slate-500">
                Keeps existing unique items and updates records whose IDs match the backup.
              </p>
            </div>
          </label>

          <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-rose-200 bg-rose-50/40 p-3 hover:bg-rose-50">
            <input
              type="radio"
              name="backupImportMode"
              value="replace"
              checked={importMode === 'replace'}
              onChange={() => {
                setImportMode('replace');
                setError('');
              }}
              className="mt-0.5"
            />
            <div>
              <div className="text-xs font-semibold text-rose-900">
                Replace All Local Data
              </div>
              <p className="text-[11px] text-rose-700">
                Clears all current PDFs, saved quizzes, and history before restoring this backup.
              </p>
            </div>
          </label>

          {importMode === 'replace' && (
            <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-900">
              <input
                type="checkbox"
                checked={confirmReplace}
                onChange={(e) => setConfirmReplace(e.target.checked)}
              />
              <span>I understand this will permanently overwrite all current local data.</span>
            </label>
          )}
        </div>

        {error && (
          <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
            {error}
          </div>
        )}

        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={handleConfirm}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
          >
            <Upload className="h-3.5 w-3.5" />
            {busy ? 'Importing...' : 'Restore Backup'}
          </button>
        </div>
      </div>
    </div>
  );
}
