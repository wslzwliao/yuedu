import type { Chapter, ChapterMemory, CharacterCard } from '../types';

const MAX_SUMMARY = 2400;
const MAX_ITEMS = 40;
const cleanText = (value: unknown, max = 600): string =>
  typeof value === 'string' ? value.replace(/\\s+/g, ' ').trim().slice(0, max) : '';

/** Normalize persisted data and enforce compact per-chapter memory limits. */
export function normalizeChapterMemory(input: unknown): ChapterMemory | null {
  if (!input || typeof input !== 'object') return null;
  const row = input as Record<string, unknown>;
  const id = cleanText(row.id, 180);
  const bookId = cleanText(row.bookId, 180);
  const chapterId = cleanText(row.chapterId, 180);
  if (!id || !bookId || !chapterId) return null;
  const stringList = (value: unknown, max = MAX_ITEMS, itemMax = 500): string[] =>
    Array.isArray(value) ? value.slice(0, max).map((item) => cleanText(item, itemMax)).filter(Boolean) : [];
  const characters = Array.isArray(row.characters) ? row.characters.slice(0, MAX_ITEMS).flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const character = item as Record<string, unknown>;
    const name = cleanText(character.name, 120);
    return name ? [{ name, aliases: stringList(character.aliases, 8, 80), appearanceTags: cleanText(character.appearanceTags, 1200), appearanceDescriptionZh: cleanText(character.appearanceDescriptionZh, 1200), state: cleanText(character.state, 300), relationship: cleanText(character.relationship, 300) }] : [];
  }) : [];
  const scenes = Array.isArray(row.scenes) ? row.scenes.slice(0, MAX_ITEMS).flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const scene = item as Record<string, unknown>;
    const location = cleanText(scene.location, 160);
    return location ? [{ location, description: cleanText(scene.description, 400), mood: cleanText(scene.mood, 120) }] : [];
  }) : [];
  const visualMoments = Array.isArray(row.visualMoments) ? row.visualMoments.slice(0, MAX_ITEMS).flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const moment = item as Record<string, unknown>;
    const summary = cleanText(moment.summary, 400);
    const paragraphIndex = Number(moment.paragraphIndex);
    return summary && Number.isInteger(paragraphIndex) && paragraphIndex >= 0
      ? [{ paragraphIndex, summary, reason: cleanText(moment.reason, 200), sceneKey: cleanText(moment.sceneKey, 160) }]
      : [];
  }) : [];
  const outfitTimeline = Array.isArray(row.outfitTimeline) ? row.outfitTimeline.slice(0, 80).flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const change = item as Record<string, unknown>;
    const paragraphIndex = Number(change.paragraphIndex);
    const characterName = cleanText(change.characterName, 120);
    const outfit = cleanText(change.outfit, 600);
    const description = cleanText(change.change, 300);
    return Number.isInteger(paragraphIndex) && paragraphIndex >= 0 && characterName && (outfit || description)
      ? [{ paragraphIndex, characterName, outfit, change: description, evidence: cleanText(change.evidence, 300) }]
      : [];
  }).sort((a, b) => a.paragraphIndex - b.paragraphIndex) : [];
  const illustrationHistory = Array.isArray(row.illustrationHistory) ? row.illustrationHistory.slice(-MAX_ITEMS).flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const image = item as Record<string, unknown>;
    const illustrationId = cleanText(image.illustrationId, 180);
    const summary = cleanText(image.summary, 400);
    const paragraphIndex = Number(image.paragraphIndex);
    if (!illustrationId || !summary || !Number.isInteger(paragraphIndex) || paragraphIndex < 0) return [];
    return [{ illustrationId, paragraphIndex, summary, sceneKey: cleanText(image.sceneKey, 160), createdAt: Number(image.createdAt) || 0 }];
  }) : [];
  const status = row.status === 'ready' || row.status === 'stale' ? row.status : 'empty';
  return {
    id, bookId, chapterId,
    chapterIndex: Number.isFinite(Number(row.chapterIndex)) ? Number(row.chapterIndex) : 0,
    chapterTitle: cleanText(row.chapterTitle, 240), version: 1, status,
    summary: cleanText(row.summary, MAX_SUMMARY),
    keyEvents: stringList(row.keyEvents, MAX_ITEMS, 400),
    characters, scenes, visualMoments, outfitTimeline, fantasyElements: stringList(row.fantasyElements, 16, 300), illustrationHistory,
    sourceContentHash: cleanText(row.sourceContentHash, 160) || undefined,
    generatedAt: Number(row.generatedAt) || undefined,
    updatedAt: Number(row.updatedAt) || Date.now(),
  };
}

