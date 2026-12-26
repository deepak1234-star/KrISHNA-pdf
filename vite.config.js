import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

/**
 * Local-dev middleware so `/api/health`, `/api/generate-quiz`, and `/api/extract-visual`
 * run server-side during `vite dev` without exposing GROQ_API_KEY to the browser bundle.
 */
function localVercelApiPlugin() {
  return {
    name: 'local-vercel-api-middleware',
    configureServer(server) {
      const env = loadEnv('development', process.cwd(), '');
      if (env.GROQ_API_KEY && !process.env.GROQ_API_KEY) {
        process.env.GROQ_API_KEY = env.GROQ_API_KEY;
      }
      if (env.GROQ_MODEL && !process.env.GROQ_MODEL) {
        process.env.GROQ_MODEL = env.GROQ_MODEL;
      }
      if (env.GROQ_VISION_MODEL && !process.env.GROQ_VISION_MODEL) {
        process.env.GROQ_VISION_MODEL = env.GROQ_VISION_MODEL;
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
  build: {
    rolldownOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/pdfjs-dist')) return 'vendor-pdfjs';
          if (id.includes('node_modules/react-dom') || id.includes('node_modules/react/')) {
            return 'vendor-react';
          }
          if (id.includes('node_modules/lucide-react')) return 'vendor-icons';
        },
      },
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
  },
});
