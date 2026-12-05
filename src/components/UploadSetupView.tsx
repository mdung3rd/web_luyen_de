import { useRef, useState } from 'react';
import type { ChangeEvent, DragEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Cpu,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FileText,
  Image,
  Loader2,
  Presentation,
  ShieldCheck,
  Sliders,
  Sparkles,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
import type {
  ClientProviderConfig,
  DifficultyLevel,
  QuestionLanguage,
  QuizMode,
  QuizSet,
  TimeLimitMinutes,
} from '../types/ai';
import { TIME_LIMIT_OPTIONS } from '../types/ai';
import {
  parseUploadedFile,
  SUPPORTED_ACCEPT_ATTR,
} from '../lib/docParsers';
import type { ParsedDocument } from '../lib/docParsers';
import { estimateTokenCount } from '../lib/textOptimizer';
import { generateQuizFromSources } from '../lib/quizGenerator';

interface UploadSetupViewProps {
  providerConfig: ClientProviderConfig;
  onQuizCreated: (quiz: QuizSet) => void;
  onOpenSettings: () => void;
}

const SUBJECTS = [
  'Toán',
  'Vật Lý',
  'Hóa Học',
  'Sinh Học',
  'Tiếng Anh',
  'Lịch Sử',
  'Địa Lý',
  'Tin Học',
  'Kinh Tế',
  'Luật',
  'Y Dược',
  'Khác',
];

const DIFFICULTIES: {
  value: DifficultyLevel;
  label: string;
  hint: string;
}[] = [
  { value: 'easy', label: 'Dễ', hint: 'Nhận biết, ghi nhớ trực tiếp' },
  { value: 'medium', label: 'Trung bình', hint: 'Thông hiểu, liên kết ý' },
  { value: 'hard', label: 'Khó', hint: 'Vận dụng, phân tích sâu' },
  { value: 'mixed', label: 'Hỗn hợp', hint: 'Đủ cả Dễ + TB + Khó' },
];

const LANGUAGES: { value: QuestionLanguage; label: string }[] = [
  { value: 'auto', label: 'Theo tài liệu' },
  { value: 'vi', label: 'Tiếng Việt' },
  { value: 'en', label: 'English' },
];

const MODES: { value: QuizMode; label: string; hint: string }[] = [
  {
    value: 'instant',
    label: 'Luyện tập tức thì',
    hint: 'Chọn đáp án xong chấm & giải thích ngay bên dưới',
  },
  {
    value: 'exam',
    label: 'Thi thử',
    hint: 'Làm toàn bộ đề và xem giải thích sau khi nộp bài',
  },
];

export default function UploadSetupView({
  providerConfig,
  onQuizCreated,
  onOpenSettings,
}: UploadSetupViewProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  const [documents, setDocuments] = useState<ParsedDocument[]>([]);
  const [pastedText, setPastedText] = useState('');
  const [title, setTitle] = useState('');
  const [subject, setSubject] = useState('Tổng hợp');
  const [questionCount, setQuestionCount] = useState(20);
  const [difficulty, setDifficulty] = useState<DifficultyLevel>('mixed');
  const [timeLimitMinutes, setTimeLimitMinutes] = useState<TimeLimitMinutes>(30);
  const [mode, setMode] = useState<QuizMode>('instant');
  const [language, setLanguage] = useState<QuestionLanguage>('auto');
  const [useLocalOcr, setUseLocalOcr] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const [dragging, setDragging] = useState(false);

  const [parsingStatus, setParsingStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [progressInfo, setProgressInfo] = useState({
    stage: '',
    current: 0,
    total: 1,
    tokensUsed: 0,
  });
  const [error, setError] = useState('');

  const combinedText = [
    ...documents.map((doc) => doc.extractedText),
    pastedText.trim(),
  ]
    .filter(Boolean)
    .join('\n\n');

  const totalChars = combinedText.length;
  const totalEstimatedTokens = estimateTokenCount(combinedText);
  const totalPendingImages = documents.reduce(
    (sum, doc) => sum + doc.pendingImages.length,
    0,
  );
  const canGenerate = !busy && (totalChars > 0 || totalPendingImages > 0);

  async function addFiles(files: FileList | File[]) {
    setError('');
    const list = Array.from(files);
    const parsedResults: ParsedDocument[] = [];

    for (const file of list) {
      try {
        const parsed = await parseUploadedFile(file, (msg) => setParsingStatus(msg));
        parsedResults.push(parsed);
      } catch (cause) {
        setError(
          cause instanceof Error
            ? cause.message
            : `Không thể đọc tệp ${file.name}.`,
        );
      }
    }

    setParsingStatus('');
    if (parsedResults.length > 0) {
      setDocuments((current) => [...current, ...parsedResults]);
    }
  }

  function onFileChange(event: ChangeEvent<HTMLInputElement>) {
    if (event.target.files?.length) void addFiles(event.target.files);
    event.target.value = '';
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    if (event.dataTransfer.files.length) void addFiles(event.dataTransfer.files);
  }

  function removeDocument(id: string) {
    setDocuments((current) => current.filter((doc) => doc.id !== id));
  }

  async function handleGenerate() {
    if (!canGenerate) return;
    setBusy(true);
    setError('');
    setProgressInfo({
      stage: 'Đang chuẩn bị tài liệu…',
      current: 0,
      total: 1,
      tokensUsed: 0,
    });

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const quiz = await generateQuizFromSources({
        documents,
        pastedText,
        title,
        subject,
        questionCount,
        difficulty,
        timeLimitMinutes,
        mode,
        language,
        useLocalOcr,
        providerConfig,
        signal: controller.signal,
        onProgress: (info) => setProgressInfo(info),
      });
      onQuizCreated(quiz);
    } catch (cause) {
      if (!controller.signal.aborted) {
        setError(
          cause instanceof Error ? cause.message : 'Không thể tạo bộ câu hỏi.',
        );
      }
    } finally {
      setBusy(false);
      abortRef.current = null;
    }
  }

  function fileIcon(doc: ParsedDocument) {
    if (doc.kind === 'image') return <Image size={18} />;
    if (doc.kind === 'spreadsheet') return <FileSpreadsheet size={18} />;
    if (doc.kind === 'slides') return <Presentation size={18} />;
    return <FileText size={18} />;
  }

  const progressPct =
    progressInfo.total > 0
      ? Math.min(100, Math.round((progressInfo.current / progressInfo.total) * 100))
      : 0;

  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-7 sm:px-6">
      <header className="mb-7 flex flex-wrap items-end justify-between gap-4 border-b border-[var(--border-subtle)] pb-5">
        <div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-card)] px-3 py-1 text-xs font-medium text-[var(--accent-primary)]">
            <ShieldCheck size={14} /> Bám sát 100% tài liệu · Tối ưu token
          </span>
          <h1 className="font-display mt-2.5 text-3xl font-semibold tracking-tight text-[var(--ink-primary)] sm:text-4xl">
            Biến tài liệu thành đề luyện thi tức thì
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm text-[var(--ink-muted)]">
            Hỗ trợ Word (.docx/.doc), PDF, Ảnh chụp, PowerPoint, Excel, HTML, RTF và Văn bản thuần.
            Mọi văn bản được trích xuất &amp; nén ngay trên trình duyệt để tiết kiệm tối đa token AI.
          </p>
        </div>
      </header>

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Cột trái: Nhận tài liệu */}
        <section className="space-y-5 lg:col-span-6">
          <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-5 shadow-xs">
            <h2 className="font-display mb-3 text-xl font-semibold text-[var(--ink-primary)]">
              1. Nguồn tài liệu
            </h2>

            <div
              onDragOver={(event) => {
                event.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={onDrop}
              onClick={() => inputRef.current?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  inputRef.current?.click();
                }
              }}
              className={`cursor-pointer rounded-xl border-2 border-dashed p-7 text-center transition ${
                dragging
                  ? 'border-[var(--accent-primary)] bg-[var(--accent-tint)]'
                  : 'border-[var(--border-strong)] bg-[var(--surface-bg)] hover:border-[var(--accent-primary)]'
              }`}
            >
              <Upload className="mx-auto mb-2.5 text-[var(--accent-primary)]" size={28} />
              <p className="text-sm font-semibold text-[var(--ink-primary)]">
                Kéo thả tài liệu vào đây hoặc bấm để chọn tệp
              </p>
              <p className="mt-1 text-xs text-[var(--ink-muted)]">
                Word, PDF, Ảnh chụp trang sách, PPTX, Excel, CSV, TXT, Markdown, HTML, RTF...
              </p>
              <input
                ref={inputRef}
                type="file"
                multiple
                accept={SUPPORTED_ACCEPT_ATTR}
                className="hidden"
                onChange={onFileChange}
              />
            </div>

            {parsingStatus && (
              <div className="mt-3 flex items-center gap-2 rounded-lg bg-[var(--surface-muted)] px-3 py-2 text-xs text-[var(--ink-secondary)]">
                <Loader2 size={14} className="animate-spin text-[var(--accent-primary)]" />
                <span>{parsingStatus}</span>
              </div>
            )}

            {documents.length > 0 && (
              <ul className="mt-4 divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-bg)] px-3">
                {documents.map((doc) => (
                  <li key={doc.id} className="flex items-start gap-3 py-3">
                    <span className="mt-0.5 text-[var(--accent-primary)]">
                      {fileIcon(doc)}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-[var(--ink-primary)]">
                        {doc.name}
                      </p>
                      <p className="mt-0.5 text-xs text-[var(--ink-muted)]">
                        {doc.charCount.toLocaleString('vi-VN')} ký tự · ~
                        {doc.estimatedTokens.toLocaleString('vi-VN')} token
                        {doc.pendingImages.length > 0 &&
                          ` · ${doc.pendingImages.length} trang ảnh chờ OCR`}
                      </p>
                      {doc.warnings.map((warn, i) => (
                        <p
                          key={i}
                          className="mt-1 text-xs text-[var(--status-warn)]"
                        >
                          {warn}
                        </p>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => removeDocument(doc.id)}
                      aria-label={`Xóa ${doc.name}`}
                      className="rounded-lg p-1.5 text-[var(--ink-muted)] hover:bg-[var(--status-error-bg)] hover:text-[var(--status-error)]"
                    >
                      <Trash2 size={16} />
                    </button>
                  </li>
                ))}
              </ul>
            )}

            <div className="mt-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-bg)] p-3">
              <label className="flex cursor-pointer items-start gap-2.5 text-sm">
                <input
                  type="checkbox"
                  checked={useLocalOcr}
                  onChange={(event) => setUseLocalOcr(event.target.checked)}
                  className="mt-0.5 accent-[var(--accent-primary)]"
                />
                <span className="flex-1">
                  <span className="flex items-center gap-1.5 font-medium text-[var(--ink-primary)]">
                    <Cpu size={15} className="text-[var(--accent-primary)]" />
                    OCR cục bộ trên trình duyệt (0 token AI)
                  </span>
                  <span className="mt-0.5 block text-xs text-[var(--ink-muted)]">
                    Mặc định tắt để Vision AI đọc chính xác công thức Toán/Lý/Hóa và lưu cache
                    (chỉ đọc 1 lần). Bật nếu ảnh chụp chữ in rõ và muốn tiết kiệm 0 token đọc ảnh.
                  </span>
                </span>
              </label>
            </div>

            <div className="mt-4">
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <label
                  htmlFor="pasted-text"
                  className="text-sm font-medium text-[var(--ink-primary)]"
                >
                  Hoặc dán trực tiếp nội dung văn bản
                </label>
                {totalChars > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowPreview((v) => !v)}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--accent-primary)] hover:underline"
                  >
                    {showPreview ? <EyeOff size={14} /> : <Eye size={14} />}
                    {showPreview ? 'Ẩn văn bản đã lọc' : 'Xem trước văn bản đã lọc'}
                  </button>
                )}
              </div>
              <textarea
                id="pasted-text"
                value={pastedText}
                onChange={(event) => setPastedText(event.target.value)}
                rows={5}
                placeholder="Dán đoạn ghi chú, giáo trình, bài giảng hoặc văn bản cần ôn..."
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-bg)] p-3 text-sm text-[var(--ink-primary)] outline-none focus:border-[var(--accent-primary)]"
              />
            </div>

            {showPreview && documents.length > 0 && (
              <div className="mt-3 space-y-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-muted)] p-3">
                {documents.map((doc) => (
                  <div key={doc.id}>
                    <p className="mb-1 text-xs font-semibold text-[var(--ink-secondary)]">
                      {doc.name}
                    </p>
                    <pre className="max-h-44 overflow-auto whitespace-pre-wrap rounded-lg bg-[var(--surface-card)] p-2.5 font-mono text-xs text-[var(--ink-primary)]">
                      {doc.extractedText || '(Tệp ảnh / trang scan — sẽ được OCR khi tạo đề)'}
                    </pre>
                  </div>
                ))}
              </div>
            )}

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-3 font-mono text-xs text-[var(--ink-muted)]">
              <span>
                Văn bản: {totalChars.toLocaleString('vi-VN')} ký tự (~
                {totalEstimatedTokens.toLocaleString('vi-VN')} token)
              </span>
              {totalPendingImages > 0 && (
                <span className="text-[var(--accent-warm)]">
                  + {totalPendingImages} ảnh chờ nhận dạng
                </span>
              )}
            </div>
          </div>
        </section>

        {/* Cột phải: Cấu hình đề */}
        <section className="space-y-5 lg:col-span-6">
          <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-5 shadow-xs">
            <h2 className="font-display mb-4 text-xl font-semibold text-[var(--ink-primary)]">
              2. Cấu hình đề luyện tập
            </h2>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="quiz-title"
                  className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-[var(--ink-muted)]"
                >
                  Tên bộ đề
                </label>
                <input
                  id="quiz-title"
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  placeholder="Tự đặt hoặc lấy theo tên tệp"
                  className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-bg)] px-3 py-2.5 text-sm text-[var(--ink-primary)] outline-none focus:border-[var(--accent-primary)]"
                />
              </div>

              <div>
                <label
                  htmlFor="quiz-subject"
                  className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-[var(--ink-muted)]"
                >
                  Môn học
                </label>
                <input
                  id="quiz-subject"
                  value={subject}
                  onChange={(event) => setSubject(event.target.value)}
                  placeholder="Ví dụ: Giải tích, Tiếng Anh..."
                  className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-bg)] px-3 py-2.5 text-sm text-[var(--ink-primary)] outline-none focus:border-[var(--accent-primary)]"
                />
              </div>
            </div>

            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {SUBJECTS.map((item) => {
                const active = subject === item;
                return (
                  <button
                    key={item}
                    type="button"
                    onClick={() => setSubject(item)}
                    className={`rounded-full border px-2.5 py-1 text-xs font-medium transition ${
                      active
                        ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)] text-white'
                        : 'border-[var(--border-subtle)] bg-[var(--surface-bg)] text-[var(--ink-secondary)] hover:border-[var(--accent-primary)]'
                    }`}
                  >
                    {item}
                  </button>
                );
              })}
            </div>

            {/* Số câu hỏi 1..100 */}
            <div className="mt-5 border-t border-[var(--border-subtle)] pt-4">
              <div className="mb-2 flex items-center justify-between">
                <label
                  htmlFor="question-count-range"
                  className="flex items-center gap-1.5 text-sm font-semibold text-[var(--ink-primary)]"
                >
                  <Sliders size={15} className="text-[var(--accent-primary)]" />
                  Số lượng câu hỏi (1 – 100)
                </label>
                <span className="font-mono text-sm font-semibold text-[var(--accent-primary)]">
                  {questionCount} câu
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <input
                  id="question-count-range"
                  type="range"
                  min={1}
                  max={100}
                  value={questionCount}
                  onChange={(event) => setQuestionCount(Number(event.target.value))}
                  className="min-w-40 flex-1 accent-[var(--accent-primary)]"
                />
                <input
                  type="number"
                  min={1}
                  max={100}
                  aria-label="Nhập số câu hỏi"
                  value={questionCount}
                  onChange={(event) =>
                    setQuestionCount(
                      Math.max(1, Math.min(100, Number(event.target.value) || 1)),
                    )
                  }
                  className="w-20 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-bg)] px-2.5 py-1.5 text-center font-mono text-sm text-[var(--ink-primary)]"
                />
              </div>
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {[10, 20, 30, 50, 100].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setQuestionCount(preset)}
                    className={`rounded-lg border px-2.5 py-1 font-mono text-xs transition ${
                      questionCount === preset
                        ? 'border-[var(--accent-primary)] bg-[var(--accent-tint)] font-semibold text-[var(--accent-primary)]'
                        : 'border-[var(--border-subtle)] bg-[var(--surface-bg)] text-[var(--ink-muted)] hover:border-[var(--accent-primary)]'
                    }`}
                  >
                    {preset} câu
                  </button>
                ))}
              </div>
            </div>

            {/* Độ khó */}
            <div className="mt-5 border-t border-[var(--border-subtle)] pt-4">
              <p className="mb-2 text-sm font-semibold text-[var(--ink-primary)]">
                Độ khó câu hỏi
              </p>
              <div className="grid grid-cols-2 gap-2">
                {DIFFICULTIES.map((item) => {
                  const active = difficulty === item.value;
                  return (
                    <button
                      key={item.value}
                      type="button"
                      onClick={() => setDifficulty(item.value)}
                      className={`rounded-xl border p-2.5 text-left transition ${
                        active
                          ? 'border-[var(--accent-primary)] bg-[var(--accent-tint)]'
                          : 'border-[var(--border-subtle)] bg-[var(--surface-bg)] hover:border-[var(--accent-primary)]'
                      }`}
                    >
                      <span className="block text-sm font-semibold text-[var(--ink-primary)]">
                        {item.label}
                      </span>
                      <span className="mt-0.5 block text-xs text-[var(--ink-muted)]">
                        {item.hint}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Giới hạn thời gian 10..90 phút */}
            <div className="mt-5 border-t border-[var(--border-subtle)] pt-4">
              <p className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-[var(--ink-primary)]">
                <Clock size={15} className="text-[var(--accent-primary)]" />
                Giới hạn thời gian (phút)
              </p>
              <div className="flex flex-wrap gap-1.5">
                {TIME_LIMIT_OPTIONS.map((minutes) => {
                  const active = timeLimitMinutes === minutes;
                  return (
                    <button
                      key={minutes}
                      type="button"
                      onClick={() => setTimeLimitMinutes(minutes)}
                      className={`rounded-lg border px-3 py-1.5 font-mono text-xs font-medium transition ${
                        active
                          ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)] text-white'
                          : 'border-[var(--border-subtle)] bg-[var(--surface-bg)] text-[var(--ink-secondary)] hover:border-[var(--accent-primary)]'
                      }`}
                    >
                      {minutes}p
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Chế độ làm bài & Ngôn ngữ */}
            <div className="mt-5 grid gap-4 border-t border-[var(--border-subtle)] pt-4 sm:grid-cols-2">
              <div>
                <p className="mb-2 text-sm font-semibold text-[var(--ink-primary)]">
                  Chế độ chấm điểm
                </p>
                <div className="space-y-1.5">
                  {MODES.map((item) => {
                    const active = mode === item.value;
                    return (
                      <button
                        key={item.value}
                        type="button"
                        onClick={() => setMode(item.value)}
                        className={`w-full rounded-xl border p-2.5 text-left transition ${
                          active
                            ? 'border-[var(--accent-primary)] bg-[var(--accent-tint)]'
                            : 'border-[var(--border-subtle)] bg-[var(--surface-bg)]'
                        }`}
                      >
                        <span className="flex items-center gap-1.5 text-xs font-semibold text-[var(--ink-primary)]">
                          {active && <CheckCircle2 size={14} className="text-[var(--accent-primary)]" />}
                          {item.label}
                        </span>
                        <span className="mt-0.5 block text-[11px] text-[var(--ink-muted)]">
                          {item.hint}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <p className="mb-2 text-sm font-semibold text-[var(--ink-primary)]">
                  Ngôn ngữ câu hỏi
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {LANGUAGES.map((item) => {
                    const active = language === item.value;
                    return (
                      <button
                        key={item.value}
                        type="button"
                        onClick={() => setLanguage(item.value)}
                        className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                          active
                            ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)] text-white'
                            : 'border-[var(--border-subtle)] bg-[var(--surface-bg)] text-[var(--ink-secondary)]'
                        }`}
                      >
                        {item.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="flex items-start gap-3 rounded-xl border border-[rgba(185,28,28,0.35)] bg-[var(--status-error-bg)] p-4 text-sm text-[var(--status-error)]"
            >
              <AlertTriangle size={18} className="mt-0.5 shrink-0" />
              <div className="flex-1">
                <p className="m-0 font-medium">{error}</p>
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="mt-1.5 text-xs font-semibold underline"
                >
                  Kiểm tra Cài đặt API AI
                </button>
              </div>
              <button
                type="button"
                aria-label="Đóng thông báo lỗi"
                onClick={() => setError('')}
                className="opacity-70 hover:opacity-100"
              >
                <XCircle size={17} />
              </button>
            </div>
          )}

          {busy && (
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4">
              <div className="h-2 overflow-hidden rounded-full bg-[var(--surface-muted)]">
                <div
                  className="h-full bg-[var(--accent-primary)] transition-all duration-300"
                  style={{ width: `${Math.max(8, progressPct)}%` }}
                />
              </div>
              <div className="mt-2.5 flex items-center justify-between gap-3 text-xs text-[var(--ink-muted)]">
                <span>{progressInfo.stage}</span>
                <span className="font-mono">
                  {progressInfo.tokensUsed.toLocaleString('vi-VN')} token
                </span>
              </div>
              <button
                type="button"
                onClick={() => abortRef.current?.abort()}
                className="mt-2 text-xs font-medium text-[var(--status-error)] underline"
              >
                Hủy tạo đề
              </button>
            </div>
          )}

          <button
            type="button"
            disabled={!canGenerate}
            onClick={() => void handleGenerate()}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[var(--accent-primary)] px-5 py-3.5 text-sm font-semibold text-white shadow-sm transition hover:bg-[var(--accent-primary-hover)] disabled:cursor-not-allowed disabled:opacity-45"
          >
            {busy ? (
              <Loader2 size={18} className="animate-spin" />
            ) : (
              <Sparkles size={18} />
            )}
            {busy ? 'AI đang soạn câu hỏi từ tài liệu…' : 'Tạo đề luyện tập ngay'}
          </button>
        </section>
      </div>
    </main>
  );
}
