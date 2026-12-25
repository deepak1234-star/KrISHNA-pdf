import { jaccardSimilarity, normalizeForCompare, tokenizeContent } from '../engine/textAnalysis.js';

export const ALLOWED_AI_TYPES = ['mcq', 'match', 'true_false'];

/**
 * Fetch server-side Gemini availability & configured model (never exposes API key).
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
 * Split extracted PDF pages into manageable chunks preserving page numbers and paragraph boundaries.
 */
export function buildPageChunks(pages, maxCharsPerChunk = 9500) {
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
      // Split unusually dense single page along paragraph boundaries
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
      currentPages = [];
      currentChars = 0;
    }

    currentPages.push({ pageNumber: page.pageNumber, text });
    currentChars += text.length;
  }

  if (currentPages.length > 0) {
    chunks.push(currentPages);
  }

  return chunks;
}

function selectBalancedChunks(allChunks, maxChunks = 6) {
  if (allChunks.length <= maxChunks) return allChunks;
  const selected = [];
  for (let i = 0; i < maxChunks; i++) {
    const idx = Math.floor((i * (allChunks.length - 1)) / (maxChunks - 1));
    selected.push(allChunks[idx]);
  }
  return selected;
}

async function postApiWithTimeout(payload, timeoutMs = 55000) {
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
      throw err;
    }
    return data;
  } catch (err) {
    if (err?.name === 'AbortError') {
      const timeoutErr = new Error('Request timed out while waiting for Gemini AI.');
      timeoutErr.code = 'TIMEOUT';
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Orchestrate chunked Gemini quiz generation + cross-chunk deduplication + independent verification.
 */
export async function generateAiQuizFromPages(pages, options = {}, onProgress = null) {
  const {
    pdfId = null,
    questionCount = 10,
    questionTypes = ALLOWED_AI_TYPES,
    difficulty = 'medium',
    verifyAnswers = true,
    excludeQuestions = [],
    excludeSignatures = [],
    model = undefined,
  } = options;

  const filteredTypes = (questionTypes || []).filter((t) => ALLOWED_AI_TYPES.includes(t));
  if (filteredTypes.length === 0) {
    throw new Error('Select at least one supported question type (MCQ, Match the Following, or True/False).');
  }

  const allChunks = buildPageChunks(pages);
  if (allChunks.length === 0) {
    return {
      questions: [],
      warnings: ['No extractable text found in this PDF.'],
      model: model || null,
    };
  }

  // Process all chunks needed up to questionCount (cover entire PDF when high counts are requested)
  const maxChunksForRequest = questionCount > 30 ? allChunks.length : Math.min(allChunks.length, 8);
  const chunksToProcess = selectBalancedChunks(allChunks, maxChunksForRequest);
  const totalChunks = chunksToProcess.length;

  let collected = [];
  const seenSignatures = new Set(excludeSignatures);
  const seenTokenSets = [];
  const avoidQuestions = [...excludeQuestions];
  let activeModel = model || null;
  let discardedByVerification = 0;

  for (let i = 0; i < totalChunks; i++) {
    const chunkPages = chunksToProcess[i];
    const remainingNeeded = questionCount - collected.length;
    if (remainingNeeded <= 0) break;

    const remainingChunks = totalChunks - i;
    const targetForChunk = Math.min(
      15,
      Math.max(2, Math.ceil(remainingNeeded / remainingChunks) + (verifyAnswers ? 1 : 0))
    );

    const pageStart = chunkPages[0].pageNumber;
    const pageEnd = chunkPages[chunkPages.length - 1].pageNumber;
    const pageRangeLabel = pageStart === pageEnd ? `Page ${pageStart}` : `Pages ${pageStart}–${pageEnd}`;

    if (typeof onProgress === 'function') {
      onProgress({
        phase: 'generating',
        currentChunk: i + 1,
        totalChunks,
        generatedSoFar: collected.length,
        message: `Analyzing section ${i + 1} of ${totalChunks} (${pageRangeLabel}) with Gemini AI...`,
      });
    }

    const res = await postApiWithTimeout({
      action: 'generate_chunk',
      pages: chunkPages,
      pdfId,
      questionCount: targetForChunk,
      questionTypes: filteredTypes,
      difficulty,
      excludeQuestions: avoidQuestions,
      excludeSignatures: Array.from(seenSignatures),
      model,
    });

    activeModel = res.model || activeModel;

    for (const q of res.questions || []) {
      if (!ALLOWED_AI_TYPES.includes(q.type)) continue;
      const sig = q.factSignature || normalizeForCompare(q.question);
      if (seenSignatures.has(sig)) continue;
      const tokens = tokenizeContent(q.question);
      if (seenTokenSets.some((existing) => jaccardSimilarity(existing, tokens) > 0.62)) continue;

      seenSignatures.add(sig);
      seenTokenSets.push(tokens);
      avoidQuestions.push(q.question);
      collected.push({
        ...q,
        pdfId: pdfId || q.pdfId || null,
      });
    }
  }

  // Cap slightly above target before verification if we over-fetched for buffer
  let candidates = collected.slice(0, Math.min(collected.length, questionCount + 2));

  // Independent answer verification pass
  if (verifyAnswers && candidates.length > 0) {
    if (typeof onProgress === 'function') {
      onProgress({
        phase: 'verifying',
        currentChunk: totalChunks,
        totalChunks,
        generatedSoFar: candidates.length,
        message: `Independently verifying ${candidates.length} generated answer(s) against PDF source text...`,
      });
    }

    try {
      const citedPages = new Set(candidates.map((q) => q.sourcePage));
      // Include cited pages plus surrounding processed chunk pages so cross-page synthesis verifies accurately
      const processedPageSet = new Set(
        chunksToProcess.flat().map((p) => p.pageNumber)
      );
      const relevantPages = pages.filter(
        (p) => citedPages.has(p.pageNumber) || processedPageSet.has(p.pageNumber)
      );
      const verifyRes = await postApiWithTimeout({
        action: 'verify',
        questions: candidates,
        pages: relevantPages.length > 0 ? relevantPages : pages.slice(0, 6),
        difficulty,
        model: activeModel || model,
      });

      candidates = verifyRes.verified || [];
      discardedByVerification = verifyRes.discardedCount || 0;
    } catch (verifyErr) {
      // Do not silently claim verified if verification request failed
      candidates = candidates.map((q) => ({
        ...q,
        verifiedByAI: false,
        verificationNote: `Independent verification skipped (${verifyErr.message})`,
      }));
    }
  }

  const finalQuestions = candidates.slice(0, questionCount).map((q, idx) => ({
    ...q,
    id: `ai_q_${idx + 1}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    number: idx + 1,
  }));

  const warnings = [];
  if (allChunks.length > chunksToProcess.length) {
    warnings.push(
      `Large PDF (${allChunks.length} sections): sampled ${chunksToProcess.length} representative sections across the document to respect API rate limits.`
    );
  }
  if (discardedByVerification > 0) {
    warnings.push(
      `${discardedByVerification} candidate question(s) were filtered out during independent answer verification.`
    );
  }
  if (finalQuestions.length < questionCount) {
    warnings.push(
      `Generated ${finalQuestions.length} verified high-quality question(s) out of ${questionCount} requested.`
    );
  }

  return {
    questions: finalQuestions,
    model: activeModel,
    warnings,
    chunksProcessed: totalChunks,
    totalChunks: allChunks.length,
    discardedByVerification,
  };
}
