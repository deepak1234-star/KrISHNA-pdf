import { GoogleGenAI, Type } from '@google/genai';
import {
  ALLOWED_QUESTION_TYPES,
  validateAndDeduplicateQuestions,
} from './questionValidator.js';

export const DEFAULT_GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash';

const REQUEST_TIMEOUT_MS = 50000;
const MAX_RETRIES = 1;
const DEFAULT_MAX_OUTPUT_TOKENS = 8192;

const TYPE_DESCRIPTIONS = {
  mcq: 'Multiple Choice Question (type: "mcq"): Crisp, examination-oriented stem with exactly 4 plausible, distinct options and one unambiguously correct answer.',
  match:
    'Match the Following (type: "match"): Provide 3 to 5 meaningful pairs ({ left, right }) representing Column A and Column B grounded in the text, with a short crisp stem (e.g., "Match Column A with Column B:") and correctAnswer="match_pairs".',
  true_false:
    'True or False (type: "true_false"): One precise, unambiguous factual or analytical statement; correctAnswer must be strictly "True" or "False" (include a balanced mix of True and False).',
};

const DIFFICULTY_GUIDANCE = {
  easy: `DIFFICULTY LEVEL: EASY
- Test basic understanding and direct facts (definitions, key names, dates, core functions).
- Keep questions concise, crisp, and straightforward with clearly distinct distractors.`,

  medium: `DIFFICULTY LEVEL: MEDIUM
- Test conceptual understanding, comparisons, and cause-and-effect connections across the text.
- Use plausible distractors from related concepts in the same PDF.`,

  hard: `DIFFICULTY LEVEL: HARD
- Test analytical reasoning and multi-concept synthesis across facts, comparisons, and practical scenarios.
- For MCQ: use analytical comparisons, scenario-based items, or 2-statement checks.
- For Match: connect multi-concept roles, mechanisms, or categories.
- For True/False: craft precise comparative or conditional statements (never simple surface recall).`,

  very_hard: `DIFFICULTY LEVEL: VERY HARD — ELITE COMPETITIVE EXAMINATION STANDARD (UPSC Civil Services, SSC CGL, Banking, State PSC)
You MUST craft genuinely challenging questions using ONLY the 3 allowed types ("mcq", "match", "true_false"):
- For "mcq":
  * Write crisp UPSC/SSC-style multi-statement evaluation questions (e.g., "Consider the following statements regarding X:\n1. ...\n2. ...\n3. ...\nWhich of the statements given above is/are correct?" with options like "1 and 2 only", "2 and 3 only", "1 and 3 only", "1, 2 and 3"), OR
  * Frame Assertion (A) / Reason (R) evaluations inside "mcq" with the 4 standard A/B/C/D options, OR
  * Craft inference, exception ("Which of the following is NOT..."), unfamiliar scenario, or subtle comparative questions with closely related distractors that avoid obvious elimination patterns.
- For "match":
  * Create 4-pair analytical or conceptual matching sets requiring careful interpretation (not trivial 1-word definitions).
- For "true_false":
  * Write one precise, high-discrimination analytical/conditional statement testing subtle conceptual distinctions, exceptions, or cause-effect reversals (never trivial surface trivia or misleading phrasing).
- STRICT VERY HARD RULES:
  * Keep wording crisp, concise, and free of lengthy unnecessary preambles.
  * NEVER invent outside facts. Explicitly distinguish source-stated facts from valid logical inferences.
  * Explanations MUST concisely show why the correct answer is right and why key distractors/statements are wrong.
  * If the provided text lacks sufficient depth for genuine VERY HARD questions, return FEWER questions (or 0) rather than downgrading to ordinary questions.`,
};

const GENERATION_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    questions: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          type: { type: Type.STRING },
          difficulty: { type: Type.STRING },
          question: { type: Type.STRING },
          options: { type: Type.ARRAY, items: { type: Type.STRING } },
          correctAnswer: { type: Type.STRING },
          pairs: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                left: { type: Type.STRING },
                right: { type: Type.STRING },
              },
              required: ['left', 'right'],
            },
          },
          explanation: { type: Type.STRING },
          sourcePage: { type: Type.INTEGER },
          sourceExcerpt: { type: Type.STRING },
        },
        required: [
          'type',
          'difficulty',
          'question',
          'correctAnswer',
          'explanation',
          'sourcePage',
          'sourceExcerpt',
        ],
      },
    },
  },
  required: ['questions'],
};

