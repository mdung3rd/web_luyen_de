import type {
  DifficultyLevel,
  BatchDifficultyCounts,
  DocumentSection,
} from '../types/ai';

export function normalizeExtractedText(raw: string): string {
  return raw
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ')
    .split('\n')
    .map((line) => {
      const withoutLeaders = line.replace(/\.{4,}\s*\d*\s*$/, '').trim();
      if (/^(?:(?:page|trang)\s*)?\d+\s*(?:\/\s*\d+)?$/i.test(withoutLeaders)) {
        return '';
      }
      return withoutLeaders.replace(/[ \t]+/g, ' ');
    })
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function stripRepeatedPdfLines(pages: string[]): string {
  if (pages.length === 0) return '';

  const threshold = Math.max(3, Math.ceil(pages.length * 0.45));
  const occurrences = new Map<string, Set<number>>();

  pages.forEach((page, pageIndex) => {
    const lines = page.replace(/\r\n?/g, '\n').split('\n');
    const candidates = new Set([...lines.slice(0, 3), ...lines.slice(-3)]);
    for (const rawLine of candidates) {
      const line = rawLine.trim();
      if (line.length < 3 || line.length > 90) continue;
      const key = line.toLowerCase();
      if (!occurrences.has(key)) occurrences.set(key, new Set());
      occurrences.get(key)!.add(pageIndex);
    }
  });

  const repeated = new Set(
    [...occurrences.entries()]
      .filter(([, pageIndices]) => pageIndices.size >= threshold)
      .map(([line]) => line),
  );

  const cleaned = pages.map((page) =>
    page
      .replace(/\r\n?/g, '\n')
      .split('\n')
      .filter((line) => !repeated.has(line.trim().toLowerCase()))
      .join('\n'),
  );

  return normalizeExtractedText(cleaned.join('\n\n'));
}

export function estimateTokenCount(text: string): number {
  return Math.ceil(text.length / 3.6);
}

function splitLongText(text: string, maxChars: number): string[] {
  const result: string[] = [];
  let remaining = text.trim();

  while (remaining.length > maxChars) {
    const limit = Math.min(maxChars, remaining.length);
    const slice = remaining.slice(0, limit);
    let cut = Math.max(
      slice.lastIndexOf('\n'),
      slice.lastIndexOf('. '),
      slice.lastIndexOf('! '),
      slice.lastIndexOf('? '),
      slice.lastIndexOf('; '),
    );

    if (cut > 0) {
      const delimiterLength = slice.slice(cut, cut + 2).match(/^[.!?;] /) ? 2 : 1;
      cut += delimiterLength;
    } else {
      cut = slice.lastIndexOf(' ');
      if (cut <= 0) cut = limit;
    }

    const piece = remaining.slice(0, cut).trim();
    if (!piece) {
      result.push(remaining.slice(0, limit));
      remaining = remaining.slice(limit).trim();
    } else {
      result.push(piece);
      remaining = remaining.slice(cut).trim();
    }
  }

  if (remaining) result.push(remaining);
  return result;
}

export function splitIntoSemanticChunks(text: string, maxChars = 5400): string[] {
  const normalized = normalizeExtractedText(text);
  if (!normalized) return [];

  const limit = Math.max(200, Math.floor(maxChars));
  const paragraphs = normalized.split(/\n\n+/);
  const chunks: string[] = [];
  let current = '';

  const flush = () => {
    if (current.trim()) chunks.push(current.trim());
    current = '';
  };

  for (const paragraph of paragraphs) {
    if (paragraph.length > limit) {
      flush();
      chunks.push(...splitLongText(paragraph, limit));
      continue;
    }

    const candidate = current ? `${current}\n\n${paragraph}` : paragraph;
    if (candidate.length <= limit) {
      current = candidate;
    } else {
      flush();
      current = paragraph;
    }
  }

  flush();
  return chunks.filter(Boolean);
}

export function allocateMixedDifficulties(count: number): BatchDifficultyCounts {
  const n = Math.max(0, Math.floor(count));
  if (n === 0) return { easy: 0, medium: 0, hard: 0 };
  if (n === 1) return { easy: 0, medium: 1, hard: 0 };
  if (n === 2) return { easy: 1, medium: 1, hard: 0 };

  let easy = Math.floor(n * 0.3);
  let medium = Math.floor(n * 0.45);
  let hard = n - easy - medium;

  easy = Math.max(1, easy);
  medium = Math.max(1, medium);
  hard = Math.max(1, hard);

  while (easy + medium + hard > n) {
    if (hard > 1) hard -= 1;
    else if (medium > 1) medium -= 1;
    else easy -= 1;
  }
  while (easy + medium + hard < n) medium += 1;

  return { easy, medium, hard };
}

export interface PlannedBatch {
  batchIndex: number;
  chunkIndex: number;
  chunkText: string;
  count: number;
  difficultyCounts?: BatchDifficultyCounts;
}

export function planQuizBatches(
  chunks: string[],
  totalQuestions: number,
  difficulty: DifficultyLevel,
  maxPerBatch = 12,
): PlannedBatch[] {
  if (chunks.length === 0) return [];

  const total = Math.min(100, Math.max(1, Math.floor(totalQuestions)));
  const batchLimit = Math.max(1, Math.floor(maxPerBatch));
  const assignments: Array<{ chunkIndex: number; text: string; count: number }> = [];

  if (total < chunks.length) {
    const selected = Array.from({ length: total }, (_, i) =>
      Math.floor((i * chunks.length) / total),
    );

    let group: Array<{ chunkIndex: number; text: string; count: number }> = [];
    let groupLength = 0;
    const flush = () => {
      if (group.length) {
        assignments.push({
          chunkIndex: group[0].chunkIndex,
          text: group.map((item) => item.text).join('\n\n'),
          count: group.reduce((sum, item) => sum + item.count, 0),
        });
      }
      group = [];
      groupLength = 0;
    };

    for (const index of selected) {
      const previous = group[group.length - 1];
      const text = chunks[index];
      const isConsecutive = previous && index === previous.chunkIndex + 1;
      if (
        group.length &&
        (!isConsecutive ||
          group.reduce((sum, item) => sum + item.count, 0) >= batchLimit ||
          groupLength + text.length + 2 > 6500)
      ) {
        flush();
      }
      group.push({ chunkIndex: index, text, count: 1 });
      groupLength += text.length + (group.length > 1 ? 2 : 0);
    }
    flush();
  } else {
    const lengths = chunks.map((chunk) => Math.max(1, chunk.length));
    const sumLengths = lengths.reduce((sum, length) => sum + length, 0);
    const counts = chunks.map(() => 1);
    let remaining = total - chunks.length;

    const extras = chunks.map((_, i) =>
      Math.max(0, Math.floor((total * lengths[i]) / sumLengths) - 1),
    );
    for (let i = 0; i < extras.length; i += 1) {
      const assigned = Math.min(remaining, extras[i]);
      counts[i] += assigned;
      remaining -= assigned;
    }

    const fractions = chunks
      .map((_, i) => {
        const exact = (total * lengths[i]) / sumLengths;
        return { i, fraction: exact - Math.floor(exact) };
      })
      .sort((a, b) => b.fraction - a.fraction || a.i - b.i);

    for (let i = 0; remaining > 0; i += 1, remaining -= 1) {
      counts[fractions[i % fractions.length].i] += 1;
    }

    chunks.forEach((chunk, chunkIndex) => {
      let left = counts[chunkIndex];
      while (left > 0) {
        const count = Math.min(left, batchLimit);
        assignments.push({ chunkIndex, text: chunk, count });
        left -= count;
      }
    });
  }

  const batches: PlannedBatch[] = assignments.map((item, batchIndex) => ({
    batchIndex,
    chunkIndex: item.chunkIndex,
    chunkText: item.text,
    count: item.count,
  }));

  if (difficulty === 'mixed' && batches.length) {
    const quotas = allocateMixedDifficulties(total);
    let easy = 0;
    let medium = 0;
    let hard = 0;
    let step = 0;

    for (const batch of batches) {
      const counts: BatchDifficultyCounts = { easy: 0, medium: 0, hard: 0 };
      for (let j = 0; j < batch.count; j += 1) {
        step += 1;
        const eDeficit = (quotas.easy * step) / total - easy;
        const mDeficit = (quotas.medium * step) / total - medium;
        const hDeficit = (quotas.hard * step) / total - hard;

        if (eDeficit >= mDeficit && eDeficit >= hDeficit && easy < quotas.easy) {
          counts.easy += 1;
          easy += 1;
        } else if (mDeficit >= hDeficit && medium < quotas.medium) {
          counts.medium += 1;
          medium += 1;
        } else if (hard < quotas.hard) {
          counts.hard += 1;
          hard += 1;
        } else if (easy < quotas.easy) {
          counts.easy += 1;
          easy += 1;
        } else {
          counts.medium += 1;
          medium += 1;
        }
      }
      batch.difficultyCounts = counts;
    }
  }

  return batches;
}

export function extractStemSignature(question: string): string {
  return question
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 8)
    .join(' ');
}

