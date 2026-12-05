import type {
  AiErrorResponse,
  AiGenerateResponse,
  AiOcrResponse,
  AiRequestBody,
  AiTestResponse,
  ClientProviderConfig,
  DifficultyLevel,
  QuestionLanguage,
  QuizMode,
  QuizQuestion,
  QuizSet,
  TimeLimitMinutes,
  TokenUsage,
} from '../types/ai';
import type { ParsedDocument } from './docParsers';
import { runLocalOcr } from './localOcr';
import { addSessionTokenUsage, getCachedOcr, setCachedOcr } from './storage';
import {
  extractStemSignature,
  normalizeExtractedText,
  planQuizBatches,
  splitIntoSemanticChunks,
} from './textOptimizer';

export async function callAiEndpoint<T>(
  body: AiRequestBody,
  signal?: AbortSignal,
): Promise<T> {
  const res = await fetch('/api/ai', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });

  const data = (await res.json()) as T & Partial<AiErrorResponse> & { ok?: boolean };
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'Lỗi kết nối máy chủ AI.');
  }

  return data as T;
}

export async function testProviderConnection(
  providerConfig: ClientProviderConfig,
): Promise<{ message: string; usage: TokenUsage }> {
  const response = await callAiEndpoint<AiTestResponse>({
    action: 'test',
    providerConfig,
  });

  if (response.usage) {
    addSessionTokenUsage(response.usage);
  }

  return { message: response.message, usage: response.usage };
}

export interface GenerateQuizOptions {
  documents: ParsedDocument[];
  pastedText: string;
  title: string;
  subject: string;
  questionCount: number;
  difficulty: DifficultyLevel;
  timeLimitMinutes: TimeLimitMinutes;
  mode: QuizMode;
  language: QuestionLanguage;
  useLocalOcr: boolean;
  providerConfig: ClientProviderConfig;
  onProgress?: (progress: {
    stage: string;
    current: number;
    total: number;
    tokensUsed: number;
  }) => void;
  signal?: AbortSignal;
}

function addUsage(a: TokenUsage, b?: TokenUsage): TokenUsage {
  if (!b) return a;
  return {
    promptTokens: a.promptTokens + (b.promptTokens || 0),
    completionTokens: a.completionTokens + (b.completionTokens || 0),
    totalTokens: a.totalTokens + (b.totalTokens || 0),
  };
}

