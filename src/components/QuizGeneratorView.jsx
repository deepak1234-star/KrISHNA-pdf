import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Cpu,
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
import { DIFFICULTY_LABELS, QUESTION_TYPE_LABELS } from '../utils/formatters.js';

const RULE_TYPES = ['mcq', 'fill_blank', 'true_false', 'direct', 'match'];
const AI_TYPES = [
  'mcq',
  'fill_blank',
  'true_false',
  'direct',
  'match',
  'conceptual',
  'application',
  'assertion_reason',
];

const DIFFICULTIES = [
  { id: 'easy', label: 'Easy', desc: 'Direct facts, definitions, names & dates' },
  { id: 'medium', label: 'Medium', desc: 'Conceptual connections & moderate distractors' },
  { id: 'hard', label: 'Hard', desc: 'Multi-concept analysis & scenario applications' },
  {
    id: 'very_hard',
    label: 'Very Hard',
    desc: 'Elite competitive standard (UPSC / SSC / Banking / State PSC)',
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
  const [userPickedEngine, setUserPickedEngine] = useState(null);
  const [selectedTypes, setSelectedTypes] = useState([
    'mcq',
    'fill_blank',
    'true_false',
    'direct',
    'match',
    'conceptual',
  ]);
  const [difficulty, setDifficulty] = useState('medium');
  const [mode, setMode] = useState('exam');
  const [verifyAnswers, setVerifyAnswers] = useState(true);
  const [autoFallback, setAutoFallback] = useState(true);
  const [showTextPreview, setShowTextPreview] = useState(false);

  const [generatedResult, setGeneratedResult] = useState(null);
  const [usedSignatures, setUsedSignatures] = useState([]);
  const [usedQuestions, setUsedQuestions] = useState([]);
  const [errorMsg, setErrorMsg] = useState('');

  const engineMode = userPickedEngine ?? (aiStatus.aiConfigured ? 'ai' : 'rule');
  const availableTypes = engineMode === 'ai' ? AI_TYPES : RULE_TYPES;
  const activeTypes = selectedTypes.filter((t) => availableTypes.includes(t));

  const title = customTitle !== null ? customTitle : defaultTitle;

  const parsedCount = isPositiveWholeNumber(questionCountInput)
    ? Number.parseInt(questionCountInput.trim(), 10)
    : null;
  const parsedTimeLimit = isPositiveWholeNumber(timeLimitInput)
    ? Number.parseInt(timeLimitInput.trim(), 10)
    : null;

  // Content feasibility check based on extracted PDF size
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

  const handleSwitchEngine = (nextEngine) => {
    setUserPickedEngine(nextEngine);
    setErrorMsg('');
    if (nextEngine === 'ai') {
      setSelectedTypes((prev) => (prev.length === 0 ? ['mcq', 'conceptual', 'true_false'] : prev));
    } else {
      setSelectedTypes((prev) => {
        const kept = prev.filter((t) => RULE_TYPES.includes(t));
        return kept.length > 0 ? kept : ['mcq', 'fill_blank', 'true_false'];
      });
    }
  };

  const handleSelectDifficulty = (nextDiff) => {
    setDifficulty(nextDiff);
    if (nextDiff === 'very_hard' && engineMode === 'ai') {
      // Ensure analytical/competitive formats are active for Very Hard
      setSelectedTypes((prev) => {
        const merged = new Set([...prev, 'mcq', 'conceptual', 'application', 'assertion_reason']);
        return Array.from(merged);
      });
    }
  };

  const toggleType = (typeId) => {
    setSelectedTypes((prev) =>
      prev.includes(typeId) ? prev.filter((t) => t !== typeId) : [...prev, typeId]
    );
  };

  const runGeneration = async (targetEngine, isRegenerate = false) => {
    setErrorMsg('');
    if (!selectedPdf) {
      setErrorMsg('Please upload or select a PDF first.');
      return;
    }
    if (!parsedCount) {
      setErrorMsg('Question count must be a positive whole number (1 or greater).');
      return;
    }
    if (mode === 'exam' && !parsedTimeLimit) {
      setErrorMsg('Exam time limit must be a positive whole number of minutes (1 or greater).');
      return;
    }

    const typesForRun =
      targetEngine === 'ai'
        ? activeTypes
        : activeTypes.filter((t) => RULE_TYPES.includes(t));

    if (typesForRun.length === 0) {
      setErrorMsg('Select at least one question type.');
      return;
    }

    const excludeSigs = isRegenerate ? usedSignatures : [];
    const excludeQs = isRegenerate ? usedQuestions : [];

    const result = await onGenerateQuiz({
      pdf: selectedPdf,
      title: title.trim() || `${selectedPdf.name.replace(/\.pdf$/i, '')} Quiz`,
      questionCount: parsedCount,
      timeLimitMinutes: mode === 'exam' ? parsedTimeLimit : null,
      questionTypes: typesForRun,
      difficulty,
      engineMode: targetEngine,
      verifyAnswers,
      autoFallback,
      excludeSignatures: excludeSigs,
      excludeQuestions: excludeQs,
    });

    if (result?.error) {
      setErrorMsg(result.error);
      setGeneratedResult(null);
      return;
    }

    if (result?.quiz) {
      setGeneratedResult({
        ...result,
        requestedCount: parsedCount,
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
          'All distinct factual items for these settings were already used in the previous set. Click "Generate Quiz" again to generate a fresh batch.'
        );
        setUsedSignatures([]);
        setUsedQuestions([]);
      }
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-slate-900">Quiz Generator</h1>
        <p className="text-sm text-slate-600">
          Configure custom question count, exam duration, difficulty tier, and generation mode.
        </p>
      </div>

      {pdfs.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
          <FileText className="mx-auto h-10 w-10 text-slate-300" />
          <h2 className="mt-3 text-base font-semibold text-slate-900">No PDFs Available</h2>
          <p className="mt-1 text-sm text-slate-600">
            Upload a text-based PDF first to extract study content and generate questions.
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
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <Sliders className="h-4 w-4 text-indigo-600" />
                <h2 className="text-base font-semibold text-slate-900">Quiz Configuration</h2>
              </div>
              {aiStatus.model && (
                <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-medium text-indigo-700">
                  Model: {aiStatus.model}
                </span>
              )}
            </div>

            {/* Generation Engine Selector */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 uppercase">
                Generation Engine
              </label>
              <div className="mt-2 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => handleSwitchEngine('ai')}
                  className={`flex items-start gap-3 rounded-xl border p-3 text-left transition-colors ${
                    engineMode === 'ai'
                      ? 'border-indigo-600 bg-indigo-50/70'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                  }`}
                >
                  <Sparkles
                    className={`mt-0.5 h-4 w-4 shrink-0 ${
                      engineMode === 'ai' ? 'text-indigo-600' : 'text-slate-400'
                    }`}
                  />
                  <div>
                    <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                      Gemini AI Mode
                      {aiStatus.aiConfigured ? (
                        <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                          Ready
                        </span>
                      ) : (
                        <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                          Server Key Needed
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-[11px] text-slate-600">
                      8 question types &amp; competitive-exam Very Hard reasoning with verification.
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => handleSwitchEngine('rule')}
                  className={`flex items-start gap-3 rounded-xl border p-3 text-left transition-colors ${
                    engineMode === 'rule'
                      ? 'border-slate-900 bg-slate-50'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                  }`}
                >
                  <Cpu
                    className={`mt-0.5 h-4 w-4 shrink-0 ${
                      engineMode === 'rule' ? 'text-slate-800' : 'text-slate-400'
                    }`}
                  />
                  <div>
                    <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                      Rule-Based Mode
                      <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">
                        Offline
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11px] text-slate-600">
                      Instant browser-only NLP engine (5 types) with zero external API calls.
                    </p>
                  </div>
                </button>
              </div>

              {engineMode === 'ai' && (
                <div className="mt-2.5 flex flex-wrap items-center gap-4 rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 text-xs text-slate-600">
                  <label className="flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={verifyAnswers}
                      onChange={(e) => setVerifyAnswers(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600"
                    />
                    <span>Independently verify answers &amp; difficulty against PDF</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={autoFallback}
                      onChange={(e) => setAutoFallback(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600"
                    />
                    <span>Auto-fallback to Rule-Based if AI fails</span>
                  </label>
                </div>
              )}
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
                be generated if needed rather than adding filler.
              </div>
            )}

            {/* Question Types */}
            <div>
              <div className="flex items-center justify-between">
                <label className="block text-xs font-semibold text-slate-700 uppercase">
                  3. Question Types
                </label>
                <button
                  type="button"
                  onClick={() => setSelectedTypes(availableTypes)}
                  className="text-xs font-medium text-indigo-600 hover:text-indigo-700"
                >
                  Select All
                </button>
              </div>
              <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2 md:grid-cols-3">
                {availableTypes.map((typeId) => {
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
                      onClick={() => handleSelectDifficulty(d.id)}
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

            {/* AI Generation Progress Bar */}
            {aiGenerating && (
              <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-4">
                <div className="flex items-center gap-2 text-xs font-semibold text-indigo-800">
                  <Loader2 className="h-4 w-4 animate-spin text-indigo-600" />
                  <span>{aiProgress?.message || 'Generating questions with Gemini AI...'}</span>
                </div>
                {aiProgress?.totalChunks > 0 && (
                  <div className="mt-2.5">
                    <div className="h-2 w-full overflow-hidden rounded-full bg-indigo-100">
                      <div
                        className="h-full bg-indigo-600 transition-all"
                        style={{
                          width: `${Math.min(
                            100,
                            Math.round((aiProgress.currentChunk / aiProgress.totalChunks) * 100)
                          )}%`,
                        }}
                      />
                    </div>
                    <div className="mt-1 flex justify-between text-[11px] text-indigo-700">
                      <span>
                        Section {aiProgress.currentChunk} / {aiProgress.totalChunks}
                      </span>
                      <span>{aiProgress.generatedSoFar || 0} candidate(s) ready</span>
                    </div>
                  </div>
                )}
              </div>
            )}

            {errorMsg && (
              <div className="space-y-2 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-3 text-xs text-rose-800">
                <div className="flex items-start gap-2">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{errorMsg}</span>
                </div>
                {engineMode === 'ai' && (
                  <button
                    type="button"
                    onClick={() => {
                      handleSwitchEngine('rule');
                      runGeneration('rule', false);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-slate-800"
                  >
                    <Cpu className="h-3.5 w-3.5" />
                    Generate with Offline Rule-Based Fallback
                  </button>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-4">
              <button
                type="button"
                disabled={aiGenerating}
                onClick={() => runGeneration(engineMode, false)}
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
                  onClick={() => runGeneration(engineMode, true)}
                  className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  <RefreshCw className="h-4 w-4" />
                  Generate New Set
                </button>
              )}
            </div>

            {engineMode === 'ai' && (
              <p className="text-[11px] text-slate-500">
                Gemini AI requests run securely on the server using your configured GEMINI_API_KEY and are subject to Google Gemini API rate limits and quotas.
              </p>
            )}
          </div>

          {/* Right Panel: Extracted Facts & Pre-Start Summary */}
          <div className="space-y-4">
            {selectedPdf && (
              <div className="rounded-xl border border-slate-200 bg-white p-5">
                <h3 className="text-sm font-semibold text-slate-900">Detected Study Material</h3>
                <p className="mt-0.5 truncate text-xs text-slate-500">{selectedPdf.name}</p>
                <div className="mt-3 space-y-2 text-xs">
                  <div className="flex justify-between rounded-md bg-slate-50 px-3 py-1.5">
                    <span className="text-slate-600">Quality Factual Sentences</span>
                    <span className="font-semibold text-slate-900">
                      {selectedPdf.stats?.qualitySentences ?? '—'}
                    </span>
                  </div>
                  <div className="flex justify-between rounded-md bg-slate-50 px-3 py-1.5">
                    <span className="text-slate-600">Definitions &amp; Terms</span>
                    <span className="font-semibold text-slate-900">
                      {selectedPdf.stats?.definitionsCount ?? 0}
                    </span>
                  </div>
                  <div className="flex justify-between rounded-md bg-slate-50 px-3 py-1.5">
                    <span className="text-slate-600">Dates &amp; Events</span>
                    <span className="font-semibold text-slate-900">
                      {selectedPdf.stats?.datesCount ?? 0}
                    </span>
                  </div>
                  <div className="flex justify-between rounded-md bg-slate-50 px-3 py-1.5">
                    <span className="text-slate-600">People &amp; Attributions</span>
                    <span className="font-semibold text-slate-900">
                      {selectedPdf.stats?.peopleCount ?? 0}
                    </span>
                  </div>
                  <div className="flex justify-between rounded-md bg-slate-50 px-3 py-1.5">
                    <span className="text-slate-600">Places &amp; Capitals</span>
                    <span className="font-semibold text-slate-900">
                      {selectedPdf.stats?.placesCount ?? 0}
                    </span>
                  </div>
                  <div className="flex justify-between rounded-md bg-slate-50 px-3 py-1.5">
                    <span className="text-slate-600">Quantities &amp; Functions</span>
                    <span className="font-semibold text-slate-900">
                      {(selectedPdf.stats?.quantitiesCount ?? 0) +
                        (selectedPdf.stats?.functionsCount ?? 0)}
                    </span>
                  </div>
                </div>
              </div>
            )}

            {generatedResult && (
              <div className="rounded-xl border border-slate-200 bg-white p-5">
                {generatedResult.quiz ? (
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
                        {generatedResult.quiz.config?.engineMode === 'ai'
                          ? `Generated via ${generatedResult.quiz.config?.model || 'Gemini AI'}`
                          : 'Generated via Offline Rule-Based Engine'}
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
                        onClick={() =>
                          onStartQuiz(
                            generatedResult.quiz,
                            mode,
                            mode === 'exam' ? parsedTimeLimit : null
                          )
                        }
                        className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700"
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
