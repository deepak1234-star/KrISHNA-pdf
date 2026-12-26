import { jaccardSimilarity, normalizeForCompare, tokenizeContent } from '../engine/textAnalysis.js';
import {
  deleteGenerationSession,
  getKnowledgeCache,
  saveGenerationSession,
  saveKnowledgeCache,
} from './db.js';

export const ALLOWED_AI_TYPES = ['mcq', 'match', 'true_false'];

const IS_VITEST = Boolean(import.meta.env?.VITEST);
const DEFAULT_RETRY_DELAY_MS = IS_VITEST ? 15 : 800;
const MAX_CLIENT_RETRIES = 2;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const NON_RETRYABLE_CODES = new Set([
  'AUTH_ERROR',
  'INVALID_TYPES',
  'MODEL_UNAVAILABLE',
  'QUOTA_EXHAUSTED_DAILY',
  'BILLING_QUOTA_ERROR',
]);

export function isPermanentQuotaFailure(err) {
  if (!err) return false;
  if (err.retryable === false && err.code && NON_RETRYABLE_CODES.has(err.code)) return true;
  return NON_RETRYABLE_CODES.has(err.code || '') || err.status === 401 || err.status === 402;
}

function isRateLimitCode(code) {
  return (
    code === 'RATE_LIMIT' ||
    code === 'RATE_LIMIT_RPM' ||
    code === 'RATE_LIMIT_TPM'
  );
}

function isRetryableClientError(err) {
  if (isPermanentQuotaFailure(err) || err?.retryable === false) {
    return false;
  }
  const code = err?.code || err?.cause?.code || '';
  const status = err?.status || 0;
  return (
    status === 429 ||
    status === 503 ||
    status === 504 ||
    status === 502 ||
    isRateLimitCode(code) ||
    code === 'SERVICE_UNAVAILABLE' ||
    code === 'TIMEOUT' ||
    code === 'MALFORMED_JSON' ||
    code === 'ECONNRESET' ||
    /network|failed to fetch|fetch failed|timeout|ECONNRESET|socket|reset/i.test(err?.message || '')
  );
}

/**
 * Fetch server-side Groq availability & configured model (never exposes API key).
 */
export async function fetchAiStatus() {
  try {
    const res = await fetch('/api/health', { method: 'GET' });
    if (!res.ok) return { aiConfigured: false, model: null };
    const data = await res.json();
    return {
      aiConfigured: Boolean(data?.aiConfigured),
      model: data?.model || null,
    };
  } catch {
    return { aiConfigured: false, model: null };
  }
}

/**
 * Split extracted PDF pages into manageable overlapping chunks preserving page numbers and paragraph boundaries.
 */
export function buildPageChunks(pages, maxCharsPerChunk = 10000, overlapPages = 0) {
  const nonEmptyPages = (pages || []).filter((p) => p?.text && p.text.trim().length > 0);
  if (nonEmptyPages.length === 0) return [];

  const chunks = [];
  let currentPages = [];
  let currentChars = 0;

  for (const page of nonEmptyPages) {
    const text = page.text.trim();
    if (text.length > maxCharsPerChunk) {
      if (currentPages.length > 0) {
        chunks.push(currentPages);
        currentPages = [];
        currentChars = 0;
      }
      const paragraphs = text.split(/\n{2,}/);
      let part = '';
      for (const para of paragraphs) {
        if (part.length + para.length + 2 > maxCharsPerChunk && part.length > 0) {
          chunks.push([{ pageNumber: page.pageNumber, text: part.trim() }]);
          part = para;
        } else {
          part = part ? `${part}\n\n${para}` : para;
        }
      }
      if (part.trim()) {
        chunks.push([{ pageNumber: page.pageNumber, text: part.trim() }]);
      }
      continue;
    }

    if (currentChars + text.length > maxCharsPerChunk && currentPages.length > 0) {
      chunks.push(currentPages);
      const overlap =
        overlapPages > 0 && currentPages.length > 1 ? currentPages.slice(-overlapPages) : [];
      currentPages = [...overlap];
      currentChars = overlap.reduce((sum, p) => sum + p.text.length, 0);
    }

    currentPages.push({ pageNumber: page.pageNumber, text });
    currentChars += text.length;
  }

  if (currentPages.length > 0) {
    chunks.push(currentPages);
  }

  return chunks;
}

