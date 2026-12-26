import {
  ALLOWED_QUESTION_TYPES,
  validateAndDeduplicateQuestions,
} from './questionValidator.js';

export const GROQ_API_BASE = (process.env.GROQ_API_BASE || 'https://api.groq.com/openai/v1').replace(/\/+$/, '');
export const DEFAULT_GROQ_MODEL = process.env.GROQ_MODEL || 'openai/gpt-oss-120b';
export const DEFAULT_GROQ_VISION_MODEL = process.env.GROQ_VISION_MODEL || 'qwen/qwen3.8-27b';

const REQUEST_TIMEOUT_MS = 40000;
const MAX_RETRIES = 1;

const TYPE_DESCRIPTIONS = {
  mcq: 'Multiple Choice Question (type: "mcq"): Crisp, examination-oriented stem with exactly 4 plausible, distinct options and one unambiguously correct answer.',
  match:
    'Match the Following (type: "match"): Provide 3 to 5 meaningful pairs ({ left, right }) representing Column A and Column B grounded in the text, with a concise stem (e.g., "Match Column A with Column B:") and correctAnswer="match_pairs".',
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
  * Write crisp multi-statement evaluation questions (e.g., "Consider the following statements regarding X:\\n1. ...\\n2. ...\\n3. ...\\nWhich of the statements given above is/are correct?" with options like "1 and 2 only", "2 and 3 only", "1 and 3 only", "1, 2 and 3"), OR
  * Frame Assertion (A) / Reason (R) evaluations inside "mcq" with the 4 standard A/B/C/D options, OR
  * Craft inference, exception ("Which of the following is NOT..."), unfamiliar scenario, or subtle comparative questions with closely related distractors.
- For "match":
  * Create 4-pair analytical or conceptual matching sets requiring careful interpretation (not trivial 1-word definitions).
- For "true_false":
  * Write one precise, high-discrimination analytical/conditional statement testing subtle conceptual distinctions, exceptions, or cause-effect reversals.
- STRICT VERY HARD RULES:
  * Keep wording crisp and free of lengthy preambles.
  * NEVER invent outside facts. Distinguish source-stated facts from valid logical inferences.
  * Explanations MUST concisely show why the correct answer is right and why key distractors are wrong.
  * If the provided text lacks sufficient depth for genuine VERY HARD questions, return FEWER questions rather than downgrading to ordinary questions.`,
};

const GENERATION_JSON_SCHEMA = {
  name: 'quiz_generation_batch',
  strict: false,
  schema: {
    type: 'object',
    properties: {
      questions: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            type: { type: 'string', enum: ['mcq', 'match', 'true_false'] },
            difficulty: { type: 'string', enum: ['easy', 'medium', 'hard', 'very_hard'] },
            question: { type: 'string' },
            options: { type: 'array', items: { type: 'string' } },
            correctAnswer: { type: 'string' },
            pairs: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  left: { type: 'string' },
                  right: { type: 'string' },
                },
                required: ['left', 'right'],
              },
            },
            explanation: { type: 'string' },
            sourcePage: { type: 'integer' },
            sourceExcerpt: { type: 'string' },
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
  },
};

const VERIFICATION_JSON_SCHEMA = {
  name: 'quiz_verification_batch',
  strict: false,
  schema: {
    type: 'object',
    properties: {
      results: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            index: { type: 'integer' },
            isSupported: { type: 'boolean' },
            isUnambiguous: { type: 'boolean' },
            matchesDifficulty: { type: 'boolean' },
            reason: { type: 'string' },
          },
          required: ['index', 'isSupported', 'isUnambiguous', 'matchesDifficulty', 'reason'],
        },
      },
    },
    required: ['results'],
  },
};

const ANALYSIS_JSON_SCHEMA = {
  name: 'pdf_chunk_analysis',
  strict: false,
  schema: {
    type: 'object',
    properties: {
      sections: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            sectionTitle: { type: 'string' },
            startPage: { type: 'integer' },
            endPage: { type: 'integer' },
            connections: { type: 'array', items: { type: 'string' } },
            keyFacts: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  category: { type: 'string' },
                  fact: { type: 'string' },
                  sourcePage: { type: 'integer' },
                  supportingPassage: { type: 'string' },
                  keywords: { type: 'array', items: { type: 'string' } },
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
  },
};

export function getGroqConfig() {
  const apiKey = (process.env.GROQ_API_KEY || '').trim();
  const model = (process.env.GROQ_MODEL || DEFAULT_GROQ_MODEL).trim();
  const visionModel = (process.env.GROQ_VISION_MODEL || DEFAULT_GROQ_VISION_MODEL).trim();
  return {
    configured: Boolean(apiKey),
    model,
    visionModel,
    provider: 'groq',
  };
}

export function redactSecrets(text) {
  return String(text || '')
    .replace(/gsk_[A-Za-z0-9._-]+/g, '[REDACTED_KEY]')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED_KEY]');
}

function parseDurationToMs(rawDuration) {
  if (rawDuration === null || rawDuration === undefined) return null;
  const s = String(rawDuration).trim();
  if (/^\d+(?:\.\d+)?$/.test(s)) {
    return Math.round(Number.parseFloat(s) * 1000);
  }
  const match = s.match(/(?:(\d+)h)?(?:(\d+)m)?(\d+(?:\.\d+)?)s/i);
  if (match) {
    const h = Number.parseFloat(match[1] || '0');
    const m = Number.parseFloat(match[2] || '0');
    const sec = Number.parseFloat(match[3] || '0');
    return Math.round((h * 3600 + m * 60 + sec) * 1000);
  }
  const msMatch = s.match(/^(\d+(?:\.\d+)?)ms$/i);
  if (msMatch) return Math.round(Number.parseFloat(msMatch[1]));
  return null;
}

export function parseRetryAfterMs(rawMsg, headers = null) {
  if (headers) {
    const retryAfterHdr =
      typeof headers.get === 'function' ? headers.get('retry-after') : headers['retry-after'];
    const parsedHdr = parseDurationToMs(retryAfterHdr);
    if (parsedHdr !== null) return parsedHdr;
  }
  const txt = String(rawMsg || '');
  const tryAgainMatch = txt.match(/try again in\s+((?:\d+h)?(?:\d+m)?\d+(?:\.\d+)?(?:ms|s))/i);
  if (tryAgainMatch) {
    return parseDurationToMs(tryAgainMatch[1]);
  }
  const retryInMatch = txt.match(/retry in\s+((?:\d+h)?(?:\d+m)?\d+(?:\.\d+)?(?:ms|s))/i);
  if (retryInMatch) {
    return parseDurationToMs(retryInMatch[1]);
  }
  return null;
}

function extractRateLimitSnapshot(headers) {
  if (!headers || typeof headers.get !== 'function') return null;
  const remReq = headers.get('x-ratelimit-remaining-requests');
  const remTok = headers.get('x-ratelimit-remaining-tokens');
  const resetReq = parseDurationToMs(headers.get('x-ratelimit-reset-requests'));
  const resetTok = parseDurationToMs(headers.get('x-ratelimit-reset-tokens'));
  if (remReq === null && remTok === null && resetReq === null && resetTok === null) {
    return null;
  }
  return {
    remainingRequests: remReq !== null ? Number.parseInt(remReq, 10) : null,
    remainingTokens: remTok !== null ? Number.parseInt(remTok, 10) : null,
    resetRequestsMs: resetReq,
    resetTokensMs: resetTok,
  };
}

/**
 * Classify Groq OpenAI-compatible HTTP errors into distinct permanent vs transient categories.
 */
export function classifyGroqError(err) {
  const status = err?.status || err?.code || 500;
  const detailsText = err?.details ? JSON.stringify(err.details) : '';
  const rawMsg = redactSecrets(`${err?.message || 'Unknown Groq API error'} ${detailsText}`);

  if (err?.name === 'AbortError' || /timeout|timed out/i.test(rawMsg)) {
    return {
      status: 504,
      code: 'TIMEOUT',
      retryable: true,
      retryAfterMs: null,
      message: 'Groq API request timed out. Please retry or use a smaller question batch.',
    };
  }
  if (
    status === 401 ||
    status === 403 ||
    /invalid_api_key|invalid api key|unauthorized|permission/i.test(rawMsg)
  ) {
    return {
      status: 401,
      code: 'AUTH_ERROR',
      retryable: false,
      retryAfterMs: null,
      message:
        'Groq API authentication failed. Please verify GROQ_API_KEY in your server environment variables.',
    };
  }
  const billingCheckText = rawMsg.replace(/https?:\/\/console\.groq\.com\/settings\/billing/gi, '');
  const isExplicitRateLimit =
    /rate_limit_exceeded|\b(rpm|tpm|rpd|tpd|requests per minute|tokens per minute|requests per day|tokens per day)\b/i.test(
      rawMsg
    );
  if (
    status === 402 ||
    (!isExplicitRateLimit &&
      /billing|credit|spend limit|plan limit|organization.*disabled/i.test(billingCheckText))
  ) {
    return {
      status: 429,
      code: 'BILLING_QUOTA_ERROR',
      retryable: false,
      retryAfterMs: null,
      message:
        'Groq API organization spend/billing limit reached. Free tier usage cannot automatically upgrade to paid plans.',
    };
  }
  if (status === 413 || /request too large|context_length_exceeded|reduce the length|payload too large/i.test(rawMsg)) {
    return {
      status: 413,
      code: 'TOKEN_LIMIT',
      retryable: false,
      retryAfterMs: null,
      message: 'Input chunk exceeded Groq free-tier token limits and will be split into a smaller batch.',
    };
  }
  if (status === 429 || /rate_limit_exceeded|rate limit|too many requests|quota/i.test(rawMsg)) {
    const retryAfterMs = err?.retryAfterMs ?? parseRetryAfterMs(rawMsg, err?.headers);
    const isDaily =
      /\b(rpd|tpd|requests per day|tokens per day|daily)\b/i.test(rawMsg) ||
      (retryAfterMs !== null && retryAfterMs > 120000);

    if (isDaily) {
      const waitNote =
        retryAfterMs !== null
          ? ` Retry in ${Math.max(1, Math.ceil(retryAfterMs / 60000))} minute(s).`
          : '';
      return {
        status: 429,
        code: 'QUOTA_EXHAUSTED_DAILY',
        retryable: false,
        retryAfterMs,
        message: `Groq free-tier daily quota (RPD/TPD) exhausted.${waitNote} Please wait for the daily reset.`,
      };
    }

    const isTpm = /\b(tpm|tokens per minute|otpm|itpm|token|tokens)\b/i.test(rawMsg);
    if (isTpm) {
      return {
        status: 429,
        code: 'RATE_LIMIT_TPM',
        retryable: true,
        retryAfterMs: retryAfterMs && retryAfterMs <= 60000 ? retryAfterMs : null,
        message:
          'Groq free-tier tokens-per-minute (TPM) limit reached. Waiting cleanly before continuing.',
      };
    }

    return {
      status: 429,
      code: 'RATE_LIMIT_RPM',
      retryable: true,
      retryAfterMs: retryAfterMs && retryAfterMs <= 60000 ? retryAfterMs : null,
      message:
        'Groq requests-per-minute (RPM) limit reached. Applying exponential backoff before retrying.',
    };
  }
  if (/json_validate_failed|failed to validate json|failed to generate json/i.test(rawMsg)) {
    return {
      status: 502,
      code: 'MALFORMED_JSON',
      retryable: true,
      retryAfterMs: null,
      message: 'Groq returned malformed JSON. Retrying cleanly.',
    };
  }
  if (status === 404 || /model_not_found|does not exist|decommissioned|not supported/i.test(rawMsg)) {
    return {
      status: 400,
      code: 'MODEL_UNAVAILABLE',
      retryable: false,
      retryAfterMs: null,
      message: 'Configured GROQ_MODEL is unavailable or unsupported for this account. Check GROQ_MODEL.',
    };
  }
  if (status === 503 || status === 502 || /unavailable|overloaded|capacity|internal_server_error/i.test(rawMsg)) {
    return {
      status: 503,
      code: 'SERVICE_UNAVAILABLE',
      retryable: true,
      retryAfterMs: null,
      message: 'Groq API is temporarily busy. Retrying shortly.',
    };
  }
  return {
    status: 502,
    code: 'AI_UPSTREAM_ERROR',
    retryable: false,
    retryAfterMs: null,
    message: 'Failed to generate questions from Groq AI. Please retry.',
  };
}

function toClassifiedError(err) {
  const classified = classifyGroqError(err);
  const wrapped = new Error(classified.message);
  wrapped.status = classified.status;
  wrapped.code = classified.code;
  wrapped.retryable = classified.retryable;
  wrapped.retryAfterMs = classified.retryAfterMs;
  return wrapped;
}

function isRetryableError(err) {
  if (err?.name === 'AbortError' || /timeout|timed out/i.test(err?.message || '')) {
    return false;
  }
  const classified = classifyGroqError(err);
  if (!classified.retryable) return false;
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

function getGroqApiKey() {
  const apiKey = (process.env.GROQ_API_KEY || '').trim();
  if (!apiKey) {
    const err = new Error('GROQ_API_KEY is not configured on the server.');
    err.status = 401;
    err.code = 'AUTH_ERROR';
    err.retryable = false;
    throw err;
  }
  return apiKey;
}

function parseJsonSafe(text) {
  if (!text || typeof text !== 'string') {
    throw new Error('Empty response from Groq.');
  }
  const cleaned = text
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```$/i, '')
    .trim();
  return JSON.parse(cleaned);
}

