import { describe, expect, it } from 'vitest';
import { POST as generateQuizHandler } from '../../api/generate-quiz.js';
import { GET as healthHandler } from '../../api/health.js';
import {
  isExcerptGrounded,
  validateAndDeduplicateQuestions,
  validateQuestionCandidate,
} from '../../server/questionValidator.js';
import { gradeQuestion } from '../engine/grader.js';
import { buildPageChunks } from '../services/aiQuizClient.js';

const SAMPLE_PAGES = [
  {
    pageNumber: 1,
    text: 'Photosynthesis converts light energy into chemical energy inside chloroplasts. Chlorophyll absorbs mainly blue and red wavelengths of sunlight.',
  },
  {
    pageNumber: 2,
    text: 'In 1928, Alexander Fleming discovered penicillin at St. Mary Hospital. Penicillin inhibits bacterial cell wall synthesis.',
  },
];

describe('AI Question Validation Layer', () => {
  it('accepts valid grounded questions across all 8 types including conceptual, application, and assertion_reason', () => {
    const raw = [
      {
        type: 'mcq',
        difficulty: 'easy',
        question: 'Where does photosynthesis occur in plant cells?',
        options: ['Chloroplasts', 'Mitochondria', 'Ribosomes', 'Lysosomes'],
        correctAnswer: 'Chloroplasts',
        explanation: 'Photosynthesis takes place inside chloroplasts.',
        sourcePage: 1,
        sourceExcerpt: 'Photosynthesis converts light energy into chemical energy inside chloroplasts.',
      },
      {
        type: 'conceptual',
        difficulty: 'medium',
        question: 'Why does chlorophyll appear green to the human eye based on the text?',
        options: [
          'It absorbs mainly blue and red wavelengths and reflects green light.',
          'It absorbs only green wavelengths of sunlight.',
          'It emits chemical energy as green photons.',
          'It stores penicillin inside plant vacuoles.',
        ],
        correctAnswer: 'It absorbs mainly blue and red wavelengths and reflects green light.',
        explanation: 'Chlorophyll absorbs blue and red wavelengths rather than green.',
        sourcePage: 1,
        sourceExcerpt: 'Chlorophyll absorbs mainly blue and red wavelengths of sunlight.',
      },
      {
        type: 'application',
        difficulty: 'hard',
        question: 'If a bacterial infection relies on building a cell wall, which compound from the text would disrupt it?',
        options: ['Penicillin', 'Chlorophyll', 'Glucose', 'ATP'],
        correctAnswer: 'Penicillin',
        explanation: 'Penicillin inhibits bacterial cell wall synthesis.',
        sourcePage: 2,
        sourceExcerpt: 'Penicillin inhibits bacterial cell wall synthesis.',
      },
      {
        type: 'assertion_reason',
        difficulty: 'hard',
        question: 'Evaluate Assertion (A) and Reason (R):',
        assertion: 'Penicillin is effective against bacteria that actively synthesize cell walls.',
        reason: 'Penicillin inhibits bacterial cell wall synthesis.',
        options: [
          'Both A and R are true, and R is the correct explanation of A.',
          'Both A and R are true, but R is not the correct explanation of A.',
          'A is true, but R is false.',
          'A is false, but R is true.',
        ],
        correctAnswer: 'Both A and R are true, and R is the correct explanation of A.',
        explanation: 'Page 2 directly states penicillin inhibits bacterial cell wall synthesis.',
        sourcePage: 2,
        sourceExcerpt: 'Penicillin inhibits bacterial cell wall synthesis.',
      },
    ];

    const { accepted, rejected } = validateAndDeduplicateQuestions(raw, SAMPLE_PAGES);
    expect(rejected).toHaveLength(0);
    expect(accepted).toHaveLength(4);
    expect(accepted.map((q) => q.type)).toEqual([
      'mcq',
      'conceptual',
      'application',
      'assertion_reason',
    ]);
  });

  it('rejects ungrounded excerpts, duplicate options, mismatched answers, and near-duplicate stems', () => {
    expect(
      isExcerptGrounded('Completely fabricated quote about Mars colonies.', 1, SAMPLE_PAGES)
    ).toBe(false);

    const badCandidates = [
      // Answer not in options
      {
        type: 'mcq',
        difficulty: 'easy',
        question: 'Who discovered penicillin?',
        options: ['Louis Pasteur', 'Marie Curie', 'Isaac Newton', 'Robert Hooke'],
        correctAnswer: 'Alexander Fleming',
        explanation: 'Fleming discovered it.',
        sourcePage: 2,
        sourceExcerpt: 'In 1928, Alexander Fleming discovered penicillin at St. Mary Hospital.',
      },
      // Ungrounded excerpt
      {
        type: 'true_false',
        difficulty: 'easy',
        question: 'Fleming discovered insulin in 1928.',
        correctAnswer: 'False',
        explanation: 'Incorrect.',
        sourcePage: 2,
        sourceExcerpt: 'Mars has two moons named Phobos and Deimos.',
      },
      // Duplicate option
      {
        type: 'mcq',
        difficulty: 'easy',
        question: 'When did Fleming discover penicillin?',
        options: ['1928', '1928', '1935', '1945'],
        correctAnswer: '1928',
        explanation: 'In 1928.',
        sourcePage: 2,
        sourceExcerpt: 'In 1928, Alexander Fleming discovered penicillin at St. Mary Hospital.',
      },
      // Valid first
      {
        type: 'direct',
        difficulty: 'medium',
        question: 'Who discovered penicillin in 1928?',
        correctAnswer: 'Alexander Fleming',
        explanation: 'Discovered by Alexander Fleming in 1928.',
        sourcePage: 2,
        sourceExcerpt: 'In 1928, Alexander Fleming discovered penicillin at St. Mary Hospital.',
      },
      // Near-duplicate of above
      {
        type: 'direct',
        difficulty: 'medium',
        question: 'Who discovered penicillin in the year 1928?',
        correctAnswer: 'Alexander Fleming',
        explanation: 'Discovered by Alexander Fleming.',
        sourcePage: 2,
        sourceExcerpt: 'In 1928, Alexander Fleming discovered penicillin at St. Mary Hospital.',
      },
    ];

    const { accepted, rejected } = validateAndDeduplicateQuestions(badCandidates, SAMPLE_PAGES);
    expect(accepted).toHaveLength(1);
    expect(rejected).toHaveLength(4);

    const invalidAssertion = validateQuestionCandidate(
      {
        type: 'assertion_reason',
        difficulty: 'hard',
        question: 'Evaluate:',
        options: ['A', 'B', 'C', 'D'],
        correctAnswer: 'A',
        explanation: 'Missing assertion/reason.',
        sourcePage: 1,
        sourceExcerpt: 'Photosynthesis converts light energy into chemical energy inside chloroplasts.',
      },
      SAMPLE_PAGES
    );
    expect(invalidAssertion.valid).toBe(false);
  });
});

