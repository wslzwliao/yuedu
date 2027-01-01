import { useState } from 'react';
import { ApiLogsPanel } from './ApiLogsPanel';
import { PluginLogsPanel } from './PluginLogsPanel';
import type { ApiLogCounts } from '../types';
import { RunHistoryPanel } from './RunHistoryPanel';

interface LogsViewProps {
  activeQueueCount: number;
}

const EMPTY_COUNTS: ApiLogCounts = {
  all: 0,
  pending: 0,
  success: 0,
  refusal: 0,
  empty: 0,
  error: 0,
  timeout: 0,
};

export function LogsView({ activeQueueCount }: LogsViewProps) {
  const [counts, setCounts] = useState<ApiLogCounts>(EMPTY_COUNTS);
  const [view, setView] = useState<'api' | 'plugin' | 'runs'>('api');
  const issueCount = counts.refusal + counts.empty + counts.error + counts.timeout;

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-6 lg:py-8 pb-24 lg:pb-12 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="font-serif-editorial text-2xl sm:text-3xl font-semibold tracking-tight">
            接口与TwinTail 运行日志
          </h1>
          <p className="text-xs sm:text-sm text-[var(--text-secondary)] mt-1">
            按用途分开展示：AI 请求（包含提示词提炼和翻译）、生图接口、TwinTail 插件运行记录与队列任务历史。
          </p>
        </div>

        <div className="grid grid-cols-3 gap-2 sm:flex sm:items-center sm:gap-2.5 text-xs shrink-0">
          <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-center">
            <p className="font-mono-tabular text-base font-semibold text-[var(--accent)]">
              {counts.pending || activeQueueCount}
            </p>
            <p className="text-[11px] text-[var(--text-muted)]">进行中</p>
          </div>
          <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-center">
            <p className="font-mono-tabular text-base font-semibold text-amber-600 dark:text-amber-400">
              {counts.refusal + counts.empty}
            </p>
            <p className="text-[11px] text-[var(--text-muted)]">拒答/空回</p>
          </div>
          <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-center">
            <p className="font-mono-tabular text-base font-semibold text-[var(--danger)]">
              {issueCount}
            </p>
            <p className="text-[11px] text-[var(--text-muted)]">异常合计</p>
          </div>
        </div>
      </div>

      <div className="flex gap-1 rounded-lg bg-[var(--bg-subtle)] p-1 w-fit">
        <button type="button" onClick={() => setView('api')} className={'rounded-md px-3 py-1.5 text-xs font-medium ' + (view === 'api' ? 'bg-[var(--bg-surface)] shadow-sm text-[var(--text-primary)]' : 'text-[var(--text-secondary)]')}>AI / 生图接口</button>
        <button type="button" onClick={() => setView('plugin')} className={'rounded-md px-3 py-1.5 text-xs font-medium ' + (view === 'plugin' ? 'bg-[var(--bg-surface)] shadow-sm text-[var(--text-primary)]' : 'text-[var(--text-secondary)]')}>插件日志</button>
        <button type="button" onClick={() => setView('runs')} className={'rounded-md px-3 py-1.5 text-xs font-medium ' + (view === 'runs' ? 'bg-[var(--bg-surface)] shadow-sm text-[var(--text-primary)]' : 'text-[var(--text-secondary)]')}>任务历史</button>
      </div>
      {view === 'api' ? (
        <ApiLogsPanel onCountsChange={setCounts} />
      ) : view === 'plugin' ? (
        <PluginLogsPanel />
      ) : (
        <RunHistoryPanel />
      )}
    </div>
  );
}
