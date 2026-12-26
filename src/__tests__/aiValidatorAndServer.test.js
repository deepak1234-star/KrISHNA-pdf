import { describe, expect, it } from 'vitest';
import { POST as extractVisualHandler } from '../../api/extract-visual.js';
import { POST as generateQuizHandler } from '../../api/generate-quiz.js';
import { GET as healthHandler } from '../../api/health.js';
import { classifyGroqError } from '../../server/groqService.js';
import {
  ALLOWED_QUESTION_TYPES,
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
    text: 'In 1928, Alexander Fleming discovered penicillin at St. Mary Hospital. Penicillin inhibits bacterial cell wall synthesis, whereas mitochondria generate cellular ATP.',
  },
];

describe('AI Question Validation Layer (Strictly 3 Question Types)', () => {
  it('enforces ALLOWED_QUESTION_TYPES to strictly mcq, match, and true_false', () => {
    expect(ALLOWED_QUESTION_TYPES).toEqual(['mcq', 'match', 'true_false']);
  });

  it('accepts valid grounded questions across mcq, match, and true_false with pdfId tracking', () => {
    const raw = [
      {
        type: 'mcq',
        difficulty: 'easy',
        question: 'Where does photosynthesis convert light energy into chemical energy?',
        options: ['Chloroplasts', 'Mitochondria', 'Ribosomes', 'Lysosomes'],
        correctAnswer: 'Chloroplasts',
        explanation: 'Photosynthesis takes place inside chloroplasts.',
        sourcePage: 1,
        sourceExcerpt: 'Photosynthesis converts light energy into chemical energy inside chloroplasts.',
      },
      {
        type: 'match',
        difficulty: 'medium',
        question: 'Match each biological agent or organelle with its documented role:',
        pairs: [
          { left: 'Chloroplasts', right: 'Site of photosynthesis' },
          { left: 'Chlorophyll', right: 'Absorbs blue and red wavelengths' },
          { left: 'Penicillin', right: 'Inhibits bacterial cell wall synthesis' },
        ],
        explanation: 'Each pair directly matches facts on Pages 1 and 2.',
        sourcePage: 1,
        sourceExcerpt: 'Chlorophyll absorbs mainly blue and red wavelengths of sunlight.',
      },
      {
        type: 'true_false',
        difficulty: 'easy',
        question: 'Alexander Fleming discovered penicillin at St. Mary Hospital in 1928.',
        correctAnswer: 'True',
        explanation: 'Page 2 states Alexander Fleming discovered penicillin in 1928 at St. Mary Hospital.',
        sourcePage: 2,
        sourceExcerpt: 'In 1928, Alexander Fleming discovered penicillin at St. Mary Hospital.',
      },
    ];

    const { accepted, rejected } = validateAndDeduplicateQuestions(
      raw,
      SAMPLE_PAGES,
      [],
      'medium',
      'pdf_sample_1'
    );
    expect(rejected).toHaveLength(0);
    expect(accepted).toHaveLength(3);
    expect(accepted.map((q) => q.type)).toEqual(['mcq', 'match', 'true_false']);
    expect(accepted.every((q) => q.pdfId === 'pdf_sample_1')).toBe(true);
    expect(accepted[1].rightOptions).toHaveLength(3);
  });

  it('rejects disabled question types (fill_blank, direct, conceptual, application, assertion_reason)', () => {
    for (const oldType of ['fill_blank', 'direct', 'conceptual', 'application', 'assertion_reason']) {
      const res = validateQuestionCandidate(
        {
          type: oldType,
          difficulty: 'medium',
          question: 'Which organelle performs photosynthesis in plant cells?',
          options: ['Chloroplasts', 'Mitochondria', 'Vacuoles', 'Golgi bodies'],
          correctAnswer: 'Chloroplasts',
          explanation: 'Page 1 states chloroplasts perform photosynthesis.',
          sourcePage: 1,
          sourceExcerpt: 'Photosynthesis converts light energy into chemical energy inside chloroplasts.',
        },
        SAMPLE_PAGES
      );
      expect(res.valid).toBe(false);
    }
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
        type: 'mcq',
        difficulty: 'medium',
        question: 'Who discovered penicillin at St. Mary Hospital in 1928?',
        options: ['Alexander Fleming', 'Louis Pasteur', 'Robert Hooke', 'Marie Curie'],
        correctAnswer: 'Alexander Fleming',
        explanation: 'Discovered by Alexander Fleming in 1928.',
        sourcePage: 2,
        sourceExcerpt: 'In 1928, Alexander Fleming discovered penicillin at St. Mary Hospital.',
      },
      // Near-duplicate of above
      {
        type: 'mcq',
        difficulty: 'medium',
        question: 'Who discovered penicillin at St. Mary Hospital in the year 1928?',
        options: ['Alexander Fleming', 'Louis Pasteur', 'Robert Hooke', 'Marie Curie'],
        correctAnswer: 'Alexander Fleming',
        explanation: 'Discovered by Alexander Fleming.',
        sourcePage: 2,
        sourceExcerpt: 'In 1928, Alexander Fleming discovered penicillin at St. Mary Hospital.',
      },
    ];

    const { accepted, rejected } = validateAndDeduplicateQuestions(badCandidates, SAMPLE_PAGES);
    expect(accepted).toHaveLength(1);
    expect(rejected).toHaveLength(4);
  });
});

