import {
  buildCharacterSyncInstruction,
  parseCharacterUpdatesFromRaw,
  type ExtractedCharacterDraft,
} from './characterExtractor';
import {
  combineFullPrompt,
  compilePresetMessages,
  matchCharactersInText,
  parseLlmPromptOutput,
  resolveDimensions,
  type CompiledMessage,
} from './promptBuilder';
import { transformNovelText } from './textEngine';
import type {
  AspectPreset,
  AutoSceneFocus,
  Book,
  Chapter,
  CharacterCard,
  ImageEndpoint,
  ImageScheme,
  OpenAiConfig,
  PromptMode,
  PromptPreset,
  ReplaceRule,
} from '../types';

export const SCENE_FOCUS_OPTIONS: Array<{
  id: AutoSceneFocus;
  label: string;
  desc: string;
  instruction: string;
}> = [
  {
    id: 'female',
    label: '女性角色为主体',
    desc: '优先挑选有女性角色出场、描写外貌服饰或神态动作的画面',
    instruction:
      '优先挑选有女性角色（少女、女主、女配等）出场，且包含外貌、发色、服饰、神态、动作或环境互动的极具画面感段落；确保最终提示词以女性角色为视觉主体。',
  },
  {
    id: 'highlight',
    label: '剧情高潮优先',
    desc: '挑选情绪转折、动作冲突或核心互动场景',
    instruction:
      '优先挑选本章最具戏剧张力、情绪转折、关键对话互动或动作冲突的核心剧情画面。',
  },
  {
    id: 'scenery',
    label: '场景氛围优先',
    desc: '优先挑选光影、建筑、自然环境与意境描写',
    instruction:
      '优先挑选光线、天气、建筑、街景或氛围感极强的环境描写段落，构建电影感宽幅或景深画面。',
  },
  {
    id: 'balanced',
    label: '均衡自动挑选',
    desc: '综合画面感、角色表现与氛围自动选择',
    instruction: '综合考虑视觉表现力、角色塑造与场景氛围，挑选本章最适合配成轻小说插画的画面。',
  },
];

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

function getFocusInstruction(focus: AutoSceneFocus, customFocus?: string): string {
  const base =
    SCENE_FOCUS_OPTIONS.find((item) => item.id === focus)?.instruction ||
    SCENE_FOCUS_OPTIONS[0].instruction;
  const custom = (customFocus || '').trim();
  return custom ? `${base}\n额外偏好：${custom}` : base;
}

function pickFallbackParagraphIndex(
  paragraphs: string[],
  excludedIndices: Set<number>,
  focus: AutoSceneFocus
): number | null {
  const femaleHintRe = /她|少女|女孩|女子|姑娘|小姐|女士|女人|公主|学姐|学妹|母亲|姐姐|妹妹|裙|发辫|长发|眼眸|眉眼/;
  let bestIdx: number | null = null;
  let bestScore = -1;

  for (let i = 0; i < paragraphs.length; i += 1) {
    if (excludedIndices.has(i)) continue;
    const text = paragraphs[i].trim();
    if (text.length < 28) continue;
    let score = Math.min(text.length, 240);
    if (focus === 'female' && femaleHintRe.test(text)) {
      score += 300;
    }
    if (text.includes('“') || text.includes('"')) {
      score += 15;
    }
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }
  return bestIdx;
}