async function callGroqChatOnce({
  apiKey,
  model,
  messages,
  temperature = 0.25,
  maxTokens = 2600,
  jsonSchema = null,
  signal,
}) {
  const body = {
    model,
    messages,
    temperature,
    max_tokens: maxTokens,
    response_format: jsonSchema
      ? { type: 'json_schema', json_schema: jsonSchema }
      : { type: 'json_object' },
  };

  let res = await fetch(`${GROQ_API_BASE}/chat/completions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
    signal,
  });

  // Fallback automatically to universal json_object if a user configures a model that lacks json_schema support
  if (res.status === 400 && jsonSchema) {
    const errPreview = await res.clone().text().catch(() => '');
    if (/json_schema|response_format|structured|json_validate_failed|failed to validate json|schema/i.test(errPreview)) {
      res = await fetch(`${GROQ_API_BASE}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ ...body, response_format: { type: 'json_object' } }),
        signal,
      });
    }
  }

  const rateLimit = extractRateLimitSnapshot(res.headers);
  const rawText = await res.text();
  let parsedBody = null;
  try {
    parsedBody = rawText ? JSON.parse(rawText) : {};
  } catch {
    parsedBody = { rawText };
  }

  if (!res.ok) {
    const msg = parsedBody?.error?.message || parsedBody?.message || rawText || `Groq HTTP ${res.status}`;
    const apiErr = new Error(msg);
    apiErr.status = res.status;
    apiErr.details = parsedBody?.error || parsedBody;
    apiErr.headers = res.headers;
    apiErr.retryAfterMs = parseRetryAfterMs(msg, res.headers);
    throw apiErr;
  }

  const choice = parsedBody?.choices?.[0];
  return {
    content: choice?.message?.content || '',
    finishReason: choice?.finish_reason || null,
    usage: parsedBody?.usage || null,
    model: parsedBody?.model || model,
    rateLimit,
  };
}

