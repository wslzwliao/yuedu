import type { CharacterCard } from '../types';
import {
  normalizeCharacterMemoryStore,
  upsertCharacterMemory,
  type CharacterMemoryRecord,
  type CharacterMemoryStore,
} from './characterMemory';
import { isGenericCharacterAlias } from './promptBuilder';

export interface TwinTailCharacterChangeReviewItem {
  name: string;
  aliases: string[];
  appearanceTags?: string;
  /** Current outfit state; stored separately from permanent appearance. */
  currentOutfit?: string;
  /** Persistent tattoo, inscription, rune or other fixed visible mark. */
  visualTextDetails?: string;
  gender?: string;
  personality?: string;
  history?: string;
  status?: string;
  note?: string;
  /** Original native TwinTail field/value payload, retained for transparent review. */
  changeValue?: string;
  effective?: string;
  matchStatus: 'matched' | 'new' | 'ambiguous';
  matchedExistingId?: string;
  matchCandidates: Array<{ id: string; name: string }>;
}

export interface TwinTailCharacterChangeSelection {
  itemIndex: number;
  confirmed: boolean;
  /** Required for ambiguous items; must be one of matchCandidates. */
  targetCharacterId?: string;
  /** New characters are created only when this is explicitly true. */
  createNew?: boolean;
  /** Caller-generated stable ID, required when createNew is true. */
  newCharacterId?: string;
}

export interface TwinTailCharacterChangeUndoEntry {
  characterId: string;
  beforeCharacter?: CharacterCard;
  afterCharacter: CharacterCard;
  beforeMemory?: CharacterMemoryRecord;
  afterMemory: CharacterMemoryRecord;
}

export interface TwinTailCharacterChangeUndoToken {
  version: 1;
  bookId: string;
  illustrationId: string;
  storyboardBatchId?: string;
  createdAt: number;
  entries: TwinTailCharacterChangeUndoEntry[];
}

export type TwinTailCharacterChangeApplyResult =
  | { ok: true; characters: CharacterCard[]; memoryStore: CharacterMemoryStore; undoToken: TwinTailCharacterChangeUndoToken; appliedCount: number }
  | { ok: false; error: string; characters: CharacterCard[]; memoryStore: CharacterMemoryStore };

const clean = (value: unknown, max = 4000) =>
  typeof value === 'string' ? value.trim().slice(0, max) : '';
const normalize = (value: string) => value.trim().toLocaleLowerCase();

