import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { meetsDifficultyStandard, validateAndDeduplicateQuestions } from '../../server/questionValidator.js';
import App from '../App.jsx';
import { generateQuizFromPages } from '../engine/questionGenerator.js';
import { extractKnowledgeBase } from '../engine/textAnalysis.js';
import { importBackupData, savePdf } from '../services/db.js';
import {
  clearActiveSession,
  createActiveSession,
  loadActiveSession,
  saveActiveSession,
} from '../utils/examSession.js';

const RICH_PAGES = [
  {
    pageNumber: 1,
    text: `Constitutional Framework & Monetary Policy

Federalism refers to a system of governance where power is constitutionally divided between a central authority and constituent regional units.
The Reserve Bank of India was established in 1935 under the Reserve Bank of India Act of 1934.
Repo rate is the interest rate at which the central bank lends short-term funds to commercial banks against government securities.
An increase in the repo rate raises borrowing costs for commercial banks, which generally reduces liquidity and helps curb inflation.
Fiscal policy refers to the use of government taxation and public spending to influence macroeconomic conditions.
Dr. B. R. Ambedkar served as the Chairman of the Drafting Committee of the Indian Constitution.`,
  },
  {
    pageNumber: 2,
    text: `Parliamentary Procedures & Economic Indicators

A Money Bill can only be introduced in the Lok Sabha with the prior recommendation of the President.
The Rajya Sabha cannot amend or reject a Money Bill and must return it within 14 days.
Gross Domestic Product (GDP) measures the total monetary value of all final goods and services produced within a country during a specific period.
Stagflation describes an economic condition characterized simultaneously by slow economic growth, high unemployment, and rising inflation.
The Finance Commission is constituted every 5 years under Article 280 of the Constitution.`,
  },
];

describe('Four Difficulty Levels & Difficulty Validation', () => {
  it('validates and enforces complexity standards across easy, medium, hard, and very_hard', () => {
    // Simple 1-step recall must be rejected when very_hard is requested
    const trivialRecall = {
      type: 'mcq',
      difficulty: 'very_hard',
      question: 'When was the RBI established?',
      options: ['1934', '1935', '1947', '1950'],
      correctAnswer: '1935',
      explanation: 'Established in 1935.',
      sourcePage: 1,
      sourceExcerpt: 'The Reserve Bank of India was established in 1935 under the Reserve Bank of India Act of 1934.',
    };
    expect(meetsDifficultyStandard(trivialRecall, 'easy').ok).toBe(true);
    expect(meetsDifficultyStandard(trivialRecall, 'very_hard').ok).toBe(false);

    // Simple true/false & fill_blank rejected for very_hard
    expect(
      meetsDifficultyStandard(
        { type: 'true_false', question: 'RBI was established in 1935.', explanation: 'True.' },
        'very_hard'
      ).ok
    ).toBe(false);
    expect(
      meetsDifficultyStandard(
        { type: 'fill_blank', question: 'RBI was established in ________.', explanation: '1935.' },
        'very_hard'
      ).ok
    ).toBe(false);

    // Genuine UPSC-style multi-statement MCQ passes very_hard validation
    const multiStatementMcq = {
      type: 'mcq',
      difficulty: 'very_hard',
      question:
        'Consider the following statements regarding Money Bills:\n1. A Money Bill can be introduced in either House of Parliament.\n2. Prior recommendation of the President is required to introduce a Money Bill.\n3. The Rajya Sabha cannot amend or reject a Money Bill and must return it within 14 days.\nWhich of the statements given above is/are correct?',
      options: ['1 and 2 only', '2 and 3 only', '1 and 3 only', '1, 2 and 3'],
      correctAnswer: '2 and 3 only',
      explanation:
        'Statement 1 is incorrect because a Money Bill can only be introduced in the Lok Sabha. Statements 2 and 3 are directly supported by Page 2.',
      sourcePage: 2,
      sourceExcerpt:
        'A Money Bill can only be introduced in the Lok Sabha with the prior recommendation of the President. The Rajya Sabha cannot amend or reject a Money Bill and must return it within 14 days.',
    };
    expect(meetsDifficultyStandard(multiStatementMcq, 'very_hard').ok).toBe(true);

    const { accepted, rejected } = validateAndDeduplicateQuestions(
      [trivialRecall, multiStatementMcq],
      RICH_PAGES,
      [],
      'very_hard'
    );
    expect(accepted).toHaveLength(1);
    expect(accepted[0].difficulty).toBe('very_hard');
    expect(rejected).toHaveLength(1);
  });

  it('generates rule-based quizzes across all 4 levels including very_hard multi-statement questions', () => {
    for (const diff of ['easy', 'medium', 'hard', 'very_hard']) {
      const out = generateQuizFromPages(RICH_PAGES, {
        questionCount: 6,
        questionTypes: ['mcq', 'fill_blank', 'true_false', 'direct', 'match'],
        difficulty: diff,
        seed: 2026,
      });
      expect(out.questions.length).toBeGreaterThanOrEqual(1);
      if (diff === 'very_hard') {
        expect(
          out.questions.every((q) => q.difficulty === 'very_hard' || q.difficulty === 'hard')
        ).toBe(true);
      }
    }
  });
});