async function callGroqWithRetry(params) {
  const apiKey = getGroqApiKey();
  let lastErr;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const result = await callGroqChatOnce({
        ...params,
        apiKey,
        signal: controller.signal,
      });
      clearTimeout(timer);
      return result;
    } catch (err) {
      clearTimeout(timer);
      lastErr = err;
      if (attempt < MAX_RETRIES && isRetryableError(err)) {
        const classified = classifyGroqError(err);
        const hintMs =
          typeof classified.retryAfterMs === 'number' && classified.retryAfterMs <= 16000
            ? classified.retryAfterMs
            : 0;
        const baseBackoff = 900 * Math.pow(2, attempt);
        const jitter = Math.floor(Math.random() * 350);
        await sleep(Math.max(baseBackoff, hintMs) + jitter);
        continue;
      }
      break;
    }
  }
  throw lastErr;
}

/**
 * Stage B: Analyze a PDF chunk via Groq Chat Completions to build the structured Knowledge Index.
 */
export async function analyzeChunkWithGroq({
  pages,
  chunkIndex = 1,
  totalChunks = 1,
  model: modelOverride,
}) {
  const model = (modelOverride || process.env.GROQ_MODEL || DEFAULT_GROQ_MODEL).trim();

  const validPageNums = new Set(pages.map((p) => p.pageNumber));
  const minPage = Math.min(...pages.map((p) => p.pageNumber));
  const maxPage = Math.max(...pages.map((p) => p.pageNumber));

  const formattedPages = pages
    .map((p) => `=== PAGE ${p.pageNumber} ===\n${p.text}`)
    .join('\n\n');

  const systemPrompt = `You are a meticulous academic document analyst building a compact JSON Knowledge Index.
Analyze ALL pages in chunk ${chunkIndex} of ${totalChunks} thoroughly—cover headings, tables, definitions, names, dates, events, and conceptual comparisons.

Return strict JSON matching:
{
  "sections": [
    {
      "sectionTitle": "string",
      "startPage": number,
      "endPage": number,
      "connections": ["string"],
      "keyFacts": [
        {
          "category": "concept|definition|fact|name|date|event|relationship|table|comparison|detail",
          "fact": "concise factual/analytical proposition supported by the text",
          "sourcePage": integer_matching_PAGE_N,
          "supportingPassage": "verbatim short supporting phrase from that page",
          "keywords": ["term1", "term2"]
        }
      ]
    }
  ]
}
Never invent outside information.`;

  let rawResponse;
  try {
    rawResponse = await callGroqWithRetry({
      model,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: `DOCUMENT CHUNK ${chunkIndex}/${totalChunks}:\n${formattedPages}` },
      ],
      temperature: 0.15,
      maxTokens: 2600,
      jsonSchema: ANALYSIS_JSON_SCHEMA,
    });
  } catch (err) {
    throw toClassifiedError(err);
  }

  let parsed;
  try {
    parsed = parseJsonSafe(rawResponse.content);
  } catch {
    const isTruncated = rawResponse?.finishReason === 'length';
    const err = new Error(
      isTruncated
        ? 'Groq analysis response truncated at max_tokens limit; splitting chunk.'
        : 'Groq returned malformed analysis JSON.'
    );
    err.status = 502;
    err.code = isTruncated ? 'RESPONSE_TRUNCATED' : 'MALFORMED_JSON';
    err.retryable = true;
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
    model: rawResponse.model || model,
    usage: rawResponse.usage,
    rateLimit: rawResponse.rateLimit,
  };
}

