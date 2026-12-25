import {
  ArrowRight,
  Award,
  BookOpen,
  Download,
  FileText,
  History,
  Sparkles,
  Upload,
} from 'lucide-react';
import { useRef, useState } from 'react';
import { formatDate, formatDuration } from '../utils/formatters.js';

export default function DashboardView({
  pdfs,
  quizzes,
  attempts,
  onNavigate,
  onStartQuiz,
  onOpenGeneratorWithPdf,
  onViewAttempt,
  onExportBackup,
  onImportBackup,
}) {
  const fileInputRef = useRef(null);
  const [backupMsg, setBackupMsg] = useState(null);

  const avgAccuracy =
    attempts.length > 0
      ? Math.round(attempts.reduce((sum, a) => sum + (a.accuracy || 0), 0) / attempts.length)
      : 0;

  const handleImportFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBackupMsg(null);
    try {
      const summary = await onImportBackup(file);
      if (summary) {
        setBackupMsg({
          type: 'success',
          text: `Imported ${summary.pdfsImported} PDF(s), ${summary.quizzesImported} quiz(zes), and ${summary.attemptsImported} attempt(s)${
            summary.skippedDuplicates > 0 ? ` (${summary.skippedDuplicates} duplicate(s) skipped)` : ''
          }.`,
        });
      }
    } catch (err) {
      setBackupMsg({ type: 'error', text: err.message || 'Failed to import backup.' });
    } finally {
      e.target.value = '';
    }
  };

  return (
    <div className="space-y-6">
      {/* Hero Banner */}
      <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
        <div className="flex flex-col justify-between gap-4 md:flex-row md:items-center">
          <div>
            <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">
              PDF-to-Quiz Study Dashboard
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              Upload educational PDFs, preview extracted text, and generate exam-style questions offline using rule-based analysis.
            </p>
          </div>
          <div className="flex flex-wrap gap-2.5">
            <button
              type="button"
              onClick={() => onNavigate('library')}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              <Upload className="h-4 w-4" />
              Upload PDF
            </button>
            <button
              type="button"
              onClick={() => onNavigate('generator')}
              className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700"
            >
              <Sparkles className="h-4 w-4" />
              Generate Quiz
            </button>
          </div>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
              Saved PDFs
            </span>
            <FileText className="h-4 w-4 text-indigo-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900">{pdfs.length}</div>
          <p className="mt-1 text-xs text-slate-500">Stored locally in IndexedDB</p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
              My Quizzes
            </span>
            <BookOpen className="h-4 w-4 text-sky-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900">{quizzes.length}</div>
          <p className="mt-1 text-xs text-slate-500">Ready to take or regenerate</p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
              Quiz Attempts
            </span>
            <History className="h-4 w-4 text-amber-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900">{attempts.length}</div>
          <p className="mt-1 text-xs text-slate-500">Completed practice & exam sessions</p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
              Avg. Accuracy
            </span>
            <Award className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900">
            {attempts.length > 0 ? `${avgAccuracy}%` : '—'}
          </div>
          <p className="mt-1 text-xs text-slate-500">Across all saved attempts</p>
        </div>
      </div>

      {/* Main Two-Column Activity */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Recent PDFs */}
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900">Recent PDFs</h2>
            <button
              type="button"
              onClick={() => onNavigate('library')}
              className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:text-indigo-700"
            >
              View all <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          {pdfs.length === 0 ? (
            <div className="mt-4 rounded-lg border border-dashed border-slate-200 p-6 text-center">
              <p className="text-sm text-slate-600">No PDFs uploaded yet.</p>
              <button
                type="button"
                onClick={() => onNavigate('library')}
                className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
              >
                <Upload className="h-3.5 w-3.5" /> Upload Your First PDF
              </button>
            </div>
          ) : (
            <div className="mt-4 divide-y divide-slate-100">
              {pdfs.slice(0, 4).map((pdf) => (
                <div key={pdf.id} className="flex items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium text-slate-900">{pdf.name}</div>
                    <div className="text-xs text-slate-500">
                      {pdf.pageCount} page(s) • {pdf.wordCount.toLocaleString()} words
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onOpenGeneratorWithPdf(pdf.id)}
                    className="shrink-0 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-medium text-indigo-700 hover:bg-indigo-100"
                  >
                    Create Quiz
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Recent Attempts */}
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900">Recent Quiz Attempts</h2>
            <button
              type="button"
              onClick={() => onNavigate('history')}
              className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:text-indigo-700"
            >
              View history <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          {attempts.length === 0 ? (
            <div className="mt-4 rounded-lg border border-dashed border-slate-200 p-6 text-center">
              <p className="text-sm text-slate-600">
                No completed attempts yet. Generate and finish a quiz to see detailed analysis.
              </p>
              {quizzes.length > 0 && (
                <button
                  type="button"
                  onClick={() => onStartQuiz(quizzes[0], 'exam')}
                  className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-700"
                >
                  Start "{quizzes[0].title}"
                </button>
              )}
            </div>
          ) : (
            <div className="mt-4 divide-y divide-slate-100">
              {attempts.slice(0, 4).map((att) => (
                <div key={att.id} className="flex items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium text-slate-900">{att.quizTitle}</div>
                    <div className="text-xs text-slate-500">
                      {att.score}/{att.total} ({att.accuracy}%) • {formatDuration(att.timeTakenSeconds)} •{' '}
                      {formatDate(att.completedAt)}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onViewAttempt(att)}
                    className="shrink-0 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Review
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Local Backup Export / Import */}
      <div className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Local Backup (JSON Export / Import)</h2>
            <p className="mt-0.5 text-xs text-slate-600">
              Export all saved PDFs, generated quizzes, and attempt history to a JSON file, or restore them anytime.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={onExportBackup}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Download className="h-4 w-4" /> Export JSON Backup
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Upload className="h-4 w-4" /> Import JSON Backup
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleImportFile}
              className="hidden"
            />
          </div>
        </div>
        {backupMsg && (
          <div
            className={`mt-3 rounded-lg border px-3 py-2 text-xs ${
              backupMsg.type === 'success'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-rose-200 bg-rose-50 text-rose-800'
            }`}
          >
            {backupMsg.text}
          </div>
        )}
      </div>
    </div>
  );
}
