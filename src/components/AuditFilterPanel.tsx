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
  validateCustomRegex,
  type AuditFilterConfig,
  type AuditRule,
  type AuditRuleAction,
  type AuditRuleKind,
  type ContentFilterMode,
} from '../lib/auditFilter';
import {
  DEFAULT_AGE_TERMS,
  DEFAULT_OCCUPATION_TERMS,
  DEFAULT_SCHOOL_TERMS,
  DEFAULT_SENSITIVE_TERMS,
} from '../lib/auditFilterLexicon';
import {
  loadAuditFilterConfig,
  parseAuditFilterConfig,
  prepareReaderPromptMessages,
  saveAuditFilterConfig,
  serializeAuditFilterConfig,
} from '../lib/auditFilterReaderAdapter';

type LexiconKey = keyof AuditFilterConfig['lexicon'];

const LEXICON_META: Array<{
  key: LexiconKey;
  label: string;
  desc: string;
  defaults: readonly string[];
}> = [
  {
    key: 'age',
    label: '年龄',
    desc: '识别词表词条及正文/JSON/YAML/KV 中低于阈值的年龄表达',
    defaults: DEFAULT_AGE_TERMS,
  },
  {
    key: 'school',
    label: '校园',
    desc: '校园阶段与学生身份相关词条',
    defaults: DEFAULT_SCHOOL_TERMS,
  },
  {
    key: 'occupation',
    label: '职业',
    desc: '通用职业词条（默认仅标记，避免误伤正常剧情）',
    defaults: DEFAULT_OCCUPATION_TERMS,
  },
  {
    key: 'sensitive',
    label: '敏感词',
    desc: '高风险敏感词条（支持仅标记、屏蔽、替换或删除）',
    defaults: DEFAULT_SENSITIVE_TERMS,
  },
];

