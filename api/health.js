import { getGeminiConfig } from '../server/geminiService.js';

export async function GET() {
  const cfg = getGeminiConfig();
  return Response.json({
    ok: true,
    aiConfigured: cfg.configured,
    model: cfg.model,
  });
}
