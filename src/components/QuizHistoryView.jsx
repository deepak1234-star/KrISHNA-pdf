import { Eye, History, RotateCcw, Trash2 } from 'lucide-react';
import { formatDate, formatDuration } from '../utils/formatters.js';

export default function QuizHistoryView({
  attempts,
  onViewAttempt,
  onRetryIncorrect,
  onDeleteAttempt,
}) {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-slate-900">Quiz History</h1>
        <p className="text-sm text-slate-600">
          Review past attempts, inspect detailed explanations, or retry incorrect questions.
        </p>
      </div>

      {attempts.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center">
          <History className="mx-auto h-10 w-10 text-slate-300" />
          <h2 className="mt-3 text-base font-semibold text-slate-900">No Quiz Attempts Yet</h2>
          <p className="mt-1 text-sm text-slate-500">
            Completed quizzes are automatically saved locally in IndexedDB.
          </p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600 uppercase">
                <tr>
                  <th className="px-4 py-3">Quiz</th>
                  <th className="px-4 py-3">Mode</th>
                  <th className="px-4 py-3">Score</th>
                  <th className="px-4 py-3">Accuracy</th>
                  <th className="px-4 py-3">Time</th>
                  <th className="px-4 py-3">Completed</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {attempts.map((att) => (
                  <tr key={att.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <div className="font-medium text-slate-900">{att.quizTitle}</div>
                      <div className="text-xs text-slate-500">{att.pdfName}</div>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                          att.mode === 'practice'
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {att.mode === 'practice' ? 'Practice' : 'Exam'}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-semibold text-slate-900">
                      {att.score} / {att.total}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`font-semibold ${
                          att.accuracy >= 75
                            ? 'text-emerald-700'
                            : att.accuracy >= 50
                            ? 'text-amber-700'
                            : 'text-rose-700'
                        }`}
                      >
                        {att.accuracy}%
                      </span>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-600">
                      {formatDuration(att.timeTakenSeconds)}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500">
                      {formatDate(att.completedAt)}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => onViewAttempt(att)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          Review
                        </button>
                        {att.incorrect + att.unattempted > 0 && (
                          <button
                            type="button"
                            onClick={() => onRetryIncorrect(att)}
                            className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs font-medium text-amber-800 hover:bg-amber-100"
                            title="Retry incorrect or skipped questions"
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            Retry Wrong
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onDeleteAttempt(att.id)}
                          className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                          aria-label="Delete attempt"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
