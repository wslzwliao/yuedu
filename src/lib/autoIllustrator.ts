import {
  buildCharacterSyncInstruction,
  parseCharacterUpdatesFromRaw,
  type ExtractedCharacterDraft,
} from './characterExtractor';
import {
  buildCharCaptionsInstruction,
  combineFullPrompt,
  compilePresetMessages,
  compilePresetPrefixMessages,
  detectInvalidPrompt,
  extractCharCaptionsFromRaw,
  matchCharactersInText,
  parseLlmPromptOutput,
  resolveDimensions,
  type CompiledMessage,
} from './promptBuilder';
import { DEFAULT_MAX_CHAPTER_CHARS, DEFAULT_STRIP_TAGS } from '../defaults';
import { applyOutputReplaceRules, stripCustomXmlTags, transformNovelText } from './textEngine';
import { prepareReaderPromptMessages } from './auditFilterReaderAdapter';
import { createRunRecord, finishRunRecord, loadRunHistory, saveRunHistory } from './runHistory';
import type {
  AspectPreset,
  AutoSceneFocus,
  Book,
  Chapter,
  CharacterCard,
  CharCaptionItem,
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

function getFocusInstruction(focus: AutoSceneFocus, customFocus?: string): string {
  const base =
    SCENE_FOCUS_OPTIONS.find((item) => item.id === focus)?.instruction ||
    SCENE_FOCUS_OPTIONS[0].instruction;
  const custom = (customFocus || '').trim();
  return custom ? `${base}\n额外偏好：${custom}` : base;
}

function pickFallbackFromCandidates(
  candidates: Array<{ index: number; text: string }>,
  focus: AutoSceneFocus
): number | null {
  const femaleHintRe = /她|少女|女孩|女子|姑娘|小姐|女士|女人|公主|学姐|学妹|母亲|姐姐|妹妹|裙|发辫|长发|眼眸|眉眼/;
  let bestIdx: number | null = null;
  let bestScore = -1;

  for (const item of candidates) {
    const text = item.text.trim();
    if (!text) continue;
    let score = Math.min(text.length, 240);
    if (focus === 'female' && femaleHintRe.test(text)) {
      score += 300;
    }
    if (text.includes('“') || text.includes('"')) {
      score += 15;
    }
    if (score > bestScore) {
      bestScore = score;
      bestIdx = item.index;
    }
  }
  return bestIdx;
}

function clampMaxChapterChars(raw?: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return DEFAULT_MAX_CHAPTER_CHARS;
  return Math.min(40000, Math.max(2000, Math.round(n)));
}

function subsampleZoneCandidates(
  zoneItems: Array<{ index: number; text: string }>,
  budgetChars: number
): Array<{ index: number; text: string }> {
  if (zoneItems.length === 0 || budgetChars <= 0) return [];
  const maxSinglePara = Math.max(120, Math.min(360, budgetChars));
  const clipText = (text: string) =>
    text.length > maxSinglePara ? `${text.slice(0, maxSinglePara)}…` : text;

  const clippedAll = zoneItems.map((item) => ({
    index: item.index,
    text: clipText(item.text),
  }));
  const total = clippedAll.reduce((sum, item) => sum + item.text.length, 0);
  if (total <= budgetChars) {
    return clippedAll;
  }

  const picked: Array<{ index: number; text: string }> = [];
  let used = 0;
  const avgLen = Math.max(80, Math.round(total / clippedAll.length));
  const targetKeep = Math.max(1, Math.min(clippedAll.length, Math.floor(budgetChars / avgLen)));
  for (let i = 0; i < targetKeep; i += 1) {
    const pos =
      targetKeep === 1
        ? 0
        : Math.min(clippedAll.length - 1, Math.round((i * (clippedAll.length - 1)) / (targetKeep - 1)));
    const item = clippedAll[pos];
    if (picked.some((p) => p.index === item.index)) continue;
    if (picked.length >= 1 && used + item.text.length > budgetChars) break;
    picked.push(item);
    used += item.text.length;
  }
  return picked.length > 0 ? picked : [clippedAll[0]];
}

function parseChapterPicks(
  raw: string,
  validIndices: Set<number>,
  maxCount: number,
  customStripTags: string | undefined = DEFAULT_STRIP_TAGS
): Array<{
  index: number;
  positive: string;
  negative: string;
  aspect?: AspectPreset;
  charCaptions?: CharCaptionItem[];
}> {
  let text = raw.trim();
  text = text.replace(/<thinking>[\s\S]*?<\/thinking>/gi, '').trim();
  if (text.includes('<thinking>') && !text.includes('</thinking>')) {
    text = text.slice(0, text.indexOf('<thinking>')).trim();
  }
  text = stripCustomXmlTags(text, customStripTags, { stripUnclosed: true });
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
        charCaptions?: unknown;
        char_captions?: unknown;
      }>;
    };
    if (!Array.isArray(parsed.picks)) return [];
    const seen = new Set<number>();
    const results: Array<{
      index: number;
      positive: string;
      negative: string;
      aspect?: AspectPreset;
      charCaptions?: CharCaptionItem[];
    }> = [];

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
      if (!positive || detectInvalidPrompt(positive)) continue;
      const negative = typeof item.negative === 'string' ? item.negative.trim() : '';
      const aspectRaw = typeof item.aspect === 'string' ? item.aspect.toLowerCase() : '';
      const aspect: AspectPreset | undefined =
        aspectRaw === 'portrait' || aspectRaw === 'landscape' || aspectRaw === 'square'
          ? aspectRaw
          : undefined;
      const charCaptions = extractCharCaptionsFromRaw(item.charCaptions ?? item.char_captions);
      seen.add(idx);
      results.push({
        index: idx,
        positive,
        negative,
        aspect,
        ...(charCaptions.length > 0 ? { charCaptions } : {}),
      });
      if (results.length >= maxCount) break;
    }
    return results;
  } catch {
    return [];
  }
}

