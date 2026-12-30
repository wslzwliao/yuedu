import { useEffect, useMemo, useState } from 'react';
import { BookOpen, Save, Trash2 } from 'lucide-react';
import { deleteChapterMemory, getChapterMemoriesByBook, saveChapterMemory } from '../lib/db';
import type { Book, ChapterMemory } from '../types';

interface ChapterMemoryManagerPanelProps {
  books: Book[];
  activeBookId: string | null;
}

export function ChapterMemoryManagerPanel({ books, activeBookId }: ChapterMemoryManagerPanelProps) {
  const [bookId, setBookId] = useState(activeBookId || books[0]?.id || '');
  const [memories, setMemories] = useState<ChapterMemory[]>([]);
  const [loading, setLoading] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [summaryDraft, setSummaryDraft] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (activeBookId && books.some((book) => book.id === activeBookId)) setBookId(activeBookId);
    else if (!books.some((book) => book.id === bookId)) setBookId(books[0]?.id || '');
  }, [activeBookId, books, bookId]);

  useEffect(() => {
    let cancelled = false;
    if (!bookId) {
      setMemories([]);
      return;
    }
    setLoading(true);
    void getChapterMemoriesByBook(bookId).then((items) => {
      if (!cancelled) setMemories(items.sort((a, b) => a.chapterIndex - b.chapterIndex));
    }).catch(() => {
      if (!cancelled) setNotice('章节记忆读取失败，请刷新后重试');
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => { cancelled = true; };
  }, [bookId]);

  const counts = useMemo(() => ({
    ready: memories.filter((item) => item.status === 'ready').length,
    stale: memories.filter((item) => item.status === 'stale').length,
    empty: memories.filter((item) => item.status === 'empty').length,
  }), [memories]);

  const saveSummary = async (memory: ChapterMemory) => {
    const updated = { ...memory, summary: summaryDraft.trim(), updatedAt: Date.now() };
    try {
      await saveChapterMemory(updated);
      setMemories((items) => items.map((item) => item.chapterId === memory.chapterId ? updated : item));
      setEditingId(null);
      setNotice('章节记忆已保存');
    } catch {
      setNotice('保存失败，请重试');
    }
  };

  const removeMemory = async (memory: ChapterMemory) => {
    if (!window.confirm('删除本章记忆？已保存的图片和图片历史不会删除。')) return;
    try {
      await deleteChapterMemory(memory.chapterId);
      setMemories((items) => items.filter((item) => item.chapterId !== memory.chapterId));
      if (editingId === memory.chapterId) setEditingId(null);
      setNotice('章节记忆已删除');
    } catch {
      setNotice('删除失败，请重试');
    }
  };

  return (
    <section className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold flex items-center gap-2"><BookOpen className="w-4 h-4" />章节记忆</h2>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">记忆只随每章生图流程本地整理，不会单独调用 AI。此处管理已生成的记忆，不会触发生图或重新分析。</p>
        </div>
        <select value={bookId} onChange={(event) => setBookId(event.target.value)} className="h-9 max-w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2 text-xs">
          {books.map((book) => <option key={book.id} value={book.id}>{book.title}</option>)}
        </select>
      </div>
      <div className="flex flex-wrap gap-3 text-xs text-[var(--text-muted)]">
        <span>共 {memories.length} 章</span><span>可用 {counts.ready}</span><span>过期 {counts.stale}</span><span>空记忆 {counts.empty}</span>
      </div>
      {notice && <p className="text-xs text-[var(--text-secondary)]">{notice}</p>}
      {loading ? <p className="py-5 text-center text-xs text-[var(--text-muted)]">正在读取章节记忆…</p>
        : memories.length === 0 ? <div className="rounded-xl border border-dashed border-[var(--border-hairline)] p-6 text-center text-xs text-[var(--text-muted)]">这本书还没有章节记忆。开启每章生图和章节记忆后，会在每章生图时自动整理。</div>
        : <div className="space-y-2">
          {memories.map((memory) => (
            <article key={memory.chapterId} className="rounded-xl border border-[var(--border-hairline)] p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{memory.chapterIndex + 1}. {memory.chapterTitle}</p>
                  <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">{memory.status === 'ready' ? '可用' : memory.status === 'stale' ? '内容已变化' : '仅有插图历史'} · {memory.visualMoments.length} 个视觉片段 · {memory.illustrationHistory.length} 张已保存插图</p>
                </div>
                <button type="button" onClick={() => void removeMemory(memory)} className="shrink-0 rounded-lg border border-red-500/30 p-2 text-red-500" aria-label="删除章节记忆"><Trash2 className="h-4 w-4" /></button>
              </div>
              {editingId === memory.chapterId ? (
                <div className="space-y-2">
                  <textarea value={summaryDraft} onChange={(event) => setSummaryDraft(event.target.value)} rows={3} className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-2 text-xs" />
                  <div className="flex gap-2">
                    <button type="button" onClick={() => void saveSummary(memory)} className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-soft)] px-3 py-2 text-xs text-[var(--accent)]"><Save className="h-3.5 w-3.5" />保存摘要</button>
                    <button type="button" onClick={() => setEditingId(null)} className="rounded-lg border border-[var(--border-hairline)] px-3 py-2 text-xs">取消</button>
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  <p className="whitespace-pre-wrap text-xs text-[var(--text-secondary)]">{memory.summary || '暂无章节摘要'}</p>
                  <button type="button" onClick={() => { setEditingId(memory.chapterId); setSummaryDraft(memory.summary); }} className="rounded-lg border border-[var(--border-hairline)] px-3 py-1.5 text-xs">编辑摘要</button>
                </div>
              )}
            </article>
          ))}
        </div>}
    </section>
  );
}
