import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import App from '../App.jsx';
import { extractKnowledgeBase } from '../engine/textAnalysis.js';
import {
  deletePdf,
  deleteQuiz,
  exportBackupData,
  getAllAttempts,
  getAllPdfs,
  getAllQuizzes,
  importBackupData,
  saveAttempt,
  savePdf,
  saveQuiz,
} from '../services/db.js';

const SAMPLE_PAGES = [
  {
    pageNumber: 1,
    text: `Cell Biology Overview

Photosynthesis is the process by which green plants convert light energy into chemical energy.
Osmosis refers to the net movement of water molecules across a semipermeable membrane.
Robert Hooke discovered biological cells in 1665 while examining cork slices.
Alexander Fleming discovered penicillin in 1928 at St. Mary Hospital.`,
  },
  {
    pageNumber: 2,
    text: `Anatomy and World Capitals

The human body consists of 206 bones in an adult skeleton.
The human heart has 4 chambers that pump blood through the circulatory system.
Nitrogen accounts for 78% of the Earth atmosphere by volume.
Marie Curie discovered polonium and radium during her research on radioactivity.
Louis Pasteur developed pasteurization to eliminate harmful microbes in milk.
The capital of Japan is Tokyo.
The capital of France is Paris.
The capital of Germany is Berlin.
The Eiffel Tower is located in Paris.`,
  },
];

describe('IndexedDB Persistence & Backup Integration', () => {
  beforeEach(async () => {
    // Reset IndexedDB stores via replace import
    await importBackupData(
      {
        app: 'QuizForgePDF',
        schemaVersion: 1,
        exportedAt: new Date().toISOString(),
        data: { pdfs: [], quizzes: [], attempts: [] },
      },
      'replace'
    );
  });

  it('saves, retrieves, exports, imports, and deletes PDFs, quizzes, and attempts in IndexedDB', async () => {
    const kb = extractKnowledgeBase(SAMPLE_PAGES);
    const savedPdf = await savePdf({
      name: 'Biology_Test.pdf',
      fileSize: 24500,
      pageCount: 2,
      pages: SAMPLE_PAGES,
      fullText: SAMPLE_PAGES.map((p) => p.text).join('\n\n'),
      wordCount: 130,
      charCount: 800,
      stats: kb.stats,
    });

    const savedQuiz = await saveQuiz({
      title: 'Bio Quiz 1',
      pdfId: savedPdf.id,
      pdfName: savedPdf.name,
      config: { questionCount: 5, questionTypes: ['mcq'], difficulty: 'medium' },
      questions: [],
    });

    await saveAttempt({
      quizId: savedQuiz.id,
      quizTitle: savedQuiz.title,
      pdfId: savedPdf.id,
      pdfName: savedPdf.name,
      mode: 'exam',
      score: 4,
      total: 5,
      correct: 4,
      incorrect: 1,
      unattempted: 0,
      accuracy: 80,
      timeTakenSeconds: 45,
      questionResults: [],
    });

    expect(await getAllPdfs()).toHaveLength(1);
    expect(await getAllQuizzes()).toHaveLength(1);
    expect(await getAllAttempts()).toHaveLength(1);

    // Export backup
    const backup = await exportBackupData();
    expect(backup.app).toBe('QuizForgePDF');
    expect(backup.data.pdfs).toHaveLength(1);
    expect(backup.data.quizzes).toHaveLength(1);
    expect(backup.data.attempts).toHaveLength(1);

    // Delete & restore from backup
    await deleteQuiz(savedQuiz.id);
    await deletePdf(savedPdf.id);
    expect(await getAllPdfs()).toHaveLength(0);
    expect(await getAllQuizzes()).toHaveLength(0);

    const summary = await importBackupData(backup, 'merge');
    expect(summary.pdfsImported).toBe(1);
    expect(summary.quizzesImported).toBe(1);
    expect(summary.attemptsImported).toBe(1);
    expect(await getAllPdfs()).toHaveLength(1);
    expect(await getAllQuizzes()).toHaveLength(1);
  });
});

