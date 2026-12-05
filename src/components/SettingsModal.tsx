import { useEffect, useState } from 'react';
import {
  X,
  Key,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Sparkles,
  RotateCcw,
} from 'lucide-react';
import type { ClientProviderConfig, ProviderPreset, TokenUsage } from '../types/ai';
import { PROVIDER_PRESETS } from '../lib/storage';
import { testProviderConnection } from '../lib/quizGenerator';

interface SettingsModalProps {
  open: boolean;
  config: ClientProviderConfig;
  sessionUsage: TokenUsage;
  onClose: () => void;
  onSave: (cfg: ClientProviderConfig) => void;
  onResetUsage: () => void;
  onUsageChanged?: () => void;
}

type TestResult =
  | { type: 'success'; message: string; tokensUsed?: number }
  | { type: 'error'; message: string }
  | null;

const inputStyle: React.CSSProperties = {
  width: '100%',
  boxSizing: 'border-box',
  padding: '10px 12px',
  border: '1px solid var(--border-subtle)',
  borderRadius: 10,
  background: 'var(--surface-bg)',
  color: 'var(--ink-primary)',
  fontSize: 14,
  outlineColor: 'var(--accent-primary)',
};

const labelStyle: React.CSSProperties = {
  display: 'block',
  marginBottom: 6,
  color: 'var(--ink-primary)',
  fontSize: 13,
  fontWeight: 600,
};

function formatNumber(value: number | undefined): string {
  return (value ?? 0).toLocaleString('vi-VN');
}

