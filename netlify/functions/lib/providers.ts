import type {
  AiProviderId,
  ClientProviderConfig,
  ResolvedProviderConfig,
  TokenUsage,
} from '../../../src/types/ai';

export function resolveProviderConfig(
  clientConfig?: ClientProviderConfig,
  env: Record<string, string | undefined> = process.env,
): ResolvedProviderConfig {
  if (!clientConfig || clientConfig.provider === 'default') {
    const provider = env.AI_PROVIDER || 'openai-compatible';
    const apiKey = env.AI_API_KEY || '';
    const baseUrl = (env.AI_BASE_URL || 'https://api.xpiki.com/v1').replace(/\/+$/, '');
    const model = env.AI_MODEL || 'claude-haiku-5-5';

    if (!apiKey) {
      throw new Error(
        'Server chưa cấu hình AI_API_KEY (hoặc bạn có thể nhập key riêng trong Cài đặt).',
      );
    }

    if (!isResolvedProvider(provider)) {
      throw new Error(`Nhà cung cấp AI không được hỗ trợ: ${provider}.`);
    }

    return { provider, apiKey, baseUrl, model };
  }

  const defaults: Partial<
    Record<Exclude<AiProviderId, 'default'>, { baseUrl: string; model: string }>
  > = {
    'openai-compatible': {
      baseUrl: 'https://api.xpiki.com/v1',
      model: 'claude-haiku-5-5',
    },
    openai: {
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4o-mini',
    },
    google: {
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      model: 'gemini-3.5-flash-lite',
    },
    openrouter: {
      baseUrl: 'https://openrouter.ai/api/v1',
      model: 'anthropic/claude-haiku-4.5',
    },
    anthropic: {
      baseUrl: 'https://api.anthropic.com/v1',
      model: 'claude-haiku-4-5-20251001',
    },
  };

  const provider = clientConfig.provider;
  const preset = defaults[provider];
  const apiKey = clientConfig.apiKey?.trim() || '';
  const baseUrl = (clientConfig.baseUrl?.trim() || preset?.baseUrl || '').replace(
    /\/+$/,
    '',
  );
  const model = clientConfig.model?.trim() || preset?.model || '';

  if (!apiKey) {
    throw new Error('Vui lòng nhập API key trong Cài đặt.');
  }
  if (!baseUrl) {
    throw new Error('Vui lòng nhập URL cơ sở của nhà cung cấp AI trong Cài đặt.');
  }
  if (!model) {
    throw new Error('Vui lòng nhập model AI trong Cài đặt.');
  }

  return { provider, apiKey, baseUrl, model };
}

function isResolvedProvider(
  provider: string,
): provider is Exclude<AiProviderId, 'default'> {
  return [
    'openai-compatible',
    'openai',
    'google',
    'openrouter',
    'anthropic',
    'custom',
  ].includes(provider);
}

export function parseDataUrl(
  dataUrl: string,
): { mimeType: string; base64: string } | null {
  const match = /^data:([^;]+);base64,(.+)$/.exec(dataUrl);
  return match ? { mimeType: match[1], base64: match[2] } : null;
}

export interface UnifiedChatRequest {
  system?: string;
  userText: string;
  imageDataUrl?: string;
  maxTokens: number;
  temperature: number;
  jsonMode?: boolean;
  stream?: boolean;
}

export interface UnifiedChatResponse {
  text: string;
  usage: TokenUsage;
  model: string;
}

export class ProviderHttpError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ProviderHttpError';
    this.status = status;
  }
}

type JsonObject = Record<string, unknown>;

function asObject(value: unknown): JsonObject {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as JsonObject)
    : {};
}

function asNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function safeErrorMessage(body: unknown, apiKey: string): string {
  let message: string;
  if (typeof body === 'string') {
    message = body;
  } else {
    const object = asObject(body);
    const error = asObject(object.error);
    const candidate = error.message ?? object.message;
    message =
      typeof candidate === 'string'
        ? candidate
        : JSON.stringify(body) || 'Lỗi không xác định từ nhà cung cấp AI.';
  }
  return apiKey ? message.split(apiKey).join('[REDACTED]') : message;
}

async function readResponse(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return {};
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

function extractOpenAiText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part) => {
      if (typeof part === 'string') return part;
      const object = asObject(part);
      return typeof object.text === 'string' ? object.text : '';
    })
    .join('');
}

function normalizeUsage(
  promptTokens: unknown,
  completionTokens: unknown,
  totalTokens?: unknown,
): TokenUsage {
  const prompt = asNumber(promptTokens);
  const completion = asNumber(completionTokens);
  return {
    promptTokens: prompt,
    completionTokens: completion,
    totalTokens:
      typeof totalTokens === 'number' && Number.isFinite(totalTokens)
        ? totalTokens
        : prompt + completion,
  };
}

