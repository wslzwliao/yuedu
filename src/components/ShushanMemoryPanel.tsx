import { useEffect, useState } from 'react';
import type { Book } from '../types';

interface Props { books: Book[]; activeBookId: string | null; }

interface TwinTailNpcMemo {
  name: string;
  aliases: string[];
  gender: string;
  stature: string;
  experience: string;
  persona: string;
  mind: { tierCode?: string; age?: number | null; grade?: string; note?: string };
  locked: boolean;
  createdAt: number;
  lastSeenAt: number;
  revisions: Array<{ at?: number; source?: string; gender?: string; stature?: string; experience?: string; persona?: string; mind?: { tierCode?: string; age?: number | null; grade?: string; note?: string } }>;
}

function getMemoApi() {
  const api = typeof window !== 'undefined' ? window.__twintailPlugin__ : undefined;
  if (!api || typeof api.getShushanNpcMemosForSession !== 'function'
    || typeof api.upsertShushanNpcMemoManual !== 'function'
    || typeof api.setShushanNpcMemoLocked !== 'function'
    || typeof api.deleteShushanNpcMemo !== 'function'
    || typeof api.clearShushanNpcMemos !== 'function') return null;
  return api;
}

function sessionKey(bookId: string) {
  return `yuedu-book:${bookId}`;
}

