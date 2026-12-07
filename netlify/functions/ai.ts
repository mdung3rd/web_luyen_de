import type { Context } from '@netlify/functions';
import type {
  AiErrorResponse,
  AiGeneratePayload,
  AiGenerateResponse,
  AiOcrPayload,
  AiOcrResponse,
  AiRequestBody,
  AiScopePayload,
  AiScopeResponse,
  AiTestResponse,
} from '../../src/types/ai';
import {
  buildOcrPrompt,
  buildQuizSystemPrompt,
  buildQuizUserPrompt,
  buildScopePrompt,
  computeBatchMaxTokens,
  parseQuizBatchResponse,
  parseScopeResponse,
} from './lib/prompts';
import {
  callProviderChat,
  ProviderHttpError,
  resolveProviderConfig,
} from './lib/providers';

type AiHandlerSuccess =
  | AiTestResponse
  | AiOcrResponse
  | AiGenerateResponse
  | AiScopeResponse;

export async function handleAiRequest(
  body: AiRequestBody,
  env: Record<string, string | undefined> = process.env,
): Promise<{ status: number; data: AiHandlerSuccess | AiErrorResponse }> {
  try {
    const config = resolveProviderConfig(body.providerConfig, env);

    if (body.action === 'test') {
      const res = await callProviderChat(config, {
        userText: 'Reply with JSON: {"ok":true}',
        maxTokens: 32,
        temperature: 0,
        jsonMode: true,
      });
      return {
        status: 200,
        data: {
          ok: true,
          message: `Kết nối thành công tới ${config.provider} (${res.model})`,
          usage: res.usage,
          model: res.model,
          provider: config.provider,
        },
      };
    }

    if (body.action === 'ocr') {
      const payload = body.payload as AiOcrPayload | undefined;
      if (!payload?.imageDataUrl) {
        return {
          status: 400,
          data: { ok: false, error: 'Thiếu dữ liệu ảnh để đọc nội dung.' },
        };
      }

      const res = await callProviderChat(config, {
        userText: buildOcrPrompt(),
        imageDataUrl: payload.imageDataUrl,
        maxTokens: 1050,
        temperature: 0,
        stream: true,
      });

      return {
        status: 200,
        data: {
          ok: true,
          text: res.text.trim(),
          usage: res.usage,
          model: res.model,
        },
      };
    }

    if (body.action === 'generate') {
      const payload = body.payload as AiGeneratePayload | undefined;
      if (!payload?.chunkText?.trim()) {
        return {
          status: 400,
          data: { ok: false, error: 'Thiếu nội dung tài liệu để tạo câu hỏi.' },
        };
      }

      const safeCount = Math.min(20, Math.max(1, Math.floor(payload.count || 10)));
      const normalizedPayload: AiGeneratePayload = {
        ...payload,
        count: safeCount,
      };

      const res = await callProviderChat(config, {
        system: buildQuizSystemPrompt(normalizedPayload.language),
        userText: buildQuizUserPrompt(normalizedPayload),
        maxTokens: computeBatchMaxTokens(safeCount),
        temperature: 0.2,
        jsonMode: true,
        stream: true,
      });

      const validImageIds = normalizedPayload.availableImages?.length
        ? new Set(normalizedPayload.availableImages.map((img) => img.id))
        : undefined;

      const parsed = parseQuizBatchResponse(
        res.text,
        `b${Date.now().toString(36)}`,
        validImageIds,
      );

      return {
        status: 200,
        data: {
          ok: true,
          questions: parsed.questions,
          insufficient: parsed.insufficient,
          usage: res.usage,
          model: res.model,
        },
      };
    }

    if (body.action === 'scope') {
      const payload = body.payload as AiScopePayload | undefined;
      if (!payload?.outline?.length || !payload?.instruction?.trim()) {
        return {
          status: 400,
          data: { ok: false, error: 'Thiếu mục lục hoặc yêu cầu phạm vi.' },
        };
      }

      const { system, user } = buildScopePrompt(payload);
      const res = await callProviderChat(config, {
        system,
        userText: user,
        maxTokens: 256,
        temperature: 0,
        jsonMode: true,
      });

      const includeIds = parseScopeResponse(
        res.text,
        payload.outline.map((item) => item.id),
      );

      return {
        status: 200,
        data: {
          ok: true,
          includeIds,
          usage: res.usage,
          model: res.model,
        },
      };
    }

    return {
      status: 400,
      data: { ok: false, error: 'Yêu cầu không hợp lệ.' },
    };
  } catch (err) {
    const status = err instanceof ProviderHttpError ? err.status : 500;
    const message =
      err instanceof Error ? err.message : 'Lỗi máy chủ khi xử lý yêu cầu.';
    return {
      status: status >= 400 && status < 600 ? status : 500,
      data: { ok: false, error: message, status },
    };
  }
}

const encoder = new TextEncoder();

export default async function handler(req: Request, _context: Context): Promise<Response> {
  if (req.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      },
    });
  }

  if (req.method !== 'POST') {
    return Response.json(
      { ok: false, error: 'Chỉ hỗ trợ phương thức POST.' } satisfies AiErrorResponse,
      { status: 405 },
    );
  }

  let body: AiRequestBody;
  try {
    body = (await req.json()) as AiRequestBody;
  } catch {
    return Response.json(
      { ok: false, error: 'Dữ liệu gửi lên không hợp lệ.' } satisfies AiErrorResponse,
      { status: 400 },
    );
  }

  const netlifyEnv = (
    globalThis as {
      Netlify?: { env?: { toObject?: () => Record<string, string | undefined> } };
    }
  ).Netlify?.env?.toObject?.();

  const mergedEnv: Record<string, string | undefined> = {
    ...process.env,
    ...(netlifyEnv ?? {}),
  };

  // Return an NDJSON ReadableStream so Netlify uses the 60s Streaming execution limit
  // (critical for multi-image Vision reading and dense batches without 10s timeouts).
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const enqueue = (value: unknown) => {
        controller.enqueue(encoder.encode(`${JSON.stringify(value)}\n`));
      };

      enqueue({ type: 'ping' });
      const keepalive = setInterval(() => {
        try {
          enqueue({ type: 'ping' });
        } catch {
          clearInterval(keepalive);
        }
      }, 2500);

      void (async () => {
        let result: { status: number; data: AiHandlerSuccess | AiErrorResponse };
        try {
          result = await handleAiRequest(body, mergedEnv);
        } catch (err) {
          result = {
            status: 500,
            data: {
              ok: false,
              error: err instanceof Error ? err.message : 'Lỗi xử lý hệ thống.',
              status: 500,
            },
          };
        } finally {
          clearInterval(keepalive);
        }

        try {
          enqueue({ type: 'result', status: result.status, data: result.data });
          controller.close();
        } catch {
          // Client disconnected before stream finished.
        }
      })();
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-cache',
    },
  });
}
