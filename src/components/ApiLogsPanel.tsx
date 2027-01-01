import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Trash2,
  XCircle,
} from 'lucide-react';
import { copyTextToClipboard } from '../lib/pluginLogs';
import type { ApiLogCategory, ApiLogCounts, ApiLogEntry, ApiLogOutcome } from '../types';

interface ApiLogsPanelProps {
  compact?: boolean;
  onCountsChange?: (counts: ApiLogCounts) => void;
}

const ACTION_LABELS: Record<ApiLogEntry['action'], string> = {
  chat: '模型请求',
  models: '拉取模型',
  generate: '生成图片',
  test: '连接测试',
  lifecycle: '插件生命周期',
  prepare: '插件请求改写',
  diagnostic: '功能诊断',
};

const CATEGORY_LABELS: Record<ApiLogCategory, string> = {
  openai: 'AI 接口',
  image: '生图 API',
  plugin: '插件',
};

const OUTCOME_META: Record<
  ApiLogOutcome,
  { label: string; shortLabel: string; textClass: string; badgeClass: string }
> = {
  pending: {
    label: '进行中',
    shortLabel: '进行中',
    textClass: 'text-[var(--accent)]',
    badgeClass: 'bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent)]/25',
  },
  success: {
    label: '成功',
    shortLabel: '成功',
    textClass: 'text-emerald-600 dark:text-emerald-400',
    badgeClass: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/20',
  },
  refusal: {
    label: '破限失败/拒答',
    shortLabel: '拒答',
    textClass: 'text-amber-600 dark:text-amber-400',
    badgeClass: 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/25',
  },
  empty: {
    label: '空回/跳过',
    shortLabel: '空回',
    textClass: 'text-orange-600 dark:text-orange-400',
    badgeClass: 'bg-orange-500/10 text-orange-700 dark:text-orange-300 border-orange-500/25',
  },
  timeout: {
    label: '超时',
    shortLabel: '超时',
    textClass: 'text-[var(--danger)]',
    badgeClass: 'bg-red-500/10 text-[var(--danger)] border-red-500/25',
  },
  error: {
    label: '失败',
    shortLabel: '失败',
    textClass: 'text-[var(--danger)]',
    badgeClass: 'bg-red-500/10 text-[var(--danger)] border-red-500/25',
  },
};

const EMPTY_COUNTS: ApiLogCounts = {
  all: 0,
  pending: 0,
  success: 0,
  refusal: 0,
  empty: 0,
  error: 0,
  timeout: 0,
};

function formatDateTime(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${String(d.getMilliseconds()).padStart(3, '0')}`;
}

function formatTime(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function formatDuration(ms: number): string {
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)}s`;
  return `${ms}ms`;
}

