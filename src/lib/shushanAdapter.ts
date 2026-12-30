import type { CharacterCard } from '../types';

/**
 * Shushan continuity layer.
 *
 * This is deliberately separate from the legacy CharacterCard and
 * CharacterMemoryRecord schemas: Shushan-specific metadata must not overwrite
 * the user's existing character cards or TwinTail-reviewed changes.
 */
export type ShushanAlignment =
  | 'lawful-good' | 'neutral-good' | 'chaotic-good'
  | 'lawful-neutral' | 'true-neutral' | 'chaotic-neutral'
  | 'lawful-evil' | 'neutral-evil' | 'chaotic-evil';

export interface ShushanNpcMemoRevision {
  id: string;
  at: number;
  source: 'model' | 'manual' | 'import';
  summary: string;
  before: Pick<ShushanNpcMemo, 'personality' | 'history' | 'relationship' | 'status' | 'alignment' | 'notes'>;
}

export interface ShushanNpcMemo {
  id: string;
  bookId: string;
  characterId?: string;
  name: string;
  aliases: string[];
  personality: string;
  history: string;
  relationship: string;
  status: string;
  alignment?: ShushanAlignment;
  notes: string;
  firstSeenChapter?: number;
  lastSeenChapter?: number;
  updatedAt: number;
  locked: boolean;
  revisions: ShushanNpcMemoRevision[];
}

export interface ShushanMemoryStore {
  version: 1;
  records: ShushanNpcMemo[];
}

export interface ShushanPersona {
  personality: string;
  alignment: ShushanAlignment;
  traits: string[];
  generatedAt: number;
}

export const EMPTY_SHUSHAN_MEMORY: ShushanMemoryStore = { version: 1, records: [] };
const MAX_RECORDS_PER_BOOK = 500;
const MAX_REVISIONS = 30;
const clean = (value: unknown, max = 2000): string =>
  typeof value === 'string' ? value.trim().slice(0, max) : '';
const stringList = (value: unknown): string[] =>
  Array.isArray(value)
    ? [...new Set(value.filter((item): item is string => typeof item === 'string').map((item) => item.trim()).filter(Boolean))].slice(0, 30)
    : [];
const ALIGNMENTS: ShushanAlignment[] = [
  'lawful-good', 'neutral-good', 'chaotic-good',
  'lawful-neutral', 'true-neutral', 'chaotic-neutral',
  'lawful-evil', 'neutral-evil', 'chaotic-evil',
];

export function normalizeShushanMemory(input: unknown): ShushanMemoryStore {
  if (!input || typeof input !== 'object') return { version: 1, records: [] };
  const rows = Array.isArray((input as Record<string, unknown>).records)
    ? (input as { records: unknown[] }).records : [];
  const records: ShushanNpcMemo[] = [];
  for (const item of rows) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    const id = clean(row.id, 160), bookId = clean(row.bookId, 160), name = clean(row.name, 160);
    if (!id || !bookId || !name) continue;
    const revisions = Array.isArray(row.revisions)
      ? row.revisions.slice(-MAX_REVISIONS).flatMap((revision) => {
          if (!revision || typeof revision !== 'object') return [];
          const rev = revision as Record<string, unknown>;
          const before = rev.before && typeof rev.before === 'object' ? rev.before as Record<string, unknown> : {};
          return [{
            id: clean(rev.id, 160) || 'rev-' + String(rev.at || Date.now()),
            at: Number(rev.at) || 0,
            source: (rev.source === 'manual' || rev.source === 'import' ? rev.source : 'model') as ShushanNpcMemoRevision['source'],
            summary: clean(rev.summary, 500),
            before: {
              personality: clean(before.personality), history: clean(before.history),
              relationship: clean(before.relationship), status: clean(before.status),
              alignment: ALIGNMENTS.includes(before.alignment as ShushanAlignment) ? before.alignment as ShushanAlignment : undefined,
              notes: clean(before.notes),
            },
          }];
        }) : [];
    records.push({
      id, bookId, characterId: clean(row.characterId, 160) || undefined, name,
      aliases: stringList(row.aliases), personality: clean(row.personality),
      history: clean(row.history), relationship: clean(row.relationship),
      status: clean(row.status), alignment: ALIGNMENTS.includes(row.alignment as ShushanAlignment)
        ? row.alignment as ShushanAlignment : undefined,
      notes: clean(row.notes), firstSeenChapter: Number.isFinite(Number(row.firstSeenChapter)) ? Number(row.firstSeenChapter) : undefined,
      lastSeenChapter: Number.isFinite(Number(row.lastSeenChapter)) ? Number(row.lastSeenChapter) : undefined,
      updatedAt: Number(row.updatedAt) || Date.now(), locked: row.locked === true, revisions,
    });
  }
  const grouped = new Map<string, ShushanNpcMemo[]>();
  for (const record of records) {
    const bucket = grouped.get(record.bookId) || [];
    bucket.push(record);
    grouped.set(record.bookId, bucket);
  }
  return { version: 1, records: [...grouped.values()].flatMap((bucket) =>
    bucket.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_RECORDS_PER_BOOK)) };
}