const VERIFICATION_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    results: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          index: { type: Type.INTEGER },
          isSupported: { type: Type.BOOLEAN },
          isUnambiguous: { type: Type.BOOLEAN },
          matchesDifficulty: { type: Type.BOOLEAN },
          reason: { type: Type.STRING },
        },
        required: ['index', 'isSupported', 'isUnambiguous', 'matchesDifficulty', 'reason'],
      },
    },
  },
  required: ['results'],
};

const ANALYSIS_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    sections: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          sectionTitle: { type: Type.STRING },
          startPage: { type: Type.INTEGER },
          endPage: { type: Type.INTEGER },
          connections: { type: Type.ARRAY, items: { type: Type.STRING } },
          keyFacts: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                category: { type: Type.STRING },
                fact: { type: Type.STRING },
                sourcePage: { type: Type.INTEGER },
                supportingPassage: { type: Type.STRING },
                keywords: { type: Type.ARRAY, items: { type: Type.STRING } },
              },
              required: ['category', 'fact', 'sourcePage', 'supportingPassage'],
            },
          },
        },
        required: ['sectionTitle', 'startPage', 'endPage', 'keyFacts'],
      },
    },
  },
  required: ['sections'],
};

export function getGeminiConfig() {
  const apiKey = process.env.GEMINI_API_KEY || '';
  const model = process.env.GEMINI_MODEL || 'gemini-3.5-flash';
  return {
    configured: Boolean(apiKey.trim()),
    model,
  };
}

function redactSecrets(text) {
  return String(text || '')
    .replace(/AQ\.[A-Za-z0-9._-]+/g, '[REDACTED_KEY]')
    .replace(/AIza[A-Za-z0-9_-]{10,}/g, '[REDACTED_KEY]');
}

function parseRetryAfterMs(rawMsg) {
  const txt = String(rawMsg || '');
  const secMatch = txt.match(/retry in\s+(?:(\d+)h)?(?:(\d+)m)?(\d+(?:\.\d+)?)s/i);
  if (secMatch) {
    const hrs = Number.parseFloat(secMatch[1] || '0');
    const mins = Number.parseFloat(secMatch[2] || '0');
    const secs = Number.parseFloat(secMatch[3] || '0');
    return Math.round((hrs * 3600 + mins * 60 + secs) * 1000);
  }
  const detailMatch = txt.match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/i);
  if (detailMatch) {
    return Math.round(Number.parseFloat(detailMatch[1]) * 1000);
  }
  return null;
}

