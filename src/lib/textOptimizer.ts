import type { DifficultyLevel, BatchDifficultyCounts } from '../types/ai';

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