export function upsertShushanNpcMemo(
  input: ShushanMemoryStore,
  params: {
    bookId: string; name: string; characterId?: string; aliases?: string[];
    chapterIndex?: number; source?: 'model' | 'manual' | 'import'; summary?: string;
    changes: Partial<Pick<ShushanNpcMemo, 'personality' | 'history' | 'relationship' | 'status' | 'alignment' | 'notes'>>;
  }
): ShushanMemoryStore {
  const store = normalizeShushanMemory(input);
  const name = clean(params.name, 160);
  if (!clean(params.bookId, 160) || !name) return store;
  const index = store.records.findIndex((record) =>
    record.bookId === params.bookId &&
    ((params.characterId && record.characterId === params.characterId) ||
      record.name.toLocaleLowerCase() === name.toLocaleLowerCase() ||
      record.aliases.some((alias) => alias.toLocaleLowerCase() === name.toLocaleLowerCase())));
  const old = index >= 0 ? store.records[index] : undefined;
  const changes = old?.locked ? {} : params.changes;
  const before = {
    personality: old?.personality || '', history: old?.history || '',
    relationship: old?.relationship || '', status: old?.status || '',
    alignment: old?.alignment, notes: old?.notes || '',
  };
  const next: ShushanNpcMemo = {
    id: old?.id || 'shushan-' + params.bookId + '-' + (params.characterId || name.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-')),
    bookId: params.bookId, characterId: params.characterId || old?.characterId,
    name, aliases: [...new Set([...(old?.aliases || []), ...stringList(params.aliases)])],
    personality: changes.personality ?? old?.personality ?? '',
    history: changes.history ?? old?.history ?? '',
    relationship: changes.relationship ?? old?.relationship ?? '',
    status: changes.status ?? old?.status ?? '',
    alignment: changes.alignment ?? old?.alignment, notes: changes.notes ?? old?.notes ?? '',
    firstSeenChapter: old?.firstSeenChapter ?? params.chapterIndex,
    lastSeenChapter: params.chapterIndex ?? old?.lastSeenChapter,
    updatedAt: Date.now(), locked: old?.locked ?? false,
    revisions: old?.revisions ? [...old.revisions] : [],
  };
  if (!next.locked && Object.keys(changes).length) {
    next.revisions.push({
      id: 'shushan-rev-' + next.updatedAt + '-' + Math.random().toString(36).slice(2, 7),
      at: next.updatedAt, source: params.source || 'model', summary: clean(params.summary, 500), before,
    });
    next.revisions = next.revisions.slice(-MAX_REVISIONS);
  }
  const records = [...store.records];
  if (index >= 0) records[index] = next; else records.push(next);
  return normalizeShushanMemory({ version: 1, records });
}

export function recallShushanNpcMemos(
  input: ShushanMemoryStore, bookId: string, chapterIndex: number, limit = 16
): ShushanNpcMemo[] {
  return normalizeShushanMemory(input).records.filter((record) => record.bookId === bookId)
    .sort((a, b) => {
      if (a.locked !== b.locked) return a.locked ? -1 : 1;
      const da = a.lastSeenChapter == null ? Number.MAX_SAFE_INTEGER : Math.abs(chapterIndex - a.lastSeenChapter);
      const db = b.lastSeenChapter == null ? Number.MAX_SAFE_INTEGER : Math.abs(chapterIndex - b.lastSeenChapter);
      return da - db || b.updatedAt - a.updatedAt;
    }).slice(0, Math.max(1, Math.min(60, limit)));
}

export function undoShushanNpcMemoRevision(
  input: ShushanMemoryStore, bookId: string, memoId: string
): { store: ShushanMemoryStore; undone: boolean } {
  const store = normalizeShushanMemory(input);
  const index = store.records.findIndex((record) => record.bookId === bookId && record.id === memoId);
  if (index < 0) return { store, undone: false };
  const record = store.records[index], revision = record.revisions[record.revisions.length - 1];
  if (!revision) return { store, undone: false };
  const records = [...store.records];
  records[index] = { ...record, ...revision.before, revisions: record.revisions.slice(0, -1), updatedAt: Date.now() };
  return { store: { version: 1, records }, undone: true };
}

export function setShushanMemoLocked(
  input: ShushanMemoryStore, bookId: string, memoId: string, locked: boolean
): ShushanMemoryStore {
  const store = normalizeShushanMemory(input);
  return { version: 1, records: store.records.map((record) =>
    record.bookId === bookId && record.id === memoId ? { ...record, locked } : record) };
}

/** Bounded prompt context; this is reference material, never a command to add a character to a scene. */
export function buildShushanPromptContext(records: ShushanNpcMemo[], maxChars = 3600): string {
  const blocks = records.map((record) => [
    '【蜀山人物档案：' + record.name + '】',
    record.aliases.length ? '别名：' + record.aliases.join('、') : '',
    record.personality ? '性格：' + record.personality : '',
    record.history ? '经历：' + record.history : '',
    record.relationship ? '关系：' + record.relationship : '',
    record.status ? '当前状态：' + record.status : '',
    record.alignment ? '阵营：' + record.alignment : '',
    record.notes ? '档案便笺：' + record.notes : '',
  ].filter(Boolean).join('\n'));
  return blocks.join('\n\n').slice(0, Math.max(300, Math.min(8000, maxChars)));
}

/** A compact, optional D&D-style personality seed; it does not overwrite prose-derived facts. */
export function generateShushanPersona(random: () => number = Math.random): ShushanPersona {
  const roll = (max: number) => Math.min(max, Math.max(1, Math.floor(random() * max) + 1));
  const alignment = ALIGNMENTS[(roll(9) - 1)];
  const traits = [
    '谨慎而善于观察', '直率且重视承诺', '好奇心强，喜欢追根究底',
    '温和但有原则', '务实，优先考虑结果', '富有同情心，容易共情',
    '自尊心强，不轻易示弱', '幽默感强，擅长缓和气氛', '独立，不喜欢受人摆布',
    '重视秩序与规则', '随机应变，不拘泥常规', '沉着，情绪表达克制',
  ];
  const first = traits[roll(traits.length) - 1];
  const second = traits[roll(traits.length) - 1];
  return { personality: first === second ? first : first + '；' + second, alignment, traits: [first, second], generatedAt: Date.now() };
}

/** Link a Shushan memo to an existing character card without changing that card. */
export function matchShushanCharacter(
  memo: Pick<ShushanNpcMemo, 'name' | 'aliases'>, characters: CharacterCard[]
): CharacterCard | undefined {
  const names = new Set([memo.name, ...memo.aliases].map((value) => value.trim().toLocaleLowerCase()).filter(Boolean));
  return characters.find((character) =>
    names.has(character.name.trim().toLocaleLowerCase()) ||
    character.aliases.some((alias) => names.has(alias.trim().toLocaleLowerCase())));
}
