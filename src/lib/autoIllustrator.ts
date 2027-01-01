import { DEFAULT_STRIP_TAGS } from '../defaults';
import { buildDirectRawPrompt, pickBestFemaleScene } from './directRawPrompt';
import { resolveDimensions } from './promptBuilder';
import { applyConversion, stripCustomXmlTags } from './textEngine';
import type {
  Book,
  Chapter,
  ChapterMemory,
  CharacterCard,
  CharCaptionItem,
  ImageEndpoint,
  ImageScheme,
  PromptMode,
} from '../types';

import { matchCharactersInText } from './promptBuilder';

export interface AutoEnqueuePayload {
  bookId: string;
  chapterId: string;
  chapterIndex: number;
  chapterTitle: string;
  paragraphIndex: number;
  endpointId: string;
  endpointName: string;
  characterIds: string[];
  positivePrompt: string;
  negativePrompt: string;
  charCaptions?: CharCaptionItem[];
  schemeName: string;
  model: string;
  sampler: string;
  steps: number;
  scale: number;
  width: number;
  height: number;
  noiseSchedule: string;
  rawSelection: string;
  contextSnippet: string;
  promptMode: PromptMode;
  presetName?: string;
  requiresContextualInference?: boolean;
}

function buildLocalAutoPayload(params: {
  book: Book;
  chapter: Chapter;
  paragraphIndex: number;
  rawSelection: string;
  contextSnippet: string;
  matchedChars: CharacterCard[];
  scheme: ImageScheme;
  endpoint: ImageEndpoint;
  defaultPromptMode: PromptMode;
  customFocus?: string;
  requiresContextualInference?: boolean;
  audience?: 'male' | 'female' | 'neutral';
}): AutoEnqueuePayload {
  const {
    book,
    chapter,
    paragraphIndex,
    rawSelection,
    contextSnippet,
    matchedChars,
    scheme,
    endpoint,
    defaultPromptMode,
    customFocus,
    requiresContextualInference = false,
    audience = 'neutral',
  } = params;

  const promptMode: PromptMode = scheme.preferredPromptMode || defaultPromptMode;
  const direct = buildDirectRawPrompt({
    rawText: rawSelection,
    matchedChars,
    scheme,
    promptMode,
    audience,
    userWish: customFocus,
  });
  const dims = resolveDimensions(scheme);

  return {
    bookId: book.id,
    chapterId: chapter.id,
    chapterIndex: chapter.index,
    chapterTitle: chapter.title,
    paragraphIndex,
    endpointId: endpoint.id,
    endpointName: endpoint.name,
    characterIds: direct.matchedChars.map((c) => c.id),
    positivePrompt: direct.positivePrompt,
    negativePrompt: direct.negativePrompt,
    schemeName: scheme.name,
    model: scheme.model,
    sampler: scheme.sampler,
    steps: scheme.steps,
    scale: scheme.scale,
    width: dims.width,
    height: dims.height,
    noiseSchedule: scheme.noiseSchedule,
    rawSelection,
    contextSnippet,
    promptMode,
    presetName: '本地直发（视觉词库）',
    ...(requiresContextualInference ? { requiresContextualInference: true } : {}),
  };
}

/**
 * Pure local zero-LLM paragraph selector for page-turn / next-chapter auto-illustration.
 * Picks the highest-scoring female character scene in the window, or returns null (宁缺毋滥).
 */