export function classifyGeminiError(err) {
  const status = err?.status || err?.code || 500;
  const detailsText = err?.details ? JSON.stringify(err.details) : '';
  const rawMsg = redactSecrets(`${err?.message || 'Unknown Gemini API error'} ${detailsText}`);

  if (err?.name === 'AbortError' || /timeout|timed out/i.test(rawMsg)) {
    return {
      status: 504,
      code: 'TIMEOUT',
      retryable: true,
      retryAfterMs: null,
      message: 'Gemini API request timed out. Please retry or use a smaller question batch.',
    };
  }
  if (status === 401 || status === 403 || /api key|permission|unauthorized/i.test(rawMsg)) {
    return {
      status: 401,
      code: 'AUTH_ERROR',
      retryable: false,
      retryAfterMs: null,
      message: 'Gemini API authentication failed. Please verify the server GEMINI_API_KEY configuration.',
    };
  }
  if (status === 402 || status === 429 || /rate limit|quota|resource_exhausted|billing/i.test(rawMsg)) {
    const retryAfterMs = parseRetryAfterMs(rawMsg);
    const isZeroLimitOrBilling =
      status === 402 ||
      /limit:\s*0\b|"quotaValue":\s*"0"/i.test(rawMsg) ||
      /billing.*(?:not enabled|disabled|required|suspended)|payment method/i.test(rawMsg);

    if (isZeroLimitOrBilling) {
      return {
        status: 429,
        code: 'BILLING_QUOTA_ERROR',
        retryable: false,
        retryAfterMs: null,
        message:
          'Gemini API billing/plan quota is unavailable (quota limit is 0 or billing is not enabled on the project).',
      };
    }

    const isDaily =
      /RequestsPerDay|PerDay|requests per day|free_tier_requests|daily.*quota/i.test(rawMsg) ||
      (retryAfterMs !== null && retryAfterMs > 120000);

    if (isDaily) {
      const limitMatch = rawMsg.match(/limit:\s*(\d+)/i);
      const retryStrMatch = rawMsg.match(
        /retry in\s+((?:\d+h)?(?:\d+m)?\d+(?:\.\d+)?s)/i
      );
      const limitNote = limitMatch ? ` (${limitMatch[1]} requests/day limit)` : '';
      const resetNote = retryStrMatch ? ` Retry in ${retryStrMatch[1]}.` : '';
      return {
        status: 429,
        code: 'QUOTA_EXHAUSTED_DAILY',
        retryable: false,
        retryAfterMs,
        message: `Gemini API daily request quota exhausted${limitNote}.${resetNote} Switch to a billed API key or wait for the daily reset.`,
      };
    }

    const isTpm = /TokensPerMinute|tokens per minute|input_token|output_token/i.test(rawMsg);
    if (isTpm) {
      return {
        status: 429,
        code: 'RATE_LIMIT_TPM',
        retryable: true,
        retryAfterMs: retryAfterMs && retryAfterMs <= 30000 ? retryAfterMs : null,
        message:
          'Gemini API tokens-per-minute (TPM) limit reached. Retrying with backoff or smaller chunks.',
      };
    }

    return {
      status: 429,
      code: 'RATE_LIMIT_RPM',
      retryable: true,
      retryAfterMs: retryAfterMs && retryAfterMs <= 30000 ? retryAfterMs : null,
      message:
        'Gemini API requests-per-minute (RPM) limit reached. Applying exponential backoff before retrying.',
    };
  }
  if (/token|context|payload|too large|max_tokens/i.test(rawMsg)) {
    return {
      status: 413,
      code: 'TOKEN_LIMIT',
      retryable: false,
      retryAfterMs: null,
      message: 'Input chunk exceeded Gemini token limits and will be split into a smaller batch.',
    };
  }
  if (status === 404 || /not found|not supported/i.test(rawMsg)) {
    return {
      status: 400,
      code: 'MODEL_UNAVAILABLE',
      retryable: false,
      retryAfterMs: null,
      message: 'Configured Gemini model is unavailable for this API key. Check GEMINI_MODEL.',
    };
  }
  if (status === 503 || /unavailable|overloaded/i.test(rawMsg)) {
    return {
      status: 503,
      code: 'SERVICE_UNAVAILABLE',
      retryable: true,
      retryAfterMs: null,
      message: 'Gemini API is temporarily overloaded. Retrying shortly.',
    };
  }
  return {
    status: 502,
    code: 'AI_UPSTREAM_ERROR',
    retryable: false,
    retryAfterMs: null,
    message: 'Failed to generate questions from Gemini AI. Please retry.',
  };
}

function toClassifiedError(err) {
  const classified = classifyGeminiError(err);
  const wrapped = new Error(classified.message);
  wrapped.status = classified.status;
  wrapped.code = classified.code;
  wrapped.retryable = classified.retryable;
  wrapped.retryAfterMs = classified.retryAfterMs;
  return wrapped;
}

function isRetryableError(err) {
  // Never retry a slow timeout inside the same 60s serverless request or a permanent daily/billing quota failure.
  if (err?.name === 'AbortError' || /timeout|timed out/i.test(err?.message || '')) {
    return false;
  }
  const classified = classifyGeminiError(err);
  if (classified.code === 'QUOTA_EXHAUSTED_DAILY' || classified.code === 'BILLING_QUOTA_ERROR') {
    return false;
  }
  const status = err?.status || err?.code;
  return (
    status === 429 ||
    status === 503 ||
    status === 500 ||
    /ECONNRESET|fetch failed/i.test(err?.message || '')
  );
}