async function readSseOpenAiResponse(
  response: Response,
  fallbackModel: string,
): Promise<UnifiedChatResponse> {
  let text = '';
  let model = fallbackModel;
  let usageObj: JsonObject = {};

  const processLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) return;
    const dataStr = trimmed.slice(5).trim();
    if (!dataStr || dataStr === '[DONE]') return;
    try {
      const chunk = JSON.parse(dataStr) as JsonObject;
      if (typeof chunk.model === 'string') model = chunk.model;
      if (chunk.usage && typeof chunk.usage === 'object') {
        usageObj = asObject(chunk.usage);
      }
      const choices = Array.isArray(chunk.choices) ? chunk.choices : [];
      const first = asObject(choices[0]);
      const delta = asObject(first.delta);
      const deltaText = extractOpenAiText(delta.content);
      if (deltaText) text += deltaText;
    } catch {
      // Ignore malformed/partial SSE chunks
    }
  };

  if (response.body?.getReader) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    try {
      while (true) {
        const { done, value } = await reader.read();
        buffer += decoder.decode(value, { stream: !done });
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? '';
        for (const line of lines) processLine(line);
        if (done) break;
      }
      if (buffer.trim()) processLine(buffer);
    } finally {
      reader.releaseLock();
    }
  } else {
    const full = await response.text();
    for (const line of full.split(/\r?\n/)) processLine(line);
  }

  return {
    text,
    usage: normalizeUsage(
      usageObj.prompt_tokens,
      usageObj.completion_tokens,
      usageObj.total_tokens,
    ),
    model,
  };
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 48000,
): Promise<Response> {
  const transientStatuses = new Set([429, 502, 503, 504]);
  let lastError: unknown;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(attempt === 0 ? timeoutMs : 22000),
      });
      if (!transientStatuses.has(response.status) || attempt === 1) {
        return response;
      }
      await new Promise((resolve) => setTimeout(resolve, 800));
    } catch (error) {
      lastError = error;
      if (attempt === 1) throw error;
      await new Promise((resolve) => setTimeout(resolve, 600));
    }
  }

  throw lastError instanceof Error ? lastError : new Error('Lỗi kết nối mạng tới máy chủ AI.');
}

