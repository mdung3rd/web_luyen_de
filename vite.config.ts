import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { handleAiRequest } from './netlify/functions/ai';
import {
  handleQuizzesRequest,
  type BlobStoreLike,
} from './netlify/functions/quizzes';
import type { AiRequestBody, QuizSet } from './src/types/ai';

function localNetlifyProxyPlugin(envVars: Record<string, string>): Plugin {
  const localQuizzes = new Map<string, QuizSet>();
  const localStore: BlobStoreLike = {
    getJson: async (key) => localQuizzes.get(key) ?? null,
    setJson: async (key, value) => {
      localQuizzes.set(key, value);
    },
  };

  return {
    name: 'local-netlify-proxy',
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

      server.middlewares.use('/api/quizzes', async (req, res, next) => {
        const method = req.method || 'GET';
        if (method === 'OPTIONS') {
          res.statusCode = 204;
          res.end();
          return;
        }
        if (method !== 'GET' && method !== 'POST') {
          next();
          return;
        }

        const chunks: Buffer[] = [];
        req.on('data', (chunk: Buffer) => chunks.push(chunk));
        req.on('end', async () => {
          try {
            const rawBody =
              method === 'POST' ? Buffer.concat(chunks).toString('utf8') : null;
            const fullUrl = `/api/quizzes${req.url || ''}`;
            const result = await handleQuizzesRequest(
              method,
              fullUrl,
              rawBody,
              localStore,
            );
            res.statusCode = result.status;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify(result.data));
          } catch (error) {
            res.statusCode = 500;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(
              JSON.stringify({
                ok: false,
                error:
                  error instanceof Error
                    ? error.message
                    : 'Lỗi xử lý kho đề chia sẻ cục bộ.',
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
    plugins: [react(), tailwindcss(), localNetlifyProxyPlugin(envVars)],
    build: {
      chunkSizeWarningLimit: 1200,
    },
  };
});
