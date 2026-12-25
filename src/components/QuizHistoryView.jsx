import {
  AlertTriangle,
  Award,
  BarChart3,
  BookOpen,
  Download,
  Eye,
  FileText,
  History,
  RotateCcw,
  Search,
  Target,
  Trash2,
  Upload,
} from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { formatDate, formatDuration } from '../utils/formatters.js';

export default function QuizHistoryView({
  attempts,
  onViewAttempt,
  onRetryIncorrect,
  onRetakeQuiz,
  onDeleteAttempt,
  onClearAllHistory,
  onExportBackup,
  onRequestImportBackup,
}) {
  const fileInputRef = useRef(null);
  const [search, setSearch] = useState('');
  const [modeFilter, setModeFilter] = useState('all');
  const [pdfFilter, setPdfFilter] = useState('all');
  const [sortBy, setSortBy] = useState('newest');
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [showClearModal, setShowClearModal] = useState(false);
  const [backupNotice, setBackupNotice] = useState(null);

  const uniquePdfs = useMemo(() => {
    const names = new Set(attempts.map((a) => a.pdfName).filter(Boolean));
    return Array.from(names).sort();
  }, [attempts]);

  const stats = useMemo(() => {
    const totalAttempts = attempts.length;
    if (totalAttempts === 0) {
      return { totalAttempts: 0, avgAccuracy: 0, highestAccuracy: 0, highestScoreText: '—', totalQuestions: 0 };
    }
    const avgAccuracy = Math.round(
      attempts.reduce((sum, a) => sum + (a.accuracy || 0), 0) / totalAttempts
    );
    const totalQuestions = attempts.reduce((sum, a) => sum + (a.total || 0), 0);
    const best = attempts.reduce((prev, curr) =>
      (curr.accuracy || 0) > (prev.accuracy || 0) ? curr : prev
    );
    return {
      totalAttempts,
      avgAccuracy,
      highestAccuracy: best.accuracy || 0,
      highestScoreText: `${best.score}/${best.total}`,
      totalQuestions,
    };
  }, [attempts]);

  const filteredAttempts = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = attempts.filter((att) => {
      if (modeFilter !== 'all' && (att.mode || 'exam') !== modeFilter) return false;
      if (pdfFilter !== 'all' && att.pdfName !== pdfFilter) return false;
      if (q) {
        const matchTitle = (att.quizTitle || '').toLowerCase().includes(q);
        const matchPdf = (att.pdfName || '').toLowerCase().includes(q);
        if (!matchTitle && !matchPdf) return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      switch (sortBy) {
        case 'oldest':
          return new Date(a.completedAt) - new Date(b.completedAt);
        case 'accuracy_desc':
          return (b.accuracy || 0) - (a.accuracy || 0);
        case 'accuracy_asc':
          return (a.accuracy || 0) - (b.accuracy || 0);
        case 'score_desc':
          return (b.score || 0) - (a.score || 0);
        case 'fastest':
          return (a.timeTakenSeconds || 0) - (b.timeTakenSeconds || 0);
        case 'newest':
        default:
          return new Date(b.completedAt) - new Date(a.completedAt);
      }
    });
  }, [attempts, search, modeFilter, pdfFilter, sortBy]);

  const handleImportSelect = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBackupNotice(null);
    try {
      const summary = await onRequestImportBackup(file);
      if (summary) {
        setBackupNotice({
          type: 'success',
          text: `Imported ${summary.pdfsImported} PDF(s), ${summary.quizzesImported} quiz(zes), and ${summary.attemptsImported} attempt(s)${
            summary.skippedDuplicates > 0 ? ` (${summary.skippedDuplicates} duplicate(s) skipped)` : ''
          }.`,
        });
      }
    } catch (err) {
      setBackupNotice({ type: 'error', text: err.message || 'Invalid backup file.' });
    } finally {
      e.target.value = '';
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Quiz History</h1>
          <p className="text-sm text-slate-600">
            Stored locally in IndexedDB on this device. Immutable snapshots preserve results even if quizzes are edited later.
          </p>
        </div>

        {attempts.length > 0 && (
          <button
            type="button"
            onClick={() => setShowClearModal(true)}
            className="inline-flex items-center gap-1.5 self-start rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Clear All History
          </button>
        )}
      </div>

      {/* History Summary KPI Cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500 uppercase">
            Total Attempts <History className="h-3.5 w-3.5 text-indigo-600" />
          </div>
          <div className="mt-1.5 text-2xl font-bold text-slate-900">{stats.totalAttempts}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500 uppercase">
            Avg. Accuracy <Target className="h-3.5 w-3.5 text-sky-600" />
          </div>
          <div className="mt-1.5 text-2xl font-bold text-slate-900">
            {stats.totalAttempts > 0 ? `${stats.avgAccuracy}%` : '—'}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500 uppercase">
            Highest Score <Award className="h-3.5 w-3.5 text-emerald-600" />
          </div>
          <div className="mt-1.5 text-2xl font-bold text-emerald-700">
            {stats.totalAttempts > 0 ? `${stats.highestAccuracy}%` : '—'}
          </div>
          {stats.totalAttempts > 0 && (
            <div className="text-[11px] text-slate-500">Best: {stats.highestScoreText}</div>
          )}
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500 uppercase">
            Questions Attempted <FileText className="h-3.5 w-3.5 text-amber-600" />
          </div>
          <div className="mt-1.5 text-2xl font-bold text-slate-900">{stats.totalQuestions}</div>
        </div>
      </div>

      {/* Filters & Sorting */}
      {attempts.length > 0 && (
        <div className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="relative">
            <Search className="absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search quiz or PDF..."
              className="w-full rounded-lg border border-slate-300 bg-white py-2 pr-3 pl-9 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <select
            aria-label="Filter by quiz mode"
            value={modeFilter}
            onChange={(e) => setModeFilter(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-800 focus:border-indigo-500 focus:outline-none"
          >
            <option value="all">All Modes</option>
            <option value="exam">Exam Mode</option>
            <option value="practice">Practice Mode</option>
          </select>

          <select
            aria-label="Filter by source PDF"
            value={pdfFilter}
            onChange={(e) => setPdfFilter(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-800 focus:border-indigo-500 focus:outline-none"
          >
            <option value="all">All Source PDFs</option>
            {uniquePdfs.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>

          <select
            aria-label="Sort attempts"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-800 focus:border-indigo-500 focus:outline-none"
          >
            <option value="newest">Sort: Newest First</option>
            <option value="oldest">Sort: Oldest First</option>
            <option value="accuracy_desc">Sort: Highest Accuracy</option>
            <option value="accuracy_asc">Sort: Lowest Accuracy</option>
            <option value="score_desc">Sort: Highest Score</option>
            <option value="fastest">Sort: Fastest Time</option>
          </select>
        </div>
      )}

      {/* Attempts List */}
      {attempts.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center">
          <History className="mx-auto h-10 w-10 text-slate-300" />
          <h2 className="mt-3 text-base font-semibold text-slate-900">No Quiz Attempts Yet</h2>
          <p className="mt-1 text-sm text-slate-500">
            Completed quizzes are automatically saved locally in IndexedDB.
          </p>
        </div>
      ) : filteredAttempts.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
          No attempts match your current filters.
        </div>
      ) : (
        <div className="space-y-3">
          {filteredAttempts.map((att) => (
            <div
              key={att.id}
              className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs transition-colors hover:border-slate-300"
            >
              <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="truncate text-sm font-bold text-slate-900">{att.quizTitle}</h3>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                        att.mode === 'practice'
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      {att.mode === 'practice' ? 'Practice' : 'Exam'}
                    </span>
                  </div>
                  <div className="text-xs text-slate-500">
                    Source: {att.pdfName} • {formatDate(att.completedAt)}
                  </div>
                  <div className="flex flex-wrap items-center gap-3 pt-1 text-xs">
                    <span className="font-semibold text-slate-900">
                      Score: {att.score} / {att.total}
                    </span>
                    <span
                      className={`font-semibold ${
                        att.accuracy >= 75
                          ? 'text-emerald-700'
                          : att.accuracy >= 50
                          ? 'text-amber-700'
                          : 'text-rose-700'
                      }`}
                    >
                      Accuracy: {att.accuracy}%
                    </span>
                    <span className="text-emerald-700">✓ {att.correct}</span>
                    <span className="text-rose-700">✗ {att.incorrect}</span>
                    <span className="text-slate-500">Skipped: {att.unattempted}</span>
                    <span className="font-mono text-slate-600">
                      ⏱ {formatDuration(att.timeTakenSeconds)}
                    </span>
                  </div>
                </div>

                {/* Attempt Actions */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onViewAttempt(att, 'summary')}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <BarChart3 className="h-3.5 w-3.5" />
                    View Results
                  </button>
                  <button
                    type="button"
                    onClick={() => onViewAttempt(att, 'review')}
                    className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1.5 text-xs font-medium text-indigo-700 hover:bg-indigo-100"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    Review Answers
                  </button>
                  {att.incorrect + att.unattempted > 0 && (
                    <button
                      type="button"
                      onClick={() => onRetryIncorrect(att)}
                      className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs font-medium text-amber-800 hover:bg-amber-100"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Retry Wrong
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onRetakeQuiz(att)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <BookOpen className="h-3.5 w-3.5" />
                    Retry Quiz
                  </button>

                  {confirmDeleteId === att.id ? (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          onDeleteAttempt(att.id);
                          setConfirmDeleteId(null);
                        }}
                        className="rounded-lg bg-rose-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-700"
                      >
                        Confirm
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="rounded-lg border border-slate-200 px-2 py-1.5 text-xs text-slate-600 hover:bg-slate-50"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(att.id)}
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                      aria-label="Delete attempt"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Local Backup & Restore Section */}
      <div className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
          <div>
            <h2 className="text-sm font-bold text-slate-900">Backup &amp; Restore History (JSON)</h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-600">
              All history lives locally in your browser&apos;s IndexedDB. Export a JSON backup regularly to move data between devices or safeguard against clearing browser site data. Importing validates schema version and detects duplicate IDs before writing.
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap gap-2">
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
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800"
            >
              <Upload className="h-4 w-4" /> Import JSON Backup
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleImportSelect}
              className="hidden"
            />
          </div>
        </div>
        {backupNotice && (
          <div
            className={`mt-3 rounded-lg border px-3 py-2 text-xs ${
              backupNotice.type === 'success'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-rose-200 bg-rose-50 text-rose-800'
            }`}
          >
            {backupNotice.text}
          </div>
        )}
      </div>

      {/* Clear All History Confirmation Modal */}
      {showClearModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl">
            <div className="flex items-center gap-2.5 text-rose-700">
              <AlertTriangle className="h-5 w-5" />
              <h2 className="text-base font-bold">Clear All Quiz History?</h2>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-slate-600">
              This will permanently delete all <strong>{attempts.length}</strong> saved quiz attempt(s)
              from IndexedDB. Your <strong>saved PDFs</strong> and <strong>My Quizzes</strong> will
              NOT be deleted. Consider exporting a JSON backup first.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowClearModal(false)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  await onClearAllHistory();
                  setShowClearModal(false);
                }}
                className="rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700"
              >
                Yes, Clear All History
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
