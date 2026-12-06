import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  allocateMixedDifficulties,
  estimateTokenCount,
  extractStemSignature,
  normalizeExtractedText,
  planQuizBatches,
  splitIntoSemanticChunks,
  stripRepeatedPdfLines,
} from '../src/lib/textOptimizer';
import {
  buildQuizSystemPrompt,
  buildQuizUserPrompt,
  computeBatchMaxTokens,
  parseQuizBatchResponse,
} from '../netlify/functions/lib/prompts';
import {
  callProviderChat,
  parseDataUrl,
  resolveProviderConfig,
} from '../netlify/functions/lib/providers';
import {
  exportQuizzesJson,
  parseImportedQuizzesJson,
} from '../src/lib/storage';
import { parseAiEndpointResponse } from '../src/lib/quizGenerator';
import { extractShareIdFromLocation } from '../src/lib/shareQuiz';
import {
  handleQuizzesRequest,
  type BlobStoreLike,
} from '../netlify/functions/quizzes';
import type { QuizSet } from '../src/types/ai';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('textOptimizer', () => {
  it('normalizes whitespace, dot leaders, and standalone page numbers', () => {
    const raw = '  Chương 1.... 12 \r\n\r\nTrang 3 / 10\r\n  Nội\t dung   chính  ';
    expect(normalizeExtractedText(raw)).toBe('Chương 1\n\nNội dung chính');
  });

  it('removes repeated PDF header/footer lines across 3+ pages', () => {
    const result = stripRepeatedPdfLines([
      'Giáo trình Giải tích\nPage 1\nNội dung trang một',
      'Giáo trình Giải tích\nPage 2\nNội dung trang hai',
      'Giáo trình Giải tích\nPage 3\nNội dung trang ba',
    ]);

    expect(result).toContain('Nội dung trang một');
    expect(result).toContain('Nội dung trang hai');
    expect(result).toContain('Nội dung trang ba');
    expect(result).not.toContain('Giáo trình Giải tích');
  });

  it('splits text into bounded semantic chunks without dropping text', () => {
    const text = 'Câu một khá ngắn. Câu hai cũng ngắn.\n\nCâu ba ở đoạn sau.';
    const chunks = splitIntoSemanticChunks(text, 220);

    expect(chunks.length).toBeGreaterThanOrEqual(1);
    expect(chunks.join(' ')).toContain('Câu một');
    expect(chunks.join(' ')).toContain('Câu ba');
    expect(estimateTokenCount('12345678')).toBe(3);
  });

  it('allocates mixed difficulties summing to count and covering all 3 tiers when count >= 3', () => {
    for (let count = 1; count <= 100; count += 1) {
      const allocation = allocateMixedDifficulties(count);
      expect(allocation.easy + allocation.medium + allocation.hard).toBe(count);
      if (count >= 3) {
        expect(allocation.easy).toBeGreaterThanOrEqual(1);
        expect(allocation.medium).toBeGreaterThanOrEqual(1);
        expect(allocation.hard).toBeGreaterThanOrEqual(1);
      }
    }
  });

  it('plans batches across 1..100 questions and distributes mixed difficulties evenly', () => {
    const chunks = [
      'Đoạn 1 về lịch sử Việt Nam thời kỳ đầu dựng nước.',
      'Đoạn 2 về cuộc kháng chiến chống quân xâm lược phương Bắc.',
      'Đoạn 3 về triều đại nhà Lý và phát triển văn hóa.',
    ];

    for (const total of [1, 2, 10, 25, 60, 100]) {
      const batches = planQuizBatches(chunks, total, 'mixed', 12);
      expect(batches.length).toBeGreaterThan(0);
      expect(batches.reduce((s, b) => s + b.count, 0)).toBe(total);
      expect(batches.every((b) => b.count <= 12)).toBe(true);

      const summedMixed = batches.reduce(
        (acc, b) => ({
          easy: acc.easy + (b.difficultyCounts?.easy ?? 0),
          medium: acc.medium + (b.difficultyCounts?.medium ?? 0),
          hard: acc.hard + (b.difficultyCounts?.hard ?? 0),
        }),
        { easy: 0, medium: 0, hard: 0 },
      );
      expect(summedMixed.easy + summedMixed.medium + summedMixed.hard).toBe(total);
    }

    expect(extractStemSignature('Hàm số nào sau đây đồng biến trên R?')).toContain(
      'hàm số nào sau đây đồng biến trên',
    );
  });
});

