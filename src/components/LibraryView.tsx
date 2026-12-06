import { useMemo, useRef, useState } from 'react';
import {
  Award,
  BookOpen,
  Check,
  Clock,
  Download,
  FileQuestion,
  History,
  Loader2,
  Play,
  RotateCcw,
  Search,
  Share2,
  Trash2,
  Upload,
} from 'lucide-react';
import type { QuizAttempt, QuizQuestion, QuizSet } from '../types/ai';
import { exportQuizzesJson, parseImportedQuizzesJson } from '../lib/storage';

interface LibraryViewProps {
  quizzes: QuizSet[];
  attempts: QuizAttempt[];
  onOpenQuiz: (quiz: QuizSet) => void;
  onStartMistakesQuiz: (wrongQuestions: QuizQuestion[], sourceQuiz: QuizSet) => void;
  onDeleteQuiz: (id: string) => void;
  onDeleteAttempt: (id: string) => void;
  onImportQuizzes: (imported: QuizSet[]) => void;
  onShareQuiz: (quiz: QuizSet) => Promise<string>;
  onGoCreate: () => void;
}

function formatDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  return `${String(Math.floor(safe / 60)).padStart(2, '0')}:${String(safe % 60).padStart(2, '0')}`;
}

function difficultyLabel(difficulty: QuizSet['difficulty']): string {
  if (difficulty === 'easy') return 'Dễ';
  if (difficulty === 'medium') return 'Trung bình';
  if (difficulty === 'hard') return 'Khó';
  return 'Hỗn hợp';
}

