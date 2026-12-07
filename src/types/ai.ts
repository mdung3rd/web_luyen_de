export type AiProviderId =
  | 'default'
  | 'openai-compatible'
  | 'openai'
  | 'google'
  | 'openrouter'
  | 'anthropic'
  | 'custom';

export type DifficultyLevel = 'easy' | 'medium' | 'hard' | 'mixed';

export type QuizMode = 'instant' | 'exam';

export type QuestionLanguage = 'auto' | 'vi' | 'en';

export type TimeLimitMinutes = 10 | 20 | 30 | 40 | 50 | 60 | 70 | 80 | 90;

export const TIME_LIMIT_OPTIONS: readonly TimeLimitMinutes[] = [
  10, 20, 30, 40, 50, 60, 70, 80, 90,
] as const;

export const IMAGE_QUESTION_SUBJECTS = [
  'Sinh Học',
  'Địa Lý',
  'Vật Lý',
] as const;

export function isImageQuestionSubject(subject: string): boolean {
  const normalized = subject
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .trim();
  return (
    normalized.includes('sinh') ||
    normalized.includes('dia') ||
    normalized.includes('vat ly') ||
    normalized.includes('vat li')
  );
}

export interface ExtractedImageAsset {
  id: string;
  label: string;
  dataUrl: string;
  sha256: string;
  pageOrSlide?: string;
  captionHint?: string;
}

export interface DocumentSection {
  id: string;
  title: string;
  pageHint?: string;
  startOffset: number;
  endOffset: number;
  charCount: number;
}

export interface ProviderPreset {
  id: AiProviderId;
  label: string;
  description: string;
  defaultBaseUrl: string;
  defaultModel: string;
  suggestedModels: string[];
  requiresApiKey: boolean;
}

export interface ClientProviderConfig {
  provider: AiProviderId;
  apiKey?: string;
  baseUrl?: string;
  model?: string;
}

export interface ResolvedProviderConfig {
  provider: Exclude<AiProviderId, 'default'>;
  apiKey: string;
  baseUrl: string;
  model: string;
}

export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

/**
 * Compact wire format returned by the AI to minimize output tokens.
 * d: 1 = easy, 2 = medium, 3 = hard
 */
export interface CompactQuestion {
  q: string;
  o: [string, string, string, string];
  a: 0 | 1 | 2 | 3;
  d: 1 | 2 | 3;
  e: string;
  r: string;
  loc?: string;
  img?: string;
}

export interface QuizQuestion {
  id: string;
  question: string;
  options: [string, string, string, string];
  correctIndex: 0 | 1 | 2 | 3;
  difficulty: 'easy' | 'medium' | 'hard';
  explanation: string;
  reference: string;
  sourceLocation?: string;
  sourceExcerpt?: string;
  imageId?: string;
}

export interface QuizSet {
  id: string;
  shareId?: string;
  title: string;
  subject: string;
  createdAt: number;
  sourceNames: string[];
  sourceSummary: string;
  difficulty: DifficultyLevel;
  timeLimitMinutes: TimeLimitMinutes;
  mode: QuizMode;
  language: QuestionLanguage;
  questions: QuizQuestion[];
  assets?: Record<string, string>;
  tokenUsage: TokenUsage;
  insufficientSource?: boolean;
  insufficientNote?: string;
}

export interface QuizAttempt {
  id: string;
  quizId: string;
  quizTitle: string;
  subject: string;
  completedAt: number;
  durationSeconds: number;
  mode: QuizMode;
  answers: Record<string, number>;
  flaggedIds: string[];
  correctCount: number;
  totalCount: number;
}

export interface BatchDifficultyCounts {
  easy: number;
  medium: number;
  hard: number;
}

export interface AiGeneratePayload {
  chunkText: string;
  count: number;
  difficulty: DifficultyLevel;
  difficultyCounts?: BatchDifficultyCounts;
  language: QuestionLanguage;
  avoidStems?: string[];
  subjectHint?: string;
  scopeHint?: string;
  availableImages?: Array<{ id: string; desc: string }>;
}

export interface AiOcrPayload {
  imageDataUrl: string;
  fileName?: string;
}

export interface AiScopePayload {
  outline: Array<{ id: string; title: string; pageHint?: string }>;
  instruction: string;
}

export interface AiRequestBody {
  action: 'test' | 'ocr' | 'generate' | 'scope';
  providerConfig?: ClientProviderConfig;
  payload?: AiGeneratePayload | AiOcrPayload | AiScopePayload;
}

export interface AiScopeResponse {
  ok: true;
  includeIds: string[];
  usage: TokenUsage;
  model: string;
}

export interface AiGenerateResponse {
  ok: true;
  questions: QuizQuestion[];
  insufficient: boolean;
  usage: TokenUsage;
  model: string;
}

export interface AiOcrResponse {
  ok: true;
  text: string;
  usage: TokenUsage;
  model: string;
}

export interface AiTestResponse {
  ok: true;
  message: string;
  usage: TokenUsage;
  model: string;
  provider: string;
}

export interface AiErrorResponse {
  ok: false;
  error: string;
  status?: number;
}