async function callOpenAiProxy(
  openaiConfig: OpenAiConfig,
  messages: CompiledMessage[],
  minMaxTokens = 1600,
  allowJsonMode = true
): Promise<string> {
  const maxAttempts = 2;
  const runStart = createRunRecord(loadRunHistory(), {
    kind: 'illustration-prompt', model: openaiConfig.model, endpoint: openaiConfig.baseUrl,
    inputPreview: messages.map((message) => typeof message.content === 'string' ? message.content : '').join('\n'),
  });
  saveRunHistory(runStart.history);
  let lastError = '模型返回为空，请稍后重试';
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const filtered = prepareReaderPromptMessages(messages);
    try {
      if (filtered.stats.changedMessages > 0) console.info('[audit-filter]', filtered.summary);
      const res = await fetch('/api/proxy/openai', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-log-source': encodeURIComponent('自动生图'),
        },
        body: JSON.stringify({
          baseUrl: openaiConfig.baseUrl,
          protocol: openaiConfig.protocol || 'openai',
          apiKey: openaiConfig.apiKey,
          model: openaiConfig.model,
          messages: filtered.messages,
          temperature: openaiConfig.temperature,
          maxTokens: Math.max(openaiConfig.maxTokens || 1600, minMaxTokens + attempt * 600),
          reasoningEffort: openaiConfig.reasoningEffort || '',
          jsonMode: allowJsonMode && Boolean(openaiConfig.jsonMode),
        }),
      });
      const data = (await res.json()) as { content?: string; error?: string };
      if (!res.ok) {
        lastError = data.error || `提炼提示词失败 (${res.status})`;
        if (attempt < maxAttempts - 1 && (res.status >= 500 || lastError.includes('空'))) {
          continue;
        }
        throw new Error(lastError);
      }
      const text = filtered.restoreText((data.content || '').trim());
      if (text) {
        saveRunHistory(finishRunRecord(loadRunHistory(), runStart.record.id, { status: 'success', outputPreview: text, attempts: attempt + 1 }));
        return text;
      }
      lastError = '模型返回了空内容（空回）';
    } catch (err) {
      lastError = err instanceof Error ? err.message : '提炼提示词失败';
      if (attempt >= maxAttempts - 1) {
        saveRunHistory(finishRunRecord(loadRunHistory(), runStart.record.id, { status: 'error', error: lastError, attempts: attempt + 1 }));
        throw new Error(lastError);
      }
    } finally {
      filtered.dispose();
    }
  }
  saveRunHistory(finishRunRecord(loadRunHistory(), runStart.record.id, { status: 'error', error: lastError, attempts: maxAttempts }));
  throw new Error(lastError);
}