async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function callGeminiWithRetry(fn) {
  let lastErr;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const result = await Promise.race([
        fn(),
        new Promise((_, reject) => {
          controller.signal.addEventListener('abort', () => {
            const abortErr = new Error('Gemini API request timed out');
            abortErr.name = 'AbortError';
            reject(abortErr);
          });
        }),
      ]);
      clearTimeout(timer);
      return result;
    } catch (err) {
      clearTimeout(timer);
      lastErr = err;
      if (attempt < MAX_RETRIES && isRetryableError(err)) {
        const classified = classifyGeminiError(err);
        const hintMs =
          typeof classified.retryAfterMs === 'number' && classified.retryAfterMs <= 18000
            ? classified.retryAfterMs
            : 0;
        const baseBackoff = 900 * Math.pow(2, attempt);
        const jitter = Math.floor(Math.random() * 400);
        await sleep(Math.max(baseBackoff, hintMs) + jitter);
        continue;
      }
      break;
    }
  }
  throw lastErr;
}

function getAiClient() {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    const err = new Error('GEMINI_API_KEY is not configured on the server.');
    err.status = 401;
    err.code = 'AUTH_ERROR';
    throw err;
  }
  return new GoogleGenAI({ apiKey });
}

function parseJsonSafe(text) {
  if (!text || typeof text !== 'string') {
    throw new Error('Empty response from Gemini.');
  }
  const cleaned = text
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```$/i, '')
    .trim();
  return JSON.parse(cleaned);
}

/**
 * Stage B: Analyze a chunk of PDF pages to extract a structured knowledge index
 * (concepts, definitions, facts, names, dates, events, relationships, tables, comparisons).
 */
export async function analyzeChunkWithGemini({
  pages,
  chunkIndex = 1,
  totalChunks = 1,
  model: modelOverride,
}) {
  const ai = getAiClient();
  const model = (modelOverride || process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL).trim();

  const validPageNums = new Set(pages.map((p) => p.pageNumber));
  const minPage = Math.min(...pages.map((p) => p.pageNumber));
  const maxPage = Math.max(...pages.map((p) => p.pageNumber));

  const formattedPages = pages
    .map((p) => `=== PAGE ${p.pageNumber} ===\n${p.text}`)
    .join('\n\n');

  const systemInstruction = `You are a meticulous academic document analyst building a comprehensive Knowledge Index.
Analyze ALL pages provided in chunk ${chunkIndex} of ${totalChunks} thoroughly—do not skip tables, definitions, names, dates, events, or conceptual comparisons.

For each logical topic/section in these pages, extract:
1. "sectionTitle": concise chapter/topic/heading name.
2. "startPage" and "endPage": integer page bounds within ${minPage}..${maxPage}.
3. "connections": concise conceptual relationships linking ideas across sentences or pages.
4. "keyFacts": structured study items covering EVERY significant educational point in the chunk:
   - "category": one of "concept", "definition", "fact", "name", "date", "event", "relationship", "table", "comparison", "detail".
   - "fact": crisp, self-contained factual or analytical proposition directly supported by the text.
   - "sourcePage": integer page number matching === PAGE N ===.
   - "supportingPassage": verbatim short supporting sentence or table row copied from that page.
   - "keywords": 2-4 concise domain terms.
Never invent outside information.`;

  let rawResponse;
  try {
    rawResponse = await callGeminiWithRetry(() =>
      ai.models.generateContent({
        model,
        contents: `DOCUMENT CHUNK ${chunkIndex}/${totalChunks}:\n${formattedPages}`,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: ANALYSIS_SCHEMA,
          temperature: 0.15,
          maxOutputTokens: DEFAULT_MAX_OUTPUT_TOKENS,
          thinkingConfig: { thinkingBudget: 0 },
        },
      })
    );
  } catch (err) {
    throw toClassifiedError(err);
  }

  let parsed;
  try {
    parsed = parseJsonSafe(rawResponse.text);
  } catch {
    const finishReason = rawResponse?.candidates?.[0]?.finishReason;
    const isTruncated = finishReason === 'MAX_TOKENS';
    const err = new Error(
      isTruncated
        ? 'Gemini analysis response truncated at token limit; splitting chunk.'
        : 'Gemini returned malformed analysis JSON.'
    );
    err.status = 502;
    err.code = isTruncated ? 'RESPONSE_TRUNCATED' : 'MALFORMED_JSON';
    throw err;
  }

  const rawSections = Array.isArray(parsed?.sections) ? parsed.sections : [];
  const normalizedSections = [];
  const flatFacts = [];

  for (const sec of rawSections) {
    const sectionTitle = (sec?.sectionTitle || `Pages ${minPage}–${maxPage}`).trim();
    const connections = Array.isArray(sec?.connections)
      ? sec.connections.map((c) => String(c || '').trim()).filter(Boolean)
      : [];
    const facts = [];

    for (const kf of sec?.keyFacts || []) {
      const factText = String(kf?.fact || '').trim();
      const passage = String(kf?.supportingPassage || '').trim();
      const pageNum = Number(kf?.sourcePage);
      const safePage = validPageNums.has(pageNum) ? pageNum : minPage;
      if (factText.length < 10 || passage.length < 8) continue;

      const entry = {
        sectionTitle,
        category: String(kf?.category || 'fact').toLowerCase().trim(),
        fact: factText,
        sourcePage: safePage,
        supportingPassage: passage,
        keywords: Array.isArray(kf?.keywords)
          ? kf.keywords.map((k) => String(k || '').trim()).filter(Boolean).slice(0, 5)
          : [],
      };
      facts.push(entry);
      flatFacts.push(entry);
    }

    normalizedSections.push({
      sectionTitle,
      startPage: Number.isInteger(sec?.startPage) && sec.startPage >= minPage ? sec.startPage : minPage,
      endPage: Number.isInteger(sec?.endPage) && sec.endPage <= maxPage ? sec.endPage : maxPage,
      connections,
      keyFacts: facts,
    });
  }

  return {
    sections: normalizedSections,
    facts: flatFacts,
    analyzedPages: Array.from(validPageNums).sort((a, b) => a - b),
    model,
  };
}

/**
 * Generate & deterministically validate a batch of quiz questions for a chunk/index slice using Gemini.
 * Strictly supports only: mcq, match, true_false.
 */
export async function generateChunkWithGemini({
  pages,
  pdfId = null,
  questionCount = 5,
  questionTypes = ALLOWED_QUESTION_TYPES,
  difficulty = 'medium',
  excludeQuestions = [],
  excludeSignatures = [],
  knowledgeFacts = [],
  batchNumber = 1,
  model: modelOverride,
}) {
  const ai = getAiClient();
  const model = (modelOverride || process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL).trim();

  const finalTypes = (questionTypes || []).filter((t) => ALLOWED_QUESTION_TYPES.includes(t));
  if (finalTypes.length === 0) {
    const err = new Error('At least one valid question type (mcq, match, true_false) is required.');
    err.status = 400;
    err.code = 'INVALID_TYPES';
    throw err;
  }

  const formattedPages = pages
    .map((p) => `=== PAGE ${p.pageNumber} ===\n${p.text}`)
    .join('\n\n');

  const typeInstructions = finalTypes.map((t) => `- ${TYPE_DESCRIPTIONS[t]}`).join('\n');

  const avoidBlock =
    excludeQuestions.length > 0
      ? `\nDO NOT repeat, overlap, or paraphrase ANY of these ${Math.min(excludeQuestions.length, 60)} previously generated questions (cover distinct facts/angles instead):\n${excludeQuestions
          .slice(-60)
          .map((q) => `- ${String(q).replace(/\s+/g, ' ').slice(0, 140)}`)
          .join('\n')}\n`
      : '';

  const knowledgeBlock =
    Array.isArray(knowledgeFacts) && knowledgeFacts.length > 0
      ? `\nPRIORITY UNCOVERED KNOWLEDGE INDEX TARGETS FROM THIS DOCUMENT (focus batch #${batchNumber} heavily on these untouched facts, comparisons, tables, and relationships):\n${knowledgeFacts
          .slice(0, 45)
          .map(
            (kf, idx) =>
              `${idx + 1}. [p.${kf.sourcePage} | ${kf.category}${kf.sectionTitle ? ` | ${kf.sectionTitle}` : ''}] ${kf.fact}`
          )
          .join('\n')}\n`
      : '';

  const diffGuide = DIFFICULTY_GUIDANCE[difficulty] || DIFFICULTY_GUIDANCE.medium;

  const systemInstruction = `You are a strict academic and competitive examination author.
Generate crisp, concise, grammatically exact exam questions STRICTLY grounded in the provided PDF text.

${diffGuide}

Core Output Rules:
1. ALLOWED TYPES ONLY: Every question's "type" MUST be strictly one of: ${finalTypes.join(', ')}. Never output any other type (no fill_blank, no direct short-answer, no separate assertion_reason type).
2. NEVER invent facts, dates, names, or concepts not supported by the PDF text.
3. Every question MUST include an exact "sourcePage" (integer matching a === PAGE N === header) and a verbatim "sourceExcerpt" copied directly from that page supporting the answer.
4. Every question MUST include a concise "explanation" and a non-empty "correctAnswer" string.
5. For "mcq": ALWAYS provide "options" with exactly 4 unique strings, and set "correctAnswer" to the EXACT string of one of those 4 options.
6. For "match": ALWAYS provide 3 to 5 unique items in "pairs" ({ left, right }) and set "correctAnswer" to "match_pairs".
7. For "true_false": ALWAYS set "correctAnswer" to strictly "True" or "False".
8. Set "difficulty" to "${difficulty}".
9. Keep question stems crisp and free from unnecessary context or lengthy introductions.
10. Target generating ${questionCount} distinct, non-overlapping questions in this batch (#${batchNumber}). Only return fewer if the remaining untouched source material genuinely cannot support more valid questions meeting "${difficulty}" standards.`;

  const userPrompt = `Batch #${batchNumber} target question count: ${questionCount}
Target difficulty: ${difficulty}
Allowed question types (use ONLY these):
${typeInstructions}
${knowledgeBlock}${avoidBlock}
SOURCE PDF CONTENT:
${formattedPages}`;

  let rawResponse;
  try {
    rawResponse = await callGeminiWithRetry(() =>
      ai.models.generateContent({
        model,
        contents: userPrompt,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: GENERATION_SCHEMA,
          temperature: difficulty === 'very_hard' ? 0.3 : 0.4,
          maxOutputTokens: DEFAULT_MAX_OUTPUT_TOKENS,
          thinkingConfig: { thinkingBudget: difficulty === 'very_hard' ? 512 : 0 },
        },
      })
    );
  } catch (err) {
    throw toClassifiedError(err);
  }

  let parsed;
  try {
    parsed = parseJsonSafe(rawResponse.text);
  } catch {
    const finishReason = rawResponse?.candidates?.[0]?.finishReason;
    const isTruncated = finishReason === 'MAX_TOKENS';
    const err = new Error(
      isTruncated
        ? 'Gemini output was truncated at token limit. Retrying with a smaller batch.'
        : 'Gemini returned malformed JSON. Please retry.'
    );
    err.status = 502;
    err.code = isTruncated ? 'RESPONSE_TRUNCATED' : 'MALFORMED_JSON';
    throw err;
  }

  const rawList = Array.isArray(parsed?.questions) ? parsed.questions : [];
  const { accepted, rejected } = validateAndDeduplicateQuestions(
    rawList,
    pages,
    excludeSignatures,
    difficulty,
    pdfId
  );

  return {
    questions: accepted,
    rejectedCount: rejected.length,
    model,
  };
}

