import { useEffect, useState } from 'react';
import { loadShushanMemory, saveShushanMemory } from '../lib/db';
import {
  deleteShushanNpcMemo,
  generateShushanPersona,
  normalizeShushanMemory,
  parseShushanNpcMemoEntries,
  setShushanMemoLocked,
  undoShushanNpcMemoRevision,
  upsertShushanNpcMemo,
  type ShushanGender,
  type ShushanMemoryStore,
} from '../lib/shushanAdapter';
import type { Book } from '../types';

interface Props { books: Book[]; activeBookId: string | null; }

export function ShushanMemoryPanel({ books, activeBookId }: Props) {
  const [bookId, setBookId] = useState(activeBookId || books[0]?.id || '');
  const [store, setStore] = useState<ShushanMemoryStore>({ version: 1, records: [] });
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [newName, setNewName] = useState('');
  const [newGender, setNewGender] = useState<ShushanGender>('neutral');
  const [newStature, setNewStature] = useState('');
  const [newExperience, setNewExperience] = useState('');
  const [newPersona, setNewPersona] = useState('');
  const [memoImportText, setMemoImportText] = useState('');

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
      <div className="rounded-xl border border-[var(--border-hairline)] p-3 space-y-3">
        <p className="text-xs font-medium">手动新增 / 补充人物档案</p>
        <input value={newName} onChange={(event) => setNewName(event.target.value)} placeholder="人物姓名（必填）" className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 text-xs" />
        <select value={newGender} onChange={(event) => setNewGender(event.target.value as ShushanGender)} className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 text-xs">
          <option value="neutral">性别未指定 / 中性</option><option value="female">女性</option><option value="male">男性</option>
        </select>
        <textarea value={newStature} onChange={(event) => setNewStature(event.target.value)} placeholder="体态要点" rows={2} className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-2 text-xs" />
        <textarea value={newExperience} onChange={(event) => setNewExperience(event.target.value)} placeholder="履历 / 生活圈要点" rows={2} className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-2 text-xs" />
        <textarea value={newPersona} onChange={(event) => setNewPersona(event.target.value)} placeholder="DND 阵营与 ACG 性格标签（可手填或随机生成）" rows={2} className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-2 text-xs" />
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => {
            const seed = generateShushanPersona(newGender);
            setNewPersona(`DND 阵营：${seed.alignment.label}（${seed.alignment.code}）——${seed.alignment.description}；ACG 性格：${seed.traits.join('、')}${seed.hasContrast ? '（含反差标签）' : ''}`);
          }} className="rounded-lg border border-[var(--border-hairline)] px-3 py-2 text-xs">随机生成 DND / 性格</button>
          <button type="button" disabled={!newName.trim() || !bookId} onClick={() => {
            const next = upsertShushanNpcMemo(store, { bookId, name: newName.trim(), gender: newGender, source: 'manual', changes: { gender: newGender, stature: newStature.trim(), experience: newExperience.trim(), persona: newPersona.trim() } });
            void persist(next);
            setNewName(''); setNewStature(''); setNewExperience(''); setNewPersona('');
          }} className="rounded-lg bg-[var(--accent)] px-3 py-2 text-xs text-white disabled:opacity-40">保存人物档案</button>
        </div>
      </div>
      <div className="rounded-xl border border-[var(--border-hairline)] p-3 space-y-2">
        <p className="text-xs font-medium">导入 TwinTail 原版人物便笺</p>
        <p className="text-[10px] text-[var(--text-muted)]">支持粘贴 &lt;xxs_npc_memo&gt; 标签、JSON 或姓名/体态/履历/性格键值对。</p>
        <textarea value={memoImportText} onChange={(event) => setMemoImportText(event.target.value)} rows={3} placeholder="粘贴原版人物便笺内容…" className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-2 text-xs" />
        <button type="button" disabled={!memoImportText.trim() || !bookId} onClick={() => {
          const entries = parseShushanNpcMemoEntries(memoImportText);
          if (!entries.length) { setMessage('没有识别到有效人物便笺'); return; }
          let next = store;
          for (const entry of entries) {
            next = upsertShushanNpcMemo(next, {
              bookId, name: entry.name, aliases: entry.aliases, gender: entry.gender, source: 'import',
              changes: {
                gender: entry.gender,
                stature: entry.stature,
                experience: entry.experience,
                persona: entry.persona,
                mind: { tierCode: '', age: null, grade: '', note: entry.mindNote },
              },
            });
          }
          void persist(next);
          setMemoImportText('');
          setMessage(`已导入 ${entries.length} 条人物便笺`);
        }} className="rounded-lg border border-[var(--border-hairline)] px-3 py-2 text-xs disabled:opacity-40">解析并导入便笺</button>
      </div>
      {loading ? <p className="text-xs text-[var(--text-muted)]">正在读取档案…</p> : records.length === 0 ? (
        <p className="text-xs text-[var(--text-muted)]">这本书还没有人物档案。可先手动建档；自动便笺捕获链路仍在适配中。</p>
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
                  <button type="button" onClick={() => void persist(deleteShushanNpcMemo(store, bookId, record.id))} className="text-xs text-[var(--text-muted)]">删除</button>
                </div>
              </div>
              {record.stature && <p className="text-xs text-[var(--text-secondary)]">体态：{record.stature}</p>}
              {record.experience && <p className="text-xs text-[var(--text-secondary)]">履历：{record.experience}</p>}
              {record.persona && <p className="text-xs text-[var(--text-secondary)]">阵营与性格：{record.persona}</p>}
              {(record.mind.note || record.mind.age || record.mind.grade) && <p className="text-xs text-[var(--text-secondary)]">心智：{[record.mind.note, record.mind.age ? '年龄 ' + record.mind.age : '', record.mind.grade ? '年级 ' + record.mind.grade : ''].filter(Boolean).join('；')}</p>}
              <p className="text-[10px] text-[var(--text-muted)]">修改记录：{record.revisions.length} 条{record.lastSeenChapterIndex >= 0 ? ' · 最近出现章节序号：' + (record.lastSeenChapterIndex + 1) : ''}</p>
            </article>
          ))}
        </div>
      )}
      {message && <p className="text-xs text-[var(--text-muted)]">{message}</p>}
    </section>
  );
}
