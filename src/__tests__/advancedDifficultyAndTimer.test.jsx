import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { meetsDifficultyStandard, validateAndDeduplicateQuestions } from '../../server/questionValidator.js';
import App from '../App.jsx';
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

describe('Four Difficulty Levels & Difficulty Validation across 3 Types', () => {
  it('enforces complexity standards across easy, medium, hard, and very_hard for mcq, match, and true_false', () => {
    const trivialRecall = {
      type: 'mcq',
      difficulty: 'very_hard',
      question: 'When was the RBI established?',
      options: ['1934', '1935', '1947', '1950'],
      correctAnswer: '1935',
      explanation: 'Established in 1935.',
      sourcePage: 1,
      sourceExcerpt:
        'The Reserve Bank of India was established in 1935 under the Reserve Bank of India Act of 1934.',
    };
    expect(meetsDifficultyStandard(trivialRecall, 'easy').ok).toBe(true);
    expect(meetsDifficultyStandard(trivialRecall, 'very_hard').ok).toBe(false);

    // Simple 1-fact true/false rejected at very_hard, whereas nuanced compound statement passes
    expect(
      meetsDifficultyStandard(
        {
          type: 'true_false',
          question: 'RBI was established in 1935.',
          explanation: 'Directly stated.',
        },
        'very_hard'
      ).ok
    ).toBe(false);

    const analyticalTrueFalse = {
      type: 'true_false',
      difficulty: 'very_hard',
      question:
        'While a Money Bill requires the prior recommendation of the President before introduction in the Lok Sabha, the Rajya Sabha retains full power to amend it provided it acts within 14 days.',
      correctAnswer: 'False',
      explanation:
        'The first clause is correct, whereas the second clause is false because Page 2 states the Rajya Sabha cannot amend or reject a Money Bill.',
      sourcePage: 2,
      sourceExcerpt:
        'A Money Bill can only be introduced in the Lok Sabha with the prior recommendation of the President. The Rajya Sabha cannot amend or reject a Money Bill and must return it within 14 days.',
    };
    expect(meetsDifficultyStandard(analyticalTrueFalse, 'very_hard').ok).toBe(true);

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

    const analyticalMatch = {
      type: 'match',
      difficulty: 'very_hard',
      question: 'Match each constitutional or economic instrument with its precise regulatory attribute:',
      pairs: [
        { left: 'Money Bill', right: 'Introduced only in Lok Sabha with Presidential recommendation' },
        { left: 'Finance Commission', right: 'Constituted every 5 years under Article 280' },
        { left: 'Repo Rate', right: 'Central bank short-term lending rate against government securities' },
        { left: 'Stagflation', right: 'Slow growth with high unemployment and rising inflation' },
      ],
      explanation: 'Synthesizes distinct economic and constitutional mechanisms across Pages 1 and 2.',
      sourcePage: 1,
      sourceExcerpt:
        'Repo rate is the interest rate at which the central bank lends short-term funds to commercial banks against government securities.',
    };

    const { accepted, rejected } = validateAndDeduplicateQuestions(
      [trivialRecall, multiStatementMcq, analyticalTrueFalse, analyticalMatch],
      RICH_PAGES,
      [],
      'very_hard',
      'pdf_adv'
    );
    expect(accepted).toHaveLength(3);
    expect(accepted.map((q) => q.type)).toEqual(['mcq', 'true_false', 'match']);
    expect(accepted.every((q) => q.difficulty === 'very_hard')).toBe(true);
    expect(rejected).toHaveLength(1);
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
      processedPagesCount: 2,
      failedPagesCount: 0,
    });
  });

  afterEach(() => {
    cleanup();
    clearActiveSession();
    vi.useRealTimers();
  });

  it('accepts uncapped manual question count (>50), custom exam duration, and displays pre-start summary without filler', { timeout: 20000 }, async () => {
    const user = userEvent.setup();
    const origFetch = globalThis.fetch;

    const veryHardSample = [
      {
        id: 'vh_1',
        pdfId: 'pdf_adv',
        type: 'mcq',
        difficulty: 'very_hard',
        question:
          'Consider the following statements regarding the RBI and Repo Rate:\n1. An increase in the repo rate lowers borrowing costs for commercial banks.\n2. Repo rate lending occurs against government securities.\nWhich of the statements given above is/are correct?',
        options: ['1 only', '2 only', 'Both 1 and 2', 'Neither 1 nor 2'],
        correctAnswer: '2 only',
        explanation: 'An increase in repo rate raises borrowing costs; statement 2 is accurate per Page 1.',
        sourcePage: 1,
        sourceExcerpt:
          'Repo rate is the interest rate at which the central bank lends short-term funds to commercial banks against government securities.',
        factSignature: 'vh:1',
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
              sections: [{ sectionTitle: 'Polity & Monetary Policy', startPage: 1, endPage: 2, keyFacts: [] }],
              facts: [
                {
                  sectionTitle: 'Polity',
                  category: 'concept',
                  fact: 'Repo rate is central bank short-term lending rate against government securities.',
                  sourcePage: 1,
                  supportingPassage: 'Repo rate is the interest rate at which the central bank lends short-term funds.',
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
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            ok: true,
            model: 'openai/gpt-oss-120b',
            questions: veryHardSample,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return origFetch(url, init);
    };

    try {
      render(<App />);

      await waitFor(
        () => {
          expect(screen.getByText('Polity_Economics.pdf')).toBeInTheDocument();
        },
        { timeout: 6000 }
      );

      await user.click(screen.getByRole('button', { name: /Quiz Generator/i }));

      const countInput = await screen.findByLabelText(/Number of Questions/i, {}, { timeout: 5000 });
      await user.clear(countInput);
      await user.type(countInput, '75');
      expect(screen.getByText(/Feasibility notice:/i)).toBeInTheDocument();

      const timeInput = screen.getByLabelText(/Time Limit \(Minutes\)/i);
      await user.clear(timeInput);
      await user.type(timeInput, '90');

      await user.click(screen.getByRole('button', { name: 'Very Hard' }));

      // Invalid count check (0 rejected)
      await user.clear(countInput);
      await user.type(countInput, '0');
      await user.click(screen.getByRole('button', { name: /^Generate Quiz$/i }));
      expect(screen.getByText(/Question count must be a positive whole number/i)).toBeInTheDocument();

      // Valid high count (75) returns partial set (1/75); Start Quiz must stay locked until user explicitly accepts
      await user.clear(countInput);
      await user.type(countInput, '75');
      await user.click(screen.getByRole('button', { name: /^Generate Quiz$/i }));

      await waitFor(
        () => {
          expect(screen.getByRole('button', { name: /Accept Partial Set/i })).toBeInTheDocument();
        },
        { timeout: 4000 }
      );
      expect(screen.queryByRole('button', { name: /Start Exam Quiz/i })).not.toBeInTheDocument();
      expect(screen.getByText(/90 minute\(s\)/i)).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: /Accept Partial Set/i }));

      await waitFor(
        () => {
          expect(screen.getByRole('button', { name: /Start Exam Quiz/i })).toBeInTheDocument();
        },
        { timeout: 4000 }
      );

      expect(loadActiveSession()).toBeNull();
      await user.click(screen.getByRole('button', { name: /Start Exam Quiz/i }));
      const active = loadActiveSession();
      expect(active).not.toBeNull();
      expect(active.timeLimitMinutes).toBe(90);
      expect(active.deadlineMs).toBeGreaterThan(Date.now());
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('prevents timer reset across browser refresh and auto-submits when deadline expires', { timeout: 15000 }, async () => {
    const quiz = {
      id: 'quiz_timed',
      title: 'Timed Polity Exam',
      pdfId: 'pdf_adv',
      pdfName: 'Polity_Economics.pdf',
      config: { difficulty: 'medium', timeLimitMinutes: 10 },
      questions: [
        {
          id: 't_q1',
          number: 1,
          pdfId: 'pdf_adv',
          type: 'mcq',
          question: 'When was the Reserve Bank of India established?',
          options: ['1934', '1935', '1949', '1950'],
          correctAnswer: '1935',
          explanation: 'RBI was established in 1935.',
          sourcePage: 1,
        },
        {
          id: 't_q2',
          number: 2,
          pdfId: 'pdf_adv',
          type: 'true_false',
          question: 'The Finance Commission is constituted every 5 years under Article 280.',
          options: ['True', 'False'],
          correctAnswer: 'True',
          explanation: 'Supported by Page 2.',
          sourcePage: 2,
        },
      ],
    };

    const now = Date.now();
    const session = createActiveSession({ quiz, mode: 'exam', timeLimitMinutes: 10 });
    session.startedAtMs = now - 4 * 60 * 1000;
    session.deadlineMs = now + 6 * 60 * 1000;
    saveActiveSession(session);

    const { unmount } = render(<App />);
    await waitFor(
      () => {
        expect(screen.getByTestId('quiz-timer')).toBeInTheDocument();
      },
      { timeout: 6000 }
    );
    const timerText = screen.getByTestId('quiz-timer').textContent;
    expect(timerText).toMatch(/^0[56]:\d{2}$/);

    unmount();
    const expiredSession = loadActiveSession();
    expiredSession.deadlineMs = Date.now() - 2000;
    saveActiveSession(expiredSession);

    render(<App />);
    await waitFor(
      () => {
        expect(screen.getByText(/Auto-submitted \(Time Expired\)/i)).toBeInTheDocument();
      },
      { timeout: 6000 }
    );
    expect(loadActiveSession()).toBeNull();
  });
});
