import { Menu, ShieldCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import AnalyticsView from './components/AnalyticsView.jsx';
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
import {
  deleteAttempt,
  deletePdf,
  deleteQuiz,
  exportBackupData,
  generateId,
  getAllAttempts,
  getAllPdfs,
  getAllQuizzes,
  importBackupData,
  saveAttempt,
  savePdf,
  saveQuiz,
} from './services/db.js';
import { extractPdfFromFile } from './services/pdfExtractor.js';
import { downloadJsonFile } from './utils/formatters.js';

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

  const [activeRunner, setActiveRunner] = useState(null); // { quiz, mode }
  const [reviewAttempt, setReviewAttempt] = useState(null);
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
    Promise.all([getAllPdfs(), getAllQuizzes(), getAllAttempts()])
      .then(([loadedPdfs, loadedQuizzes, loadedAttempts]) => {
        if (!active) return;
        setPdfs(loadedPdfs);
        setQuizzes(loadedQuizzes);
        setAttempts(loadedAttempts);
        if (loadedPdfs.length > 0) {
          setSelectedPdfId(loadedPdfs[0].id);
        }
      })
      .catch((err) => {
        console.error('Failed to load IndexedDB:', err);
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

  const handleGenerateQuiz = async ({
    pdf,
    title,
    questionCount,
    questionTypes,
    difficulty,
    excludeSignatures = [],
  }) => {
    const output = generateQuizFromPages(pdf.pages, {
      questionCount,
      questionTypes,
      difficulty,
      excludeSignatures,
      pdfName: pdf.name,
      seed: Date.now() + Math.floor(Math.random() * 100000),
    });

    if (output.questions.length === 0) {
      return { quiz: null, warnings: output.warnings };
    }

    const quizRecord = await saveQuiz({
      title,
      pdfId: pdf.id,
      pdfName: pdf.name,
      config: {
        questionCount,
        questionTypes,
        difficulty,
      },
      questions: output.questions,
    });

    setQuizzes((prev) => [quizRecord, ...prev]);
    showToast(`Generated ${quizRecord.questions.length} question(s).`);
    return { quiz: quizRecord, warnings: output.warnings };
  };

  const handleRegenerateQuiz = async (existingQuiz, linkedPdf) => {
    const excludeSignatures = existingQuiz.questions
      .map((q) => q.factSignature)
      .filter(Boolean);

    const output = generateQuizFromPages(linkedPdf.pages, {
      questionCount: existingQuiz.config?.questionCount || existingQuiz.questions.length,
      questionTypes: existingQuiz.config?.questionTypes || [
        'mcq',
        'fill_blank',
        'true_false',
        'direct',
        'match',
      ],
      difficulty: existingQuiz.config?.difficulty || 'medium',
      excludeSignatures,
      pdfName: linkedPdf.name,
      seed: Date.now() + Math.floor(Math.random() * 100000),
    });

    // Fallback to full pool if excluded signatures exhausted all facts
    const finalOutput =
      output.questions.length > 0
        ? output
        : generateQuizFromPages(linkedPdf.pages, {
            questionCount: existingQuiz.config?.questionCount || existingQuiz.questions.length,
            questionTypes: existingQuiz.config?.questionTypes || [
              'mcq',
              'fill_blank',
              'true_false',
              'direct',
              'match',
            ],
            difficulty: existingQuiz.config?.difficulty || 'medium',
            excludeSignatures: [],
            pdfName: linkedPdf.name,
            seed: Date.now() + Math.floor(Math.random() * 100000),
          });

    if (finalOutput.questions.length === 0) {
      showToast('Could not generate a new set from this PDF.');
      return;
    }

    const baseTitle = existingQuiz.title.replace(/\s*\(Set \d+\)$/, '');
    const newQuiz = await saveQuiz({
      title: `${baseTitle} (New Set)`,
      pdfId: linkedPdf.id,
      pdfName: linkedPdf.name,
      config: existingQuiz.config,
      questions: finalOutput.questions,
    });

    setQuizzes((prev) => [newQuiz, ...prev]);
    showToast(`Created "${newQuiz.title}" with ${newQuiz.questions.length} questions.`);
  };

  const handleDeleteQuiz = async (id) => {
    await deleteQuiz(id);
    setQuizzes((prev) => prev.filter((q) => q.id !== id));
    showToast('Quiz deleted.');
  };

  const handleStartQuiz = (quiz, mode = 'exam') => {
    setReviewAttempt(null);
    setActiveRunner({ quiz, mode });
  };

  const handleSubmitQuiz = async ({ answers, flaggedIds, timeTakenSeconds }) => {
    if (!activeRunner) return;
    const { quiz, mode } = activeRunner;
    const graded = gradeQuizAttempt(quiz.questions, answers, timeTakenSeconds);

    const attemptRecord = await saveAttempt({
      quizId: quiz.id,
      quizTitle: quiz.title,
      pdfId: quiz.pdfId,
      pdfName: quiz.pdfName,
      mode,
      answers,
      flaggedIds,
      ...graded,
    });

    setAttempts((prev) => [attemptRecord, ...prev]);
    setActiveRunner(null);
    setReviewAttempt(attemptRecord);
    setActiveView('history');
  };

  const handleRetryIncorrect = (attempt) => {
    const wrongIds = new Set(
      (attempt.questionResults || [])
        .filter((r) => r.status !== 'correct')
        .map((r) => r.questionId)
    );

    const originalQuiz = quizzes.find((q) => q.id === attempt.quizId);
    let retryQuestions = [];

    if (originalQuiz) {
      retryQuestions = originalQuiz.questions.filter((q) => wrongIds.has(q.id));
    }

    // Fallback reconstruction if original quiz was deleted
    if (retryQuestions.length === 0) {
      retryQuestions = (attempt.questionResults || [])
        .filter((r) => r.status !== 'correct')
        .map((r, idx) => ({
          id: r.questionId || generateId('q'),
          number: idx + 1,
          type: r.type,
          category: r.category,
          difficulty: r.difficulty,
          question: r.question,
          options: r.options || (r.type === 'true_false' ? ['True', 'False'] : undefined),
          pairs: r.pairs,
          rightOptions: r.pairs ? r.pairs.map((p) => p.right).sort() : undefined,
          correctAnswer: r.correctAnswer,
          explanation: r.explanation,
          sourcePage: r.sourcePage,
          sourceExcerpt: r.sourceExcerpt,
        }));
    } else {
      retryQuestions = retryQuestions.map((q, idx) => ({ ...q, number: idx + 1 }));
    }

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
    const found = quizzes.find((q) => q.id === attempt.quizId);
    if (found) {
      handleStartQuiz(found, attempt.mode || 'exam');
    } else {
      const rebuiltQuestions = (attempt.questionResults || []).map((r, idx) => ({
        id: r.questionId || generateId('q'),
        number: idx + 1,
        type: r.type,
        category: r.category,
        difficulty: r.difficulty,
        question: r.question,
        options: r.options || (r.type === 'true_false' ? ['True', 'False'] : undefined),
        pairs: r.pairs,
        rightOptions: r.pairs ? r.pairs.map((p) => p.right).sort() : undefined,
        correctAnswer: r.correctAnswer,
        explanation: r.explanation,
        sourcePage: r.sourcePage,
        sourceExcerpt: r.sourceExcerpt,
      }));
      handleStartQuiz(
        {
          id: attempt.quizId,
          title: attempt.quizTitle,
          pdfId: attempt.pdfId,
          pdfName: attempt.pdfName,
          questions: rebuiltQuestions,
        },
        attempt.mode || 'exam'
      );
    }
  };

  const handleDeleteAttempt = async (id) => {
    await deleteAttempt(id);
    setAttempts((prev) => prev.filter((a) => a.id !== id));
    if (reviewAttempt?.id === id) setReviewAttempt(null);
    showToast('Attempt deleted from history.');
  };

  const handleExportBackup = async () => {
    const data = await exportBackupData();
    const dateTag = new Date().toISOString().slice(0, 10);
    downloadJsonFile(data, `quizforge-backup-${dateTag}.json`);
    showToast('Exported JSON backup.');
  };

  const handleImportBackup = async (file) => {
    const text = await file.text();
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error('Selected file is not valid JSON.');
    }
    const summary = await importBackupData(parsed, 'merge');
    await refreshFromDb();
    showToast('Backup restored successfully.');
    return summary;
  };

  const navigate = (viewId) => {
    setActiveRunner(null);
    setReviewAttempt(null);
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
            <span className="hidden items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-700 sm:inline-flex">
              <ShieldCheck className="h-3.5 w-3.5" />
              Offline Rule-Based Engine • No AI APIs
            </span>
          </div>
        </header>

        {/* Main Content */}
        <main className="mx-auto w-full max-w-6xl flex-1 p-4 sm:p-6">
          {loadingDb ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              Loading your local study library...
            </div>
          ) : activeRunner ? (
            <QuizRunnerView
              quiz={activeRunner.quiz}
              mode={activeRunner.mode}
              onSubmit={handleSubmitQuiz}
              onCancel={() => setActiveRunner(null)}
            />
          ) : reviewAttempt ? (
            <ResultsReviewView
              attempt={reviewAttempt}
              onRetryIncorrect={handleRetryIncorrect}
              onRetakeQuiz={handleRetakeFullQuiz}
              onBackToHistory={() => {
                setReviewAttempt(null);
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
              onViewAttempt={(att) => setReviewAttempt(att)}
              onExportBackup={handleExportBackup}
              onImportBackup={handleImportBackup}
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
              onViewAttempt={(att) => setReviewAttempt(att)}
              onRetryIncorrect={handleRetryIncorrect}
              onDeleteAttempt={handleDeleteAttempt}
            />
          ) : (
            <AnalyticsView attempts={attempts} />
          )}
        </main>
      </div>

      {/* Simple Toast Notification */}
      {toast && (
        <div className="fixed right-4 bottom-4 z-50 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-medium text-white shadow-lg">
          {toast}
        </div>
      )}
    </div>
  );
}
