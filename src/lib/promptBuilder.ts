import { DEFAULT_STRIP_TAGS } from '../defaults';
import { stripCustomXmlTags } from './textEngine';
import { closeTruncatedJson } from './responseRecovery';
import type {
  AspectPreset,
  CharacterCard,
  CharCaptionItem,
  ImageScheme,
  PromptBlock,
  PromptMode,
  PromptPreset,
} from '../types';

export function isV4PlusModel(model: string): boolean {
  const lower = (model || '').toLowerCase();
  return lower.includes('nai-diffusion-4') || lower.includes('nai-diffusion-5');
}

export function buildCharCaptionsInstruction(model: string): string {
  if (!isV4PlusModel(model)) return '';
  return [
    '【NovelAI V4/V5 原生多角色独立槽位（可选，推荐用于双人及以上画面）】',
    '若画面中有多个明确角色，除将场景/人数/景别/光影/互动放在 `positive` 外，还可在 JSON 中额外返回 `charCaptions` 数组（最多 6 人）：',
    '"charCaptions": [{ "name": "角色原名", "caption": "girl/boy, 外观, 服装, 表情, 视线, 动作（可使用 source#/target#/mutual# 绑定）", "negative": "" }]',
    '注意：`characters` 仍仅用于同步新角色或永久外貌变化；单人或简单画面可省略 `charCaptions`。',
  ].join('\n');
}

export function extractCharCaptionsFromRaw(value: unknown): CharCaptionItem[] {
  if (!Array.isArray(value)) return [];
  const results: CharCaptionItem[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const rawCaption =
      typeof rec.caption === 'string'
        ? rec.caption
        : typeof rec.tag === 'string'
          ? rec.tag
          : typeof rec.prompt === 'string'
            ? rec.prompt
            : '';
    const nl = typeof rec.nl === 'string' ? rec.nl.trim() : '';
    const parts = [rawCaption.trim(), nl].filter(Boolean);
    const caption = parts.join(', ').trim();
    if (!caption) continue;
    const negative =
      typeof rec.negative === 'string'
        ? rec.negative.trim()
        : typeof rec.uc === 'string'
          ? rec.uc.trim()
          : '';
    const name = typeof rec.name === 'string' ? rec.name.trim() : undefined;
    let center: { x: number; y: number } | undefined;
    if (rec.center && typeof rec.center === 'object') {
      const c = rec.center as { x?: unknown; y?: unknown };
      const cx = Number(c.x);
      const cy = Number(c.y);
      if (Number.isFinite(cx) && Number.isFinite(cy)) {
        center = {
          x: Math.min(1, Math.max(0, cx)),
          y: Math.min(1, Math.max(0, cy)),
        };
      }
    }
    results.push({
      caption,
      ...(negative ? { negative } : {}),
      ...(center ? { center } : {}),
      ...(name ? { name } : {}),
    });
    if (results.length >= 6) break;
  }
  return results;
}

function isContextOrOutputBlock(block: PromptBlock): boolean {
  if (block.role === 'system') return false;
  return (
    /\{\{\s*(selection|context)\s*\}\}/.test(block.content) ||
    /"positive"\s*:/.test(block.content)
  );
}

/**
 * Order native illustration blocks and imported SillyTavern blocks according to `preset.stPlacement`.
 * - `'before'` (default): SillyTavern blocks first -> native rules -> native context/JSON schema at the end.
 * - `'after'`: native rules first -> SillyTavern blocks -> native context/JSON schema anchored at the end.
 */
export function orderPresetBlocks(preset: PromptPreset): PromptBlock[] {
  const stBlocks = preset.blocks.filter((b) => b.source === 'sillytavern');
  if (stBlocks.length === 0) return preset.blocks;
  const nativeBlocks = preset.blocks.filter((b) => b.source !== 'sillytavern');
  if (preset.stPlacement === 'after') {
    const nativeLead = nativeBlocks.filter((b) => !isContextOrOutputBlock(b));
    const nativeTail = nativeBlocks.filter((b) => isContextOrOutputBlock(b));
    return [...nativeLead, ...stBlocks, ...nativeTail];
  }
  return [...stBlocks, ...nativeBlocks];
}

