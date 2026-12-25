import { AlertTriangle, Award, BarChart3, Clock, Target, TrendingUp } from 'lucide-react';
import { DIFFICULTY_LABELS, QUESTION_TYPE_LABELS, formatDuration } from '../utils/formatters.js';

export default function AnalyticsView({ attempts }) {
  if (attempts.length === 0) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Results &amp; Performance</h1>
          <p className="text-sm text-slate-600">
            Track accuracy trends, strong/weak question types, and study time across PDFs.
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center">
          <BarChart3 className="mx-auto h-10 w-10 text-slate-300" />
          <h2 className="mt-3 text-base font-semibold text-slate-900">No Performance Data Yet</h2>
          <p className="mt-1 text-sm text-slate-500">
            Complete at least one quiz to unlock accuracy breakdowns, score trends, and weak-area insights.
          </p>
        </div>
      </div>
    );
  }

  const totalQuestions = attempts.reduce((s, a) => s + (a.total || 0), 0);
  const totalCorrect = attempts.reduce((s, a) => s + (a.correct || 0), 0);
  const totalIncorrect = attempts.reduce((s, a) => s + (a.incorrect || 0), 0);
  const totalUnattempted = attempts.reduce((s, a) => s + (a.unattempted || 0), 0);
  const totalTime = attempts.reduce((s, a) => s + (a.timeTakenSeconds || 0), 0);
  const overallAccuracy = totalQuestions > 0 ? Math.round((totalCorrect / totalQuestions) * 100) : 0;

  const bestAttempt = attempts.reduce((best, curr) =>
    (curr.accuracy || 0) > (best.accuracy || 0) ? curr : best
  );

  // Aggregate real data by Question Type, Difficulty, PDF, and Repeated Mistakes
  const byType = new Map();
  const byDifficulty = new Map();
  const byPdf = new Map();
  const repeatedMistakes = new Map();

  for (const att of attempts) {
    const pdfKey = att.pdfName || 'Unknown PDF';
    const pEntry = byPdf.get(pdfKey) || { total: 0, correct: 0, attempts: 0 };
    pEntry.total += att.total || 0;
    pEntry.correct += att.correct || 0;
    pEntry.attempts += 1;
    byPdf.set(pdfKey, pEntry);

    for (const qr of att.questionResults || []) {
      const tEntry = byType.get(qr.type) || { total: 0, correct: 0, mistakes: 0 };
      tEntry.total += 1;
      if (qr.isCorrect) tEntry.correct += 1;
      else tEntry.mistakes += 1;
      byType.set(qr.type, tEntry);

      const dKey = qr.difficulty || 'medium';
      const dEntry = byDifficulty.get(dKey) || { total: 0, correct: 0 };
      dEntry.total += 1;
      if (qr.isCorrect) dEntry.correct += 1;
      byDifficulty.set(dKey, dEntry);

      if (!qr.isCorrect && qr.question) {
        const key = `${pdfKey}::${qr.question.trim().toLowerCase()}`;
        const prev = repeatedMistakes.get(key) || {
          question: qr.question,
          pdfName: pdfKey,
          type: qr.type,
          sourcePage: qr.sourcePage,
          mistakes: 0,
        };
        prev.mistakes += 1;
        repeatedMistakes.set(key, prev);
      }
    }
  }

  const weakQuestionTypes = Array.from(byType.entries())
    .map(([type, s]) => ({
      type,
      ...s,
      accuracy: s.total > 0 ? Math.round((s.correct / s.total) * 100) : 0,
    }))
    .filter((item) => item.mistakes > 0 && item.accuracy < 75)
    .sort((a, b) => a.accuracy - b.accuracy || b.mistakes - a.mistakes);

  const topRepeatedMistakes = Array.from(repeatedMistakes.values())
    .sort((a, b) => b.mistakes - a.mistakes)
    .slice(0, 6);

  const recentTrend = [...attempts].slice(0, 10).reverse();
  const maxRawTotal = Math.max(1, ...recentTrend.map((a) => a.total || 1));

  const correctPct = totalQuestions > 0 ? Math.round((totalCorrect / totalQuestions) * 100) : 0;
  const incorrectPct = totalQuestions > 0 ? Math.round((totalIncorrect / totalQuestions) * 100) : 0;
  const unattemptedPct = Math.max(0, 100 - correctPct - incorrectPct);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-slate-900">Results &amp; Performance</h1>
        <p className="text-sm text-slate-600">
          Real analytics computed from {attempts.length} stored quiz attempt(s) in IndexedDB.
        </p>
      </div>

      {/* Top Metrics */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500 uppercase">
            Overall Accuracy <Target className="h-4 w-4 text-indigo-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900">{overallAccuracy}%</div>
          <p className="mt-1 text-xs text-slate-500">
            {totalCorrect} of {totalQuestions} questions correct
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500 uppercase">
            Best Score <Award className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-emerald-700">
            {bestAttempt.accuracy}%
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Best: {bestAttempt.score}/{bestAttempt.total} ({bestAttempt.quizTitle})
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500 uppercase">
            Total Study Time <Clock className="h-4 w-4 text-amber-600" />
          </div>
          <div className="mt-2 text-2xl font-bold font-mono text-slate-900">
            {formatDuration(totalTime)}
          </div>
          <p className="mt-1 text-xs text-slate-500">Across {attempts.length} session(s)</p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500 uppercase">
            Questions Practiced <TrendingUp className="h-4 w-4 text-sky-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900">{totalQuestions}</div>
          <p className="mt-1 text-xs text-slate-500">Total questions attempted</p>
        </div>
      </div>

      {/* Correct vs Incorrect vs Unattempted Ratio */}
      <div className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-slate-900">
            Correct vs. Incorrect Answer Distribution
          </h2>
          <div className="flex flex-wrap gap-3 text-xs font-medium">
            <span className="text-emerald-700">Correct: {totalCorrect} ({correctPct}%)</span>
            <span className="text-rose-700">Incorrect: {totalIncorrect} ({incorrectPct}%)</span>
            <span className="text-slate-500">Unattempted: {totalUnattempted} ({unattemptedPct}%)</span>
          </div>
        </div>
        <div className="mt-3 flex h-3.5 w-full overflow-hidden rounded-full bg-slate-100">
          {correctPct > 0 && (
            <div className="bg-emerald-500" style={{ width: `${correctPct}%` }} title={`Correct: ${totalCorrect}`} />
          )}
          {incorrectPct > 0 && (
            <div className="bg-rose-500" style={{ width: `${incorrectPct}%` }} title={`Incorrect: ${totalIncorrect}`} />
          )}
          {unattemptedPct > 0 && (
            <div className="bg-slate-300" style={{ width: `${unattemptedPct}%` }} title={`Unattempted: ${totalUnattempted}`} />
          )}
        </div>
      </div>

      {/* Trends Row: Accuracy Trend & Score Trend */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="text-sm font-bold text-slate-900">Recent Accuracy Trend</h2>
          <p className="text-xs text-slate-500">Last {recentTrend.length} quiz attempt(s)</p>

          <div className="mt-5 flex h-44 items-end gap-2 border-b border-slate-200 pb-2">
            {recentTrend.map((att, idx) => (
              <div key={att.id} className="flex flex-1 flex-col items-center gap-1.5">
                <span className="text-[11px] font-semibold text-slate-700">{att.accuracy}%</span>
                <div className="flex h-32 w-full items-end justify-center">
                  <div
                    className={`w-full max-w-[36px] rounded-t-md ${
                      att.accuracy >= 75
                        ? 'bg-emerald-500'
                        : att.accuracy >= 50
                        ? 'bg-indigo-500'
                        : 'bg-amber-500'
                    }`}
                    style={{ height: `${Math.max(6, att.accuracy)}%` }}
                    title={`${att.quizTitle}: ${att.accuracy}%`}
                  />
                </div>
                <span className="text-[10px] text-slate-400">#{idx + 1}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="text-sm font-bold text-slate-900">Score Trend (Points Earned)</h2>
          <p className="text-xs text-slate-500">Correct answers per attempt vs. quiz length</p>

          <div className="mt-5 flex h-44 items-end gap-2 border-b border-slate-200 pb-2">
            {recentTrend.map((att, idx) => {
              const barPct = Math.round(((att.score || 0) / maxRawTotal) * 100);
              return (
                <div key={att.id} className="flex flex-1 flex-col items-center gap-1.5">
                  <span className="text-[11px] font-semibold text-slate-700">
                    {att.score}/{att.total}
                  </span>
                  <div className="flex h-32 w-full items-end justify-center">
                    <div
                      className="w-full max-w-[36px] rounded-t-md bg-sky-500"
                      style={{ height: `${Math.max(6, barPct)}%` }}
                      title={`${att.quizTitle}: ${att.score}/${att.total}`}
                    />
                  </div>
                  <span className="text-[10px] text-slate-400">#{idx + 1}</span>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Question Type & Difficulty Breakdown */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="text-sm font-bold text-slate-900">Accuracy by Question Type</h2>
          <p className="text-xs text-slate-500">Identify question formats that need more practice</p>

          <div className="mt-4 space-y-3">
            {Array.from(byType.entries()).map(([type, stats]) => {
              const pct = stats.total > 0 ? Math.round((stats.correct / stats.total) * 100) : 0;
              return (
                <div key={type}>
                  <div className="flex justify-between text-xs">
                    <span className="font-medium text-slate-800">
                      {QUESTION_TYPE_LABELS[type] || type}
                    </span>
                    <span className="font-semibold text-slate-700">
                      {stats.correct}/{stats.total} ({pct}%)
                    </span>
                  </div>
                  <div className="mt-1 h-2 w-full overflow-hidden rounded-full bg-slate-100">
                    <div className="h-full rounded-full bg-indigo-600" style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="text-sm font-bold text-slate-900">Accuracy by Difficulty</h2>
          <div className="mt-4 space-y-3">
            {['easy', 'medium', 'hard', 'very_hard'].map((diff) => {
              const stats = byDifficulty.get(diff);
              if (!stats) return null;
              const pct = Math.round((stats.correct / stats.total) * 100);
              return (
                <div key={diff}>
                  <div className="flex justify-between text-xs">
                    <span className="font-medium text-slate-800">
                      {DIFFICULTY_LABELS[diff] || diff}
                    </span>
                    <span className="font-semibold text-slate-700">
                      {stats.correct}/{stats.total} ({pct}%)
                    </span>
                  </div>
                  <div className="mt-1 h-2 w-full overflow-hidden rounded-full bg-slate-100">
                    <div
                      className={`h-full rounded-full ${
                        diff === 'easy'
                          ? 'bg-emerald-500'
                          : diff === 'medium'
                          ? 'bg-amber-500'
                          : diff === 'hard'
                          ? 'bg-rose-500'
                          : 'bg-purple-600'
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Subject/PDF Performance & Weak Areas */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="text-sm font-bold text-slate-900">Performance by Study Material (PDF)</h2>
          <div className="mt-4 divide-y divide-slate-100">
            {Array.from(byPdf.entries()).map(([pdfName, stats]) => {
              const pct = stats.total > 0 ? Math.round((stats.correct / stats.total) * 100) : 0;
              return (
                <div key={pdfName} className="flex items-center justify-between gap-3 py-2.5 text-xs">
                  <div className="min-w-0">
                    <div className="truncate font-medium text-slate-900">{pdfName}</div>
                    <div className="text-slate-500">{stats.attempts} attempt(s)</div>
                  </div>
                  <div className="shrink-0 text-right font-semibold text-slate-800">
                    {pct}% ({stats.correct}/{stats.total})
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-amber-600" />
            <h2 className="text-sm font-bold text-slate-900">
              Weak Areas &amp; Repeated Mistakes
            </h2>
          </div>

          {weakQuestionTypes.length === 0 && topRepeatedMistakes.length === 0 ? (
            <p className="mt-3 text-xs text-slate-500">
              No weak areas or mistakes detected in your recorded attempts.
            </p>
          ) : (
            <div className="mt-3 space-y-4">
              {weakQuestionTypes.length > 0 && (
                <div>
                  <div className="text-[11px] font-semibold text-slate-500 uppercase">
                    Formats Below 75% Accuracy
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {weakQuestionTypes.map((w) => (
                      <span
                        key={w.type}
                        className="rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-900"
                      >
                        {QUESTION_TYPE_LABELS[w.type] || w.type}: {w.accuracy}% ({w.mistakes} missed)
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {topRepeatedMistakes.length > 0 && (
                <div>
                  <div className="text-[11px] font-semibold text-slate-500 uppercase">
                    Questions Missed Most Often
                  </div>
                  <ul className="mt-1.5 divide-y divide-slate-100">
                    {topRepeatedMistakes.map((m, idx) => (
                      <li key={idx} className="py-2 text-xs">
                        <div className="font-medium text-slate-800">{m.question}</div>
                        <div className="mt-0.5 text-[11px] text-slate-500">
                          {m.pdfName}
                          {m.sourcePage ? ` • Page ${m.sourcePage}` : ''} • Missed {m.mistakes}{' '}
                          time(s)
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