/**
 * Independent second-pass verification with Gemini: checks factual support,
 * unambiguity, explicit fact vs inference distinction, AND difficulty alignment.
 */
export async function verifyQuestionsWithGemini({
  questions,
  pages,
  targetDifficulty = null,
  model: modelOverride,
}) {
  if (!Array.isArray(questions) || questions.length === 0) {
    return { verified: [], discardedCount: 0, model: modelOverride || DEFAULT_GEMINI_MODEL };
  }

  const ai = getAiClient();
  const model = (modelOverride || process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL).trim();

  const formattedPages = pages
    .map((p) => `=== PAGE ${p.pageNumber} ===\n${p.text}`)
    .join('\n\n');

  const itemsToVerify = questions.map((q, idx) => ({
    index: idx,
    type: q.type,
    requestedDifficulty: targetDifficulty || q.difficulty || 'medium',
    question: q.question,
    options: q.options || undefined,
    pairs: q.pairs ? q.pairs.map((p) => ({ left: p.left, right: p.right })) : undefined,
    correctAnswer: q.correctAnswer,
    sourcePage: q.sourcePage,
    sourceExcerpt: q.sourceExcerpt,
  }));

  const diffAuditInstruction = targetDifficulty
    ? `3. Mark matchesDifficulty=true ONLY if the question genuinely matches "${targetDifficulty}" complexity:
   - easy: basic understanding and direct facts.
   - medium: conceptual understanding and comparisons.
   - hard: analytical and multi-concept reasoning.
   - very_hard: UPSC/SSC CGL/Banking/State PSC standard (multi-statement evaluation, subtle inference, exception analysis, complex conceptual matching, or high-discrimination analytical True/False). Simple surface recall MUST be marked matchesDifficulty=false.`
    : '3. Set matchesDifficulty=true if the question matches its requestedDifficulty.';

  const systemInstruction = `You are an independent exam fact-checker and difficulty auditor.
Compare each question item strictly against the provided SOURCE PDF PAGES:
1. Mark isSupported=true ONLY if the proposed correctAnswer is strictly supported by the SOURCE PDF PAGES (distinguish explicitly stated facts from logical inferences—reject unsupported leaps).
2. Mark isUnambiguous=true ONLY if the question is crisp, clear, and has exactly one unambiguous correct classification/answer.
${diffAuditInstruction}`;

  let rawResponse;
  try {
    rawResponse = await callGeminiWithRetry(() =>
      ai.models.generateContent({
        model,
        contents: `SOURCE PDF PAGES:\n${formattedPages}\n\nQUESTIONS TO VERIFY:\n${JSON.stringify(itemsToVerify)}`,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: VERIFICATION_SCHEMA,
          temperature: 0.1,
          maxOutputTokens: DEFAULT_MAX_OUTPUT_TOKENS,
          thinkingConfig: { thinkingBudget: 0 },
        },
      })
    );
  } catch (err) {
    throw toClassifiedError(err);
  }

  let parsed;
  try {
    parsed = parseJsonSafe(rawResponse.text);
  } catch {
    const err = new Error('Verification step received malformed JSON from Gemini.');
    err.status = 502;
    err.code = 'MALFORMED_JSON';
    throw err;
  }

  const verdictMap = new Map();
  for (const r of parsed?.results || []) {
    if (typeof r?.index === 'number') {
      verdictMap.set(r.index, r);
    }
  }

  const verified = [];
  let discardedCount = 0;

  questions.forEach((q, idx) => {
    const verdict = verdictMap.get(idx);
    if (
      verdict &&
      verdict.isSupported === true &&
      verdict.isUnambiguous === true &&
      verdict.matchesDifficulty !== false
    ) {
      verified.push({
        ...q,
        verifiedByAI: true,
        verificationNote: verdict.reason || 'Verified against source text and difficulty standard.',
      });
    } else {
      discardedCount++;
    }
  });

  return { verified, discardedCount, model };
}

