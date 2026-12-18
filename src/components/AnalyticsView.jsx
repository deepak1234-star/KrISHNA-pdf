import { Award, BarChart3, Clock, Target, TrendingUp } from 'lucide-react';
import { QUESTION_TYPE_LABELS, formatDuration } from '../utils/formatters.js';

export default function AnalyticsView({ attempts }) {
  if (attempts.length === 0) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Results & Performance</h1>
          <p className="text-sm text-slate-600">
            Track accuracy trends, strong/weak question types, and study time across PDFs.
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center">
          <BarChart3 className="mx-auto h-10 w-10 text-slate-300" />
          <h2 className="mt-3 text-base font-semibold text-slate-900">No Performance Data Yet</h2>
          <p className="mt-1 text-sm text-slate-500">
            Complete at least one quiz to unlock accuracy breakdowns and performance charts.
          </p>
        </div>
      </div>
    );
  }

  const totalQuestions = attempts.reduce((s, a) => s + (a.total || 0), 0);
  const totalCorrect = attempts.reduce((s, a) => s + (a.correct || 0), 0);
  const totalTime = attempts.reduce((s, a) => s + (a.timeTakenSeconds || 0), 0);
  const overallAccuracy = totalQuestions > 0 ? Math.round((totalCorrect / totalQuestions) * 100) : 0;
  const bestAccuracy = Math.max(...attempts.map((a) => a.accuracy || 0));

  // Breakdown by Question Type
  const byType = new Map();
  const byDifficulty = new Map();
  const byPdf = new Map();

  for (const att of attempts) {
    const pdfKey = att.pdfName || 'Unknown PDF';
    const pEntry = byPdf.get(pdfKey) || { total: 0, correct: 0, attempts: 0 };
    pEntry.total += att.total || 0;
    pEntry.correct += att.correct || 0;
    pEntry.attempts += 1;
    byPdf.set(pdfKey, pEntry);

    for (const qr of att.questionResults || []) {
      const tEntry = byType.get(qr.type) || { total: 0, correct: 0 };
      tEntry.total += 1;
      if (qr.isCorrect) tEntry.correct += 1;
      byType.set(qr.type, tEntry);

      const dKey = qr.difficulty || 'medium';
      const dEntry = byDifficulty.get(dKey) || { total: 0, correct: 0 };
      dEntry.total += 1;
      if (qr.isCorrect) dEntry.correct += 1;
      byDifficulty.set(dKey, dEntry);
    }
  }

  const recentTrend = [...attempts].slice(0, 10).reverse();

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-slate-900">Results & Performance</h1>
        <p className="text-sm text-slate-600">
          Aggregate analytics across {attempts.length} completed quiz attempt(s).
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
          <div className="mt-2 text-2xl font-bold text-emerald-700">{bestAccuracy}%</div>
          <p className="mt-1 text-xs text-slate-500">Highest single attempt accuracy</p>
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

      {/* Charts Row */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Accuracy Trend Bar Chart */}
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

        {/* Performance by Question Type */}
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
                    <div
                      className="h-full rounded-full bg-indigo-600"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Difficulty & PDF Breakdown */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="text-sm font-bold text-slate-900">Accuracy by Difficulty</h2>
          <div className="mt-4 space-y-3">
            {['easy', 'medium', 'hard'].map((diff) => {
              const stats = byDifficulty.get(diff);
              if (!stats) return null;
              const pct = Math.round((stats.correct / stats.total) * 100);
              return (
                <div key={diff}>
                  <div className="flex justify-between text-xs">
                    <span className="font-medium capitalize text-slate-800">{diff}</span>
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
                          : 'bg-rose-500'
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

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
      </div>
    </div>
  );
}