describe('User-Controlled Question Count, Time Limit, Deadline Persistence & Auto-Submit', () => {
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

    const kb = extractKnowledgeBase(RICH_PAGES);
    await savePdf({
      id: 'pdf_adv',
      name: 'Polity_Economics.pdf',
      fileSize: 20480,
      pageCount: 2,
      pages: RICH_PAGES,
      fullText: RICH_PAGES.map((p) => p.text).join('\n\n'),
      wordCount: 200,
      charCount: 1400,
      stats: kb.stats,
    });
  });

  afterEach(() => {
    cleanup();
    clearActiveSession();
    vi.useRealTimers();
  });

  it('accepts uncapped manual question count (>50) and custom exam duration, and displays pre-start summary', async () => {
    const user = userEvent.setup();
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText('Polity_Economics.pdf')).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /Quiz Generator/i }));

    // Enter 75 questions (> old 50 cap) and verify feasibility notice + uncapped behavior
    const countInput = screen.getByLabelText(/Number of Questions/i);
    await user.clear(countInput);
    await user.type(countInput, '75');
    expect(screen.getByText(/Feasibility notice:/i)).toBeInTheDocument();

    // Enter 90 minutes exam duration
    const timeInput = screen.getByLabelText(/Time Limit \(Minutes\)/i);
    await user.clear(timeInput);
    await user.type(timeInput, '90');

    // Select Very Hard difficulty
    await user.click(screen.getByRole('button', { name: 'Very Hard' }));

    // Invalid count check (0 rejected)
    await user.clear(countInput);
    await user.type(countInput, '0');
    await user.click(screen.getByRole('button', { name: /^Generate Quiz$/i }));
    expect(
      screen.getByText(/Question count must be a positive whole number/i)
    ).toBeInTheDocument();

    // Valid high count (75) generates up to feasible high-quality count without filler
    await user.clear(countInput);
    await user.type(countInput, '75');
    await user.click(screen.getByRole('button', { name: /^Generate Quiz$/i }));

    await waitFor(() => {
      expect(screen.getByText(/Requested vs\. Generated/i)).toBeInTheDocument();
    });
    expect(screen.getByText(/90 minute\(s\)/i)).toBeInTheDocument();

    // Countdown only starts AFTER clicking Start Exam Quiz
    expect(loadActiveSession()).toBeNull();
    await user.click(screen.getByRole('button', { name: /Start Exam Quiz/i }));
    const active = loadActiveSession();
    expect(active).not.toBeNull();
    expect(active.timeLimitMinutes).toBe(90);
    expect(active.deadlineMs).toBeGreaterThan(Date.now());
  });

  it('prevents timer reset across browser refresh and auto-submits when deadline expires', async () => {
    const out = generateQuizFromPages(RICH_PAGES, {
      questionCount: 2,
      questionTypes: ['mcq'],
      difficulty: 'medium',
      seed: 11,
    });

    const quiz = {
      id: 'quiz_timed',
      title: 'Timed Polity Exam',
      pdfId: 'pdf_adv',
      pdfName: 'Polity_Economics.pdf',
      config: { difficulty: 'medium', timeLimitMinutes: 10 },
      questions: out.questions,
    };

    // Simulate an exam started 4 minutes ago (only 6 minutes remaining out of 10)
    const now = Date.now();
    const session = createActiveSession({ quiz, mode: 'exam', timeLimitMinutes: 10 });
    session.startedAtMs = now - 4 * 60 * 1000;
    session.deadlineMs = now + 6 * 60 * 1000;
    saveActiveSession(session);

    // First mount (simulating browser refresh) must preserve ~06:00 remaining, NOT reset to 10:00
    const { unmount } = render(<App />);
    await waitFor(() => {
      expect(screen.getByTestId('quiz-timer')).toBeInTheDocument();
    });
    const timerText = screen.getByTestId('quiz-timer').textContent;
    expect(timerText).toMatch(/^0[56]:\d{2}$/);

    // Simulate refresh after deadline has already expired
    unmount();
    const expiredSession = loadActiveSession();
    expiredSession.deadlineMs = Date.now() - 2000;
    saveActiveSession(expiredSession);

    render(<App />);
    await waitFor(() => {
      expect(screen.getByText(/Auto-submitted \(Time Expired\)/i)).toBeInTheDocument();
    });
    expect(loadActiveSession()).toBeNull();
  });
});
