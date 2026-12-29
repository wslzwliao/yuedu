import { useEffect, useState } from 'react';
import { Lock, LockOpen, RefreshCw, Trash2, Undo2 } from 'lucide-react';
import { loadCharacterMemory, saveCharacterMemory } from '../lib/db';
import {
  deleteCharacterMemory, setCharacterMemoryLocked, undoLatestCharacterMemoryRevision, type CharacterMemoryRecord,
} from '../lib/characterMemory';

export function CharacterMemoryPanel({ bookId }: { bookId: string }) {
  const [records, setRecords] = useState<CharacterMemoryRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const refresh = async () => {
    if (!bookId) return;
    setLoading(true); setError('');
    try {
      const store = await loadCharacterMemory();
      setRecords(store.records.filter((record) => record.bookId === bookId));
    } catch (err) {
      setError(err instanceof Error ? err.message : '读取角色记忆失败');
    } finally { setLoading(false); }
  };
  useEffect(() => { void refresh(); }, [bookId]);
  const toggleLock = async (record: CharacterMemoryRecord) => {
    const store = await loadCharacterMemory();
    const next = setCharacterMemoryLocked(store, bookId, record.characterId, !record.locked);
    await saveCharacterMemory(next); await refresh();
  };
  const undo = async (record: CharacterMemoryRecord) => {
    if (!window.confirm('撤销“' + record.name + '”最近一次连续性记忆修改？')) return;
    const store = await loadCharacterMemory();
    const result = undoLatestCharacterMemoryRevision(store, bookId, record.characterId);
    if (!result.undone) {
      setError('这条旧记录没有保存修改前快照，无法安全撤销。');
      return;
    }
    await saveCharacterMemory(result.store);
    await refresh();
  };
  const remove = async (record: CharacterMemoryRecord) => {
    if (!window.confirm('删除“' + record.name + '”的连续性记忆？不会删除角色卡。')) return;
    const store = await loadCharacterMemory();
    await saveCharacterMemory(deleteCharacterMemory(store, bookId, record.characterId));
    await refresh();
  };
  return (
    <section className="space-y-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold">角色连续性记忆</h3>
          <p className="mt-1 text-xs text-[var(--text-muted)]">与角色卡分开保存，按章节回注；锁定后自动提取不会覆盖记忆内容；新记录支持撤销最近一次有快照的修改。</p>
        </div>
        <button type="button" onClick={() => void refresh()} disabled={loading}
          className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-hairline)] px-3 py-2 text-xs">
          <RefreshCw className={'h-3.5 w-3.5 ' + (loading ? 'animate-spin' : '')} /> 刷新
        </button>
      </div>
      {error && <p className="text-xs text-[var(--danger)]">{error}</p>}
      {records.length === 0 ? (
        <p className="rounded-lg border border-dashed border-[var(--border-hairline)] p-4 text-center text-xs text-[var(--text-muted)]">本书还没有角色连续性记忆。运行角色提取后会自动建立。</p>
      ) : records.sort((a,b)=>b.lastSeenAt-a.lastSeenAt).map((record) => (
        <article key={record.characterId} className="rounded-lg border border-[var(--border-hairline)] p-3 space-y-2">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{record.name}</p>
              <p className="text-[11px] text-[var(--text-muted)]">
                {record.firstSeenChapter == null ? '首次章节未知' : '首次出现：第 ' + (record.firstSeenChapter + 1) + ' 章'}
                {' · '}
                {record.lastSeenChapter == null ? '最近章节未知' : '最近出现：第 ' + (record.lastSeenChapter + 1) + ' 章'}
                {' · 修订 ' + record.revisions.length + ' 次'}
              </p>
            </div>
            <div className="flex shrink-0 gap-1">
              <button type="button" onClick={() => void toggleLock(record)} title={record.locked ? '解除锁定' : '锁定记忆'}
                className="rounded-md border border-[var(--border-hairline)] p-2 text-xs">
                {record.locked ? <Lock className="h-3.5 w-3.5" /> : <LockOpen className="h-3.5 w-3.5" />}
              </button>
              {record.revisions[record.revisions.length - 1]?.before && (
                <button type="button" onClick={() => void undo(record)} title="撤销最近一次记忆修改"
                  className="rounded-md border border-[var(--border-hairline)] p-2 text-xs">
                  <Undo2 className="h-3.5 w-3.5" />
                </button>
              )}
              <button type="button" onClick={() => void remove(record)} title="删除记忆"
                className="rounded-md border border-[var(--border-hairline)] p-2 text-[var(--danger)]">
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
          {record.gender && <p className="whitespace-pre-wrap text-xs"><span className="text-[var(--text-muted)]">性别：</span>{record.gender}</p>}
          {record.appearance && <p className="whitespace-pre-wrap text-xs"><span className="text-[var(--text-muted)]">外观：</span>{record.appearance}</p>}
          {record.personality && <p className="whitespace-pre-wrap text-xs"><span className="text-[var(--text-muted)]">性格：</span>{record.personality}</p>}
          {record.history && <p className="whitespace-pre-wrap text-xs"><span className="text-[var(--text-muted)]">经历：</span>{record.history}</p>}
          {record.status && <p className="whitespace-pre-wrap text-xs"><span className="text-[var(--text-muted)]">状态：</span>{record.status}</p>}
          {record.locked && <span className="inline-flex rounded-full bg-amber-500/10 px-2 py-1 text-[10px] text-amber-700 dark:text-amber-300">已锁定</span>}
        </article>
      ))}
    </section>
  );
}