export default function LibraryView({
  quizzes,
  attempts,
  onOpenQuiz,
  onStartMistakesQuiz,
  onDeleteQuiz,
  onDeleteAttempt,
  onImportQuizzes,
  onShareQuiz,
  onGoCreate,
}: LibraryViewProps) {
  const [section, setSection] = useState<'quizzes' | 'attempts'>('quizzes');
  const [subjectFilter, setSubjectFilter] = useState('Tất cả');
  const [search, setSearch] = useState('');
  const [feedback, setFeedback] = useState('');
  const [feedbackError, setFeedbackError] = useState(false);
  const [sharingQuizId, setSharingQuizId] = useState<string | null>(null);
  const [copiedQuizId, setCopiedQuizId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleShare = async (quiz: QuizSet) => {
    setSharingQuizId(quiz.id);
    try {
      const url = await onShareQuiz(quiz);
      setCopiedQuizId(quiz.id);
      setFeedback(`Đã sao chép đường dẫn chia sẻ: ${url}`);
      setFeedbackError(false);
      window.setTimeout(() => {
        setCopiedQuizId((curr) => (curr === quiz.id ? null : curr));
      }, 2800);
    } catch (err) {
      setFeedback(
        err instanceof Error ? err.message : 'Không thể tạo đường dẫn chia sẻ.',
      );
      setFeedbackError(true);
    } finally {
      setSharingQuizId(null);
    }
  };

  const subjects = useMemo(
    () => [
      'Tất cả',
      ...Array.from(
        new Set(quizzes.map((q) => q.subject || 'Tổng hợp')),
      ).sort((a, b) => a.localeCompare(b, 'vi')),
    ],
    [quizzes],
  );

  const filteredQuizzes = useMemo(() => {
    const query = search.trim().toLowerCase();
    return quizzes.filter((quiz) => {
      const matchesSubject =
        subjectFilter === 'Tất cả' ||
        (quiz.subject || 'Tổng hợp') === subjectFilter;
      const matchesSearch =
        !query ||
        quiz.title.toLowerCase().includes(query) ||
        quiz.sourceNames.some((s) => s.toLowerCase().includes(query));
      return matchesSubject && matchesSearch;
    });
  }, [quizzes, search, subjectFilter]);

  const downloadJson = (content: string, filename: string) => {
    const blob = new Blob([content], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
  };

  const exportOne = (quiz: QuizSet) => {
    try {
      downloadJson(
        exportQuizzesJson([quiz]),
        `${quiz.title.replace(/[^\w\-]+/g, '_') || 'bo-de'}.json`,
      );
      setFeedback('Đã tải bộ đề về máy.');
      setFeedbackError(false);
    } catch {
      setFeedback('Không thể xuất bộ đề.');
      setFeedbackError(true);
    }
  };

  const exportAll = () => {
    try {
      downloadJson(exportQuizzesJson(quizzes), 'kho-de-luyen-thi.json');
      setFeedback(`Đã tải ${quizzes.length} bộ đề về máy.`);
      setFeedbackError(false);
    } catch {
      setFeedback('Không thể xuất kho đề.');
      setFeedbackError(true);
    }
  };

  const importFile = async (file?: File) => {
    if (!file) return;
    try {
      const imported = parseImportedQuizzesJson(await file.text());
      onImportQuizzes(imported);
      setFeedback(`Đã nhập thành công ${imported.length} bộ đề.`);
      setFeedbackError(false);
    } catch (err) {
      setFeedback(
        err instanceof Error ? err.message : 'Tệp không đúng định dạng bộ đề.',
      );
      setFeedbackError(true);
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const findMistakes = (attempt: QuizAttempt, quiz: QuizSet): QuizQuestion[] => {
    return quiz.questions.filter((question) => {
      const chosen = attempt.answers[question.id];
      return chosen === undefined || chosen !== question.correctIndex;
    });
  };

  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-7 sm:px-6">
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4 border-b border-[var(--border-subtle)] pb-5">
        <div>
          <h1 className="font-display text-3xl font-semibold text-[var(--ink-primary)]">
            Kho đề &amp; Lịch sử luyện tập
          </h1>
          <p className="mt-1 text-sm text-[var(--ink-muted)]">
            Lưu trữ trên trình duyệt theo từng môn học — ôn lại câu sai bất cứ lúc nào.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".json"
            className="hidden"
            onChange={(event) => void importFile(event.target.files?.[0])}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] px-3.5 py-2 text-sm font-medium text-[var(--ink-primary)] hover:border-[var(--accent-primary)]"
          >
            <Upload size={15} /> Mở tệp đề
          </button>
          <button
            type="button"
            onClick={exportAll}
            disabled={!quizzes.length}
            className="inline-flex items-center gap-2 rounded-xl bg-[var(--accent-primary)] px-3.5 py-2 text-sm font-medium text-white hover:bg-[var(--accent-primary-hover)] disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Download size={15} /> Tải tất cả đề
          </button>
        </div>
      </div>

      {feedback && (
        <p
          role="status"
          className={`mb-4 rounded-xl border px-3.5 py-2.5 text-sm ${
            feedbackError
              ? 'border-[var(--status-error)] bg-[var(--status-error-bg)] text-[var(--status-error)]'
              : 'border-[var(--status-success)] bg-[var(--status-success-bg)] text-[var(--status-success)]'
          }`}
        >
          {feedback}
        </p>
      )}

      <div className="mb-5 flex gap-2 border-b border-[var(--border-subtle)]">
        <button
          type="button"
          onClick={() => setSection('quizzes')}
          className={`inline-flex items-center gap-2 border-b-2 px-3 py-2.5 text-sm font-semibold transition ${
            section === 'quizzes'
              ? 'border-[var(--accent-primary)] text-[var(--accent-primary)]'
              : 'border-transparent text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
          }`}
        >
          <BookOpen size={16} /> Kho đề đã lưu ({quizzes.length})
        </button>
        <button
          type="button"
          onClick={() => setSection('attempts')}
          className={`inline-flex items-center gap-2 border-b-2 px-3 py-2.5 text-sm font-semibold transition ${
            section === 'attempts'
              ? 'border-[var(--accent-primary)] text-[var(--accent-primary)]'
              : 'border-transparent text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
          }`}
        >
          <History size={16} /> Lịch sử làm bài ({attempts.length})
        </button>
      </div>

      {section === 'quizzes' ? (
        <>
          <div className="mb-5 flex flex-col gap-3">
            <label className="relative block max-w-md">
              <Search
                size={17}
                className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--ink-muted)]"
              />
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Tìm theo tên đề hoặc tài liệu nguồn..."
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] py-2.5 pl-10 pr-3 text-sm text-[var(--ink-primary)] outline-none focus:border-[var(--accent-primary)]"
              />
            </label>
            <div className="flex flex-wrap gap-1.5">
              {subjects.map((subject) => (
                <button
                  type="button"
                  key={subject}
                  onClick={() => setSubjectFilter(subject)}
                  className={`rounded-full border px-3 py-1 text-xs font-medium transition ${
                    subjectFilter === subject
                      ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)] text-white'
                      : 'border-[var(--border-subtle)] bg-[var(--surface-card)] text-[var(--ink-secondary)] hover:border-[var(--accent-primary)]'
                  }`}
                >
                  {subject}
                </button>
              ))}
            </div>
          </div>

          {filteredQuizzes.length > 0 ? (
            <div className="grid gap-4 md:grid-cols-2">
              {filteredQuizzes.map((quiz) => (
                <article
                  key={quiz.id}
                  className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-5 shadow-xs"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h2 className="truncate text-base font-semibold text-[var(--ink-primary)]">
                        {quiz.title}
                      </h2>
                      <span className="mt-1.5 inline-block rounded-full bg-[var(--accent-tint)] px-2.5 py-0.5 text-xs font-medium text-[var(--accent-primary)]">
                        {quiz.subject || 'Tổng hợp'}
                      </span>
                    </div>
                  </div>

                  <div className="mt-4 grid grid-cols-2 gap-2.5 text-xs text-[var(--ink-secondary)]">
                    <p className="m-0 inline-flex items-center gap-1.5">
                      <FileQuestion size={15} className="text-[var(--accent-primary)]" />
                      {quiz.questions.length} câu hỏi
                    </p>
                    <p className="m-0 inline-flex items-center gap-1.5">
                      <Award size={15} className="text-[var(--accent-primary)]" />
                      {difficultyLabel(quiz.difficulty)}
                    </p>
                    <p className="m-0 inline-flex items-center gap-1.5">
                      <Clock size={15} className="text-[var(--accent-primary)]" />
                      {quiz.timeLimitMinutes} phút
                    </p>
                    <p className="m-0 inline-flex items-center gap-1.5 font-mono">
                      {new Date(quiz.createdAt).toLocaleDateString('vi-VN')}
                    </p>
                  </div>

                  {quiz.sourceNames.length > 0 && (
                    <p className="mt-3 truncate text-xs text-[var(--ink-muted)]">
                      Nguồn: {quiz.sourceNames.join(', ')}
                    </p>
                  )}

                  <div className="mt-4 flex flex-wrap gap-2 border-t border-[var(--border-subtle)] pt-3.5">
                    <button
                      type="button"
                      onClick={() => onOpenQuiz(quiz)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-primary)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--accent-primary-hover)]"
                    >
                      <Play size={14} /> Làm đề
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleShare(quiz)}
                      disabled={sharingQuizId === quiz.id}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--accent-primary)] bg-[var(--accent-tint)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-primary)] hover:opacity-90 disabled:opacity-60"
                    >
                      {sharingQuizId === quiz.id ? (
                        <Loader2 size={14} className="animate-spin" />
                      ) : copiedQuizId === quiz.id ? (
                        <Check size={14} className="text-[var(--status-success)]" />
                      ) : (
                        <Share2 size={14} />
                      )}
                      {copiedQuizId === quiz.id ? 'Đã chép link!' : 'Chia sẻ link'}
                    </button>
                    <button
                      type="button"
                      onClick={() => exportOne(quiz)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-bg)] px-3 py-1.5 text-xs font-medium text-[var(--ink-primary)] hover:border-[var(--accent-primary)]"
                    >
                      <Download size={14} /> Tải bộ đề
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteQuiz(quiz.id)}
                      className="ml-auto inline-flex items-center gap-1 rounded-lg border border-transparent px-2.5 py-1.5 text-xs font-medium text-[var(--status-error)] hover:bg-[var(--status-error-bg)]"
                    >
                      <Trash2 size={14} /> Xóa
                    </button>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <EmptyState
              onGoCreate={onGoCreate}
              message={
                quizzes.length
                  ? 'Không tìm thấy đề phù hợp với từ khóa.'
                  : 'Bạn chưa có bộ đề nào được lưu.'
              }
            />
          )}
        </>
      ) : attempts.length > 0 ? (
        <div className="grid gap-4 md:grid-cols-2">
          {attempts.map((attempt) => {
            const parent = quizzes.find((q) => q.id === attempt.quizId);
            const mistakes = parent ? findMistakes(attempt, parent) : [];

            return (
              <article
                key={attempt.id}
                className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-5 shadow-xs"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="text-base font-semibold text-[var(--ink-primary)]">
                      {attempt.quizTitle}
                    </h2>
                    <span className="mt-1.5 inline-block rounded-full bg-[var(--accent-tint)] px-2.5 py-0.5 text-xs font-medium text-[var(--accent-primary)]">
                      {attempt.subject}
                    </span>
                  </div>
                  <button
                    type="button"
                    aria-label="Xóa lịch sử làm bài"
                    onClick={() => onDeleteAttempt(attempt.id)}
                    className="rounded-lg p-1.5 text-[var(--ink-muted)] hover:bg-[var(--status-error-bg)] hover:text-[var(--status-error)]"
                  >
                    <Trash2 size={16} />
                  </button>
                </div>

                <div className="mt-3.5 flex flex-wrap gap-x-4 gap-y-1.5 font-mono text-xs text-[var(--ink-secondary)]">
                  <span className="inline-flex items-center gap-1.5">
                    <Award size={15} className="text-[var(--accent-primary)]" />
                    {attempt.correctCount}/{attempt.totalCount} đúng
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <Clock size={15} className="text-[var(--accent-primary)]" />
                    {formatDuration(attempt.durationSeconds)}
                  </span>
                  <span>
                    {new Date(attempt.completedAt).toLocaleDateString('vi-VN')}
                  </span>
                </div>

                {parent && mistakes.length > 0 && (
                  <button
                    type="button"
                    onClick={() => onStartMistakesQuiz(mistakes, parent)}
                    className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-warm)] px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90"
                  >
                    <RotateCcw size={14} /> Làm lại {mistakes.length} câu sai
                  </button>
                )}
              </article>
            );
          })}
        </div>
      ) : (
        <EmptyState
          onGoCreate={onGoCreate}
          message="Bạn chưa hoàn thành bài làm nào."
        />
      )}
    </main>
  );
}

function EmptyState({
  onGoCreate,
  message,
}: {
  onGoCreate: () => void;
  message: string;
}) {
  return (
    <div className="rounded-2xl border border-dashed border-[var(--border-strong)] bg-[var(--surface-card)] px-6 py-12 text-center">
      <BookOpen size={32} className="mx-auto text-[var(--ink-muted)]" />
      <p className="mt-3 text-sm text-[var(--ink-muted)]">{message}</p>
      <button
        type="button"
        onClick={onGoCreate}
        className="mt-4 rounded-xl bg-[var(--accent-primary)] px-4 py-2 text-sm font-semibold text-white hover:bg-[var(--accent-primary-hover)]"
      >
        Tạo đề đầu tiên
      </button>
    </div>
  );
}
