import { AlertTriangle, Menu, ShieldCheck, Sparkles, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import AnalyticsView from './components/AnalyticsView.jsx';
import BackupImportModal from './components/BackupModal.jsx';
import DashboardView from './components/DashboardView.jsx';
import MyQuizzesView from './components/MyQuizzesView.jsx';
import PdfLibraryView from './components/PdfLibraryView.jsx';
import QuizGeneratorView from './components/QuizGeneratorView.jsx';
import QuizHistoryView from './components/QuizHistoryView.jsx';
import QuizRunnerView from './components/QuizRunnerView.jsx';
import ResultsReviewView from './components/ResultsReviewView.jsx';
import Sidebar from './components/Sidebar.jsx';
import { gradeQuizAttempt } from './engine/grader.js';
import { generateQuizFromPages } from './engine/questionGenerator.js';
import { extractKnowledgeBase } from './engine/textAnalysis.js';
import { fetchAiStatus, generateAiQuizFromPages } from './services/aiQuizClient.js';
import {
  clearAllAttempts,
  deleteAttempt,
  deletePdf,
  deleteQuiz,
  exportBackupData,
  generateId,
  getAllAttempts,
  getAllPdfs,
  getAllQuizzes,
  importBackupData,
  inspectBackupPayload,
  saveAttempt,
  savePdf,
  saveQuiz,
} from './services/db.js';
import { extractPdfFromFile } from './services/pdfExtractor.js';
import {
  clearActiveSession,
  createActiveSession,
  loadActiveSession,
  saveActiveSession,
} from './utils/examSession.js';
import { downloadJsonFile } from './utils/formatters.js';

const RULE_ONLY_TYPES = new Set(['mcq', 'fill_blank', 'true_false', 'direct', 'match']);

export default function App() {
  const [activeView, setActiveView] = useState('dashboard');
  const [mobileOpen, setMobileOpen] = useState(false);

  const [pdfs, setPdfs] = useState([]);
  const [quizzes, setQuizzes] = useState([]);
  const [attempts, setAttempts] = useState([]);
  const [loadingDb, setLoadingDb] = useState(true);

  const [selectedPdfId, setSelectedPdfId] = useState('');
  const [extractingState, setExtractingState] = useState({
    active: false,
    fileName: '',
    currentPage: 0,
    totalPages: 0,
  });
  const [uploadError, setUploadError] = useState(null);

  const [aiStatus, setAiStatus] = useState({ aiConfigured: false, model: null });
  const [aiGenerating, setAiGenerating] = useState(false);
  const [aiProgress, setAiProgress] = useState(null);

  const [activeRunner, setActiveRunner] = useState(() => loadActiveSession()); // active exam/practice session
  const [reviewState, setReviewState] = useState(null); // { attempt, focus }
  const [storageError, setStorageError] = useState('');
  const [pendingImport, setPendingImport] = useState(null);
  const [toast, setToast] = useState(null);

  const showToast = (message) => {
    setToast(message);
    setTimeout(() => {
      setToast((prev) => (prev === message ? null : prev));
    }, 3500);
  };

  const refreshFromDb = async () => {
    const [loadedPdfs, loadedQuizzes, loadedAttempts] = await Promise.all([
      getAllPdfs(),
      getAllQuizzes(),
      getAllAttempts(),
    ]);
    setPdfs(loadedPdfs);
    setQuizzes(loadedQuizzes);
    setAttempts(loadedAttempts);
    setSelectedPdfId((prev) => prev || loadedPdfs[0]?.id || '');
  };

  useEffect(() => {
    let active = true;
    Promise.all([getAllPdfs(), getAllQuizzes(), getAllAttempts(), fetchAiStatus()])
      .then(([loadedPdfs, loadedQuizzes, loadedAttempts, serverAiStatus]) => {
        if (!active) return;
        setPdfs(loadedPdfs);
        setQuizzes(loadedQuizzes);
        setAttempts(loadedAttempts);
        setAiStatus(serverAiStatus);
        if (loadedPdfs.length > 0) {
          setSelectedPdfId(loadedPdfs[0].id);
        }
      })
      .catch((err) => {
        console.error('Failed to initialize app:', err);
        setStorageError(err?.message || 'Unable to access local IndexedDB storage.');
      })
      .finally(() => {
        if (active) setLoadingDb(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleUploadPdf = async (file) => {
    setUploadError(null);
    setExtractingState({
      active: true,
      fileName: file.name,
      currentPage: 0,
      totalPages: 0,
    });

    try {
      const extracted = await extractPdfFromFile(file, (curr, total) => {
        setExtractingState({
          active: true,
          fileName: file.name,
          currentPage: curr,
          totalPages: total,
        });
      });

      if (extracted.isScanned) {
        setUploadError({
          title: `No Extractable Text Found in "${file.name}"`,
          message:
            'This PDF appears to be a scanned or image-only document without a selectable text layer. Scanned PDFs require OCR (Optical Character Recognition) to convert page images into text before quiz questions can be generated.',
        });
        return null;
      }

      const kb = extractKnowledgeBase(extracted.pages);
      const saved = await savePdf({
        name: extracted.name,
        fileSize: extracted.fileSize,
        pageCount: extracted.pageCount,
        pages: extracted.pages,
        fullText: extracted.fullText,
        wordCount: extracted.wordCount,
        charCount: extracted.charCount,
        stats: kb.stats,
      });

      setPdfs((prev) => [saved, ...prev]);
      setSelectedPdfId(saved.id);
      showToast(`Extracted ${saved.pageCount} page(s) from "${saved.name}".`);
      return saved;
    } catch (err) {
      setUploadError({
        title: `Failed to Process "${file.name}"`,
        message: err.message || 'An error occurred while reading this PDF.',
      });
      return null;
    } finally {
      setExtractingState({ active: false, fileName: '', currentPage: 0, totalPages: 0 });
    }
  };

  const handleDeletePdf = async (id) => {
    await deletePdf(id);
    setPdfs((prev) => prev.filter((p) => p.id !== id));
    if (selectedPdfId === id) {
      const remaining = pdfs.filter((p) => p.id !== id);
      setSelectedPdfId(remaining[0]?.id || '');
    }
    showToast('PDF deleted from local library.');
  };

  const runRuleBasedGeneration = async ({
    pdf,
    title,
    questionCount,
    timeLimitMinutes = null,
    questionTypes,
    difficulty,
    excludeSignatures = [],
    fallbackReason = null,
  }) => {
    const ruleTypes = questionTypes.filter((t) => RULE_ONLY_TYPES.has(t));
    const effectiveTypes = ruleTypes.length > 0 ? ruleTypes : ['mcq', 'fill_blank', 'true_false'];

    const output = generateQuizFromPages(pdf.pages, {
      questionCount,
      questionTypes: effectiveTypes,
      difficulty,
      excludeSignatures,
      pdfName: pdf.name,
      seed: Date.now() + Math.floor(Math.random() * 100000),
    });

    const warnings = [...(output.warnings || [])];
    if (fallbackReason) {
      warnings.unshift(`Switched to offline Rule-Based fallback (${fallbackReason}).`);
    }

    if (output.questions.length === 0) {
      return { quiz: null, warnings };
    }

    const quizRecord = await saveQuiz({
      title,
      pdfId: pdf.id,
      pdfName: pdf.name,
      config: {
        questionCount,
        timeLimitMinutes,
        questionTypes: effectiveTypes,
        difficulty,
        engineMode: 'rule',
      },
      questions: output.questions,
    });

    setQuizzes((prev) => [quizRecord, ...prev]);
    showToast(`Generated ${quizRecord.questions.length} question(s) (Rule-Based).`);
    return { quiz: quizRecord, warnings };
  };

  const handleGenerateQuiz = async ({
    pdf,
    title,
    questionCount,
    timeLimitMinutes = null,
    questionTypes,
    difficulty,
    engineMode = 'rule',
    verifyAnswers = true,
    autoFallback = true,
    excludeSignatures = [],
    excludeQuestions = [],
  }) => {
    if (engineMode !== 'ai') {
      return runRuleBasedGeneration({
        pdf,
        title,
        questionCount,
        timeLimitMinutes,
        questionTypes,
        difficulty,
        excludeSignatures,
      });
    }

    setAiGenerating(true);
    setAiProgress({
      phase: 'starting',
      currentChunk: 0,
      totalChunks: 1,
      generatedSoFar: 0,
      message: 'Preparing PDF chunks for Gemini AI...',
    });

    try {
      const output = await generateAiQuizFromPages(
        pdf.pages,
        {
          questionCount,
          questionTypes,
          difficulty,
          verifyAnswers,
          excludeSignatures,
          excludeQuestions,
          model: aiStatus.model || undefined,
        },
        (progress) => setAiProgress(progress)
      );

      if (output.questions.length === 0) {
        if (autoFallback) {
          return runRuleBasedGeneration({
            pdf,
            title,
            questionCount,
            timeLimitMinutes,
            questionTypes,
            difficulty,
            excludeSignatures,
            fallbackReason: 'Gemini returned 0 verified questions for these settings',
          });
        }
        return { quiz: null, warnings: output.warnings };
      }

      const quizRecord = await saveQuiz({
        title,
        pdfId: pdf.id,
        pdfName: pdf.name,
        config: {
          questionCount,
          timeLimitMinutes,
          questionTypes,
          difficulty,
          engineMode: 'ai',
          model: output.model || aiStatus.model || 'gemini-3.5-flash',
        },
        questions: output.questions,
      });

      setQuizzes((prev) => [quizRecord, ...prev]);
      showToast(`Generated ${quizRecord.questions.length} AI question(s).`);
      return { quiz: quizRecord, warnings: output.warnings };
    } catch (err) {
      if (autoFallback) {
        return runRuleBasedGeneration({
          pdf,
          title,
          questionCount,
          questionTypes,
          difficulty,
          excludeSignatures,
          fallbackReason: err.message || 'AI request failed',
        });
      }
      return { error: err.message || 'Gemini AI generation failed.' };
    } finally {
      setAiGenerating(false);
      setAiProgress(null);
    }
  };

  const handleRegenerateQuiz = async (existingQuiz, linkedPdf) => {
    const excludeSignatures = existingQuiz.questions
      .map((q) => q.factSignature)
      .filter(Boolean);
    const excludeQuestions = existingQuiz.questions.map((q) => q.question).filter(Boolean);
    const baseTitle = existingQuiz.title.replace(/\s*\(New Set\)$/, '');

    const res = await handleGenerateQuiz({
      pdf: linkedPdf,
      title: `${baseTitle} (New Set)`,
      questionCount: existingQuiz.config?.questionCount || existingQuiz.questions.length,
      questionTypes: existingQuiz.config?.questionTypes || [
        'mcq',
        'fill_blank',
        'true_false',
        'direct',
        'match',
      ],
      difficulty: existingQuiz.config?.difficulty || 'medium',
      engineMode:
        existingQuiz.config?.engineMode === 'ai' && aiStatus.aiConfigured ? 'ai' : 'rule',
      verifyAnswers: true,
      autoFallback: true,
      excludeSignatures,
      excludeQuestions,
    });

    if (!res?.quiz) {
      await handleGenerateQuiz({
        pdf: linkedPdf,
        title: `${baseTitle} (New Set)`,
        questionCount: existingQuiz.config?.questionCount || existingQuiz.questions.length,
        questionTypes: existingQuiz.config?.questionTypes || [
          'mcq',
          'fill_blank',
          'true_false',
          'direct',
          'match',
        ],
        difficulty: existingQuiz.config?.difficulty || 'medium',
        engineMode: 'rule',
        excludeSignatures: [],
      });
    }
  };

  const handleDeleteQuiz = async (id) => {
    await deleteQuiz(id);
    setQuizzes((prev) => prev.filter((q) => q.id !== id));
    showToast('Quiz deleted.');
  };

  const handleStartQuiz = (quiz, mode = 'exam', explicitTimeLimit = undefined) => {
    setReviewState(null);
    const resolvedTimeLimit =
      mode === 'practice'
        ? null
        : explicitTimeLimit !== undefined
        ? explicitTimeLimit
        : quiz.config?.timeLimitMinutes ?? null;
    const session = createActiveSession({
      quiz,
      mode,
      timeLimitMinutes: resolvedTimeLimit,
    });
    saveActiveSession(session);
    setActiveRunner(session);
  };

  const handleSubmitQuiz = async ({ answers, flaggedIds, timeTakenSeconds, timedOut = false }) => {
    if (!activeRunner) return;
    const { quiz, mode, timeLimitMinutes = null } = activeRunner;
    clearActiveSession();
    const graded = gradeQuizAttempt(quiz.questions, answers, timeTakenSeconds);

    try {
      const attemptRecord = await saveAttempt({
        quizId: quiz.id,
        quizTitle: quiz.title,
        pdfId: quiz.pdfId,
        pdfName: quiz.pdfName,
        mode,
        timeLimitMinutes,
        timedOut,
        answers,
        flaggedIds,
        questionsSnapshot: quiz.questions,
        ...graded,
      });

      setAttempts((prev) => [attemptRecord, ...prev]);
      setActiveRunner(null);
      setReviewState({ attempt: attemptRecord, focus: 'summary' });
      setActiveView('history');
      if (timedOut) {
        showToast('Time expired — your quiz was automatically submitted.');
      }
    } catch (err) {
      setStorageError(err?.message || 'Failed to save quiz attempt to IndexedDB.');
    }
  };

  const rebuildQuestionsFromAttempt = (attempt) => {
    if (Array.isArray(attempt.questionsSnapshot) && attempt.questionsSnapshot.length > 0) {
      return attempt.questionsSnapshot;
    }
    const originalQuiz = quizzes.find((q) => q.id === attempt.quizId);
    if (originalQuiz && Array.isArray(originalQuiz.questions) && originalQuiz.questions.length > 0) {
      return originalQuiz.questions;
    }
    return (attempt.questionResults || []).map((r, idx) => ({
      id: r.questionId || generateId('q'),
      number: idx + 1,
      type: r.type,
      category: r.category,
      difficulty: r.difficulty,
      question: r.question,
      assertion: r.assertion || undefined,
      reason: r.reason || undefined,
      options: r.options || (r.type === 'true_false' ? ['True', 'False'] : undefined),
      pairs: r.pairs,
      rightOptions: r.pairs ? r.pairs.map((p) => p.right).sort() : undefined,
      correctAnswer: r.correctAnswer,
      explanation: r.explanation,
      sourcePage: r.sourcePage,
      sourceExcerpt: r.sourceExcerpt,
      verifiedByAI: Boolean(r.verifiedByAI),
    }));
  };

  const handleRetryIncorrect = (attempt) => {
    const wrongIds = new Set(
      (attempt.questionResults || [])
        .filter((r) => r.status !== 'correct')
        .map((r) => r.questionId)
    );

    const sourceQuestions = rebuildQuestionsFromAttempt(attempt);
    const retryQuestions = sourceQuestions
      .filter((q) => wrongIds.has(q.id))
      .map((q, idx) => ({ ...q, number: idx + 1 }));

    if (retryQuestions.length === 0) {
      showToast('No incorrect or unattempted questions to retry.');
      return;
    }

    const retryQuiz = {
      id: attempt.quizId,
      title: `${attempt.quizTitle} (Retry Incorrect)`,
      pdfId: attempt.pdfId,
      pdfName: attempt.pdfName,
      questions: retryQuestions,
    };

    handleStartQuiz(retryQuiz, attempt.mode || 'exam');
  };

  const handleRetakeFullQuiz = (attempt) => {
    const sourceQuestions = rebuildQuestionsFromAttempt(attempt).map((q, idx) => ({
      ...q,
      number: idx + 1,
    }));
    handleStartQuiz(
      {
        id: attempt.quizId,
        title: attempt.quizTitle,
        pdfId: attempt.pdfId,
        pdfName: attempt.pdfName,
        questions: sourceQuestions,
      },
      attempt.mode || 'exam',
      attempt.timeLimitMinutes ?? undefined
    );
  };

  const handleDeleteAttempt = async (id) => {
    try {
      await deleteAttempt(id);
      setAttempts((prev) => prev.filter((a) => a.id !== id));
      if (reviewState?.attempt?.id === id) setReviewState(null);
      showToast('Attempt deleted from history.');
    } catch (err) {
      setStorageError(err?.message || 'Failed to delete attempt.');
    }
  };

  const handleClearAllHistory = async () => {
    try {
      await clearAllAttempts();
      setAttempts([]);
      setReviewState(null);
      showToast('Cleared all quiz history. Saved PDFs and quizzes were preserved.');
    } catch (err) {
      setStorageError(err?.message || 'Failed to clear quiz history.');
    }
  };

  const handleExportBackup = async () => {
    try {
      const data = await exportBackupData();
      const dateTag = new Date().toISOString().slice(0, 10);
      downloadJsonFile(data, `quizforge-backup-${dateTag}.json`);
      showToast('Exported JSON backup.');
    } catch (err) {
      setStorageError(err?.message || 'Failed to export backup.');
    }
  };

  const handleRequestImportBackup = async (file) => {
    const text = await file.text();
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error('Selected file is not valid JSON.');
    }
    const preview = await inspectBackupPayload(parsed);

    return new Promise((resolve, reject) => {
      setPendingImport({
        payload: parsed,
        preview,
        fileName: file.name,
        resolve,
        reject,
      });
    });
  };

  const handleConfirmImportModal = async (mode) => {
    if (!pendingImport) return;
    const { payload, resolve } = pendingImport;
    const summary = await importBackupData(payload, mode);
    await refreshFromDb();
    setPendingImport(null);
    showToast('Backup restored successfully.');
    resolve(summary);
  };

  const handleCancelImportModal = () => {
    if (pendingImport) {
      pendingImport.resolve(null);
      setPendingImport(null);
    }
  };

  const navigate = (viewId) => {
    clearActiveSession();
    setActiveRunner(null);
    setReviewState(null);
    setActiveView(viewId);
  };

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900">
      <Sidebar
        activeView={activeView}
        onNavigate={navigate}
        mobileOpen={mobileOpen}
        onCloseMobile={() => setMobileOpen(false)}
        counts={{
          pdfs: pdfs.length,
          quizzes: quizzes.length,
          attempts: attempts.length,
        }}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Header */}
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between border-b border-slate-200 bg-white/95 px-4 backdrop-blur-xs sm:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 lg:hidden"
              aria-label="Open menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="text-sm font-semibold text-slate-700 lg:hidden">QuizForge PDF</div>
          </div>

          <div className="flex items-center gap-3">
            {aiStatus.aiConfigured ? (
              <span className="hidden items-center gap-1.5 rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1 text-xs font-medium text-indigo-700 sm:inline-flex">
                <Sparkles className="h-3.5 w-3.5" />
                Gemini AI Ready ({aiStatus.model}) • Offline Fallback
              </span>
            ) : (
              <span className="hidden items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-700 sm:inline-flex">
                <ShieldCheck className="h-3.5 w-3.5" />
                Offline Rule-Based Engine Ready
              </span>
            )}
          </div>
        </header>

        {/* Main Content */}
        <main className="mx-auto w-full max-w-6xl flex-1 p-4 sm:p-6">
          {storageError && (
            <div className="mb-4 flex items-start justify-between gap-3 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-xs text-rose-900">
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                <div>
                  <span className="font-semibold">Local Storage Notice: </span>
                  <span>{storageError}</span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setStorageError('')}
                className="rounded p-1 text-rose-700 hover:bg-rose-100"
                aria-label="Dismiss storage error"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {loadingDb ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              Loading your local study library...
            </div>
          ) : activeRunner ? (
            <QuizRunnerView
              session={activeRunner}
              onSubmit={handleSubmitQuiz}
              onCancel={() => {
                clearActiveSession();
                setActiveRunner(null);
              }}
            />
          ) : reviewState ? (
            <ResultsReviewView
              attempt={reviewState.attempt}
              initialFocus={reviewState.focus}
              onRetryIncorrect={handleRetryIncorrect}
              onRetakeQuiz={handleRetakeFullQuiz}
              onBackToHistory={() => {
                setReviewState(null);
                setActiveView('history');
              }}
            />
          ) : activeView === 'dashboard' ? (
            <DashboardView
              pdfs={pdfs}
              quizzes={quizzes}
              attempts={attempts}
              onNavigate={navigate}
              onStartQuiz={handleStartQuiz}
              onOpenGeneratorWithPdf={(pdfId) => {
                setSelectedPdfId(pdfId);
                setActiveView('generator');
              }}
              onViewAttempt={(att) => setReviewState({ attempt: att, focus: 'summary' })}
              onExportBackup={handleExportBackup}
              onImportBackup={handleRequestImportBackup}
            />
          ) : activeView === 'library' ? (
            <PdfLibraryView
              pdfs={pdfs}
              onUploadPdf={handleUploadPdf}
              onDeletePdf={handleDeletePdf}
              onGenerateFromPdf={(pdfId) => {
                setSelectedPdfId(pdfId);
                setActiveView('generator');
              }}
              extractingState={extractingState}
              uploadError={uploadError}
              clearUploadError={() => setUploadError(null)}
            />
          ) : activeView === 'generator' ? (
            <QuizGeneratorView
              pdfs={pdfs}
              selectedPdfId={selectedPdfId}
              onSelectPdfId={setSelectedPdfId}
              onUploadPdf={handleUploadPdf}
              onGenerateQuiz={handleGenerateQuiz}
              onStartQuiz={handleStartQuiz}
              onNavigateLibrary={() => setActiveView('library')}
              aiStatus={aiStatus}
              aiGenerating={aiGenerating}
              aiProgress={aiProgress}
            />
          ) : activeView === 'quizzes' ? (
            <MyQuizzesView
              quizzes={quizzes}
              pdfs={pdfs}
              onStartQuiz={handleStartQuiz}
              onRegenerateQuiz={handleRegenerateQuiz}
              onDeleteQuiz={handleDeleteQuiz}
              onNavigateGenerator={() => setActiveView('generator')}
            />
          ) : activeView === 'history' ? (
            <QuizHistoryView
              attempts={attempts}
              onViewAttempt={(att, focus = 'summary') => setReviewState({ attempt: att, focus })}
              onRetryIncorrect={handleRetryIncorrect}
              onRetakeQuiz={handleRetakeFullQuiz}
              onDeleteAttempt={handleDeleteAttempt}
              onClearAllHistory={handleClearAllHistory}
              onExportBackup={handleExportBackup}
              onRequestImportBackup={handleRequestImportBackup}
            />
          ) : (
            <AnalyticsView attempts={attempts} />
          )}
        </main>
      </div>

      {pendingImport && (
        <BackupImportModal
          preview={pendingImport.preview}
          fileName={pendingImport.fileName}
          onConfirm={handleConfirmImportModal}
          onCancel={handleCancelImportModal}
        />
      )}

      {/* Simple Toast Notification */}
      {toast && (
        <div className="fixed right-4 bottom-4 z-50 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-medium text-white shadow-lg">
          {toast}
        </div>
      )}
    </div>
  );
}
