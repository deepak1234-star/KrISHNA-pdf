import { GoogleGenAI, Type } from '@google/genai';
import { validateAndDeduplicateQuestions } from './questionValidator.js';

export const DEFAULT_GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash';

const REQUEST_TIMEOUT_MS = 45000;
const MAX_RETRIES = 2;

const TYPE_DESCRIPTIONS = {
  mcq: 'Multiple Choice Question (mcq): 4 meaningful, distinct options grounded in the text; one unambiguously correct answer.',
  fill_blank: 'Fill in the Blank (fill_blank): A factual sentence from the text with a single key term/name/date/number replaced by ________.',
  true_false: 'True or False (true_false): A clear factual statement; correctAnswer must be strictly "True" or "False". If False, introduce a realistic factual contradiction relative to the PDF.',
  direct: 'Direct Factual (direct): A concise exam-style question (Who/What/When/Where/How many) with a concise, exact answer.',
  match: 'Match the Following (match): 4 cohesive pairs ({ left, right }) from the text (e.g., Terms & Descriptions, People & Contributions, Events & Dates).',
  conceptual: 'Conceptual Question (conceptual): Tests deeper understanding of why/how a principle or concept in the text works, with 4 distinct options.',
  application: 'Application-Based Question (application): Presents a realistic scenario or problem applying a concept/rule from the text, with 4 distinct options.',
  assertion_reason:
    'Assertion and Reason (assertion_reason): Provide "assertion" (Statement A) and "reason" (Statement R) grounded in the text, set question to "Evaluate Assertion (A) and Reason (R):", and use the exact 4 standard options: ["Both A and R are true, and R is the correct explanation of A.", "Both A and R are true, but R is not the correct explanation of A.", "A is true, but R is false.", "A is false, but R is true."].',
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
          assertion: { type: Type.STRING },
          reason: { type: Type.STRING },
          options: { type: Type.ARRAY, items: { type: Type.STRING } },
          correctAnswer: { type: Type.STRING },
          acceptedAnswers: { type: Type.ARRAY, items: { type: Type.STRING } },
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
          reason: { type: Type.STRING },
        },
        required: ['index', 'isSupported', 'isUnambiguous', 'reason'],
      },
    },
  },
  required: ['results'],
};

export function getGeminiConfig() {
  const apiKey = process.env.GEMINI_API_KEY || '';
  const model = process.env.GEMINI_MODEL || 'gemini-3.5-flash';
  return {
    configured: Boolean(apiKey.trim()),
    model,
  };
}

function classifyGeminiError(err) {
  const status = err?.status || err?.code || 500;
  const rawMsg = err?.message || 'Unknown Gemini API error';

  if (err?.name === 'AbortError' || /timeout|timed out/i.test(rawMsg)) {
    return {
      status: 504,
      code: 'TIMEOUT',
      message: 'Gemini API request timed out. Please retry or use a smaller question batch.',
    };
  }
  if (status === 401 || status === 403 || /api key|permission|unauthorized/i.test(rawMsg)) {
    return {
      status: 401,
      code: 'AUTH_ERROR',
      message: 'Gemini API authentication failed. Please verify the server GEMINI_API_KEY configuration.',
    };
  }
  if (status === 429 || /rate limit|quota|resource_exhausted/i.test(rawMsg)) {
    return {
      status: 429,
      code: 'RATE_LIMIT',
      message:
        'Gemini API rate limit or quota exceeded. Please wait briefly and try again, or switch to the Rule-Based fallback engine.',
    };
  }
  if (status === 404 || /not found|not supported/i.test(rawMsg)) {
    return {
      status: 400,
      code: 'MODEL_UNAVAILABLE',
      message: 'Configured Gemini model is unavailable for this API key. Check GEMINI_MODEL.',
    };
  }
  if (status === 503 || /unavailable|overloaded/i.test(rawMsg)) {
    return {
      status: 503,
      code: 'SERVICE_UNAVAILABLE',
      message: 'Gemini API is temporarily overloaded. Please retry shortly or use Rule-Based mode.',
    };
  }
  return {
    status: 502,
    code: 'AI_UPSTREAM_ERROR',
    message: 'Failed to generate questions from Gemini AI. You can retry or switch to Rule-Based fallback mode.',
  };
}

