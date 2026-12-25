import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Flag,
  HelpCircle,
  Send,
  XCircle,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { gradeQuestion } from '../engine/grader.js';
import { saveActiveSession } from '../utils/examSession.js';
import {
  DIFFICULTY_LABELS,
  DIFFICULTY_STYLES,
  QUESTION_TYPE_LABELS,
  formatDuration,
} from '../utils/formatters.js';

function isQuestionAnswered(question, answer) {
  if (!question) return false;
  if (question.type === 'match') {
    if (!answer || typeof answer !== 'object') return false;
    return (question.pairs || []).some((p) => Boolean(answer[p.left]));
  }
  return typeof answer === 'string' && answer.trim().length > 0;
}

export default function QuizRunnerView({ session, onSubmit, onCancel }) {
  const { quiz, mode = 'exam', timeLimitMinutes = null, startedAtMs, deadlineMs = null } = session;
  const questions = quiz.questions || [];

  const [currentIndex, setCurrentIndex] = useState(session.currentIndex || 0);
  const [answers, setAnswers] = useState(session.answers || {});
  const [flagged, setFlagged] = useState(session.flagged || {});
  const [revealed, setRevealed] = useState({});
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [showConfirmModal, setShowConfirmModal] = useState(false);

  const autoSubmittedRef = useRef(false);
  const latestAnswersRef = useRef(answers);
  const latestFlaggedRef = useRef(flagged);

  useEffect(() => {
    latestAnswersRef.current = answers;
  }, [answers]);

  useEffect(() => {
    latestFlaggedRef.current = flagged;
  }, [flagged]);

  // Persist active exam state & answers so browser refresh never resets deadline or progress
  useEffect(() => {
    saveActiveSession({
      ...session,
      answers,
      flagged,
      currentIndex,
    });
  }, [session, answers, flagged, currentIndex]);

  const computeTimeTakenSeconds = (currentTimeMs) => {
    const rawElapsed = Math.max(0, Math.round((currentTimeMs - startedAtMs) / 1000));
    if (deadlineMs && timeLimitMinutes) {
      return Math.min(timeLimitMinutes * 60, rawElapsed);
    }
    return rawElapsed;
  };

  useEffect(() => {
    const getElapsedSeconds = (currentTimeMs) => {
      const rawElapsed = Math.max(0, Math.round((currentTimeMs - startedAtMs) / 1000));
      if (deadlineMs && timeLimitMinutes) {
        return Math.min(timeLimitMinutes * 60, rawElapsed);
      }
      return rawElapsed;
    };

    if (deadlineMs && Date.now() >= deadlineMs && !autoSubmittedRef.current) {
      autoSubmittedRef.current = true;
      onSubmit({
        answers: latestAnswersRef.current,
        flaggedIds: Object.keys(latestFlaggedRef.current).filter((id) => latestFlaggedRef.current[id]),
        timeTakenSeconds: timeLimitMinutes ? timeLimitMinutes * 60 : getElapsedSeconds(Date.now()),
        timedOut: true,
      });
      return;
    }

    const timer = setInterval(() => {
      const currentTime = Date.now();
      setNowMs(currentTime);

      if (deadlineMs && currentTime >= deadlineMs && !autoSubmittedRef.current) {
        autoSubmittedRef.current = true;
        clearInterval(timer);
        onSubmit({
          answers: latestAnswersRef.current,
          flaggedIds: Object.keys(latestFlaggedRef.current).filter((id) => latestFlaggedRef.current[id]),
          timeTakenSeconds: timeLimitMinutes ? timeLimitMinutes * 60 : getElapsedSeconds(currentTime),
          timedOut: true,
        });
      }
    }, 1000);

    return () => clearInterval(timer);
  }, [deadlineMs, timeLimitMinutes, startedAtMs, onSubmit]);

  const remainingSeconds = deadlineMs
    ? Math.max(0, Math.ceil((deadlineMs - nowMs) / 1000))
    : null;
  const elapsedSeconds = Math.max(0, Math.floor((nowMs - startedAtMs) / 1000));

  const currentQ = questions[currentIndex];
  if (!currentQ) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
        <p className="text-sm text-slate-600">This quiz has no questions.</p>
        <button
          type="button"
          onClick={onCancel}
          className="mt-4 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-medium text-white"
        >
          Back
        </button>
      </div>
    );
  }

  const answeredCount = questions.filter((q) => isQuestionAnswered(q, answers[q.id])).length;
  const flaggedCount = Object.values(flagged).filter(Boolean).length;
  const currentAnswer = answers[currentQ.id];
  const isPracticeRevealed = mode === 'practice' && Boolean(revealed[currentQ.id]);
  const practiceCheck = isPracticeRevealed ? gradeQuestion(currentQ, currentAnswer) : null;

  const setAnswer = (value) => {
    setAnswers((prev) => ({ ...prev, [currentQ.id]: value }));
  };

  const setMatchPair = (leftItem, rightValue) => {
    setAnswers((prev) => ({
      ...prev,
      [currentQ.id]: {
        ...(prev[currentQ.id] && typeof prev[currentQ.id] === 'object' ? prev[currentQ.id] : {}),
        [leftItem]: rightValue,
      },
    }));
  };

  const clearCurrentAnswer = () => {
    setAnswers((prev) => {
      const next = { ...prev };
      delete next[currentQ.id];
      return next;
    });
    if (mode === 'practice') {
      setRevealed((prev) => ({ ...prev, [currentQ.id]: false }));
    }
  };

  const toggleFlag = () => {
    setFlagged((prev) => ({ ...prev, [currentQ.id]: !prev[currentQ.id] }));
  };

  const handleConfirmSubmit = () => {
    if (autoSubmittedRef.current) return;
    autoSubmittedRef.current = true;
    setShowConfirmModal(false);
    onSubmit({
      answers,
      flaggedIds: Object.keys(flagged).filter((id) => flagged[id]),
      timeTakenSeconds: computeTimeTakenSeconds(Date.now()),
      timedOut: false,
    });
  };

  const timerStyle =
    remainingSeconds !== null
      ? remainingSeconds <= 15
        ? 'border-rose-300 bg-rose-50 text-rose-800'
        : remainingSeconds <= 60
        ? 'border-amber-300 bg-amber-50 text-amber-800'
        : 'border-slate-200 bg-slate-50 text-slate-800'
      : 'border-emerald-200 bg-emerald-50 text-emerald-800';

  return (
    <div className="space-y-4">
      {/* Top Examination Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-5 py-3.5 shadow-2xs">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h1 className="truncate text-base font-bold text-slate-900">{quiz.title}</h1>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                mode === 'practice'
                  ? 'bg-emerald-100 text-emerald-800'
                  : 'bg-slate-900 text-white'
              }`}
            >
              {mode === 'practice' ? 'Practice Mode' : 'Exam Mode'}
            </span>
          </div>
          <p className="text-xs text-slate-500">
            Answered {answeredCount} of {questions.length}
            {flaggedCount > 0 ? ` • ${flaggedCount} marked for review` : ''}
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div
            data-testid="quiz-timer"
            className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm font-mono font-semibold ${timerStyle}`}
          >
            <Clock className="h-4 w-4" />
            {remainingSeconds !== null ? (
              <span>{formatDuration(remainingSeconds)}</span>
            ) : (
              <span>{formatDuration(elapsedSeconds)} (Untimed)</span>
            )}
          </div>
          <button
            type="button"
            onClick={() => setShowConfirmModal(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
          >
            <Send className="h-3.5 w-3.5" />
            Submit Quiz
          </button>
        </div>
      </div>

      {/* Main Layout: Question Card + Navigator Palette */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-4">
        {/* Question Card */}
        <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-6 shadow-2xs lg:col-span-3">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-md bg-indigo-50 px-2.5 py-1 text-xs font-bold text-indigo-700">
                  Question {currentIndex + 1} of {questions.length}
                </span>
                <span className="rounded-md bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700">
                  {QUESTION_TYPE_LABELS[currentQ.type] || currentQ.type}
                </span>
                <span
                  className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                    DIFFICULTY_STYLES[currentQ.difficulty] || DIFFICULTY_STYLES.medium
                  }`}
                >
                  {DIFFICULTY_LABELS[currentQ.difficulty] || currentQ.difficulty}
                </span>
              </div>

              <button
                type="button"
                onClick={toggleFlag}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                  flagged[currentQ.id]
                    ? 'border-amber-400 bg-amber-50 text-amber-800'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                <Flag className="h-3.5 w-3.5" />
                {flagged[currentQ.id] ? 'Marked for Review' : 'Mark for Review'}
              </button>
            </div>

            {/* Question Prompt */}
            <div className="mt-5">
              <h2 className="text-base leading-relaxed font-semibold whitespace-pre-line text-slate-900 sm:text-lg">
                {currentQ.question}
              </h2>
              {currentQ.type === 'assertion_reason' && currentQ.assertion && currentQ.reason && (
                <div className="mt-3 space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm">
                  <div>
                    <span className="font-bold text-indigo-700">Assertion (A): </span>
                    <span className="text-slate-800">{currentQ.assertion}</span>
                  </div>
                  <div>
                    <span className="font-bold text-sky-700">Reason (R): </span>
                    <span className="text-slate-800">{currentQ.reason}</span>
                  </div>
                </div>
              )}
            </div>

            {/* Interactive Answer Input Area */}
            <div className="mt-5">
              {(currentQ.type === 'mcq' ||
                currentQ.type === 'assertion_reason' ||
                ((currentQ.type === 'conceptual' || currentQ.type === 'application') &&
                  Array.isArray(currentQ.options) &&
                  currentQ.options.length > 0)) && (
                <div className="space-y-2.5">
                  {(currentQ.options || []).map((option, idx) => {
                    const letter = String.fromCharCode(65 + idx);
                    const isSelected = currentAnswer === option;
                    return (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => setAnswer(option)}
                        className={`flex w-full items-start gap-3 rounded-xl border p-3.5 text-left text-sm transition-colors ${
                          isSelected
                            ? 'border-indigo-600 bg-indigo-50/70 text-indigo-950'
                            : 'border-slate-200 bg-white text-slate-800 hover:border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        <span
                          className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs font-bold ${
                            isSelected
                              ? 'border-indigo-600 bg-indigo-600 text-white'
                              : 'border-slate-300 bg-slate-50 text-slate-600'
                          }`}
                        >
                          {letter}
                        </span>
                        <span className="pt-0.5 leading-relaxed">{option}</span>
                      </button>
                    );
                  })}
                </div>
              )}

              {currentQ.type === 'true_false' && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {['True', 'False'].map((choice) => {
                    const isSelected = currentAnswer === choice;
                    return (
                      <button
                        key={choice}
                        type="button"
                        onClick={() => setAnswer(choice)}
                        className={`flex items-center justify-center gap-2 rounded-xl border py-4 text-sm font-semibold transition-colors ${
                          isSelected
                            ? 'border-indigo-600 bg-indigo-50 text-indigo-900'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {choice}
                      </button>
                    );
                  })}
                </div>
              )}

              {currentQ.type === 'fill_blank' && (
                <div className="space-y-2">
                  <label className="block text-xs font-medium text-slate-600">
                    Type the missing word or phrase:
                  </label>
                  <input
                    type="text"
                    value={typeof currentAnswer === 'string' ? currentAnswer : ''}
                    onChange={(e) => setAnswer(e.target.value)}
                    placeholder="Enter your answer..."
                    className="w-full rounded-xl border border-slate-300 px-4 py-3 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                  />
                  {mode === 'practice' && currentQ.hint && (
                    <p className="text-xs text-slate-500">Hint: {currentQ.hint}</p>
                  )}
                </div>
              )}

              {(currentQ.type === 'direct' ||
                ((currentQ.type === 'conceptual' || currentQ.type === 'application') &&
                  (!Array.isArray(currentQ.options) || currentQ.options.length === 0))) && (
                <div className="space-y-2">
                  <label className="block text-xs font-medium text-slate-600">
                    Write a concise factual answer:
                  </label>
                  <textarea
                    rows={3}
                    value={typeof currentAnswer === 'string' ? currentAnswer : ''}
                    onChange={(e) => setAnswer(e.target.value)}
                    placeholder="Type your factual response based on the PDF..."
                    className="w-full rounded-xl border border-slate-300 px-4 py-3 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              )}

              {currentQ.type === 'match' && (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="text-xs font-bold tracking-wide text-slate-500 uppercase">
                      Column A (Item)
                    </div>
                    <div className="hidden text-xs font-bold tracking-wide text-slate-500 uppercase sm:block">
                      Column B (Select Match)
                    </div>
                  </div>
                  {(currentQ.pairs || []).map((pair, idx) => {
                    const selectedMatch =
                      currentAnswer && typeof currentAnswer === 'object'
                        ? currentAnswer[pair.left] || ''
                        : '';
                    return (
                      <div
                        key={pair.id || idx}
                        className="grid grid-cols-1 items-center gap-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3 sm:grid-cols-2"
                      >
                        <div className="text-sm font-medium text-slate-900">
                          <span className="mr-2 text-xs font-bold text-indigo-600">
                            {idx + 1}.
                          </span>
                          {pair.left}
                        </div>
                        <select
                          value={selectedMatch}
                          onChange={(e) => setMatchPair(pair.left, e.target.value)}
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 focus:border-indigo-500 focus:outline-none"
                        >
                          <option value="">-- Choose match --</option>
                          {(currentQ.rightOptions || []).map((opt, oIdx) => (
                            <option key={oIdx} value={opt}>
                              {String.fromCharCode(65 + oIdx)}. {opt}
                            </option>
                          ))}
                        </select>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Practice Mode Immediate Reveal */}
            {mode === 'practice' && (
              <div className="mt-5">
                {!isPracticeRevealed ? (
                  <button
                    type="button"
                    disabled={!isQuestionAnswered(currentQ, currentAnswer)}
                    onClick={() => setRevealed((prev) => ({ ...prev, [currentQ.id]: true }))}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-600 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
                  >
                    <HelpCircle className="h-4 w-4" />
                    Check Answer (Practice Mode)
                  </button>
                ) : (
                  <div
                    className={`rounded-xl border p-4 text-sm ${
                      practiceCheck?.isCorrect
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                        : 'border-rose-200 bg-rose-50 text-rose-900'
                    }`}
                  >
                    <div className="flex items-center gap-2 font-bold">
                      {practiceCheck?.isCorrect ? (
                        <>
                          <CheckCircle2 className="h-4 w-4 text-emerald-600" /> Correct!
                        </>
                      ) : (
                        <>
                          <XCircle className="h-4 w-4 text-rose-600" /> Incorrect
                        </>
                      )}
                    </div>
                    {currentQ.type !== 'match' && !practiceCheck?.isCorrect && (
                      <p className="mt-1 text-xs">
                        <span className="font-semibold">Correct Answer:</span>{' '}
                        {String(currentQ.correctAnswer)}
                      </p>
                    )}
                    <p className="mt-1.5 text-xs leading-relaxed">{currentQ.explanation}</p>
                    {currentQ.sourcePage && (
                      <p className="mt-1 text-[11px] opacity-80">
                        Source: {quiz.pdfName}, Page {currentQ.sourcePage}
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Bottom Controls */}
          <div className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={currentIndex === 0}
                onClick={() => setCurrentIndex((i) => Math.max(0, i - 1))}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
              >
                <ChevronLeft className="h-4 w-4" />
                Previous
              </button>
              <button
                type="button"
                onClick={clearCurrentAnswer}
                className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50"
              >
                Clear Answer
              </button>
            </div>

            {currentIndex < questions.length - 1 ? (
              <button
                type="button"
                onClick={() => setCurrentIndex((i) => Math.min(questions.length - 1, i + 1))}
                className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
              >
                Next
                <ChevronRight className="h-4 w-4" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setShowConfirmModal(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
              >
                <Send className="h-3.5 w-3.5" />
                Submit Quiz
              </button>
            )}
          </div>
        </div>

        {/* Question Palette Sidebar */}
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
          <h3 className="text-xs font-bold tracking-wide text-slate-700 uppercase">
            Question Navigator
          </h3>
          <div className="mt-3 grid grid-cols-5 gap-2">
            {questions.map((q, idx) => {
              const answered = isQuestionAnswered(q, answers[q.id]);
              const isFlagged = Boolean(flagged[q.id]);
              const isCurrent = idx === currentIndex;

              let style = 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100';
              if (isFlagged) {
                style = 'border-amber-400 bg-amber-50 text-amber-800';
              } else if (answered) {
                style = 'border-emerald-400 bg-emerald-50 text-emerald-800';
              }

              return (
                <button
                  key={q.id}
                  type="button"
                  onClick={() => setCurrentIndex(idx)}
                  className={`relative flex h-9 items-center justify-center rounded-lg border text-xs font-semibold transition-all ${style} ${
                    isCurrent ? 'ring-2 ring-indigo-600 ring-offset-1' : ''
                  }`}
                >
                  {idx + 1}
                </button>
              );
            })}
          </div>

          <div className="mt-4 space-y-1.5 border-t border-slate-100 pt-3 text-[11px] text-slate-600">
            <div className="flex items-center gap-2">
              <span className="h-3 w-3 rounded border border-emerald-400 bg-emerald-50" /> Answered (
              {answeredCount})
            </div>
            <div className="flex items-center gap-2">
              <span className="h-3 w-3 rounded border border-amber-400 bg-amber-50" /> Marked for
              Review ({flaggedCount})
            </div>
            <div className="flex items-center gap-2">
              <span className="h-3 w-3 rounded border border-slate-200 bg-slate-50" /> Unanswered (
              {questions.length - answeredCount})
            </div>
          </div>

          <button
            type="button"
            onClick={onCancel}
            className="mt-4 w-full rounded-lg border border-slate-200 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50"
          >
            Exit Without Saving
          </button>
        </div>
      </div>

      {/* Submit Confirmation Modal */}
      {showConfirmModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl">
            <h2 className="text-lg font-bold text-slate-900">Submit Quiz?</h2>
            <p className="mt-2 text-sm text-slate-600">
              You have answered <span className="font-semibold">{answeredCount}</span> of{' '}
              <span className="font-semibold">{questions.length}</span> questions.
              {questions.length - answeredCount > 0 &&
                ` ${questions.length - answeredCount} question(s) remain unattempted.`}
              {flaggedCount > 0 && ` ${flaggedCount} question(s) are marked for review.`}
            </p>
            <div className="mt-5 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setShowConfirmModal(false)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Continue Reviewing
              </button>
              <button
                type="button"
                onClick={handleConfirmSubmit}
                className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
              >
                Confirm & Submit
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