async function callOpenAiCompatible(
  config: ResolvedProviderConfig,
  req: UnifiedChatRequest,
): Promise<UnifiedChatResponse> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${config.apiKey}`,
    'Content-Type': 'application/json',
  };
  if (config.provider === 'openrouter') {
    headers['HTTP-Referer'] = 'https://github.com/mdung3rd/web_luyen_de';
    headers['X-Title'] = 'Web Luyen De AI';
  }

  const userContent: unknown[] = [{ type: 'text', text: req.userText }];
  const image = req.imageDataUrl ? parseDataUrl(req.imageDataUrl) : null;
  if (image) {
    userContent.push({
      type: 'image_url',
      image_url: { url: req.imageDataUrl },
    });
  }

  const messages: JsonObject[] = [];
  if (req.system) messages.push({ role: 'system', content: req.system });
  messages.push({
    role: 'user',
    content: image ? userContent : req.userText,
  });

  const body: JsonObject = {
    model: config.model,
    messages,
    max_tokens: req.maxTokens,
    temperature: req.temperature,
  };
  if (req.jsonMode) body.response_format = { type: 'json_object' };
  if (req.stream) {
    body.stream = true;
    body.stream_options = { include_usage: true };
  }

  const endpoint = `${config.baseUrl}/chat/completions`;
  const send = (payload: JsonObject) =>
    fetchWithTimeout(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });

  let response = await send(body);

  if (response.ok) {
    const ctype = response.headers.get('content-type')?.toLowerCase() ?? '';
    if (ctype.includes('text/event-stream')) {
      const streamed = await readSseOpenAiResponse(response, config.model);
      if (streamed.text.trim()) {
        return streamed;
      }
      // Fallback once to non-streaming if proxy returned an empty SSE stream
      const fallbackBody = { ...body };
      delete fallbackBody.stream;
      delete fallbackBody.stream_options;
      response = await send(fallbackBody);
    }
  }

  let responseBody = response.ok ? await readResponse(response) : await readResponse(response);

  if (!response.ok && response.status === 400) {
    const errText = safeErrorMessage(responseBody, config.apiKey);
    const needsRetryJson = req.jsonMode && /response_format|json_object/i.test(errText);
    const needsRetryStreamOpts = req.stream && /stream_options|include_usage/i.test(errText);
    if (needsRetryJson || needsRetryStreamOpts) {
      const retryBody = { ...body };
      if (needsRetryJson) delete retryBody.response_format;
      if (needsRetryStreamOpts) delete retryBody.stream_options;
      response = await send(retryBody);
      if (response.ok && (response.headers.get('content-type')?.toLowerCase() ?? '').includes('text/event-stream')) {
        return readSseOpenAiResponse(response, config.model);
      }
      responseBody = await readResponse(response);
    }
  }

  if (!response.ok) {
    throw new ProviderHttpError(
      safeErrorMessage(responseBody, config.apiKey),
      response.status,
    );
  }

  const result = asObject(responseBody);
  const choices = Array.isArray(result.choices) ? result.choices : [];
  const choice = asObject(choices[0]);
  const message = asObject(choice.message);
  const resultUsage = asObject(result.usage);

  return {
    text: extractOpenAiText(message.content),
    usage: normalizeUsage(
      resultUsage.prompt_tokens,
      resultUsage.completion_tokens,
      resultUsage.total_tokens,
    ),
    model: typeof result.model === 'string' ? result.model : config.model,
  };
}

async function callGoogle(
  config: ResolvedProviderConfig,
  req: UnifiedChatRequest,
): Promise<UnifiedChatResponse> {
  const parts: JsonObject[] = [{ text: req.userText }];
  const image = req.imageDataUrl ? parseDataUrl(req.imageDataUrl) : null;
  if (image) {
    parts.push({
      inlineData: { mimeType: image.mimeType, data: image.base64 },
    });
  }

  const body: JsonObject = {
    contents: [{ parts }],
    generationConfig: {
      temperature: req.temperature,
      maxOutputTokens: req.maxTokens,
      ...(req.jsonMode ? { responseMimeType: 'application/json' } : {}),
    },
  };
  if (req.system) body.systemInstruction = { parts: [{ text: req.system }] };

  const endpoint = `${config.baseUrl}/models/${encodeURIComponent(config.model)}:generateContent?key=${encodeURIComponent(config.apiKey)}`;
  const response = await fetchWithTimeout(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const responseBody = await readResponse(response);

  if (!response.ok) {
    throw new ProviderHttpError(
      safeErrorMessage(responseBody, config.apiKey),
      response.status,
    );
  }

  const result = asObject(responseBody);
  const candidates = Array.isArray(result.candidates) ? result.candidates : [];
  const candidate = asObject(candidates[0]);
  const content = asObject(candidate.content);
  const partsResult = Array.isArray(content.parts) ? content.parts : [];
  const text = partsResult
    .map((part) => {
      const object = asObject(part);
      return typeof object.text === 'string' ? object.text : '';
    })
    .join('');
  const metadata = asObject(result.usageMetadata);

  return {
    text,
    usage: normalizeUsage(
      metadata.promptTokenCount,
      metadata.candidatesTokenCount,
      metadata.totalTokenCount,
    ),
    model: config.model,
  };
}

async function callAnthropic(
  config: ResolvedProviderConfig,
  req: UnifiedChatRequest,
): Promise<UnifiedChatResponse> {
  const content: JsonObject[] = [{ type: 'text', text: req.userText }];
  const image = req.imageDataUrl ? parseDataUrl(req.imageDataUrl) : null;
  if (image) {
    content.push({
      type: 'image',
      source: {
        type: 'base64',
        media_type: image.mimeType,
        data: image.base64,
      },
    });
  }

  const body: JsonObject = {
    model: config.model,
    max_tokens: req.maxTokens,
    temperature: req.temperature,
    messages: [{ role: 'user', content }],
  };
  if (req.system) body.system = req.system;

  const response = await fetchWithTimeout(`${config.baseUrl}/messages`, {
    method: 'POST',
    headers: {
      'x-api-key': config.apiKey,
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  const responseBody = await readResponse(response);

  if (!response.ok) {
    throw new ProviderHttpError(
      safeErrorMessage(responseBody, config.apiKey),
      response.status,
    );
  }

  const result = asObject(responseBody);
  const blocks = Array.isArray(result.content) ? result.content : [];
  const text = blocks
    .map((block) => {
      const object = asObject(block);
      return object.type === 'text' && typeof object.text === 'string'
        ? object.text
        : '';
    })
    .join('');
  const resultUsage = asObject(result.usage);

  return {
    text,
    usage: normalizeUsage(resultUsage.input_tokens, resultUsage.output_tokens),
    model: typeof result.model === 'string' ? result.model : config.model,
  };
}

export async function callProviderChat(
  config: ResolvedProviderConfig,
  req: UnifiedChatRequest,
): Promise<UnifiedChatResponse> {
  if (config.provider === 'google') return callGoogle(config, req);
  if (config.provider === 'anthropic') return callAnthropic(config, req);
  return callOpenAiCompatible(config, req);
}
