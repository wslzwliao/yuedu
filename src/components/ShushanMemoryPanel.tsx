import { useEffect, useState } from 'react';
import { loadShushanMemory, saveShushanMemory } from '../lib/db';
import {
  normalizeShushanMemory,
  setShushanMemoLocked,
  undoShushanNpcMemoRevision,
  type ShushanMemoryStore,
} from '../lib/shushanAdapter';
import type { Book } from '../types';

interface Props { books: Book[]; activeBookId: string | null; }

export function ShushanMemoryPanel({ books, activeBookId }: Props) {
  const [bookId, setBookId] = useState(activeBookId || books[0]?.id || '');
  const [store, setStore] = useState<ShushanMemoryStore>({ version: 1, records: [] });
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (!books.some((book) => book.id === bookId)) setBookId(activeBookId || books[0]?.id || '');
  }, [books, activeBookId, bookId]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    void loadShushanMemory().then((value) => {
      if (active) setStore(normalizeShushanMemory(value));
    }).catch(() => {
      if (active) setMessage('读取蜀山档案失败');
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, []);

  const persist = async (next: ShushanMemoryStore) => {
    setStore(next);
    try {
      await saveShushanMemory(next);
      setMessage('档案已保存');
    } catch {
      setMessage('保存失败，请稍后重试');
    }
  };
  const records = store.records.filter((record) => record.bookId === bookId);

  return (
    <section className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold">蜀山人物档案</h3>
          <p className="text-xs text-[var(--text-muted)] mt-1">独立存储，不会改写角色卡或原角色记忆。</p>
        </div>
        {books.length > 0 && (
          <select value={bookId} onChange={(event) => setBookId(event.target.value)} className="max-w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 text-xs">
            {books.map((book) => <option key={book.id} value={book.id}>{book.title}</option>)}
          </select>
        )}
      </div>
      {loading ? <p className="text-xs text-[var(--text-muted)]">正在读取档案…</p> : records.length === 0 ? (
        <p className="text-xs text-[var(--text-muted)]">这本书还没有蜀山人物档案。档案捕获接口接通后，会在明确识别到人物资料时写入。</p>
      ) : (
        <div className="space-y-3">
          {records.map((record) => (
            <article key={record.id} className="rounded-xl border border-[var(--border-hairline)] p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-sm font-medium">{record.name}</p>
                  <p className="text-[11px] text-[var(--text-muted)]">{record.aliases.join('、') || '暂无别名'}{record.gender ? ' · ' + record.gender : ''}</p>
                </div>
                <div className="flex items-center gap-2">
                  <button type="button" onClick={() => void persist(setShushanMemoLocked(store, bookId, record.id, !record.locked))} className="text-xs text-[var(--accent)]">{record.locked ? '解除锁定' : '锁定'}</button>
                  <button type="button" disabled={!record.revisions.length} onClick={() => {
                    const result = undoShushanNpcMemoRevision(store, bookId, record.id);
                    if (result.undone) void persist(result.store);
                  }} className="text-xs text-[var(--text-secondary)] disabled:opacity-40">撤销上次修改</button>
                </div>
              </div>
              {record.stature && <p className="text-xs text-[var(--text-secondary)]">体态：{record.stature}</p>}
              {record.experience && <p className="text-xs text-[var(--text-secondary)]">履历：{record.experience}</p>}
              
              {record.persona && <p className="text-xs text-[var(--text-secondary)]">阵营与性格：{record.persona}</p>}{(record.mind.note || record.mind.age || record.mind.grade) && <p className="text-xs text-[var(--text-secondary)]">心智：{[record.mind.note, record.mind.age ? '年龄 ' + record.mind.age : '', record.mind.grade ? '年级 ' + record.mind.grade : ''].filter(Boolean).join('；')}</p>}
              
              <p className="text-[10px] text-[var(--text-muted)]">修改记录：{record.revisions.length} 条{record.lastSeenChapterIndex >= 0 ? ' · 最近出现章节序号：' + (record.lastSeenChapterIndex + 1) : ''}</p>
            </article>
          ))}
        </div>
      )}
      {message && <p className="text-xs text-[var(--text-muted)]">{message}</p>}
    </section>
  );
}