function formatEntryText(entry: ApiLogEntry): string {
  const outcome: ApiLogOutcome = entry.outcome || (entry.ok ? 'success' : 'error');
  const meta = OUTCOME_META[outcome];
  const categoryLabel = CATEGORY_LABELS[entry.category] || entry.category;
  const actionLabel = ACTION_LABELS[entry.action] || entry.action;
  const statusLabel =
    entry.category === 'plugin'
      ? entry.status > 0
        ? `状态 ${entry.status}`
        : ''
      : outcome === 'pending'
        ? '请求中'
        : entry.status > 0
          ? `HTTP ${entry.status}`
          : '网络错误';

  return [
    `[${formatDateTime(entry.time)}] [${meta.label}] [${categoryLabel} · ${actionLabel}]${entry.source ? ` [${entry.source}]` : ''}`,
    `${entry.method} ${entry.target}${statusLabel ? ` -> ${statusLabel}` : ''} (${formatDuration(entry.durationMs)})`,
    entry.model ? `模型: ${entry.model}` : '',
    entry.finishReason ? `finish_reason: ${entry.finishReason}` : '',
    `摘要: ${entry.summary}`,
    entry.detail ? `详情: ${entry.detail}` : '',
    entry.preview ? `完整返回 / 诊断内容:\n${entry.preview}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

function OutcomeIcon({ outcome }: { outcome: ApiLogOutcome }) {
  if (outcome === 'pending') return <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />;
  if (outcome === 'success') return <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />;
  if (outcome === 'refusal') return <ShieldAlert className="w-3.5 h-3.5 shrink-0" />;
  if (outcome === 'empty') return <AlertTriangle className="w-3.5 h-3.5 shrink-0" />;
  if (outcome === 'timeout') return <Clock className="w-3.5 h-3.5 shrink-0" />;
  return <XCircle className="w-3.5 h-3.5 shrink-0" />;
}

export function ApiLogsPanel({ compact = false, onCountsChange }: ApiLogsPanelProps) {
  const [filter, setFilter] = useState<'all' | ApiLogCategory>('all');
  const [outcomeFilter, setOutcomeFilter] = useState<'all' | ApiLogOutcome>('all');
  const [displayMode, setDisplayMode] = useState<'stream' | 'cards'>('stream');
  const [logs, setLogs] = useState<ApiLogEntry[]>([]);
  const [counts, setCounts] = useState<ApiLogCounts>(EMPTY_COUNTS);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [clearing, setClearing] = useState(false);

  const loadLogs = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      setError('');
      try {
        const params = new URLSearchParams();
        if (filter !== 'all') params.set('category', filter);
        if (outcomeFilter !== 'all') params.set('outcome', outcomeFilter);
        const qs = params.toString();
        const res = await fetch(`/api/proxy/logs${qs ? `?${qs}` : ''}`);
        if (!res.ok) throw new Error(`读取日志失败 (${res.status})`);
        const data = (await res.json()) as { logs?: ApiLogEntry[]; counts?: ApiLogCounts };
        const nextLogs = Array.isArray(data.logs) ? data.logs : [];
        setLogs(nextLogs);
        if (data.counts) {
          setCounts(data.counts);
          onCountsChange?.(data.counts);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : '读取日志失败');
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [filter, outcomeFilter, onCountsChange]
  );

  useEffect(() => {
    void loadLogs(false);
  }, [loadLogs]);

  const hasPending = counts.pending > 0 || logs.some((entry) => entry.outcome === 'pending');

  useEffect(() => {
    if (!autoRefresh) return;
    const intervalMs = hasPending ? 1500 : 3000;
    const timer = window.setInterval(() => {
      void loadLogs(true);
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [autoRefresh, hasPending, loadLogs]);

  const handleClear = async (clearAll: boolean) => {
    setClearing(true);
    setError('');
    try {
      const params = new URLSearchParams();
      if (!clearAll) {
        if (filter !== 'all') params.set('category', filter);
        if (outcomeFilter !== 'all') params.set('outcome', outcomeFilter);
      }
      const qs = params.toString();
      const res = await fetch(`/api/proxy/logs${qs ? `?${qs}` : ''}`, { method: 'DELETE' });
      if (!res.ok) throw new Error(`清理日志失败 (${res.status})`);
      setExpandedIds(new Set());
      await loadLogs(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : '清理日志失败');
    } finally {
      setClearing(false);
    }
  };

  const fullStreamText = useMemo(() => {
    if (logs.length === 0) return '';
    return logs.map(formatEntryText).join('\n\n========================================\n\n');
  }, [logs]);

  const handleCopyAll = async () => {
    const ok = await copyTextToClipboard(fullStreamText);
    if (ok) {
      setCopiedId('__ALL__');
      window.setTimeout(() => setCopiedId(null), 1600);
    }
  };

  const handleCopyOne = async (entry: ApiLogEntry) => {
    const ok = await copyTextToClipboard(formatEntryText(entry));
    if (ok) {
      setCopiedId(entry.id);
      window.setTimeout(() => setCopiedId(null), 1500);
    }
  };

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const allExpanded = logs.length > 0 && logs.every((entry) => expandedIds.has(entry.id));
  const toggleExpandAll = () => {
    if (allExpanded) {
      setExpandedIds(new Set());
    } else {
      setExpandedIds(new Set(logs.map((entry) => entry.id)));
    }
  };

  const hasSubFilter = filter !== 'all' || outcomeFilter !== 'all';

  return (
    <div className="space-y-3">
      {/* Category filter + action buttons */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex p-1 rounded-lg bg-[var(--bg-subtle)]">
          {(
            [
              { id: 'all', label: '全部' },
              { id: 'openai', label: 'AI 请求' },
              { id: 'image', label: '生图接口' },
              { id: 'plugin', label: '插件' },
            ] as const
          ).map((tab) => {
            const active = filter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                    : 'text-[var(--text-secondary)]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="inline-flex p-0.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)]">
            <button
              type="button"
              onClick={() => setDisplayMode('stream')}
              className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                displayMode === 'stream'
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                  : 'text-[var(--text-secondary)]'
              }`}
            >
              连续全文
            </button>
            <button
              type="button"
              onClick={() => setDisplayMode('cards')}
              className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                displayMode === 'cards'
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                  : 'text-[var(--text-secondary)]'
              }`}
            >
              逐条查看
            </button>
          </div>
          <label className="flex items-center gap-1.5 text-xs text-[var(--text-secondary)] cursor-pointer select-none whitespace-nowrap mx-1">
            <input
              type="checkbox"
              checked={autoRefresh}
              onChange={(e) => setAutoRefresh(e.target.checked)}
              className="w-3.5 h-3.5 accent-[var(--accent)]"
            />
            <span>自动刷新</span>
          </label>
          <button
            type="button"
            onClick={() => void handleCopyAll()}
            disabled={logs.length === 0}
            className="h-8 px-3 rounded-lg bg-[var(--accent)] text-white text-xs font-medium flex items-center gap-1.5 hover:bg-[var(--accent-hover)] disabled:opacity-40"
          >
            {copiedId === '__ALL__' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copiedId === '__ALL__' ? '已复制全部' : '复制全部日志'}</span>
          </button>
          <button
            type="button"
            onClick={() => void loadLogs(false)}
            disabled={loading}
            className="h-8 px-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs font-medium flex items-center gap-1 hover:bg-[var(--bg-subtle)]"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            {!compact && <span>刷新</span>}
          </button>
          <button
            type="button"
            onClick={() => void handleClear(hasSubFilter ? false : true)}
            disabled={clearing || logs.length === 0}
            className="h-8 px-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs font-medium flex items-center gap-1 text-[var(--text-secondary)] hover:text-[var(--danger)] disabled:opacity-40"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>{compact ? '清理' : hasSubFilter ? '清理筛选' : '清理全部'}</span>
          </button>
          {hasSubFilter && counts.all > 0 && !compact && (
            <button
              type="button"
              onClick={() => void handleClear(true)}
              disabled={clearing}
              className="h-8 px-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs font-medium text-[var(--danger)] hover:bg-red-500/10 disabled:opacity-40"
            >
              清空全部
            </button>
          )}
        </div>
      </div>

      {/* Status filter row */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'all', label: '全部', count: counts.all },
              { id: 'pending', label: '进行中', count: counts.pending },
              { id: 'success', label: '成功', count: counts.success },
              { id: 'refusal', label: '破限/拒答', count: counts.refusal },
              { id: 'empty', label: '空回/跳过', count: counts.empty },
              { id: 'error', label: '失败', count: counts.error },
              { id: 'timeout', label: '超时', count: counts.timeout },
            ] as const
          ).map((item) => {
            const active = outcomeFilter === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setOutcomeFilter(item.id)}
                className={`h-7 px-2.5 rounded-md border text-[11px] font-medium flex items-center gap-1 transition-colors whitespace-nowrap ${
                  active
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
                }`}
              >
                <span>{item.label}</span>
                <span className="font-mono-tabular opacity-75">{item.count}</span>
              </button>
            );
          })}
        </div>

        {displayMode === 'cards' && logs.length > 0 && (
          <button
            type="button"
            onClick={toggleExpandAll}
            className="text-xs text-[var(--accent)] hover:underline whitespace-nowrap"
          >
            {allExpanded ? '全部收起' : '全部展开'}
          </button>
        )}
      </div>

      {error && <p className="text-xs text-[var(--danger)]">{error}</p>}

      {logs.length === 0 ? (
        <div className="rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] px-4 py-8 text-center text-xs text-[var(--text-muted)]">
          暂无匹配的日志记录（启动双马尾插件、发起提炼、测试连接或生图后会自动记录完整信息，密钥会自动脱敏）
        </div>
      ) : displayMode === 'stream' ? (
        <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] overflow-hidden">
          <div className="flex items-center justify-between px-3.5 py-2 border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)]/50 text-[11px] text-[var(--text-muted)]">
            <span>完整请求日志（按时间倒序；来源字段可区分提炼、翻译等用途；密钥已脱敏）</span>
            <span className="font-mono-tabular">{logs.length} 条 · {fullStreamText.length} 字符</span>
          </div>
          <pre className="p-3.5 text-[11px] sm:text-xs font-mono leading-relaxed text-[var(--text-primary)] whitespace-pre-wrap break-words select-text max-h-[68vh] overflow-auto">
            {fullStreamText}
          </pre>
        </div>
      ) : (
        <div className="divide-y divide-[var(--border-hairline)] rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] overflow-hidden">
          {logs.map((entry) => {
            const expanded = expandedIds.has(entry.id);
            const outcome: ApiLogOutcome = entry.outcome || (entry.ok ? 'success' : 'error');
            const meta = OUTCOME_META[outcome];
            return (
              <div key={entry.id} className="text-xs">
                <button
                  type="button"
                  onClick={() => toggleExpand(entry.id)}
                  className="w-full px-3.5 py-3 text-left flex items-start justify-between gap-2.5 hover:bg-[var(--bg-subtle)]/50 transition-colors"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span
                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-medium leading-none ${meta.badgeClass}`}
                      >
                        <OutcomeIcon outcome={outcome} />
                        <span>{compact ? meta.shortLabel : meta.label}</span>
                      </span>
                      <span className="font-mono-tabular text-[11px] text-[var(--text-muted)]">
                        {formatTime(entry.time)}
                      </span>
                      <span className="font-medium text-[var(--text-primary)]">
                        {CATEGORY_LABELS[entry.category] || entry.category} · {ACTION_LABELS[entry.action] || entry.action}
                      </span>
                      {entry.source && (
                        <span className="text-[11px] text-[var(--text-muted)]">[{entry.source}]</span>
                      )}
                      {outcome !== 'pending' && entry.category !== 'plugin' && (
                        <span className="font-mono-tabular text-[11px] text-[var(--text-muted)]">
                          {entry.status > 0 ? `HTTP ${entry.status}` : '网络错误'}
                        </span>
                      )}
                      <span className="font-mono-tabular text-[11px] text-[var(--text-muted)]">
                        {formatDuration(entry.durationMs)}
                      </span>
                    </div>
                    <p
                      className={`break-words leading-relaxed ${
                        outcome === 'success'
                          ? 'text-[var(--text-secondary)]'
                          : outcome === 'pending'
                            ? 'text-[var(--accent)]'
                            : meta.textClass
                      }`}
                    >
                      {entry.summary}
                    </p>
                  </div>
                  <span className="text-[var(--text-muted)] shrink-0 mt-0.5">
                    {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                  </span>
                </button>

                {expanded && (
                  <div className="px-3.5 pb-3 pt-2 space-y-2 bg-[var(--bg-canvas)]/70 border-t border-[var(--border-hairline)]">
                    <p className="font-mono-tabular text-[11px] text-[var(--text-secondary)] break-all">
                      {entry.method} {entry.target}
                    </p>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-[var(--text-secondary)]">
                      {entry.model && (
                        <span>
                          模型：<span className="font-mono-tabular">{entry.model}</span>
                        </span>
                      )}
                      {entry.source && <span>来源：{entry.source}</span>}
                      {entry.finishReason && (
                        <span>
                          finish_reason：<span className="font-mono-tabular">{entry.finishReason}</span>
                        </span>
                      )}
                    </div>
                    {entry.detail && (
                      <pre className="p-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[11px] text-[var(--text-secondary)] whitespace-pre-wrap break-words font-mono select-text">
                        {entry.detail}
                      </pre>
                    )}
                    {entry.preview && (
                      <div className="space-y-1">
                        <p className="text-[10px] font-medium text-[var(--text-muted)]">完整返回 / 诊断内容</p>
                        <pre className="p-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[11px] text-[var(--text-secondary)] whitespace-pre-wrap break-words max-h-96 overflow-y-auto font-mono select-text">
                          {entry.preview}
                        </pre>
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleCopyOne(entry)}
                      className="h-7 px-2.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[11px] flex items-center gap-1 hover:bg-[var(--bg-subtle)]"
                    >
                      {copiedId === entry.id ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      <span>{copiedId === entry.id ? '已复制' : '复制这条日志'}</span>
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
