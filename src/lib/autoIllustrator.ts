import { DEFAULT_STRIP_TAGS } from '../defaults';
import { buildDirectRawPrompt, pickBestFemaleScene } from './directRawPrompt';
import { resolveDimensions } from './promptBuilder';
import { stripCustomXmlTags, transformNovelText } from './textEngine';
import type {
  Book,
  Chapter,
  CharacterCard,
  CharCaptionItem,
  ImageEndpoint,
  ImageScheme,
  PromptMode,
  ReplaceRule,
} from '../types';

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
  } = params;

  const promptMode: PromptMode = scheme.preferredPromptMode || defaultPromptMode;
  const direct = buildDirectRawPrompt({
    rawText: rawSelection,
    matchedChars,
    scheme,
    promptMode,
    femaleFocus: true,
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
  replaceRules: ReplaceRule[];
  defaultPromptMode: PromptMode;
  stripTags?: string;
  customFocus?: string;
  recentTexts?: string[];
  maxSearchChars?: number;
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
    replaceRules,
    defaultPromptMode,
    stripTags = DEFAULT_STRIP_TAGS,
    customFocus,
    recentTexts = [],
    maxSearchChars = 12000,
  } = params;

  const cleanPara = (idx: number) =>
    stripCustomXmlTags(
      transformNovelText(chapter.paragraphs[idx] || '', replaceRules, book.conversionMode, book.id, true),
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

  const boundedChars = Math.max(1000, Math.min(100000, Math.round(maxSearchChars || 12000)));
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
    replaceRules,
    stripTags,
    recentTexts,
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
  replaceRules: ReplaceRule[];
  defaultPromptMode: PromptMode;
  stripTags?: string;
  customFocus?: string;
  maxSearchChars?: number;
}): AutoEnqueuePayload[] {
  const {
    book,
    chapter,
    count,
    excludedIndices,
    scheme,
    endpoint,
    characters,
    replaceRules,
    defaultPromptMode,
    stripTags = DEFAULT_STRIP_TAGS,
    customFocus,
    maxSearchChars = 12000,
  } = params;

  const targetCount = Math.max(1, Math.min(6, Math.round(count)));
  const boundedChars = Math.max(1000, Math.min(100000, Math.round(maxSearchChars || 12000)));
  let scannedChars = 0;
  const cleanedParas = chapter.paragraphs.map((p) => {
    if (scannedChars >= boundedChars) return '';
    scannedChars += p.length;
    return stripCustomXmlTags(
      transformNovelText(p, replaceRules, book.conversionMode, book.id, true),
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
      replaceRules,
      stripTags,
      recentTexts: pickedRawTexts,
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
      })
    );
  }

  payloads.sort((a, b) => a.paragraphIndex - b.paragraphIndex);
  return payloads;
}
