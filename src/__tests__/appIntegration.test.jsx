import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import App from '../App.jsx';
import { clearActiveSession } from '../utils/examSession.js';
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
    await importBackupData(
      {
        app: 'QuizForgePDF',
        schemaVersion: 2,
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
      config: { questionCount: 4, questionTypes: ['mcq', 'match', 'true_false'], difficulty: 'medium' },
      questions: [],
    });

    await saveAttempt({
      quizId: savedQuiz.id,
      quizTitle: savedQuiz.title,
      pdfId: savedPdf.id,
      pdfName: savedPdf.name,
      mode: 'exam',
      score: 4,
      total: 4,
      correct: 4,
      incorrect: 0,
      unattempted: 0,
      accuracy: 100,
      timeTakenSeconds: 45,
      questionResults: [],
    });

    expect(await getAllPdfs()).toHaveLength(1);
    expect(await getAllQuizzes()).toHaveLength(1);
    expect(await getAllAttempts()).toHaveLength(1);

    const backup = await exportBackupData();
    expect(backup.app).toBe('QuizForgePDF');
    expect(backup.data.pdfs).toHaveLength(1);
    expect(backup.data.quizzes).toHaveLength(1);
    expect(backup.data.attempts).toHaveLength(1);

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

describe('Full App UI Flow Integration (Groq-Only, 3 Types)', () => {
  beforeEach(async () => {
    clearActiveSession();
    await importBackupData(
      {
        app: 'QuizForgePDF',
        schemaVersion: 2,
        exportedAt: new Date().toISOString(),
        data: { pdfs: [], quizzes: [], attempts: [] },
      },
      'replace'
    );

    const kb = extractKnowledgeBase(SAMPLE_PAGES);
    await savePdf({
      id: 'pdf_study_1',
      name: 'Study_Notes.pdf',
      fileSize: 18432,
      pageCount: 2,
      pages: SAMPLE_PAGES,
      fullText: SAMPLE_PAGES.map((p) => p.text).join('\n\n'),
      wordCount: 130,
      charCount: 800,
      stats: kb.stats,
      processedPagesCount: 2,
      failedPagesCount: 0,
      pageStatuses: [
        { pageNumber: 1, method: 'native', status: 'ok', wordCount: 60 },
        { pageNumber: 2, method: 'native', status: 'ok', wordCount: 70 },
      ],
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('shows strictly 3 question types, previews page status, generates via Groq, completes exam, and handles API errors without rule fallback', { timeout: 25000 }, async () => {
    const user = userEvent.setup();
    const origFetch = globalThis.fetch;

    const mockQuestions = [
      {
        id: 'ai_q1',
        pdfId: 'pdf_study_1',
        type: 'mcq',
        difficulty: 'medium',
        question: 'In which year did Alexander Fleming discover penicillin?',
        options: ['1665', '1928', '1945', '1965'],
        correctAnswer: '1928',
        explanation: 'Page 1 records Fleming discovering penicillin in 1928 at St. Mary Hospital.',
        sourcePage: 1,
        sourceExcerpt: 'Alexander Fleming discovered penicillin in 1928 at St. Mary Hospital.',
        factSignature: 'ai:mcq:fleming',
      },
      {
        id: 'ai_q2',
        pdfId: 'pdf_study_1',
        type: 'true_false',
        difficulty: 'medium',
        question: 'Nitrogen accounts for 78% of the Earth atmosphere by volume.',
        options: ['True', 'False'],
        correctAnswer: 'True',
        explanation: 'Page 2 directly states Nitrogen accounts for 78%.',
        sourcePage: 2,
        sourceExcerpt: 'Nitrogen accounts for 78% of the Earth atmosphere by volume.',
        factSignature: 'ai:tf:nitrogen',
      },
      {
        id: 'ai_q3',
        pdfId: 'pdf_study_1',
        type: 'match',
        difficulty: 'medium',
        question: 'Match each capital city with its country:',
        pairs: [
          { left: 'Japan', right: 'Tokyo' },
          { left: 'France', right: 'Paris' },
          { left: 'Germany', right: 'Berlin' },
        ],
        rightOptions: ['Berlin', 'Tokyo', 'Paris'],
        correctAnswer: { Japan: 'Tokyo', France: 'Paris', Germany: 'Berlin' },
        explanation: 'Supported by Page 2 capital city entries.',
        sourcePage: 2,
        sourceExcerpt: 'The capital of Japan is Tokyo.',
        factSignature: 'ai:match:capitals',
      },
    ];

    globalThis.fetch = async (url, init) => {
      if (String(url).includes('/api/health')) {
        return new Response(
          JSON.stringify({ ok: true, provider: 'groq', aiConfigured: true, model: 'openai/gpt-oss-120b' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (String(url).includes('/api/generate-quiz')) {
        const body = JSON.parse(init.body);
        if (body.action === 'analyze_chunk') {
          return new Response(
            JSON.stringify({
              ok: true,
              model: 'openai/gpt-oss-120b',
              analyzedPages: body.pages.map((p) => p.pageNumber),
              sections: [
                {
                  sectionTitle: 'Biology & Capitals',
                  startPage: 1,
                  endPage: 2,
                  connections: [],
                  keyFacts: [],
                },
              ],
              facts: [
                {
                  sectionTitle: 'Biology & Capitals',
                  category: 'fact',
                  fact: 'Alexander Fleming discovered penicillin in 1928 at St. Mary Hospital.',
                  sourcePage: 1,
                  supportingPassage: 'Alexander Fleming discovered penicillin in 1928 at St. Mary Hospital.',
                  keywords: ['Fleming', 'penicillin'],
                },
                {
                  sectionTitle: 'Biology & Capitals',
                  category: 'fact',
                  fact: 'Nitrogen accounts for 78% of Earth atmosphere by volume.',
                  sourcePage: 2,
                  supportingPassage: 'Nitrogen accounts for 78% of the Earth atmosphere by volume.',
                  keywords: ['Nitrogen', '78%'],
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (body.action === 'verify') {
          return new Response(
            JSON.stringify({
              ok: true,
              verified: body.questions.map((q) => ({ ...q, verifiedByAI: true })),
              discardedCount: 0,
              model: 'openai/gpt-oss-120b',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({ ok: true, model: 'openai/gpt-oss-120b', questions: mockQuestions }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return origFetch(url, init);
    };

    try {
      render(<App />);

      await waitFor(
        () => {
          expect(screen.getByText(/Groq AI Ready \(openai\/gpt-oss-120b\)/i)).toBeInTheDocument();
        },
        { timeout: 5000 }
      );

      // Open PDF Library & Preview Text
      await user.click(screen.getByRole('button', { name: /PDF Library/i }));
      await user.click(await screen.findByRole('button', { name: /Preview Text/i }, { timeout: 5000 }));
      expect(screen.getByText(/Extracted Text Preview/i)).toBeInTheDocument();
      expect(screen.getByText('Native Text')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: /Next page/i }));
      expect(screen.getByText(/Anatomy and World Capitals/i)).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: /Close text preview/i }));

      // Go to Quiz Generator and verify strictly 3 types exist and no removed types appear
      await user.click(screen.getByRole('button', { name: /Quiz Generator/i }));
      expect(await screen.findByLabelText(/Multiple Choice \(MCQ\)/i, {}, { timeout: 5000 })).toBeInTheDocument();
      expect(screen.getByLabelText(/Match the Following/i)).toBeInTheDocument();
      expect(screen.getByLabelText(/True \/ False/i)).toBeInTheDocument();
      expect(screen.queryByLabelText(/Fill in the Blank/i)).not.toBeInTheDocument();
      expect(screen.queryByLabelText(/Assertion & Reason/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/Rule-Based Engine/i)).not.toBeInTheDocument();

      const countInput = screen.getByLabelText(/Number of Questions/i);
      await user.clear(countInput);
      await user.type(countInput, '3');

      await user.click(screen.getByRole('button', { name: /^Generate Quiz$/i }));

      await waitFor(
        () => {
          expect(screen.getByRole('button', { name: /Start Exam Quiz/i })).toBeInTheDocument();
        },
        { timeout: 8000 }
      );
      expect(screen.getByText(/Generated via openai\/gpt-oss-120b/i)).toBeInTheDocument();

      // Start Exam Quiz
      await user.click(screen.getByRole('button', { name: /Start Exam Quiz/i }));
      expect(await screen.findByText(/Question 1 of 3/i, {}, { timeout: 8000 })).toBeInTheDocument();

      // Mark Q1 for review and move without answering so Retry Incorrect is enabled
      await user.click(screen.getByRole('button', { name: /Mark for Review/i }));
      expect(screen.getByRole('button', { name: /Marked for Review/i })).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: /^Next$/i }));
      expect(screen.getByText(/Question 2 of 3/i)).toBeInTheDocument();

      // Submit Quiz -> confirm modal
      await user.click(screen.getByRole('button', { name: /Submit Quiz/i }));
      await user.click(screen.getByRole('button', { name: /Confirm & Submit/i }));

      await waitFor(
        () => {
          expect(screen.getByText(/Detailed Answer Review/i)).toBeInTheDocument();
        },
        { timeout: 5000 }
      );
      expect(screen.getByText(/Retry Incorrect/i)).toBeInTheDocument();

      // Trigger Retry Incorrect
      await user.click(screen.getByRole('button', { name: /Retry Incorrect/i }));
      expect(await screen.findByText(/\(Retry Incorrect\)/i, {}, { timeout: 5000 })).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: /Exit Without Saving/i }));

      // Analytics view renders properly
      await user.click(screen.getByRole('button', { name: /Results & Performance/i }));
      expect(await screen.findByText(/Recent Accuracy Trend/i, {}, { timeout: 5000 })).toBeInTheDocument();

      // Rate-limit failure surfaces explicit error without rule-based fallback
      await user.click(screen.getByRole('button', { name: /Quiz Generator/i }));
      await screen.findByRole('button', { name: /^Generate Quiz$/i }, { timeout: 5000 });
      globalThis.fetch = async (url) => {
        if (String(url).includes('/api/generate-quiz')) {
          return new Response(
            JSON.stringify({ ok: false, code: 'RATE_LIMIT', message: 'Rate limit exceeded' }),
            { status: 429, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return origFetch(url);
      };

      await user.click(screen.getByRole('button', { name: /^Generate Quiz$/i }));
      await waitFor(() => {
        expect(screen.getByText(/Rate limit exceeded/i)).toBeInTheDocument();
      });
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
