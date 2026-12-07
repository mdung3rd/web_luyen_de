import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Award,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Flag,
  LayoutList,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  Send,
  Share2,
  SquareStack,
  X,
  XCircle,
  ZoomIn,
} from 'lucide-react';
import type { QuizAttempt, QuizMode, QuizQuestion, QuizSet } from '../types/ai';
import RichContent from './RichContent';

interface QuizRunnerViewProps {
  quiz: QuizSet;
  onSaveAttempt: (attempt: QuizAttempt) => void;
  onStartMistakesQuiz: (wrongQuestions: QuizQuestion[], sourceQuiz: QuizSet) => void;
  onBackToHome: () => void;
  onExportQuiz: (quiz: QuizSet) => void;
  onShareQuiz: (quiz: QuizSet) => Promise<string>;
}

type Layout = 'list' | 'focus';
type Filter = 'all' | 'unanswered' | 'wrong' | 'flagged';

const DIFFICULTY_TEXT: Record<QuizQuestion['difficulty'], string> = {
  easy: 'Dễ',
  medium: 'Trung bình',
  hard: 'Khó',
};

export default function QuizRunnerView({
  quiz,
  onSaveAttempt,
  onStartMistakesQuiz,
  onBackToHome,
  onExportQuiz,
  onShareQuiz,
}: QuizRunnerViewProps) {
  const questions = quiz.questions ?? [];
  const [shareState, setShareState] = useState<'idle' | 'sharing' | 'copied' | 'error'>('idle');

  const handleShareClick = async () => {
    setShareState('sharing');
    try {
      await onShareQuiz(quiz);
      setShareState('copied');
      window.setTimeout(() => setShareState('idle'), 2800);
    } catch {
      setShareState('error');
      window.setTimeout(() => setShareState('idle'), 2800);
    }
  };
  const [mode, setMode] = useState<QuizMode>(quiz.mode || 'instant');
  const [layout, setLayout] = useState<Layout>('list');
  const [filter, setFilter] = useState<Filter>('all');
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [flaggedIds, setFlaggedIds] = useState<string[]>([]);
  const [openHintIds, setOpenHintIds] = useState<Set<string>>(() => new Set());
  const [openExcerptIds, setOpenExcerptIds] = useState<Set<string>>(() => new Set());
  const [zoomedImage, setZoomedImage] = useState<string | null>(null);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [secondsLeft, setSecondsLeft] = useState(
    Math.max(60, (quiz.timeLimitMinutes || 30) * 60),
  );
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [paused, setPaused] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const savedRef = useRef(false);

  // Reset runner state whenever the active quiz changes
  useEffect(() => {
    setMode(quiz.mode || 'instant');
    setAnswers({});
    setFlaggedIds([]);
    setOpenHintIds(new Set());
    setOpenExcerptIds(new Set());
    setZoomedImage(null);
    setCurrentIndex(0);
    setSecondsLeft(Math.max(60, (quiz.timeLimitMinutes || 30) * 60));
    setElapsedSeconds(0);
    setPaused(false);
    setSubmitted(false);
    savedRef.current = false;
  }, [quiz]);

  const currentQuestion = questions[currentIndex];

  const wrongQuestions = useMemo(
    () =>
      questions.filter(
        (question) =>
          answers[question.id] !== undefined &&
          answers[question.id] !== question.correctIndex,
      ),
    [answers, questions],
  );

  const correctCount = useMemo(
    () =>
      questions.reduce(
        (count, question) =>
          count + (answers[question.id] === question.correctIndex ? 1 : 0),
        0,
      ),
    [answers, questions],
  );

  const submit = useCallback(() => {
    if (submitted) return;
    setSubmitted(true);
    setPaused(false);

    if (!savedRef.current) {
      savedRef.current = true;
      const attempt: QuizAttempt = {
        id: `att-${quiz.id}-${Date.now().toString(36)}`,
        quizId: quiz.id,
        quizTitle: quiz.title,
        subject: quiz.subject,
        completedAt: Date.now(),
        durationSeconds: elapsedSeconds,
        mode,
        answers,
        flaggedIds,
        correctCount: questions.reduce(
          (count, question) =>
            count + (answers[question.id] === question.correctIndex ? 1 : 0),
          0,
        ),
        totalCount: questions.length,
      };
      onSaveAttempt(attempt);
    }
  }, [
    answers,
    elapsedSeconds,
    flaggedIds,
    mode,
    onSaveAttempt,
    questions,
    quiz.id,
    quiz.subject,
    quiz.title,
    submitted,
  ]);

  useEffect(() => {
    if (submitted || paused) return;
    const timer = window.setInterval(() => {
      setElapsedSeconds((value) => value + 1);
      setSecondsLeft((value) => {
        if (value <= 1) {
          window.clearInterval(timer);
          return 0;
        }
        return value - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [paused, submitted]);

  useEffect(() => {
    if (!submitted && secondsLeft === 0) submit();
  }, [secondsLeft, submitted, submit]);

  const chooseAnswer = useCallback(
    (question: QuizQuestion, index: number) => {
      if (submitted) return;
      if (mode === 'instant' && answers[question.id] !== undefined) return;
      setAnswers((previous) => ({ ...previous, [question.id]: index }));
    },
    [answers, mode, submitted],
  );

  const toggleFlag = (id: string) => {
    setFlaggedIds((previous) =>
      previous.includes(id)
        ? previous.filter((flaggedId) => flaggedId !== id)
        : [...previous, id],
    );
  };

  const resetAttempt = () => {
    setAnswers({});
    setFlaggedIds([]);
    setCurrentIndex(0);
    setSecondsLeft(Math.max(60, (quiz.timeLimitMinutes || 30) * 60));
    setElapsedSeconds(0);
    setPaused(false);
    setSubmitted(false);
    savedRef.current = false;
  };

  const visibleQuestions = questions
    .map((question, index) => ({ question, index }))
    .filter(({ question }) => {
      if (filter === 'unanswered') return answers[question.id] === undefined;
      if (filter === 'wrong') {
        const revealed = submitted || (mode === 'instant' && answers[question.id] !== undefined);
        return (
          revealed &&
          answers[question.id] !== undefined &&
          answers[question.id] !== question.correctIndex
        );
      }
      if (filter === 'flagged') return flaggedIds.includes(question.id);
      return true;
    });

  useEffect(() => {
    if (layout !== 'focus' || submitted) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target?.matches('input, textarea, select, button') ||
        target?.isContentEditable
      ) {
        return;
      }

      if (event.key === 'ArrowRight') {
        setCurrentIndex((index) => Math.min(questions.length - 1, index + 1));
      } else if (event.key === 'ArrowLeft') {
        setCurrentIndex((index) => Math.max(0, index - 1));
      } else if (/^[1-4]$/.test(event.key) && currentQuestion) {
        chooseAnswer(currentQuestion, Number(event.key) - 1);
      } else if (/^[a-d]$/i.test(event.key) && currentQuestion) {
        chooseAnswer(
          currentQuestion,
          event.key.toLowerCase().charCodeAt(0) - 97,
        );
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [chooseAnswer, currentQuestion, layout, questions.length, submitted]);

  const formatTime = (seconds: number) =>
    `${Math.floor(seconds / 60)
      .toString()
      .padStart(2, '0')}:${(seconds % 60).toString().padStart(2, '0')}`;

  const toggleHint = (questionId: string) => {
    setOpenHintIds((prev) => {
      const next = new Set(prev);
      if (next.has(questionId)) next.delete(questionId);
      else next.add(questionId);
      return next;
    });
  };

  const toggleExcerpt = (questionId: string) => {
    setOpenExcerptIds((prev) => {
      const next = new Set(prev);
      if (next.has(questionId)) next.delete(questionId);
      else next.add(questionId);
      return next;
    });
  };

  const renderQuestion = (question: QuizQuestion, index: number) => {
    const selected = answers[question.id];
    const reveal = submitted || (mode === 'instant' && selected !== undefined);
    const isCorrect = selected === question.correctIndex;
    const locked = submitted || (mode === 'instant' && selected !== undefined);
    const hasDocHint = Boolean(question.sourceLocation || question.sourceExcerpt);
    const hintOpen = openHintIds.has(question.id);
    const excerptOpen = openExcerptIds.has(question.id);
    const figureSrc = question.imageId ? quiz.assets?.[question.imageId] : undefined;

    return (
      <article
        key={question.id}
        id={`question-${index}`}
        className="scroll-mt-24 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-5 shadow-xs"
      >
        <div className="mb-4 flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-mono font-semibold text-[var(--accent-primary)]">
                Câu {index + 1}/{questions.length}
              </span>
              <span className="rounded-full border border-[var(--border-subtle)] bg-[var(--surface-bg)] px-2.5 py-0.5 font-medium text-[var(--ink-muted)]">
                {DIFFICULTY_TEXT[question.difficulty]}
              </span>
              {hasDocHint && (
                <button
                  type="button"
                  onClick={() => toggleHint(question.id)}
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition ${
                    hintOpen
                      ? 'border-[var(--accent-primary)] bg-[var(--accent-tint)] text-[var(--accent-primary)]'
                      : 'border-[var(--border-subtle)] bg-[var(--surface-bg)] text-[var(--ink-muted)] hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)]'
                  }`}
                >
                  <BookOpen size={11} />
                  Hướng dẫn tra tài liệu
                </button>
              )}
            </div>
            <div className="mt-2.5 text-[16px] font-medium leading-relaxed text-[var(--ink-primary)]">
              <RichContent text={question.question} />
            </div>
          </div>

          <button
            type="button"
            onClick={() => toggleFlag(question.id)}
            aria-label={flaggedIds.includes(question.id) ? 'Bỏ đánh dấu' : 'Đánh dấu xem lại'}
            className={`shrink-0 rounded-lg border p-2 transition ${
              flaggedIds.includes(question.id)
                ? 'border-[var(--status-warn)] bg-[var(--status-warn-bg)] text-[var(--status-warn)]'
                : 'border-transparent text-[var(--ink-muted)] hover:border-[var(--border-subtle)] hover:text-[var(--status-warn)]'
            }`}
          >
            <Flag size={16} />
          </button>
        </div>

        {hasDocHint && hintOpen && (
          <div className="mb-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-bg)] px-3.5 py-2.5 text-xs text-[var(--ink-secondary)]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="m-0">
                <span className="font-semibold text-[var(--accent-primary)]">
                  Vị trí trong tài liệu:
                </span>{' '}
                {question.sourceLocation || 'Xem trích đoạn liên quan bên dưới'}
              </p>
              {question.sourceExcerpt && (
                <button
                  type="button"
                  onClick={() => toggleExcerpt(question.id)}
                  className="shrink-0 font-medium text-[var(--accent-primary)] hover:underline"
                >
                  {excerptOpen ? 'Ẩn trích đoạn gốc' : 'Xem trích đoạn gốc'}
                </button>
              )}
            </div>
            {question.sourceExcerpt && excerptOpen && (
              <div className="mt-2 border-t border-[var(--border-subtle)] pt-2 leading-relaxed text-[var(--ink-primary)]">
                <RichContent text={question.sourceExcerpt} />
              </div>
            )}
          </div>
        )}

        {figureSrc && (
          <figure className="mb-4 overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-bg)] p-2.5 text-center">
            <button
              type="button"
              onClick={() => setZoomedImage(figureSrc)}
              className="group relative mx-auto block cursor-zoom-in focus:outline-none"
              aria-label="Phóng to hình minh họa"
            >
              <img
                src={figureSrc}
                alt={`Hình minh họa cho câu ${index + 1}`}
                className="mx-auto max-h-72 w-auto rounded-lg object-contain"
              />
              <span className="mt-1.5 inline-flex items-center gap-1 text-[11px] text-[var(--ink-muted)] group-hover:text-[var(--accent-primary)]">
                <ZoomIn size={12} /> Bấm vào hình để phóng to
              </span>
            </button>
          </figure>
        )}

        <div className="space-y-2.5">
          {question.options.map((option, optionIndex) => {
            const selectedOption = selected === optionIndex;
            const correctOption = reveal && question.correctIndex === optionIndex;
            const wrongOption = reveal && selectedOption && !isCorrect;

            let borderBg =
              'border-[var(--border-subtle)] bg-[var(--surface-bg)] hover:border-[var(--accent-primary)]';
            let badgeClass =
              'bg-[var(--surface-muted)] text-[var(--ink-secondary)]';

            if (correctOption) {
              borderBg =
                'border-[var(--status-success)] bg-[var(--status-success-bg)]';
              badgeClass = 'bg-[var(--status-success)] text-white';
            } else if (wrongOption) {
              borderBg =
                'border-[var(--status-error)] bg-[var(--status-error-bg)]';
              badgeClass = 'bg-[var(--status-error)] text-white';
            } else if (selectedOption) {
              borderBg =
                'border-[var(--accent-primary)] bg-[var(--accent-tint)]';
              badgeClass = 'bg-[var(--accent-primary)] text-white';
            }

            return (
              <button
                key={optionIndex}
                type="button"
                onClick={() => chooseAnswer(question, optionIndex)}
                disabled={locked}
                className={`flex w-full items-start gap-3 rounded-xl border p-3.5 text-left transition ${borderBg} disabled:cursor-default`}
              >
                <span
                  className={`flex size-7 shrink-0 items-center justify-center rounded-full font-mono text-xs font-semibold ${badgeClass}`}
                >
                  {String.fromCharCode(65 + optionIndex)}
                </span>
                <div className="min-w-0 flex-1 text-sm leading-relaxed text-[var(--ink-primary)]">
                  <RichContent text={option} />
                </div>
                {correctOption && (
                  <CheckCircle2
                    className="mt-0.5 shrink-0 text-[var(--status-success)]"
                    size={19}
                  />
                )}
                {wrongOption && (
                  <XCircle
                    className="mt-0.5 shrink-0 text-[var(--status-error)]"
                    size={19}
                  />
                )}
              </button>
            );
          })}
        </div>

        {/* Giải thích chi tiết ngay bên dưới sau khi chọn (dù đúng hay sai) */}
        {reveal && (
          <div className="mt-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-muted)] p-4">
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
              <p
                className={`m-0 flex items-center gap-1.5 text-sm font-semibold ${
                  selected === undefined
                    ? 'text-[var(--status-warn)]'
                    : isCorrect
                      ? 'text-[var(--status-success)]'
                      : 'text-[var(--status-error)]'
                }`}
              >
                {isCorrect ? <CheckCircle2 size={17} /> : <AlertCircle size={17} />}
                {selected === undefined
                  ? `Chưa chọn · Đáp án đúng là ${String.fromCharCode(65 + question.correctIndex)}`
                  : isCorrect
                    ? 'Chính xác!'
                    : `Chưa đúng · Đáp án đúng là ${String.fromCharCode(65 + question.correctIndex)}`}
              </p>
              <span className="text-xs font-semibold uppercase tracking-wide text-[var(--ink-muted)]">
                Giải thích
              </span>
            </div>
            <div className="text-sm leading-relaxed text-[var(--ink-primary)]">
              <RichContent text={question.explanation} />
            </div>
            {question.reference && (
              <div className="mt-2.5 border-t border-[var(--border-subtle)] pt-2 text-xs text-[var(--ink-muted)]">
                <span className="font-semibold text-[var(--ink-secondary)]">
                  Căn cứ tài liệu:
                </span>{' '}
                “<RichContent text={question.reference} className="inline [&>div]:inline" />”
              </div>
            )}
          </div>
        )}
      </article>
    );
  };

  const accuracy = questions.length
    ? Math.round((correctCount / questions.length) * 100)
    : 0;
  const isTimeWarning = secondsLeft > 0 && secondsLeft < 300;

  return (
    <main className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6">
      <header className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] px-4 py-3 shadow-xs">
        <button
          type="button"
          onClick={onBackToHome}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-[var(--ink-secondary)] hover:text-[var(--accent-primary)]"
        >
          <ArrowLeft size={17} /> Quay lại
        </button>

        <div className="flex flex-wrap items-center gap-2">
          {!submitted && (
            <>
              <button
                type="button"
                onClick={() => setMode(mode === 'instant' ? 'exam' : 'instant')}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-bg)] px-3 py-1.5 text-xs font-medium text-[var(--ink-primary)] hover:border-[var(--accent-primary)]"
              >
                {mode === 'instant' ? 'Chế độ: Giải thích ngay' : 'Chế độ: Thi thử'}
              </button>

              {mode === 'instant' && (
                <button
                  type="button"
                  onClick={() => setPaused((value) => !value)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-bg)] px-3 py-1.5 text-xs font-medium text-[var(--ink-primary)]"
                >
                  {paused ? <Play size={14} /> : <Pause size={14} />}
                  {paused ? 'Tiếp tục' : 'Tạm dừng'}
                </button>
              )}

              <button
                type="button"
                onClick={() => setLayout(layout === 'list' ? 'focus' : 'list')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-bg)] px-3 py-1.5 text-xs font-medium text-[var(--ink-primary)]"
              >
                {layout === 'list' ? (
                  <SquareStack size={14} />
                ) : (
                  <LayoutList size={14} />
                )}
                {layout === 'list' ? 'Từng câu' : 'Danh sách'}
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => void handleShareClick()}
            disabled={shareState === 'sharing'}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-bg)] px-3 py-1.5 text-xs font-medium text-[var(--accent-primary)] hover:border-[var(--accent-primary)] disabled:opacity-60"
          >
            {shareState === 'sharing' ? (
              <Loader2 size={14} className="animate-spin" />
            ) : shareState === 'copied' ? (
              <Check size={14} className="text-[var(--status-success)]" />
            ) : (
              <Share2 size={14} />
            )}
            {shareState === 'copied'
              ? 'Đã chép link!'
              : shareState === 'error'
                ? 'Thử chia sẻ lại'
                : 'Chia sẻ link'}
          </button>

          <div
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 font-mono text-sm font-semibold ${
              isTimeWarning
                ? 'border-[var(--status-error)] bg-[var(--status-error-bg)] text-[var(--status-error)]'
                : 'border-[var(--border-subtle)] bg-[var(--surface-bg)] text-[var(--accent-primary)]'
            }`}
          >
            <Clock size={15} />
            {formatTime(secondsLeft)}
          </div>
        </div>
      </header>

      <section className="mb-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h1 className="font-display text-2xl font-semibold text-[var(--ink-primary)] sm:text-3xl">
            {quiz.title}
          </h1>
          <span className="font-mono text-xs text-[var(--ink-muted)]">
            {quiz.subject} · {questions.length} câu · {quiz.timeLimitMinutes} phút
          </span>
        </div>

        {quiz.insufficientNote && (
          <div className="mt-3 flex items-start gap-2.5 rounded-xl border border-[rgba(180,83,9,0.35)] bg-[var(--status-warn-bg)] px-4 py-3 text-xs text-[var(--status-warn)]">
            <AlertTriangle size={16} className="mt-0.5 shrink-0" />
            <span>{quiz.insufficientNote}</span>
          </div>
        )}
      </section>

      {submitted && (
        <section className="mb-6 rounded-2xl border border-[var(--border-strong)] bg-[var(--surface-card)] p-6 shadow-xs">
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex size-12 items-center justify-center rounded-xl bg-[var(--accent-tint)] text-[var(--accent-primary)]">
              <Award size={26} />
            </div>
            <div>
              <h2 className="font-display text-2xl font-semibold text-[var(--ink-primary)]">
                Kết quả bài làm: {correctCount}/{questions.length} câu đúng ({accuracy}%)
              </h2>
              <p className="mt-0.5 font-mono text-xs text-[var(--ink-muted)]">
                Thời gian hoàn thành: {formatTime(elapsedSeconds)}
              </p>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap gap-2 text-xs">
            {(['easy', 'medium', 'hard'] as const).map((diff) => {
              const group = questions.filter((q) => q.difficulty === diff);
              if (!group.length) return null;
              const score = group.filter(
                (q) => answers[q.id] === q.correctIndex,
              ).length;
              return (
                <span
                  key={diff}
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-bg)] px-3 py-1.5 font-medium text-[var(--ink-secondary)]"
                >
                  {DIFFICULTY_TEXT[diff]}: {score}/{group.length}
                </span>
              );
            })}
          </div>

          <div className="mt-5 flex flex-wrap gap-2.5">
            {wrongQuestions.length > 0 && (
              <button
                type="button"
                onClick={() => onStartMistakesQuiz(wrongQuestions, quiz)}
                className="inline-flex items-center gap-2 rounded-xl bg-[var(--accent-warm)] px-4 py-2 text-sm font-semibold text-white hover:opacity-90"
              >
                <RotateCcw size={15} /> Làm lại {wrongQuestions.length} câu sai
              </button>
            )}
            <button
              type="button"
              onClick={resetAttempt}
              className="inline-flex items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-bg)] px-4 py-2 text-sm font-semibold text-[var(--ink-primary)] hover:border-[var(--accent-primary)]"
            >
              <RotateCcw size={15} /> Làm lại từ đầu
            </button>
            <button
              type="button"
              onClick={() => void handleShareClick()}
              disabled={shareState === 'sharing'}
              className="inline-flex items-center gap-2 rounded-xl border border-[var(--accent-primary)] bg-[var(--accent-tint)] px-4 py-2 text-sm font-semibold text-[var(--accent-primary)] hover:opacity-90"
            >
              {shareState === 'copied' ? <Check size={15} /> : <Share2 size={15} />}
              {shareState === 'copied' ? 'Đã sao chép link!' : 'Chia sẻ link làm bài'}
            </button>
            <button
              type="button"
              onClick={() => onExportQuiz(quiz)}
              className="inline-flex items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-bg)] px-4 py-2 text-sm font-semibold text-[var(--ink-primary)] hover:border-[var(--accent-primary)]"
            >
              <Download size={15} /> Tải bộ đề
            </button>
            <button
              type="button"
              onClick={onBackToHome}
              className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-bg)] px-4 py-2 text-sm font-semibold text-[var(--ink-secondary)]"
            >
              Về trang chủ
            </button>
          </div>
        </section>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_285px]">
        <section className="space-y-4">
          {layout === 'focus' && !submitted ? (
            currentQuestion ? (
              <>
                {renderQuestion(currentQuestion, currentIndex)}
                <div className="flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => setCurrentIndex((idx) => Math.max(0, idx - 1))}
                    disabled={currentIndex === 0}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] px-4 py-2 text-sm font-medium text-[var(--ink-primary)] disabled:opacity-40"
                  >
                    <ChevronLeft size={16} /> Câu trước
                  </button>
                  <span className="font-mono text-xs text-[var(--ink-muted)]">
                    Phím tắt: A–D hoặc 1–4 · ← / →
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setCurrentIndex((idx) =>
                        Math.min(questions.length - 1, idx + 1),
                      )
                    }
                    disabled={currentIndex === questions.length - 1}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] px-4 py-2 text-sm font-medium text-[var(--ink-primary)] disabled:opacity-40"
                  >
                    Câu tiếp <ChevronRight size={16} />
                  </button>
                </div>
              </>
            ) : null
          ) : (
            visibleQuestions.map(({ question, index }) =>
              renderQuestion(question, index),
            )
          )}

          {!submitted && (
            <button
              type="button"
              onClick={submit}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-[var(--accent-primary)] px-5 py-3.5 text-sm font-semibold text-white shadow-sm hover:bg-[var(--accent-primary-hover)]"
            >
              <Send size={17} /> Nộp bài &amp; Lưu kết quả
            </button>
          )}
        </section>

        <aside className="h-fit rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 shadow-xs lg:sticky lg:top-4">
          <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-[var(--ink-primary)]">
            <BookOpen size={16} className="text-[var(--accent-primary)]" />
            Điều hướng câu hỏi
          </h2>
          <select
            value={filter}
            onChange={(event) => setFilter(event.target.value as Filter)}
            className="mb-3.5 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-bg)] px-2.5 py-2 text-xs text-[var(--ink-primary)]"
          >
            <option value="all">Tất cả ({questions.length})</option>
            <option value="unanswered">Chưa làm</option>
            <option value="wrong">Làm sai</option>
            <option value="flagged">Đánh dấu ({flaggedIds.length})</option>
          </select>

          <div className="grid grid-cols-5 gap-1.5">
            {visibleQuestions.map(({ question, index }) => {
              const selected = answers[question.id];
              const isRevealed =
                submitted || (mode === 'instant' && selected !== undefined);
              const correct = isRevealed && selected === question.correctIndex;
              const wrong =
                isRevealed &&
                selected !== undefined &&
                selected !== question.correctIndex;
              const flagged = flaggedIds.includes(question.id);

              let pillClass =
                'border-[var(--border-subtle)] bg-[var(--surface-bg)] text-[var(--ink-secondary)] hover:border-[var(--accent-primary)]';
              if (correct) {
                pillClass =
                  'border-[var(--status-success)] bg-[var(--status-success-bg)] text-[var(--status-success)]';
              } else if (wrong) {
                pillClass =
                  'border-[var(--status-error)] bg-[var(--status-error-bg)] text-[var(--status-error)]';
              } else if (flagged) {
                pillClass =
                  'border-[var(--status-warn)] bg-[var(--status-warn-bg)] text-[var(--status-warn)]';
              } else if (selected !== undefined) {
                pillClass =
                  'border-[var(--accent-primary)] bg-[var(--accent-tint)] text-[var(--accent-primary)]';
              }

              return (
                <button
                  key={question.id}
                  type="button"
                  onClick={() => {
                    setCurrentIndex(index);
                    document
                      .getElementById(`question-${index}`)
                      ?.scrollIntoView({ behavior: 'smooth' });
                  }}
                  className={`relative rounded-lg border py-1.5 font-mono text-xs font-semibold transition ${pillClass}`}
                >
                  {index + 1}
                  {flagged && (
                    <span className="absolute right-1 top-1 size-1.5 rounded-full bg-[var(--status-warn)]" />
                  )}
                </button>
              );
            })}
          </div>

          <p className="mt-4 border-t border-[var(--border-subtle)] pt-3 font-mono text-xs text-[var(--ink-muted)]">
            Đã làm: {Object.keys(answers).length}/{questions.length} câu
          </p>
        </aside>
      </div>

      {zoomedImage && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Xem ảnh phóng to"
          onClick={() => setZoomedImage(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-xs"
        >
          <button
            type="button"
            onClick={() => setZoomedImage(null)}
            aria-label="Đóng ảnh phóng to"
            className="absolute top-4 right-4 rounded-full bg-white/15 p-2 text-white transition hover:bg-white/25"
          >
            <X size={22} />
          </button>
          <img
            src={zoomedImage}
            alt="Hình minh họa phóng to"
            onClick={(event) => event.stopPropagation()}
            className="max-h-[90vh] max-w-[92vw] rounded-xl object-contain shadow-2xl"
          />
        </div>
      )}
    </main>
  );
}
