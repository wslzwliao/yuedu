import type {
  AspectPreset,
  CharacterCard,
  ImageScheme,
  PromptMode,
  PromptPreset,
} from '../types';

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

  return preset.blocks
    .filter((block) => block.enabled)
    .filter((block) => block.modeFilter === 'all' || block.modeFilter === promptMode)
    .map((block) => ({
      role: block.role,
      content: renderPresetTemplate(block.content, vars, promptMode),
    }))
    .filter((m) => m.content.length > 0);
}

/**
 * Compile enabled `system` blocks from a PromptPreset for automated flows
 * (chapter auto-gen & lookahead pre-gen) so user preset edits apply everywhere.
 */
export function compilePresetPrefixMessages(params: {
  preset: PromptPreset;
  promptMode: PromptMode;
  matchedCharacters: CharacterCard[];
  scheme: ImageScheme;
  selection?: string;
  context?: string;
}): CompiledMessage[] {
  const { preset, promptMode, matchedCharacters, scheme, selection = '', context = '' } = params;

  const charactersText =
    matchedCharacters.length > 0
      ? matchedCharacters
          .map((c) => `- ${c.name}：${c.appearanceTags}`)
          .join('\n')
      : '（本范围暂无已匹配角色卡，请根据正文描写提取）';

  const styleHint = scheme.name || '';

  const vars: Record<string, string> = {
    selection,
    context: context || '（见下方候选段落窗口）',
    characters: charactersText,
    style: styleHint || '无固定画风词',
    mode: promptMode === 'tags' ? 'Danbooru 标签模式' : '自然语言描述模式',
  };

  return preset.blocks
    .filter((block) => block.enabled && block.role === 'system')
    .filter((block) => block.modeFilter === 'all' || block.modeFilter === promptMode)
    .map((block) => ({
      role: 'system' as const,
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

export function parseLlmPromptOutput(raw: string): ParsedPromptResult {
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

  // Strip markdown code fences if present
  const fenceMatch = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : text;

  // Try parsing JSON object directly or embedded
  const jsonStart = candidate.indexOf('{');
  const jsonEnd = candidate.lastIndexOf('}');
  if (jsonStart !== -1 && jsonEnd > jsonStart) {
    try {
      const parsed = JSON.parse(candidate.slice(jsonStart, jsonEnd + 1)) as {
        positive?: unknown;
        positive_prompt?: unknown;
        prompt?: unknown;
        negative?: unknown;
        negative_prompt?: unknown;
        aspect?: unknown;
        index?: unknown;
        paragraphIndex?: unknown;
      };
      const positive =
        typeof parsed.positive === 'string'
          ? parsed.positive.trim()
          : typeof parsed.positive_prompt === 'string'
            ? parsed.positive_prompt.trim()
            : typeof parsed.prompt === 'string'
              ? parsed.prompt.trim()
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
      if (positive) {
        const rejectedReason = detectInvalidPrompt(positive);
        if (rejectedReason) {
          return { positive: '', negative, aspect, thinking, index, rejectedReason };
        }
        return { positive, negative, aspect, thinking, index };
      }
      // If JSON parsed cleanly but positive is empty, do not treat "{}" as a prompt
      return { positive: '', negative, aspect, thinking, index };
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

export function combineFullPrompt(basePrompt: string, scheme: ImageScheme): string {
  const parts = [scheme.prefixPrompt.trim(), basePrompt.trim(), scheme.suffixPrompt.trim()].filter(
    Boolean
  );
  if (parts.length === 0) return '';
  const joined = parts.join(', ');
  // Deduplicate comma-separated tags case-insensitively (e.g., avoid repeated quality tags)
  const segments = joined.split(',').map((s) => s.trim()).filter(Boolean);
  if (segments.length <= 2) return joined;
  const seen = new Set<string>();
  const deduped: string[] = [];
  for (const seg of segments) {
    const key = seg.toLowerCase().replace(/\s+/g, ' ');
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(seg);
  }
  return deduped.join(', ');
}
