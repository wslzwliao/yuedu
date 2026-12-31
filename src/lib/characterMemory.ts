import type { CharacterCard } from '../types';

export interface CharacterMemoryRevision {
  id: string; at: number; chapterId?: string; chapterIndex?: number;
  source: 'extraction' | 'manual' | 'reader'; summary: string;
  changes: Partial<Pick<CharacterMemoryRecord, 'appearance' | 'personality' | 'history' | 'status' | 'gender' | 'currentOutfit'>>;
  /** Snapshot before this revision; absent on legacy revisions. */
  before?: Partial<Pick<CharacterMemoryRecord, 'appearance' | 'personality' | 'history' | 'status' | 'gender' | 'currentOutfit'>>;
}
export interface CharacterMemoryRecord {
  id: string; bookId: string; characterId: string; name: string; aliases: string[];
  gender?: string; appearance: string; personality: string; history: string; status: string; currentOutfit?: string;
  locked: boolean; firstSeenChapter?: number; lastSeenChapter?: number; lastSeenAt: number;
  revisions: CharacterMemoryRevision[];
}
export interface CharacterMemoryStore { version: 1; records: CharacterMemoryRecord[]; }
export const EMPTY_CHARACTER_MEMORY: CharacterMemoryStore = { version: 1, records: [] };
const MAX_REVISIONS = 30, MAX_RECORDS_PER_BOOK = 500;
const clean = (v: unknown, max = 4000) => typeof v === 'string' ? v.trim().slice(0, max) : '';
const aliases = (v: unknown) => Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string').map(x => x.trim()).filter(Boolean))] : [];

export function normalizeCharacterMemoryStore(input: unknown): CharacterMemoryStore {
  if (!input || typeof input !== 'object') return { version: 1, records: [] };
  const rows = Array.isArray((input as Record<string, unknown>).records) ? (input as { records: unknown[] }).records : [];
  const records: CharacterMemoryRecord[] = [];
  for (const item of rows) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const id=clean(r.id,128), bookId=clean(r.bookId,128), characterId=clean(r.characterId,128), name=clean(r.name,200);
    if (!id || !bookId || !characterId || !name) continue;
    const revisions = Array.isArray(r.revisions) ? r.revisions.slice(-MAX_REVISIONS).filter(v => !!v && typeof v === 'object' && typeof (v as Record<string,unknown>).id === 'string') as CharacterMemoryRevision[] : [];
    records.push({
      id, bookId, characterId, name, aliases: aliases(r.aliases), gender: clean(r.gender,40) || undefined,
      appearance:clean(r.appearance), personality:clean(r.personality), history:clean(r.history), status:clean(r.status), currentOutfit:clean(r.currentOutfit, 1000),
      locked:r.locked===true, firstSeenChapter:Number.isFinite(Number(r.firstSeenChapter))?Number(r.firstSeenChapter):undefined,
      lastSeenChapter:Number.isFinite(Number(r.lastSeenChapter))?Number(r.lastSeenChapter):undefined,
      lastSeenAt:Number.isFinite(Number(r.lastSeenAt))?Number(r.lastSeenAt):Date.now(), revisions,
    });
  }
  return { version:1, records };
}
export function upsertCharacterMemory(storeInput: CharacterMemoryStore, params: {
  bookId:string; character:CharacterCard; chapterId?:string; chapterIndex?:number;
  source?:CharacterMemoryRevision['source'];
  changes:Partial<Pick<CharacterMemoryRecord,'appearance'|'personality'|'history'|'status'|'gender'|'currentOutfit'>>;
  summary?:string;
}): CharacterMemoryStore {
  const store=normalizeCharacterMemoryStore(storeInput), now=Date.now();
  const index=store.records.findIndex(r=>r.bookId===params.bookId && r.characterId===params.character.id);
  const old=index>=0?store.records[index]:undefined, changes=old?.locked?{}:params.changes;
  const next:CharacterMemoryRecord={
    id:old?.id || 'memory-'+params.bookId+'-'+params.character.id, bookId:params.bookId,
    characterId:params.character.id, name:params.character.name,
    aliases:[...new Set([...params.character.aliases,...(old?.aliases||[])])],
    gender:changes.gender??old?.gender, appearance:changes.appearance??old?.appearance??params.character.appearanceTags,
    personality:changes.personality??old?.personality??'', history:changes.history??old?.history??params.character.note??'',
    status:changes.status??old?.status??'', currentOutfit:changes.currentOutfit??old?.currentOutfit??'', locked:old?.locked??false,
    firstSeenChapter:old?.firstSeenChapter??params.chapterIndex, lastSeenChapter:params.chapterIndex??old?.lastSeenChapter,
    lastSeenAt:now, revisions:old?.revisions?[...old.revisions]:[],
  };
  if (!next.locked && Object.keys(changes).length) {
    next.revisions.push({id:'rev-'+now+'-'+Math.random().toString(36).slice(2,7),at:now,
      chapterId:params.chapterId,chapterIndex:params.chapterIndex,source:params.source||'reader',
      summary:clean(params.summary,500),
      before: old ? { appearance: old.appearance, personality: old.personality, history: old.history, status: old.status, gender: old.gender, currentOutfit: old.currentOutfit } : {},
      changes:{...changes}});
    next.revisions=next.revisions.slice(-MAX_REVISIONS);
  }
  const records=[...store.records];
  if(index>=0) records[index]=next; else records.push(next);
  const grouped=new Map<string,CharacterMemoryRecord[]>();
  for(const row of records){const list=grouped.get(row.bookId)||[];list.push(row);grouped.set(row.bookId,list);}
  return {version:1,records:[...grouped.values()].flatMap(list=>list.sort((a,b)=>b.lastSeenAt-a.lastSeenAt).slice(0,MAX_RECORDS_PER_BOOK))};
}
/** Undo the latest reversible memory revision. Legacy revisions without a snapshot are left untouched. */
export function undoLatestCharacterMemoryRevision(
  storeInput: CharacterMemoryStore,
  bookId: string,
  characterId: string
): { store: CharacterMemoryStore; undone: boolean } {
  const store = normalizeCharacterMemoryStore(storeInput);
  const index = store.records.findIndex((record) => record.bookId === bookId && record.characterId === characterId);
  if (index < 0) return { store, undone: false };
  const record = store.records[index];
  const revision = record.revisions[record.revisions.length - 1];
  if (!revision || !revision.before) return { store, undone: false };
  const fields = ['appearance', 'personality', 'history', 'status', 'gender', 'currentOutfit'] as const;
  const restored = { ...record };
  for (const field of fields) {
    if (Object.prototype.hasOwnProperty.call(revision.before, field)) {
      (restored as Record<string, unknown>)[field] = revision.before[field] || '';
    }
  }
  restored.revisions = record.revisions.slice(0, -1);
  restored.lastSeenAt = Date.now();
  const records = [...store.records];
  records[index] = restored;
  return { store: { version: 1, records }, undone: true };
}