/** Read-only preview. Matches only exact, case-insensitive names or aliases. */
export function buildTwinTailCharacterChangeReview(
  changes: unknown,
  existingCharacters: CharacterCard[],
  bookId: string
): TwinTailCharacterChangeReviewItem[] {
  if (!changes || typeof changes !== 'object' || Array.isArray(changes)) return [];
  const rows = (changes as Record<string, unknown>).characters;
  if (!Array.isArray(rows)) return [];
  const scoped = existingCharacters.filter((character) => !character.bookId || character.bookId === bookId);
  const reviews: TwinTailCharacterChangeReviewItem[] = [];
  const traitRows = new Map<string, { name: string; aliases: string[]; values: string[]; effective: string[]; character: CharacterCard }>();
  const outfitRows = new Map<string, { name: string; aliases: string[]; value: string; effective: string[]; character: CharacterCard }>();
  const markRows = new Map<string, { name: string; aliases: string[]; value: string; effective: string[]; character: CharacterCard }>();

  for (const entry of rows) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const field = clean(record.field, 80).toLowerCase().replace(/[\s_-]/g, '');
    const value = clean(record.value, 2000);
    // Permanent traits and current clothing are separate continuity dimensions.
    if (!['traits', 'appearance', 'appearancetags', 'visualtraits', 'clothing', 'outfit', 'currentoutfit', 'tattoo', 'mark', 'inscription', 'rune', 'visualtextdetails', 'visualmark'].includes(field) || !value) continue;
    const name = clean(record.name, 200);
    if (!name) continue;
    const matched = scoped.filter((character) =>
      [character.name, ...character.aliases].some((known) => normalize(known) === normalize(name))
    );
    if (matched.length !== 1) continue;
    const character = matched[0];
    const effective = clean(record.effective, 80);
    if (['tattoo', 'mark', 'inscription', 'rune', 'visualtextdetails', 'visualmark'].includes(field)) {
      const current = markRows.get(character.id) || { name: character.name, aliases: [...character.aliases], value: '', effective: [], character };
      if (!current.value.split('；').some((item) => normalize(item) === normalize(value))) current.value = [current.value, value].filter(Boolean).join('；');
      if (effective && !current.effective.includes(effective)) current.effective.push(effective);
      markRows.set(character.id, current);
      continue;
    }
    if (['clothing', 'outfit', 'currentoutfit'].includes(field)) {
      const current = outfitRows.get(character.id) || { name: character.name, aliases: [...character.aliases], value: '', effective: [], character };
      // TwinTail entries are chronological; the last clothing entry is the resulting current outfit.
      current.value = value;
      if (effective && !current.effective.includes(effective)) current.effective.push(effective);
      outfitRows.set(character.id, current);
      continue;
    }
    const current = traitRows.get(character.id) || { name: character.name, aliases: [...character.aliases], values: [], effective: [], character };
    if (!current.values.some((item) => normalize(item) === normalize(value))) current.values.push(value);
    if (effective && !current.effective.includes(effective)) current.effective.push(effective);
    traitRows.set(character.id, current);
  }

  for (const row of traitRows.values()) {
    const oldTags = row.character.appearanceTags.split(/[,，]+/).map((item) => item.trim()).filter(Boolean);
    const merged = [...oldTags];
    const seen = new Set(oldTags.map(normalize));
    row.values.forEach((value) => {
      if (!seen.has(normalize(value))) { seen.add(normalize(value)); merged.push(value); }
    });
    reviews.push({
      name: row.name,
      aliases: row.aliases,
      appearanceTags: merged.join(', '),
      changeValue: row.values.join('；'),
      ...(row.effective.length ? { effective: row.effective.join('、') } : {}),
      matchStatus: 'matched',
      matchedExistingId: row.character.id,
      matchCandidates: [{ id: row.character.id, name: row.character.name }],
    });
  }

  for (const row of outfitRows.values()) {
    const existingReview = reviews.find((item) => item.matchedExistingId === row.character.id);
    if (existingReview) {
      existingReview.currentOutfit = row.value;
      existingReview.changeValue = [existingReview.changeValue, row.value].filter(Boolean).join('；');
      if (row.effective.length) existingReview.effective = [existingReview.effective, row.effective.join('、')].filter(Boolean).join('、');
    } else {
      reviews.push({
        name: row.name,
        aliases: row.aliases,
        currentOutfit: row.value,
        changeValue: row.value,
        ...(row.effective.length ? { effective: row.effective.join('、') } : {}),
        matchStatus: 'matched',
        matchedExistingId: row.character.id,
        matchCandidates: [{ id: row.character.id, name: row.character.name }],
      });
    }
  }

  for (const row of markRows.values()) {
    const existingReview = reviews.find((item) => item.matchedExistingId === row.character.id);
    if (existingReview) {
      existingReview.visualTextDetails = row.value;
      existingReview.changeValue = [existingReview.changeValue, row.value].filter(Boolean).join('；');
      if (row.effective.length) existingReview.effective = [existingReview.effective, row.effective.join('、')].filter(Boolean).join('、');
    } else {
      reviews.push({ name: row.name, aliases: row.aliases, visualTextDetails: row.value, changeValue: row.value,
        ...(row.effective.length ? { effective: row.effective.join('、') } : {}), matchStatus: 'matched',
        matchedExistingId: row.character.id, matchCandidates: [{ id: row.character.id, name: row.character.name }] });
    }
  }

  const standardRows = rows.filter((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return false;
    const record = entry as Record<string, unknown>;
    return !record.field && !record.value;
  });
  for (const entry of standardRows) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const name = clean(record.name, 200);
    if (!name) continue;
    const aliases = Array.isArray(record.aliases)
      ? [...new Set(record.aliases.map((value) => clean(value, 120))
          .filter((value) => value && !isGenericCharacterAlias(value) && normalize(value) !== normalize(name)))]
      : [];
    const incoming = new Set([name, ...aliases].map(normalize));
    const candidates = scoped.filter((character) =>
      [character.name, ...character.aliases].some((known) => incoming.has(normalize(known)))
    ).map((character) => ({ id: character.id, name: character.name }));
    const matchStatus: TwinTailCharacterChangeReviewItem['matchStatus'] =
      candidates.length === 1 ? 'matched' : candidates.length > 1 ? 'ambiguous' : 'new';
    const optional = (key: string, max = 4000) => {
      const value = clean(record[key], max);
      return value ? { [key]: value } : {};
    };
    reviews.push({
      name, aliases,
      ...optional('appearanceTags'),
      ...optional('currentOutfit', 1000),
      ...optional('visualTextDetails', 2000),
      ...optional('gender', 40),
      ...optional('personality'),
      ...optional('history'),
      ...optional('status'),
      ...optional('note', 1000),
      matchStatus,
      ...(matchStatus === 'matched' ? { matchedExistingId: candidates[0].id } : {}),
      matchCandidates: candidates,
    });
  }
  return reviews;
}

