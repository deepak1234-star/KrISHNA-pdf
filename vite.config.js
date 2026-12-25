import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

/**
 * Local-dev middleware so `/api/health` and `/api/generate-quiz` run server-side
 * during `vite dev` without exposing GEMINI_API_KEY to the browser bundle.
 */
function localVercelApiPlugin() {
  return {
    name: 'local-vercel-api-middleware',
    configureServer(server) {
      const env = loadEnv('development', process.cwd(), '');
      if (env.GEMINI_API_KEY && !process.env.GEMINI_API_KEY) {
        process.env.GEMINI_API_KEY = env.GEMINI_API_KEY;
      }
      if (env.GEMINI_MODEL && !process.env.GEMINI_MODEL) {
        process.env.GEMINI_MODEL = env.GEMINI_MODEL;
      }

      server.middlewares.use(async (req, res, next) => {
        const urlPath = (req.url || '').split('?')[0];
        if (
          urlPath !== '/api/health' &&
          urlPath !== '/api/generate-quiz' &&
          urlPath !== '/api/extract-visual'
        ) {
          next();
          return;
        }

        try {
          let rawBody = '';
          if (req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH') {
            rawBody = await new Promise((resolve, reject) => {
              let data = '';
              req.on('data', (chunk) => {
                data += chunk;
              });
              req.on('end', () => resolve(data));
              req.on('error', reject);
            });
          }

          const webReq = new Request(`http://localhost${req.url}`, {
            method: req.method,
            headers: req.headers,
            body: rawBody ? rawBody : undefined,
          });

          const mod =
            urlPath === '/api/health'
              ? await import('./api/health.js')
              : urlPath === '/api/extract-visual'
              ? await import('./api/extract-visual.js')
              : await import('./api/generate-quiz.js');

          const handler = mod[req.method] || mod.GET || mod.POST;
          if (!handler) {
            res.statusCode = 405;
            res.end(JSON.stringify({ ok: false, message: 'Method not allowed' }));
            return;
          }

          const webRes = await handler(webReq);
          res.statusCode = webRes.status;
          webRes.headers.forEach((value, key) => res.setHeader(key, value));
          const text = await webRes.text();
          res.end(text);
        } catch (err) {
          console.error('Local API dev middleware error:', err);
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ ok: false, message: 'Local API execution failed.' }));
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), localVercelApiPlugin()],
  test: {
    environment: 'jsdom',
    globals: true,
  },
});
