import { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Download,
  FileCode2,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Square,
  Trash2,
  Upload,
} from 'lucide-react';
import type { CharacterCard } from '../types';
import {
  applyTextCleaning,
  buildSampleCleaningTemplate,
  compileCleaningRegex,
  exportCleaningRulesCsv,
  exportCleaningRulesJson,
  exportCleaningRulesTxt,
  loadTextCleaningConfig,
  makeRuleId,
  parseCleaningRuleFile,
  resetTextCleaningConfig,
  saveTextCleaningConfig,
  type ParsedCleaningImport,
  type TextCleaningConfig,
  type TextCleaningRule,
} from '../lib/textCleaner';

interface TextCleaningPanelProps {
  characters: CharacterCard[];
  activeBookId?: string;
}

const SAMPLE_PREVIEW_TEXT = [
  '--------',
  '　　夏映尘轻轻掀开车帘，望向晨雾中的青石古道。\u200B',
  '　　身旁的萧煌背着长剑，眼神警惕地扫视两侧树林。（未完待续）',
  '',
  '',
  'PS：本章求月票、求收藏，明天双更！',
  '　　风卷起落叶，车轮碾过泥泞路面发出轻响。',
  '======',
].join('\n');

function downloadTextFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function TextCleaningPanel({ characters, activeBookId }: TextCleaningPanelProps) {
  const [config, setConfig] = useState<TextCleaningConfig>(() => loadTextCleaningConfig());
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [showFormatHelp, setShowFormatHelp] = useState(false);
  const [importPreview, setImportPreview] = useState<{
    filename: string;
    parsed: ParsedCleaningImport;
  } | null>(null);
  const [applyImportOptions, setApplyImportOptions] = useState(false);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [confirmReset, setConfirmReset] = useState(false);
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [previewInput, setPreviewInput] = useState(SAMPLE_PREVIEW_TEXT);
  const [toast, setToast] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const notify = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((cur) => (cur === msg ? null : cur));
    }, 2800);
  };

  const commitConfig = (next: TextCleaningConfig) => {
    setConfig(next);
    saveTextCleaningConfig(next);
  };

  const updateRule = (id: string, patch: Partial<TextCleaningRule>) => {
    commitConfig({
      ...config,
      rules: config.rules.map((r) => (r.id === id ? { ...r, ...patch } : r)),
    });
  };

  const moveRule = (id: string, dir: -1 | 1) => {
    const idx = config.rules.findIndex((r) => r.id === id);
    if (idx < 0) return;
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= config.rules.length) return;
    const nextRules = [...config.rules];
    const [moved] = nextRules.splice(idx, 1);
    nextRules.splice(nextIdx, 0, moved);
    commitConfig({ ...config, rules: nextRules });
  };

  const protectedTerms = useMemo(() => {
    const scoped = activeBookId
      ? characters.filter((c) => !c.bookId || c.bookId === activeBookId)
      : characters;
    const terms: string[] = [];
    for (const c of scoped) {
      if (c.name?.trim()) terms.push(c.name.trim());
      if (Array.isArray(c.aliases)) {
        for (const a of c.aliases) {
          if (a?.trim()) terms.push(a.trim());
        }
      }
    }
    return terms;
  }, [characters, activeBookId]);

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const r of config.rules) {
      if (r.category?.trim()) set.add(r.category.trim());
    }
    return Array.from(set);
  }, [config.rules]);

  const filteredRules = useMemo(() => {
    const q = search.trim().toLowerCase();
    return config.rules.filter((r) => {
      if (categoryFilter !== 'all' && (r.category || '自定义清洗') !== categoryFilter) {
        return false;
      }
      if (!q) return true;
      return (
        r.name.toLowerCase().includes(q) ||
        r.pattern.toLowerCase().includes(q) ||
        r.replacement.toLowerCase().includes(q) ||
        (r.category || '').toLowerCase().includes(q) ||
        (r.note || '').toLowerCase().includes(q)
      );
    });
  }, [config.rules, categoryFilter, search]);

  const previewResult = useMemo(
    () =>
      applyTextCleaning(previewInput, config, {
        protectedTerms,
        forceRun: true,
      }),
    [previewInput, config, protectedTerms]
  );

  const enabledRuleCount = useMemo(
    () => config.rules.filter((r) => r.enabled).length,
    [config.rules]
  );

  const invalidRuleCount = useMemo(
    () =>
      config.rules.filter((r) => r.isRegex && !compileCleaningRegex(r.pattern, r.flags).regex)
        .length,
    [config.rules]
  );

  const handleFileChange = async (file: File) => {
    try {
      const content = await file.text();
      const parsed = parseCleaningRuleFile(file.name, content);
      setImportPreview({ filename: file.name, parsed });
      setApplyImportOptions(Boolean(parsed.options));
    } catch (err) {
      notify(err instanceof Error ? err.message : '读取规则文件失败');
    }
  };

  const commitImport = (mode: 'append' | 'replace') => {
    if (!importPreview) return;
    const { parsed } = importPreview;
    if (parsed.rules.length === 0) {
      notify('没有可导入的有效规则');
      return;
    }
    const nextOptions = applyImportOptions && parsed.options ? parsed.options : {};
    const nextRules =
      mode === 'replace' ? parsed.rules : [...config.rules, ...parsed.rules];
    commitConfig({
      ...config,
      ...nextOptions,
      rules: nextRules,
    });
    setImportPreview(null);
    setSelectedIds([]);
    notify(
      mode === 'replace'
        ? `已覆盖导入 ${parsed.rules.length} 条清洗规则`
        : `已追加导入 ${parsed.rules.length} 条清洗规则`
    );
  };

  const handleAddRule = () => {
    const newRule: TextCleaningRule = {
      id: makeRuleId(),
      name: '新清洗规则',
      pattern: '',
      replacement: '',
      isRegex: false,
      enabled: true,
      category: '自定义清洗',
    };
    commitConfig({ ...config, rules: [newRule, ...config.rules] });
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleBatchToggle = (enabled: boolean) => {
    if (selectedIds.length === 0) return;
    const set = new Set(selectedIds);
    commitConfig({
      ...config,
      rules: config.rules.map((r) => (set.has(r.id) ? { ...r, enabled } : r)),
    });
    notify(`已${enabled ? '启用' : '停用'} ${selectedIds.length} 条规则`);
  };

  const handleBatchDelete = () => {
    if (selectedIds.length === 0) return;
    const set = new Set(selectedIds);
    commitConfig({
      ...config,
      rules: config.rules.filter((r) => !set.has(r.id)),
    });
    notify(`已删除 ${selectedIds.length} 条规则`);
    setSelectedIds([]);
  };

  const handleReset = () => {
    if (!confirmReset) {
      setConfirmReset(true);
      return;
    }
    const fresh = resetTextCleaningConfig();
    setConfig(fresh);
    setConfirmReset(false);
    setSelectedIds([]);
    setSelectMode(false);
    notify('已恢复默认原文清洗规则');
  };

  const handleClearAll = () => {
    if (!confirmClearAll) {
      setConfirmClearAll(true);
      return;
    }
    commitConfig({ ...config, rules: [] });
    setConfirmClearAll(false);
    setSelectedIds([]);
    notify('已清空全部自定义清洗规则');
  };

  return (
    <div className="space-y-5 pt-6">
      {toast && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-lg bg-[var(--text-primary)] text-[var(--bg-canvas)] text-xs font-medium shadow-lg">
          {toast}
        </div>
      )}

      {/* Header + Master Toggle */}
      <div className="p-4 sm:p-5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[var(--accent)]" />
              <h2 className="text-base font-semibold text-[var(--text-primary)]">
                原文清洗（发送前预处理）
              </h2>
            </div>
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
              仅清洗发送给 AI 的正文副本；阅读器展示的原文、历史配方记录与违禁词安全扫描均保持原样不变。
            </p>
          </div>
          <label className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-medium cursor-pointer shrink-0">
            <input
              type="checkbox"
              checked={config.enabled}
              onChange={(e) => commitConfig({ ...config, enabled: e.target.checked })}
              className="w-4 h-4 accent-[var(--accent)]"
            />
            <span>{config.enabled ? '已启用发送前清洗' : '已暂停发送前清洗'}</span>
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-x-5 gap-y-2.5 text-xs text-[var(--text-secondary)] pt-1 border-t border-[var(--border-hairline)]">
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={config.stripControlChars}
              onChange={(e) =>
                commitConfig({ ...config, stripControlChars: e.target.checked })
              }
              className="accent-[var(--accent)]"
            />
            <span>去除零宽/控制字符</span>
          </label>
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={config.stripCommonNoiseLines}
              onChange={(e) =>
                commitConfig({ ...config, stripCommonNoiseLines: e.target.checked })
              }
              className="accent-[var(--accent)]"
            />
            <span>清理分割线/站源噪声行</span>
          </label>
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={config.normalizeSpaces}
              onChange={(e) =>
                commitConfig({ ...config, normalizeSpaces: e.target.checked })
              }
              className="accent-[var(--accent)]"
            />
            <span>规整全角空格与多余空白</span>
          </label>
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={config.collapseBlankLines}
              onChange={(e) =>
                commitConfig({ ...config, collapseBlankLines: e.target.checked })
              }
              className="accent-[var(--accent)]"
            />
            <span>合并多余空行</span>
          </label>
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={config.protectCharacterNames}
              onChange={(e) =>
                commitConfig({ ...config, protectCharacterNames: e.target.checked })
              }
              className="accent-[var(--accent)]"
            />
            <span>保护角色名与别名（{protectedTerms.length} 个词）</span>
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-muted)]">
          <span>
            共 <span className="font-mono-tabular text-[var(--text-secondary)]">{config.rules.length}</span> 条规则，
            已启用 <span className="font-mono-tabular text-[var(--text-secondary)]">{enabledRuleCount}</span> 条
          </span>
          {invalidRuleCount > 0 && (
            <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400">
              <AlertTriangle className="w-3 h-3" />
              {invalidRuleCount} 条正则语法有误
            </span>
          )}
        </div>
      </div>

      {/* Action Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleAddRule}
            className="h-9 px-3 rounded-lg bg-[var(--accent)] text-white text-xs font-medium flex items-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>新增规则</span>
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="h-9 px-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs font-medium flex items-center gap-1.5 hover:border-[var(--accent)]"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>导入规则文件</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,.txt,.csv,.tsv,application/json,text/plain,text/csv"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handleFileChange(file);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => {
              setSelectMode((v) => !v);
              setSelectedIds([]);
            }}
            className={`h-9 px-3 rounded-lg border text-xs font-medium flex items-center gap-1.5 ${
              selectMode
                ? 'border-[var(--accent)] text-[var(--accent)] bg-[var(--bg-surface)]'
                : 'border-[var(--border-hairline)] bg-[var(--bg-surface)]'
            }`}
          >
            <CheckSquare className="w-3.5 h-3.5" />
            <span>{selectMode ? '退出批量管理' : '批量管理'}</span>
          </button>
          <button
            type="button"
            onClick={() => setShowFormatHelp((v) => !v)}
            className="h-9 px-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs font-medium flex items-center gap-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <FileCode2 className="w-3.5 h-3.5" />
            <span>文件格式说明</span>
            {showFormatHelp ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() =>
              downloadTextFile(
                'inkframe-text-cleaning.json',
                exportCleaningRulesJson(config),
                'application/json;charset=utf-8'
              )
            }
            className="h-9 px-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs flex items-center gap-1 hover:border-[var(--accent)]"
          >
            <Download className="w-3.5 h-3.5" />
            <span>导出 JSON</span>
          </button>
          <button
            type="button"
            onClick={() =>
              downloadTextFile(
                'inkframe-text-cleaning.txt',
                exportCleaningRulesTxt(config.rules),
                'text/plain;charset=utf-8'
              )
            }
            className="h-9 px-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs flex items-center gap-1 hover:border-[var(--accent)]"
          >
            <Download className="w-3.5 h-3.5" />
            <span>导出 TXT</span>
          </button>
          <button
            type="button"
            onClick={() =>
              downloadTextFile(
                'inkframe-text-cleaning.csv',
                exportCleaningRulesCsv(config.rules),
                'text/csv;charset=utf-8'
              )
            }
            className="h-9 px-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs flex items-center gap-1 hover:border-[var(--accent)]"
          >
            <Download className="w-3.5 h-3.5" />
            <span>导出 CSV</span>
          </button>
          <button
            type="button"
            onClick={handleReset}
            className={`h-9 px-2.5 rounded-lg border text-xs flex items-center gap-1 ${
              confirmReset
                ? 'border-[var(--danger)] text-[var(--danger)] bg-[var(--bg-surface)] font-medium'
                : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
            }`}
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>{confirmReset ? '再次点击恢复默认' : '恢复默认'}</span>
          </button>
          {confirmReset && (
            <button
              type="button"
              onClick={() => setConfirmReset(false)}
              className="h-9 px-2 text-xs text-[var(--text-muted)]"
            >
              取消
            </button>
          )}
        </div>
      </div>

      {/* Collapsible File Format Help & Sample Downloads */}
      {showFormatHelp && (
        <div className="p-4 sm:p-5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                支持的清洗规则文件格式（UTF-8）
              </h3>
              <p className="text-xs text-[var(--text-muted)] mt-0.5">
                推荐用 JSON 保存完整规则与开关；日常快速整理也可以直接导入 TXT、CSV 或 TSV。
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {(['json', 'txt', 'csv'] as const).map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  onClick={() =>
                    downloadTextFile(
                      `cleaning-rules-template.${fmt}`,
                      buildSampleCleaningTemplate(fmt),
                      fmt === 'json'
                        ? 'application/json;charset=utf-8'
                        : fmt === 'csv'
                          ? 'text/csv;charset=utf-8'
                          : 'text/plain;charset=utf-8'
                    )
                  }
                  className="h-8 px-2.5 rounded-lg border border-[var(--border-hairline)] text-xs font-medium hover:border-[var(--accent)] flex items-center gap-1"
                >
                  <Download className="w-3 h-3" />
                  <span>{fmt.toUpperCase()} 模板</span>
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 text-[11px]">
            <div className="p-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] space-y-1.5">
              <div className="font-semibold text-[var(--text-primary)]">JSON（推荐，完整备份）</div>
              <pre className="font-mono-tabular text-[var(--text-secondary)] whitespace-pre-wrap break-all leading-relaxed">{`{
  "version": 1,
  "rules": [
    {
      "name": "删作者附言",
      "pattern": "^PS[:：].*$",
      "replacement": "",
      "isRegex": true,
      "flags": "gm",
      "enabled": true,
      "category": "作者附言"
    }
  ]
}`}</pre>
            </div>
            <div className="p-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] space-y-1.5">
              <div className="font-semibold text-[var(--text-primary)]">TXT（最简单，逐行编写）</div>
              <pre className="font-mono-tabular text-[var(--text-secondary)] whitespace-pre-wrap break-all leading-relaxed">{`# 井号开头是注释
（未完待续）
@list: 求收藏, 求月票
旧称呼 => 新称呼
/…{2,}/g => ……
/^[-=*]{3,}$/gm`}</pre>
            </div>
            <div className="p-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] space-y-1.5">
              <div className="font-semibold text-[var(--text-primary)]">CSV / TSV（表格批量整理）</div>
              <pre className="font-mono-tabular text-[var(--text-secondary)] whitespace-pre-wrap break-all leading-relaxed">{`pattern,replacement,isRegex,name,category,enabled,flags,note
（本章完）,,false,删尾注,作者附言,true,,
^PS:.*$,,true,删PS,作者附言,true,gm,整行删除`}</pre>
            </div>
          </div>
        </div>
      )}

      {/* Import Preview Card */}
      {importPreview && (
        <div className="p-4 sm:p-5 rounded-xl bg-[var(--bg-surface)] border border-[var(--accent)] space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                导入预览：{importPreview.filename}
              </h3>
              <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                识别为 <span className="font-mono-tabular uppercase">{importPreview.parsed.format}</span> 格式，
                共解析出 <span className="font-mono-tabular font-medium">{importPreview.parsed.rules.length}</span> 条规则
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={importPreview.parsed.rules.length === 0}
                onClick={() => commitImport('append')}
                className="h-8 px-3 rounded-lg bg-[var(--accent)] text-white text-xs font-medium disabled:opacity-50"
              >
                追加导入
              </button>
              <button
                type="button"
                disabled={importPreview.parsed.rules.length === 0}
                onClick={() => commitImport('replace')}
                className="h-8 px-3 rounded-lg border border-[var(--border-hairline)] text-xs font-medium disabled:opacity-50"
              >
                覆盖当前
              </button>
              <button
                type="button"
                onClick={() => setImportPreview(null)}
                className="h-8 px-2.5 text-xs text-[var(--text-muted)]"
              >
                取消
              </button>
            </div>
          </div>

          {importPreview.parsed.options && (
            <label className="inline-flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer">
              <input
                type="checkbox"
                checked={applyImportOptions}
                onChange={(e) => setApplyImportOptions(e.target.checked)}
                className="accent-[var(--accent)]"
              />
              <span>同时应用文件中的预处理开关设置</span>
            </label>
          )}

          {importPreview.parsed.errors.length > 0 && (
            <div className="p-2.5 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-600 dark:text-red-400 space-y-1">
              {importPreview.parsed.errors.map((err, i) => (
                <div key={i}>{err}</div>
              ))}
            </div>
          )}

          {importPreview.parsed.warnings.length > 0 && (
            <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-700 dark:text-amber-300 space-y-1">
              {importPreview.parsed.warnings.slice(0, 6).map((w, i) => (
                <div key={i}>{w}</div>
              ))}
              {importPreview.parsed.warnings.length > 6 && (
                <div>……另有 {importPreview.parsed.warnings.length - 6} 条提示</div>
              )}
            </div>
          )}

          {importPreview.parsed.rules.length > 0 && (
            <div className="max-h-48 overflow-y-auto divide-y divide-[var(--border-hairline)] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs">
              {importPreview.parsed.rules.slice(0, 12).map((r) => (
                <div key={r.id} className="px-3 py-2 flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="font-medium text-[var(--text-primary)]">{r.name}</span>
                  <span className="text-[10px] px-1.5 py-0.5 rounded border border-[var(--border-hairline)] text-[var(--text-muted)]">
                    {r.isRegex ? `正则${r.flags ? ` /${r.flags}` : ''}` : '文本'}
                  </span>
                  <span className="font-mono-tabular text-[var(--text-secondary)] break-all">
                    {r.pattern}
                  </span>
                  <span className="text-[var(--text-muted)]">→</span>
                  <span className="font-mono-tabular text-[var(--accent)] break-all">
                    {r.replacement || '（删除）'}
                  </span>
                </div>
              ))}
              {importPreview.parsed.rules.length > 12 && (
                <div className="px-3 py-2 text-[var(--text-muted)]">
                  ……另有 {importPreview.parsed.rules.length - 12} 条规则
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Batch Toolbar */}
      {selectMode && (
        <div className="p-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--accent)]/50 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-[var(--text-primary)]">
              已选 <span className="font-mono-tabular">{selectedIds.length}</span> / {filteredRules.length}
            </span>
            <button
              type="button"
              onClick={() => setSelectedIds(filteredRules.map((r) => r.id))}
              className="h-7 px-2 rounded border border-[var(--border-hairline)] hover:border-[var(--accent)]"
            >
              全选当前
            </button>
            <button
              type="button"
              onClick={() => {
                const cur = new Set(selectedIds);
                setSelectedIds(filteredRules.filter((r) => !cur.has(r.id)).map((r) => r.id));
              }}
              className="h-7 px-2 rounded border border-[var(--border-hairline)] hover:border-[var(--accent)]"
            >
              反选
            </button>
            <button
              type="button"
              onClick={() => setSelectedIds([])}
              className="h-7 px-2 rounded border border-[var(--border-hairline)] text-[var(--text-muted)]"
            >
              清空选择
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={selectedIds.length === 0}
              onClick={() => handleBatchToggle(true)}
              className="h-7 px-2.5 rounded border border-[var(--border-hairline)] disabled:opacity-40"
            >
              批量启用
            </button>
            <button
              type="button"
              disabled={selectedIds.length === 0}
              onClick={() => handleBatchToggle(false)}
              className="h-7 px-2.5 rounded border border-[var(--border-hairline)] disabled:opacity-40"
            >
              批量停用
            </button>
            <button
              type="button"
              disabled={selectedIds.length === 0}
              onClick={handleBatchDelete}
              className="h-7 px-2.5 rounded border border-[var(--danger)]/50 text-[var(--danger)] disabled:opacity-40"
            >
              删除选中（{selectedIds.length}）
            </button>
            <button
              type="button"
              onClick={handleClearAll}
              className="h-7 px-2.5 rounded border border-[var(--danger)] text-[var(--danger)]"
            >
              {confirmClearAll ? '再次点击确认清空' : '清空全部'}
            </button>
            {confirmClearAll && (
              <button
                type="button"
                onClick={() => setConfirmClearAll(false)}
                className="h-7 px-2 text-[var(--text-muted)]"
              >
                取消
              </button>
            )}
          </div>
        </div>
      )}

      {/* Search & Category Filter */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索规则名称、匹配内容或备注…"
            className="w-full h-9 pl-8 pr-3 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-xs focus:outline-none focus:border-[var(--accent)]"
          />
        </div>
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="h-9 px-2.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-xs"
        >
          <option value="all">全部分类（{config.rules.length}）</option>
          {categories.map((cat) => (
            <option key={cat} value={cat}>
              {cat}
            </option>
          ))}
        </select>
      </div>

      {/* Rules List */}
      <div className="space-y-3">
        {filteredRules.length === 0 ? (
          <div className="p-8 rounded-xl bg-[var(--bg-surface)] border border-dashed border-[var(--border-hairline)] text-center text-xs text-[var(--text-muted)]">
            当前没有匹配的清洗规则，可以点击「新增规则」或「导入规则文件」添加。
          </div>
        ) : (
          filteredRules.map((rule) => {
            const globalIndex = config.rules.findIndex((r) => r.id === rule.id);
            const selected = selectedIds.includes(rule.id);
            const regexError =
              rule.isRegex && rule.pattern
                ? compileCleaningRegex(rule.pattern, rule.flags).error
                : null;
            return (
              <div
                key={rule.id}
                className={`p-4 rounded-xl bg-[var(--bg-surface)] border space-y-3 transition-colors ${
                  selected
                    ? 'border-[var(--accent)]'
                    : regexError
                      ? 'border-amber-500/60'
                      : 'border-[var(--border-hairline)]'
                } ${rule.enabled ? '' : 'opacity-65'}`}
              >
                <div className="flex flex-wrap items-center gap-2">
                  {selectMode ? (
                    <button
                      type="button"
                      onClick={() => toggleSelect(rule.id)}
                      className="text-[var(--accent)] p-0.5"
                      aria-label={selected ? '取消选中' : '选中规则'}
                    >
                      {selected ? (
                        <CheckSquare className="w-4 h-4" />
                      ) : (
                        <Square className="w-4 h-4 text-[var(--text-muted)]" />
                      )}
                    </button>
                  ) : (
                    <input
                      type="checkbox"
                      checked={rule.enabled}
                      onChange={(e) => updateRule(rule.id, { enabled: e.target.checked })}
                      className="w-4 h-4 accent-[var(--accent)]"
                      aria-label="启用清洗规则"
                    />
                  )}
                  <input
                    type="text"
                    value={rule.name}
                    onChange={(e) => updateRule(rule.id, { name: e.target.value })}
                    placeholder="规则名称"
                    className="flex-1 min-w-[140px] h-9 px-2.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-medium"
                  />
                  <input
                    type="text"
                    value={rule.category || ''}
                    onChange={(e) => updateRule(rule.id, { category: e.target.value })}
                    placeholder="分类"
                    className="w-28 h-9 px-2.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs text-[var(--text-secondary)]"
                  />
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={globalIndex <= 0}
                      onClick={() => moveRule(rule.id, -1)}
                      aria-label="上移规则"
                      className="w-8 h-8 flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-30"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={globalIndex < 0 || globalIndex >= config.rules.length - 1}
                      onClick={() => moveRule(rule.id, 1)}
                      aria-label="下移规则"
                      className="w-8 h-8 flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-30"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        commitConfig({
                          ...config,
                          rules: config.rules.filter((r) => r.id !== rule.id),
                        })
                      }
                      aria-label="删除规则"
                      className="w-8 h-8 flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--danger)]"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <input
                    type="text"
                    value={rule.pattern}
                    onChange={(e) => updateRule(rule.id, { pattern: e.target.value })}
                    placeholder={rule.isRegex ? '正则表达式（支持 /词/gi）' : '要查找的普通文本'}
                    className="w-full h-9 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-mono-tabular"
                  />
                  <input
                    type="text"
                    value={rule.replacement}
                    onChange={(e) => updateRule(rule.id, { replacement: e.target.value })}
                    placeholder="替换为（留空表示删除）"
                    className="w-full h-9 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-[var(--text-secondary)]">
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={rule.isRegex}
                      onChange={(e) => updateRule(rule.id, { isRegex: e.target.checked })}
                      className="accent-[var(--accent)]"
                    />
                    <span>正则表达式</span>
                  </label>
                  {rule.isRegex && (
                    <label className="flex items-center gap-1.5">
                      <span className="text-[var(--text-muted)]">标记</span>
                      <input
                        type="text"
                        value={rule.flags || ''}
                        onChange={(e) =>
                          updateRule(rule.id, { flags: e.target.value || undefined })
                        }
                        placeholder="gm"
                        className="w-16 h-7 px-2 rounded bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-[11px] font-mono-tabular"
                      />
                    </label>
                  )}
                  <input
                    type="text"
                    value={rule.note || ''}
                    onChange={(e) => updateRule(rule.id, { note: e.target.value || undefined })}
                    placeholder="备注说明（可选）"
                    className="flex-1 min-w-[160px] h-7 px-2 rounded bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-[11px]"
                  />
                  {regexError && (
                    <span className="inline-flex items-center gap-1 text-[11px] text-amber-600 dark:text-amber-400">
                      <AlertTriangle className="w-3 h-3" />
                      {regexError}
                    </span>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Live Preview Bench */}
      <div className="p-4 sm:p-5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
              实时清洗预览（发送给 AI 的副本）
            </h3>
            <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
              原 <span className="font-mono-tabular">{previewResult.originalLength}</span> 字 →
              清洗后 <span className="font-mono-tabular">{previewResult.cleanedLength}</span> 字
              {previewResult.changed
                ? `（精简 ${previewResult.originalLength - previewResult.cleanedLength} 字）`
                : '（无变化）'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setPreviewInput(SAMPLE_PREVIEW_TEXT)}
            className="h-8 px-2.5 rounded-lg border border-[var(--border-hairline)] text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            填入示例文本
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <div className="text-[11px] font-medium text-[var(--text-muted)]">清洗前原文</div>
            <textarea
              rows={6}
              value={previewInput}
              onChange={(e) => setPreviewInput(e.target.value)}
              placeholder="粘贴一段小说正文测试清洗效果…"
              className="w-full p-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs leading-relaxed focus:outline-none focus:border-[var(--accent)]"
            />
          </div>
          <div className="space-y-1.5">
            <div className="text-[11px] font-medium text-[var(--text-muted)]">清洗后结果</div>
            <div className="min-h-[132px] p-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs leading-relaxed whitespace-pre-wrap break-words text-[var(--text-primary)]">
              {previewResult.text || <span className="text-[var(--text-muted)]">（清洗后为空）</span>}
            </div>
          </div>
        </div>

        {previewResult.hits.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            <span className="text-[11px] text-[var(--text-muted)] mr-1">命中规则：</span>
            {previewResult.hits.map((hit) => (
              <span
                key={hit.id}
                className="text-[11px] px-2 py-0.5 rounded-md bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-[var(--text-secondary)]"
              >
                {hit.name} <span className="font-mono-tabular text-[var(--accent)]">×{hit.count}</span>
              </span>
            ))}
          </div>
        )}

        {previewResult.errors.length > 0 && (
          <div className="text-[11px] text-amber-600 dark:text-amber-400">
            跳过语法有误的规则：{previewResult.errors.map((e) => `${e.name}（${e.error}）`).join('、')}
          </div>
        )}
      </div>
    </div>
  );
}
