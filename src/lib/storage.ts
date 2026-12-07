import type {
  ClientProviderConfig,
  ProviderPreset,
  QuizAttempt,
  QuizSet,
  TokenUsage,
} from '../types/ai';

export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: 'default',
    label: 'Mặc định hệ thống (Netlify Proxy)',
    description: 'Dùng API key bảo mật trên máy chủ với model Claude Haiku 5.5.',
    defaultBaseUrl: '',
    defaultModel: 'claude-haiku-5-5',
    suggestedModels: ['claude-haiku-5-5'],
    requiresApiKey: false,
  },
  {
    id: 'openai-compatible',
    label: 'xpiki / Claude OpenAI-Compatible',
    description: 'Endpoint tương thích OpenAI của bên thứ ba (Claude Haiku/Sonnet/Opus).',
    defaultBaseUrl: 'https://api.xpiki.com/v1',
    defaultModel: 'claude-haiku-5-5',
    suggestedModels: ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5'],
    requiresApiKey: true,
  },
  {
    id: 'openai',
    label: 'OpenAI',
    description: 'Sử dụng API key chính thức từ platform.openai.com.',
    defaultBaseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    suggestedModels: ['gpt-4o-mini', 'gpt-4.1-mini', 'gpt-4o'],
    requiresApiKey: true,
  },
  {
    id: 'google',
    label: 'Google Gemini',
    description: 'Dùng key Google AI Studio qua Gemini REST API hỗ trợ text & ảnh.',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: 'gemini-3.5-flash-lite',
    suggestedModels: ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-2.5-flash'],
    requiresApiKey: true,
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    description: 'Một API key truy cập đa dạng model qua openrouter.ai.',
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'anthropic/claude-haiku-4.5',
    suggestedModels: [
      'anthropic/claude-haiku-4.5',
      'google/gemini-2.5-flash',
      'openai/gpt-4o-mini',
    ],
    requiresApiKey: true,
  },
  {
    id: 'anthropic',
    label: 'Anthropic Direct',
    description: 'Dùng API key trực tiếp từ console.anthropic.com.',
    defaultBaseUrl: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-haiku-4-5-20251001',
    suggestedModels: ['claude-haiku-4-5-20251001', 'claude-sonnet-4-5-20250929'],
    requiresApiKey: true,
  },
  {
    id: 'custom',
    label: 'Endpoint Tùy Chỉnh',
    description: 'Nhập bất kỳ Base URL chuẩn OpenAI /v1/chat/completions nào.',
    defaultBaseUrl: '',
    defaultModel: '',
    suggestedModels: [],
    requiresApiKey: true,
  },
];

const STORAGE_KEYS = {
  providerConfig: 'web_luyen_de_provider_config',
  theme: 'web_luyen_de_theme',
  tokenUsage: 'web_luyen_de_session_token_usage',
};

function getLocalStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function loadProviderConfig(): ClientProviderConfig {
  try {
    const raw = getLocalStorage()?.getItem(STORAGE_KEYS.providerConfig);
    if (!raw) return { provider: 'default' };
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return { provider: 'default' };
    }
    return value as ClientProviderConfig;
  } catch {
    return { provider: 'default' };
  }
}

export function saveProviderConfig(cfg: ClientProviderConfig): void {
  try {
    getLocalStorage()?.setItem(STORAGE_KEYS.providerConfig, JSON.stringify(cfg));
  } catch {
    // Ignore storage quota issues.
  }
}