export default function SettingsModal({
  open,
  config,
  sessionUsage,
  onClose,
  onSave,
  onResetUsage,
  onUsageChanged,
}: SettingsModalProps) {
  const [draft, setDraft] = useState<ClientProviderConfig>(config);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<TestResult>(null);

  useEffect(() => {
    if (open) {
      setDraft(config);
      setTesting(false);
      setTestResult(null);
    }
  }, [open, config]);

  if (!open) return null;

  const updateDraft = (patch: Partial<ClientProviderConfig>) => {
    setDraft((current) => ({ ...current, ...patch }));
    setTestResult(null);
  };

  const selectedPreset: ProviderPreset | undefined = PROVIDER_PRESETS.find(
    (preset) => preset.id === draft.provider,
  );
  const isDefault = draft.provider === 'default';

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const result = await testProviderConnection(draft);
      onUsageChanged?.();
      setTestResult({
        type: 'success',
        message: result.message,
        tokensUsed: result.usage?.totalTokens,
      });
    } catch (error) {
      setTestResult({
        type: 'error',
        message:
          error instanceof Error
            ? error.message
            : 'Không thể kết nối. Vui lòng kiểm tra lại cấu hình.',
      });
    } finally {
      setTesting(false);
    }
  };

  return (
    <div
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1000,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 16,
        background: 'rgba(15, 23, 42, 0.58)',
        backdropFilter: 'blur(3px)',
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-modal-title"
        style={{
          width: 'min(700px, 100%)',
          maxHeight: '90vh',
          overflowY: 'auto',
          border: '1px solid var(--border-subtle)',
          borderRadius: 16,
          background: 'var(--surface-card)',
          color: 'var(--ink-primary)',
          boxShadow: '0 24px 70px rgba(0, 0, 0, 0.24)',
        }}
      >
        <header
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 16,
            padding: '18px 24px',
            borderBottom: '1px solid var(--border-subtle)',
          }}
        >
          <div>
            <h2
              id="settings-modal-title"
              style={{
                margin: 0,
                fontSize: 20,
                fontFamily: 'var(--font-display)',
              }}
            >
              Cài đặt Nhà cung cấp AI & Token
            </h2>
            <p style={{ margin: '4px 0 0', color: 'var(--ink-muted)', fontSize: 13 }}>
              Dùng key mặc định bảo mật trên Netlify hoặc chuyển sang key riêng (OpenAI, Google, OpenRouter...).
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            style={{
              display: 'grid',
              placeItems: 'center',
              width: 36,
              height: 36,
              border: 0,
              borderRadius: 8,
              background: 'transparent',
              color: 'var(--ink-muted)',
              cursor: 'pointer',
            }}
          >
            <X size={20} />
          </button>
        </header>

        <div style={{ display: 'grid', gap: 20, padding: 24 }}>
          <section>
            <h3 style={{ margin: '0 0 10px', fontSize: 14, fontWeight: 600 }}>
              Chọn nhà cung cấp AI
            </h3>
            <div
              role="radiogroup"
              aria-label="Chọn nhà cung cấp AI"
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(195px, 1fr))',
                gap: 10,
              }}
            >
              {PROVIDER_PRESETS.map((preset) => {
                const active = draft.provider === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => {
                      updateDraft({
                        provider: preset.id,
                        baseUrl: preset.defaultBaseUrl,
                        model: preset.defaultModel,
                      });
                    }}
                    style={{
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: 10,
                      padding: 12,
                      textAlign: 'left',
                      border: `1px solid ${active ? 'var(--accent-primary)' : 'var(--border-subtle)'}`,
                      borderRadius: 10,
                      background: active
                        ? 'color-mix(in srgb, var(--accent-primary) 9%, var(--surface-card))'
                        : 'var(--surface-card)',
                      color: 'var(--ink-primary)',
                      cursor: 'pointer',
                    }}
                  >
                    <span
                      aria-hidden="true"
                      style={{
                        flex: '0 0 auto',
                        width: 16,
                        height: 16,
                        marginTop: 2,
                        border: `2px solid ${active ? 'var(--accent-primary)' : 'var(--border-subtle)'}`,
                        borderRadius: '50%',
                        boxShadow: active ? 'inset 0 0 0 4px var(--surface-card)' : undefined,
                        background: active ? 'var(--accent-primary)' : 'transparent',
                      }}
                    />
                    <span>
                      <strong style={{ display: 'block', fontSize: 13 }}>{preset.label}</strong>
                      <span
                        style={{
                          display: 'block',
                          marginTop: 3,
                          color: 'var(--ink-muted)',
                          fontSize: 12,
                          lineHeight: 1.4,
                        }}
                      >
                        {preset.description}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          {isDefault ? (
            <div
              style={{
                display: 'flex',
                gap: 12,
                padding: 14,
                border: '1px solid var(--border-subtle)',
                borderRadius: 10,
                background: 'var(--surface-bg)',
              }}
            >
              <Sparkles size={19} color="var(--accent-primary)" style={{ flex: '0 0 auto', marginTop: 2 }} />
              <div>
                <strong style={{ fontSize: 14 }}>Chế độ mặc định (Claude Haiku 5.5)</strong>
                <p style={{ margin: '4px 0 0', color: 'var(--ink-muted)', fontSize: 13, lineHeight: 1.55 }}>
                  Yêu cầu được gửi qua Netlify Function sử dụng biến môi trường máy chủ (API key không bao giờ bị lộ ra mã nguồn frontend hay GitHub).
                </p>
              </div>
            </div>
          ) : (
            <section style={{ display: 'grid', gap: 14 }}>
              <div>
                <label htmlFor="provider-base-url" style={labelStyle}>
                  Base URL
                </label>
                <input
                  id="provider-base-url"
                  type="url"
                  value={draft.baseUrl ?? ''}
                  onChange={(event) => updateDraft({ baseUrl: event.target.value })}
                  placeholder="https://api.example.com/v1"
                  style={inputStyle}
                />
              </div>

              <div>
                <label htmlFor="provider-model" style={labelStyle}>
                  Model
                </label>
                <input
                  id="provider-model"
                  value={draft.model ?? ''}
                  onChange={(event) => updateDraft({ model: event.target.value })}
                  placeholder="Nhập tên model (ví dụ: claude-haiku-5-5)"
                  style={inputStyle}
                />
                {!!selectedPreset?.suggestedModels.length && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7, marginTop: 8 }}>
                    {selectedPreset.suggestedModels.map((model) => (
                      <button
                        key={model}
                        type="button"
                        onClick={() => updateDraft({ model })}
                        style={{
                          padding: '5px 10px',
                          border: `1px solid ${draft.model === model ? 'var(--accent-primary)' : 'var(--border-subtle)'}`,
                          borderRadius: 999,
                          background: 'var(--surface-bg)',
                          color: draft.model === model ? 'var(--accent-primary)' : 'var(--ink-muted)',
                          fontSize: 12,
                          fontFamily: 'var(--font-mono)',
                          cursor: 'pointer',
                        }}
                      >
                        {model}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <label htmlFor="provider-api-key" style={labelStyle}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <Key size={14} /> API Key riêng
                  </span>
                </label>
                <input
                  id="provider-api-key"
                  type="password"
                  autoComplete="new-password"
                  value={draft.apiKey ?? ''}
                  onChange={(event) => updateDraft({ apiKey: event.target.value })}
                  placeholder="sk-..."
                  style={inputStyle}
                />
                <p style={{ margin: '6px 0 0', color: 'var(--ink-muted)', fontSize: 12, lineHeight: 1.5 }}>
                  Key riêng chỉ lưu trong localStorage trên trình duyệt của bạn và đi qua proxy /api/ai để tương thích mọi nhà cung cấp mà không bị chặn CORS.
                </p>
              </div>
            </section>
          )}

          <section
            style={{
              padding: 14,
              border: '1px solid var(--border-subtle)',
              borderRadius: 10,
              background: 'var(--surface-bg)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <h3 style={{ margin: 0, fontSize: 14, fontWeight: 600 }}>
                Thống kê Token đã dùng (trên trình duyệt này)
              </h3>
              <button
                type="button"
                onClick={onResetUsage}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '5px 10px',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: 7,
                  background: 'var(--surface-card)',
                  color: 'var(--ink-muted)',
                  fontSize: 12,
                  cursor: 'pointer',
                }}
              >
                <RotateCcw size={13} /> Đặt lại
              </button>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10, marginTop: 12 }}>
              {[
                ['Prompt', sessionUsage.promptTokens],
                ['Completion', sessionUsage.completionTokens],
                ['Tổng cộng', sessionUsage.totalTokens],
              ].map(([label, value]) => (
                <div key={String(label)}>
                  <div style={{ color: 'var(--ink-muted)', fontSize: 12 }}>{label}</div>
                  <strong
                    style={{
                      display: 'block',
                      marginTop: 3,
                      fontSize: 16,
                      fontFamily: 'var(--font-mono)',
                    }}
                  >
                    {formatNumber(value as number)}
                  </strong>
                </div>
              ))}
            </div>
          </section>

          <div>
            <button
              type="button"
              onClick={handleTest}
              disabled={testing}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
                padding: '9px 14px',
                border: '1px solid var(--border-subtle)',
                borderRadius: 9,
                background: 'var(--surface-bg)',
                color: 'var(--ink-primary)',
                fontSize: 13,
                fontWeight: 600,
                cursor: testing ? 'wait' : 'pointer',
                opacity: testing ? 0.7 : 1,
              }}
            >
              {testing ? <Loader2 size={16} className="animate-spin" /> : <CheckCircle2 size={16} />}
              {testing ? 'Đang kiểm tra…' : 'Kiểm tra kết nối (~10 token)'}
            </button>

            {testResult?.type === 'success' && (
              <div
                role="status"
                style={{
                  display: 'flex',
                  gap: 9,
                  marginTop: 12,
                  padding: 11,
                  border: '1px solid rgba(21, 128, 61, 0.35)',
                  borderRadius: 9,
                  background: 'rgba(21, 128, 61, 0.08)',
                  color: 'var(--status-success)',
                  fontSize: 13,
                }}
              >
                <CheckCircle2 size={17} style={{ flex: '0 0 auto', marginTop: 1 }} />
                <span>
                  {testResult.message}
                  {typeof testResult.tokensUsed === 'number'
                    ? ` · Đã tiêu ${formatNumber(testResult.tokensUsed)} token`
                    : ''}
                  .
                </span>
              </div>
            )}
            {testResult?.type === 'error' && (
              <div
                role="alert"
                style={{
                  display: 'flex',
                  gap: 9,
                  marginTop: 12,
                  padding: 11,
                  border: '1px solid rgba(185, 28, 28, 0.35)',
                  borderRadius: 9,
                  background: 'rgba(185, 28, 28, 0.08)',
                  color: 'var(--status-error)',
                  fontSize: 13,
                }}
              >
                <AlertCircle size={17} style={{ flex: '0 0 auto', marginTop: 1 }} />
                <span>{testResult.message}</span>
              </div>
            )}
          </div>
        </div>

        <footer
          style={{
            display: 'flex',
            justifyContent: 'flex-end',
            gap: 10,
            padding: '16px 24px',
            borderTop: '1px solid var(--border-subtle)',
          }}
        >
          <button
            type="button"
            onClick={onClose}
            style={{
              padding: '9px 14px',
              border: '1px solid var(--border-subtle)',
              borderRadius: 9,
              background: 'var(--surface-card)',
              color: 'var(--ink-primary)',
              fontSize: 13,
              cursor: 'pointer',
            }}
          >
            Hủy
          </button>
          <button
            type="button"
            onClick={() => onSave(draft)}
            style={{
              padding: '9px 18px',
              border: 0,
              borderRadius: 9,
              background: 'var(--accent-primary)',
              color: '#fff',
              fontSize: 13,
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Lưu cài đặt
          </button>
        </footer>
      </section>
    </div>
  );
}
