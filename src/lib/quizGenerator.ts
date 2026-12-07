import {
  isImageQuestionSubject,
  type AiGenerateResponse,
  type AiOcrResponse,
  type AiRequestBody,
  type AiScopeResponse,
  type AiTestResponse,
  type ClientProviderConfig,
  type DifficultyLevel,
  type ExtractedImageAsset,
  type QuestionLanguage,
  type QuizMode,
  type QuizQuestion,
  type QuizSet,
  type TimeLimitMinutes,
  type TokenUsage,
} from '../types/ai';
import type { ParsedDocument } from './docParsers';
import { runLocalOcr } from './localOcr';
import { addSessionTokenUsage, getCachedOcr, setCachedOcr } from './storage';
import {
  extractDocumentOutline,
  extractStemSignature,
  filterTextByOutline,
  findSourceExcerpt,
  normalizeExtractedText,
  planQuizBatches,
  splitIntoSemanticChunks,
  tryLocalScopeMatch,
} from './textOptimizer';

const SERVER_BUSY_MESSAGE =
  'Hệ thống đang bận hoặc kết nối bị gián đoạn. Vui lòng thử lại sau vài giây.';

function extractErrorField(value: unknown): string | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const record = value as Record<string, unknown>;
  if (record.ok === true) return undefined;
  for (const key of ['error', 'errorMessage', 'message']) {
    if (typeof record[key] === 'string' && record[key].trim()) {
      return record[key].trim();
    }
  }
  return undefined;
}

export async function parseAiEndpointResponse<T>(res: Response): Promise<T> {
  const contentType = res.headers.get('content-type')?.toLowerCase() ?? '';
  let resultEnvelope: { status?: number; data?: unknown } | undefined;
  let directPayload: unknown;

  if (contentType.includes('application/x-ndjson')) {
    const lines: string[] = [];
    if (res.body?.getReader) {
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      try {
        while (true) {
          const { done, value } = await reader.read();
          buffer += decoder.decode(value, { stream: !done });
          const parts = buffer.split(/\r?\n/);
          buffer = parts.pop() ?? '';
          lines.push(...parts);
          if (done) break;
        }
        if (buffer.trim()) lines.push(buffer);
      } finally {
        reader.releaseLock();
      }
    } else {
      lines.push(...(await res.text()).split(/\r?\n/));
    }

    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const parsed = JSON.parse(line) as { type?: string; status?: number; data?: unknown };
        if (parsed?.type === 'result') {
          resultEnvelope = parsed;
        }
      } catch {
        // Ignore partial or non-JSON keepalive lines
      }
    }
  } else {
    const raw = await res.text();
    try {
      directPayload = JSON.parse(raw);
    } catch {
      throw new Error(SERVER_BUSY_MESSAGE);
    }
  }

  const payload = resultEnvelope ? resultEnvelope.data : directPayload;
  if (!payload || typeof payload !== 'object') {
    throw new Error(SERVER_BUSY_MESSAGE);
  }

  const record = payload as Record<string, unknown> & { ok?: boolean };
  const envelopeStatus = resultEnvelope?.status;
  if (
    !res.ok ||
    (envelopeStatus !== undefined && (envelopeStatus < 200 || envelopeStatus >= 300)) ||
    record.ok !== true
  ) {
    throw new Error(extractErrorField(record) || SERVER_BUSY_MESSAGE);
  }

  return record as unknown as T;
}

