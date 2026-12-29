import { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, Copy, RefreshCw, Trash2 } from 'lucide-react';
import {
  clearPluginLogs,
  copyTextToClipboard,
  getPluginLogs,
  readTwinTailRuntimeSnapshot,
  subscribePluginLogs,
  type TwinTailRuntimeSnapshot,
} from '../lib/pluginLogs';
import type { ApiLogEntry, ApiLogOutcome } from '../types';

const ACTION_LABELS: Record<ApiLogEntry['action'], string> = {
  chat: '提炼提示词',
  models: '拉取模型',
  generate: '生成图片',
  test: '连接测试',
  lifecycle: '生命周期',
  prepare: '请求改写',
  diagnostic: '诊断事件',
};

const OUTCOME_LABELS: Record<ApiLogOutcome, string> = {
  pending: '进行中',
  success: '成功',
  refusal: '拒答',
  empty: '跳过/空',
  error: '失败',
  timeout: '超时',
};

function formatDateTime(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${String(d.getMilliseconds()).padStart(3, '0')}`;
}

function formatDuration(ms: number): string {
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)}s`;
  return `${ms}ms`;
}

function formatEntryBlock(entry: ApiLogEntry): string {
  return [
    `[${formatDateTime(entry.time)}] [${OUTCOME_LABELS[entry.outcome] || entry.outcome}] [插件 · ${ACTION_LABELS[entry.action] || entry.action}]${entry.source ? ` [${entry.source}]` : ''}`,
    `目标: ${entry.target}${entry.model ? ` | 模型: ${entry.model}` : ''}${entry.durationMs > 0 ? ` | 耗时: ${formatDuration(entry.durationMs)}` : ''}`,
    `摘要: ${entry.summary}`,
    entry.detail ? `详情: ${entry.detail}` : '',
    entry.preview ? `完整负载 / 诊断数据:\n${entry.preview}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

export function PluginLogsPanel() {
  const [logs, setLogs] = useState<ApiLogEntry[]>(() => getPluginLogs());
  const [snapshot, setSnapshot] = useState<TwinTailRuntimeSnapshot>(() => readTwinTailRuntimeSnapshot());
  const [copied, setCopied] = useState<'all' | 'internal' | 'status' | null>(null);
  const [includeInternal, setIncludeInternal] = useState(true);
  const [includeStatus, setIncludeStatus] = useState(false);

  const refresh = useCallback(() => {
    setLogs(getPluginLogs());
    setSnapshot(readTwinTailRuntimeSnapshot());
  }, []);

  useEffect(() => {
    refresh();
    const unsubscribe = subscribePluginLogs(() => {
      setLogs(getPluginLogs());
    });
    const timer = window.setInterval(refresh, 3000);
    return () => {
      unsubscribe();
      window.clearInterval(timer);
    };
  }, [refresh]);

  const fullText = useMemo(() => {
    const sections: string[] = [];

    sections.push(
      [
        '===== TwinTail 插件实时状态 =====',
        `状态: ${snapshot.ready ? '已启动并就绪' : '未就绪 / 未加载'}`,
        snapshot.version ? `版本: v${snapshot.version}` : '',
        `嵌入宿主: ${snapshot.hasEmbeddedHost ? '已安装' : '未安装'}`,
        `暴露 API 数量: ${snapshot.apiMethodCount}`,
        `本地配置项: ${snapshot.storageKeys.length > 0 ? snapshot.storageKeys.join(', ') : '(暂无)'}`,
      ]
        .filter(Boolean)
        .join('\n')
    );

    if (includeStatus && snapshot.statusText) {
      sections.push(`===== TwinTail getStatus() =====\n${snapshot.statusText}`);
    }

    if (logs.length === 0) {
      sections.push('===== 宿主插件日志（0 条）=====\n暂无插件事件记录');
    } else {
      sections.push(
        `===== 宿主插件日志（共 ${logs.length} 条，按时间倒序）=====\n` +
          logs.map(formatEntryBlock).join('\n\n----------------------------------------\n\n')
      );
    }

    if (includeInternal) {
      sections.push(
        snapshot.internalHistoryText
          ? `===== TwinTail 内置运行历史 =====\n${snapshot.internalHistoryText}`
          : '===== TwinTail 内置运行历史 =====\n暂无内置运行记录（发起云端提炼后由插件内部写入）'
      );
    }

    return sections.join('\n\n');
  }, [logs, snapshot, includeInternal, includeStatus]);

  const handleCopy = async (kind: 'all' | 'internal' | 'status', text: string) => {
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setCopied(kind);
      window.setTimeout(() => setCopied(null), 1600);
    }
  };

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--text-secondary)]">
          <span
            className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 font-medium ${
              snapshot.ready
                ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                : 'border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300'
            }`}
          >
            {snapshot.ready ? `TwinTail v${snapshot.version || '5.6.31'} 已就绪` : 'TwinTail 未就绪'}
          </span>
          <label className="flex items-center gap-1.5 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={includeInternal}
              onChange={(e) => setIncludeInternal(e.target.checked)}
              className="w-3.5 h-3.5 accent-[var(--accent)]"
            />
            <span>包含插件内置历史</span>
          </label>
          <label className="flex items-center gap-1.5 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={includeStatus}
              onChange={(e) => setIncludeStatus(e.target.checked)}
              className="w-3.5 h-3.5 accent-[var(--accent)]"
            />
            <span>包含详细状态 JSON</span>
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => void handleCopy('all', fullText)}
            className="h-8 px-3 rounded-lg bg-[var(--accent)] text-white text-xs font-medium inline-flex items-center gap-1.5 hover:bg-[var(--accent-hover)]"
          >
            {copied === 'all' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copied === 'all' ? '已复制全部' : '复制全部插件日志'}</span>
          </button>
          <button
            type="button"
            onClick={refresh}
            className="h-8 px-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs font-medium inline-flex items-center gap-1 hover:bg-[var(--bg-subtle)]"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>刷新</span>
          </button>
          <button
            type="button"
            onClick={() => {
              clearPluginLogs();
              refresh();
            }}
            disabled={logs.length === 0}
            className="h-8 px-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs font-medium inline-flex items-center gap-1 text-[var(--text-secondary)] hover:text-[var(--danger)] disabled:opacity-40"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>清空</span>
          </button>
        </div>
      </div>

      <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] overflow-hidden">
        <div className="flex items-center justify-between px-3.5 py-2 border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)]/50 text-[11px] text-[var(--text-muted)]">
          <span>完整连续日志（可直接全选或拖动复制，密钥已自动脱敏）</span>
          <span className="font-mono-tabular">{logs.length} 条宿主事件 · {fullText.length} 字符</span>
        </div>
        <pre className="p-3.5 text-[11px] sm:text-xs font-mono leading-relaxed text-[var(--text-primary)] whitespace-pre-wrap break-words select-text max-h-[65vh] overflow-auto">
          {fullText}
        </pre>
      </div>
    </section>
  );
}