describe('prompts', () => {
  it.each(['vi', 'en', 'auto'] as const)(
    'builds grounded concise system prompt for language %s',
    (language) => {
      const prompt = buildQuizSystemPrompt(language);
      expect(prompt).toContain('<doc>');
      expect(prompt.length).toBeLessThan(850);
    },
  );

  it('builds user prompt with chunkText, difficulty counts, and avoidStems', () => {
    const prompt = buildQuizUserPrompt({
      chunkText: 'Quang hợp chuyển hóa quang năng thành hóa năng.',
      count: 4,
      difficulty: 'mixed',
      difficultyCounts: { easy: 1, medium: 2, hard: 1 },
      language: 'vi',
      subjectHint: 'Sinh Học',
      avoidStems: ['quang hợp xảy ra ở đâu'],
    });

    expect(prompt).toContain('Quang hợp chuyển hóa quang năng thành hóa năng.');
    expect(prompt).toContain('d=1:1, d=2:2, d=3:1');
    expect(prompt).toContain('subject: Sinh Học');
    expect(prompt).toContain('avoid repeating topics:');
  });

  it('computes bounded max_tokens scaling with batch size', () => {
    expect(computeBatchMaxTokens(1)).toBeGreaterThanOrEqual(512);
    expect(computeBatchMaxTokens(10)).toBeGreaterThan(computeBatchMaxTokens(1));
    expect(computeBatchMaxTokens(20)).toBeLessThanOrEqual(4096);
  });

  it('parses fenced JSON and prefers the largest valid JSON block', () => {
    const raw = [
      'Note: {"meta":"ignore"}',
      '```json',
      JSON.stringify({
        insufficient: false,
        items: [
          {
            q: 'Thủ đô của Việt Nam là gì?',
            o: ['Hà Nội', 'Huế', 'Đà Nẵng', 'Cần Thơ'],
            a: 0,
            d: 1,
            e: 'Theo đoạn văn, Hà Nội là thủ đô.',
            r: 'Hà Nội là thủ đô',
          },
          {
            q: 'Sông Hồng chảy qua thành phố nào?',
            o: ['Cần Thơ', 'Hà Nội', 'Nha Trang', 'Vũng Tàu'],
            a: 1,
            d: 2,
            e: 'Tài liệu nêu rõ sông Hồng chảy qua Hà Nội.',
            r: 'sông Hồng chảy qua Hà Nội',
          },
        ],
      }),
      '```',
    ].join('\n');

    const parsed = parseQuizBatchResponse(raw, 't');
    expect(parsed.insufficient).toBe(false);
    expect(parsed.questions).toHaveLength(2);
    expect(parsed.questions[0].difficulty).toBe('easy');
    expect(parsed.questions[1].difficulty).toBe('medium');
    expect(parsed.questions[1].correctIndex).toBe(1);
  });

  it('salvages complete question objects when JSON array is truncated mid-item', () => {
    const truncated =
      '{"insufficient":false,"items":[{"q":"Câu 1?","o":["A","B","C","D"],"a":2,"d":1,"e":"Giải thích 1","r":"trích 1"},{"q":"Câu 2 đang bị cắt dở';
    const parsed = parseQuizBatchResponse(truncated, 'salv');
    expect(parsed.questions).toHaveLength(1);
    expect(parsed.questions[0].question).toBe('Câu 1?');
    expect(parsed.questions[0].correctIndex).toBe(2);
  });

  it('sanitizes unescaped LaTeX backslashes and raw newlines inside JSON strings', () => {
    const messy =
      '{"insufficient":false,"items":[{"q":"Công thức nào đúng?","o":["$2\\mathrm{nm}$","$3\\rightarrow 4$","A","B"],"a":0,"d":1,"e":"Dòng 1\nDòng 2","r":"$2\\mathrm{nm}$",}]}';
    const parsed = parseQuizBatchResponse(messy, 'san');
    expect(parsed.questions).toHaveLength(1);
    expect(parsed.questions[0].options[0]).toContain('\\mathrm{nm}');
  });
});

