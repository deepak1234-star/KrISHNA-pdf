import {
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  Clock,
  MinusCircle,
  RotateCcw,
  Target,
  XCircle,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { QUESTION_TYPE_LABELS, formatDate, formatDuration } from '../utils/formatters.js';

export default function ResultsReviewView({
  attempt,
  initialFocus = 'summary',
  onRetryIncorrect,
  onRetakeQuiz,
  onBackToHistory,
}) {
  const [filter, setFilter] = useState('all');
  const reviewRef = useRef(null);

  useEffect(() => {
    if (initialFocus === 'review' && reviewRef.current && typeof reviewRef.current.scrollIntoView === 'function') {
      reviewRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [initialFocus, attempt?.id]);

  if (!attempt) return null;

  const results = attempt.questionResults || [];
  const filtered = results.filter((r) => (filter === 'all' ? true : r.status === filter));
  const hasIncorrectOrSkipped = attempt.incorrect + attempt.unattempted > 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <button
            type="button"
            onClick={onBackToHistory}
            className="mb-1 inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:text-indigo-700"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back to Quiz History
          </button>
          <h1 className="text-xl font-bold text-slate-900">{attempt.quizTitle} — Results</h1>
          <p className="text-xs text-slate-500">
            Source: {attempt.pdfName} • Mode: {attempt.mode === 'practice' ? 'Practice' : 'Exam'} •
            Completed {formatDate(attempt.completedAt)}
            {attempt.timedOut ? ' • Auto-submitted (Time Expired)' : ''}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {hasIncorrectOrSkipped && (
            <button
              type="button"
              onClick={() => onRetryIncorrect(attempt)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-700"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Retry Incorrect ({attempt.incorrect + attempt.unattempted})
            </button>
          )}
          <button
            type="button"
            onClick={() => onRetakeQuiz(attempt)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <BookOpen className="h-3.5 w-3.5" />
            Retake Full Quiz
          </button>
        </div>
      </div>

      {/* Summary Metrics */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-[11px] font-semibold text-slate-500 uppercase">Score</div>
          <div className="mt-1 text-2xl font-bold text-indigo-700">
            {attempt.score} / {attempt.total}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500 uppercase">
            Accuracy
            <Target className="h-3.5 w-3.5 text-indigo-500" />
          </div>
          <div className="mt-1 text-2xl font-bold text-slate-900">{attempt.accuracy}%</div>
        </div>
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-4">
          <div className="text-[11px] font-semibold text-emerald-700 uppercase">Correct</div>
          <div className="mt-1 text-2xl font-bold text-emerald-700">{attempt.correct}</div>
        </div>
        <div className="rounded-xl border border-rose-200 bg-rose-50/50 p-4">
          <div className="text-[11px] font-semibold text-rose-700 uppercase">Incorrect</div>
          <div className="mt-1 text-2xl font-bold text-rose-700">{attempt.incorrect}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
          <div className="text-[11px] font-semibold text-slate-500 uppercase">Unattempted</div>
          <div className="mt-1 text-2xl font-bold text-slate-700">{attempt.unattempted}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500 uppercase">
            Time Taken
            <Clock className="h-3.5 w-3.5 text-slate-400" />
          </div>
          <div className="mt-1 text-2xl font-bold font-mono text-slate-900">
            {formatDuration(attempt.timeTakenSeconds)}
          </div>
        </div>
      </div>

      {/* Filter Tabs */}
      <div ref={reviewRef} className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-bold text-slate-900">Detailed Answer Review</h2>
        <div className="flex flex-wrap gap-1.5">
          {[
            { id: 'all', label: `All (${results.length})` },
            { id: 'correct', label: `Correct (${attempt.correct})` },
            { id: 'incorrect', label: `Incorrect (${attempt.incorrect})` },
            { id: 'unattempted', label: `Unattempted (${attempt.unattempted})` },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                filter === tab.id
                  ? 'bg-slate-900 text-white'
                  : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Question Review Cards */}
      <div className="space-y-4">
        {filtered.map((item, idx) => {
          const statusBadge =
            item.status === 'correct'
              ? {
                  icon: CheckCircle2,
                  label: 'Correct',
                  classes: 'border-emerald-200 bg-emerald-50 text-emerald-800',
                }
              : item.status === 'incorrect'
              ? {
                  icon: XCircle,
                  label: 'Incorrect',
                  classes: 'border-rose-200 bg-rose-50 text-rose-800',
                }
              : {
                  icon: MinusCircle,
                  label: 'Unattempted',
                  classes: 'border-slate-200 bg-slate-100 text-slate-700',
                };

          const StatusIcon = statusBadge.icon;

          return (
            <div
              key={item.questionId || idx}
              className="rounded-xl border border-slate-200 bg-white p-5 shadow-2xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-bold text-slate-500">Q{item.number || idx + 1}</span>
                  <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                    {QUESTION_TYPE_LABELS[item.type] || item.type}
                  </span>
                  {item.verifiedByAI && (
                    <span className="rounded bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
                      AI Verified
                    </span>
                  )}
                </div>
                <span
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${statusBadge.classes}`}
                >
                  <StatusIcon className="h-3.5 w-3.5" />
                  {statusBadge.label}
                </span>
              </div>

              <p className="mt-3 text-sm font-semibold whitespace-pre-line text-slate-900">{item.question}</p>
              {item.assertion && item.reason && (
                <div className="mt-2 space-y-1 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
                  <div>
                    <span className="font-bold text-indigo-700">Assertion (A): </span>
                    <span className="text-slate-700">{item.assertion}</span>
                  </div>
                  <div>
                    <span className="font-bold text-sky-700">Reason (R): </span>
                    <span className="text-slate-700">{item.reason}</span>
                  </div>
                </div>
              )}

              {/* Answers Display */}
              {item.type === 'match' && item.pairResults ? (
                <div className="mt-3 overflow-x-auto rounded-lg border border-slate-200">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-600">
                      <tr>
                        <th className="px-3 py-2 font-semibold">Column A</th>
                        <th className="px-3 py-2 font-semibold">Your Match</th>
                        <th className="px-3 py-2 font-semibold">Correct Match</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {item.pairResults.map((pr, pIdx) => (
                        <tr key={pIdx}>
                          <td className="px-3 py-2 font-medium text-slate-900">{pr.left}</td>
                          <td
                            className={`px-3 py-2 ${
                              pr.isCorrect ? 'text-emerald-700 font-medium' : 'text-rose-700'
                            }`}
                          >
                            {pr.actual || '— (Unselected)'}
                          </td>
                          <td className="px-3 py-2 font-medium text-emerald-700">{pr.expected}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
                    <span className="font-semibold text-slate-500">Your Answer: </span>
                    <span
                      className={
                        item.status === 'correct'
                          ? 'font-semibold text-emerald-700'
                          : item.status === 'incorrect'
                          ? 'font-semibold text-rose-700'
                          : 'italic text-slate-500'
                      }
                    >
                      {item.userAnswer ? String(item.userAnswer) : 'Unattempted'}
                    </span>
                  </div>
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 px-3 py-2 text-xs">
                    <span className="font-semibold text-emerald-800">Correct Answer: </span>
                    <span className="font-semibold text-emerald-900">
                      {String(item.correctAnswer)}
                    </span>
                  </div>
                </div>
              )}

              {/* Explanation & Source */}
              <div className="mt-3 space-y-1.5 rounded-lg border border-indigo-100 bg-indigo-50/40 p-3 text-xs text-slate-700">
                <div>
                  <span className="font-semibold text-indigo-900">Explanation: </span>
                  {item.explanation}
                </div>
                {item.sourceExcerpt && (
                  <div className="border-t border-indigo-100 pt-1.5 text-[11px] text-slate-600">
                    <span className="font-semibold text-slate-700">
                      Source ({attempt.pdfName}, Page {item.sourcePage || 1}):{' '}
                    </span>
                    "{item.sourceExcerpt}"
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