export function generateAutoParagraphPayload(params: {
  book: Book;
  chapter: Chapter;
  paragraphIndex: number;
  windowIndices?: number[];
  excludedIndices?: Set<number>;
  scheme: ImageScheme;
  endpoint: ImageEndpoint;
  characters: CharacterCard[];

  defaultPromptMode: PromptMode;
  stripTags?: string;
  customFocus?: string;
  recentTexts?: string[];
  maxSearchChars?: number;
  fallbackToLatestFemaleScene?: boolean;
  audience?: 'male' | 'female' | 'neutral';
}): AutoEnqueuePayload | null {
  const {
    book,
    chapter,
    paragraphIndex,
    windowIndices,
    excludedIndices,
    scheme,
    endpoint,
    characters,

    defaultPromptMode,
    stripTags = DEFAULT_STRIP_TAGS,
    customFocus,
    recentTexts = [],
    maxSearchChars = 2200,
    fallbackToLatestFemaleScene = false,
    audience = 'neutral',
  } = params;

  const cleanPara = (idx: number) =>
    stripCustomXmlTags(
      applyConversion(chapter.paragraphs[idx] || '', book.conversionMode),
      stripTags
    ).trim();

  const resolvedWindow: Array<{ index: number; text: string }> = [];
  if (windowIndices && windowIndices.length > 0) {
    const uniq = Array.from(new Set(windowIndices))
      .filter((i) => i >= 0 && i < chapter.paragraphs.length)
      .sort((a, b) => a - b);
    for (const i of uniq) {
      const t = cleanPara(i);
      if (t) resolvedWindow.push({ index: i, text: t });
    }
  } else {
    const start = Math.max(0, paragraphIndex - 10);
    const end = Math.min(chapter.paragraphs.length - 1, paragraphIndex + 10);
    for (let i = start; i <= end; i += 1) {
      const t = cleanPara(i);
      if (t) resolvedWindow.push({ index: i, text: t });
    }
  }

  const boundedChars = Math.max(1000, Math.min(100000, Math.round(maxSearchChars || 2200)));
  let consumedChars = 0;
  const allowedIndices = new Set<number>();
  for (const item of resolvedWindow) {
    const originalLength = (chapter.paragraphs[item.index] || '').length;
    if (consumedChars >= boundedChars) break;
    allowedIndices.add(item.index);
    consumedChars += originalLength;
  }
  const eligibleForPick = resolvedWindow.filter((item) => allowedIndices.has(item.index) && !excludedIndices?.has(item.index));
  if (eligibleForPick.length === 0) return null;

  const picked = pickBestFemaleScene({
    candidates: eligibleForPick,
    allParagraphs: chapter.paragraphs,
    characters,
    bookId: book.id,
    conversionMode: book.conversionMode,

    stripTags,
    recentTexts,
    fallbackToLatestFemaleScene,
    audience,
  });
  if (!picked) return null;

  const ctxLines: string[] = [];
  for (
    let i = Math.max(0, picked.index - 1);
    i <= Math.min(chapter.paragraphs.length - 1, picked.index + 1);
    i += 1
  ) {
    if (i !== picked.index) {
      const t = cleanPara(i);
      if (t) ctxLines.push(t);
    }
  }

  return buildLocalAutoPayload({
    book,
    chapter,
    paragraphIndex: picked.index,
    rawSelection: picked.text,
    contextSnippet: ctxLines.join('\n').slice(0, 1200),
    matchedChars: picked.matchedChars,
    scheme,
    endpoint,
    defaultPromptMode,
    customFocus,
    requiresContextualInference: Boolean(picked.requiresContextualInference),
    audience,
  });
}

/**
 * Pure local zero-LLM chapter auto-illustrator.
 * Splits eligible paragraphs into equal zones and picks at most 1 female character scene per zone.
 */