describe('providers', () => {
  it('resolves default server config from env and BYOK config from client', () => {
    const serverCfg = resolveProviderConfig(undefined, {
      AI_PROVIDER: 'openai-compatible',
      AI_BASE_URL: 'https://api.xpiki.com/v1/',
      AI_API_KEY: 'sk-server',
      AI_MODEL: 'claude-haiku-5-5',
    });
    expect(serverCfg).toEqual({
      provider: 'openai-compatible',
      baseUrl: 'https://api.xpiki.com/v1',
      apiKey: 'sk-server',
      model: 'claude-haiku-5-5',
    });

    const byokCfg = resolveProviderConfig({
      provider: 'google',
      apiKey: 'AIzaTest',
    });
    expect(byokCfg.baseUrl).toBe('https://generativelanguage.googleapis.com/v1beta');
    expect(byokCfg.model).toBe('gemini-2.5-flash');
  });

  it('parses base64 data URLs cleanly', () => {
    expect(parseDataUrl('data:image/jpeg;base64,aGVsbG8=')).toEqual({
      mimeType: 'image/jpeg',
      base64: 'aGVsbG8=',
    });
    expect(parseDataUrl('not-a-data-url')).toBeNull();
  });

  it('retries OpenAI-compatible request without response_format on 400 error', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { message: 'unsupported response_format' } }), {
          status: 400,
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            model: 'claude-haiku-5-5',
            choices: [{ message: { content: '{"ok":true}' } }],
            usage: { prompt_tokens: 5, completion_tokens: 4, total_tokens: 9 },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      );
    vi.stubGlobal('fetch', fetchMock);

    const res = await callProviderChat(
      {
        provider: 'openai-compatible',
        apiKey: 'test-key',
        baseUrl: 'https://api.xpiki.com/v1',
        model: 'claude-haiku-5-5',
      },
      {
        system: 'sys',
        userText: 'hello',
        maxTokens: 32,
        temperature: 0,
        jsonMode: true,
      },
    );

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const firstBody = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    const retryBody = JSON.parse(fetchMock.mock.calls[1][1].body as string);
    expect(firstBody.response_format).toEqual({ type: 'json_object' });
    expect(retryBody.response_format).toBeUndefined();
    expect(res.usage.totalTokens).toBe(9);
  });

  it('formats Google Gemini generateContent with inlineData and usageMetadata', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: 'extracted text' }] } }],
          usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 6, totalTokenCount: 18 },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const res = await callProviderChat(
      {
        provider: 'google',
        apiKey: 'gem-key',
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
        model: 'gemini-2.5-flash',
      },
      {
        userText: 'OCR',
        imageDataUrl: 'data:image/jpeg;base64,aGVsbG8=',
        maxTokens: 100,
        temperature: 0,
      },
    );

    expect(fetchMock.mock.calls[0][0]).toContain(':generateContent?key=gem-key');
    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(body.contents[0].parts[1].inlineData).toEqual({
      mimeType: 'image/jpeg',
      data: 'aGVsbG8=',
    });
    expect(res.usage.totalTokens).toBe(18);
  });

  it('formats Anthropic messages API and redacts leaked API key in errors', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            content: [{ type: 'text', text: 'hello' }],
            usage: { input_tokens: 7, output_tokens: 3 },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response('invalid key sk-secret-xyz', { status: 401 }),
      );
    vi.stubGlobal('fetch', fetchMock);

    const okRes = await callProviderChat(
      {
        provider: 'anthropic',
        apiKey: 'sk-secret-xyz',
        baseUrl: 'https://api.anthropic.com/v1',
        model: 'claude-haiku-4-5-20251001',
      },
      { userText: 'hi', maxTokens: 32, temperature: 0 },
    );

    expect(okRes.usage.totalTokens).toBe(10);
    expect(fetchMock.mock.calls[0][1].headers).toMatchObject({
      'x-api-key': 'sk-secret-xyz',
      'anthropic-version': '2023-06-01',
    });

    await expect(
      callProviderChat(
        {
          provider: 'anthropic',
          apiKey: 'sk-secret-xyz',
          baseUrl: 'https://api.anthropic.com/v1',
          model: 'claude-haiku-4-5-20251001',
        },
        { userText: 'hi', maxTokens: 32, temperature: 0 },
      ),
    ).rejects.toThrow(/\[REDACTED\]/);
  });
});

describe('storage export/import', () => {
  it('round-trips quizzes through JSON export and import', () => {
    const sample: QuizSet = {
      id: 'q1',
      title: 'Đề mẫu',
      subject: 'Toán',
      createdAt: 1700000000000,
      sourceNames: ['bai1.pdf'],
      sourceSummary: 'Tóm tắt',
      difficulty: 'mixed',
      timeLimitMinutes: 30,
      mode: 'instant',
      language: 'vi',
      tokenUsage: { promptTokens: 100, completionTokens: 150, totalTokens: 250 },
      questions: [
        {
          id: 'q1-1',
          question: '$1 + 1 = ?$',
          options: ['1', '2', '3', '4'],
          correctIndex: 1,
          difficulty: 'easy',
          explanation: 'Tổng hai số là 2.',
          reference: '1 + 1 = 2',
        },
      ],
    };

    const json = exportQuizzesJson([sample]);
    const imported = parseImportedQuizzesJson(json);
    expect(imported).toHaveLength(1);
    expect(imported[0].title).toBe('Đề mẫu');
  });
});