export function buildOverlappingPageChunks(pages, maxCharsPerChunk = 10000) {
  return buildPageChunks(pages, maxCharsPerChunk, 1);
}

/**
 * Partition readable PDF pages into up to 4 balanced overlapping sections
 * so multi-page documents achieve full coverage without unnecessary API fan-out.
 */
export function buildFourSectionChunks(pages) {
  const nonEmptyPages = (pages || []).filter((p) => p?.text && p.text.trim().length > 0);
  if (nonEmptyPages.length === 0) return [];
  const totalChars = nonEmptyPages.reduce((sum, p) => sum + p.text.trim().length, 0);
  const avgPageChars = Math.ceil(totalChars / nonEmptyPages.length);
  const targetChars = Math.min(
    12500,
    Math.max(6000, Math.ceil(totalChars / 4) + avgPageChars + 300)
  );
  return buildOverlappingPageChunks(nonEmptyPages, targetChars);
}

const activeGenerationKeys = new Set();
let aiSchedulerChain = Promise.resolve();
let lastScheduledCallAt = 0;
let dynamicNextAllowedAt = 0;

async function scheduleAiCall(fn, minSpacingMs = 0) {
  const run = async () => {
    const now = Date.now();
    const spacingTarget = minSpacingMs > 0 && lastScheduledCallAt > 0 ? lastScheduledCallAt + minSpacingMs : 0;
    const waitTarget = Math.max(spacingTarget, dynamicNextAllowedAt);
    if (waitTarget > now) {
      await sleep(waitTarget - now);
    }
    try {
      const result = await fn();
      // Proactive free-tier TPM/RPM pacing using Groq response rate-limit headers
      const rl = result?.rateLimit;
      if (rl && !IS_VITEST) {
        if (rl.remainingRequests !== null && rl.remainingRequests <= 1 && rl.resetRequestsMs > 0) {
          dynamicNextAllowedAt = Date.now() + Math.min(25000, rl.resetRequestsMs);
        } else if (rl.remainingTokens !== null && rl.remainingTokens < 2600 && rl.resetTokensMs > 0) {
          dynamicNextAllowedAt = Date.now() + Math.min(25000, rl.resetTokensMs);
        }
      }
      return result;
    } finally {
      lastScheduledCallAt = Date.now();
    }
  };
  const next = aiSchedulerChain.then(run, run);
  aiSchedulerChain = next.catch(() => {});
  return next;
}

