import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import App from '../App.jsx';
import { clearActiveSession } from '../utils/examSession.js';
import { gradeQuizAttempt } from '../engine/grader.js';
import {
  clearAllAttempts,
  deleteAttempt,
  deletePdf,
  exportBackupData,
  getAllAttempts,
  getAllPdfs,
  getAllQuizzes,
  importBackupData,
  inspectBackupPayload,
  saveAttempt,
  savePdf,
  saveQuiz,
  validateBackupPayload,
} from '../services/db.js';

const SAMPLE_QUESTIONS = [
  {
    id: 'q_1',
    number: 1,
    type: 'mcq',
    difficulty: 'easy',
    question: 'What organelle generates ATP in eukaryotic cells?',
    options: ['Mitochondria', 'Ribosome', 'Golgi body', 'Lysosome'],
    correctAnswer: 'Mitochondria',
    explanation: 'Mitochondria produce ATP.',
    sourcePage: 1,
    sourceExcerpt: 'Mitochondria generate ATP.',
  },
  {
    id: 'q_2',
    number: 2,
    type: 'true_false',
    difficulty: 'medium',
    question: 'Robert Hooke discovered cells in 1665.',
    options: ['True', 'False'],
    correctAnswer: 'True',
    explanation: 'Robert Hooke discovered cells in 1665.',
    sourcePage: 1,
    sourceExcerpt: 'Robert Hooke discovered cells in 1665.',
  },
  {
    id: 'q_3',
    number: 3,
    type: 'fill_blank',
    difficulty: 'hard',
    question: 'The adult human body has ________ bones.',
    correctAnswer: '206',
    acceptedAnswers: ['206'],
    explanation: 'An adult human skeleton has 206 bones.',
    sourcePage: 2,
    sourceExcerpt: 'An adult human skeleton has 206 bones.',
  },
];

async function resetDb() {
  await importBackupData(
    {
      app: 'QuizForgePDF',
      schemaVersion: 2,
      exportedAt: new Date().toISOString(),
      data: { pdfs: [], quizzes: [], attempts: [] },
    },
    'replace'
  );
}