/**
 * Multimodal Gemini extraction for scanned pages, visual tables, charts, or diagrams.
 */
export async function extractVisualPageWithGemini({
  pageNumber = 1,
  imageBase64,
  mimeType = 'image/png',
  model: modelOverride,
}) {
  const ai = getAiClient();
  const model = (modelOverride || process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL).trim();

  if (!imageBase64 || typeof imageBase64 !== 'string') {
    const err = new Error('Page image data is required for visual extraction.');
    err.status = 400;
    err.code = 'MISSING_IMAGE';
    throw err;
  }

  const prompt = `Transcribe and extract all educational text, headings, tables, and diagram/chart information visible on Page ${pageNumber}.
Rules:
1. Reproduce text accurately without inventing or assuming unseen content.
2. Format tables cleanly using pipe-delimited rows (Col1 | Col2 | Col3).
3. For diagrams or charts, summarize only the visible labels, values, and explicitly shown relationships in clear factual sentences.
4. Return plain structured text only.`;

  try {
    const response = await callGeminiWithRetry(() =>
      ai.models.generateContent({
        model,
        contents: [
          {
            role: 'user',
            parts: [
              { text: prompt },
              {
                inlineData: {
                  mimeType,
                  data: imageBase64,
                },
              },
            ],
          },
        ],
        config: { temperature: 0.1, maxOutputTokens: DEFAULT_MAX_OUTPUT_TOKENS },
      })
    );

    return {
      pageNumber,
      text: (response.text || '').trim(),
      model,
    };
  } catch (err) {
    throw toClassifiedError(err);
  }
}