function isRetryableError(err) {
  const status = err?.status || err?.code;
  return (
    status === 429 ||
    status === 503 ||
    status === 500 ||
    err?.name === 'AbortError' ||
    /timeout|ECONNRESET|ETIMEDOUT|fetch failed/i.test(err?.message || '')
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
        const delayMs = 900 * Math.pow(2, attempt) + Math.floor(Math.random() * 350);
        await sleep(delayMs);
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
 * Generate & deterministically validate quiz questions for a chunk of PDF pages using Gemini.
 */
export async function generateChunkWithGemini({
  pages,
  questionCount = 5,
  questionTypes = ['mcq', 'fill_blank', 'true_false', 'direct', 'match', 'conceptual'],
  difficulty = 'medium',
  excludeQuestions = [],
  excludeSignatures = [],
  model: modelOverride,
}) {
  const ai = getAiClient();
  const model = (modelOverride || process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL).trim();

  const formattedPages = pages
    .map((p) => `=== PAGE ${p.pageNumber} ===\n${p.text}`)
    .join('\n\n');

  const typeInstructions = questionTypes
    .map((t) => `- ${TYPE_DESCRIPTIONS[t] || t}`)
    .join('\n');

  const avoidBlock =
    excludeQuestions.length > 0
      ? `\nDO NOT repeat or closely paraphrase any of these already-generated questions:\n${excludeQuestions
          .slice(0, 25)
          .map((q) => `- ${q}`)
          .join('\n')}\n`
      : '';

  const systemInstruction = `You are a strict academic examination author.
Generate high-quality, unambiguous exam questions STRICTLY grounded in the provided PDF text.
Rules:
1. NEVER invent facts, dates, names, or concepts not explicitly stated in the PDF text.
2. Every question MUST include an exact "sourcePage" (integer matching a === PAGE N === header) and a verbatim "sourceExcerpt" copied directly from that page supporting the answer.
3. Every question MUST include a non-empty "correctAnswer" string.
4. For "mcq", "conceptual", "application", and "assertion_reason": ALWAYS provide "options" with exactly 4 unique strings, and set "correctAnswer" to the EXACT string of one of those 4 options.
5. For "assertion_reason": ALWAYS include both "assertion" and "reason" strings plus the 4 standard options.
6. For "match": provide 3 to 5 unique items in "pairs" ({ left, right }) and set "correctAnswer" to "match_pairs".
7. For "fill_blank": include "________" in "question" where the answer belongs.
8. Set "difficulty" to "${difficulty}" (or match the cognitive complexity of "${difficulty}").
9. If the provided text does not contain enough factual material for ${questionCount} distinct high-quality questions, generate FEWER questions rather than creating low-quality, repetitive, or speculative items.
10. Return valid JSON matching the requested schema.`;

  const userPrompt = `Requested question count (maximum): ${questionCount}
Target difficulty: ${difficulty}
Allowed question types (distribute naturally across these types):
${typeInstructions}
${avoidBlock}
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
          temperature: 0.35,
        },
      })
    );
  } catch (err) {
    const classified = classifyGeminiError(err);
    const wrapped = new Error(classified.message);
    wrapped.status = classified.status;
    wrapped.code = classified.code;
    throw wrapped;
  }

  let parsed;
  try {
    parsed = parseJsonSafe(rawResponse.text);
  } catch {
    const err = new Error('Gemini returned malformed JSON. Retrying or switching to fallback is recommended.');
    err.status = 502;
    err.code = 'MALFORMED_JSON';
    throw err;
  }

  const rawList = Array.isArray(parsed?.questions) ? parsed.questions : [];
  const { accepted, rejected } = validateAndDeduplicateQuestions(
    rawList,
    pages,
    excludeSignatures
  );

  return {
    questions: accepted,
    rejectedCount: rejected.length,
    model,
  };
}

/**
 * Independent second-pass verification with Gemini: checks each candidate answer
 * strictly against its cited source page text and discards unverified items.
 */
export async function verifyQuestionsWithGemini({ questions, pages, model: modelOverride }) {
  if (!Array.isArray(questions) || questions.length === 0) {
    return { verified: [], discardedCount: 0, model: modelOverride || DEFAULT_GEMINI_MODEL };
  }

  const ai = getAiClient();
  const model = (modelOverride || process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL).trim();

  const pageMap = new Map(pages.map((p) => [p.pageNumber, p.text]));
  const itemsToVerify = questions.map((q, idx) => ({
    index: idx,
    type: q.type,
    question: q.question,
    assertion: q.assertion || undefined,
    reason: q.reason || undefined,
    options: q.options || undefined,
    pairs: q.pairs ? q.pairs.map((p) => ({ left: p.left, right: p.right })) : undefined,
    correctAnswer: q.correctAnswer,
    sourcePage: q.sourcePage,
    pageText: pageMap.get(q.sourcePage) || q.sourceExcerpt,
  }));

  const systemInstruction = `You are an independent exam fact-checker.
For each question item, compare the question and proposed correctAnswer strictly against "pageText".
Mark isSupported=true ONLY if the proposed answer is directly and factually supported by pageText without assumptions or outside knowledge.
Mark isUnambiguous=true ONLY if the question is clear and has no competing/equally-valid option among the choices.`;

  let rawResponse;
  try {
    rawResponse = await callGeminiWithRetry(() =>
      ai.models.generateContent({
        model,
        contents: JSON.stringify({ items: itemsToVerify }),
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: VERIFICATION_SCHEMA,
          temperature: 0.1,
        },
      })
    );
  } catch (err) {
    const classified = classifyGeminiError(err);
    const wrapped = new Error(classified.message);
    wrapped.status = classified.status;
    wrapped.code = classified.code;
    throw wrapped;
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
    if (verdict && verdict.isSupported === true && verdict.isUnambiguous === true) {
      verified.push({
        ...q,
        verifiedByAI: true,
        verificationNote: verdict.reason || 'Verified against source page.',
      });
    } else {
      discardedCount++;
    }
  });

  return { verified, discardedCount, model };
}
