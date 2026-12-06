import type { QuizSet } from '../types/ai';

export function buildShareUrl(shareId: string): string {
  return `${window.location.origin}/de/${encodeURIComponent(shareId)}`;
}

export function extractShareIdFromLocation(loc: {
  pathname: string;
  search: string;
}): string | null {
  const pathMatch = loc.pathname.match(/\/de\/([a-zA-Z0-9_-]{4,32})(?:\/|$)/);
  if (pathMatch) return pathMatch[1];

  const queryId = new URLSearchParams(loc.search).get('de');
  return queryId && /^[a-zA-Z0-9_-]{4,32}$/.test(queryId) ? queryId : null;
}

export async function publishSharedQuiz(quiz: QuizSet): Promise<string> {
  const response = await fetch('/api/quizzes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ quiz }),
  });

  const data = (await response.json()) as {
    ok?: boolean;
    shareId?: string;
    error?: string;
  };

  if (!response.ok || typeof data.shareId !== 'string') {
    throw new Error(data.error ?? 'Không thể tạo đường dẫn chia sẻ cho bộ đề.');
  }

  return data.shareId;
}

export async function fetchSharedQuiz(shareId: string): Promise<QuizSet> {
  const response = await fetch(
    `/api/quizzes?id=${encodeURIComponent(shareId)}`,
  );

  const data = (await response.json()) as {
    ok?: boolean;
    quiz?: QuizSet;
    error?: string;
  };

  if (!response.ok || !data.quiz) {
    throw new Error(data.error ?? 'Không tìm thấy bộ đề chia sẻ.');
  }

  return data.quiz;
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to textarea copy fallback.
  }

  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();

  try {
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    document.body.removeChild(textarea);
  }
}