export function generateAutoChapterPayloads(params: {
  book: Book;
  chapter: Chapter;
  count: number;
  excludedIndices: Set<number>;
  scheme: ImageScheme;
  endpoint: ImageEndpoint;
  characters: CharacterCard[];

  defaultPromptMode: PromptMode;
  stripTags?: string;
  customFocus?: string;
  maxSearchChars?: number;
  fallbackToLatestFemaleScene?: boolean;
  audience?: 'male' | 'female' | 'neutral';
}): AutoEnqueuePayload[] {
  const {
    book,
    chapter,
    count,
    excludedIndices,
    scheme,
    endpoint,
    characters,

    defaultPromptMode,
    stripTags = DEFAULT_STRIP_TAGS,
    customFocus,
    maxSearchChars = 12000,
    fallbackToLatestFemaleScene = false,
    audience = 'neutral',
  } = params;

  const targetCount = Math.max(1, Math.min(6, Math.round(count)));
  const boundedChars = Math.max(1000, Math.min(100000, Math.round(maxSearchChars || 12000)));
  let scannedChars = 0;
  const cleanedParas = chapter.paragraphs.map((p) => {
    if (scannedChars >= boundedChars) return '';
    scannedChars += p.length;
    return stripCustomXmlTags(
      applyConversion(p, book.conversionMode),
      stripTags
    ).trim();
  });

  const allCandidates: Array<{ index: number; text: string }> = [];
  for (let i = 0; i < cleanedParas.length; i += 1) {
    if (excludedIndices.has(i)) continue;
    const t = cleanedParas[i];
    if (t.length < 16) continue;
    allCandidates.push({ index: i, text: t });
  }
  if (allCandidates.length === 0) return [];

  const effectiveTarget = Math.min(targetCount, allCandidates.length);
  const rawZones: Array<Array<{ index: number; text: string }>> = Array.from(
    { length: effectiveTarget },
    () => []
  );
  for (let pos = 0; pos < allCandidates.length; pos += 1) {
    const zoneIdx = Math.min(
      effectiveTarget - 1,
      Math.floor((pos * effectiveTarget) / allCandidates.length)
    );
    rawZones[zoneIdx].push(allCandidates[pos]);
  }

  const payloads: AutoEnqueuePayload[] = [];
  const pickedRawTexts: string[] = [];
  for (let z = 0; z < effectiveTarget; z += 1) {
    const picked = pickBestFemaleScene({
      candidates: rawZones[z],
      allParagraphs: chapter.paragraphs,
      characters,
      bookId: book.id,
      conversionMode: book.conversionMode,

      stripTags,
      recentTexts: pickedRawTexts,
      fallbackToLatestFemaleScene,
    });
    if (!picked) continue;
    pickedRawTexts.push(picked.text);

    const ctxLines: string[] = [];
    for (
      let i = Math.max(0, picked.index - 1);
      i <= Math.min(cleanedParas.length - 1, picked.index + 1);
      i += 1
    ) {
      if (i !== picked.index && cleanedParas[i]) ctxLines.push(cleanedParas[i]);
    }

    payloads.push(
      buildLocalAutoPayload({
        book,
        chapter,
        paragraphIndex: picked.index,
        rawSelection: picked.text,
        contextSnippet: ctxLines.join('\n').slice(0, 1200),
        matchedChars: picked.matchedChars,
        scheme,
        endpoint,
        defaultPromptMode,
        customFocus,
        requiresContextualInference: Boolean(picked.requiresContextualInference),
        audience,
      })
    );
  }

  payloads.sort((a, b) => a.paragraphIndex - b.paragraphIndex);
  return payloads;
}

export function renderOutfitTimelineAt(
  memory: ChapterMemory | undefined,
  paragraphIndex: number,
  matchedCharacters: CharacterCard[],
  previousMemories: ChapterMemory[] = [],
  currentChapter?: { bookId: string; chapterIndex: number; chapterTitle?: string }
): string {
  const normalize = (value: string) => value.toLocaleLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');
  const names = new Set(matchedCharacters.flatMap((card) => [card.name, ...card.aliases]).map(normalize).filter(Boolean));
  if (!names.size) return '';
  const matchesCharacter = (name: string) => {
    const itemName = normalize(name);
    return [...names].some((candidate) => candidate === itemName || (candidate.length >= 2 && itemName.length >= 2 && (candidate.includes(itemName) || itemName.includes(candidate))));
  };
  const latest = new Map<string, { characterName: string; outfit: string; change: string; chapterTitle: string; paragraphIndex: number; current: boolean }>();
  // Carry forward the latest confirmed state from up to five earlier chapters.
  const prior = previousMemories
    .filter((item) => item.bookId === (currentChapter?.bookId || memory?.bookId) && item.chapterIndex < (currentChapter?.chapterIndex ?? memory?.chapterIndex ?? Number.MAX_SAFE_INTEGER) && item.status === 'ready')
    .sort((a, b) => b.chapterIndex - a.chapterIndex)
    .slice(0, 5);
  for (const chapterMemory of prior) {
    for (const item of [...(chapterMemory.outfitTimeline || [])].sort((a, b) => b.paragraphIndex - a.paragraphIndex)) {
      if (!matchesCharacter(item.characterName)) continue;
      const key = normalize(item.characterName);
      if (!latest.has(key)) latest.set(key, { ...item, chapterTitle: chapterMemory.chapterTitle, current: false });
    }
  }
  // Current chapter always overrides carried state, but never looks beyond the target paragraph.
  for (const item of [...(memory?.outfitTimeline || [])].filter((entry) => entry.paragraphIndex <= paragraphIndex).sort((a, b) => a.paragraphIndex - b.paragraphIndex)) {
    if (!matchesCharacter(item.characterName)) continue;
    latest.set(normalize(item.characterName), { ...item, chapterTitle: memory?.chapterTitle || '本章', current: true });
  }
  if (!latest.size) return '';
  return '【跨章节服装连续性；仅适用于对应角色】\n' +
    [...latest.values()].map((item) => item.characterName + '：' + item.outfit + (item.change ? '；状态变化：' + item.change : '') + (item.current ? '（本章截至当前段落）' : '（承接前章：' + item.chapterTitle + '）')).join('\n') +
    '\n正文当前明确描述优先；前章状态仅作为当前尚未出现新变化时的连续性基准，不得覆盖正文明确换装。';
}

