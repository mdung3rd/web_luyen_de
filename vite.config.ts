import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { handleAiRequest } from './netlify/functions/ai';
import type { AiRequestBody } from './src/types/ai';

function localAiProxyPlugin(envVars: Record<string, string>): Plugin {
  return {
    name: 'local-netlify-ai-proxy',
    configureServer(server) {
      server.middlewares.use('/api/ai', async (req, res, next) => {
        if (req.method !== 'POST') {
          if (req.method === 'OPTIONS') {
            res.statusCode = 204;
            res.end();
            return;
          }
          next();
          return;
        }

        const chunks: Buffer[] = [];
        req.on('data', (chunk: Buffer) => chunks.push(chunk));
        req.on('end', async () => {
          try {
            const raw = Buffer.concat(chunks).toString('utf8');
            const body = JSON.parse(raw) as AiRequestBody;
            const mergedEnv = { ...process.env, ...envVars };
            const result = await handleAiRequest(body, mergedEnv);
            res.statusCode = result.status;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify(result.data));
          } catch (error) {
            res.statusCode = 400;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(
              JSON.stringify({
                ok: false,
                error:
                  error instanceof Error
                    ? error.message
                    : 'Không thể đọc dữ liệu yêu cầu.',
              }),
            );
          }
        });
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const envVars = loadEnv(mode, process.cwd(), '');
  return {
    plugins: [react(), tailwindcss(), localAiProxyPlugin(envVars)],
    build: {
      chunkSizeWarningLimit: 1200,
    },
  };
});