function parseChapterPicks(
  raw: string,
  validIndices: Set<number>,
  maxCount: number
): Array<{ index: number; positive: string; negative: string; aspect?: AspectPreset }> {
  let text = raw.trim();
  text = text.replace(/<thinking>[\s\S]*?<\/thinking>/gi, '').trim();
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  const candidate = fence ? fence[1].trim() : text;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end <= start) return [];

  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1)) as {
      picks?: Array<{
        index?: unknown;
        paragraphIndex?: unknown;
        positive?: unknown;
        prompt?: unknown;
        negative?: unknown;
        aspect?: unknown;
      }>;
    };
    if (!Array.isArray(parsed.picks)) return [];
    const seen = new Set<number>();
    const results: Array<{ index: number; positive: string; negative: string; aspect?: AspectPreset }> = [];

    for (const item of parsed.picks) {
      const idx =
        typeof item.index === 'number'
          ? Math.floor(item.index)
          : typeof item.paragraphIndex === 'number'
            ? Math.floor(item.paragraphIndex)
            : Number(item.index ?? item.paragraphIndex);
      if (!Number.isFinite(idx) || !validIndices.has(idx) || seen.has(idx)) continue;
      const positive =
        typeof item.positive === 'string'
          ? item.positive.trim()
          : typeof item.prompt === 'string'
            ? item.prompt.trim()
            : '';
      if (!positive) continue;
      const negative = typeof item.negative === 'string' ? item.negative.trim() : '';
      const aspectRaw = typeof item.aspect === 'string' ? item.aspect.toLowerCase() : '';
      const aspect: AspectPreset | undefined =
        aspectRaw === 'portrait' || aspectRaw === 'landscape' || aspectRaw === 'square'
          ? aspectRaw
          : undefined;
      seen.add(idx);
      results.push({ index: idx, positive, negative, aspect });
      if (results.length >= maxCount) break;
    }
    return results;
  } catch {
    return [];
  }
}

async function callOpenAiProxy(
  openaiConfig: OpenAiConfig,
  messages: CompiledMessage[]
): Promise<string> {
  const res = await fetch('/api/proxy/openai', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      baseUrl: openaiConfig.baseUrl,
      apiKey: openaiConfig.apiKey,
      model: openaiConfig.model,
      messages,
      temperature: openaiConfig.temperature,
      maxTokens: Math.max(openaiConfig.maxTokens || 1200, 1200),
    }),
  });
  const data = (await res.json()) as { content?: string; error?: string };
  if (!res.ok) {
    throw new Error(data.error || `提炼提示词失败 (${res.status})`);
  }
  return data.content || '';
}

export async function generateAutoParagraphPayload(params: {
  book: Book;
  chapter: Chapter;
  paragraphIndex: number;
  openaiConfig: OpenAiConfig;
  preset: PromptPreset;
  scheme: ImageScheme;
  endpoint: ImageEndpoint;
  characters: CharacterCard[];
  replaceRules: ReplaceRule[];
  focus: AutoSceneFocus;
  customFocus?: string;
  onCharacterUpdates?: (bookId: string, drafts: ExtractedCharacterDraft[]) => string[];
}): Promise<AutoEnqueuePayload> {
  const {
    book,
    chapter,
    paragraphIndex,
    openaiConfig,
    preset,
    scheme,
    endpoint,
    characters,
    replaceRules,
    focus,
    customFocus,
    onCharacterUpdates,
  } = params;

  const rawSelection = transformNovelText(
    chapter.paragraphs[paragraphIndex] || '',
    replaceRules,
    book.conversionMode,
    book.id,
    true
  );

  const start = Math.max(0, paragraphIndex - openaiConfig.contextBefore);
  const end = Math.min(chapter.paragraphs.length - 1, paragraphIndex + openaiConfig.contextAfter);
  const ctxLines: string[] = [];
  for (let i = start; i <= end; i += 1) {
    if (i === paragraphIndex) continue;
    const t = transformNovelText(chapter.paragraphs[i], replaceRules, book.conversionMode, book.id, true);
    if (t) ctxLines.push(t);
  }
  const contextSnippet = ctxLines.join('\n');

  const matchedChars = matchCharactersInText(`${rawSelection}\n${contextSnippet}`, characters, book.id);
  const promptMode: PromptMode = scheme.preferredPromptMode || openaiConfig.promptMode;
  const compiled = compilePresetMessages({
    preset,
    promptMode,
    selection: rawSelection,
    context: contextSnippet,
    matchedCharacters: matchedChars,
    scheme,
  });

  const scopedChars = characters.filter((c) => !c.bookId || c.bookId === book.id);
  const focusNote = getFocusInstruction(focus, customFocus);
  compiled.push({
    role: 'system',
    content: `自动配图画面偏好：${focusNote}`,
  });
  compiled.push({
    role: 'system',
    content: buildCharacterSyncInstruction(scopedChars, promptMode),
  });

  const content = await callOpenAiProxy(openaiConfig, compiled);
  const parsed = parseLlmPromptOutput(content);
  if (!parsed.positive) {
    throw new Error('未能提炼出有效的正面提示词');
  }

  const charDrafts = parseCharacterUpdatesFromRaw(content, scopedChars);
  const syncedCharIds =
    charDrafts.length > 0 && onCharacterUpdates ? onCharacterUpdates(book.id, charDrafts) : [];
  const finalCharIds = Array.from(
    new Set([...matchedChars.map((c) => c.id), ...syncedCharIds])
  );

  const finalPositive = combineFullPrompt(parsed.positive, scheme);
  const finalNegative = [scheme.negativePrompt, parsed.negative]
    .map((s) => s.trim())
    .filter(Boolean)
    .join(', ');
  const dims = resolveDimensions(scheme, parsed.aspect);

  return {
    bookId: book.id,
    chapterId: chapter.id,
    chapterIndex: chapter.index,
    chapterTitle: chapter.title,
    paragraphIndex,
    endpointId: endpoint.id,
    endpointName: endpoint.name,
    characterIds: finalCharIds,
    positivePrompt: finalPositive,
    negativePrompt: finalNegative,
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
    presetName: preset.name,
  };
}