export function createEmptyChapterMemory(chapter: Chapter): ChapterMemory {
  return {
    id: chapter.id, bookId: chapter.bookId, chapterId: chapter.id,
    chapterIndex: chapter.index, chapterTitle: chapter.title, version: 1,
    status: 'empty', summary: '', keyEvents: [], characters: [], scenes: [],
    visualMoments: [], outfitTimeline: [], fantasyElements: [], illustrationHistory: [], updatedAt: Date.now(),
  };
}

/** Stable content fingerprint used to mark illustration-derived chapter memory as stale. */
export function hashChapterContent(chapter: Chapter): string {
  const source = chapter.title + '\n' + chapter.paragraphs.join('\n');
  let hash = 0x811c9dc5;
  for (let index = 0; index < source.length; index += 1) {
    hash ^= source.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * Build chapter memory from the paragraphs selected for a chapter illustration run.
 * This is deliberately local-only: it never starts a separate AI request.
 */
export function buildChapterMemoryFromIllustrationSelections(
  chapter: Chapter,
  selections: Array<{ paragraphIndex: number; rawSelection: string; characterIds: string[] }>,
  characters: CharacterCard[],
  previous?: ChapterMemory
): ChapterMemory {
  const selected = selections
    .filter((item) => Number.isInteger(item.paragraphIndex) && item.paragraphIndex >= 0 && item.paragraphIndex < chapter.paragraphs.length)
    .filter((item) => cleanText(item.rawSelection, 400))
    .filter((item, index, all) => all.findIndex((candidate) => candidate.paragraphIndex === item.paragraphIndex) === index)
    .slice(0, MAX_ITEMS);
  const moments = selected.map((item) => ({
    paragraphIndex: item.paragraphIndex,
    summary: cleanText(item.rawSelection, 400),
    reason: '本章生图选段',
  }));
  // Store fantasy phenomena as chapter context, never as permanent character appearance.
  const fantasyPattern = /[^。！？!?\\n]{0,100}(?:魔法|法术|术式|魔力|灵力|仙术|咒语|咒文|符文|阵法|结界|幻术|幻觉|幻象|幻境|召唤|传送|空间之力|时间之力|异能|超自然|精灵|龙族|魔兽|妖兽|神兽|鬼魂|灵体|能量波动|魔法阵|光柱|雷电|冰霜|火焰|护盾|屏障|投影|分身|领域|魔力光芒)[^。！？!?\\n]{0,100}/g;
  const extractedFantasy = selected.flatMap((item) => cleanText(item.rawSelection, 1200).match(fantasyPattern) || [])
    .map((item) => cleanText(item, 300)).filter(Boolean);
  const fantasyElements = [...new Set([...(previous?.fantasyElements || []), ...extractedFantasy])].slice(-16);
  const cardsById = new Map(characters.map((item) => [item.id, item]));
  const explicitCharacterIds = selected.flatMap((item) => item.characterIds);
  const inferredCharacterIds = selected.flatMap((selection) => characters
    .filter((card) => [card.name, ...card.aliases].some((label) => {
      const normalized = cleanText(label, 80);
      return normalized.length >= 2 && selection.rawSelection.includes(normalized);
    }))
    .map((card) => card.id));
  const selectedCharacterIds = [...new Set([...explicitCharacterIds, ...inferredCharacterIds])];
  const selectedCharacters = selectedCharacterIds.flatMap((id) => {
    const card = cardsById.get(id);
    return card ? [{ name: card.name, aliases: [...card.aliases] }] : [];
  });
  const visualMoments = [
    ...(previous?.visualMoments || []).filter((item) => !moments.some((next) => next.paragraphIndex === item.paragraphIndex)),
    ...moments,
  ].slice(-MAX_ITEMS);
  const keyEvents = [...new Set([
    ...(previous?.keyEvents || []),
    ...moments.map((item) => item.summary),
  ])].slice(-MAX_ITEMS);
  const mergedCharacters = new Map((previous?.characters || []).map((item) => [item.name, item]));
  selectedCharacters.forEach((item) => {
    const existing = mergedCharacters.get(item.name);
    mergedCharacters.set(item.name, {
      ...existing,
      ...item,
      state: existing?.state,
      relationship: existing?.relationship,
    });
  });
  const summary = previous?.summary?.trim()
    ? previous.summary
    : '本章生图记忆：' + moments.map((item) => item.summary).join('；').slice(0, MAX_SUMMARY - 8);
  const now = Date.now();
  return {
    ...(previous || createEmptyChapterMemory(chapter)),
    id: chapter.id,
    bookId: chapter.bookId,
    chapterId: chapter.id,
    chapterIndex: chapter.index,
    chapterTitle: chapter.title,
    version: 1,
    status: 'ready',
    summary,
    keyEvents,
    characters: [...mergedCharacters.values()].slice(0, MAX_ITEMS),
    visualMoments,
    outfitTimeline: previous?.outfitTimeline || [],
    fantasyElements,
    illustrationHistory: previous?.illustrationHistory || [],
    sourceContentHash: hashChapterContent(chapter),
    generatedAt: now,
    updatedAt: now,
  };
}

/** Remove deleted gallery items without disturbing narrative memory or other illustration versions. */
export function removeChapterIllustrationMemory(input: ChapterMemory, illustrationIds: string[]): ChapterMemory {
  const removed = new Set(illustrationIds);
  const history = input.illustrationHistory.filter((item) => !removed.has(item.illustrationId));
  if (history.length === input.illustrationHistory.length) return input;
  return { ...input, illustrationHistory: history, updatedAt: Date.now() };
}

/** Build bounded context for scene selection; this never includes chapter prose. */
export function renderChapterMemoryContext(memories: ChapterMemory[], maxChars = 5000): string {
  const chunks: string[] = [];
  for (const memory of memories.slice(-12)) {
    if (memory.status !== 'ready') continue;
    const chunk = [
      memory.chapterTitle ? '【' + memory.chapterTitle + '】' : '',
      memory.summary,
      memory.keyEvents.length ? '事件：' + memory.keyEvents.slice(0, 8).join('；') : '',
      memory.characters.length ? '人物：' + memory.characters.slice(0, 12).map((item) => item.name + (item.state ? '（' + item.state + '）' : '')).join('、') : '',
      memory.scenes.length ? '场景：' + memory.scenes.slice(0, 8).map((item) => item.location + (item.mood ? '（' + item.mood + '）' : '')).join('、') : '',
      memory.outfitTimeline?.length ? '本章服装/可见状态时间线：' + memory.outfitTimeline.slice(0, 24).map((item) => '段落' + item.paragraphIndex + ' ' + item.characterName + '：' + item.outfit + (item.change ? '；' + item.change : '')).join('；') : '',
      memory.fantasyElements?.length ? '幻想/超自然视觉要素：' + memory.fantasyElements.slice(0, 10).join('；') : '',
    ].filter(Boolean).join('\n');
    if (chunk) chunks.push(chunk);
  }
  return chunks.join('\n\n').slice(-Math.max(500, Math.min(12000, maxChars)));
}

/** Record only successfully saved illustrations; queue failures never alter memory. */
export function appendChapterIllustrationMemory(
  input: ChapterMemory | null | undefined,
  chapter: Chapter,
  image: { id: string; paragraphIndex: number; summary: string; sceneKey?: string; createdAt: number }
): ChapterMemory {
  const memory = normalizeChapterMemory(input) || createEmptyChapterMemory(chapter);
  const history = memory.illustrationHistory.filter((item) => item.illustrationId !== image.id);
  history.push({ illustrationId: image.id, paragraphIndex: image.paragraphIndex, summary: cleanText(image.summary, 400), sceneKey: cleanText(image.sceneKey, 160), createdAt: image.createdAt });
  return { ...memory, illustrationHistory: history.slice(-MAX_ITEMS), updatedAt: Date.now() };
}