function makeRuleId(): string {
  return `rule-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function checkRegex(pattern: string, flags = 'gi'): { ok: boolean; error?: string } {
  if (!pattern) return { ok: true };
  return validateCustomRegex(pattern, flags);
}

export function AuditFilterPanel() {
  const [config, setConfig] = useState<AuditFilterConfig>(() => loadAuditFilterConfig());
  const [notice, setNotice] = useState<{ text: string; isError?: boolean } | null>(null);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [expandedLexicons, setExpandedLexicons] = useState<Partial<Record<LexiconKey, boolean>>>({});
  const [lexiconDrafts, setLexiconDrafts] = useState<Partial<Record<LexiconKey, string>>>({});
  const [testInput, setTestInput] = useState(
    '{"author":"user@example.com","age":16,"role":"高中女生","note":"这里是一段含 sk-1234567890abcdefghijklmnop 的测试文本","phone":"13800138000"}'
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
      setLexiconDrafts({});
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
      setLexiconDrafts({});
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

  const updateLexicon = (
    key: LexiconKey,
    patch: { enabled?: boolean; action?: AuditRuleAction; threshold?: number; terms?: string[] }
  ) => {
    const current = config.lexicon;
    const lexicon: AuditFilterConfig['lexicon'] = {
      age: key === 'age' ? { ...current.age, ...patch } : current.age,
      school: key === 'school' ? { ...current.school, ...patch } : current.school,
      occupation: key === 'occupation' ? { ...current.occupation, ...patch } : current.occupation,
      sensitive: key === 'sensitive' ? { ...current.sensitive, ...patch } : current.sensitive,
    };
    commit({ ...config, lexicon });
  };

  const applyLexiconPreset = (preset: 'light' | 'standard' | 'strict') => {
    const current = config.lexicon;
    commit({
      ...config,
      lexicon: {
        age: { ...current.age, enabled: true, action: 'block' },
        school: { ...current.school, enabled: true, action: preset === 'strict' ? 'block' : 'flag' },
        occupation: { ...current.occupation, enabled: true, action: 'flag' },
        sensitive: { ...current.sensitive, enabled: true, action: preset === 'light' ? 'flag' : 'block' },
      },
    });
    showNotice(
      preset === 'light'
        ? '已切换为「轻度」词库预设（年龄屏蔽，其余仅标记）'
        : preset === 'standard'
          ? '已切换为「标准」词库预设（年龄与敏感词屏蔽，校园/职业仅标记）'
          : '已切换为「严格」词库预设（年龄/校园/敏感词屏蔽，职业仅标记）'
    );
  };

  const handleReset = () => {
    setLexiconDrafts({});
    commit({
      ...DEFAULT_AUDIT_FILTER_CONFIG,
      lexicon: {
        age: { ...DEFAULT_AUDIT_FILTER_CONFIG.lexicon.age, terms: [...DEFAULT_AGE_TERMS] },
        school: { ...DEFAULT_AUDIT_FILTER_CONFIG.lexicon.school, terms: [...DEFAULT_SCHOOL_TERMS] },
        occupation: { ...DEFAULT_AUDIT_FILTER_CONFIG.lexicon.occupation, terms: [...DEFAULT_OCCUPATION_TERMS] },
        sensitive: { ...DEFAULT_AUDIT_FILTER_CONFIG.lexicon.sensitive, terms: [...DEFAULT_SENSITIVE_TERMS] },
      },
      privacy: { ...DEFAULT_AUDIT_FILTER_CONFIG.privacy },
      structure: { ...DEFAULT_AUDIT_FILTER_CONFIG.structure },
      rules: [],
    });
    showNotice('已恢复默认审核过滤与词库配置');
  };

  const testPreview = useMemo(() => {
    const res = prepareReaderPromptMessages([{ role: 'user', content: testInput }], config, {
      preview: true,
    });
    const first = res.messages[0];
    return {
      output: typeof first?.content === 'string' ? first.content : '',
      summary: res.summary,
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
        <div className="space-y-3.5">
          <label className="flex items-center gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={config.promptSecurityEnabled}
              onChange={(e) => commit({ ...config, promptSecurityEnabled: e.target.checked })}
              className="w-4 h-4 accent-[var(--accent)]"
            />
            <div>
              <span className="text-sm font-medium block">启用提示词安全检测（独立开关）</span>
              <span className="text-xs text-[var(--text-muted)]">
                仅检查 user / tool / function 消息中的疑似越狱与注入指令，仅隔离命中片段并保留上下文；关闭普通审核后仍可单独启用
              </span>
            </div>
          </label>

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
                默认跳过 system / developer 可信系统提示词；关闭后不再执行词库审核、代理替换或隐私脱敏
              </span>
            </div>
          </label>

          <label className="flex items-center gap-3 cursor-pointer pl-7">
            <input
              type="checkbox"
              checked={config.auditAssistant}
              disabled={!config.enabled}
              onChange={(e) => commit({ ...config, auditAssistant: e.target.checked })}
              className="w-4 h-4 accent-[var(--accent)]"
            />
            <div className={config.enabled ? '' : 'opacity-50'}>
              <span className="text-xs font-medium block">同时审核 assistant 角色消息</span>
              <span className="text-[11px] text-[var(--text-muted)]">
                默认关闭，避免误改预设里的助手预填或示例回复
              </span>
            </div>
          </label>
        </div>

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
              命中的隐私值会替换为 <span className="font-mono-tabular">[[YUE_DU_PRIVATE_n_END]]</span> 令牌，并在模型返回文本中尝试还原。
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

      {/* Unified Content Lexicon & Bidirectional Proxy */}
      <section className="p-5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] space-y-4">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold">内容词库与年龄代理</h3>
              <p className="text-xs text-[var(--text-muted)] mt-0.5 leading-relaxed">
                分类词库与原版普通文本代理同属一类：统一在此选择处理策略，避免两套规则互相冲突。
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ['lexicon', '分类词库（推荐）'],
                  ['proxy', '双向文本代理'],
                  ['both', '代理 + 词库叠加'],
                ] as Array<[ContentFilterMode, string]>
              ).map(([modeId, label]) => {
                const active = config.contentFilterMode === modeId;
                return (
                  <button
                    key={modeId}
                    type="button"
                    disabled={!config.enabled}
                    onClick={() => commit({ ...config, contentFilterMode: modeId })}
                    className={`h-8 px-3 rounded-lg border text-xs font-medium transition-colors disabled:opacity-50 ${
                      active
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>

          <p className="text-[11px] text-[var(--text-secondary)] bg-[var(--bg-canvas)] border border-[var(--border-hairline)] rounded-lg px-3 py-2 leading-relaxed">
            {config.contentFilterMode === 'lexicon'
              ? '当前仅执行下方 4 类词库与年龄阈值（可选仅标记 / 屏蔽 / 替换 / 删除），不会改写为中文代称，适合英文生图提示词。'
              : config.contentFilterMode === 'proxy'
                ? '当前仅使用原版普通文本代理（如 17岁→19岁、学生→研修生、敏感词映射），收到回复后尝试还原中文；纯 JSON 消息会自动跳过代理以防破坏结构。下方分类词库暂不重复执行。'
                : '先执行普通文本代理替换，再执行下方分类词库与自定义规则；若不想双重处理，建议将对应类别设为「仅标记」。'}
          </p>
        </div>

        <div
          className={`space-y-4 pt-3 border-t border-[var(--border-hairline)] ${
            config.contentFilterMode === 'proxy' ? 'opacity-55' : ''
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h4 className="text-xs font-semibold text-[var(--text-primary)]">分类词库与年龄阈值</h4>
              <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                {config.contentFilterMode === 'proxy'
                  ? '「双向文本代理」模式下暂不执行下方分类词库（切回「分类词库」或「代理 + 词库叠加」后生效）'
                  : '支持轻度 / 标准 / 严格预设一键切换；可逐类设置动作与自定义词表'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  ['light', '轻度'],
                  ['standard', '标准'],
                  ['strict', '严格'],
                ] as const
              ).map(([presetId, label]) => (
                <button
                  key={presetId}
                  type="button"
                  disabled={!config.enabled || config.contentFilterMode === 'proxy'}
                  onClick={() => applyLexiconPreset(presetId)}
                  className="h-8 px-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs font-medium hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-50"
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {LEXICON_META.map((meta) => {
            const setting = config.lexicon[meta.key];
            const isExpanded = Boolean(expandedLexicons[meta.key]);
            return (
              <div
                key={meta.key}
                className="p-3.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <label className="flex items-center gap-2 cursor-pointer min-w-0">
                    <input
                      type="checkbox"
                      checked={setting.enabled}
                      disabled={!config.enabled}
                      onChange={(e) => updateLexicon(meta.key, { enabled: e.target.checked })}
                      className="w-4 h-4 accent-[var(--accent)] shrink-0"
                    />
                    <span className="text-xs font-semibold text-[var(--text-primary)] truncate">
                      {meta.label}
                    </span>
                    <span className="text-[11px] text-[var(--text-muted)] tabular-nums shrink-0">
                      {setting.terms.length} 词
                    </span>
                  </label>
                  <select
                    value={setting.action}
                    disabled={!config.enabled || !setting.enabled}
                    onChange={(e) =>
                      updateLexicon(meta.key, { action: e.target.value as AuditRuleAction })
                    }
                    className="h-8 px-2 rounded-md bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-xs disabled:opacity-50"
                  >
                    <option value="flag">仅标记</option>
                    <option value="block">屏蔽</option>
                    <option value="mask">替换</option>
                    <option value="remove">删除</option>
                  </select>
                </div>

                <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">{meta.desc}</p>

                {meta.key === 'age' && (
                  <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                    <span>年龄阈值（小于此值命中）</span>
                    <input
                      type="number"
                      min={1}
                      max={99}
                      value={config.lexicon.age.threshold}
                      disabled={!config.enabled || !setting.enabled}
                      onChange={(e) => {
                        const raw = Number(e.target.value);
                        const threshold = Number.isFinite(raw)
                          ? Math.max(1, Math.min(99, Math.floor(raw)))
                          : 18;
                        updateLexicon('age', { threshold });
                      }}
                      className="w-16 h-8 px-2 rounded-md bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-xs font-mono-tabular disabled:opacity-50"
                    />
                    <span>岁</span>
                  </label>
                )}

                <div className="flex items-center justify-between pt-1">
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedLexicons((prev) => ({ ...prev, [meta.key]: !prev[meta.key] }))
                    }
                    className="text-[11px] font-medium text-[var(--accent)] hover:underline"
                  >
                    {isExpanded ? '收起词表' : '编辑词表'}
                  </button>
                  {isExpanded && (
                    <button
                      type="button"
                      disabled={!config.enabled}
                      onClick={() => {
                        updateLexicon(meta.key, { terms: [...meta.defaults] });
                        setLexiconDrafts((prev) => {
                          const next = { ...prev };
                          delete next[meta.key];
                          return next;
                        });
                        showNotice(`已恢复「${meta.label}」默认词表`);
                      }}
                      className="text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-50"
                    >
                      恢复默认词表
                    </button>
                  )}
                </div>

                {isExpanded && (
                  <textarea
                    rows={4}
                    disabled={!config.enabled}
                    value={lexiconDrafts[meta.key] ?? setting.terms.join('\n')}
                    onChange={(e) => {
                      const rawText = e.target.value;
                      setLexiconDrafts((prev) => ({ ...prev, [meta.key]: rawText }));
                      const terms = Array.from(
                        new Set(
                          rawText
                            .split('\n')
                            .map((t) => t.trim())
                            .filter(Boolean)
                        )
                      );
                      updateLexicon(meta.key, { terms });
                    }}
                    onBlur={() => {
                      setLexiconDrafts((prev) => {
                        const next = { ...prev };
                        delete next[meta.key];
                        return next;
                      });
                    }}
                    placeholder="每行一个词条"
                    className="w-full p-2.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-xs font-mono-tabular disabled:opacity-60"
                  />
                )}
              </div>
            );
          })}
        </div>
        </div>
      </section>

      {/* Custom rules list */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold tabular-nums">
              自定义过滤规则（{config.rules.length}）
            </h3>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              支持普通文本或正则表达式，每条规则可单独设置启停与处理动作（仅标记 / 屏蔽 / 替换 / 删除）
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
              const regexCheck =
                rule.kind !== 'regex' ? { ok: true } : checkRegex(rule.pattern, rule.flags);
              const regexValid = regexCheck.ok;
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
                      <option value="flag">仅标记（不改原文）</option>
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
                      {regexCheck.error || '正则表达式语法无效'}，当前规则会被自动跳过。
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
