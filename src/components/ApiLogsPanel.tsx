import { useCallback, useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, Copy, RefreshCw, Trash2 } from 'lucide-react';
import type { ApiLogCategory, ApiLogEntry } from '../types';

interface ApiLogsPanelProps {
  compact?: boolean;
}

const ACTION_LABELS: Record<ApiLogEntry['action'], string> = {
  chat: '提炼提示词',
  models: '拉取模型',
  generate: '生成图片',
  test: '连接测试',
};

function formatTime(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function ApiLogsPanel({ compact = false }: ApiLogsPanelProps) {
  const [filter, setFilter] = useState<'all' | ApiLogCategory>('all');
  const [logs, setLogs] = useState<ApiLogEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(true);

  const loadLogs = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setError('');
    try {
      const qs = filter === 'all' ? '' : `?category=${filter}`;
      const res = await fetch(`/api/proxy/logs${qs}`);
      if (!res.ok) throw new Error(`读取日志失败 (${res.status})`);
      const data = (await res.json()) as { logs?: ApiLogEntry[] };
      setLogs(Array.isArray(data.logs) ? data.logs : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : '读取日志失败');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [filter]);

  useEffect(() => {
    void loadLogs(false);
  }, [loadLogs]);

  useEffect(() => {
    if (!autoRefresh) return;
    const timer = window.setInterval(() => {
      void loadLogs(true);
    }, 3000);
    return () => window.clearInterval(timer);
  }, [autoRefresh, loadLogs]);

  const handleClear = async () => {
    try {
      const qs = filter === 'all' ? '' : `?category=${filter}`;
      await fetch(`/api/proxy/logs${qs}`, { method: 'DELETE' });
      setLogs([]);
      setExpandedId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : '清空日志失败');
    }
  };

  const handleCopy = async (entry: ApiLogEntry) => {
    const text = [
      `[${formatTime(entry.time)}] ${entry.category === 'image' ? '生图 API' : 'OpenAI API'} · ${ACTION_LABELS[entry.action]}`,
      `${entry.method} ${entry.target} -> HTTP ${entry.status || 'ERR'} (${entry.durationMs}ms)`,
      entry.model ? `模型: ${entry.model}` : '',
      entry.summary,
      entry.detail || '',
    ]
      .filter(Boolean)
      .join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(entry.id);
      setTimeout(() => setCopiedId(null), 1500);
    } catch {
      // ignore
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex p-1 rounded-lg bg-[var(--bg-subtle)]">
          {(
            [
              { id: 'all', label: '全部' },
              { id: 'image', label: '生图 API' },
              { id: 'openai', label: 'OpenAI API' },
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

        <div className="flex items-center gap-2">
          <label className="flex items-center gap-1.5 text-xs text-[var(--text-secondary)] cursor-pointer select-none whitespace-nowrap">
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
            onClick={() => void loadLogs(false)}
            disabled={loading}
            className="h-8 px-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs font-medium flex items-center gap-1 hover:bg-[var(--bg-subtle)]"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            {!compact && <span>刷新</span>}
          </button>
          <button
            type="button"
            onClick={() => void handleClear()}
            disabled={logs.length === 0}
            className="h-8 px-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs font-medium flex items-center gap-1 text-[var(--text-secondary)] hover:text-[var(--danger)] disabled:opacity-40"
          >
            <Trash2 className="w-3.5 h-3.5" />
            {!compact && <span>清空</span>}
          </button>
        </div>
      </div>

      {error && <p className="text-xs text-[var(--danger)]">{error}</p>}

      {logs.length === 0 ? (
        <div className="rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] px-4 py-8 text-center text-xs text-[var(--text-muted)]">
          暂无接口调用记录（发起提炼、测试连接或生图后会自动显示，密钥不会记录）
        </div>
      ) : (
        <div className="divide-y divide-[var(--border-hairline)] rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] overflow-hidden">
          {logs.map((entry) => {
            const expanded = expandedId === entry.id;
            return (
              <div key={entry.id} className="text-xs">
                <button
                  type="button"
                  onClick={() => setExpandedId(expanded ? null : entry.id)}
                  className="w-full px-4 py-3 text-left flex items-start justify-between gap-3 hover:bg-[var(--bg-subtle)]/50 transition-colors"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="font-mono-tabular text-[var(--text-muted)]">
                        {formatTime(entry.time)}
                      </span>
                      <span className="font-medium text-[var(--text-primary)]">
                        {entry.category === 'image' ? '生图' : 'OpenAI'} · {ACTION_LABELS[entry.action]}
                      </span>
                      <span
                        className={`font-mono-tabular font-medium ${
                          entry.ok ? 'text-[var(--accent)]' : 'text-[var(--danger)]'
                        }`}
                      >
                        {entry.status > 0 ? `HTTP ${entry.status}` : '网络错误'}
                      </span>
                      <span className="font-mono-tabular text-[var(--text-muted)]">
                        {entry.durationMs}ms
                      </span>
                    </div>
                    <p className={`break-words ${entry.ok ? 'text-[var(--text-secondary)]' : 'text-[var(--danger)]'}`}>
                      {entry.summary}
                    </p>
                  </div>
                  <span className="text-[var(--text-muted)] shrink-0 mt-0.5">
                    {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                  </span>
                </button>

                {expanded && (
                  <div className="px-4 pb-3 pt-1 space-y-2 bg-[var(--bg-canvas)]/70 border-t border-[var(--border-hairline)]">
                    <p className="font-mono-tabular text-[11px] text-[var(--text-secondary)] break-all">
                      {entry.method} {entry.target}
                    </p>
                    {entry.model && (
                      <p className="text-[11px] text-[var(--text-secondary)]">
                        模型：<span className="font-mono-tabular">{entry.model}</span>
                      </p>
                    )}
                    {entry.detail && (
                      <p className="text-[11px] text-[var(--text-secondary)] break-words leading-relaxed">
                        {entry.detail}
                      </p>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleCopy(entry)}
                      className="h-7 px-2.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[11px] flex items-center gap-1 hover:bg-[var(--bg-subtle)]"
                    >
                      <Copy className="w-3 h-3" />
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
