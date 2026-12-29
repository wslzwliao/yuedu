import { useEffect, useMemo, useState } from 'react';
import { AlertCircle, Check, CheckCircle2, Clock3, Copy, RefreshCw, Trash2 } from 'lucide-react';
import { copyTextToClipboard } from '../lib/pluginLogs';
import { clearRunHistory, loadRunHistory, type ReaderRunRecord, type RunStatus } from '../lib/runHistory';

const STATUS: Record<RunStatus, { label: string; className: string; icon: typeof Clock3 }> = {
  pending: { label: '等待中', className: 'text-[var(--text-muted)]', icon: Clock3 },
  running: { label: '运行中', className: 'text-[var(--accent)]', icon: RefreshCw },
  success: { label: '成功', className: 'text-emerald-600 dark:text-emerald-400', icon: CheckCircle2 },
  error: { label: '失败', className: 'text-[var(--danger)]', icon: AlertCircle },
  cancelled: { label: '已取消', className: 'text-[var(--text-muted)]', icon: Clock3 },
  interrupted: { label: '中断', className: 'text-amber-600 dark:text-amber-400', icon: AlertCircle },
};
const KIND: Record<string, string> = {
  'illustration-prompt': '提示词提取',
  'image-generation': '图片生成',
  'chapter-generation': '正文生成',
  'character-extraction': '角色提取',
};
function time(ts: number) {
  return new Date(ts).toLocaleString();
}
function duration(run: ReaderRunRecord) {
  const ms = run.durationMs ?? (run.status === 'running' ? Date.now() - run.startedAt : 0);
  return ms >= 1000 ? (ms / 1000).toFixed(2) + ' 秒' : ms + ' 毫秒';
}
function formatRunText(run: ReaderRunRecord): string {
  return [
    `[${time(run.startedAt)}] [${STATUS[run.status].label}] [${KIND[run.kind] || run.kind}] (${run.id})`,
    `耗时: ${duration(run)} · 尝试 ${run.attempts} 次${run.model ? ` · 模型: ${run.model}` : ''}`,
    run.endpoint ? `端点: ${run.endpoint}` : '',
    run.error ? `错误:\n${run.error}` : '',
    run.inputPreview ? `输入:\n${run.inputPreview}` : '',
    run.outputPreview ? `输出:\n${run.outputPreview}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

export function RunHistoryPanel() {
  const [records, setRecords] = useState<ReaderRunRecord[]>([]);
  const [filter, setFilter] = useState<'all' | RunStatus>('all');
  const [displayMode, setDisplayMode] = useState<'stream' | 'cards'>('stream');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  const refresh = () => setRecords(loadRunHistory().records);
  useEffect(() => {
    refresh();
    const timer = window.setInterval(refresh, 2500);
    const onStorage = (event: StorageEvent) => {
      if (event.key === 'yuedu:run-history:v1') refresh();
    };
    window.addEventListener('storage', onStorage);
    return () => { window.clearInterval(timer); window.removeEventListener('storage', onStorage); };
  }, []);

  const shown = filter === 'all' ? records : records.filter((r) => r.status === filter);
  const fullText = useMemo(
    () => shown.map(formatRunText).join('\n\n========================================\n\n'),
    [shown]
  );

  const handleCopy = async (id: string, text: string) => {
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 1500);
    }
  };

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1">
          {(['all','running','success','error','interrupted'] as const).map((value) => (
            <button key={value} type="button" onClick={() => setFilter(value)}
              className={'rounded-lg px-3 py-1.5 text-xs ' + (filter === value ? 'bg-[var(--accent)] text-white' : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)]')}>
              {value === 'all' ? '全部' : STATUS[value].label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="inline-flex p-0.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)]">
            <button
              type="button"
              onClick={() => setDisplayMode('stream')}
              className={`px-2.5 py-1 text-[11px] font-medium rounded-md ${displayMode === 'stream' ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs' : 'text-[var(--text-secondary)]'}`}
            >
              连续全文
            </button>
            <button
              type="button"
              onClick={() => setDisplayMode('cards')}
              className={`px-2.5 py-1 text-[11px] font-medium rounded-md ${displayMode === 'cards' ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs' : 'text-[var(--text-secondary)]'}`}
            >
              逐条查看
            </button>
          </div>
          <button
            type="button"
            onClick={() => void handleCopy('__ALL__', fullText)}
            disabled={shown.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-40"
          >
            {copiedId === '__ALL__' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            {copiedId === '__ALL__' ? '已复制全部' : '复制全部历史'}
          </button>
          <button type="button" onClick={refresh} className="rounded-lg border border-[var(--border-hairline)] px-3 py-1.5 text-xs">刷新</button>
          <button type="button" onClick={() => setConfirmClear(true)} disabled={!records.length}
            className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-hairline)] px-3 py-1.5 text-xs disabled:opacity-40">
            <Trash2 className="h-3.5 w-3.5" /> 清空历史
          </button>
        </div>
      </div>
      {confirmClear && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 text-sm">
          <p>确定清空已完成任务历史吗？正在运行的任务会保留，不影响书籍、角色卡或图片。</p>
          <div className="mt-2 flex gap-2">
            <button type="button" onClick={() => { clearRunHistory(); setConfirmClear(false); refresh(); }}
              className="rounded-lg bg-[var(--danger)] px-3 py-1.5 text-xs text-white">确认清空</button>
            <button type="button" onClick={() => setConfirmClear(false)}
              className="rounded-lg border border-[var(--border-hairline)] px-3 py-1.5 text-xs">取消</button>
          </div>
        </div>
      )}
      {shown.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--border-hairline)] p-8 text-center text-sm text-[var(--text-muted)]">
          暂无运行记录
        </div>
      ) : displayMode === 'stream' ? (
        <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] overflow-hidden">
          <div className="flex items-center justify-between px-3.5 py-2 border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)]/50 text-[11px] text-[var(--text-muted)]">
            <span>完整任务历史（可直接全选或拖动复制）</span>
            <span className="font-mono-tabular">{shown.length} 条 · {fullText.length} 字符</span>
          </div>
          <pre className="p-3.5 text-[11px] sm:text-xs font-mono leading-relaxed text-[var(--text-primary)] whitespace-pre-wrap break-words select-text max-h-[68vh] overflow-auto">
            {fullText}
          </pre>
        </div>
      ) : shown.map((run) => {
        const meta = STATUS[run.status], Icon = meta.icon;
        return (
          <article key={run.id} className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3 space-y-2">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium">{KIND[run.kind] || run.kind}</span>
                  <span className={'inline-flex items-center gap-1 text-xs ' + meta.className}>
                    <Icon className={'h-3.5 w-3.5 ' + (run.status === 'running' ? 'animate-spin' : '')} /> {meta.label}
                  </span>
                  <span className="font-mono text-[10px] text-[var(--text-muted)]">{run.id}</span>
                </div>
                <p className="mt-1 text-[11px] text-[var(--text-muted)]">{time(run.startedAt)} · {duration(run)} · 尝试 {run.attempts} 次</p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {run.model && <span className="max-w-40 truncate text-[11px] text-[var(--text-secondary)]">{run.model}</span>}
                <button
                  type="button"
                  onClick={() => void handleCopy(run.id, formatRunText(run))}
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--border-hairline)] px-2 py-1 text-[11px] hover:bg-[var(--bg-subtle)]"
                >
                  {copiedId === run.id ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                  <span>{copiedId === run.id ? '已复制' : '复制'}</span>
                </button>
              </div>
            </div>
            {run.endpoint && <p className="break-all text-[11px] text-[var(--text-muted)]">{run.endpoint}</p>}
            {run.inputPreview && (
              <div className="text-xs space-y-1">
                <p className="text-[var(--text-secondary)] font-medium">输入内容</p>
                <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-[var(--bg-subtle)] p-2 font-mono text-[11px] select-text">{run.inputPreview}</pre>
              </div>
            )}
            {run.outputPreview && (
              <div className="text-xs space-y-1">
                <p className="text-[var(--text-secondary)] font-medium">输出内容</p>
                <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-[var(--bg-subtle)] p-2 font-mono text-[11px] select-text">{run.outputPreview}</pre>
              </div>
            )}
            {run.error && <pre className="whitespace-pre-wrap break-words rounded-lg bg-red-500/5 p-2 text-xs text-[var(--danger)] font-mono select-text">{run.error}</pre>}
          </article>
        );
      })}
    </section>
  );
}
