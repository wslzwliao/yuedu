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

  const styleHint = [scheme.name, scheme.prefixPrompt, scheme.suffixPrompt]
    .filter(Boolean)
    .join(' | ');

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
    .map((block) => {
      const content = block.content.replace(/\{\{\s*(\w+)\s*\}\}/g, (_m, key: string) => {
        return key in vars ? vars[key] : _m;
      });
      return {
        role: block.role,
        content: content.trim(),
      };
    })
    .filter((m) => m.content.length > 0);
}

export interface ParsedPromptResult {
  positive: string;
  negative: string;
  aspect?: AspectPreset;
  thinking?: string;
}

export function parseLlmPromptOutput(raw: string): ParsedPromptResult {
  let text = raw.trim();
  let thinking: string | undefined;

  const thinkMatch = text.match(/<thinking>([\s\S]*?)<\/thinking>/i);
  if (thinkMatch) {
    thinking = thinkMatch[1].trim();
    text = text.replace(/<thinking>[\s\S]*?<\/thinking>/i, '').trim();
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
        prompt?: unknown;
        negative?: unknown;
        negative_prompt?: unknown;
        aspect?: unknown;
      };
      const positive =
        typeof parsed.positive === 'string'
          ? parsed.positive.trim()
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
      if (positive) {
        return { positive, negative, aspect, thinking };
      }
    } catch {
      // fall through to raw text
    }
  }

  return {
    positive: candidate,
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
  return parts.join(', ');
}
