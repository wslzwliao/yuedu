import type { Chapter, ChapterMemory } from '../types';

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
    return name ? [{ name, aliases: stringList(character.aliases, 8, 80), state: cleanText(character.state, 300), relationship: cleanText(character.relationship, 300) }] : [];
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
    characters, scenes, visualMoments, illustrationHistory,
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
    visualMoments: [], illustrationHistory: [], updatedAt: Date.now(),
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