export function ShushanMemoryPanel({ books, activeBookId }: Props) {
  const [bookId, setBookId] = useState(activeBookId || books[0]?.id || '');
  const [records, setRecords] = useState<TwinTailNpcMemo[]>([]);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [name, setName] = useState('');
  const [gender, setGender] = useState('neutral');
  const [aliases, setAliases] = useState('');
  const [stature, setStature] = useState('');
  const [experience, setExperience] = useState('');
  const [persona, setPersona] = useState('');
  const [mindNote, setMindNote] = useState('');
  const [mindAge, setMindAge] = useState('');
  const [mindGrade, setMindGrade] = useState('');
  const [editingName, setEditingName] = useState('');
  const [editingLocked, setEditingLocked] = useState(false);

  useEffect(() => {
    if (!books.some((book) => book.id === bookId)) setBookId(activeBookId || books[0]?.id || '');
  }, [books, activeBookId, bookId]);

  const refresh = (): boolean => {
    if (!bookId) { setRecords([]); return true; }
    const api = getMemoApi();
    if (!api) return false;
    try {
      const rows = api.getShushanNpcMemosForSession?.(sessionKey(bookId));
      setRecords(Array.isArray(rows) ? rows as TwinTailNpcMemo[] : []);
      return true;
    } catch {
      setMessage('读取 TwinTail 原版人物档案失败');
      return true;
    }
  };

  useEffect(() => {
    setLoading(true);
    setMessage('');
    if (refresh()) { setLoading(false); return; }
    let timeout = 0;
    const poll = window.setInterval(() => {
      if (refresh()) { setLoading(false); window.clearInterval(poll); window.clearTimeout(timeout); }
    }, 250);
    timeout = window.setTimeout(() => {
      window.clearInterval(poll);
      setLoading(false);
      setMessage('TwinTail 原版接口尚未就绪，请刷新页面后重试');
    }, 10_000);
    return () => { window.clearInterval(poll); window.clearTimeout(timeout); };
  }, [bookId]);

  const save = () => {
    const api = getMemoApi();
    if (!api || !bookId) { setMessage('TwinTail 原版接口尚未就绪'); return; }
    const result = api.upsertShushanNpcMemoManual?.({
      name: name.trim(),
      ...(editingName ? { oldName: editingName } : {}),
      locked: editingName ? editingLocked : false,
      createOnly: !editingName,
      aliases: aliases.split(/[、,，/]/).map((item) => item.trim()).filter(Boolean),
      gender,
      stature: stature.trim(),
      experience: experience.trim(),
      persona: persona.trim(),
      mind: { tierCode: '', age: mindAge.trim() ? Number(mindAge) : null, grade: mindGrade.trim(), note: mindNote.trim() },
    }, sessionKey(bookId)) as { ok?: boolean; reason?: string } | undefined;
    if (!result?.ok) {
      const reasons: Record<string, string> = {
        invalid_session: '当前书籍会话无效',
        invalid_name: '人物姓名不符合原版规则',
        empty_fields: '至少填写一项人物信息',
        capacity_full: '已达到原版每会话 12 人上限',
        duplicate_name: '人物姓名重复',
      };
      setMessage(reasons[result?.reason || ''] || '原版档案保存失败');
      return;
    }
    setName(''); setAliases(''); setStature(''); setExperience(''); setPersona(''); setMindNote(''); setMindAge(''); setMindGrade(''); setEditingName(''); setEditingLocked(false);
    setMessage('已通过 TwinTail 原版档案接口保存');
    refresh();
  };

  const edit = (record: TwinTailNpcMemo) => {
    setEditingName(record.name);
    setEditingLocked(record.locked);
    setName(record.name);
    setGender(record.gender === '女' ? 'female' : record.gender === '男' ? 'male' : 'neutral');
    setAliases(record.aliases?.join('、') || '');
    setStature(record.stature || '');
    setExperience(record.experience || '');
    setPersona(record.persona || '');
    setMindNote(record.mind?.note || '');
    setMindAge(record.mind?.age == null ? '' : String(record.mind.age));
    setMindGrade(record.mind?.grade || '');
  };

  const clearAll = () => {
    if (!window.confirm('确定清空这本书的全部 TwinTail 人物档案吗？此操作无法撤销。')) return;
    const api = getMemoApi();
    if (!api) return;
    api.clearShushanNpcMemos?.(sessionKey(bookId));
    setRecords([]);
    setMessage('已通过 TwinTail 原版接口清空本书档案');
  };

  const toggleLock = (record: TwinTailNpcMemo) => {
    const api = getMemoApi();
    if (!api) return;
    api.setShushanNpcMemoLocked?.(record.name, !record.locked, sessionKey(bookId));
    refresh();
  };

  const remove = (record: TwinTailNpcMemo) => {
    const api = getMemoApi();
    if (!api) return;
    api.deleteShushanNpcMemo?.(record.name, sessionKey(bookId));
    refresh();
  };

  const rollback = (record: TwinTailNpcMemo) => {
    const api = getMemoApi();
    const previous = record.revisions?.[record.revisions.length - 1];
    if (!api || !previous) return;
    const result = api.upsertShushanNpcMemoManual?.({
      name: record.name, oldName: record.name, locked: record.locked, aliases: record.aliases, gender: previous.gender || '',
      stature: previous.stature || '', experience: previous.experience || '', persona: previous.persona || '',
      mind: previous.mind || { tierCode: '', age: null, grade: '', note: '' },
    }, sessionKey(bookId));
    if (result?.ok) { setMessage('已按原版历史记录恢复上一版本'); refresh(); }
    else setMessage('原版历史版本恢复失败');
  };

  return (
    <section className="rounded-xl border border-[var(--border-hairline)] p-3 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-xs font-medium">TwinTail 原版人物存档</p>
          <p className="text-[10px] text-[var(--text-muted)] mt-1">直接读写原版 shushan-npc-memos 存储；按书籍映射会话，不再维护第二套人物档案。</p>
        </div>
        {books.length > 0 && (
          <select value={bookId} onChange={(event) => setBookId(event.target.value)} className="max-w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 text-xs">
            {books.map((book) => <option key={book.id} value={book.id}>{book.title}</option>)}
          </select>
        )}
      </div>
      <div className="space-y-2">
        {editingName && <p className="text-[10px] text-[var(--text-muted)]">正在编辑：{editingName}</p>}
        <input value={name} onChange={(event) => setName(event.target.value)} placeholder="人物姓名（必填）" className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 text-xs" />
        <div className="grid grid-cols-2 gap-2">
          <select value={gender} onChange={(event) => setGender(event.target.value)} className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 text-xs">
            <option value="neutral">性别未指定</option><option value="female">女性</option><option value="male">男性</option>
          </select>
          <input value={aliases} onChange={(event) => setAliases(event.target.value)} placeholder="别名（用顿号分隔）" className="w-full min-w-0 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 text-xs" />
        </div>
        <textarea value={stature} onChange={(event) => setStature(event.target.value)} placeholder="体态 / 外貌要点" rows={2} className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-2 text-xs" />
        <textarea value={experience} onChange={(event) => setExperience(event.target.value)} placeholder="履历 / 阅历要点" rows={2} className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-2 text-xs" />
        <textarea value={persona} onChange={(event) => setPersona(event.target.value)} placeholder="阵营与性格（原版生成逻辑在模型请求中触发）" rows={2} className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-2 text-xs" />
        <div className="grid grid-cols-2 gap-2">
          <input value={mindAge} onChange={(event) => setMindAge(event.target.value)} inputMode="numeric" placeholder="心智年龄（可选）" className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 text-xs" />
          <input value={mindGrade} onChange={(event) => setMindGrade(event.target.value)} placeholder="年级 / 阶段（可选）" className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 text-xs" />
        </div>
        <textarea value={mindNote} onChange={(event) => setMindNote(event.target.value)} placeholder="心智补充" rows={2} className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-2 text-xs" />
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={!name.trim() || !bookId} onClick={save} className="rounded-lg bg-[var(--accent)] px-3 py-2 text-xs text-white disabled:opacity-40">{editingName ? '保存修改' : '保存到原版档案'}</button>
          {editingName && <button type="button" onClick={() => { setEditingName(''); setName(''); setAliases(''); setStature(''); setExperience(''); setPersona(''); setMindNote(''); setMindAge(''); setMindGrade(''); setEditingLocked(false); }} className="rounded-lg border border-[var(--border-hairline)] px-3 py-2 text-xs">取消编辑</button>}
        </div>
      </div>
      {loading ? <p className="text-xs text-[var(--text-muted)]">正在读取档案…</p> : records.length === 0 ? (
        <p className="text-xs text-[var(--text-muted)]">当前书籍暂无原版人物档案。</p>
      ) : (
        <div className="space-y-2">
          <button type="button" onClick={clearAll} className="text-xs text-[var(--text-muted)]">清空本书全部原版档案</button>
          {records.map((record) => (
            <article key={record.name} className="rounded-lg border border-[var(--border-hairline)] p-3 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-medium">{record.name}</p>
                  <p className="text-[10px] text-[var(--text-muted)]">{[record.gender, record.aliases?.join('、')].filter(Boolean).join(' · ')}</p>
                </div>
                <div className="flex shrink-0 gap-2">
                  <button type="button" onClick={() => edit(record)} className="text-xs text-[var(--text-secondary)]">编辑</button>
                  <button type="button" disabled={!record.revisions?.length} onClick={() => rollback(record)} className="text-xs text-[var(--text-secondary)] disabled:opacity-40">回滚</button>
                  <button type="button" onClick={() => toggleLock(record)} className="text-xs text-[var(--accent)]">{record.locked ? '解除锁定' : '锁定'}</button>
                  <button type="button" onClick={() => remove(record)} className="text-xs text-[var(--text-muted)]">删除</button>
                </div>
              </div>
              {record.stature && <p className="text-xs text-[var(--text-secondary)]">体态：{record.stature}</p>}
              {record.experience && <p className="text-xs text-[var(--text-secondary)]">履历：{record.experience}</p>}
              {record.persona && <p className="text-xs text-[var(--text-secondary)]">性格：{record.persona}</p>}
              {(record.mind?.note || record.mind?.age || record.mind?.grade) && <p className="text-xs text-[var(--text-secondary)]">心智：{[record.mind.age ? '年龄 ' + record.mind.age : '', record.mind.grade, record.mind.note].filter(Boolean).join('；')}</p>}
              <p className="text-[10px] text-[var(--text-muted)]">原版修改记录：{record.revisions?.length || 0} 条</p>
            </article>
          ))}
        </div>
      )}
      {message && <p className="text-xs text-[var(--text-muted)]">{message}</p>}
    </section>
  );
}