export async function generateQuizFromSources(
  options: GenerateQuizOptions,
): Promise<QuizSet> {
  const textParts = [
    ...options.documents.map((doc) =>
      doc.extractedText ? `[Tài liệu: ${doc.name}]\n${doc.extractedText}` : '',
    ),
    options.pastedText.trim(),
  ].filter(Boolean);

  let combinedText = textParts.join('\n\n');
  let usage: TokenUsage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };

  const images = options.documents.flatMap((doc) => doc.pendingImages);
  for (let index = 0; index < images.length; index += 1) {
    if (options.signal?.aborted) {
      throw new DOMException('Đã hủy quá trình tạo đề.', 'AbortError');
    }

    const image = images[index];
    options.onProgress?.({
      stage: `Đang đọc hình ảnh (${index + 1}/${images.length}): ${image.label}`,
      current: index,
      total: images.length,
      tokensUsed: usage.totalTokens,
    });

    const cachedText = await getCachedOcr(image.sha256);
    let ocrText: string;

    if (cachedText !== null) {
      ocrText = cachedText;
    } else if (options.useLocalOcr) {
      ocrText = await runLocalOcr(image.dataUrl);
      await setCachedOcr(image.sha256, ocrText);
    } else {
      const result = await callAiEndpoint<AiOcrResponse>(
        {
          action: 'ocr',
          providerConfig: options.providerConfig,
          payload: { imageDataUrl: image.dataUrl, fileName: image.label },
        },
        options.signal,
      );
      ocrText = result.text;
      usage = addUsage(usage, result.usage);
      addSessionTokenUsage(result.usage);
      await setCachedOcr(image.sha256, ocrText);
    }

    if (ocrText.trim()) {
      combinedText += `\n\n[Nội dung ảnh: ${image.label}]\n${ocrText}`;
    }

    options.onProgress?.({
      stage: `Đã trích xuất xong ${index + 1}/${images.length} ảnh`,
      current: index + 1,
      total: images.length,
      tokensUsed: usage.totalTokens,
    });
  }

  combinedText = normalizeExtractedText(combinedText);
  const chunks = splitIntoSemanticChunks(combinedText, 5400);
  if (!chunks.length) {
    throw new Error('Không có nội dung văn bản hợp lệ để tạo câu hỏi.');
  }

  const batches = planQuizBatches(
    chunks,
    options.questionCount,
    options.difficulty,
    12,
  );
  const questions: QuizQuestion[] = [];
  let insufficientSource = false;
  const stemsByChunk = new Map<number, Set<string>>();
  const exactQuestions = new Set<string>();

  for (let index = 0; index < batches.length; index += 1) {
    if (options.signal?.aborted) {
      throw new DOMException('Đã hủy quá trình tạo đề.', 'AbortError');
    }

    const batch = batches[index];
    const avoidStems = stemsByChunk.get(batch.chunkIndex) ?? new Set<string>();
    stemsByChunk.set(batch.chunkIndex, avoidStems);

    options.onProgress?.({
      stage: `Đang tạo câu hỏi đợt ${index + 1}/${batches.length} (${questions.length}/${options.questionCount} câu)…`,
      current: index,
      total: batches.length,
      tokensUsed: usage.totalTokens,
    });

    const response = await callAiEndpoint<AiGenerateResponse>(
      {
        action: 'generate',
        providerConfig: options.providerConfig,
        payload: {
          chunkText: batch.chunkText,
          count: batch.count,
          difficulty: options.difficulty,
          difficultyCounts: batch.difficultyCounts,
          language: options.language,
          avoidStems: [...avoidStems],
          subjectHint: options.subject.trim() || undefined,
        },
      },
      options.signal,
    );

    usage = addUsage(usage, response.usage);
    addSessionTokenUsage(response.usage);
    if (response.insufficient) insufficientSource = true;

    for (const question of response.questions) {
      const exact = question.question.trim().toLowerCase();
      const signature = extractStemSignature(question.question);
      if (exactQuestions.has(exact) || (signature && avoidStems.has(signature))) {
        continue;
      }
      exactQuestions.add(exact);
      if (signature) avoidStems.add(signature);
      questions.push({
        ...question,
        id: `q-${questions.length + 1}-${question.id}`,
      });
    }

    options.onProgress?.({
      stage: `Đã tạo ${Math.min(questions.length, options.questionCount)}/${options.questionCount} câu…`,
      current: index + 1,
      total: batches.length,
      tokensUsed: usage.totalTokens,
    });
  }

  const selectedQuestions = questions.slice(0, options.questionCount);
  if (selectedQuestions.length === 0) {
    throw new Error(
      'Tài liệu chưa đủ dữ kiện rõ ràng để tạo câu hỏi bám sát nội dung.',
    );
  }

  const sourceNames = options.documents.map((doc) => doc.name);
  if (options.pastedText.trim()) {
    sourceNames.push('Văn bản dán trực tiếp');
  }

  const defaultTitle =
    options.documents[0]?.name.replace(/\.[^.]+$/, '') || 'Đề luyện tập mới';

  return {
    id: `quiz-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    title: options.title.trim() || defaultTitle,
    subject: options.subject.trim() || 'Tổng hợp',
    createdAt: Date.now(),
    sourceNames,
    sourceSummary: combinedText.slice(0, 260),
    difficulty: options.difficulty,
    timeLimitMinutes: options.timeLimitMinutes,
    mode: options.mode,
    language: options.language,
    questions: selectedQuestions,
    tokenUsage: usage,
    insufficientSource: selectedQuestions.length < options.questionCount || insufficientSource,
    insufficientNote:
      selectedQuestions.length < options.questionCount
        ? `Tài liệu hiện có chỉ đủ dữ kiện bám sát để tạo ${selectedQuestions.length}/${options.questionCount} câu hỏi (không lấy thông tin ngoài tài liệu).`
        : undefined,
  };
}