function normalizeVietnamese(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase();
}

export function extractDocumentOutline(text: string): DocumentSection[] {
  const headings: Array<{ title: string; pageHint?: string; startOffset: number }> = [];
  let pageHint: string | undefined;
  let offset = 0;

  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    const marker = trimmed.match(/^\[(Trang|Slide)\s+(\d+)\]/i);
    if (marker) {
      pageHint = `${marker[1][0].toUpperCase()}${marker[1].slice(1).toLowerCase()} ${marker[2]}`;
    }

    const isTopLevel =
      /^(?:CHỦ ĐỀ|CHƯƠNG|PHẦN|NỘI DUNG|BÀI|TOPIC|CHAPTER|UNIT|PART)\s+[\dIVXLCDM]+/i.test(
        trimmed,
      );
    const isHeading =
      isTopLevel ||
      /^[IVXLCDM]+\.\s+\S.{2,110}$/.test(trimmed) ||
      /^#{1,3}\s+\S.{1,110}$/.test(trimmed) ||
      /^\[Slide\s+\d+\]/i.test(trimmed);

    if (
      isHeading &&
      trimmed.length <= 130 &&
      (!trimmed.endsWith('.') || isTopLevel)
    ) {
      headings.push({
        title: trimmed.replace(/^#{1,3}\s+/, ''),
        pageHint,
        startOffset: offset,
      });
    }
    offset += line.length + 1;
  }

  const kept =
    headings.length > 36
      ? headings.filter((h) =>
          /^(?:CHỦ ĐỀ|CHƯƠNG|PHẦN|BÀI|TOPIC|CHAPTER|UNIT|PART)\s+/i.test(h.title) ||
          /^[IVXLCDM]+\.\s+/.test(h.title),
        )
      : headings;

  if (kept.length < 2) return [];

  return kept.map((heading, index) => {
    const endOffset = kept[index + 1]?.startOffset ?? text.length;
    return {
      id: `sec-${index + 1}`,
      title: heading.title,
      pageHint: heading.pageHint,
      startOffset: heading.startOffset,
      endOffset,
      charCount: Math.max(0, endOffset - heading.startOffset),
    };
  });
}