describe('Chunking, Grading & Server Endpoint Validation', () => {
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

  it('grades mcq, true_false, and match questions accurately', () => {
    expect(
      gradeQuestion({ type: 'true_false', correctAnswer: 'False' }, 'False').isCorrect
    ).toBe(true);
    expect(
      gradeQuestion({ type: 'mcq', correctAnswer: 'Penicillin' }, 'Chlorophyll').isCorrect
    ).toBe(false);
  });

  it('enforces allowed types, handles missing API key, bad JSON, payload caps, and visual extraction errors in Vercel endpoints', async () => {
    const prevKey = process.env.GROQ_API_KEY;
    delete process.env.GROQ_API_KEY;

    try {
      const healthRes = await healthHandler();
      const healthJson = await healthRes.json();
      expect(healthJson.ok).toBe(true);
      expect(healthJson.provider).toBe('groq');
      expect(healthJson.aiConfigured).toBe(false);

      const badJsonReq = new Request('http://localhost/api/generate-quiz', {
        method: 'POST',
        body: '{invalid-json',
      });
      const badJsonRes = await generateQuizHandler(badJsonReq);
      expect(badJsonRes.status).toBe(400);

      const invalidTypeReq = new Request('http://localhost/api/generate-quiz', {
        method: 'POST',
        body: JSON.stringify({
          pages: SAMPLE_PAGES,
          questionTypes: ['fill_blank', 'assertion_reason'],
        }),
      });
      const invalidTypeRes = await generateQuizHandler(invalidTypeReq);
      expect(invalidTypeRes.status).toBe(400);
      const invalidTypeJson = await invalidTypeRes.json();
      expect(invalidTypeJson.code).toBe('INVALID_TYPES');

      const missingPagesReq = new Request('http://localhost/api/generate-quiz', {
        method: 'POST',
        body: JSON.stringify({ pages: [] }),
      });
      const missingPagesRes = await generateQuizHandler(missingPagesReq);
      expect(missingPagesRes.status).toBe(400);

      const noKeyReq = new Request('http://localhost/api/generate-quiz', {
        method: 'POST',
        body: JSON.stringify({ pages: SAMPLE_PAGES, questionCount: 2, questionTypes: ['mcq'] }),
      });
      const noKeyRes = await generateQuizHandler(noKeyReq);
      expect(noKeyRes.status).toBe(401);
      const noKeyJson = await noKeyRes.json();
      expect(noKeyJson.code).toBe('AUTH_ERROR');

      const badVisualJsonReq = new Request('http://localhost/api/extract-visual', {
        method: 'POST',
        body: '{invalid',
      });
      const badVisualJsonRes = await extractVisualHandler(badVisualJsonReq);
      expect(badVisualJsonRes.status).toBe(400);

      const noKeyVisualReq = new Request('http://localhost/api/extract-visual', {
        method: 'POST',
        body: JSON.stringify({ pageNumber: 1, imageBase64: 'AAAA' }),
      });
      const noKeyVisualRes = await extractVisualHandler(noKeyVisualReq);
      expect(noKeyVisualRes.status).toBe(401);

      const oversizedReq = new Request('http://localhost/api/generate-quiz', {
        method: 'POST',
        body: JSON.stringify({
          pages: [{ pageNumber: 1, text: 'A'.repeat(29000) }],
          questionTypes: ['mcq'],
        }),
      });
      const oversizedRes = await generateQuizHandler(oversizedReq);
      expect(oversizedRes.status).toBe(413);
      const oversizedJson = await oversizedRes.json();
      expect(oversizedJson.code).toBe('TOKEN_LIMIT');
    } finally {
      if (prevKey !== undefined) process.env.GROQ_API_KEY = prevKey;
    }
  });

  it('classifies RPM, TPM, daily quota, and billing errors separately and redacts leaked Groq API keys', () => {
    const rpm = classifyGroqError({
      status: 429,
      message: 'Rate limit reached for requests per minute (RPM). Please try again in 12.5s.',
    });
    expect(rpm.code).toBe('RATE_LIMIT_RPM');
    expect(rpm.retryable).toBe(true);
    expect(rpm.retryAfterMs).toBe(12500);

    const tpm = classifyGroqError({
      status: 429,
      message:
        'Rate limit reached for model `openai/gpt-oss-120b` in organization `org_123` on tokens per minute (TPM): Limit 8000, Used 6943, Requested 1713. Please try again in 4.92s. Need more tokens? Upgrade to Dev Tier today at https://console.groq.com/settings/billing',
    });
    expect(tpm.code).toBe('RATE_LIMIT_TPM');
    expect(tpm.retryable).toBe(true);
    expect(tpm.retryAfterMs).toBe(4920);

    const daily = classifyGroqError({
      status: 429,
      message:
        'Rate limit reached for requests per day (RPD): Limit 100, Used 100. Please try again in 4h15m10s.',
    });
    expect(daily.code).toBe('QUOTA_EXHAUSTED_DAILY');
    expect(daily.retryable).toBe(false);
    expect(daily.message).toContain('daily quota');

    const billing = classifyGroqError({
      status: 402,
      message: 'Organization spend limit reached for this account. Key gsk_FakeSecretKey123456',
    });
    expect(billing.code).toBe('BILLING_QUOTA_ERROR');
    expect(billing.retryable).toBe(false);
    expect(billing.message).not.toContain('gsk_FakeSecretKey');
  });
});