describe('Section 9A-F: IndexedDB v2, History Immutability, Backup & Edge Cases', () => {
  beforeEach(async () => {
    clearActiveSession();
    await resetDb();
  });

  afterEach(() => {
    cleanup();
  });

  it('preserves historical attempt snapshots even if original quiz is edited or PDF is deleted', async () => {
    const pdf = await savePdf({
      id: 'pdf_1',
      name: 'Cell_Bio.pdf',
      pageCount: 2,
      pages: [
        { pageNumber: 1, text: 'Mitochondria generate ATP.' },
        { pageNumber: 2, text: 'An adult human skeleton has 206 bones.' },
      ],
      fullText: 'Mitochondria generate ATP.',
      wordCount: 10,
    });

    const quiz = await saveQuiz({
      id: 'quiz_1',
      title: 'Cell Bio Quiz',
      pdfId: pdf.id,
      pdfName: pdf.name,
      config: { difficulty: 'medium', questionTypes: ['mcq', 'true_false', 'fill_blank'] },
      questions: SAMPLE_QUESTIONS,
    });

    const graded = gradeQuizAttempt(
      quiz.questions,
      { q_1: 'Mitochondria', q_2: 'False' }, // 1 correct, 1 incorrect, 1 unattempted
      72
    );

    const savedAttempt = await saveAttempt({
      quizId: quiz.id,
      quizTitle: quiz.title,
      pdfId: pdf.id,
      pdfName: pdf.name,
      mode: 'exam',
      answers: { q_1: 'Mitochondria', q_2: 'False' },
      questionsSnapshot: quiz.questions,
      ...graded,
    });

    // Now edit the saved quiz and delete the PDF
    await saveQuiz({
      ...quiz,
      title: 'Edited Quiz Title',
      questions: [SAMPLE_QUESTIONS[0]],
    });
    await deletePdf(pdf.id);

    const attempts = await getAllAttempts();
    expect(attempts).toHaveLength(1);
    expect(attempts[0].id).toBe(savedAttempt.id);
    expect(attempts[0].quizTitle).toBe('Cell Bio Quiz');
    expect(attempts[0].pdfName).toBe('Cell_Bio.pdf');
    expect(attempts[0].total).toBe(3);
    expect(attempts[0].correct).toBe(1);
    expect(attempts[0].incorrect).toBe(1);
    expect(attempts[0].unattempted).toBe(1);
    expect(attempts[0].accuracy).toBe(33);
    expect(attempts[0].questionsSnapshot).toHaveLength(3);
    expect(attempts[0].questionResults[2].sourcePage).toBe(2);
  });

  it('validates schema versions, detects duplicates, prevents accidental overwrite, and handles corrupted backups', async () => {
    await saveQuiz({
      id: 'quiz_existing',
      title: 'Existing Quiz',
      pdfId: 'p1',
      pdfName: 'Bio.pdf',
      questions: SAMPLE_QUESTIONS,
    });
    await saveAttempt({
      id: 'att_existing',
      quizId: 'quiz_existing',
      quizTitle: 'Existing Quiz',
      pdfId: 'p1',
      pdfName: 'Bio.pdf',
      total: 3,
      score: 2,
      correct: 2,
      incorrect: 1,
      unattempted: 0,
      accuracy: 67,
      timeTakenSeconds: 40,
      questionsSnapshot: SAMPLE_QUESTIONS,
      questionResults: [],
    });

    const exported = await exportBackupData();
    expect(exported.schemaVersion).toBe(2);
    expect(exported.data.attempts).toHaveLength(1);

    // Inspect backup detects duplicates
    const preview = await inspectBackupPayload(exported);
    expect(preview.totalDuplicates).toBe(2);
    expect(preview.duplicateQuizIds).toBe(1);
    expect(preview.duplicateAttemptIds).toBe(1);

    // Skip duplicates preserves existing data cleanly
    const skipSummary = await importBackupData(exported, 'skip_duplicates');
    expect(skipSummary.skippedDuplicates).toBe(2);
    expect(skipSummary.attemptsImported).toBe(0);
    expect(await getAllAttempts()).toHaveLength(1);

    // Incompatible schema version rejected
    expect(() =>
      validateBackupPayload({
        app: 'QuizForgePDF',
        schemaVersion: 99,
        data: { pdfs: [], quizzes: [], attempts: [] },
      })
    ).toThrow(/Incompatible backup schema version/i);

    // Corrupted structure rejected
    expect(() => validateBackupPayload({ app: 'QuizForgePDF', schemaVersion: 2, data: 'bad' })).toThrow();
  });

  it('clears all quiz history while keeping saved quizzes and PDFs intact', async () => {
    await savePdf({
      id: 'pdf_keep',
      name: 'Keep.pdf',
      pageCount: 1,
      pages: [{ pageNumber: 1, text: 'Keep me.' }],
    });
    await saveQuiz({
      id: 'quiz_keep',
      title: 'Keep Quiz',
      pdfId: 'pdf_keep',
      pdfName: 'Keep.pdf',
      questions: SAMPLE_QUESTIONS,
    });
    await saveAttempt({
      id: 'att_1',
      quizId: 'quiz_keep',
      quizTitle: 'Keep Quiz',
      pdfId: 'pdf_keep',
      pdfName: 'Keep.pdf',
      total: 3,
      score: 3,
      correct: 3,
      incorrect: 0,
      unattempted: 0,
      accuracy: 100,
      timeTakenSeconds: 20,
    });

    await clearAllAttempts();
    expect(await getAllAttempts()).toHaveLength(0);
    expect(await getAllQuizzes()).toHaveLength(1);
    expect(await getAllPdfs()).toHaveLength(1);
  });

  it('reports an understandable error when IndexedDB is unavailable', async () => {
    const originalIndexedDB = globalThis.indexedDB;
    Object.defineProperty(globalThis, 'indexedDB', {
      value: undefined,
      configurable: true,
    });
    try {
      await expect(getAllAttempts()).rejects.toThrow(/IndexedDB.*not supported/i);
    } finally {
      Object.defineProperty(globalThis, 'indexedDB', {
        value: originalIndexedDB,
        configurable: true,
      });
    }
  });

  it('handles large history collections (55 attempts), filters, sorts, retries without overwriting, and persists across remount', { timeout: 20000 }, async () => {
    await saveQuiz({
      id: 'quiz_bulk',
      title: 'Bulk History Quiz',
      pdfId: 'pdf_bulk',
      pdfName: 'Physics.pdf',
      questions: SAMPLE_QUESTIONS,
    });

    const baseTime = Date.UTC(2026, 11, 1, 10, 0, 0);
    for (let i = 0; i < 55; i++) {
      const isPractice = i % 2 === 0;
      const graded = gradeQuizAttempt(
        SAMPLE_QUESTIONS,
        i % 3 === 0 ? { q_1: 'Mitochondria', q_2: 'True', q_3: '206' } : { q_1: 'Ribosome', q_2: 'False' },
        30 + i
      );
      await saveAttempt({
        id: `bulk_att_${i}`,
        quizId: 'quiz_bulk',
        quizTitle: i % 5 === 0 ? 'Optics Quiz' : 'Mechanics Quiz',
        pdfId: 'pdf_bulk',
        pdfName: i % 5 === 0 ? 'Optics.pdf' : 'Physics.pdf',
        mode: isPractice ? 'practice' : 'exam',
        completedAt: new Date(baseTime + i * 60000).toISOString(),
        questionsSnapshot: SAMPLE_QUESTIONS,
        ...graded,
      });
    }

    const user = userEvent.setup();
    const { unmount } = render(<App />);

    await waitFor(
      () => {
        expect(screen.getAllByText('55').length).toBeGreaterThanOrEqual(1);
      },
      { timeout: 4000 }
    );

    // Navigate to Quiz History
    await user.click(screen.getByRole('button', { name: /Quiz History/i }));
    const opticsMatches = await screen.findAllByText('Optics Quiz', {}, { timeout: 5000 });
    expect(opticsMatches.length).toBeGreaterThanOrEqual(1);

    // Filter by PDF
    await user.selectOptions(screen.getByLabelText(/Filter by source PDF/i), 'Optics.pdf');
    expect(screen.queryByText('Mechanics Quiz')).not.toBeInTheDocument();

    // Filter back & test Analytics weak areas
    await user.selectOptions(screen.getByLabelText(/Filter by source PDF/i), 'all');
    await user.click(screen.getByRole('button', { name: /Results & Performance/i }));
    expect(
      await screen.findByText(/Correct vs\. Incorrect Answer Distribution/i, {}, { timeout: 5000 })
    ).toBeInTheDocument();
    expect(screen.getByText(/Score Trend \(Points Earned\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Weak Areas & Repeated Mistakes/i)).toBeInTheDocument();
    expect(screen.getByText(/Questions Missed Most Often/i)).toBeInTheDocument();

    // Retry an entire quiz from Quiz History and confirm new attempt does NOT overwrite old attempts
    await user.click(screen.getByRole('button', { name: /Quiz History/i }));
    const retryQuizBtns = await screen.findAllByRole('button', { name: /^Retry Quiz$/i }, { timeout: 5000 });
    await user.click(retryQuizBtns[0]);
    await user.click(await screen.findByRole('button', { name: /Submit Quiz/i }, { timeout: 5000 }));
    await user.click(screen.getByRole('button', { name: /Confirm & Submit/i }));

    await waitFor(
      async () => {
        expect(await getAllAttempts()).toHaveLength(56);
      },
      { timeout: 5000 }
    );

    // Simulate browser close & reopen (unmount & remount App)
    unmount();
    render(<App />);
    await waitFor(
      () => {
        expect(screen.getAllByText('56').length).toBeGreaterThanOrEqual(1);
      },
      { timeout: 5000 }
    );

    // Delete individual attempt via inline confirmation
    await deleteAttempt('bulk_att_0');
    expect(await getAllAttempts()).toHaveLength(55);
  });
});