export async function generateAutoParagraphPayload(params: {
  book: Book;
  chapter: Chapter;
  paragraphIndex: number;
  windowIndices?: number[];
  excludedIndices?: Set<number>;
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
    windowIndices,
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

  const stripTags = openaiConfig.customStripTags ?? DEFAULT_STRIP_TAGS;
  const cleanPara = (idx: number) =>
    stripCustomXmlTags(
      transformNovelText(chapter.paragraphs[idx] || '', replaceRules, book.conversionMode, book.id, true),
      stripTags
    ).trim();

  // Build an expanded ~3-page window centered on paragraphIndex (when caller didn't pass one)
  const maxWindowBudget = Math.min(clampMaxChapterChars(openaiConfig.maxChapterChars), 6000);
  const resolvedWindow: Array<{ index: number; text: string }> = [];
  if (windowIndices && windowIndices.length > 0) {
    const uniq = Array.from(new Set(windowIndices))
      .filter((i) => i >= 0 && i < chapter.paragraphs.length)
      .sort((a, b) => a - b);
    const allInZone: Array<{ index: number; text: string }> = [];
    let totalZoneLen = 0;
    for (const i of uniq) {
      const t = cleanPara(i);
      if (t) {
        allInZone.push({ index: i, text: t });
        totalZoneLen += t.length;
      }
    }
    if (totalZoneLen <= maxWindowBudget) {
      resolvedWindow.push(...allInZone);
    } else {
      // Hard-cap fallback window so ultra-long chapters never dump an entire huge zone
      const sampled = subsampleZoneCandidates(allInZone, maxWindowBudget);
      const centerText = cleanPara(paragraphIndex);
      if (centerText && !sampled.some((p) => p.index === paragraphIndex)) {
        sampled.push({
          index: paragraphIndex,
          text: centerText.length > 480 ? `${centerText.slice(0, 480)}…` : centerText,
        });
        sampled.sort((a, b) => a.index - b.index);
      }
      resolvedWindow.push(...sampled);
    }
  } else {
    const MAX_WINDOW_CHARS = 3600;
    const before: Array<{ index: number; text: string }> = [];
    const after: Array<{ index: number; text: string }> = [];
    const centerText = cleanPara(paragraphIndex);
    let usedBefore = 0;
    for (let i = paragraphIndex - 1; i >= 0 && before.length < 12 && usedBefore < MAX_WINDOW_CHARS / 2; i -= 1) {
      const t = cleanPara(i);
      if (!t) continue;
      before.unshift({ index: i, text: t });
      usedBefore += t.length;
    }
    let usedAfter = 0;
    for (
      let i = paragraphIndex + 1;
      i < chapter.paragraphs.length && after.length < 12 && usedAfter < MAX_WINDOW_CHARS / 2;
      i += 1
    ) {
      const t = cleanPara(i);
      if (!t) continue;
      after.push({ index: i, text: t });
      usedAfter += t.length;
    }
    resolvedWindow.push(...before);
    if (centerText) resolvedWindow.push({ index: paragraphIndex, text: centerText });
    resolvedWindow.push(...after);
  }

  // Fallback if window somehow empty
  if (resolvedWindow.length === 0) {
    const fallbackText = cleanPara(paragraphIndex);
    resolvedWindow.push({ index: paragraphIndex, text: fallbackText || chapter.title });
  }

  const eligibleForPick = resolvedWindow.filter((item) => !excludedIndices?.has(item.index));
  const pickPool = eligibleForPick.length > 0 ? eligibleForPick : resolvedWindow;
  const pickIndexSet = new Set<number>(pickPool.map((item) => item.index));

  const windowCombinedText = resolvedWindow.map((item) => item.text).join('\n');
  const numberedWindow = resolvedWindow
    .map((item) => {
      const clipped = item.text.length > 420 ? `${item.text.slice(0, 420)}…` : item.text;
      return `[P${item.index}] ${clipped}`;
    })
    .join('\n');

  const matchedChars = matchCharactersInText(windowCombinedText, characters, book.id);
  const promptMode: PromptMode = scheme.preferredPromptMode || openaiConfig.promptMode;
  const scopedChars = characters.filter((c) => !c.bookId || c.bookId === book.id);
  const charsText =
    scopedChars.length > 0
      ? scopedChars.map((c) => `- ${c.name}（别名：${c.aliases.join('/') || '无'}）：${c.appearanceTags}`).join('\n')
      : '（暂无预设角色卡，请根据正文描写提取外观）';

  const styleHint = scheme.name || '';
  const focusNote = getFocusInstruction(focus, customFocus);
  const formatInstruction =
    promptMode === 'tags'
      ? '正面提示词使用英文 Danbooru 标签串（逗号分隔），涵盖人数主体、角色外观、动作表情、服装、场景、光影与镜头景别。请勿自行添加质量词前缀/后缀（如 best quality、amazing quality、very aesthetic、absurdres），程序会自动追加并去重。'
      : '正面提示词使用精炼英文自然语言段落描写，按主体与动作、外貌服饰、环境光线、镜头氛围组织。请勿重复添加质量词前缀/后缀，程序会自动追加。';

  const presetPrefixMessages = compilePresetPrefixMessages({
    preset,
    promptMode,
    matchedCharacters: matchedChars,
    scheme,
    selection: numberedWindow,
    context: charsText,
  });

  const windowMessages: CompiledMessage[] = [
    ...presetPrefixMessages,
    {
      role: 'system',
      content: [
        '【当前自动任务协议｜三页窗口选图】以下是当前页及其前后页（约三页范围）的带编号正文窗口。',
        '请仔细通读整段窗口，从中选出 1 个最适合画成插画的精彩场景——优先挑选最好看、最有画面感与表现力的女性角色出场场景（发色、眼眸、服饰、神态、动作或光影互动）；若该范围内确实没有女性角色，再挑选视觉效果最强的核心场景。',
        '【背景与世界观还原铁律】1) 明确标注文化与题材锚点（例如东方仙侠/古风须写 chinese style / xianxia / ancient china / east asian architecture 等，避免画成西幻）；2) 不要机械直译修辞意象（如“赤霞金光”应译为穿透云层的温暖金霞/日光而非 red mist；“阴阳五行阵法结界”应译为淡雅透明的道家阴阳八卦光幕而非西幻 magic circle；“水草丰茂的修行洞府”应译为云雾掩映的清幽山巅仙府门庭而非阴暗石洞 cave entrance）；3) 同一帧保持统一的时间、光源和清晰的前中后景层次，不要把文中提到但不在镜头里的所有元素堆砌在一起。',
        `附加偏好：${focusNote}`,
        `输出规范：${formatInstruction}`,
        '如前方预设包含 <thinking> 清单，请先完成单个简短的 <thinking>...</thinking> 结论块，然后立即输出下方 JSON；务必直接给出结果，不要返回空内容或多余解释。',
        ...(buildCharCaptionsInstruction(scheme.model) ? [buildCharCaptionsInstruction(scheme.model)] : []),
        buildCharacterSyncInstruction(scopedChars, promptMode),
        '最终 JSON 必须严格使用以下字段：\n{\n  "index": 选中段落的编号整数,\n  "positive": "英文正面提示词",\n  "negative": "可选英文负面词",\n  "aspect": "portrait 或 landscape 或 square",\n  "characters": [\n    { "name": "新增或外貌有变化的角色原名", "aliases": ["简称"], "appearanceTags": "最新完整英文外貌", "note": "简短中文说明" }\n  ]\n}',
      ].join('\n'),
    },
    {
      role: 'user',
      content: [
        `【小说章节】${chapter.title}`,
        `【画风参考】${styleHint || '轻小说插画'}`,
        `【角色外观档案】\n${charsText}`,
        `【可选段落编号范围】${Array.from(pickIndexSet).map((i) => `P${i}`).join(', ')}`,
        `【三页范围正文窗口】\n${numberedWindow}`,
      ].join('\n\n'),
    },
  ];

  let rawContent = '';
  let parsed = parseLlmPromptOutput('', stripTags);
  try {
    rawContent = await callOpenAiProxy(openaiConfig, windowMessages, 2400);
    parsed = parseLlmPromptOutput(rawContent, stripTags);
  } catch {
    // Fall through to simplified direct retry below
  }

  if (parsed.rejectedReason) {
    throw new Error(parsed.rejectedReason);
  }

  // Anti-empty-response fallback retry: simplified direct prompt
  if (!parsed.positive) {
    const fallbackParaIdx =
      pickFallbackFromCandidates(pickPool, 'female') ?? pickPool[0]?.index ?? paragraphIndex;
    const directMessages: CompiledMessage[] = [
      ...compilePresetMessages({
        preset,
        promptMode,
        selection: resolvedWindow.map((item) => item.text).join('\n').slice(0, 3200),
        context: '',
        matchedCharacters: matchedChars,
        scheme,
      }),
      {
        role: 'system',
        content: `请从上述多页正文中选出一个最适合插画的女性角色精彩画面（无女性则选最强画面），${formatInstruction} 只输出英文绘图提示词，不要输出空内容或解释。`,
      },
    ];
    rawContent = await callOpenAiProxy(openaiConfig, directMessages, 1800, false);
    parsed = parseLlmPromptOutput(rawContent, stripTags);
    if (parsed.index === undefined) {
      parsed.index = fallbackParaIdx;
    }
  }

  if (parsed.rejectedReason) {
    throw new Error(parsed.rejectedReason);
  }

  if (!parsed.positive) {
    throw new Error('模型多次返回空内容，未能生成有效提示词');
  }

  const chosenParagraphIndex =
    parsed.index !== undefined && pickIndexSet.has(parsed.index)
      ? parsed.index
      : pickFallbackFromCandidates(pickPool, 'female') ?? paragraphIndex;

  const rawSelection = cleanPara(chosenParagraphIndex) || windowCombinedText.slice(0, 600);
  const contextSnippet = windowCombinedText.slice(0, 1200);

  const charDrafts = parseCharacterUpdatesFromRaw(rawContent, scopedChars);
  const syncedCharIds =
    charDrafts.length > 0 && onCharacterUpdates ? onCharacterUpdates(book.id, charDrafts) : [];
  const finalCharIds = Array.from(
    new Set([...matchedChars.map((c) => c.id), ...syncedCharIds])
  );

  const cleanedPositive = applyOutputReplaceRules(parsed.positive, replaceRules, book.id);
  const cleanedNegative = applyOutputReplaceRules(parsed.negative, replaceRules, book.id);
  const cleanedCharCaptions = parsed.charCaptions
    ?.map((slot) => ({
      ...slot,
      caption: applyOutputReplaceRules(slot.caption, replaceRules, book.id),
      ...(slot.negative
        ? { negative: applyOutputReplaceRules(slot.negative, replaceRules, book.id) }
        : {}),
    }))
    .filter((slot) => slot.caption.trim().length > 0);
  const finalPositive = combineFullPrompt(cleanedPositive, scheme);
  const finalNegative = [scheme.negativePrompt, cleanedNegative]
    .map((s) => s.trim())
    .filter(Boolean)
    .join(', ');
  const dims = resolveDimensions(scheme, parsed.aspect);

  return {
    bookId: book.id,
    chapterId: chapter.id,
    chapterIndex: chapter.index,
    chapterTitle: chapter.title,
    paragraphIndex: chosenParagraphIndex,
    endpointId: endpoint.id,
    endpointName: endpoint.name,
    characterIds: finalCharIds,
    positivePrompt: finalPositive,
    negativePrompt: finalNegative,
    ...(cleanedCharCaptions && cleanedCharCaptions.length > 0
      ? { charCaptions: cleanedCharCaptions }
      : {}),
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

  const targetCount = Math.max(1, Math.min(6, Math.round(count)));
  const stripTags = openaiConfig.customStripTags ?? DEFAULT_STRIP_TAGS;
  const cleanedParas = chapter.paragraphs.map((p) =>
    stripCustomXmlTags(
      transformNovelText(p, replaceRules, book.conversionMode, book.id, true),
      stripTags
    ).trim()
  );

  // Collect ALL eligible paragraphs across the entire chapter so late chapters aren't truncated
  const allCandidates: Array<{ index: number; text: string }> = [];
  for (let i = 0; i < cleanedParas.length; i += 1) {
    if (excludedIndices.has(i)) continue;
    const t = cleanedParas[i];
    if (t.length < 18) continue;
    allCandidates.push({ index: i, text: t });
  }

  if (allCandidates.length === 0) return [];

  const effectiveTarget = Math.min(targetCount, allCandidates.length);
  const totalCandidates = allCandidates.length;

  // Partition eligible paragraphs into `effectiveTarget` equal zones spanning start -> end
  const rawZones: Array<Array<{ index: number; text: string }>> = Array.from(
    { length: effectiveTarget },
    () => []
  );
  const indexToZone = new Map<number, number>();
  for (let pos = 0; pos < totalCandidates; pos += 1) {
    const zoneIdx = Math.min(
      effectiveTarget - 1,
      Math.floor((pos * effectiveTarget) / totalCandidates)
    );
    const item = allCandidates[pos];
    rawZones[zoneIdx].push(item);
    indexToZone.set(item.index, zoneIdx);
  }

  // Subsample evenly inside each zone, reserving overhead for zone headers and `[P123] ` prefixes
  const maxChapterChars = clampMaxChapterChars(openaiConfig.maxChapterChars);
  const overheadReserve = effectiveTarget * 28 + Math.min(maxChapterChars * 0.08, 600);
  const perZoneBudget = Math.max(
    360,
    Math.floor((maxChapterChars - overheadReserve) / effectiveTarget)
  );
  const promptZones = rawZones.map((zoneItems) => subsampleZoneCandidates(zoneItems, perZoneBudget));
  const validIndices = new Set<number>(allCandidates.map((c) => c.index));

  const promptMode: PromptMode = scheme.preferredPromptMode || openaiConfig.promptMode;
  const availableChars = characters.filter((c) => !c.bookId || c.bookId === book.id);
  const charsText =
    availableChars.length > 0
      ? availableChars.map((c) => `- ${c.name}（别名：${c.aliases.join('/') || '无'}）：${c.appearanceTags}`).join('\n')
      : '（暂无预设角色卡，请根据正文描写提取外观）';

  const styleHint = scheme.name || '';
  const focusNote = getFocusInstruction(focus, customFocus);

  const rawNumberedChapter = promptZones
    .map((zoneItems, zIdx) => {
      const header = `【区间 ${zIdx + 1}/${effectiveTarget}】`;
      const lines = zoneItems.map((c) => `[P${c.index}] ${c.text}`).join('\n');
      return `${header}\n${lines}`;
    })
    .join('\n\n');
  const numberedChapter =
    rawNumberedChapter.length > maxChapterChars
      ? `${rawNumberedChapter.slice(0, maxChapterChars)}\n…（已按单次上限 ${maxChapterChars} 字截断）`
      : rawNumberedChapter;

  const formatInstruction =
    promptMode === 'tags'
      ? '正面提示词使用英文 Danbooru 标签串（逗号分隔），涵盖人数主体、角色外观、动作表情、服装、场景、光影与镜头景别。请勿自行添加质量词前缀/后缀（如 best quality、amazing quality、very aesthetic、absurdres），程序会自动追加并去重。'
      : '正面提示词使用精炼英文自然语言段落描写，按主体与动作、外貌服饰、环境光线、镜头氛围组织。请勿重复添加质量词前缀/后缀，程序会自动追加。';

  const distributionRule =
    effectiveTarget > 1
      ? `均匀分布要求：下方正文已被平均划分为 ${effectiveTarget} 个区间（区间 1/${effectiveTarget} 至区间 ${effectiveTarget}/${effectiveTarget}）。你必须从每个区间中恰好挑选 1 个最适合配图的段落（共 ${effectiveTarget} 个，按章节先后顺序排列），不要集中在同一段区域。`
      : '请从下方正文中挑选 1 个最适合配图的段落。';

  const presetPrefixMessages = compilePresetPrefixMessages({
    preset,
    promptMode,
    matchedCharacters: availableChars,
    scheme,
    selection: numberedChapter,
    context: charsText,
  });

  const messages: CompiledMessage[] = [
    ...presetPrefixMessages,
    {
      role: 'system',
      content: `【当前自动任务协议｜整章区间均匀选图】请从下方带编号的章节段落中，选出最适合配图的 ${effectiveTarget} 个段落，并直接为每个段落生成英文绘图提示词。\n${distributionRule}\n【背景与世界观还原铁律】1) 明确标注文化与题材锚点（例如东方仙侠/古风须写 chinese style / xianxia / ancient china / east asian architecture 等，避免画成西幻）；2) 不要机械直译修辞意象（如“赤霞金光”应译为穿透云层的温暖金霞/日光而非 red mist；“阴阳五行阵法结界”应译为淡雅透明的道家阴阳八卦光幕而非西幻 magic circle；“水草丰茂的修行洞府”应译为云雾掩映的清幽山巅仙府门庭而非阴暗石洞 cave entrance）；3) 同一帧保持统一的时间、光源和清晰的前中后景层次，不要堆砌无关元素。\n剧情/画面偏好：${focusNote}\n输出规范：${formatInstruction}\n如前方预设包含 <thinking> 清单，请先完成单个 <thinking>...</thinking> 结论块，然后立即输出下方 JSON；不要返回空内容或多余解释。\n${buildCharCaptionsInstruction(scheme.model) ? `${buildCharCaptionsInstruction(scheme.model)}\n` : ''}${buildCharacterSyncInstruction(availableChars, promptMode)}\n最终 JSON 必须严格使用以下字段：\n{\n  "picks": [\n    { "index": 段落编号整数, "positive": "正面提示词", "negative": "可选负面词", "aspect": "portrait 或 landscape 或 square", "charCaptions": [] }\n  ],\n  "characters": [\n    { "name": "新增或外貌有变化的角色原名", "aliases": ["简称"], "appearanceTags": "最新完整英文外貌", "note": "简短中文说明" }\n  ]\n}`,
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

  const minTokens = effectiveTarget >= 4 ? 3600 : effectiveTarget >= 2 ? 2600 : 2200;
  const rawOutput = await callOpenAiProxy(openaiConfig, messages, minTokens);
  const charDrafts = parseCharacterUpdatesFromRaw(rawOutput, availableChars);
  const syncedCharIds =
    charDrafts.length > 0 && onCharacterUpdates ? onCharacterUpdates(book.id, charDrafts) : [];
  const rawPicks = parseChapterPicks(rawOutput, validIndices, Math.max(effectiveTarget * 2, 6), stripTags);

  // Enforce at most 1 pick per zone to guarantee even distribution across the full chapter
  const zonePicks: Array<(typeof rawPicks)[number] | null> = Array.from(
    { length: effectiveTarget },
    () => null
  );
  for (const pick of rawPicks) {
    const z = indexToZone.get(pick.index);
    if (z === undefined || zonePicks[z] !== null) continue;
    zonePicks[z] = pick;
  }

  const payloads: AutoEnqueuePayload[] = [];
  const missingZones: number[] = [];

  for (let z = 0; z < effectiveTarget; z += 1) {
    const pick = zonePicks[z];
    if (!pick) {
      missingZones.push(z);
      continue;
    }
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

    payloads.push({
      bookId: book.id,
      chapterId: chapter.id,
      chapterIndex: chapter.index,
      chapterTitle: chapter.title,
      paragraphIndex: pick.index,
      endpointId: endpoint.id,
      endpointName: endpoint.name,
      characterIds: finalCharIds,
      positivePrompt: combineFullPrompt(
        applyOutputReplaceRules(pick.positive, replaceRules, book.id),
        scheme
      ),
      negativePrompt: [
        scheme.negativePrompt,
        applyOutputReplaceRules(pick.negative, replaceRules, book.id),
      ]
        .map((s) => s.trim())
        .filter(Boolean)
        .join(', '),
      ...(pick.charCaptions && pick.charCaptions.length > 0
        ? {
            charCaptions: pick.charCaptions
              .map((slot) => ({
                ...slot,
                caption: applyOutputReplaceRules(slot.caption, replaceRules, book.id),
                ...(slot.negative
                  ? { negative: applyOutputReplaceRules(slot.negative, replaceRules, book.id) }
                  : {}),
              }))
              .filter((slot) => slot.caption.trim().length > 0),
          }
        : {}),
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
    });
  }

  // Fill any empty zone with a fallback paragraph from that exact zone so distribution stays even
  for (const z of missingZones) {
    const fallbackIdx = pickFallbackFromCandidates(rawZones[z], focus);
    if (fallbackIdx === null) continue;
    try {
      const generated = await generateAutoParagraphPayload({
        book,
        chapter,
        paragraphIndex: fallbackIdx,
        windowIndices: rawZones[z].map((item) => item.index),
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
      });
      payloads.push(generated);
    } catch {
      // Skip only this zone if fallback call fails while keeping other zones
    }
  }

  payloads.sort((a, b) => a.paragraphIndex - b.paragraphIndex);
  return payloads;
}