export function filterTextByOutline(
  text: string,
  sections: DocumentSection[],
  selectedIds: string[],
): string {
  if (selectedIds.length === 0 || sections.length === 0) return text;

  const selected = new Set(selectedIds);
  const parts = sections
    .filter((section) => selected.has(section.id))
    .map((section) => {
      const prefix = section.pageHint ? `[${section.pageHint}]\n` : '';
      return `${prefix}${text.slice(section.startOffset, section.endOffset).trim()}`;
    })
    .filter(Boolean);

  return parts.length > 0 ? parts.join('\n\n') : text;
}

const SCOPE_STOPWORDS = new Set([
  'tao', 'bo', 'de', 'cau', 'hoi', 'bao', 'gom', 'noi', 'dung', 'cua', 'cac',
  'phan', 'chu', 'chuong', 'bai', 'muc', 'chi', 'lay', 'khong', 'qua', 'tru',
  'ngoai', 'nhung', 'lien', 'quan', 'den', 'con', 'lai', 'thi', 'va', 'hoac',
  'voi', 'trong', 'tai', 'lieu', 'nay', 've', 'skip', 'exclude', 'only',
]);

export function tryLocalScopeMatch(
  sections: DocumentSection[],
  instruction: string,
): string[] | null {
  if (sections.length === 0 || !instruction.trim()) return null;

  const normInst = normalizeVietnamese(instruction);
  const excludePattern = /\b(?:bo qua|khong lay|khong tao|tru|ngoai tru|skip|exclude)\b/;
  const hasExclusion = excludePattern.test(normInst);
  const hasInclusion = /\b(?:chi|bao gom|gom|phan|chu de|chuong|bai|muc|slide|noi dung)\b/.test(
    normInst,
  );
  if (!hasExclusion && !hasInclusion) return null;

  const clauses = normInst
    .split(/(?=\b(?:bo qua|khong lay|khong tao|tru|ngoai tru|skip|exclude)\b)|[;\n]+|\bnhung\b/)
    .map((c) => c.trim())
    .filter(Boolean);

  const numPat = '(?:\\d+|[ivxlcdm]+)';
  const kwPat = '(chu de|chuong|phan|noi dung|bai|topic|chapter|unit|part|section|slide|muc)';

  const matchClause = (clause: string): Set<string> => {
    const hits = new Set<string>();
    const refRegex = new RegExp(
      `${kwPat}\\s+(${numPat}(?:\\s*(?:,|va|and|&|/|-)\\s*${numPat})*)`,
      'gi',
    );
    let m: RegExpExecArray | null;

    while ((m = refRegex.exec(clause))) {
      const kw = m[1];
      const values = m[2].match(new RegExp(numPat, 'gi')) ?? [];
      for (const rawVal of values) {
        const val = rawVal.toLowerCase();
        for (const section of sections) {
          const title = normalizeVietnamese(section.title);
          const leadingNum = title.match(/\b(?:\d+|[ivxlcdm]+)\b/g) ?? [];
          const kwMatch =
            kw === 'phan' || kw === 'muc'
              ? title.includes(kw) || /^[ivxlcdm]+\./.test(title)
              : title.includes(kw);
          if (kwMatch && leadingNum.some((n) => n === val)) {
            hits.add(section.id);
          }
        }
      }
    }

    const leftover = clause.replace(refRegex, ' ');
    const words = (leftover.match(/[a-z0-9]+/g) ?? []).filter(
      (w) => w.length >= 4 && !SCOPE_STOPWORDS.has(w),
    );
    for (const word of words) {
      for (const section of sections) {
        if (normalizeVietnamese(section.title).includes(word)) {
          hits.add(section.id);
        }
      }
    }

    return hits;
  };

  const includeClauses: string[] = [];
  const excludeClauses: string[] = [];
  for (const clause of clauses) {
    if (excludePattern.test(clause)) excludeClauses.push(clause);
    else includeClauses.push(clause);
  }

  const included = new Set<string>();
  if (includeClauses.length > 0) {
    for (const c of includeClauses) {
      for (const id of matchClause(c)) included.add(id);
    }
  }
  if (included.size === 0 && hasExclusion) {
    for (const section of sections) included.add(section.id);
  }
  for (const c of excludeClauses) {
    for (const id of matchClause(c)) included.delete(id);
  }

  const result = sections.filter((s) => included.has(s.id)).map((s) => s.id);
  return result.length > 0 && result.length < sections.length ? result : null;
}

