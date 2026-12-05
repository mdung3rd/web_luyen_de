import type {
  AiGeneratePayload,
  QuestionLanguage,
  QuizQuestion,
} from '../../../src/types/ai';

export function buildQuizSystemPrompt(language: QuestionLanguage): string {
  const langRule =
    language === 'vi'
      ? 'Vietnamese'
      : language === 'en'
        ? 'English'
        : 'the exact language of <doc>';

  return `Generate 4-option MCQs grounded STRICTLY in <doc>. Zero outside facts or guesses. Output ONLY raw valid JSON (no markdown fences, no prose): {"insufficient":bool,"items":[{"q":str,"o":[str,str,str,str],"a":0|1|2|3,"d":1|2|3,"e":str,"r":str}]}. Rules: d: 1=easy recall, 2=medium comprehension, 3=hard application/nuance from <doc>. e: concise yet detailed 2-3 sentences in ${langRule} explaining why the answer is correct and distractors fail using <doc>. r: short 5-14 word quote/section from <doc>. If <doc> lacks enough distinct facts for count unique questions, return fewer grounded items and set insufficient=true. Keep math in $...$/$$...$$ and code in backticks.`;
}

export function buildQuizUserPrompt(payload: AiGeneratePayload): string {
  const difficulty =
    payload.difficulty === 'mixed' && payload.difficultyCounts
      ? `difficulty: mixed (exact counts d=1:${payload.difficultyCounts.easy}, d=2:${payload.difficultyCounts.medium}, d=3:${payload.difficultyCounts.hard})`
      : `difficulty: ${payload.difficulty}`;

  const lines = [`count: ${payload.count}`, difficulty, `language: ${payload.language}`];

  if (payload.subjectHint?.trim()) {
    lines.push(`subject: ${payload.subjectHint.trim()}`);
  }
  if (payload.avoidStems?.length) {
    lines.push(
      `avoid repeating topics: ${payload.avoidStems
        .slice(-25)
        .map((stem, i) => `${i + 1})${stem}`)
        .join(';')}`,
    );
  }

  return `${lines.join('\n')}\n<doc>\n${payload.chunkText}\n</doc>`;
}

export function buildOcrPrompt(): string {
  return 'Extract all text, tables, and math formulas verbatim from the image. Write math in LaTeX ($...$ or $$...$$). Return only the clean extracted content with no commentary; do not guess unreadable parts.';
}

export function computeBatchMaxTokens(count: number): number {
  return Math.min(4096, Math.max(512, count * 220 + 180));
}

function hashString(value: string): string {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function findJsonCandidates(text: string): string[] {
  const candidates: string[] = [];
  const starts: number[] = [];
  let inString = false;
  let escaped = false;

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];

    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }

    if (char === '"') {
      inString = true;
      continue;
    }

    if (char === '{' || char === '[') {
      starts.push(i);
    } else if ((char === '}' || char === ']') && starts.length) {
      const start = starts.pop()!;
      if (starts.length === 0) {
        candidates.push(text.slice(start, i + 1));
      }
    }
  }

  // Prefer the largest top-level JSON structure first
  return candidates.sort((a, b) => b.length - a.length);
}

function parseIndex(value: unknown): 0 | 1 | 2 | 3 {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.max(0, Math.min(3, Math.trunc(num))) as 0 | 1 | 2 | 3;
}

function parseDifficulty(value: unknown): QuizQuestion['difficulty'] {
  if (value === 1 || value === '1' || value === 'easy') return 'easy';
  if (value === 3 || value === '3' || value === 'hard') return 'hard';
  return 'medium';
}

export function parseQuizBatchResponse(
  rawText: string,
  idPrefix?: string,
): { questions: QuizQuestion[]; insufficient: boolean } {
  const unfenced = rawText
    .replace(/^\s*```(?:json)?\s*/i, '')
    .replace(/\s*```\s*$/, '')
    .trim();

  const candidates = findJsonCandidates(unfenced);
  let parsed: unknown;
  let parseSucceeded = false;

  for (const candidate of candidates) {
    try {
      parsed = JSON.parse(candidate);
      parseSucceeded = true;
      break;
    } catch {
      // Try next JSON block candidate
    }
  }

  if (!parseSucceeded) {
    throw new Error('Không thể phân tích JSON câu hỏi từ phản hồi AI.');
  }

  const root = parsed as { items?: unknown; insufficient?: unknown } | unknown[];
  const items = Array.isArray(root)
    ? root
    : root && typeof root === 'object' && Array.isArray(root.items)
      ? root.items
      : [];

  const prefix = idPrefix || 'q';
  const questions: QuizQuestion[] = [];

  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    if (typeof record.q !== 'string' || !record.q.trim()) continue;
    if (
      !Array.isArray(record.o) ||
      record.o.length !== 4 ||
      !record.o.every((option) => typeof option === 'string' && option.trim())
    ) {
      continue;
    }

    const question = record.q.trim();
    const options = record.o.map((option) => (option as string).trim()) as [
      string,
      string,
      string,
      string,
    ];
    const index = questions.length + 1;

    questions.push({
      id: `${prefix}-${index}-${hashString(`${question}\u0000${options.join('\u0000')}`)}`,
      question,
      options,
      correctIndex: parseIndex(record.a),
      difficulty: parseDifficulty(record.d),
      explanation:
        typeof record.e === 'string' && record.e.trim()
          ? record.e.trim()
          : 'Đáp án này được suy ra trực tiếp từ nội dung tài liệu.',
      reference: typeof record.r === 'string' ? record.r.trim() : '',
    });
  }

  const insufficient =
    !Array.isArray(root) &&
    Boolean(root && typeof root === 'object' && root.insufficient === true);

  if (questions.length === 0 && !insufficient) {
    throw new Error('AI không trả về câu hỏi hợp lệ nào (thiếu 4 đáp án hoặc sai định dạng).');
  }

  return { questions, insufficient };
}
