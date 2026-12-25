import { BookOpen, Play, RefreshCw, Search, Sparkles, Trash2 } from 'lucide-react';
import { useState } from 'react';
import {
  DIFFICULTY_LABELS,
  DIFFICULTY_STYLES,
  QUESTION_TYPE_SHORT,
  formatDate,
} from '../utils/formatters.js';

export default function MyQuizzesView({
  quizzes,
  pdfs,
  onStartQuiz,
  onRegenerateQuiz,
  onDeleteQuiz,
  onNavigateGenerator,
}) {
  const [search, setSearch] = useState('');

  const pdfMap = new Map(pdfs.map((p) => [p.id, p]));
  const filtered = quizzes.filter(
    (q) =>
      q.title.toLowerCase().includes(search.toLowerCase()) ||
      (q.pdfName || '').toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-xl font-bold text-slate-900">My Quizzes</h1>
          <p className="text-sm text-slate-600">
            Reopen previously generated quizzes, launch exam or practice mode, or generate fresh sets.
          </p>
        </div>
        <button
          type="button"
          onClick={onNavigateGenerator}
          className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700"
        >
          <Sparkles className="h-4 w-4" />
          New Quiz
        </button>
      </div>

      {quizzes.length > 0 && (
        <div className="relative max-w-md">
          <Search className="absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search quizzes by title or PDF..."
            className="w-full rounded-lg border border-slate-300 bg-white py-2 pr-3 pl-9 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
          />
        </div>
      )}

      {quizzes.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center">
          <BookOpen className="mx-auto h-10 w-10 text-slate-300" />
          <h2 className="mt-3 text-base font-semibold text-slate-900">No Saved Quizzes Yet</h2>
          <p className="mt-1 text-sm text-slate-500">
            Generate your first quiz from an uploaded PDF to see it saved here.
          </p>
          <button
            type="button"
            onClick={onNavigateGenerator}
            className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-700"
          >
            <Sparkles className="h-4 w-4" /> Go to Quiz Generator
          </button>
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
          No quizzes match "{search}".
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {filtered.map((quiz) => {
            const types = Array.from(new Set(quiz.questions.map((q) => q.type)));
            const linkedPdf = pdfMap.get(quiz.pdfId);
            const diff = quiz.config?.difficulty || 'medium';

            return (
              <div
                key={quiz.id}
                className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-base font-semibold text-slate-900">{quiz.title}</h3>
                    <span
                      className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                        DIFFICULTY_STYLES[diff] || DIFFICULTY_STYLES.medium
                      }`}
                    >
                      {DIFFICULTY_LABELS[diff] || diff}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-500">
                    Source: {quiz.pdfName} • {quiz.questions.length} question(s)
                    {quiz.config?.engineMode === 'ai'
                      ? ` • Gemini AI (${quiz.config?.model || 'gemini'})`
                      : ' • Rule-Based'}
                  </p>

                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {types.map((t) => (
                      <span
                        key={t}
                        className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700"
                      >
                        {QUESTION_TYPE_SHORT[t] || t}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                  <span className="text-[11px] text-slate-400">
                    Created {formatDate(quiz.createdAt)}
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onStartQuiz(quiz, 'exam')}
                      className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-700"
                    >
                      <Play className="h-3.5 w-3.5" />
                      Exam
                    </button>
                    <button
                      type="button"
                      onClick={() => onStartQuiz(quiz, 'practice')}
                      className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-700 hover:bg-emerald-100"
                    >
                      Practice
                    </button>
                    {linkedPdf && (
                      <button
                        type="button"
                        onClick={() => onRegenerateQuiz(quiz, linkedPdf)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        title="Generate a fresh set of questions from the same PDF"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        New Set
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onDeleteQuiz(quiz.id)}
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                      aria-label={`Delete ${quiz.title}`}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
