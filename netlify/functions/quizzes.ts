import { getStore } from '@netlify/blobs';
import type { Context } from '@netlify/functions';
import type { QuizSet } from '../../src/types/ai';

export interface BlobStoreLike {
  getJson: (key: string) => Promise<QuizSet | null>;
  setJson: (key: string, value: QuizSet) => Promise<void>;
}

const SHARE_ID_PATTERN = /^[a-zA-Z0-9_-]{4,32}$/;

export async function handleQuizzesRequest(
  method: string,
  urlString: string,
  rawBody: string | null,
  store: BlobStoreLike,
): Promise<{ status: number; data: unknown }> {
  if (method === 'GET') {
    const id = new URL(urlString, 'http://localhost').searchParams.get('id');

    if (!id || !SHARE_ID_PATTERN.test(id)) {
      return {
        status: 404,
        data: {
          ok: false,
          error: 'Không tìm thấy bộ đề này hoặc đường dẫn không hợp lệ.',
        },
      };
    }

    const quiz = await store.getJson(id);
    if (!quiz) {
      return {
        status: 404,
        data: {
          ok: false,
          error: 'Không tìm thấy bộ đề này hoặc đường dẫn không hợp lệ.',
        },
      };
    }

    return { status: 200, data: { ok: true, quiz } };
  }

  if (method === 'POST') {
    let quiz: QuizSet | undefined;

    try {
      const body = JSON.parse(rawBody ?? '') as { quiz?: QuizSet };
      quiz = body?.quiz;
    } catch {
      return {
        status: 400,
        data: { ok: false, error: 'Dữ liệu gửi lên không hợp lệ.' },
      };
    }

    if (
      !quiz ||
      typeof quiz.title !== 'string' ||
      !Array.isArray(quiz.questions) ||
      quiz.questions.length === 0 ||
      quiz.questions.length > 120
    ) {
      return {
        status: 400,
        data: { ok: false, error: 'Bộ đề không hợp lệ để chia sẻ.' },
      };
    }

    const shareId =
      typeof quiz.shareId === 'string' && SHARE_ID_PATTERN.test(quiz.shareId)
        ? quiz.shareId
        : crypto.randomUUID().replace(/-/g, '').slice(0, 10);

    const usedImageIds = new Set(
      quiz.questions
        .map((q) => q.imageId)
        .filter((id): id is string => typeof id === 'string' && id.length > 0),
    );
    const filteredAssets =
      quiz.assets && usedImageIds.size > 0
        ? Object.fromEntries(
            Object.entries(quiz.assets).filter(([id]) => usedImageIds.has(id)),
          )
        : undefined;

    const sanitized: QuizSet = {
      ...quiz,
      shareId,
      ...(filteredAssets && Object.keys(filteredAssets).length > 0
        ? { assets: filteredAssets }
        : { assets: undefined }),
      tokenUsage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
    };

    await store.setJson(shareId, sanitized);
    return { status: 200, data: { ok: true, shareId } };
  }

  return {
    status: 405,
    data: { ok: false, error: 'Phương thức không được hỗ trợ.' },
  };
}

export default async function handler(
  req: Request,
  _context: Context,
): Promise<Response> {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204 });
  }

  try {
    const blobStore = getStore('shared-quizzes');
    const store: BlobStoreLike = {
      getJson: async (key) => (await blobStore.get(key, { type: 'json' })) as QuizSet | null,
      setJson: async (key, value) => {
        await blobStore.setJSON(key, value);
      },
    };

    const rawBody = req.method === 'POST' ? await req.text() : null;
    const result = await handleQuizzesRequest(req.method, req.url, rawBody, store);
    return Response.json(result.data, { status: result.status });
  } catch (err) {
    return Response.json(
      {
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : 'Không thể lưu hoặc tải bộ đề chia sẻ.',
      },
      { status: 500 },
    );
  }
}