export function setCharacterMemoryLocked(store:CharacterMemoryStore,bookId:string,characterId:string,locked:boolean):CharacterMemoryStore {
  return {version:1,records:store.records.map(r=>r.bookId===bookId&&r.characterId===characterId?{...r,locked}:r)};
}
export function deleteCharacterMemory(store:CharacterMemoryStore,bookId:string,characterId:string):CharacterMemoryStore {
  return {version:1,records:store.records.filter(r=>!(r.bookId===bookId&&r.characterId===characterId))};
}
export function recallCharacterMemories(store:CharacterMemoryStore,bookId:string,chapterIndex:number,limit=20):CharacterMemoryRecord[] {
  return store.records.filter(r=>r.bookId===bookId).sort((a,b)=>{
    if(a.locked!==b.locked)return a.locked?-1:1;
    const da=a.lastSeenChapter==null?Number.MAX_SAFE_INTEGER:Math.abs(chapterIndex-a.lastSeenChapter);
    const db=b.lastSeenChapter==null?Number.MAX_SAFE_INTEGER:Math.abs(chapterIndex-b.lastSeenChapter);
    return da-db||b.lastSeenAt-a.lastSeenAt;
  }).slice(0,Math.max(1,Math.min(100,limit)));
}
export function renderCharacterMemoryContext(records:CharacterMemoryRecord[]):string {
  return records.map(r=>[
    '【'+r.name+'】',r.aliases.length?'别名：'+r.aliases.join('、'):'',
    r.gender?'性别：'+r.gender:'',
    r.appearance?'外观：'+r.appearance:'',r.personality?'性格：'+r.personality:'',
    r.history?'经历：'+r.history:'',r.status?'当前状态：'+r.status:'',r.currentOutfit?'当前服装（正文未明确换装时沿用）：'+r.currentOutfit:'',
  ].filter(Boolean).join('\n')).join('\n\n');
}

export function getChapterCastRecords(
  records: CharacterMemoryRecord[],
  chapterIndex: number,
  limit = 24
): CharacterMemoryRecord[] {
  if (!Number.isFinite(chapterIndex)) return [];
  return records
    .filter(
      (r) =>
        r.lastSeenChapter === chapterIndex ||
        r.revisions.some((rev) => rev.chapterIndex === chapterIndex)
    )
    .sort((a, b) => b.lastSeenAt - a.lastSeenAt)
    .slice(0, Math.max(1, Math.min(60, limit)));
}

/**
 * 仅给 AI 使用的隐藏「本章已出现角色」线索（不写入正文，不在阅读器显示）。
 * 严禁作为必须入画名单，只用于代词/称呼指代核对与防重复建卡。
 */
export function formatChapterCastHint(
  records: CharacterMemoryRecord[],
  chapterIndex: number,
  limit = 24
): string {
  const list = getChapterCastRecords(records, chapterIndex, limit);
  if (list.length === 0) return '';
  const items = list.map((r) =>
    r.aliases.length > 0 ? `${r.name}（别名：${r.aliases.slice(0, 4).join('/')}）` : r.name
  );
  return [
    '【本章已出现角色（隐藏参考｜仅用于识别代词/称呼指代与防重复建卡；未在目标正文出场严禁画入）】',
    items.join('、'),
  ].join('\n');
}

