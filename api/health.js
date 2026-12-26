import { getGroqConfig } from '../server/groqService.js';

export async function GET() {
  const cfg = getGroqConfig();
  return Response.json({
    ok: true,
    provider: 'groq',
    aiConfigured: cfg.configured,
    model: cfg.model,
    visionModel: cfg.visionModel,
  });
}