function attachOutfitTimeline<T extends AutoEnqueuePayload>(payload: T | null, memory: ChapterMemory | undefined, characters: CharacterCard[], previousMemories: ChapterMemory[] = []): T | null {
  if (!payload) return null;
  const matched = characters.filter((card) => payload.characterIds.includes(card.id));
  const timelineContext = renderOutfitTimelineAt(memory, payload.paragraphIndex, matched, previousMemories, { bookId: payload.bookId, chapterIndex: payload.chapterIndex, chapterTitle: payload.chapterTitle });
  if (!timelineContext) return payload;
  return { ...payload, contextSnippet: [payload.contextSnippet, timelineContext].filter(Boolean).join('\n\n').slice(0, 3800) };
}

export function generateAutoChapterPayloadsWithMemory(params: {
  mode: 'visual' | 'ai' | 'hybrid';
  memory?: ChapterMemory;
  previousMemories?: ChapterMemory[];
  book: Book;
  chapter: Chapter;
  count: number;
  excludedIndices: Set<number>;
  scheme: ImageScheme;
  endpoint: ImageEndpoint;
  characters: CharacterCard[];

  defaultPromptMode: PromptMode;
  stripTags?: string;
  customFocus?: string;
  maxSearchChars?: number;
  fallbackToLatestFemaleScene?: boolean;
  audience?: 'male' | 'female' | 'neutral';
}): AutoEnqueuePayload[] {
  const { mode, memory, count } = params;
  const targetCue = params.audience === 'neutral' ? null : params.audience === 'female' ? /他|男孩|少年|男人|男子|男修|男弟子|丈夫|父亲|哥哥|弟弟|师兄|师弟/ : /她|女孩|少女|女人|女子|姑娘|女修|女弟子|女仆|妻子|母亲|姐姐|妹妹|夫人|公主|仙子|学姐|学妹|师姐|师妹/;
  const rankMoment = (item: { paragraphIndex: number }) => {
    if (!targetCue) return 0;
    const text = params.chapter.paragraphs[item.paragraphIndex] || '';
    return targetCue?.test(text) ? 2 : 0;
  };
  const targetCount = Math.max(1, Math.min(6, Math.round(count)));
  if (mode === 'visual' || !memory || memory.status !== 'ready' || memory.visualMoments.length === 0) {
    return generateAutoChapterPayloads(params).map((payload) => attachOutfitTimeline(payload, memory, params.characters, params.previousMemories)!).filter(Boolean);
  }
  const maxChars = Math.max(1000, Math.min(100000, Math.round(params.maxSearchChars || 12000)));
  let consumed = 0;
  const allowed = new Set<number>();
  params.chapter.paragraphs.forEach((paragraph, index) => {
    if (consumed >= maxChars) return;
    allowed.add(index);
    consumed += paragraph.length;
  });
  const moments = memory.visualMoments
    .filter((item) => item.paragraphIndex >= 0 && item.paragraphIndex < params.chapter.paragraphs.length)
    .filter((item) => allowed.has(item.paragraphIndex) && !params.excludedIndices.has(item.paragraphIndex))
    .filter((item) => (params.chapter.paragraphs[item.paragraphIndex] || '').trim().length >= 16)
    .filter((item) => !params.chapter.paragraphs[item.paragraphIndex].match(/^第[一二三四五六七八九十百千万零\d]+[章节卷回]/))
    .filter((item, index, all) => all.findIndex((candidate) => candidate.paragraphIndex === item.paragraphIndex) === index)
    .sort((a, b) => rankMoment(b) - rankMoment(a));
  if (moments.length === 0) return generateAutoChapterPayloads(params);
  const buildMemoryPayload = (moment: typeof moments[number]): AutoEnqueuePayload => {
    const index = moment.paragraphIndex;
    const raw = stripCustomXmlTags(
      applyConversion(params.chapter.paragraphs[index] || '', params.book.conversionMode),
      params.stripTags || DEFAULT_STRIP_TAGS
    ).trim();
    const context = [index > 0 ? params.chapter.paragraphs[index - 1] : '', index + 1 < params.chapter.paragraphs.length ? params.chapter.paragraphs[index + 1] : '']
      .map((value) => stripCustomXmlTags(applyConversion(value, params.book.conversionMode), params.stripTags || DEFAULT_STRIP_TAGS).trim())
      .filter(Boolean).join('\n').slice(0, 1200);
    const matched = matchCharactersInText(raw, params.characters, params.book.id);
    const timelineContext = renderOutfitTimelineAt(memory, index, matched, params.previousMemories, { bookId: params.book.id, chapterIndex: params.chapter.index, chapterTitle: params.chapter.title });
    return buildLocalAutoPayload({
      book: params.book, chapter: params.chapter, paragraphIndex: index,
      rawSelection: raw, contextSnippet: [context, timelineContext].filter(Boolean).join('\n\n').slice(0, 3800), matchedChars: matched,
      scheme: params.scheme, endpoint: params.endpoint,
      defaultPromptMode: params.defaultPromptMode, customFocus: params.customFocus, audience: params.audience,
    });
  };
  if (mode === 'ai') {
    const chosen = moments.slice(0, targetCount);
    return chosen.map(buildMemoryPayload).sort((a, b) => a.paragraphIndex - b.paragraphIndex);
  }
  // Hybrid: the lexicon supplies eligible candidates; chapter memory ranks those candidates.
  const visualCandidates = generateAutoChapterPayloads({ ...params, count: Math.min(6, targetCount * 2) });
  const aiRank = new Map(moments.map((item, index) => [item.paragraphIndex, index]));
  const ranked = visualCandidates
    .map((payload) => ({ payload, rank: aiRank.get(payload.paragraphIndex) }))
    .sort((a, b) => {
      if (a.rank === undefined && b.rank === undefined) return a.payload.paragraphIndex - b.payload.paragraphIndex;
      if (a.rank === undefined) return 1;
      if (b.rank === undefined) return -1;
      return a.rank - b.rank;
    });
  return ranked.slice(0, targetCount).map((item) => attachOutfitTimeline(item.payload, memory, params.characters, params.previousMemories)!).filter(Boolean).sort((a, b) => a.paragraphIndex - b.paragraphIndex);
}