describe('Full App UI Flow Integration', () => {
  beforeEach(async () => {
    await importBackupData(
      {
        app: 'QuizForgePDF',
        schemaVersion: 1,
        exportedAt: new Date().toISOString(),
        data: { pdfs: [], quizzes: [], attempts: [] },
      },
      'replace'
    );

    const kb = extractKnowledgeBase(SAMPLE_PAGES);
    await savePdf({
      name: 'Study_Notes.pdf',
      fileSize: 18432,
      pageCount: 2,
      pages: SAMPLE_PAGES,
      fullText: SAMPLE_PAGES.map((p) => p.text).join('\n\n'),
      wordCount: 130,
      charCount: 800,
      stats: kb.stats,
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('navigates library preview, generates quiz, completes exam, reviews answers, and triggers retry incorrect', async () => {
    const user = userEvent.setup();
    render(<App />);

    // Dashboard loads saved PDF
    await waitFor(() => {
      expect(screen.getByText('Study_Notes.pdf')).toBeInTheDocument();
    });

    // Open PDF Library & Preview Text
    await user.click(screen.getByRole('button', { name: /PDF Library/i }));
    await user.click(screen.getByRole('button', { name: /Preview Text/i }));
    expect(screen.getByText(/Extracted Text Preview/i)).toBeInTheDocument();
    expect(screen.getAllByText(/Cell Biology Overview/i).length).toBeGreaterThanOrEqual(2);

    // Switch to Page 2 in preview modal
    await user.click(screen.getByRole('button', { name: /Next page/i }));
    expect(screen.getByText(/Anatomy and World Capitals/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Close text preview/i }));

    // Go to Quiz Generator
    await user.click(screen.getByRole('button', { name: /Quiz Generator/i }));

    // Set question count to 4 and pick MCQ + True/False so interactions are fast
    const countInput = screen.getByRole('spinbutton');
    await user.clear(countInput);
    await user.type(countInput, '4');

    // Uncheck Fill in the Blank, Direct Factual, Match the Following to focus on MCQ & T/F
    await user.click(screen.getByLabelText(/Fill in the Blank/i));
    await user.click(screen.getByLabelText(/Direct Factual/i));
    await user.click(screen.getByLabelText(/Match the Following/i));

    await user.click(screen.getByRole('button', { name: /^Generate Quiz$/i }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Start Exam Quiz/i })).toBeInTheDocument();
    });

    // Start Exam Quiz
    await user.click(screen.getByRole('button', { name: /Start Exam Quiz/i }));
    expect(screen.getByText(/Question 1 of 4/i)).toBeInTheDocument();
    expect(screen.getByText(/Exam Mode/i)).toBeInTheDocument();

    // Mark Q1 for review and move to Q2 without answering Q1 (so Retry Incorrect is available!)
    await user.click(screen.getByRole('button', { name: /Mark for Review/i }));
    expect(screen.getByRole('button', { name: /Marked for Review/i })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /^Next$/i }));
    expect(screen.getByText(/Question 2 of 4/i)).toBeInTheDocument();

    // Submit Quiz -> confirm modal
    await user.click(screen.getByRole('button', { name: /Submit Quiz/i }));
    expect(screen.getByText(/Submit Quiz\?/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Confirm & Submit/i }));

    // Results & Review page displays breakdown & Retry Incorrect
    await waitFor(() => {
      expect(screen.getByText(/Detailed Answer Review/i)).toBeInTheDocument();
    });
    expect(screen.getByText(/Retry Incorrect/i)).toBeInTheDocument();
    expect(screen.getAllByText(/Explanation:/i).length).toBeGreaterThanOrEqual(1);

    // Trigger Retry Incorrect
    await user.click(screen.getByRole('button', { name: /Retry Incorrect/i }));
    expect(screen.getByText(/\(Retry Incorrect\)/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Exit Without Saving/i }));

    // Check Results & Performance Analytics view
    await user.click(screen.getByRole('button', { name: /Results & Performance/i }));
    expect(screen.getByText(/Recent Accuracy Trend/i)).toBeInTheDocument();
    expect(screen.getByText(/Accuracy by Question Type/i)).toBeInTheDocument();
  });
});
