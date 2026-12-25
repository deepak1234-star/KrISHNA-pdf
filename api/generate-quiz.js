import { metric } from '@vercel/functions';
import {
  analyzeChunkWithGemini,
  generateChunkWithGemini,
  verifyQuestionsWithGemini,
} from '../server/geminiService.js';
import { ALLOWED_QUESTION_TYPES } from '../server/questionValidator.js';

export async function POST(request) {
  const startedAt = performance.now();
  let outcome = 'success';
  let action = 'generate_chunk';

  try {
    let body;
    try {
      body = await request.json();
    } catch {
      outcome = 'bad_request';
      return Response.json(
        { ok: false, code: 'INVALID_JSON', message: 'Request body must be valid JSON.' },
        { status: 400 }
      );
    }

    if (body?.action === 'verify') {
      action = 'verify';
    } else if (body?.action === 'analyze_chunk') {
      action = 'analyze_chunk';
    } else {
      action = 'generate_chunk';
    }
    const pages = Array.isArray(body?.pages) ? body.pages : [];

    if (pages.length === 0) {
      outcome = 'bad_request';
      return Response.json(
        { ok: false, code: 'MISSING_PAGES', message: 'PDF pages text is required.' },
        { status: 400 }
      );
    }

    if (action === 'analyze_chunk') {
      const result = await analyzeChunkWithGemini({
        pages,
        chunkIndex: Number.parseInt(body?.chunkIndex, 10) || 1,
        totalChunks: Number.parseInt(body?.totalChunks, 10) || 1,
        model: body?.model,
      });

      metric('quiz.ai_analyze', result.facts.length, {
        outcome: 'success',
        model: result.model,
      });

      return Response.json({ ok: true, ...result });
    }

    if (action === 'verify') {
      const questions = Array.isArray(body?.questions) ? body.questions : [];
      const targetDifficulty = ['easy', 'medium', 'hard', 'very_hard'].includes(body?.difficulty)
        ? body.difficulty
        : null;
      const result = await verifyQuestionsWithGemini({
        questions,
        pages,
        targetDifficulty,
        model: body?.model,
      });

      metric('quiz.ai_verify', result.verified.length, {
        outcome: 'success',
        model: result.model,
      });

      return Response.json({ ok: true, ...result });
    }

    const parsedCount = Number.parseInt(body?.questionCount, 10);
    const questionCount = Number.isInteger(parsedCount) && parsedCount > 0 ? parsedCount : 5;
    const requestedTypes = Array.isArray(body?.questionTypes) ? body.questionTypes : ALLOWED_QUESTION_TYPES;
    const questionTypes = requestedTypes.filter((t) => ALLOWED_QUESTION_TYPES.includes(t));

    if (questionTypes.length === 0) {
      outcome = 'bad_request';
      return Response.json(
        {
          ok: false,
          code: 'INVALID_TYPES',
          message: 'Only mcq, match, and true_false question types are supported.',
        },
        { status: 400 }
      );
    }

    const difficulty = ['easy', 'medium', 'hard', 'very_hard'].includes(body?.difficulty)
      ? body.difficulty
      : 'medium';

    const parsedBatchNum = Number.parseInt(body?.batchNumber, 10);
    const result = await generateChunkWithGemini({
      pages,
      pdfId: body?.pdfId || null,
      questionCount,
      questionTypes,
      difficulty,
      excludeQuestions: Array.isArray(body?.excludeQuestions) ? body.excludeQuestions : [],
      excludeSignatures: Array.isArray(body?.excludeSignatures) ? body.excludeSignatures : [],
      knowledgeFacts: Array.isArray(body?.knowledgeFacts) ? body.knowledgeFacts : [],
      batchNumber: Number.isInteger(parsedBatchNum) && parsedBatchNum > 0 ? parsedBatchNum : 1,
      model: body?.model,
    });

    metric('quiz.ai_generate', result.questions.length, {
      outcome: 'success',
      model: result.model,
      difficulty,
    });

    return Response.json({ ok: true, ...result });
  } catch (err) {
    outcome = 'error';
    const safeMsg = String(err?.message || 'Internal error generating AI quiz.').replace(
      /AQ\.[A-Za-z0-9._-]+|AIza[A-Za-z0-9_-]{10,}/g,
      '[REDACTED]'
    );
    console.error(`[api/generate-quiz:${action}]`, err?.code || 'ERR', safeMsg);

    const status = err?.status && err.status >= 400 && err.status < 600 ? err.status : 500;
    return Response.json(
      {
        ok: false,
        code: err?.code || 'SERVER_ERROR',
        retryable: typeof err?.retryable === 'boolean' ? err.retryable : status >= 500 || status === 429,
        retryAfterMs: err?.retryAfterMs ?? null,
        message: safeMsg,
      },
      { status }
    );
  } finally {
    metric('quiz.ai_duration_ms', Math.round(performance.now() - startedAt), {
      outcome,
      action,
    });
  }
}