export async function callAiEndpoint<T>(
  body: AiRequestBody,
  signal?: AbortSignal,
  retries = 1,
): Promise<T> {
  let lastError: unknown;
  const maxAttempts = body.action === 'test' ? 1 : Math.max(1, retries + 1);

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    if (signal?.aborted) {
      throw new DOMException('Đã hủy quá trình xử lý.', 'AbortError');
    }
    try {
      const res = await fetch('/api/ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal,
      });

      return await parseAiEndpointResponse<T>(res);
    } catch (error) {
      lastError = error;
      if (
        signal?.aborted ||
        (error instanceof DOMException && error.name === 'AbortError') ||
        attempt === maxAttempts - 1
      ) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 900));
    }
  }

  throw lastError instanceof Error ? lastError : new Error(SERVER_BUSY_MESSAGE);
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
  scopePrompt?: string;
  selectedSectionIds?: string[];
  selectedAssets?: ExtractedImageAsset[];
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

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      while (true) {
        const index = nextIndex;
        nextIndex += 1;
        if (index >= items.length) return;
        results[index] = await worker(items[index], index);
      }
    }),
  );

  return results;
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

  const ocrSummaryBySha = new Map<string, string>();
  const images = options.documents.flatMap((doc) => doc.pendingImages);
  if (images.length > 0) {
    let completedImages = 0;
    options.onProgress?.({
      stage: `Đang đọc nội dung từ ${images.length} ảnh tài liệu…`,
      current: 0,
      total: images.length,
      tokensUsed: usage.totalTokens,
    });

    const imageTexts = await mapWithConcurrency(images, 2, async (image) => {
      if (options.signal?.aborted) {
        throw new DOMException('Đã hủy quá trình tạo đề.', 'AbortError');
      }

      const cachedText = await getCachedOcr(image.sha256);
      let ocrText: string;

      if (cachedText !== null) {
        ocrText = cachedText;
      } else if (options.useLocalOcr) {
        ocrText = await runLocalOcr(image.dataUrl);
        await setCachedOcr(image.sha256, ocrText);
      } else {
        try {
          const result = await callAiEndpoint<AiOcrResponse>(
            {
              action: 'ocr',
              providerConfig: options.providerConfig,
              payload: { imageDataUrl: image.dataUrl, fileName: image.label },
            },
            options.signal,
            2,
          );
          ocrText = result.text;
          usage = addUsage(usage, result.usage);
          addSessionTokenUsage(result.usage);
          await setCachedOcr(image.sha256, ocrText);
        } catch (err) {
          // If we already have substantial extracted text (e.g., 33-page PDF with 1 diagram page),
          // skip a single failing diagram image gracefully instead of aborting the whole quiz.
          if (combinedText.trim().length >= 300) {
            ocrText = '';
          } else {
            throw err;
          }
        }
      }

      completedImages += 1;
      options.onProgress?.({
        stage: `Đã đọc xong ${completedImages}/${images.length} ảnh tài liệu…`,
        current: completedImages,
        total: images.length,
        tokensUsed: usage.totalTokens,
      });

      if (ocrText.trim()) {
        ocrSummaryBySha.set(
          image.sha256,
          ocrText.trim().replace(/\s+/g, ' ').slice(0, 140),
        );
      }

      return ocrText.trim() ? `[Nội dung ảnh: ${image.label}]\n${ocrText.trim()}` : '';
    });

    const validImageText = imageTexts.filter(Boolean).join('\n\n');
    if (validImageText) {
      combinedText = combinedText
        ? `${combinedText}\n\n${validImageText}`
        : validImageText;
    }
  }

  const fullNormalizedText = normalizeExtractedText(combinedText);
  let workingText = fullNormalizedText;
  const trimmedScope = options.scopePrompt?.trim() ?? '';
  const outline = extractDocumentOutline(fullNormalizedText);

  if (options.selectedSectionIds && options.selectedSectionIds.length > 0 && outline.length > 0) {
    const filtered = filterTextByOutline(fullNormalizedText, outline, options.selectedSectionIds);
    if (filtered.trim().length >= 80) {
      workingText = filtered;
    }
  } else if (trimmedScope && outline.length >= 2) {
    let matchedIds = tryLocalScopeMatch(outline, trimmedScope);
    if (matchedIds === null) {
      options.onProgress?.({
        stage: 'Đang xác định phạm vi nội dung theo yêu cầu…',
        current: 0,
        total: 1,
        tokensUsed: usage.totalTokens,
      });
      try {
        const scopeRes = await callAiEndpoint<AiScopeResponse>(
          {
            action: 'scope',
            providerConfig: options.providerConfig,
            payload: {
              outline: outline.map(({ id, title, pageHint }) => ({ id, title, pageHint })),
              instruction: trimmedScope,
            },
          },
          options.signal,
          1,
        );
        usage = addUsage(usage, scopeRes.usage);
        addSessionTokenUsage(scopeRes.usage);
        matchedIds = scopeRes.includeIds;
      } catch {
        // Non-fatal: fall back to passing scopeHint directly to question generation
        matchedIds = [];
      }
    }
    if (matchedIds && matchedIds.length > 0) {
      const filtered = filterTextByOutline(fullNormalizedText, outline, matchedIds);
      if (filtered.trim().length >= 80) {
        workingText = filtered;
      }
    }
  }

  const allowImageQuestions = isImageQuestionSubject(options.subject);
  const activeAssetMap = new Map<string, ExtractedImageAsset>();
  const availableImages: Array<{ id: string; desc: string }> = [];
  if (allowImageQuestions && options.selectedAssets && options.selectedAssets.length > 0) {
    const capped = options.selectedAssets.slice(0, 12);
    capped.forEach((asset, idx) => {
      const normalizedId = `IMG_${idx + 1}`;
      activeAssetMap.set(normalizedId, asset);
      const ocrHint = ocrSummaryBySha.get(asset.sha256);
      const descParts = [
        asset.pageOrSlide,
        ocrHint || asset.captionHint || asset.label,
      ].filter(Boolean);
      availableImages.push({
        id: normalizedId,
        desc: descParts.join(' — ').slice(0, 160),
      });
    });
  }

  const chunks = splitIntoSemanticChunks(workingText, 6400);
  if (!chunks.length) {
    throw new Error('Không đọc được nội dung chữ nào từ tài liệu để tạo câu hỏi.');
  }

  const batches = planQuizBatches(
    chunks,
    options.questionCount,
    options.difficulty,
    12,
  );
  const questions: QuizQuestion[] = [];
  let insufficientSource = false;
  let lastBatchError: unknown;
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
      stage: `Đang soạn câu hỏi (${questions.length}/${options.questionCount} câu)…`,
      current: index,
      total: batches.length,
      tokensUsed: usage.totalTokens,
    });

    try {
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
            scopeHint: trimmedScope || undefined,
            availableImages: availableImages.length > 0 ? availableImages : undefined,
          },
        },
        options.signal,
        2,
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
    } catch (err) {
      if (options.signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
        throw err;
      }
      lastBatchError = err;
      // Preserve questions already generated from earlier batches and continue!
    }

    options.onProgress?.({
      stage: `Đã soạn ${Math.min(questions.length, options.questionCount)}/${options.questionCount} câu…`,
      current: index + 1,
      total: batches.length,
      tokensUsed: usage.totalTokens,
    });
  }

  const selectedQuestions = questions.slice(0, options.questionCount).map((q) => {
    const validImageId = q.imageId && activeAssetMap.has(q.imageId) ? q.imageId : undefined;
    const excerpt =
      q.sourceExcerpt || findSourceExcerpt(fullNormalizedText, q.reference, q.sourceLocation);
    return {
      ...q,
      imageId: validImageId,
      sourceExcerpt: excerpt,
    };
  });
  if (selectedQuestions.length === 0) {
    if (lastBatchError instanceof Error) {
      throw lastBatchError;
    }
    throw new Error(
      'Tài liệu chưa đủ dữ kiện rõ ràng để tạo câu hỏi bám sát nội dung.',
    );
  }

  const referencedAssets: Record<string, string> = {};
  for (const q of selectedQuestions) {
    if (q.imageId) {
      const asset = activeAssetMap.get(q.imageId);
      if (asset) {
        referencedAssets[q.imageId] = asset.dataUrl;
      }
    }
  }
  const hasReferencedAssets = Object.keys(referencedAssets).length > 0;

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
    sourceSummary: workingText.slice(0, 260),
    difficulty: options.difficulty,
    timeLimitMinutes: options.timeLimitMinutes,
    mode: options.mode,
    language: options.language,
    questions: selectedQuestions,
    assets: hasReferencedAssets ? referencedAssets : undefined,
    tokenUsage: usage,
    insufficientSource: selectedQuestions.length < options.questionCount || insufficientSource,
    insufficientNote:
      selectedQuestions.length < options.questionCount
        ? `Tài liệu hiện có chỉ đủ dữ kiện bám sát để tạo ${selectedQuestions.length}/${options.questionCount} câu hỏi (không lấy thông tin ngoài tài liệu).`
        : undefined,
  };
}