describe('NDJSON streaming response parser', () => {
  it('parses ping heartbeats and extracts final ok result including message field', async () => {
    const ndjson = [
      JSON.stringify({ type: 'ping' }),
      JSON.stringify({ type: 'ping' }),
      JSON.stringify({
        type: 'result',
        status: 200,
        data: {
          ok: true,
          message: 'Kết nối thành công tới openai-compatible (claude-haiku-5-5)',
          usage: { promptTokens: 1, completionTokens: 9, totalTokens: 10 },
          model: 'claude-haiku-5-5',
          provider: 'openai-compatible',
        },
      }),
    ].join('\n');

    const res = new Response(ndjson, {
      status: 200,
      headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8' },
    });

    const parsed = await parseAiEndpointResponse<{ ok: boolean; message: string }>(res);
    expect(parsed.ok).toBe(true);
    expect(parsed.message).toContain('claude-haiku-5-5');
  });

  it('extracts errorMessage from non-OK JSON gateway errors cleanly', async () => {
    const res = new Response(
      JSON.stringify({ errorMessage: 'Upstream timeout error' }),
      { status: 504, headers: { 'Content-Type': 'application/json' } },
    );

    await expect(parseAiEndpointResponse(res)).rejects.toThrow('Upstream timeout error');
  });

  it('assembles SSE chunks and usage when OpenAI-compatible stream is enabled', async () => {
    const sse = [
      'data: {"model":"claude-haiku-5-5","choices":[{"delta":{"content":"{\\"ok\\":"}}]}',
      '',
      'data: {"choices":[{"delta":{"content":"true}"}}]}',
      '',
      'data: {"choices":[],"usage":{"prompt_tokens":3,"completion_tokens":7,"total_tokens":10}}',
      '',
      'data: [DONE]',
    ].join('\n');

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(sse, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const res = await callProviderChat(
      {
        provider: 'openai-compatible',
        apiKey: 'test-key',
        baseUrl: 'https://api.xpiki.com/v1',
        model: 'claude-haiku-5-5',
      },
      {
        userText: 'hi',
        maxTokens: 32,
        temperature: 0,
        stream: true,
      },
    );

    expect(res.text).toBe('{"ok":true}');
    expect(res.usage.totalTokens).toBe(10);
  });
});

describe('shared quiz links API', () => {
  it('publishes and retrieves a shared quiz while stripping tokenUsage', async () => {
    const mem = new Map<string, QuizSet>();
    const store: BlobStoreLike = {
      getJson: async (k) => mem.get(k) ?? null,
      setJson: async (k, v) => {
        mem.set(k, v);
      },
    };

    const sample: QuizSet = {
      id: 'quiz-local-1',
      title: 'Địa lí tự nhiên',
      subject: 'Địa Lý',
      createdAt: 1700000000000,
      sourceNames: ['diali.pdf'],
      sourceSummary: 'Tóm tắt',
      difficulty: 'mixed',
      timeLimitMinutes: 30,
      mode: 'instant',
      language: 'vi',
      tokenUsage: { promptTokens: 500, completionTokens: 700, totalTokens: 1200 },
      questions: [
        {
          id: 'q1',
          question: 'Việt Nam tiếp giáp bao nhiêu nước trên biển?',
          options: ['6', '7', '8', '9'],
          correctIndex: 2,
          difficulty: 'easy',
          explanation: 'Trên biển nước ta giáp 8 nước.',
          reference: 'Giáp 8 nước',
        },
      ],
    };

    const postRes = await handleQuizzesRequest(
      'POST',
      '/api/quizzes',
      JSON.stringify({ quiz: sample }),
      store,
    );
    expect(postRes.status).toBe(200);
    const { shareId } = postRes.data as { ok: boolean; shareId: string };
    expect(shareId).toMatch(/^[a-zA-Z0-9_-]{4,32}$/);

    const getRes = await handleQuizzesRequest(
      'GET',
      `/api/quizzes?id=${shareId}`,
      null,
      store,
    );
    expect(getRes.status).toBe(200);
    const loaded = (getRes.data as { ok: boolean; quiz: QuizSet }).quiz;
    expect(loaded.title).toBe('Địa lí tự nhiên');
    expect(loaded.tokenUsage.totalTokens).toBe(0);

    expect(
      extractShareIdFromLocation({ pathname: `/de/${shareId}`, search: '' }),
    ).toBe(shareId);
    expect(
      extractShareIdFromLocation({ pathname: '/', search: `?de=${shareId}` }),
    ).toBe(shareId);
  });
});
