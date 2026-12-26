import { useMemo, useRef, useState } from 'react';
import {
  Copy,
  Download,
  Plus,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  DEFAULT_AUDIT_FILTER_CONFIG,
  sanitizePromptMessages,
  summarizeAuditStats,
  type AuditFilterConfig,
  type AuditRule,
  type AuditRuleAction,
  type AuditRuleKind,
} from '../lib/auditFilter';
import {
  loadAuditFilterConfig,
  parseAuditFilterConfig,
  saveAuditFilterConfig,
  serializeAuditFilterConfig,
} from '../lib/auditFilterReaderAdapter';

function makeRuleId(): string {
  return `rule-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function isValidRegex(pattern: string, flags = 'gi'): boolean {
  if (!pattern) return true;
  try {
    const cleanFlags = (flags || 'gi').replace(/[^gimsuy]/g, '');
    new RegExp(pattern, cleanFlags);
    return true;
  } catch {
    return false;
  }
}

export function AuditFilterPanel() {
  const [config, setConfig] = useState<AuditFilterConfig>(() => loadAuditFilterConfig());
  const [notice, setNotice] = useState<{ text: string; isError?: boolean } | null>(null);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [testInput, setTestInput] = useState(
    '{"author":"user@example.com","note":"这里是一段含 sk-1234567890abcdefghijklmnop 的测试文本","phone":"13800138000"}'
  );
  const fileInputRef = useRef<HTMLInputElement>(null);

  const showNotice = (text: string, isError = false) => {
    setNotice({ text, isError });
    window.setTimeout(() => {
      setNotice((curr) => (curr?.text === text ? null : curr));
    }, 3500);
  };

  const commit = (next: AuditFilterConfig) => {
    setConfig(next);
    saveAuditFilterConfig(next);
  };

  const updateRule = (id: string, patch: Partial<AuditRule>) => {
    commit({
      ...config,
      rules: config.rules.map((r) => (r.id === id ? { ...r, ...patch } : r)),
    });
  };

  const addRule = () => {
    const created: AuditRule = {
      id: makeRuleId(),
      name: '',
      pattern: '',
      kind: 'literal',
      action: 'block',
      enabled: true,
      flags: 'gi',
      category: 'custom',
    };
    commit({
      ...config,
      rules: [created, ...config.rules],
    });
  };

  const removeRule = (id: string) => {
    commit({
      ...config,
      rules: config.rules.filter((r) => r.id !== id),
    });
  };

  const handleImportFile = async (file: File) => {
    try {
      const text = await file.text();
      const next = parseAuditFilterConfig(text);
      commit(next);
      showNotice(`已导入配置（共 ${next.rules.length} 条规则）`);
    } catch (err) {
      showNotice(err instanceof Error ? err.message : '导入配置失败', true);
    }
  };

  const handleImportPaste = () => {
    const trimmed = pasteText.trim();
    if (!trimmed) {
      showNotice('请先粘贴 JSON 配置内容', true);
      return;
    }
    try {
      const next = parseAuditFilterConfig(trimmed);
      commit(next);
      setPasteOpen(false);
      setPasteText('');
      showNotice(`已导入配置（共 ${next.rules.length} 条规则）`);
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'JSON 解析失败', true);
    }
  };

  const handleCopyJson = () => {
    void navigator.clipboard
      ?.writeText(serializeAuditFilterConfig(config))
      .then(() => showNotice('配置 JSON 已复制到剪贴板'))
      .catch(() => showNotice('复制失败，请检查浏览器剪贴板权限', true));
  };

  const handleDownloadJson = () => {
    const blob = new Blob([serializeAuditFilterConfig(config)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'audit-filter-config.json';
    a.click();
    URL.revokeObjectURL(url);
    showNotice('已导出 audit-filter-config.json');
  };

  const handleReset = () => {
    commit({
      ...DEFAULT_AUDIT_FILTER_CONFIG,
      privacy: { ...DEFAULT_AUDIT_FILTER_CONFIG.privacy },
      structure: { ...DEFAULT_AUDIT_FILTER_CONFIG.structure },
      rules: [],
    });
    showNotice('已恢复默认审核过滤配置');
  };

  const testPreview = useMemo(() => {
    const res = sanitizePromptMessages([{ role: 'user', content: testInput }], config, 'preview');
    const first = res.value[0];
    return {
      output: typeof first?.content === 'string' ? first.content : '',
      summary: summarizeAuditStats(res.stats),
      stats: res.stats,
    };
  }, [config, testInput]);

  return (
    <div className="space-y-6 pt-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[var(--accent)]" />
            <span>提示词审核与隐私过滤</span>
          </h2>
          <p className="text-xs text-[var(--text-secondary)] mt-1 leading-relaxed">
            统一作用于全部 4 处 OpenAI 请求入口：手动选段弹窗、后台生图队列、翻页/每章自动生图、角色卡 AI 提取。只处理发送给模型的消息副本，不修改本地书库原文。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handleImportFile(file);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="h-9 px-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs font-medium flex items-center gap-1.5 hover:bg-[var(--bg-subtle)]"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>导入文件</span>
          </button>
          <button
            type="button"
            onClick={() => setPasteOpen((prev) => !prev)}
            className="h-9 px-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs font-medium hover:bg-[var(--bg-subtle)]"
          >
            粘贴导入
          </button>
          <button
            type="button"
            onClick={handleCopyJson}
            className="h-9 px-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs font-medium flex items-center gap-1.5 hover:bg-[var(--bg-subtle)]"
          >
            <Copy className="w-3.5 h-3.5" />
            <span>复制 JSON</span>
          </button>
          <button
            type="button"
            onClick={handleDownloadJson}
            className="h-9 px-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs font-medium flex items-center gap-1.5 hover:bg-[var(--bg-subtle)]"
          >
            <Download className="w-3.5 h-3.5" />
            <span>导出</span>
          </button>
          <button
            type="button"
            onClick={handleReset}
            className="h-9 px-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs font-medium text-[var(--text-secondary)] flex items-center gap-1.5 hover:text-[var(--danger)]"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>恢复默认</span>
          </button>
        </div>
      </div>

      {notice && (
        <p
          className={`text-xs px-3 py-2 rounded-lg border ${
            notice.isError
              ? 'border-[var(--danger)]/40 bg-[var(--danger)]/10 text-[var(--danger)]'
              : 'border-[var(--accent)]/40 bg-[var(--accent-soft)] text-[var(--accent)]'
          }`}
        >
          {notice.text}
        </p>
      )}

      {pasteOpen && (
        <div className="p-4 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] space-y-3">
          <p className="text-xs font-medium text-[var(--text-primary)]">粘贴审核过滤器 JSON 配置</p>
          <textarea
            rows={5}
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            placeholder='{"enabled": true, "privacy": {...}, "structure": {...}, "rules": [...]}'
            className="w-full p-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-mono-tabular focus:outline-none focus:border-[var(--accent)]"
          />
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setPasteOpen(false);
                setPasteText('');
              }}
              className="h-9 px-3 rounded-lg border border-[var(--border-hairline)] text-xs text-[var(--text-secondary)]"
            >
              取消
            </button>
            <button
              type="button"
              onClick={handleImportPaste}
              className="h-9 px-3.5 rounded-lg bg-[var(--accent)] text-white text-xs font-medium"
            >
              确认导入
            </button>
          </div>
        </div>
      )}

      {/* Global switches */}
      <div className="p-5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] space-y-5">
        <label className="flex items-center gap-3 cursor-pointer">
          <input
            type="checkbox"
            checked={config.enabled}
            onChange={(e) => commit({ ...config, enabled: e.target.checked })}
            className="w-4 h-4 accent-[var(--accent)]"
          />
          <div>
            <span className="text-sm font-medium block">启用发送前审核与隐私过滤</span>
            <span className="text-xs text-[var(--text-muted)]">
              关闭后所有 OpenAI 请求将直接发送原始消息，不做脱敏或规则拦截
            </span>
          </div>
        </label>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5 pt-4 border-t border-[var(--border-hairline)]">
          <div className="space-y-2.5">
            <h3 className="text-xs font-semibold text-[var(--text-secondary)]">隐私字段自动脱敏</h3>
            <div className="flex flex-wrap gap-4 text-xs text-[var(--text-primary)]">
              {(
                [
                  ['email', '邮箱地址'],
                  ['phone', '电话号码（10–15位）'],
                  ['apiKey', '常见 API Key'],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={config.privacy[key]}
                    disabled={!config.enabled}
                    onChange={(e) =>
                      commit({
                        ...config,
                        privacy: { ...config.privacy, [key]: e.target.checked },
                      })
                    }
                    className="w-4 h-4 accent-[var(--accent)]"
                  />
                  <span className={config.enabled ? '' : 'opacity-50'}>{label}</span>
                </label>
              ))}
            </div>
            <p className="text-[11px] text-[var(--text-muted)]">
              命中的隐私值会替换为 <span className="font-mono-tabular">[[YUE_DU_PRIVATE_n_END]]</span> 令牌，不会随模型输出自动还原。
            </p>
          </div>

          <div className="space-y-2.5">
            <h3 className="text-xs font-semibold text-[var(--text-secondary)]">结构化字段感知</h3>
            <div className="flex flex-wrap gap-4 text-xs text-[var(--text-primary)]">
              {(
                [
                  ['json', 'JSON'],
                  ['xml', 'XML'],
                  ['yaml', 'YAML'],
                  ['keyValue', 'KV 键值'],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={config.structure[key]}
                    disabled={!config.enabled}
                    onChange={(e) =>
                      commit({
                        ...config,
                        structure: { ...config.structure, [key]: e.target.checked },
                      })
                    }
                    className="w-4 h-4 accent-[var(--accent)]"
                  />
                  <span className={config.enabled ? '' : 'opacity-50'}>{label}</span>
                </label>
              ))}
            </div>
            <p className="text-[11px] text-[var(--text-muted)]">
              尽可能仅清洗结构化文本中的“值”，保留键名与标签结构不变。
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-4 border-t border-[var(--border-hairline)]">
          <label className="block">
            <span className="text-xs text-[var(--text-muted)] block mb-1">屏蔽动作占位符（block）</span>
            <input
              type="text"
              value={config.blockedPlaceholder}
              disabled={!config.enabled}
              onChange={(e) => commit({ ...config, blockedPlaceholder: e.target.value })}
              className="w-full h-10 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-mono-tabular disabled:opacity-60"
            />
          </label>
          <label className="block">
            <span className="text-xs text-[var(--text-muted)] block mb-1">替换动作占位符（mask）</span>
            <input
              type="text"
              value={config.maskPlaceholder}
              disabled={!config.enabled}
              onChange={(e) => commit({ ...config, maskPlaceholder: e.target.value })}
              className="w-full h-10 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-mono-tabular disabled:opacity-60"
            />
          </label>
        </div>
      </div>

      {/* Custom rules list */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold tabular-nums">
              自定义过滤规则（{config.rules.length}）
            </h3>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              支持普通文本或正则表达式，每条规则可单独设置启停与处理动作（屏蔽 / 替换 / 删除）
            </p>
          </div>
          <button
            type="button"
            onClick={addRule}
            className="h-9 px-3 rounded-lg bg-[var(--accent)] text-white text-xs font-medium flex items-center gap-1 shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>新增规则</span>
          </button>
        </div>

        {config.rules.length === 0 ? (
          <div className="p-6 rounded-xl border border-dashed border-[var(--border-hairline)] bg-[var(--bg-surface)] text-center text-xs text-[var(--text-muted)]">
            暂无自定义规则。点击右上角「新增规则」添加屏蔽词或正则过滤规则。
          </div>
        ) : (
          <div className="space-y-3">
            {config.rules.map((rule) => {
              const regexValid =
                rule.kind !== 'regex' || isValidRegex(rule.pattern, rule.flags);
              return (
                <div
                  key={rule.id}
                  className="p-4 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] space-y-3"
                >
                  <div className="flex flex-wrap items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={rule.enabled}
                      onChange={(e) => updateRule(rule.id, { enabled: e.target.checked })}
                      aria-label="启用规则"
                      className="w-4 h-4 accent-[var(--accent)] shrink-0"
                    />
                    <input
                      type="text"
                      value={rule.name}
                      onChange={(e) => updateRule(rule.id, { name: e.target.value })}
                      placeholder="规则名称（可选，方便识别）"
                      className="flex-1 min-w-[160px] h-9 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs"
                    />
                    <select
                      value={rule.kind}
                      onChange={(e) =>
                        updateRule(rule.id, { kind: e.target.value as AuditRuleKind })
                      }
                      className="h-9 px-2.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs"
                    >
                      <option value="literal">普通文本</option>
                      <option value="regex">正则表达式</option>
                    </select>
                    <select
                      value={rule.action}
                      onChange={(e) =>
                        updateRule(rule.id, { action: e.target.value as AuditRuleAction })
                      }
                      className="h-9 px-2.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs"
                    >
                      <option value="block">屏蔽（{config.blockedPlaceholder || '占位'}）</option>
                      <option value="mask">替换（{config.maskPlaceholder || '占位'}）</option>
                      <option value="remove">直接删除</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => removeRule(rule.id)}
                      aria-label="删除规则"
                      className="w-9 h-9 flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--danger)] hover:bg-[var(--bg-subtle)] shrink-0"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="flex flex-wrap gap-2.5">
                    <input
                      type="text"
                      value={rule.pattern}
                      onChange={(e) => updateRule(rule.id, { pattern: e.target.value })}
                      placeholder={
                        rule.kind === 'regex'
                          ? '输入正则，例如：\\bsecret_\\w+'
                          : '输入要匹配的关键词或短语'
                      }
                      className={`flex-1 min-w-[200px] h-9 px-3 rounded-lg bg-[var(--bg-canvas)] border text-xs font-mono-tabular ${
                        regexValid
                          ? 'border-[var(--border-hairline)] focus:border-[var(--accent)]'
                          : 'border-[var(--danger)]'
                      } focus:outline-none`}
                    />
                    {rule.kind === 'regex' && (
                      <input
                        type="text"
                        value={rule.flags ?? 'gi'}
                        onChange={(e) => updateRule(rule.id, { flags: e.target.value })}
                        placeholder="gi"
                        aria-label="正则标志"
                        className="w-20 h-9 px-2.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-mono-tabular"
                      />
                    )}
                  </div>
                  {!regexValid && (
                    <p className="text-[11px] text-[var(--danger)]">
                      正则表达式语法无效，当前规则会被自动跳过。
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Live test bench */}
      <section className="p-4 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold text-[var(--text-secondary)]">
            过滤效果实时测试
          </span>
          <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
            {testPreview.summary}
          </span>
        </div>
        <textarea
          rows={3}
          value={testInput}
          onChange={(e) => setTestInput(e.target.value)}
          placeholder="输入普通文本、JSON、XML、YAML 或 KV 文本测试..."
          className="w-full p-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-mono-tabular focus:outline-none focus:border-[var(--accent)]"
        />
        <div className="space-y-1">
          <span className="text-[11px] text-[var(--text-muted)]">过滤后输出：</span>
          <pre className="p-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-mono-tabular whitespace-pre-wrap break-all text-[var(--text-primary)]">
            {testPreview.output || '（空）'}
          </pre>
        </div>
      </section>
    </div>
  );
}
