import { metric } from '@vercel/functions';
import { extractVisualPageWithGemini } from '../server/geminiService.js';

export async function POST(request) {
  const startedAt = performance.now();
  let outcome = 'success';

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

    const pageNumber = Number.parseInt(body?.pageNumber, 10) || 1;
    const imageBase64 = body?.imageBase64;
    const mimeType = body?.mimeType || 'image/png';

    const result = await extractVisualPageWithGemini({
      pageNumber,
      imageBase64,
      mimeType,
      model: body?.model,
    });

    metric('pdf.ai_visual_extract', 1, { outcome: 'success', model: result.model });
    return Response.json({ ok: true, ...result });
  } catch (err) {
    outcome = 'error';
    const safeMsg = String(err?.message || 'Failed to extract visual PDF page.').replace(
      /AQ\.[A-Za-z0-9._-]+|AIza[A-Za-z0-9_-]{10,}/g,
      '[REDACTED]'
    );
    console.error('[api/extract-visual]', err?.code || 'ERR', safeMsg);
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
    metric('pdf.ai_visual_duration_ms', Math.round(performance.now() - startedAt), { outcome });
  }
}