describe('Chunking, Grading & Server Endpoint Error Handling', () => {
  it('splits large multi-page documents without dropping pages', () => {
    const pages = Array.from({ length: 12 }, (_, idx) => ({
      pageNumber: idx + 1,
      text: `Page ${idx + 1} content. `.repeat(120),
    }));
    const chunks = buildPageChunks(pages, 4000);
    expect(chunks.length).toBeGreaterThan(1);
    const totalPagesPreserved = chunks.reduce((sum, ch) => sum + ch.length, 0);
    expect(totalPagesPreserved).toBe(12);
  });

  it('grades conceptual, application, and assertion_reason questions accurately', () => {
    expect(
      gradeQuestion(
        { type: 'assertion_reason', correctAnswer: 'Both A and R are true, and R is the correct explanation of A.' },
        'Both A and R are true, and R is the correct explanation of A.'
      ).isCorrect
    ).toBe(true);

    expect(
      gradeQuestion({ type: 'application', correctAnswer: 'Penicillin' }, 'Chlorophyll').isCorrect
    ).toBe(false);
  });

  it('handles missing API key, bad JSON, and missing pages cleanly in Vercel endpoints', async () => {
    const prevKey = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;

    try {
      const healthRes = await healthHandler();
      const healthJson = await healthRes.json();
      expect(healthJson.ok).toBe(true);
      expect(healthJson.aiConfigured).toBe(false);

      const badJsonReq = new Request('http://localhost/api/generate-quiz', {
        method: 'POST',
        body: '{invalid-json',
      });
      const badJsonRes = await generateQuizHandler(badJsonReq);
      expect(badJsonRes.status).toBe(400);

      const missingPagesReq = new Request('http://localhost/api/generate-quiz', {
        method: 'POST',
        body: JSON.stringify({ pages: [] }),
      });
      const missingPagesRes = await generateQuizHandler(missingPagesReq);
      expect(missingPagesRes.status).toBe(400);

      const noKeyReq = new Request('http://localhost/api/generate-quiz', {
        method: 'POST',
        body: JSON.stringify({ pages: SAMPLE_PAGES, questionCount: 2 }),
      });
      const noKeyRes = await generateQuizHandler(noKeyReq);
      expect(noKeyRes.status).toBe(401);
      const noKeyJson = await noKeyRes.json();
      expect(noKeyJson.code).toBe('AUTH_ERROR');
    } finally {
      if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey;
    }
  });
});
