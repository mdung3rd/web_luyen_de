import { useEffect, useState } from 'react';
import {
  AlertCircle,
  BookMarked,
  GraduationCap,
  Loader2,
  Moon,
  PlusCircle,
  Sun,
} from 'lucide-react';
import type {
  ClientProviderConfig,
  QuizAttempt,
  QuizQuestion,
  QuizSet,
  TokenUsage,
} from './types/ai';
import {
  deleteAttempt,
  deleteQuiz,
  exportQuizzesJson,
  listAttempts,
  listQuizzes,
  loadProviderConfig,
  loadSessionTokenUsage,
  loadTheme,
  resetSessionTokenUsage,
  saveAttempt,
  saveProviderConfig,
  saveQuiz,
  saveTheme,
} from './lib/storage';
import UploadSetupView from './components/UploadSetupView';
import QuizRunnerView from './components/QuizRunnerView';
import LibraryView from './components/LibraryView';
import SettingsModal from './components/SettingsModal';
import {
  buildShareUrl,
  copyTextToClipboard,
  extractShareIdFromLocation,
  fetchSharedQuiz,
  publishSharedQuiz,
} from './lib/shareQuiz';

type TabView = 'create' | 'library' | 'runner';

export default function App() {
  const [tab, setTab] = useState<TabView>('create');
  const [theme, setTheme] = useState<'light' | 'dark'>(() => loadTheme());
  const [providerConfig, setProviderConfig] = useState<ClientProviderConfig>(() =>
    loadProviderConfig(),
  );
  const [sessionUsage, setSessionUsage] = useState<TokenUsage>(() =>
    loadSessionTokenUsage(),
  );
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [quizzes, setQuizzes] = useState<QuizSet[]>([]);
  const [attempts, setAttempts] = useState<QuizAttempt[]>([]);
  const [activeQuiz, setActiveQuiz] = useState<QuizSet | null>(null);
  const [loadingShared, setLoadingShared] = useState(false);
  const [sharedError, setSharedError] = useState('');

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    saveTheme(theme);
  }, [theme]);

  useEffect(() => {
    void Promise.all([listQuizzes(), listAttempts()]).then(
      ([savedQuizzes, savedAttempts]) => {
        setQuizzes(savedQuizzes);
        setAttempts(savedAttempts);
      },
    );

    const shareId = extractShareIdFromLocation(window.location);
    if (shareId) {
      setLoadingShared(true);
      setSharedError('');
      void fetchSharedQuiz(shareId)
        .then(async (sharedQuiz) => {
          const normalized: QuizSet = { ...sharedQuiz, shareId };
          await saveQuiz(normalized);
          setQuizzes((prev) => [
            normalized,
            ...prev.filter((item) => item.id !== normalized.id),
          ]);
          setActiveQuiz(normalized);
          setTab('runner');
        })
        .catch((err) => {
          setSharedError(
            err instanceof Error
              ? err.message
              : 'Không thể tải bộ đề từ đường dẫn này.',
          );
        })
        .finally(() => {
          setLoadingShared(false);
        });
    }
  }, []);

  useEffect(() => {
    const onShortcut = (event: KeyboardEvent) => {
      if (event.ctrlKey && event.shiftKey && event.key.toLowerCase() === 's') {
        event.preventDefault();
        setSessionUsage(loadSessionTokenUsage());
        setSettingsOpen(true);
      }
    };
    window.addEventListener('keydown', onShortcut);
    return () => window.removeEventListener('keydown', onShortcut);
  }, []);

  const refreshUsage = () => {
    setSessionUsage(loadSessionTokenUsage());
  };

  const navigateTab = (nextTab: TabView, shareId?: string) => {
    setSharedError('');
    setTab(nextTab);
    if (nextTab === 'runner' && shareId) {
      window.history.replaceState(null, '', `/de/${encodeURIComponent(shareId)}`);
    } else if (nextTab !== 'runner' && window.location.pathname !== '/') {
      window.history.replaceState(null, '', '/');
    }
  };

  const attachShareId = async (quiz: QuizSet, shareId: string): Promise<QuizSet> => {
    const updated: QuizSet = { ...quiz, shareId };
    await saveQuiz(updated);
    setQuizzes((prev) =>
      prev.map((item) => (item.id === updated.id ? updated : item)),
    );
    setActiveQuiz((curr) => (curr && curr.id === updated.id ? updated : curr));
    return updated;
  };

  const handleShareQuiz = async (quiz: QuizSet): Promise<string> => {
    const shareId = quiz.shareId || (await publishSharedQuiz(quiz));
    if (!quiz.shareId) {
      await attachShareId(quiz, shareId);
    }
    const url = buildShareUrl(shareId);
    await copyTextToClipboard(url);
    return url;
  };

  const handleQuizCreated = async (quiz: QuizSet) => {
    await saveQuiz(quiz);
    setQuizzes((prev) => [quiz, ...prev.filter((item) => item.id !== quiz.id)]);
    setActiveQuiz(quiz);
    refreshUsage();
    navigateTab('runner', quiz.shareId);

    // Auto-save to Netlify Blobs in the background so the quiz gets a shareable link right away
    void publishSharedQuiz(quiz)
      .then(async (shareId) => {
        await attachShareId(quiz, shareId);
        window.history.replaceState(null, '', `/de/${encodeURIComponent(shareId)}`);
      })
      .catch(() => {
        // Silent fallback: user can still click "Chia sẻ link" to retry publishing later
      });
  };

  const handleSaveAttempt = async (attempt: QuizAttempt) => {
    await saveAttempt(attempt);
    setAttempts((prev) => [attempt, ...prev]);
  };

  const handleStartMistakesQuiz = (
    wrongQuestions: QuizQuestion[],
    sourceQuiz: QuizSet,
  ) => {
    if (!wrongQuestions.length) return;
    const retakeQuiz: QuizSet = {
      ...sourceQuiz,
      id: `retake-${sourceQuiz.id}-${Date.now().toString(36)}`,
      title: `Ôn câu sai: ${sourceQuiz.title}`,
      createdAt: Date.now(),
      questions: wrongQuestions,
      tokenUsage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
      insufficientSource: false,
      insufficientNote: undefined,
    };
    setActiveQuiz(retakeQuiz);
    setTab('runner');
  };

  const handleDeleteQuiz = async (id: string) => {
    await deleteQuiz(id);
    setQuizzes((prev) => prev.filter((item) => item.id !== id));
  };

  const handleDeleteAttempt = async (id: string) => {
    await deleteAttempt(id);
    setAttempts((prev) => prev.filter((item) => item.id !== id));
  };

  const handleImportQuizzes = async (imported: QuizSet[]) => {
    for (const quiz of imported) {
      await saveQuiz(quiz);
    }
    const updated = await listQuizzes();
    setQuizzes(updated);
  };

  const handleExportQuiz = (quiz: QuizSet) => {
    const json = exportQuizzesJson([quiz]);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${quiz.title.replace(/[^\w\-]+/g, '_') || 'bo-de'}.json`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="min-h-screen">
      <nav className="sticky top-0 z-40 border-b border-[var(--border-subtle)] bg-[var(--surface-elevated)]/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <button
            type="button"
            onClick={() => navigateTab('create')}
            className="flex items-center gap-2.5 text-left"
          >
            <span className="flex size-9 items-center justify-center rounded-xl bg-[var(--accent-primary)] text-white">
              <GraduationCap size={20} />
            </span>
            <span>
              <strong className="font-display block text-lg leading-none text-[var(--ink-primary)]">
                Luyện Đề AI
              </strong>
              <span className="text-[11px] text-[var(--ink-muted)]">
                Bám sát tài liệu · Đa môn học
              </span>
            </span>
          </button>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => navigateTab('create')}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-sm font-medium transition ${
                tab === 'create'
                  ? 'bg-[var(--accent-primary)] text-white'
                  : 'text-[var(--ink-secondary)] hover:bg-[var(--surface-muted)]'
              }`}
            >
              <PlusCircle size={15} /> Tạo đề
            </button>

            <button
              type="button"
              onClick={() => navigateTab('library')}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-sm font-medium transition ${
                tab === 'library'
                  ? 'bg-[var(--accent-primary)] text-white'
                  : 'text-[var(--ink-secondary)] hover:bg-[var(--surface-muted)]'
              }`}
            >
              <BookMarked size={15} /> Kho đề ({quizzes.length})
            </button>

            {activeQuiz && (
              <button
                type="button"
                onClick={() => navigateTab('runner', activeQuiz.shareId)}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-sm font-medium transition ${
                  tab === 'runner'
                    ? 'bg-[var(--accent-primary)] text-white'
                    : 'border border-[var(--border-subtle)] bg-[var(--surface-card)] text-[var(--accent-primary)]'
                }`}
              >
                Đang làm ({activeQuiz.questions.length} câu)
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
              aria-label={theme === 'light' ? 'Bật chế độ tối' : 'Bật chế độ sáng'}
              className="flex size-9 items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] text-[var(--ink-primary)] hover:border-[var(--accent-primary)]"
            >
              {theme === 'light' ? <Moon size={16} /> : <Sun size={16} />}
            </button>
          </div>
        </div>
      </nav>

      <div className="min-h-[calc(100vh-116px)]">
        {loadingShared ? (
          <main className="mx-auto flex max-w-xl flex-col items-center justify-center px-4 py-24 text-center">
            <Loader2 size={32} className="animate-spin text-[var(--accent-primary)]" />
            <p className="mt-4 text-sm font-medium text-[var(--ink-primary)]">
              Đang tải bộ đề được chia sẻ…
            </p>
          </main>
        ) : sharedError ? (
          <main className="mx-auto max-w-lg px-4 py-20 text-center">
            <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-7 shadow-xs">
              <AlertCircle size={32} className="mx-auto text-[var(--status-error)]" />
              <h2 className="font-display mt-3 text-xl font-semibold text-[var(--ink-primary)]">
                Không thể mở bộ đề
              </h2>
              <p className="mt-2 text-sm text-[var(--ink-muted)]">{sharedError}</p>
              <button
                type="button"
                onClick={() => navigateTab('create')}
                className="mt-5 rounded-xl bg-[var(--accent-primary)] px-4 py-2 text-sm font-semibold text-white hover:bg-[var(--accent-primary-hover)]"
              >
                Về trang tạo đề
              </button>
            </div>
          </main>
        ) : (
          <>
            {tab === 'create' && (
              <UploadSetupView
                providerConfig={providerConfig}
                onQuizCreated={(quiz) => void handleQuizCreated(quiz)}
              />
            )}

            {tab === 'library' && (
              <LibraryView
                quizzes={quizzes}
                attempts={attempts}
                onOpenQuiz={(quiz) => {
                  setActiveQuiz(quiz);
                  navigateTab('runner', quiz.shareId);
                }}
                onStartMistakesQuiz={handleStartMistakesQuiz}
                onDeleteQuiz={(id) => void handleDeleteQuiz(id)}
                onDeleteAttempt={(id) => void handleDeleteAttempt(id)}
                onImportQuizzes={(imported) => void handleImportQuizzes(imported)}
                onShareQuiz={handleShareQuiz}
                onGoCreate={() => navigateTab('create')}
              />
            )}

            {tab === 'runner' && activeQuiz && (
              <QuizRunnerView
                quiz={activeQuiz}
                onSaveAttempt={(attempt) => void handleSaveAttempt(attempt)}
                onStartMistakesQuiz={handleStartMistakesQuiz}
                onBackToHome={() => navigateTab('library')}
                onExportQuiz={handleExportQuiz}
                onShareQuiz={handleShareQuiz}
              />
            )}
          </>
        )}
      </div>

      <footer className="border-t border-[var(--border-subtle)] py-4 text-center text-xs text-[var(--ink-muted)]">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 px-4 sm:px-6">
          <span>Luyện Đề AI · Ôn tập bám sát tài liệu học tập</span>
          <button
            type="button"
            onClick={() => {
              refreshUsage();
              setSettingsOpen(true);
            }}
            className="text-[11px] text-[var(--ink-muted)] opacity-55 transition hover:opacity-100"
          >
            Tùy chọn giáo viên
          </button>
        </div>
      </footer>

      <SettingsModal
        open={settingsOpen}
        config={providerConfig}
        sessionUsage={sessionUsage}
        onClose={() => {
          refreshUsage();
          setSettingsOpen(false);
        }}
        onSave={(cfg) => {
          saveProviderConfig(cfg);
          setProviderConfig(cfg);
          refreshUsage();
          setSettingsOpen(false);
        }}
        onResetUsage={() => {
          setSessionUsage(resetSessionTokenUsage());
        }}
        onUsageChanged={refreshUsage}
      />
    </div>
  );
}
