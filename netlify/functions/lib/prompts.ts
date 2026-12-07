import type {
  AiGeneratePayload,
  AiScopePayload,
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

  return `Generate 4-option MCQs grounded STRICTLY in <doc>. Zero outside facts or guesses. Output ONLY raw valid JSON (no markdown fences, no prose): {"insufficient":bool,"items":[{"q":str,"o":[str,str,str,str],"a":0|1|2|3,"d":1|2|3,"e":str,"r":str,"loc":str,"img"?:str}]}. Rules: d: 1=easy recall, 2=medium comprehension, 3=hard application/nuance from <doc>. e: concise yet detailed 2-3 sentences in ${langRule} explaining why the answer is correct and distractors fail using <doc>. r: short 5-14 word quote from <doc>. loc: concise location in <doc> (e.g. "Trang 4 · Mục II.b - Vùng biển" or "Bài 1 · Phần I") so students know where to look up WITHOUT giving away the answer. img: ONLY if <images> is provided and a question directly asks about that figure/diagram/map, set "img" to its exact ID (e.g. "IMG_1") and phrase the question naturally ("Quan sát hình dưới đây..."); otherwise omit "img". If <doc> lacks enough distinct facts for count unique questions, return fewer grounded items and set insufficient=true. Keep math in $...$/$$...$$ and code in backticks.`;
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
  if (payload.scopeHint?.trim()) {
    lines.push(`strict scope instruction: ${payload.scopeHint.trim()}`);
  }
  if (payload.availableImages?.length) {
    lines.push(
      `image requirement: when relevant to <doc>, include 1-${Math.min(2, payload.availableImages.length)} question(s) referencing a figure in <images> by setting "img" to its exact ID (e.g. "IMG_1") and asking naturally ("Quan sát hình dưới đây...").`,
      `<images>\n${payload.availableImages
        .map((img) => `${img.id}: ${img.desc}`)
        .join('\n')}\n</images>`,
    );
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

export function buildScopePrompt(payload: AiScopePayload): {
  system: string;
  user: string;
} {
  const system =
    'Select which document section IDs match the user scope instruction. Output ONLY raw valid JSON: {"includeIds":["sec-1","sec-2"]}. Include every section requested and exclude any sections the user wants skipped. Never invent IDs.';
  const outlineText = payload.outline
    .map((s) => `${s.id} | ${s.pageHint ? `[${s.pageHint}] ` : ''}${s.title}`)
    .join('\n');
  const user = `instruction: ${payload.instruction}\n<outline>\n${outlineText}\n</outline>`;
  return { system, user };
}

export function parseScopeResponse(rawText: string, validIds: string[]): string[] {
  const validSet = new Set(validIds);
  const cleaned = sanitizeJsonText(
    rawText
      .replace(/^\s*```(?:json)?\s*/i, '')
      .replace(/\s*```\s*$/, '')
      .trim(),
  );
  const candidates = findJsonCandidates(cleaned);
  for (const cand of candidates) {
    try {
      const parsed = JSON.parse(cand) as { includeIds?: unknown; include?: unknown };
      const list = Array.isArray(parsed.includeIds)
        ? parsed.includeIds
        : Array.isArray(parsed.include)
          ? parsed.include
          : null;
      if (list) {
        return list
          .map((id) => String(id).trim())
          .filter((id) => validSet.has(id));
      }
    } catch {
      // Try next candidate
    }
  }
  return [];
}

export function buildOcrPrompt(): string {
  return 'Extract the key study content, definitions, rules, handwritten notes, diagram labels, and formulas ($...$) from this page concisely in its original language. Omit decorative headers or page numbers. Output clean study text only (no commentary).';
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

function salvageCompleteItems(raw: string): unknown[] {
  const itemsStart = raw.indexOf('"items"');
  const searchFrom = itemsStart >= 0 ? itemsStart : 0;
  const arrStart = raw.indexOf('[', searchFrom);
  if (arrStart < 0) return [];

  const salvaged: unknown[] = [];
  let inString = false;
  let escaped = false;
  let depth = 0;
  let objStart = -1;

  for (let i = arrStart + 1; i < raw.length; i += 1) {
    const ch = raw[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === '{') {
      if (depth === 0) objStart = i;
      depth += 1;
    } else if (ch === '}') {
      if (depth > 0) {
        depth -= 1;
        if (depth === 0 && objStart >= 0) {
          try {
            salvaged.push(JSON.parse(raw.slice(objStart, i + 1)));
          } catch {
            // Ignore malformed item
          }
          objStart = -1;
        }
      }
    } else if (ch === ']' && depth === 0) {
      break;
    }
  }
  return salvaged;
}

function sanitizeJsonText(raw: string): string {
  // Escape raw control chars & lone backslashes inside JSON string literals,
  // and remove trailing commas before } or ].
  let out = '';
  let inString = false;
  let i = 0;

  while (i < raw.length) {
    const ch = raw[i];
    if (!inString) {
      if (ch === '"') inString = true;
      out += ch;
      i += 1;
      continue;
    }

    if (ch === '\\') {
      const next = raw[i + 1];
      if (
        next &&
        ('"\\/bfnrt'.includes(next) ||
          (next === 'u' && /^[0-9a-fA-F]{4}$/.test(raw.slice(i + 2, i + 6))))
      ) {
        out += ch + next;
        i += 2;
      } else {
        // Double-escape lone LaTeX backslashes like \mathrm or \rightarrow
        out += '\\\\';
        i += 1;
      }
      continue;
    }

    if (ch === '"') {
      inString = false;
      out += ch;
      i += 1;
      continue;
    }

    if (ch === '\n') {
      out += '\\n';
    } else if (ch === '\r') {
      out += '\\r';
    } else if (ch === '\t') {
      out += '\\t';
    } else if (ch.charCodeAt(0) < 0x20) {
      out += ' ';
    } else {
      out += ch;
    }
    i += 1;
  }

  return out.replace(/,\s*([}\]])/g, '$1');
}

export function parseQuizBatchResponse(
  rawText: string,
  idPrefix?: string,
  validImageIds?: Set<string>,
): { questions: QuizQuestion[]; insufficient: boolean } {
  const unfenced = sanitizeJsonText(
    rawText
      .replace(/^\s*```(?:json)?\s*/i, '')
      .replace(/\s*```\s*$/, '')
      .trim(),
  );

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

  let items: unknown[] = [];
  let insufficient = false;

  if (parseSucceeded) {
    const root = parsed as { items?: unknown; insufficient?: unknown } | unknown[];
    items = Array.isArray(root)
      ? root
      : root && typeof root === 'object' && Array.isArray(root.items)
        ? root.items
        : [];
    insufficient =
      !Array.isArray(root) &&
      Boolean(root && typeof root === 'object' && root.insufficient === true);
  } else {
    items = salvageCompleteItems(unfenced);
    if (items.length === 0) {
      throw new Error('Hệ thống gặp trục trặc tạm thời khi tổng hợp câu hỏi. Vui lòng thử lại.');
    }
  }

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

    const rawLoc = typeof record.loc === 'string' ? record.loc.trim() : '';
    const rawImg = typeof record.img === 'string' ? record.img.trim() : '';
    const imageId =
      rawImg && (!validImageIds || validImageIds.has(rawImg))
        ? rawImg
        : undefined;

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
      ...(rawLoc ? { sourceLocation: rawLoc } : {}),
      ...(imageId ? { imageId } : {}),
    });
  }

  if (questions.length === 0 && !insufficient) {
    throw new Error('Không tổng hợp được câu hỏi phù hợp từ đoạn tài liệu này. Vui lòng thử lại.');
  }

  return { questions, insufficient };
}
