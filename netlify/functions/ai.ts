import type { Context } from '@netlify/functions';
import type {
  AiErrorResponse,
  AiGeneratePayload,
  AiGenerateResponse,
  AiOcrPayload,
  AiOcrResponse,
  AiRequestBody,
  AiTestResponse,
} from '../../src/types/ai';
import {
  buildOcrPrompt,
  buildQuizSystemPrompt,
  buildQuizUserPrompt,
  computeBatchMaxTokens,
  parseQuizBatchResponse,
} from './lib/prompts';
import {
  callProviderChat,
  ProviderHttpError,
  resolveProviderConfig,
} from './lib/providers';

type AiHandlerSuccess = AiTestResponse | AiOcrResponse | AiGenerateResponse;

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
          data: { ok: false, error: 'Thiếu dữ liệu ảnh để nhận dạng.' },
        };
      }

      const res = await callProviderChat(config, {
        userText: buildOcrPrompt(),
        imageDataUrl: payload.imageDataUrl,
        maxTokens: 2400,
        temperature: 0,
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
      });

      const parsed = parseQuizBatchResponse(
        res.text,
        `b${Date.now().toString(36)}`,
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

    return {
      status: 400,
      data: { ok: false, error: 'Hành động không hợp lệ.' },
    };
  } catch (err) {
    const status = err instanceof ProviderHttpError ? err.status : 500;
    const message =
      err instanceof Error ? err.message : 'Lỗi máy chủ khi xử lý yêu cầu AI.';
    return {
      status: status >= 400 && status < 600 ? status : 500,
      data: { ok: false, error: message, status },
    };
  }
}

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
      { ok: false, error: 'Dữ liệu JSON gửi lên không hợp lệ.' } satisfies AiErrorResponse,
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

  const result = await handleAiRequest(body, mergedEnv);
  return Response.json(result.data, { status: result.status });
}