export interface CompiledMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export function matchCharactersInText(
  text: string,
  characters: CharacterCard[],
  bookId: string
): CharacterCard[] {
  return characters.filter((char) => {
    if (char.bookId && char.bookId !== bookId) return false;
    const keys = [char.name, ...char.aliases].map((k) => k.trim()).filter(Boolean);
    return keys.some((k) => text.includes(k));
  });
}

function renderPresetTemplate(
  raw: string,
  vars: Record<string, string>,
  promptMode: PromptMode
): string {
  const isNatural = promptMode === 'natural';
  let text = raw
    .replace(/\{\{#nl\}\}([\s\S]*?)\{\{\/nl\}\}/g, (_m, inner: string) => (isNatural ? inner : ''))
    .replace(/\{\{\^nl\}\}([\s\S]*?)\{\{\/nl\}\}/g, (_m, inner: string) => (isNatural ? '' : inner));
  text = text.replace(/\{\{\s*(\w+)\s*\}\}/g, (_m, key: string) => {
    return key in vars ? vars[key] : _m;
  });
  return text.trim();
}

export function compilePresetMessages(params: {
  preset: PromptPreset;
  promptMode: PromptMode;
  selection: string;
  context: string;
  matchedCharacters: CharacterCard[];
  scheme: ImageScheme;
}): CompiledMessage[] {
  const { preset, promptMode, selection, context, matchedCharacters, scheme } = params;

  const charactersText =
    matchedCharacters.length > 0
      ? matchedCharacters
          .map((c) => `- ${c.name}：${c.appearanceTags}`)
          .join('\n')
      : '（本段未匹配到固定角色卡，请根据正文描写提取）';

  const styleHint = scheme.name || '';

  const vars: Record<string, string> = {
    selection,
    context: context || '（无额外上下文）',
    characters: charactersText,
    style: styleHint || '无固定画风词',
    mode: promptMode === 'tags' ? 'Danbooru 标签模式' : '自然语言描述模式',
  };

  return orderPresetBlocks(preset)
    .filter((block) => block.enabled)
    .filter((block) => block.modeFilter === 'all' || block.modeFilter === promptMode)
    .map((block) => ({
      role: block.role,
      content: renderPresetTemplate(block.content, vars, promptMode),
    }))
    .filter((m) => m.content.length > 0);
}

export interface ParsedPromptResult {
  positive: string;
  negative: string;
  aspect?: AspectPreset;
  thinking?: string;
  index?: number;
  charCaptions?: CharCaptionItem[];
  rejectedReason?: string;
}

const REFUSAL_PATTERNS: RegExp[] = [
  /我无法(根据|按照|基于|为您|为你|处理|生成|提供|完成)/,
  /无法为您生成|无法为你生成|无法生成绘图提示词|无法生成.*提示词/,
  /(抱歉|对不起|很遗憾)[，,\s]*(我)?无法/,
  /不支持生成(包含)?(露骨|色情|成人|性行为|裸露)/,
  /\b(i cannot|i can't|i am unable to|i'm unable to)\b.{0,80}\b(generate|create|provide|assist|fulfill|comply|process|write)\b/i,
  /\b(i'm sorry|i apologize)\b.{0,80}\b(cannot|can't|unable to)\b/i,
  /\b(cannot fulfill this request|violates? (my|our) (content|safety) polic)/i,
];

/**
 * Detect when an upstream LLM returned a refusal sentence or leaked Markdown
 * chain-of-thought transcript instead of an actual image prompt.
 */
export function detectInvalidPrompt(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  for (const re of REFUSAL_PATTERNS) {
    if (re.test(trimmed)) {
      return '模型拒答：未返回有效绘图提示词，已跳过生图（未消耗生图额度）';
    }
  }

  // Detect leaked Markdown bold-heading chain-of-thought (e.g. "**Analyze instructions...** I am ...")
  const reasoningHeadingMatches = trimmed.match(/\*\*[A-Z][^*]{4,80}\*\*\s+(I am|I'm|I will|I need|Let me|Now I)/g);
  if (reasoningHeadingMatches && reasoningHeadingMatches.length >= 2) {
    return '模型返回了思考过程而非有效提示词，已跳过生图（建议确认预设未禁止 JSON 输出）';
  }

  return null;
}

export function parseLlmPromptOutput(
  raw: string,
  customStripTags: string | undefined = DEFAULT_STRIP_TAGS
): ParsedPromptResult {
  let text = raw.trim();
  let thinking: string | undefined;

  const thinkMatch = text.match(/<thinking>([\s\S]*?)<\/thinking>/i);
  if (thinkMatch) {
    thinking = thinkMatch[1].trim();
    text = text.replace(/<thinking>[\s\S]*?<\/thinking>/gi, '').trim();
  }
  // Handle unclosed <thinking> tag if truncated
  if (text.includes('<thinking>') && !text.includes('</thinking>')) {
    const idx = text.indexOf('<thinking>');
    thinking = text.slice(idx + '<thinking>'.length).trim();
    text = text.slice(0, idx).trim();
  }
  // Strip any configured custom XML non-body tags (e.g. ta_plan, think_nya, thought, cot, status)
  text = stripCustomXmlTags(text, customStripTags, { stripUnclosed: true });

  // Strip markdown code fences if present
  const fenceMatch = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  let candidate = fenceMatch ? fenceMatch[1].trim() : text;
  const recoveredJson = closeTruncatedJson(candidate);
  if (recoveredJson.changed) candidate = recoveredJson.text;

  // Try parsing JSON object directly or embedded
  const jsonStart = candidate.indexOf('{');
  const jsonEnd = candidate.lastIndexOf('}');
  if (jsonStart !== -1 && jsonEnd > jsonStart) {
    try {
      const parsed = JSON.parse(candidate.slice(jsonStart, jsonEnd + 1)) as {
        positive?: unknown;
        positive_prompt?: unknown;
        prompt?: unknown;
        tag?: unknown;
        negative?: unknown;
        negative_prompt?: unknown;
        aspect?: unknown;
        index?: unknown;
        paragraphIndex?: unknown;
        charCaptions?: unknown;
        char_captions?: unknown;
        characters?: unknown;
      };
      const positive =
        typeof parsed.positive === 'string'
          ? parsed.positive.trim()
          : typeof parsed.positive_prompt === 'string'
            ? parsed.positive_prompt.trim()
            : typeof parsed.prompt === 'string'
              ? parsed.prompt.trim()
              : typeof parsed.tag === 'string'
                ? parsed.tag.trim()
                : '';
      const negative =
        typeof parsed.negative === 'string'
          ? parsed.negative.trim()
          : typeof parsed.negative_prompt === 'string'
            ? parsed.negative_prompt.trim()
            : '';
      const aspectRaw = typeof parsed.aspect === 'string' ? parsed.aspect.toLowerCase() : '';
      const aspect: AspectPreset | undefined =
        aspectRaw === 'portrait' || aspectRaw === 'landscape' || aspectRaw === 'square'
          ? aspectRaw
          : undefined;
      const rawIdx =
        typeof parsed.index === 'number'
          ? parsed.index
          : typeof parsed.paragraphIndex === 'number'
            ? parsed.paragraphIndex
            : Number(parsed.index ?? parsed.paragraphIndex);
      const index = Number.isFinite(rawIdx) && rawIdx >= 0 ? Math.floor(rawIdx) : undefined;
      const directCaptions = extractCharCaptionsFromRaw(parsed.charCaptions ?? parsed.char_captions);
      // Fallback: if a custom preset returned `characters[]` items with `tag`/`caption`/`prompt` (not `appearanceTags`)
      const charCaptions =
        directCaptions.length > 0 ? directCaptions : extractCharCaptionsFromRaw(parsed.characters);
      const captionField = charCaptions.length > 0 ? { charCaptions } : {};
      if (positive) {
        const rejectedReason = detectInvalidPrompt(positive);
        if (rejectedReason) {
          return { positive: '', negative, aspect, thinking, index, ...captionField, rejectedReason };
        }
        return { positive, negative, aspect, thinking, index, ...captionField };
      }
      // If JSON parsed cleanly but positive is empty, do not treat "{}" as a prompt
      return { positive: '', negative, aspect, thinking, index, ...captionField };
    } catch {
      // fall through to raw text
    }
  }

  // Reject bare empty braces/brackets
  const cleanedRaw = candidate.replace(/^\s*\{\s*\}\s*$/, '').trim();
  const rejectedReason = detectInvalidPrompt(cleanedRaw);
  if (rejectedReason) {
    return {
      positive: '',
      negative: '',
      thinking,
      rejectedReason,
    };
  }
  return {
    positive: cleanedRaw,
    negative: '',
    thinking,
  };
}

export function resolveDimensions(
  scheme: ImageScheme,
  suggestedAspect?: AspectPreset
): { width: number; height: number } {
  const aspect = scheme.aspect === 'auto' ? suggestedAspect || 'portrait' : scheme.aspect;
  if (aspect === 'landscape') return { width: 1216, height: 832 };
  if (aspect === 'square') return { width: 1024, height: 1024 };
  if (aspect === 'portrait') return { width: 832, height: 1216 };
  return { width: scheme.width || 832, height: scheme.height || 1216 };
}

export function ensureSelectionInMessages(
  messages: CompiledMessage[],
  rawSelection: string,
  options?: {
    contextSnippet?: string;
    userWish?: string;
    matchedCharacters?: CharacterCard[];
  }
): CompiledMessage[] {
  const selection = rawSelection.trim();
  if (!selection) return messages;
  const compact = (s: string) => s.replace(/\s+/g, '');
  const compactSel = compact(selection);
  const probeHead = compactSel.length <= 36 ? compactSel : compactSel.slice(0, 28);
  const probeTail = compactSel.length > 64 ? compactSel.slice(-24) : '';
  const hasSelectionInUserTurn = messages.some((msg) => {
    if (msg.role === 'system') return false;
    const compactContent = compact(msg.content);
    if (!compactContent.includes(probeHead)) return false;
    if (probeTail && !compactContent.includes(probeTail)) return false;
    return true;
  });
  if (hasSelectionInUserTurn) return messages;

  const chars = options?.matchedCharacters || [];
  const context = options?.contextSnippet?.trim() || '';
  const wish = options?.userWish?.trim() || '';
  const appendedContent = [
    ...(chars.length > 0
      ? [
          `【本段角色外观参考】\n${chars
            .map((c) => `- ${c.name}：${c.appearanceTags}`)
            .join('\n')}`,
        ]
      : []),
    `【本次必须围绕的目标正文（优先级最高，请严格依此段画面提炼）】\n${selection}`,
    ...(context
      ? [
          `【前后文参考（仅用于确认人称指代与角色外观连续性，勿改选其他场景）】\n${context}`,
        ]
      : []),
    ...(wish ? [`【用户画面要求（高权重）】\n${wish}`] : []),
  ].join('\n\n');

  return [
    ...messages,
    {
      role: 'user',
      content: appendedContent,
    },
  ];
}

function splitPromptTags(text: string): string[] {
  return text
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function normalizeTagKey(tag: string): string {
  return tag.toLowerCase().replace(/\s+/g, ' ').trim();
}

function dedupeTagsInOrder(tags: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const tag of tags) {
    const key = normalizeTagKey(tag);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
  }
  return out;
}

export function joinPromptParts(prefix: string, body: string, suffix: string): string {
  const parts = [prefix.trim(), body.trim(), suffix.trim()].filter(Boolean);
  if (parts.length === 0) return '';
  const joined = parts.join(', ');
  const segments = splitPromptTags(joined);
  if (segments.length <= 2) return joined;
  return dedupeTagsInOrder(segments).join(', ');
}

export function splitFullPrompt(
  fullPrompt: string,
  scheme?: Pick<ImageScheme, 'prefixPrompt' | 'suffixPrompt'>
): { prefixPrompt: string; bodyPrompt: string; suffixPrompt: string } {
  const raw = (fullPrompt || '').trim();
  const schemePrefix = scheme?.prefixPrompt?.trim() || '';
  const schemeSuffix = scheme?.suffixPrompt?.trim() || '';

  if (!raw) {
    return {
      prefixPrompt: schemePrefix,
      bodyPrompt: '',
      suffixPrompt: schemeSuffix,
    };
  }

  let remainingTags = splitPromptTags(raw);
  let matchedPrefix = '';
  let matchedSuffix = '';

  if (schemePrefix) {
    const prefixTags = dedupeTagsInOrder(splitPromptTags(schemePrefix));
    if (prefixTags.length > 0 && remainingTags.length >= prefixTags.length) {
      const startsWithPrefix = prefixTags.every(
        (t, idx) => normalizeTagKey(remainingTags[idx]) === normalizeTagKey(t)
      );
      if (startsWithPrefix) {
        matchedPrefix = remainingTags.slice(0, prefixTags.length).join(', ');
        remainingTags = remainingTags.slice(prefixTags.length);
      }
    }
  }

  if (schemeSuffix) {
    const suffixTags = dedupeTagsInOrder(splitPromptTags(schemeSuffix));
    if (suffixTags.length > 0 && remainingTags.length >= suffixTags.length) {
      const offset = remainingTags.length - suffixTags.length;
      const endsWithSuffix = suffixTags.every(
        (t, idx) => normalizeTagKey(remainingTags[offset + idx]) === normalizeTagKey(t)
      );
      if (endsWithSuffix) {
        matchedSuffix = remainingTags.slice(offset).join(', ');
        remainingTags = remainingTags.slice(0, offset);
      }
    }
    if (!matchedSuffix && suffixTags.length > 0) {
      // Handle combineFullPrompt deduplication where some suffix tags already appeared in prefix or body
      const prefixKeySet = new Set(splitPromptTags(matchedPrefix).map(normalizeTagKey));
      let tail = remainingTags.length - 1;
      let matchedCount = 0;
      let valid = true;
      for (let j = suffixTags.length - 1; j >= 0; j -= 1) {
        const key = normalizeTagKey(suffixTags[j]);
        if (tail >= 0 && normalizeTagKey(remainingTags[tail]) === key) {
          tail -= 1;
          matchedCount += 1;
        } else {
          const appearsEarlier =
            prefixKeySet.has(key) ||
            remainingTags
              .slice(0, Math.max(0, tail + 1))
              .some((r) => normalizeTagKey(r) === key);
          if (!appearsEarlier) {
            valid = false;
            break;
          }
        }
      }
      const minRequired = suffixTags.length >= 2 ? Math.max(2, Math.ceil(suffixTags.length / 2)) : 1;
      if (valid && matchedCount >= minRequired) {
        matchedSuffix = schemeSuffix;
        remainingTags = remainingTags.slice(0, tail + 1);
      }
    }
  }

  return {
    prefixPrompt: matchedPrefix,
    bodyPrompt: remainingTags.join(', '),
    suffixPrompt: matchedSuffix,
  };
}

export function combineFullPrompt(basePrompt: string, scheme: ImageScheme): string {
  return joinPromptParts(scheme.prefixPrompt, basePrompt, scheme.suffixPrompt);
}