export async function generateAutoChapterPayloads(params: {
  book: Book;
  chapter: Chapter;
  count: number;
  excludedIndices: Set<number>;
  openaiConfig: OpenAiConfig;
  preset: PromptPreset;
  scheme: ImageScheme;
  endpoint: ImageEndpoint;
  characters: CharacterCard[];
  replaceRules: ReplaceRule[];
  focus: AutoSceneFocus;
  customFocus?: string;
  onCharacterUpdates?: (bookId: string, drafts: ExtractedCharacterDraft[]) => string[];
}): Promise<AutoEnqueuePayload[]> {
  const {
    book,
    chapter,
    count,
    excludedIndices,
    openaiConfig,
    preset,
    scheme,
    endpoint,
    characters,
    replaceRules,
    focus,
    customFocus,
    onCharacterUpdates,
  } = params;

  const targetCount = Math.max(1, Math.min(3, Math.round(count)));
  const cleanedParas = chapter.paragraphs.map((p) =>
    transformNovelText(p, replaceRules, book.conversionMode, book.id, true).trim()
  );

  const candidates: Array<{ index: number; text: string }> = [];
  let totalLen = 0;
  for (let i = 0; i < cleanedParas.length; i += 1) {
    if (excludedIndices.has(i)) continue;
    const t = cleanedParas[i];
    if (t.length < 18) continue;
    if (totalLen + t.length > 5600 && candidates.length >= 6) break;
    candidates.push({ index: i, text: t });
    totalLen += t.length;
  }

  if (candidates.length === 0) return [];

  const validIndices = new Set(candidates.map((c) => c.index));
  const promptMode: PromptMode = scheme.preferredPromptMode || openaiConfig.promptMode;
  const availableChars = characters.filter((c) => !c.bookId || c.bookId === book.id);
  const charsText =
    availableChars.length > 0
      ? availableChars.map((c) => `- ${c.name}（别名：${c.aliases.join('/') || '无'}）：${c.appearanceTags}`).join('\n')
      : '（暂无预设角色卡，请根据正文描写提取外观）';

  const styleHint = [scheme.name, scheme.prefixPrompt, scheme.suffixPrompt].filter(Boolean).join(' | ');
  const focusNote = getFocusInstruction(focus, customFocus);

  const numberedChapter = candidates.map((c) => `[P${c.index}] ${c.text}`).join('\n');
  const formatInstruction =
    promptMode === 'tags'
      ? '正面提示词使用英文 Danbooru 标签串（逗号分隔），涵盖人数主体、角色外观、动作表情、服装、场景、光影与镜头景别。'
      : '正面提示词使用精炼英文自然语言段落描写，按主体与动作、外貌服饰、环境光线、镜头氛围组织。';

  const messages: CompiledMessage[] = [
    {
      role: 'system',
      content: `你是轻小说视觉导演。请从下方带编号的章节段落中，选出最适合配图的 ${targetCount} 个段落，并直接为每个段落生成英文绘图提示词。\n剧情/画面偏好：${focusNote}\n输出规范：${formatInstruction}\n${buildCharacterSyncInstruction(availableChars, promptMode)}\n请严格返回如下 JSON，不要附带额外解释：\n{\n  "picks": [\n    { "index": 段落编号整数, "positive": "正面提示词", "negative": "可选负面词", "aspect": "portrait 或 landscape 或 square" }\n  ],\n  "characters": [\n    { "name": "新增或外貌有变化的角色全名", "aliases": ["简称"], "appearanceTags": "最新完整英文外貌", "note": "简短中文说明" }\n  ]\n}`,
    },
    {
      role: 'user',
      content: [
        `【小说章节】${chapter.title}`,
        `【画风参考】${styleHint || '轻小说插画'}`,
        `【角色外观档案】\n${charsText}`,
        `【候选段落】\n${numberedChapter}`,
      ].join('\n\n'),
    },
  ];

  const rawOutput = await callOpenAiProxy(openaiConfig, messages);
  const charDrafts = parseCharacterUpdatesFromRaw(rawOutput, availableChars);
  const syncedCharIds =
    charDrafts.length > 0 && onCharacterUpdates ? onCharacterUpdates(book.id, charDrafts) : [];
  const picks = parseChapterPicks(rawOutput, validIndices, targetCount);

  if (picks.length > 0) {
    return picks.map((pick) => {
      const rawSelection = cleanedParas[pick.index] || '';
      const ctxLines: string[] = [];
      for (
        let i = Math.max(0, pick.index - 1);
        i <= Math.min(cleanedParas.length - 1, pick.index + 1);
        i += 1
      ) {
        if (i !== pick.index && cleanedParas[i]) ctxLines.push(cleanedParas[i]);
      }
      const contextSnippet = ctxLines.join('\n');
      const matched = matchCharactersInText(`${rawSelection}\n${contextSnippet}`, characters, book.id);
      const finalCharIds = Array.from(
        new Set([...matched.map((c) => c.id), ...syncedCharIds])
      );
      const dims = resolveDimensions(scheme, pick.aspect);

      return {
        bookId: book.id,
        chapterId: chapter.id,
        chapterIndex: chapter.index,
        chapterTitle: chapter.title,
        paragraphIndex: pick.index,
        endpointId: endpoint.id,
        endpointName: endpoint.name,
        characterIds: finalCharIds,
        positivePrompt: combineFullPrompt(pick.positive, scheme),
        negativePrompt: [scheme.negativePrompt, pick.negative].map((s) => s.trim()).filter(Boolean).join(', '),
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
        presetName: preset.name,
      };
    });
  }

  // Fallback if LLM didn't return structured JSON picks
  const fallbackIdx = pickFallbackParagraphIndex(cleanedParas, excludedIndices, focus);
  if (fallbackIdx === null) return [];
  const single = await generateAutoParagraphPayload({
    book,
    chapter,
    paragraphIndex: fallbackIdx,
    openaiConfig,
    preset,
    scheme,
    endpoint,
    characters,
    replaceRules,
    focus,
    customFocus,
    onCharacterUpdates,
  });
  return [single];
}