function sameSnapshot(left: unknown, right: unknown): boolean {
  return JSON.stringify(left ?? null) === JSON.stringify(right ?? null);
}

/**
 * Apply only explicitly confirmed rows. Validation is completed for the entire
 * selection before any new state is returned, so callers can persist atomically.
 */
export function applyTwinTailCharacterChanges(params: {
  items: TwinTailCharacterChangeReviewItem[];
  selections: TwinTailCharacterChangeSelection[];
  existingCharacters: CharacterCard[];
  memoryStore: CharacterMemoryStore;
  bookId: string;
  illustrationId: string;
  storyboardBatchId?: string;
}): TwinTailCharacterChangeApplyResult {
  const originalCharacters = params.existingCharacters;
  const originalMemory = normalizeCharacterMemoryStore(params.memoryStore);
  const selected = params.selections.filter((selection) => selection.confirmed);
  if (selected.length === 0) {
    return { ok: false, error: '没有选择需要应用的角色变更', characters: originalCharacters, memoryStore: originalMemory };
  }

  const seenItems = new Set<number>();
  const seenTargets = new Set<string>();
  const resolved: Array<{ item: TwinTailCharacterChangeReviewItem; characterId: string; isNew: boolean }> = [];

  for (const selection of selected) {
    if (!Number.isInteger(selection.itemIndex) || selection.itemIndex < 0 || selection.itemIndex >= params.items.length) {
      return { ok: false, error: '角色变更索引无效', characters: originalCharacters, memoryStore: originalMemory };
    }
    if (seenItems.has(selection.itemIndex)) {
      return { ok: false, error: '同一条角色变更不能重复应用', characters: originalCharacters, memoryStore: originalMemory };
    }
    seenItems.add(selection.itemIndex);
    const item = params.items[selection.itemIndex];
    let characterId = '';
    let isNew = false;

    if (item.matchStatus === 'matched') {
      characterId = item.matchedExistingId || '';
      if (!characterId || (selection.targetCharacterId && selection.targetCharacterId !== characterId)) {
        return { ok: false, error: `角色“${item.name}”的匹配目标无效`, characters: originalCharacters, memoryStore: originalMemory };
      }
    } else if (item.matchStatus === 'ambiguous') {
      characterId = selection.targetCharacterId || '';
      if (!characterId || !item.matchCandidates.some((candidate) => candidate.id === characterId)) {
        return { ok: false, error: `角色“${item.name}”存在匹配歧义，请先手动选择已有角色`, characters: originalCharacters, memoryStore: originalMemory };
      }
    } else {
      if (selection.createNew !== true || !selection.newCharacterId?.trim()) {
        return { ok: false, error: `角色“${item.name}”只有在明确选择新建后才能创建`, characters: originalCharacters, memoryStore: originalMemory };
      }
      characterId = selection.newCharacterId.trim();
      isNew = true;
      if (originalCharacters.some((character) => character.id === characterId)) {
        return { ok: false, error: `新角色 ID 已存在：${characterId}`, characters: originalCharacters, memoryStore: originalMemory };
      }
    }

    if (seenTargets.has(characterId)) {
      return { ok: false, error: '多条角色变更指向同一角色，请分开审核后再应用', characters: originalCharacters, memoryStore: originalMemory };
    }
    seenTargets.add(characterId);

    const existing = originalCharacters.find((character) => character.id === characterId);
    if (!isNew && (!existing || (existing.bookId && existing.bookId !== params.bookId))) {
      return { ok: false, error: `角色“${item.name}”不属于当前小说或全局角色`, characters: originalCharacters, memoryStore: originalMemory };
    }
    const memory = originalMemory.records.find((record) =>
      record.bookId === params.bookId && record.characterId === characterId
    );
    if (memory?.locked) {
      return { ok: false, error: `角色“${existing?.name || item.name}”的连续性记忆已锁定，请先解锁再应用`, characters: originalCharacters, memoryStore: originalMemory };
    }
    resolved.push({ item, characterId, isNew });
  }

  let nextCharacters = [...originalCharacters];
  let nextMemory = originalMemory;
  const entries: TwinTailCharacterChangeUndoEntry[] = [];

  for (const row of resolved) {
    const beforeCharacter = nextCharacters.find((character) => character.id === row.characterId);
    const beforeMemory = nextMemory.records.find((record) =>
      record.bookId === params.bookId && record.characterId === row.characterId
    );
    const item = row.item;
    const afterCharacter: CharacterCard = row.isNew
      ? {
          id: row.characterId,
          name: item.name,
          aliases: [...item.aliases],
          appearanceTags: item.appearanceTags || '',
          ...(item.visualTextDetails ? { visualTextDetails: item.visualTextDetails } : {}),
          bookId: params.bookId,
          ...(item.note ? { note: item.note } : {}),
        }
      : {
          ...beforeCharacter!,
          aliases: [...new Set([...beforeCharacter!.aliases, ...item.aliases, ...(normalize(item.name) !== normalize(beforeCharacter!.name) ? [item.name] : [])])],
          ...(item.appearanceTags ? { appearanceTags: item.appearanceTags } : {}),
          ...(item.visualTextDetails ? { visualTextDetails: item.visualTextDetails } : {}),
          ...(item.note ? { note: item.note } : {}),
        };

    if (row.isNew) nextCharacters.push(afterCharacter);
    else nextCharacters = nextCharacters.map((character) =>
      character.id === row.characterId ? afterCharacter : character
    );

    const memoryChanges = {
      ...(item.gender ? { gender: item.gender } : {}),
      ...(item.appearanceTags ? { appearance: item.appearanceTags } : {}),
      ...(item.currentOutfit ? { currentOutfit: item.currentOutfit } : {}),
      ...(item.personality ? { personality: item.personality } : {}),
      ...(item.history ? { history: item.history } : {}),
      ...(item.status ? { status: item.status } : {}),
    };
    nextMemory = upsertCharacterMemory(nextMemory, {
      bookId: params.bookId,
      character: afterCharacter,
      source: 'reader',
      changes: memoryChanges,
      summary: `TwinTail BaiBai-Image 角色资料审核应用：${item.name}`,
    });
    const afterMemory = nextMemory.records.find((record) =>
      record.bookId === params.bookId && record.characterId === row.characterId
    );
    if (!afterMemory) {
      return { ok: false, error: `角色“${item.name}”的连续性记忆写入失败`, characters: originalCharacters, memoryStore: originalMemory };
    }
    entries.push({
      characterId: row.characterId,
      ...(beforeCharacter ? { beforeCharacter } : {}),
      afterCharacter,
      ...(beforeMemory ? { beforeMemory } : {}),
      afterMemory,
    });
  }

  return {
    ok: true,
    characters: nextCharacters,
    memoryStore: nextMemory,
    undoToken: {
      version: 1,
      bookId: params.bookId,
      illustrationId: params.illustrationId,
      ...(params.storyboardBatchId ? { storyboardBatchId: params.storyboardBatchId } : {}),
      createdAt: Date.now(),
      entries,
    },
    appliedCount: entries.length,
  };
}

