import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileText,
  Loader2,
  Play,
  RefreshCw,
  ShieldCheck,
  Sliders,
  Sparkles,
  Upload,
} from 'lucide-react';
import { useState } from 'react';
import {
  ACTIVE_QUESTION_TYPES,
  DIFFICULTY_LABELS,
  QUESTION_TYPE_LABELS,
} from '../utils/formatters.js';

const DIFFICULTIES = [
  { id: 'easy', label: 'Easy', desc: 'Basic understanding and direct facts' },
  { id: 'medium', label: 'Medium', desc: 'Conceptual understanding and comparisons' },
  { id: 'hard', label: 'Hard', desc: 'Analytical and multi-concept questions' },
  {
    id: 'very_hard',
    label: 'Very Hard',
    desc: 'UPSC, SSC CGL, Banking & State PSC competitive standard',
  },
];

function isPositiveWholeNumber(val) {
  return /^[1-9]\d*$/.test(String(val ?? '').trim());
}

export default function QuizGeneratorView({
  pdfs,
  selectedPdfId,
  onSelectPdfId,
  onUploadPdf,
  onGenerateQuiz,
  onAcceptPartialQuiz,
  onDiscardGenerationSession,
  generationSessions = [],
  onStartQuiz,
  onNavigateLibrary,
  aiStatus = { aiConfigured: false, model: null },
  aiGenerating = false,
  aiProgress = null,
}) {
  const selectedPdf = pdfs.find((p) => p.id === selectedPdfId) || pdfs[0] || null;
  const defaultTitle = selectedPdf ? `${selectedPdf.name.replace(/\.pdf$/i, '')} — Practice Quiz` : '';

  const [customTitle, setCustomTitle] = useState(null);
  const [questionCountInput, setQuestionCountInput] = useState('10');
  const [timeLimitInput, setTimeLimitInput] = useState('15');
  const [selectedTypes, setSelectedTypes] = useState(ACTIVE_QUESTION_TYPES);
  const [difficulty, setDifficulty] = useState('medium');
  const [mode, setMode] = useState('exam');
  const [verifyAnswers, setVerifyAnswers] = useState(true);
  const [showTextPreview, setShowTextPreview] = useState(false);

  const [generatedResult, setGeneratedResult] = useState(null);
  const [usedSignatures, setUsedSignatures] = useState([]);
  const [usedQuestions, setUsedQuestions] = useState([]);
  const [errorMsg, setErrorMsg] = useState('');

  const activeTypes = selectedTypes.filter((t) => ACTIVE_QUESTION_TYPES.includes(t));
  const title = customTitle !== null ? customTitle : defaultTitle;

  const parsedCount = isPositiveWholeNumber(questionCountInput)
    ? Number.parseInt(questionCountInput.trim(), 10)
    : null;
  const parsedTimeLimit = isPositiveWholeNumber(timeLimitInput)
    ? Number.parseInt(timeLimitInput.trim(), 10)
    : null;

  const estimatedFeasibleMax = selectedPdf
    ? Math.max(4, Math.floor((selectedPdf.wordCount || 0) / (difficulty === 'very_hard' ? 38 : 22)))
    : 0;
  const exceedsFeasibility =
    Boolean(selectedPdf && parsedCount) && parsedCount > estimatedFeasibleMax;

  const handleChangePdf = (newId) => {
    onSelectPdfId(newId);
    setCustomTitle(null);
    setGeneratedResult(null);
    setUsedSignatures([]);
    setUsedQuestions([]);
    setErrorMsg('');
  };

  const toggleType = (typeId) => {
    setSelectedTypes((prev) =>
      prev.includes(typeId) ? prev.filter((t) => t !== typeId) : [...prev, typeId]
    );
  };

  const runGeneration = async (isRegenerate = false, resumeSessionObj = null) => {
    setErrorMsg('');
    if (!selectedPdf) {
      setErrorMsg('Please upload or select a PDF first.');
      return;
    }
    const targetCount = resumeSessionObj?.requestedCount || parsedCount;
    if (!targetCount) {
      setErrorMsg('Question count must be a positive whole number (1 or greater).');
      return;
    }
    if (mode === 'exam' && !parsedTimeLimit) {
      setErrorMsg('Exam time limit must be a positive whole number of minutes (1 or greater).');
      return;
    }
    const targetTypes =
      resumeSessionObj?.questionTypes?.filter((t) => ACTIVE_QUESTION_TYPES.includes(t)) || activeTypes;
    if (targetTypes.length === 0) {
      setErrorMsg('Select at least one question type (MCQ, Match the Following, or True / False).');
      return;
    }

    const excludeSigs = isRegenerate ? usedSignatures : [];
    const excludeQs = isRegenerate ? usedQuestions : [];

    const result = await onGenerateQuiz({
      pdf: selectedPdf,
      title: title.trim() || `${selectedPdf.name.replace(/\.pdf$/i, '')} Quiz`,
      questionCount: targetCount,
      timeLimitMinutes: mode === 'exam' ? parsedTimeLimit : null,
      questionTypes: targetTypes,
      difficulty: resumeSessionObj?.difficulty || difficulty,
      verifyAnswers,
      excludeSignatures: excludeSigs,
      excludeQuestions: excludeQs,
      resumeSession: resumeSessionObj,
    });

    if (result?.error) {
      setErrorMsg(result.error);
      setGeneratedResult(null);
      return;
    }

    if (result?.pendingPartialQuiz) {
      setGeneratedResult({
        quiz: null,
        pendingPartialQuiz: result.pendingPartialQuiz,
        sessionId: result.sessionId,
        requestedCount: result.requestedCount,
        generatedCount: result.generatedCount,
        shortfallReason: result.shortfallReason,
        coverageManifest: result.coverageManifest,
        warnings: result.warnings,
        configuredTimeLimit: mode === 'exam' ? parsedTimeLimit : null,
      });
      return;
    }

    if (result?.quiz) {
      setGeneratedResult({
        ...result,
        requestedCount: targetCount,
        generatedCount: result.quiz.questions.length,
        configuredTimeLimit: mode === 'exam' ? parsedTimeLimit : null,
      });
      const newSigs = result.quiz.questions.map((q) => q.factSignature).filter(Boolean);
      const newQs = result.quiz.questions.map((q) => q.question).filter(Boolean);
      setUsedSignatures((prev) => (isRegenerate ? [...prev, ...newSigs] : newSigs));
      setUsedQuestions((prev) => (isRegenerate ? [...prev, ...newQs] : newQs));
    } else {
      setGeneratedResult(result);
      if (isRegenerate && excludeSigs.length > 0) {
        setErrorMsg(
          'All distinct factual questions for these settings were already generated in the previous set. Click "Generate Quiz" again to generate a fresh set.'
        );
        setUsedSignatures([]);
        setUsedQuestions([]);
      }
    }
  };

  const handleConfirmPartialSet = async () => {
    if (!generatedResult?.pendingPartialQuiz || !onAcceptPartialQuiz) return;
    const savedQuiz = await onAcceptPartialQuiz(
      generatedResult.pendingPartialQuiz,
      generatedResult.sessionId
    );
    setGeneratedResult({
      quiz: savedQuiz,
      requestedCount: generatedResult.requestedCount,
      generatedCount: savedQuiz.questions.length,
      coverageManifest: generatedResult.coverageManifest,
      warnings: generatedResult.warnings,
      configuredTimeLimit: generatedResult.configuredTimeLimit,
    });
    const newSigs = savedQuiz.questions.map((q) => q.factSignature).filter(Boolean);
    const newQs = savedQuiz.questions.map((q) => q.question).filter(Boolean);
    setUsedSignatures(newSigs);
    setUsedQuestions(newQs);
  };

  const resumableSessionsForPdf = selectedPdf
    ? generationSessions.filter(
        (s) => s.pdfId === selectedPdf.id && s.status !== 'completed'
      )
    : [];

  const failedPagesCount =
    selectedPdf?.failedPagesCount ??
    (selectedPdf?.pageStatuses || []).filter((s) => s.method === 'failed').length;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-slate-900">Quiz Generator</h1>
        <p className="text-sm text-slate-600">
          Powered exclusively by Google Gemini AI. Generate verified MCQs, Match the Following, and True / False questions strictly from your PDF.
        </p>
      </div>

      {pdfs.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
          <FileText className="mx-auto h-10 w-10 text-slate-300" />
          <h2 className="mt-3 text-base font-semibold text-slate-900">No PDFs Available</h2>
          <p className="mt-1 text-sm text-slate-600">
            Upload a PDF first to extract study content and generate Gemini AI quizzes.
          </p>
          <div className="mt-4 flex justify-center gap-3">
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700">
              <Upload className="h-4 w-4" />
              Upload PDF Now
              <input
                type="file"
                accept=".pdf,application/pdf"
                className="hidden"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (f) await onUploadPdf(f);
                  e.target.value = '';
                }}
              />
            </label>
            <button
              type="button"
              onClick={onNavigateLibrary}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Open PDF Library
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          {/* Configuration Form */}
          <div className="space-y-5 rounded-xl border border-slate-200 bg-white p-5 lg:col-span-2">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <Sliders className="h-4 w-4 text-indigo-600" />
                <h2 className="text-base font-semibold text-slate-900">Quiz Configuration</h2>
              </div>
              <div className="flex items-center gap-2">
                {aiStatus.aiConfigured ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-700">
                    <Sparkles className="h-3 w-3" />
                    Gemini AI ({aiStatus.model || 'gemini-3.5-flash'})
                  </span>
                ) : (
                  <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800">
                    Server GEMINI_API_KEY Needed
                  </span>
                )}
              </div>
            </div>

            {/* PDF Selection */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 uppercase">
                1. Source PDF Document
              </label>
              <div className="mt-1.5 flex flex-col gap-2 sm:flex-row sm:items-center">
                <select
                  value={selectedPdf?.id || ''}
                  onChange={(e) => handleChangePdf(e.target.value)}
                  className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                >
                  {pdfs.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.pageCount} pages, {p.wordCount.toLocaleString()} words)
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => setShowTextPreview((v) => !v)}
                  className="shrink-0 rounded-lg border border-slate-300 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  {showTextPreview ? 'Hide Text Preview' : 'Preview Extracted Text'}
                </button>
              </div>

              {failedPagesCount > 0 && (
                <div className="mt-2 flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
                  <span>
                    {failedPagesCount} page(s) in this PDF could not be extracted and require OCR or manual review (view details in PDF Library).
                  </span>
                </div>
              )}

              {showTextPreview && selectedPdf && (
                <div className="custom-scrollbar mt-3 max-h-48 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs leading-relaxed whitespace-pre-wrap text-slate-700">
                  {selectedPdf.fullText.slice(0, 3500)}
                  {selectedPdf.fullText.length > 3500 ? '\n\n... (Open PDF Library to browse all pages)' : ''}
                </div>
              )}
            </div>

            {/* Quiz Title & Uncapped Question Count */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 uppercase">
                  2. Quiz Title
                </label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setCustomTitle(e.target.value)}
                  placeholder="Enter a title for this quiz"
                  className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="question-count-input"
                  className="block text-xs font-semibold text-slate-700 uppercase"
                >
                  Number of Questions
                </label>
                <input
                  id="question-count-input"
                  type="number"
                  min={1}
                  step={1}
                  value={questionCountInput}
                  onChange={(e) => setQuestionCountInput(e.target.value)}
                  placeholder="e.g. 10, 25, 100"
                  className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                />
              </div>
            </div>

            {exceedsFeasibility && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                Feasibility notice: &quot;{selectedPdf.name}&quot; contains{' '}
                <strong>{selectedPdf.wordCount.toLocaleString()}</strong> words (~
                {estimatedFeasibleMax} distinct high-quality questions estimated at{' '}
                <strong>{DIFFICULTY_LABELS[difficulty]}</strong> difficulty). Fewer questions will
                be returned if needed rather than adding filler.
              </div>
            )}

            {/* Strictly Three Question Types */}
            <div>
              <div className="flex items-center justify-between">
                <label className="block text-xs font-semibold text-slate-700 uppercase">
                  3. Question Types (3 Supported Formats)
                </label>
                <button
                  type="button"
                  onClick={() => setSelectedTypes(ACTIVE_QUESTION_TYPES)}
                  className="text-xs font-medium text-indigo-600 hover:text-indigo-700"
                >
                  Select All
                </button>
              </div>
              <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
                {ACTIVE_QUESTION_TYPES.map((typeId) => {
                  const checked = activeTypes.includes(typeId);
                  return (
                    <label
                      key={typeId}
                      className={`flex cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2.5 text-sm transition-colors ${
                        checked
                          ? 'border-indigo-500 bg-indigo-50/70 text-indigo-900'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleType(typeId)}
                        className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                      />
                      <span className="font-medium">{QUESTION_TYPE_LABELS[typeId]}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            {/* Four Difficulty Levels */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 uppercase">
                4. Difficulty Level
              </label>
              <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
                {DIFFICULTIES.map((d) => {
                  const isSelected = difficulty === d.id;
                  const activeStyle =
                    d.id === 'very_hard'
                      ? 'border-purple-700 bg-purple-700 text-white'
                      : 'border-indigo-600 bg-indigo-600 text-white';
                  return (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => setDifficulty(d.id)}
                      className={`rounded-lg border px-2.5 py-2 text-center text-xs font-semibold transition-colors ${
                        isSelected
                          ? activeStyle
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                      title={d.desc}
                    >
                      {d.label}
                    </button>
                  );
                })}
              </div>
              <p className="mt-1.5 text-[11px] text-slate-600">
                {DIFFICULTIES.find((d) => d.id === difficulty)?.desc}
              </p>
            </div>

            {/* Quiz Mode & User-Controlled Time Limit */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold text-slate-700 uppercase">
                  5. Quiz Mode
                </label>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setMode('exam')}
                    className={`rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${
                      mode === 'exam'
                        ? 'border-slate-900 bg-slate-900 text-white'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    Exam Mode
                  </button>
                  <button
                    type="button"
                    onClick={() => setMode('practice')}
                    className={`rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${
                      mode === 'practice'
                        ? 'border-emerald-600 bg-emerald-600 text-white'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    Practice Mode
                  </button>
                </div>
                <p className="mt-1 text-[11px] text-slate-500">
                  {mode === 'exam'
                    ? 'Timed examination mode with answers hidden until submission.'
                    : 'Untimed practice mode with immediate answer checking.'}
                </p>
              </div>

              <div>
                <label
                  htmlFor="time-limit-input"
                  className="block text-xs font-semibold text-slate-700 uppercase"
                >
                  6. Time Limit (Minutes)
                </label>
                {mode === 'exam' ? (
                  <>
                    <div className="mt-2 flex items-center gap-2">
                      <Clock className="h-4 w-4 shrink-0 text-slate-400" />
                      <input
                        id="time-limit-input"
                        type="number"
                        min={1}
                        step={1}
                        value={timeLimitInput}
                        onChange={(e) => setTimeLimitInput(e.target.value)}
                        placeholder="Minutes (e.g. 15, 60, 180)"
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                      />
                    </div>
                    <p className="mt-1 text-[11px] text-slate-500">
                      Countdown starts only when you click Start Exam and auto-submits when expired.
                    </p>
                  </>
                ) : (
                  <div className="mt-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800">
                    Untimed (Practice Mode)
                  </div>
                )}
              </div>
            </div>

            <div className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 text-xs text-slate-600">
              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={verifyAnswers}
                  onChange={(e) => setVerifyAnswers(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600"
                />
                <span>
                  Independently verify generated answers, source evidence, and difficulty standard against PDF text
                </span>
              </label>
            </div>

            {/* Resumable Generation Sessions Banner */}
            {!aiGenerating && resumableSessionsForPdf.length > 0 && (
              <div className="space-y-2 rounded-xl border border-indigo-200 bg-indigo-50/70 p-3.5 text-xs">
                <div className="font-semibold text-indigo-950">
                  Saved Incomplete Generation Session Found
                </div>
                {resumableSessionsForPdf.slice(0, 2).map((sess) => {
                  const readyCount = sess.collectedQuestions?.length || 0;
                  const target = sess.requestedCount || 10;
                  return (
                    <div
                      key={sess.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-indigo-100 bg-white px-3 py-2"
                    >
                      <div className="text-slate-700">
                        <span className="font-semibold text-slate-900">
                          {readyCount} / {target} validated
                        </span>{' '}
                        • {DIFFICULTY_LABELS[sess.difficulty] || sess.difficulty} • Batch #{sess.batchNumber || 1}
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => runGeneration(false, sess)}
                          className="rounded-md bg-indigo-600 px-2.5 py-1 font-semibold text-white hover:bg-indigo-700"
                        >
                          Resume ({Math.max(0, target - readyCount)} remaining)
                        </button>
                        {onDiscardGenerationSession && (
                          <button
                            type="button"
                            onClick={() => onDiscardGenerationSession(sess.id)}
                            className="rounded-md border border-slate-200 px-2 py-1 text-slate-600 hover:bg-slate-50"
                          >
                            Discard
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Real-Time Full PDF Analysis & Iterative Batch Telemetry */}
            {aiGenerating && (
              <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-4" data-testid="ai-generation-telemetry">
                <div className="flex items-center gap-2 text-xs font-semibold text-indigo-900">
                  <Loader2 className="h-4 w-4 animate-spin text-indigo-600" />
                  <span>{aiProgress?.message || 'Analyzing full PDF & generating questions with Gemini AI...'}</span>
                </div>

                <div className="mt-3 grid grid-cols-2 gap-2 text-[11px] sm:grid-cols-3">
                  <div className="rounded-md bg-white px-2.5 py-1.5">
                    <span className="text-slate-500">Total Pages: </span>
                    <strong className="text-slate-900">{aiProgress?.coverageManifest?.totalPages ?? selectedPdf?.pageCount ?? 0}</strong>
                  </div>
                  <div className="rounded-md bg-white px-2.5 py-1.5">
                    <span className="text-slate-500">Analysed: </span>
                    <strong className="text-slate-900">
                      {aiProgress?.coverageManifest?.analyzedPagesCount ?? 0} ({aiProgress?.coverageManifest?.analysisComplete ? 'Complete' : 'In Progress'})
                    </strong>
                  </div>
                  <div className="rounded-md bg-white px-2.5 py-1.5">
                    <span className="text-slate-500">OCR / Failed: </span>
                    <strong className="text-slate-900">
                      {aiProgress?.coverageManifest?.ocrPagesCount ?? 0} OCR / {aiProgress?.coverageManifest?.failedPagesCount ?? 0} Failed
                    </strong>
                  </div>
                  <div className="rounded-md bg-white px-2.5 py-1.5">
                    <span className="text-slate-500">Valid / Requested: </span>
                    <strong className="text-indigo-700">
                      {aiProgress?.validCount ?? 0} / {aiProgress?.requestedCount ?? parsedCount ?? 0}
                    </strong>
                  </div>
                  <div className="rounded-md bg-white px-2.5 py-1.5">
                    <span className="text-slate-500">Remaining: </span>
                    <strong className="text-slate-900">{aiProgress?.remainingCount ?? parsedCount ?? 0}</strong>
                  </div>
                  <div className="rounded-md bg-white px-2.5 py-1.5">
                    <span className="text-slate-500">Current Batch: </span>
                    <strong className="text-slate-900">#{aiProgress?.batchNumber || 0}</strong>
                  </div>
                </div>
              </div>
            )}

            {errorMsg && (
              <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-3 text-xs text-rose-800">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-4">
              <button
                type="button"
                disabled={aiGenerating}
                onClick={() => runGeneration(false)}
                className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
              >
                {aiGenerating ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Sparkles className="h-4 w-4" />
                )}
                Generate Quiz
              </button>

              {generatedResult?.quiz && !aiGenerating && (
                <button
                  type="button"
                  onClick={() => runGeneration(true)}
                  className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  <RefreshCw className="h-4 w-4" />
                  Generate New Set
                </button>
              )}
            </div>

            <p className="text-[11px] text-slate-500">
              All questions are generated by Gemini AI using your server-side GEMINI_API_KEY and are subject to Google Gemini API rate limits and quotas.
            </p>
          </div>

          {/* Right Panel: Extraction Summary & Pre-Start Summary */}
          <div className="space-y-4">
            {selectedPdf && (
              <div className="rounded-xl border border-slate-200 bg-white p-5">
                <h3 className="text-sm font-semibold text-slate-900">PDF Extraction Status</h3>
                <p className="mt-0.5 truncate text-xs text-slate-500">{selectedPdf.name}</p>
                <div className="mt-3 space-y-2 text-xs">
                  <div className="flex justify-between rounded-md bg-slate-50 px-3 py-1.5">
                    <span className="text-slate-600">Pages Processed</span>
                    <span className="font-semibold text-slate-900">
                      {selectedPdf.processedPagesCount ?? selectedPdf.pageCount} /{' '}
                      {selectedPdf.pageCount}
                    </span>
                  </div>
                  <div className="flex justify-between rounded-md bg-slate-50 px-3 py-1.5">
                    <span className="text-slate-600">Extracted Words</span>
                    <span className="font-semibold text-slate-900">
                      {(selectedPdf.wordCount || 0).toLocaleString()}
                    </span>
                  </div>
                  <div className="flex justify-between rounded-md bg-slate-50 px-3 py-1.5">
                    <span className="text-slate-600">Pages Needing Review</span>
                    <span className="font-semibold text-slate-900">{failedPagesCount}</span>
                  </div>
                </div>
              </div>
            )}

            {generatedResult && (
              <div className="rounded-xl border border-slate-200 bg-white p-5">
                {generatedResult.pendingPartialQuiz ? (
                  <>
                    <div className="flex items-center gap-2 text-amber-700">
                      <AlertTriangle className="h-5 w-5" />
                      <h3 className="text-sm font-bold">
                        Partial Set Ready ({generatedResult.generatedCount} / {generatedResult.requestedCount} Questions)
                      </h3>
                    </div>

                    <div className="mt-2.5 space-y-1.5 rounded-lg border border-amber-100 bg-amber-50/60 p-3 text-xs text-slate-700">
                      <div className="flex justify-between">
                        <span>Requested vs. Generated</span>
                        <span className="font-semibold text-slate-900">
                          {generatedResult.generatedCount} / {generatedResult.requestedCount}
                        </span>
                      </div>
                      {generatedResult.coverageManifest && (
                        <div className="flex justify-between">
                          <span>PDF Pages Analysed</span>
                          <span className="font-semibold text-slate-900">
                            {generatedResult.coverageManifest.analyzedPagesCount} /{' '}
                            {generatedResult.coverageManifest.totalPages}
                          </span>
                        </div>
                      )}
                      <div className="flex justify-between">
                        <span>Duration</span>
                        <span className="font-semibold text-slate-900">
                          {mode === 'exam' && parsedTimeLimit
                            ? `${parsedTimeLimit} minute(s)`
                            : 'Untimed (Practice)'}
                        </span>
                      </div>
                    </div>

                    {generatedResult.shortfallReason && (
                      <p className="mt-3 text-xs leading-relaxed text-amber-900">
                        {generatedResult.shortfallReason}
                      </p>
                    )}

                    <div className="mt-4 flex flex-col gap-2">
                      <button
                        type="button"
                        disabled={aiGenerating}
                        onClick={() => {
                          const existingSession = generationSessions.find(
                            (s) => s.id === generatedResult.sessionId
                          );
                          if (existingSession) {
                            runGeneration(false, existingSession);
                          } else {
                            runGeneration(false, {
                              id: generatedResult.sessionId,
                              requestedCount: generatedResult.requestedCount,
                              difficulty: generatedResult.pendingPartialQuiz.config?.difficulty,
                              questionTypes: generatedResult.pendingPartialQuiz.config?.questionTypes,
                              collectedQuestions: generatedResult.pendingPartialQuiz.questions,
                              analyzedPages: [],
                            });
                          }
                        }}
                        className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        Continue Generating Remaining ({Math.max(0, generatedResult.requestedCount - generatedResult.generatedCount)})
                      </button>
                      <button
                        type="button"
                        disabled={aiGenerating}
                        onClick={handleConfirmPartialSet}
                        className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-emerald-600 bg-emerald-50 px-4 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-60"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Accept Partial Set ({generatedResult.generatedCount} Questions)
                      </button>
                    </div>
                  </>
                ) : generatedResult.quiz ? (
                  <>
                    <div className="flex items-center gap-2 text-emerald-700">
                      <CheckCircle2 className="h-5 w-5" />
                      <h3 className="text-sm font-bold">
                        Quiz Ready ({generatedResult.quiz.questions.length} Questions)
                      </h3>
                    </div>

                    <div className="mt-2.5 space-y-1.5 rounded-lg border border-slate-100 bg-slate-50 p-3 text-xs text-slate-700">
                      <div className="flex justify-between">
                        <span>Requested vs. Generated</span>
                        <span className="font-semibold text-slate-900">
                          {generatedResult.generatedCount} / {generatedResult.requestedCount}
                        </span>
                      </div>
                      {generatedResult.coverageManifest && (
                        <div className="flex justify-between">
                          <span>PDF Pages Analysed</span>
                          <span className="font-semibold text-slate-900">
                            {generatedResult.coverageManifest.analyzedPagesCount} /{' '}
                            {generatedResult.coverageManifest.totalPages}
                          </span>
                        </div>
                      )}
                      <div className="flex justify-between">
                        <span>Difficulty</span>
                        <span className="font-semibold text-slate-900">
                          {DIFFICULTY_LABELS[generatedResult.quiz.config?.difficulty] ||
                            generatedResult.quiz.config?.difficulty}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span>Duration</span>
                        <span className="font-semibold text-slate-900">
                          {mode === 'exam' && parsedTimeLimit
                            ? `${parsedTimeLimit} minute(s)`
                            : 'Untimed (Practice)'}
                        </span>
                      </div>
                    </div>

                    <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-600">
                      <ShieldCheck className="h-3.5 w-3.5 text-indigo-600" />
                      <span>
                        Generated via {generatedResult.quiz.config?.model || 'Gemini AI'}
                      </span>
                    </div>

                    {generatedResult.warnings?.length > 0 && (
                      <div className="mt-3 space-y-1 rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-800">
                        {generatedResult.warnings.map((w, idx) => (
                          <p key={idx}>{w}</p>
                        ))}
                      </div>
                    )}

                    <div className="mt-4 flex flex-col gap-2">
                      <button
                        type="button"
                        disabled={aiGenerating}
                        onClick={() =>
                          onStartQuiz(
                            generatedResult.quiz,
                            mode,
                            mode === 'exam' ? parsedTimeLimit : null
                          )
                        }
                        className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
                      >
                        <Play className="h-4 w-4" />
                        Start {mode === 'practice' ? 'Practice' : 'Exam'} Quiz
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                    {generatedResult.warnings?.[0] || 'No valid questions could be generated.'}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