/**
 * Generate & deterministically validate a batch of quiz questions using Groq Chat Completions.
 * Strictly supports only: mcq, match, true_false.
 */
export async function generateChunkWithGroq({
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
  const model = (modelOverride || process.env.GROQ_MODEL || DEFAULT_GROQ_MODEL).trim();

  const finalTypes = (questionTypes || []).filter((t) => ALLOWED_QUESTION_TYPES.includes(t));
  if (finalTypes.length === 0) {
    const err = new Error('At least one valid question type (mcq, match, true_false) is required.');
    err.status = 400;
    err.code = 'INVALID_TYPES';
    err.retryable = false;
    throw err;
  }

  const formattedPages = pages
    .map((p) => `=== PAGE ${p.pageNumber} ===\n${p.text}`)
    .join('\n\n');

  const typeInstructions = finalTypes.map((t) => `- ${TYPE_DESCRIPTIONS[t]}`).join('\n');

  const avoidBlock =
    excludeQuestions.length > 0
      ? `\nDO NOT repeat or closely paraphrase ANY of these previously generated questions:\n${excludeQuestions
          .slice(-45)
          .map((q) => `- ${String(q).replace(/\s+/g, ' ').slice(0, 120)}`)
          .join('\n')}\n`
      : '';

  const knowledgeBlock =
    Array.isArray(knowledgeFacts) && knowledgeFacts.length > 0
      ? `\nPRIORITY UNCOVERED FACTS (focus batch #${batchNumber} on untouched facts, comparisons, and tables):\n${knowledgeFacts
          .slice(0, 35)
          .map(
            (kf, idx) =>
              `${idx + 1}. [p.${kf.sourcePage} | ${kf.category}${kf.sectionTitle ? ` | ${kf.sectionTitle}` : ''}] ${kf.fact}`
          )
          .join('\n')}\n`
      : '';

  const diffGuide = DIFFICULTY_GUIDANCE[difficulty] || DIFFICULTY_GUIDANCE.medium;

  const systemPrompt = `You are a strict academic and competitive examination author.
Generate crisp, concise, grammatically exact exam questions STRICTLY grounded in the provided PDF text and return ONLY valid JSON matching { "questions": [...] }.

${diffGuide}

Core Output Rules:
1. ALLOWED TYPES ONLY: Every question's "type" MUST be strictly one of: ${finalTypes.join(', ')}. Never output fill_blank, direct, or separate assertion_reason types.
2. NEVER invent facts, dates, names, or concepts not supported by the PDF text.
3. Every question MUST include an exact integer "sourcePage" matching a === PAGE N === header and a verbatim "sourceExcerpt" copied directly from that page supporting the answer.
4. Every question MUST include a concise "explanation" and a non-empty "correctAnswer" string.
5. For "mcq": ALWAYS provide "options" with exactly 4 unique strings, and set "correctAnswer" equal to the EXACT string of one of those 4 options.
6. For "match": ALWAYS provide 3 to 5 unique items in "pairs" ({ left, right }) and set "correctAnswer" to "match_pairs".
7. For "true_false": ALWAYS set "correctAnswer" to strictly "True" or "False".
8. Set "difficulty" to "${difficulty}".
9. Target ${questionCount} distinct, non-overlapping questions in batch #${batchNumber}. Return fewer only if remaining untouched material genuinely lacks support.`;

  const userPrompt = `Batch #${batchNumber} target question count: ${questionCount}
Target difficulty: ${difficulty}
Allowed question types:
${typeInstructions}
${knowledgeBlock}${avoidBlock}
SOURCE PDF CONTENT:
${formattedPages}`;

  let rawResponse;
  try {
    rawResponse = await callGroqWithRetry({
      model,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      temperature: difficulty === 'very_hard' ? 0.28 : 0.38,
      maxTokens: 3200,
      jsonSchema: GENERATION_JSON_SCHEMA,
    });
  } catch (err) {
    throw toClassifiedError(err);
  }

  let parsed;
  try {
    parsed = parseJsonSafe(rawResponse.content);
  } catch {
    const isTruncated = rawResponse?.finishReason === 'length';
    const err = new Error(
      isTruncated
        ? 'Groq output was truncated at max_tokens limit. Retrying with a smaller batch.'
        : 'Groq returned malformed JSON. Please retry.'
    );
    err.status = 502;
    err.code = isTruncated ? 'RESPONSE_TRUNCATED' : 'MALFORMED_JSON';
    err.retryable = true;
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
    model: rawResponse.model || model,
    usage: rawResponse.usage,
    rateLimit: rawResponse.rateLimit,
  };
}

/**
 * Independent second-pass verification with Groq: checks factual support,
 * unambiguity, explicit fact vs inference distinction, and difficulty alignment.
 */
export async function verifyQuestionsWithGroq({
  questions,
  pages,
  targetDifficulty = null,
  model: modelOverride,
}) {
  if (!Array.isArray(questions) || questions.length === 0) {
    return { verified: [], discardedCount: 0, model: modelOverride || DEFAULT_GROQ_MODEL };
  }

  const model = (modelOverride || process.env.GROQ_MODEL || DEFAULT_GROQ_MODEL).trim();

  // Include only pages referenced by the questions (keeps TPM usage low on Groq free tier)
  const citedPageSet = new Set(questions.map((q) => q.sourcePage));
  const citedPages = pages.filter((p) => citedPageSet.has(p.pageNumber));
  const effectivePages = citedPages.length > 0 ? citedPages : pages.slice(0, 4);

  const formattedPages = effectivePages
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
    ? `3. Mark matchesDifficulty=true when the item satisfies "${targetDifficulty}" complexity calibrated by question type:
   - easy: basic understanding and direct facts across mcq, match, and true_false.
   - medium: conceptual understanding, cause-effect, or comparisons across mcq, match, and true_false.
   - hard: for "mcq", analytical, comparative, scenario-based, or multi-concept reasoning (reject purely trivial single-fact recall like "What year was X founded?"); for "match", 3+ meaningful distinct source-supported pairs across concepts/mechanisms/dates; for "true_false", precise comparative, chronological, quantitative, or conditional statement.
   - very_hard: for "mcq", multi-statement evaluation, Assertion/Reason, subtle inference, exception analysis, or high-discrimination analytical questions (reject simple 1-step recall); for "match", 4+ distinct conceptual/analytical pairs; for "true_false", high-discrimination conditional, causal, or exception statement.`
    : '3. Set matchesDifficulty=true if the question matches its requestedDifficulty.';

  const systemPrompt = `You are an independent exam fact-checker and difficulty auditor.
Compare each item strictly against SOURCE PDF PAGES and return ONLY JSON matching { "results": [{ "index": number, "isSupported": boolean, "isUnambiguous": boolean, "matchesDifficulty": boolean, "reason": string }] }:
1. Mark isSupported=true ONLY if correctAnswer is strictly supported by SOURCE PDF PAGES.
2. Mark isUnambiguous=true ONLY if the question is crisp with exactly one unambiguous answer.
${diffAuditInstruction}`;

  let rawResponse;
  try {
    rawResponse = await callGroqWithRetry({
      model,
      messages: [
        { role: 'system', content: systemPrompt },
        {
          role: 'user',
          content: `SOURCE PDF PAGES:\n${formattedPages}\n\nQUESTIONS TO VERIFY:\n${JSON.stringify(itemsToVerify)}`,
        },
      ],
      temperature: 0.1,
      maxTokens: 1600,
      jsonSchema: VERIFICATION_JSON_SCHEMA,
    });
  } catch (err) {
    throw toClassifiedError(err);
  }

  let parsed;
  try {
    parsed = parseJsonSafe(rawResponse.content);
  } catch {
    const err = new Error('Verification step received malformed JSON from Groq.');
    err.status = 502;
    err.code = 'MALFORMED_JSON';
    err.retryable = true;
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

  return {
    verified,
    discardedCount,
    model: rawResponse.model || model,
    usage: rawResponse.usage,
    rateLimit: rawResponse.rateLimit,
  };
}

/**
 * Multimodal Groq Vision transcription for scanned pages, visual tables, charts, or diagrams.
 */
export async function extractVisualPageWithGroq({
  pageNumber = 1,
  imageBase64,
  mimeType = 'image/png',
  model: modelOverride,
}) {
  const apiKey = getGroqApiKey();
  const model = (modelOverride || process.env.GROQ_VISION_MODEL || DEFAULT_GROQ_VISION_MODEL).trim();

  if (!imageBase64 || typeof imageBase64 !== 'string') {
    const err = new Error('Page image data is required for visual extraction.');
    err.status = 400;
    err.code = 'MISSING_IMAGE';
    err.retryable = false;
    throw err;
  }

  const prompt = `Transcribe and extract all educational text, headings, tables, and diagram/chart information visible on Page ${pageNumber}.
Rules:
1. Reproduce text accurately without inventing or assuming unseen content.
2. Format tables cleanly using pipe-delimited rows (Col1 | Col2 | Col3).
3. For diagrams or charts, summarize only the visible labels, values, and explicitly shown relationships in clear factual sentences.
4. Return plain structured text only.`;

  const dataUrl = imageBase64.startsWith('data:')
    ? imageBase64
    : `data:${mimeType};base64,${imageBase64}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const res = await fetch(`${GROQ_API_BASE}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: prompt },
              { type: 'image_url', image_url: { url: dataUrl } },
            ],
          },
        ],
        temperature: 0.1,
        max_tokens: 2048,
      }),
      signal: controller.signal,
    });

    const rawText = await res.text();
    let parsedBody = {};
    try {
      parsedBody = rawText ? JSON.parse(rawText) : {};
    } catch {
      parsedBody = { rawText };
    }

    if (!res.ok) {
      const msg = parsedBody?.error?.message || rawText || `Groq Vision HTTP ${res.status}`;
      const apiErr = new Error(msg);
      apiErr.status = res.status;
      apiErr.details = parsedBody?.error || parsedBody;
      apiErr.headers = res.headers;
      apiErr.retryAfterMs = parseRetryAfterMs(msg, res.headers);
      throw apiErr;
    }

    return {
      pageNumber,
      text: (parsedBody?.choices?.[0]?.message?.content || '').trim(),
      model: parsedBody?.model || model,
      usage: parsedBody?.usage || null,
    };
  } catch (err) {
    throw toClassifiedError(err);
  } finally {
    clearTimeout(timer);
  }
}