export function undoTwinTailCharacterChanges(params: {
  token: TwinTailCharacterChangeUndoToken;
  characters: CharacterCard[];
  memoryStore: CharacterMemoryStore;
}): { ok: true; characters: CharacterCard[]; memoryStore: CharacterMemoryStore } | { ok: false; error: string } {
  const characters = [...params.characters];
  const memoryStore = normalizeCharacterMemoryStore(params.memoryStore);
  const conflicts: string[] = [];

  for (const entry of params.token.entries) {
    const currentCharacter = characters.find((character) => character.id === entry.characterId);
    const currentMemory = memoryStore.records.find((record) =>
      record.bookId === params.token.bookId && record.characterId === entry.characterId
    );
    if (!sameSnapshot(currentCharacter, entry.afterCharacter) || !sameSnapshot(currentMemory, entry.afterMemory)) {
      conflicts.push(entry.afterCharacter.name);
    }
  }
  if (conflicts.length) {
    return { ok: false, error: `以下角色在应用后又被修改，已阻止覆盖：${conflicts.join('、')}` };
  }

  let nextCharacters = characters;
  let nextRecords = [...memoryStore.records];
  for (const entry of [...params.token.entries].reverse()) {
    nextCharacters = entry.beforeCharacter
      ? nextCharacters.map((character) => character.id === entry.characterId ? entry.beforeCharacter! : character)
      : nextCharacters.filter((character) => character.id !== entry.characterId);
    nextRecords = entry.beforeMemory
      ? nextRecords.map((record) =>
          record.bookId === params.token.bookId && record.characterId === entry.characterId
            ? entry.beforeMemory!
            : record
        )
      : nextRecords.filter((record) =>
          !(record.bookId === params.token.bookId && record.characterId === entry.characterId)
        );
  }
  return { ok: true, characters: nextCharacters, memoryStore: { version: 1, records: nextRecords } };
}