async function postApiWithTimeout(payload, timeoutMs = 48000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch('/api/generate-quiz', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.ok) {
      const err = new Error(data?.message || `AI generation failed (HTTP ${res.status}).`);
      err.code = data?.code || 'API_ERROR';
      err.status = res.status;
      err.retryable = typeof data?.retryable === 'boolean' ? data.retryable : undefined;
      err.retryAfterMs = data?.retryAfterMs ?? null;
      throw err;
    }
    return data;
  } catch (err) {
    if (err?.name === 'AbortError') {
      const timeoutErr = new Error('Request timed out while waiting for Groq AI.');
      timeoutErr.code = 'TIMEOUT';
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function postWithRetry(
  payload,
  {
    maxRetries = MAX_CLIENT_RETRIES,
    retryDelayMs = DEFAULT_RETRY_DELAY_MS,
    minSpacingMs = 0,
    onRateLimit = null,
  } = {}
) {
  let lastErr;
  const maxAllowed = Math.max(maxRetries, IS_VITEST ? maxRetries : 3);
  for (let attempt = 0; attempt <= maxAllowed; attempt++) {
    try {
      return await scheduleAiCall(() => postApiWithTimeout(payload), minSpacingMs);
    } catch (err) {
      lastErr = err;
      const isRateLimit =
        !isPermanentQuotaFailure(err) &&
        err?.retryable !== false &&
        (err?.status === 429 || isRateLimitCode(err?.code));
      const effectiveLimit = isRateLimit ? maxAllowed : maxRetries;
      if (attempt < effectiveLimit && isRetryableClientError(err)) {
        const parsedHint =
          typeof err?.retryAfterMs === 'number' && err.retryAfterMs > 0 && err.retryAfterMs <= 45000
            ? err.retryAfterMs
            : null;
        const jitter = IS_VITEST || retryDelayMs <= 50 ? 0 : Math.floor(Math.random() * 600);
        const baseDelay = isRateLimit
          ? IS_VITEST || retryDelayMs <= 50
            ? retryDelayMs
            : Math.min(45000, Math.max(4000 * Math.pow(2, attempt), parsedHint || 0))
          : retryDelayMs * Math.pow(2, attempt);
        const delay = baseDelay + jitter;
        if (isRateLimit && typeof onRateLimit === 'function') {
          onRateLimit(delay, attempt + 1, err?.code);
        }
        await sleep(delay);
        continue;
      }
      break;
    }
  }
  throw lastErr;
}

async function analyzeChunkRecursively(chunkPages, chunkIdx, totalChunks, model, retryOpts) {
  try {
    return await postWithRetry(
      {
        action: 'analyze_chunk',
        pages: chunkPages,
        chunkIndex: chunkIdx + 1,
        totalChunks,
        model,
      },
      retryOpts
    );
  } catch (err) {
    if (
      (err?.code === 'TOKEN_LIMIT' ||
        err?.code === 'RESPONSE_TRUNCATED' ||
        err?.code === 'TIMEOUT' ||
        err?.status === 504) &&
      chunkPages.length > 1
    ) {
      const mid = Math.ceil(chunkPages.length / 2);
      const firstHalf = await analyzeChunkRecursively(
        chunkPages.slice(0, mid),
        chunkIdx,
        totalChunks,
        model,
        retryOpts
      );
      const secondHalf = await analyzeChunkRecursively(
        chunkPages.slice(mid),
        chunkIdx,
        totalChunks,
        model,
        retryOpts
      );
      return {
        ok: true,
        sections: [...(firstHalf.sections || []), ...(secondHalf.sections || [])],
        facts: [...(firstHalf.facts || []), ...(secondHalf.facts || [])],
        analyzedPages: Array.from(
          new Set([...(firstHalf.analyzedPages || []), ...(secondHalf.analyzedPages || [])])
        ),
        model: secondHalf.model || firstHalf.model || model,
      };
    }
    throw err;
  }
}

function buildCoverageManifest({ totalPages, pageStatuses = [], analyzedPageSet }) {
  const safeTotal = Math.max(totalPages || 0, pageStatuses.length);
  const ocrPagesCount = pageStatuses.filter((s) => s.method === 'ocr').length;
  const visionPagesCount = pageStatuses.filter(
    (s) => s.method === 'ai_vision' || s.method === 'gemini_vision'
  ).length;
  const nativePagesCount = pageStatuses.filter((s) => s.method === 'native').length;
  const failedPages = pageStatuses.filter((s) => s.method === 'failed').map((s) => s.pageNumber);
  const readablePagesCount = Math.max(0, safeTotal - failedPages.length);
  const analyzedPagesCount = analyzedPageSet.size;
  const analysisComplete = safeTotal > 0 && analyzedPagesCount >= readablePagesCount;

  return {
    totalPages: safeTotal,
    nativePagesCount,
    ocrPagesCount,
    visionPagesCount,
    failedPagesCount: failedPages.length,
    failedPages,
    readablePagesCount,
    analyzedPagesCount,
    analysisComplete,
    coveragePercent: safeTotal > 0 ? Math.min(100, Math.round((analyzedPagesCount / Math.max(1, readablePagesCount)) * 100)) : 0,
  };
}

function dedupeKnowledgeFacts(facts = []) {
  const unique = [];
  const seen = new Set();
  for (const kf of facts) {
    const key = `${kf.sourcePage}:${normalizeForCompare(kf.fact)}`;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    unique.push(kf);
  }
  return unique.sort((a, b) => (a.sourcePage || 1) - (b.sourcePage || 1));
}

function questionFingerprintTokens(q) {
  if (q?.type === 'match' && Array.isArray(q.pairs) && q.pairs.length > 0) {
    return tokenizeContent(q.pairs.map((p) => `${p.left} ${p.right}`).join(' '));
  }
  return tokenizeContent(`${q?.question || ''} ${q?.correctAnswer || ''}`);
}

function pickUncoveredFactsForChunk(knowledgeFacts, chunkPages, collectedQuestions) {
  if (!Array.isArray(knowledgeFacts) || knowledgeFacts.length === 0) return [];
  const pageSet = new Set(chunkPages.map((p) => p.pageNumber));
  const chunkFacts = knowledgeFacts.filter((kf) => pageSet.has(kf.sourcePage));
  const pool = chunkFacts.length > 0 ? chunkFacts : knowledgeFacts;

  const existingTokens = collectedQuestions.map((q) => tokenizeContent(q.question));
  const uncovered = pool.filter((kf) => {
    const kfTokens = tokenizeContent(kf.fact);
    if (kfTokens.length === 0) return true;
    return !existingTokens.some((qt) => jaccardSimilarity(qt, kfTokens) > 0.55);
  });

  return uncovered.length > 0 ? uncovered : pool;
}

/**
 * Full-document Groq AI quiz pipeline:
 * Stage A -> Page extraction (caller passes pages + pdfMeta)
 * Stage B -> Overlapping chunk analysis of EVERY readable page
 * Stage C -> Document-level structured Knowledge Index cached in IndexedDB
 * Stage D -> Page coverage manifest verification
 * Iterative Batch Generation -> 5-8 validated & verified questions per batch persisted in IndexedDB until exact count
 */
export async function generateAiQuizFromPages(pages, options = {}, onProgress = null) {
  const {
    pdfId = null,
    pdfName = 'Document.pdf',
    totalPdfPages = null,
    pageStatuses = [],
    questionCount = 10,
    questionTypes = ALLOWED_AI_TYPES,
    difficulty = 'medium',
    verifyAnswers = true,
    excludeQuestions = [],
    excludeSignatures = [],
    model = undefined,
    resumeSession = null,
    retryDelayMs = DEFAULT_RETRY_DELAY_MS,
    maxRetries = MAX_CLIENT_RETRIES,
  } = options;

  const filteredTypes = (questionTypes || []).filter((t) => ALLOWED_AI_TYPES.includes(t));
  if (filteredTypes.length === 0) {
    throw new Error('Select at least one supported question type (MCQ, Match the Following, or True/False).');
  }

  const allChunks = buildFourSectionChunks(pages);
  const totalPagesCount = totalPdfPages || Math.max(pages?.length || 0, ...pages.map((p) => p.pageNumber || 0), 0);

  if (allChunks.length === 0) {
    return {
      questions: [],
      requestedCount: questionCount,
      generatedCount: 0,
      isPartial: true,
      shortfallReason: 'No extractable or OCR-readable text was found in this PDF.',
      warnings: ['No extractable text found in this PDF.'],
      coverageManifest: buildCoverageManifest({
        totalPages: totalPagesCount,
        pageStatuses,
        analyzedPageSet: new Set(),
      }),
      model: model || null,
    };
  }

  const concurrencyKey = `${pdfId || pdfName}:${difficulty}:${filteredTypes.slice().sort().join(',')}:${questionCount}`;
  if (activeGenerationKeys.has(concurrencyKey)) {
    const dupErr = new Error(
      'A quiz generation session for this PDF and configuration is already running. Please wait for it to finish.'
    );
    dupErr.code = 'CONCURRENT_SESSION';
    throw dupErr;
  }
  activeGenerationKeys.add(concurrencyKey);

  try {
  let rpmCooldownActive = false;
  let collected = Array.isArray(resumeSession?.collectedQuestions)
    ? [...resumeSession.collectedQuestions]
    : [];
  const seenSignatures = new Set([...excludeSignatures, ...collected.map((q) => q.factSignature).filter(Boolean)]);
  const seenTokenSets = collected.map((q) => questionFingerprintTokens(q));
  const avoidQuestions = [...excludeQuestions, ...collected.map((q) => q.question)];
  let currentBatchRef = resumeSession?.batchNumber || 0;
  const minSpacingMs = IS_VITEST || retryDelayMs <= 50 ? 0 : 900;

  const retryOpts = {
    maxRetries,
    retryDelayMs,
    minSpacingMs,
    onRateLimit: (delayMs) => {
      rpmCooldownActive = true;
      emitProgress({
        phase: 'rate_limit_wait',
        batchNumber: currentBatchRef,
        validCount: collected.length,
        message: `Groq free-tier rate limit reached; waiting ${Math.round(delayMs / 1000)}s before continuing cleanly...`,
      });
    },
  };
  const sessionId = resumeSession?.id || `gsess_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  let activeModel = resumeSession?.model || model || null;
  const analyzedPageSet = new Set(resumeSession?.analyzedPages || []);
  let knowledgeSections = Array.isArray(resumeSession?.knowledgeSections)
    ? [...resumeSession.knowledgeSections]
    : [];
  let knowledgeFacts = Array.isArray(resumeSession?.knowledgeFacts)
    ? [...resumeSession.knowledgeFacts]
    : [];
  const docSignature = `${pages.length}:${pages.reduce((s, p) => s + (p.text?.length || 0), 0)}`;

  // Reuse cached complete or partial knowledge index for identical PDF signature to skip already-completed chunks
  if (pdfId) {
    try {
      const cached = await getKnowledgeCache(pdfId);
      if (cached && cached.docSignature === docSignature) {
        if (knowledgeSections.length === 0 && Array.isArray(cached.sections)) {
          knowledgeSections = [...cached.sections];
        }
        if (Array.isArray(cached.facts) && cached.facts.length > 0) {
          knowledgeFacts = dedupeKnowledgeFacts([...knowledgeFacts, ...cached.facts]);
        }
        for (const pNum of cached.analyzedPages || []) {
          analyzedPageSet.add(pNum);
        }
      }
    } catch {
      // Cache read failure is non-fatal
    }
  }

  const emitProgress = (payload) => {
    if (typeof onProgress === 'function') {
      const manifest = buildCoverageManifest({
        totalPages: totalPagesCount,
        pageStatuses,
        analyzedPageSet,
      });
      onProgress({
        sessionId,
        requestedCount: questionCount,
        validCount: payload.validCount ?? 0,
        remainingCount: Math.max(0, questionCount - (payload.validCount ?? 0)),
        batchNumber: payload.batchNumber ?? 0,
        currentChunk: payload.currentChunk ?? analyzedPageSet.size,
        totalChunks: allChunks.length,
        generatedSoFar: payload.validCount ?? 0,
        knowledgeFactsCount: knowledgeFacts.length,
        coverageManifest: manifest,
        ...payload,
      });
    }
  };

  // STAGE B & C — Full-document overlapping 4-section chunk analysis (resumes only unfinished sections)
  for (let idx = 0; idx < allChunks.length; idx++) {
    const chunkPages = allChunks[idx];
    const alreadyCovered = chunkPages.every((p) => analyzedPageSet.has(p.pageNumber));
    if (alreadyCovered && knowledgeFacts.length > 0) {
      continue;
    }
    const pageStart = chunkPages[0].pageNumber;
    const pageEnd = chunkPages[chunkPages.length - 1].pageNumber;
    const label = pageStart === pageEnd ? `Page ${pageStart}` : `Pages ${pageStart}–${pageEnd}`;

    emitProgress({
      phase: 'analyzing',
      currentChunk: idx + 1,
      validCount: collected.length,
      message: `Analyzing full PDF content: section ${idx + 1} of ${allChunks.length} (${label})...`,
    });

    try {
      const analysis = await analyzeChunkRecursively(
        chunkPages,
        idx,
        allChunks.length,
        activeModel || model,
        retryOpts
      );
      activeModel = analysis.model || activeModel;

      if (Array.isArray(analysis.sections)) {
        knowledgeSections.push(...analysis.sections);
      }
      if (Array.isArray(analysis.facts)) {
        knowledgeFacts = dedupeKnowledgeFacts([...knowledgeFacts, ...analysis.facts]);
      }
      for (const p of chunkPages) {
        analyzedPageSet.add(p.pageNumber);
      }

      if (pdfId && knowledgeFacts.length > 0) {
        try {
          await saveKnowledgeCache(pdfId, {
            docSignature,
            complete: false,
            sections: knowledgeSections,
            facts: knowledgeFacts,
            analyzedPages: Array.from(analyzedPageSet),
          });
        } catch {
          // Non-fatal
        }
      }

      try {
        await saveGenerationSession({
          id: sessionId,
          pdfId,
          pdfName,
          requestedCount: questionCount,
          questionTypes: filteredTypes,
          difficulty,
          status: 'analyzing',
          analyzedChunksDone: idx + 1,
          totalAnalysisChunks: allChunks.length,
          analyzedPages: Array.from(analyzedPageSet),
          knowledgeSections,
          knowledgeFacts,
          collectedQuestions: collected,
          batchNumber: resumeSession?.batchNumber || 0,
          model: activeModel,
        });
      } catch {
        // Non-fatal session persistence error
      }
    } catch (analysisErr) {
      try {
        await saveGenerationSession({
          id: sessionId,
          pdfId,
          pdfName,
          requestedCount: questionCount,
          questionTypes: filteredTypes,
          difficulty,
          status: 'paused_error',
          lastError: analysisErr.message,
          analyzedChunksDone: idx,
          totalAnalysisChunks: allChunks.length,
          analyzedPages: Array.from(analyzedPageSet),
          knowledgeSections,
          knowledgeFacts,
          collectedQuestions: collected,
          batchNumber: resumeSession?.batchNumber || 0,
          model: activeModel,
        });
      } catch {
        // Ignore
      }
      const wrapped = new Error(
        `Document analysis interrupted on section ${idx + 1}/${allChunks.length}: ${analysisErr.message}`
      );
      wrapped.code = analysisErr.code || 'ANALYSIS_ERROR';
      wrapped.retryable = analysisErr.retryable;
      wrapped.sessionId = sessionId;
      throw wrapped;
    }
  }

  // Mark Document Knowledge Index complete in IndexedDB for future zero-cost reuse
  if (pdfId && knowledgeFacts.length > 0) {
    try {
      await saveKnowledgeCache(pdfId, {
        docSignature,
        complete: true,
        sections: knowledgeSections,
        facts: knowledgeFacts,
        analyzedPages: Array.from(analyzedPageSet),
      });
    } catch {
      // Non-fatal cache write error
    }
  }

  // STAGE D & ITERATIVE EXACT-COUNT BATCH GENERATION
  const coverageManifest = buildCoverageManifest({
    totalPages: totalPagesCount,
    pageStatuses,
    analyzedPageSet,
  });

  let batchNumber = resumeSession?.batchNumber || 0;
  let consecutiveEmptyBatches = 0;
  let discardedByVerification = resumeSession?.discardedByVerification || 0;
  const maxBatches = Math.max(12, Math.ceil(questionCount / 3) + allChunks.length * 2);
  let lastTransientError = null;
  let permanentStopError = null;

  while (collected.length < questionCount && batchNumber < maxBatches) {
    if (rpmCooldownActive && !IS_VITEST && retryDelayMs > 50) {
      await sleep(1500);
    }
    const remaining = questionCount - collected.length;
    const chunkIdx = batchNumber % allChunks.length;
    const chunkPages = allChunks[chunkIdx];
    const uncoveredFacts = pickUncoveredFactsForChunk(knowledgeFacts, chunkPages, collected);

    // Target 5-7 questions per batch for Groq free-tier output token budgets
    let batchTarget = remaining >= 5 ? Math.min(7, remaining + 1) : Math.min(6, remaining + 2);
    batchNumber += 1;
    currentBatchRef = batchNumber;

    const pageStart = chunkPages[0].pageNumber;
    const pageEnd = chunkPages[chunkPages.length - 1].pageNumber;
    const pageLabel = pageStart === pageEnd ? `Page ${pageStart}` : `Pages ${pageStart}–${pageEnd}`;

    emitProgress({
      phase: 'generating',
      batchNumber,
      currentChunk: chunkIdx + 1,
      validCount: collected.length,
      message: `Batch #${batchNumber}: generating ${Math.min(batchTarget, remaining)} verified questions from ${pageLabel} (${collected.length}/${questionCount} ready)...`,
    });

    let batchRes = null;
    try {
      batchRes = await postWithRetry(
        {
          action: 'generate_chunk',
          pages: chunkPages,
          pdfId,
          questionCount: batchTarget,
          questionTypes: filteredTypes,
          difficulty,
          batchNumber,
          knowledgeFacts: uncoveredFacts,
          excludeQuestions: avoidQuestions,
          excludeSignatures: Array.from(seenSignatures),
          model: activeModel || model,
        },
        retryOpts
      );
    } catch (batchErr) {
      let effectiveErr = batchErr;
      // Adaptive smaller batch retry if token limit / response truncation occurred
      if (
        (batchErr?.code === 'RESPONSE_TRUNCATED' || batchErr?.code === 'TOKEN_LIMIT') &&
        batchTarget > 3
      ) {
        try {
          batchTarget = Math.max(3, Math.floor(batchTarget / 2));
          batchRes = await postWithRetry(
            {
              action: 'generate_chunk',
              pages: chunkPages,
              pdfId,
              questionCount: batchTarget,
              questionTypes: filteredTypes,
              difficulty,
              batchNumber,
              knowledgeFacts: uncoveredFacts.slice(0, 15),
              excludeQuestions: avoidQuestions.slice(-30),
              excludeSignatures: Array.from(seenSignatures),
              model: activeModel || model,
            },
            retryOpts
          );
        } catch (retryErr) {
          effectiveErr = retryErr;
        }
      }

      if (!batchRes) {
        // Persist all already-validated batches so nothing is ever lost!
        lastTransientError = effectiveErr;
        try {
          await saveGenerationSession({
            id: sessionId,
            pdfId,
            pdfName,
            requestedCount: questionCount,
            questionTypes: filteredTypes,
            difficulty,
            status: collected.length > 0 ? 'partial' : 'paused_error',
            lastError: effectiveErr.message,
            analyzedChunksDone: allChunks.length,
            totalAnalysisChunks: allChunks.length,
            analyzedPages: Array.from(analyzedPageSet),
            knowledgeSections,
            knowledgeFacts,
            collectedQuestions: collected,
            batchNumber,
            discardedByVerification,
            model: activeModel,
          });
        } catch {
          // Non-fatal
        }

        // Permanent quota/billing/auth errors stop immediately (never loop) while preserving any already-validated batches
        if (isPermanentQuotaFailure(effectiveErr)) {
          permanentStopError = effectiveErr;
          if (collected.length > 0) {
            break;
          }
          const stopErr = new Error(effectiveErr.message);
          stopErr.code = effectiveErr.code;
          stopErr.retryable = false;
          stopErr.sessionId = sessionId;
          throw stopErr;
        }

        consecutiveEmptyBatches += 1;
        // After repeated consecutive batch failures (e.g. persistent quota exhaustion), surface partial set or throw with resume handle
        if (consecutiveEmptyBatches >= 3) {
          if (collected.length > 0) {
            break;
          }
          const wrapped = new Error(effectiveErr.message || 'Groq AI batch generation failed.');
          wrapped.code = effectiveErr.code || 'BATCH_FAILED';
          wrapped.sessionId = sessionId;
          throw wrapped;
        }
        continue;
      }
    }

    activeModel = batchRes.model || activeModel;

    // Cross-batch local duplicate filtering BEFORE verification
    const freshCandidates = [];
    for (const q of batchRes.questions || []) {
      if (!ALLOWED_AI_TYPES.includes(q.type)) continue;
      const sig = q.factSignature || normalizeForCompare(q.question);
      if (seenSignatures.has(sig)) continue;
      const tokens = questionFingerprintTokens(q);
      if (seenTokenSets.some((existing) => jaccardSimilarity(existing, tokens) > 0.72)) continue;

      seenSignatures.add(sig);
      seenTokenSets.push(tokens);
      avoidQuestions.push(q.question);
      freshCandidates.push({
        ...q,
        pdfId: pdfId || q.pdfId || null,
      });
    }

    let verifiedBatch = freshCandidates;

    if (verifyAnswers && freshCandidates.length > 0) {
      emitProgress({
        phase: 'verifying',
        batchNumber,
        currentChunk: chunkIdx + 1,
        validCount: collected.length,
        message: `Verifying ${freshCandidates.length} candidate question(s) from Batch #${batchNumber} against PDF evidence...`,
      });

      try {
        const citedPages = new Set(freshCandidates.map((q) => q.sourcePage));
        const chunkPageSet = new Set(chunkPages.map((p) => p.pageNumber));
        const verifyPages = pages.filter((p) => citedPages.has(p.pageNumber) || chunkPageSet.has(p.pageNumber));

        const verifyRes = await postWithRetry(
          {
            action: 'verify',
            questions: freshCandidates,
            pages: verifyPages.length > 0 ? verifyPages : chunkPages,
            difficulty,
            model: activeModel || model,
          },
          retryOpts
        );

        verifiedBatch = verifyRes.verified || [];
        discardedByVerification += verifyRes.discardedCount || 0;
      } catch (verifyErr) {
        // Strict rule: do NOT treat generated answers as verified merely because verification API failed
        verifiedBatch = [];
        lastTransientError = verifyErr;
        if (isPermanentQuotaFailure(verifyErr)) {
          permanentStopError = verifyErr;
          if (collected.length > 0) break;
          const stopErr = new Error(verifyErr.message);
          stopErr.code = verifyErr.code;
          stopErr.retryable = false;
          stopErr.sessionId = sessionId;
          throw stopErr;
        }
      }
    }

    if (verifiedBatch.length > 0) {
      const needed = questionCount - collected.length;
      const toKeep = verifiedBatch.slice(0, needed);
      collected.push(...toKeep);
      consecutiveEmptyBatches = 0;

      // Persist valid batch immediately
      try {
        await saveGenerationSession({
          id: sessionId,
          pdfId,
          pdfName,
          requestedCount: questionCount,
          questionTypes: filteredTypes,
          difficulty,
          status: collected.length >= questionCount ? 'completed' : 'generating',
          analyzedChunksDone: allChunks.length,
          totalAnalysisChunks: allChunks.length,
          analyzedPages: Array.from(analyzedPageSet),
          knowledgeSections,
          knowledgeFacts,
          collectedQuestions: collected,
          batchNumber,
          discardedByVerification,
          model: activeModel,
        });
      } catch {
        // Non-fatal
      }
    } else {
      consecutiveEmptyBatches += 1;
    }

    // Stop cleanly if we have exhausted every chunk window multiple full passes with zero new valid questions
    const exhaustionLimit = Math.max(3, Math.min(6, allChunks.length + 1));
    if (consecutiveEmptyBatches >= exhaustionLimit) {
      break;
    }
  }

  const finalQuestions = collected.slice(0, questionCount).map((q, idx) => ({
    ...q,
    id: q.id || `ai_q_${idx + 1}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    number: idx + 1,
  }));

  const isPartial = finalQuestions.length < questionCount;
  let shortfallReason = null;

  if (isPartial) {
    if (permanentStopError) {
      shortfallReason = `${permanentStopError.message} (${finalQuestions.length}/${questionCount} validated questions saved and resumable.)`;
    } else if (lastTransientError && consecutiveEmptyBatches >= 3) {
      shortfallReason = `Generation paused at ${finalQuestions.length}/${questionCount} validated questions due to upstream API limits (${lastTransientError.message}). Your validated progress is saved and can be resumed.`;
    } else {
      shortfallReason = `The uploaded PDF (${coverageManifest.analyzedPagesCount} analyzed pages, ${knowledgeFacts.length} indexed study facts) did not contain enough distinct non-overlapping material for ${questionCount} validated "${difficulty}" questions without duplicating or lowering quality.`;
    }
  }

  if (!isPartial) {
    try {
      await deleteGenerationSession(sessionId);
    } catch {
      // Non-fatal cleanup
    }
  } else {
    try {
      await saveGenerationSession({
        id: sessionId,
        pdfId,
        pdfName,
        requestedCount: questionCount,
        questionTypes: filteredTypes,
        difficulty,
        status: 'partial',
        shortfallReason,
        analyzedChunksDone: allChunks.length,
        totalAnalysisChunks: allChunks.length,
        analyzedPages: Array.from(analyzedPageSet),
        knowledgeSections,
        knowledgeFacts,
        collectedQuestions: finalQuestions,
        batchNumber,
        discardedByVerification,
        model: activeModel,
      });
    } catch {
      // Non-fatal
    }
  }

  emitProgress({
    phase: isPartial ? 'partial' : 'completed',
    batchNumber,
    currentChunk: allChunks.length,
    validCount: finalQuestions.length,
    message: isPartial
      ? `Validated ${finalQuestions.length} of ${questionCount} requested questions.`
      : `Completed: all ${finalQuestions.length} requested questions validated.`,
  });

  const warnings = [];
  if (coverageManifest.failedPagesCount > 0) {
    warnings.push(
      `Page coverage notice: ${coverageManifest.failedPagesCount} page(s) (Pages ${coverageManifest.failedPages.join(', ')}) failed extraction or OCR and could not be analyzed.`
    );
  }
  if (discardedByVerification > 0) {
    warnings.push(
      `${discardedByVerification} candidate question(s) were rejected during independent verification to protect answer accuracy.`
    );
  }
  if (isPartial && shortfallReason) {
    warnings.push(shortfallReason);
  }

  return {
    sessionId,
    questions: finalQuestions,
    requestedCount: questionCount,
    generatedCount: finalQuestions.length,
    isPartial,
    shortfallReason,
    model: activeModel,
    warnings,
    chunksProcessed: allChunks.length,
    totalChunks: allChunks.length,
    knowledgeFactsCount: knowledgeFacts.length,
    knowledgeSectionsCount: knowledgeSections.length,
    coverageManifest,
    discardedByVerification,
    batchesRun: batchNumber,
  };
  } finally {
    activeGenerationKeys.delete(concurrencyKey);
  }
}