/**
 * Enforce minimum paragraph distance across selected payloads and existing
 * illustrated / queued paragraphs. A value of 0 preserves legacy behavior.
 */
export function filterAutoPayloadsByMinGap<T extends { paragraphIndex: number }>(
  payloads: T[], excludedIndices: Set<number>, minGap = 0
): T[] {
  const gap = Math.max(0, Math.min(10000, Math.round(minGap || 0)));
  if (gap <= 0) return [...payloads].sort((a, b) => a.paragraphIndex - b.paragraphIndex);
  const occupied = new Set(excludedIndices);
  const result: T[] = [];
  for (const payload of [...payloads].sort((a, b) => a.paragraphIndex - b.paragraphIndex)) {
    let tooClose = false;
    for (let index = Math.max(0, payload.paragraphIndex - gap + 1); index < payload.paragraphIndex + gap; index += 1) {
      if (occupied.has(index)) { tooClose = true; break; }
    }
    if (tooClose) continue;
    result.push(payload);
    occupied.add(payload.paragraphIndex);
  }
  return result;
}

export function generateAutoParagraphPayloadWithMemory(params: {
  mode: 'visual' | 'ai' | 'hybrid';
  memory?: ChapterMemory;
  previousMemories?: ChapterMemory[];
  currentChapter?: { id: string; chapterIndex: number; title?: string };
  book: Book;
  chapter: Chapter;
  paragraphIndex: number;
  windowIndices?: number[];
  excludedIndices?: Set<number>;
  scheme: ImageScheme;
  endpoint: ImageEndpoint;
  characters: CharacterCard[];

  defaultPromptMode: PromptMode;
  stripTags?: string;
  customFocus?: string;
  recentTexts?: string[];
  maxSearchChars?: number;
  fallbackToLatestFemaleScene?: boolean;
  audience?: 'male' | 'female' | 'neutral';
}): AutoEnqueuePayload | null {
  const { mode, memory } = params;
  const targetCue = params.audience === 'neutral' ? null : params.audience === 'female' ? /他|男孩|少年|男人|男子|男修|男弟子|丈夫|父亲|哥哥|弟弟|师兄|师弟/ : /她|女孩|少女|女人|女子|姑娘|女修|女弟子|女仆|妻子|母亲|姐姐|妹妹|夫人|公主|仙子|学姐|学妹|师姐|师妹/;
  const rankMoment = (item: { paragraphIndex: number }) => targetCue && targetCue.test(params.chapter.paragraphs[item.paragraphIndex] || '') ? 2 : 0;
  if (mode === 'visual' || !memory || memory.status !== 'ready' || memory.visualMoments.length === 0) {
    return attachOutfitTimeline(generateAutoParagraphPayload(params), memory, params.characters, params.previousMemories);
  }
  if (mode === 'hybrid') {
    // Rank only moments inside the active page window and its own character budget.
    const window = new Set(params.windowIndices || []);
    const scanIndices = window.size > 0
      ? Array.from(window).sort((a, b) => a - b)
      : params.chapter.paragraphs.map((_, index) => index);
    const maxChars = Math.max(1000, Math.min(100000, Math.round(params.maxSearchChars || 2200)));
    let consumed = 0;
    const allowed = new Set<number>();
    for (const index of scanIndices) {
      if (index < 0 || index >= params.chapter.paragraphs.length || consumed >= maxChars) continue;
      allowed.add(index);
      consumed += (params.chapter.paragraphs[index] || '').length;
    }
    const candidates = memory.visualMoments
      .filter((item) => allowed.has(item.paragraphIndex))
      .filter((item) => !params.excludedIndices?.has(item.paragraphIndex))
      .sort((a, b) => rankMoment(b) - rankMoment(a) || a.paragraphIndex - b.paragraphIndex);
    for (const item of candidates) {
      const candidate = generateAutoParagraphPayload({ ...params, windowIndices: [item.paragraphIndex] });
      if (candidate) return attachOutfitTimeline(candidate, memory, params.characters, params.previousMemories);
    }
    return attachOutfitTimeline(generateAutoParagraphPayload(params), memory, params.characters);
  }
  const window = new Set(params.windowIndices || []);
  const maxChars = Math.max(1000, Math.min(100000, Math.round(params.maxSearchChars || 2200)));
  const scanIndices = window.size > 0
    ? Array.from(window).sort((a, b) => a - b)
    : params.chapter.paragraphs.map((_, index) => index);
  let consumed = 0;
  const allowed = new Set<number>();
  for (const index of scanIndices) {
    if (index < 0 || index >= params.chapter.paragraphs.length || consumed >= maxChars) continue;
    allowed.add(index);
    consumed += (params.chapter.paragraphs[index] || '').length;
  }
  const candidates = memory.visualMoments
    .filter((item) => allowed.has(item.paragraphIndex))
    .filter((item) => !params.excludedIndices?.has(item.paragraphIndex))
    .sort((a, b) => rankMoment(b) - rankMoment(a) || a.paragraphIndex - b.paragraphIndex);
  const moment = candidates[0];
  if (!moment) return attachOutfitTimeline(generateAutoParagraphPayload(params), memory, params.characters);
  const index = moment.paragraphIndex;
  const raw = stripCustomXmlTags(applyConversion(params.chapter.paragraphs[index] || '', params.book.conversionMode), params.stripTags || DEFAULT_STRIP_TAGS).trim();
  const context = [index > 0 ? params.chapter.paragraphs[index - 1] : '', index + 1 < params.chapter.paragraphs.length ? params.chapter.paragraphs[index + 1] : '']
    .map((value) => stripCustomXmlTags(applyConversion(value, params.book.conversionMode), params.stripTags || DEFAULT_STRIP_TAGS).trim())
    .filter(Boolean).join('\n').slice(0, 1200);
  return buildLocalAutoPayload({
    book: params.book, chapter: params.chapter, paragraphIndex: index,
    rawSelection: raw, contextSnippet: [context, renderOutfitTimelineAt(memory, index, matchCharactersInText(raw, params.characters, params.book.id), params.previousMemories, { bookId: params.book.id, chapterIndex: params.chapter.index, chapterTitle: params.chapter.title })].filter(Boolean).join('\n\n').slice(0, 3800),
    matchedChars: matchCharactersInText(raw, params.characters, params.book.id),
    scheme: params.scheme, endpoint: params.endpoint,
    defaultPromptMode: params.defaultPromptMode, customFocus: params.customFocus, audience: params.audience,
  });
}