export function loadTheme(): 'light' | 'dark' {
  try {
    return getLocalStorage()?.getItem(STORAGE_KEYS.theme) === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

export function saveTheme(theme: 'light' | 'dark'): void {
  try {
    getLocalStorage()?.setItem(STORAGE_KEYS.theme, theme);
  } catch {
    // Ignore storage issues.
  }
}

export function emptyTokenUsage(): TokenUsage {
  return { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
}

export function loadSessionTokenUsage(): TokenUsage {
  try {
    const raw = getLocalStorage()?.getItem(STORAGE_KEYS.tokenUsage);
    if (!raw) return emptyTokenUsage();
    const parsed = JSON.parse(raw) as Partial<TokenUsage>;
    return {
      promptTokens: Number(parsed.promptTokens) || 0,
      completionTokens: Number(parsed.completionTokens) || 0,
      totalTokens: Number(parsed.totalTokens) || 0,
    };
  } catch {
    return emptyTokenUsage();
  }
}

export function addSessionTokenUsage(delta: TokenUsage): TokenUsage {
  const current = loadSessionTokenUsage();
  const usage: TokenUsage = {
    promptTokens: current.promptTokens + (delta.promptTokens || 0),
    completionTokens: current.completionTokens + (delta.completionTokens || 0),
    totalTokens: current.totalTokens + (delta.totalTokens || 0),
  };
  try {
    getLocalStorage()?.setItem(STORAGE_KEYS.tokenUsage, JSON.stringify(usage));
  } catch {
    // Ignore storage issues.
  }
  return usage;
}

export function resetSessionTokenUsage(): TokenUsage {
  const zero = emptyTokenUsage();
  try {
    getLocalStorage()?.setItem(STORAGE_KEYS.tokenUsage, JSON.stringify(zero));
  } catch {
    // Ignore storage issues.
  }
  return zero;
}

interface OcrCacheRecord {
  sha256: string;
  text: string;
  updatedAt: number;
}

const DB_NAME = 'web_luyen_de_db';
const DB_VERSION = 1;
const STORE_NAMES = ['ocrCache', 'quizzes', 'attempts'] as const;

const memory = {
  ocrCache: new Map<string, OcrCacheRecord>(),
  quizzes: new Map<string, QuizSet>(),
  attempts: new Map<string, QuizAttempt>(),
};

let dbPromise: Promise<IDBDatabase> | null = null;
let indexedDbUnavailable = false;

function openDatabase(): Promise<IDBDatabase> {
  if (indexedDbUnavailable || typeof indexedDB === 'undefined') {
    indexedDbUnavailable = true;
    return Promise.reject(new Error('IndexedDB unavailable'));
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains('ocrCache')) {
          db.createObjectStore('ocrCache', { keyPath: 'sha256' });
        }
        if (!db.objectStoreNames.contains('quizzes')) {
          db.createObjectStore('quizzes', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('attempts')) {
          db.createObjectStore('attempts', { keyPath: 'id' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () =>
        reject(request.error ?? new Error('Failed to open IndexedDB'));
      request.onblocked = () => reject(new Error('IndexedDB open blocked'));
    } catch (error) {
      reject(error);
    }
  }).catch((error) => {
    indexedDbUnavailable = true;
    dbPromise = null;
    throw error;
  });

  return dbPromise;
}

function idbRequest<T>(
  storeName: (typeof STORE_NAMES)[number],
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return openDatabase().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        try {
          const transaction = db.transaction(storeName, mode);
          const request = run(transaction.objectStore(storeName));
          request.onsuccess = () => resolve(request.result);
          request.onerror = () =>
            reject(request.error ?? new Error('IndexedDB request failed'));
          transaction.onabort = () =>
            reject(transaction.error ?? new Error('IndexedDB transaction aborted'));
        } catch (error) {
          reject(error);
        }
      }),
  );
}

function newestFirst<T>(items: T[], getTime: (item: T) => number): T[] {
  return [...items].sort((a, b) => getTime(b) - getTime(a));
}

export async function getCachedOcr(sha256: string): Promise<string | null> {
  try {
    const record = await idbRequest<OcrCacheRecord | undefined>(
      'ocrCache',
      'readonly',
      (store) => store.get(sha256),
    );
    if (record) {
      memory.ocrCache.set(sha256, record);
      return record.text;
    }
  } catch {
    indexedDbUnavailable = true;
  }
  return memory.ocrCache.get(sha256)?.text ?? null;
}

export async function setCachedOcr(sha256: string, text: string): Promise<void> {
  const record = { sha256, text, updatedAt: Date.now() };
  memory.ocrCache.set(sha256, record);
  try {
    await idbRequest('ocrCache', 'readwrite', (store) => store.put(record));
  } catch {
    indexedDbUnavailable = true;
  }
}

export async function listQuizzes(): Promise<QuizSet[]> {
  try {
    const values = await idbRequest<QuizSet[]>('quizzes', 'readonly', (store) =>
      store.getAll(),
    );
    for (const quiz of values) memory.quizzes.set(quiz.id, quiz);
    return newestFirst(values, (q) => q.createdAt);
  } catch {
    indexedDbUnavailable = true;
    return newestFirst(Array.from(memory.quizzes.values()), (q) => q.createdAt);
  }
}

export async function saveQuiz(quiz: QuizSet): Promise<void> {
  memory.quizzes.set(quiz.id, quiz);
  try {
    await idbRequest('quizzes', 'readwrite', (store) => store.put(quiz));
  } catch {
    indexedDbUnavailable = true;
  }
}

export async function deleteQuiz(id: string): Promise<void> {
  memory.quizzes.delete(id);
  try {
    await idbRequest('quizzes', 'readwrite', (store) => store.delete(id));
  } catch {
    indexedDbUnavailable = true;
  }
}

export async function listAttempts(): Promise<QuizAttempt[]> {
  try {
    const values = await idbRequest<QuizAttempt[]>('attempts', 'readonly', (store) =>
      store.getAll(),
    );
    for (const attempt of values) memory.attempts.set(attempt.id, attempt);
    return newestFirst(values, (a) => a.completedAt);
  } catch {
    indexedDbUnavailable = true;
    return newestFirst(Array.from(memory.attempts.values()), (a) => a.completedAt);
  }
}

export async function saveAttempt(attempt: QuizAttempt): Promise<void> {
  memory.attempts.set(attempt.id, attempt);
  try {
    await idbRequest('attempts', 'readwrite', (store) => store.put(attempt));
  } catch {
    indexedDbUnavailable = true;
  }
}

export async function deleteAttempt(id: string): Promise<void> {
  memory.attempts.delete(id);
  try {
    await idbRequest('attempts', 'readwrite', (store) => store.delete(id));
  } catch {
    indexedDbUnavailable = true;
  }
}

export function exportQuizzesJson(quizzes: QuizSet[]): string {
  return JSON.stringify({ version: 1, exportedAt: Date.now(), quizzes }, null, 2);
}

function isQuizSet(value: unknown): value is QuizSet {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const obj = value as Record<string, unknown>;
  return (
    typeof obj.id === 'string' &&
    typeof obj.title === 'string' &&
    Array.isArray(obj.questions) &&
    obj.questions.length > 0
  );
}

export function parseImportedQuizzesJson(raw: string): QuizSet[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('File JSON không hợp lệ.');
  }

  let quizzes: unknown;
  if (Array.isArray(parsed)) {
    quizzes = parsed;
  } else if (isQuizSet(parsed)) {
    quizzes = [parsed];
  } else if (
    typeof parsed === 'object' &&
    parsed !== null &&
    !Array.isArray(parsed) &&
    Array.isArray((parsed as Record<string, unknown>).quizzes)
  ) {
    quizzes = (parsed as { quizzes: unknown[] }).quizzes;
  } else {
    throw new Error('Cấu trúc file JSON không đúng định dạng bộ đề.');
  }

  if (!(quizzes as unknown[]).every(isQuizSet)) {
    throw new Error('Dữ liệu câu hỏi trong file JSON không hợp lệ.');
  }
  return quizzes as QuizSet[];
}