export function findSourceExcerpt(
  fullText: string,
  reference: string,
  location?: string,
): string {
  const cleanTokens = (value: string) =>
    normalizeVietnamese(value)
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 1);

  let paragraphs = fullText
    .split(/\n\s*\n+/)
    .map((p) => p.trim())
    .filter((p) => p.length >= 15);

  if (paragraphs.length <= 1 && fullText.length > 420) {
    paragraphs = [];
    for (let start = 0; start < fullText.length; start += 340) {
      paragraphs.push(fullText.slice(start, start + 420).trim());
    }
  }

  const refNorm = cleanTokens(reference).join(' ');
  const refWords = cleanTokens(reference);
  const locWords = cleanTokens(location ?? '');
  let best = '';
  let bestScore = 0;

  for (const paragraph of paragraphs) {
    const pNorm = cleanTokens(paragraph).join(' ');
    let score = 0;
    for (const w of refWords) {
      if (pNorm.includes(w)) score += 3;
    }
    for (const w of locWords) {
      if (pNorm.includes(w)) score += 1;
    }
    if (refNorm.length >= 6 && pNorm.includes(refNorm)) {
      score += 12;
    }
    if (score > bestScore) {
      bestScore = score;
      best = paragraph;
    }
  }

  if (bestScore === 0) return '';
  return best.length <= 420 ? best : `${best.slice(0, 419).trimEnd()}…`;
}
