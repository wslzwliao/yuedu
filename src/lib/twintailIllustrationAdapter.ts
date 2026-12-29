import type { CharacterCard } from '../types';
import type { ExtractedCharacterDraft } from './characterExtractor';
import { isGenericCharacterAlias } from './promptBuilder';
import type { PipelineMessage } from './requestPipeline';
import type { ReaderRequestContext, ReaderRequestHook } from './readerRequestAdapter';

const ADAPTER_MARKER = '[Yuedu × TwinTail illustration compatibility]';

/**
 * Compatibility layer for TwinTail's BaiBai-Image preset family.
 *
 * This deliberately does not execute the userscript or rewrite its source. It
 * preserves the preset's own BaiBai-Image storyboard envelope and maps it
 * into yuedu's per-image queue tasks.
 */
export function isTwinTailBaiBaiImageRequest(messages: PipelineMessage[]): boolean {
  const text = messages.map((message) => {
    const chunks: string[] = [];
    if (typeof message.content === 'string') chunks.push(message.content);
    else if (Array.isArray(message.content)) {
      for (const part of message.content) {
        if (part && typeof part === 'object') {
          const item = part as Record<string, unknown>;
          if (typeof item.text === 'string') chunks.push(item.text);
        }
      }
    }
    if (Array.isArray(message.tool_calls)) {
      for (const call of message.tool_calls) {
        if (!call || typeof call !== 'object') continue;
        const fn = (call as Record<string, unknown>).function;
        if (fn && typeof fn === 'object') {
          const record = fn as Record<string, unknown>;
          if (typeof record.name === 'string') chunks.push(record.name);
          if (typeof record.arguments === 'string') chunks.push(record.arguments);
        }
      }
    }
    return chunks.join('\n');
  }).join('\n');

  const hasCompanionHeader = /\[COMPANION ILLUSTRATION METADATA MODE/i.test(text);
  const hasBaiBaiRole = /你是严谨的剧情画面规划与生图提示词编写员|你是严谨的漫画分镜师与生图提示词编写员/.test(text);
  const hasReadonlyBundle = /<readonly_story_source>[\s\S]*?【角色固定外貌库】[\s\S]*?---\s*目标正文[｜|]/.test(text);
  const hasBaiBaiImageTool = /输出配套的视觉分镜与生图 JSON|positive_prompt|char_captions/i.test(text);
  return (hasCompanionHeader && (hasBaiBaiRole || hasReadonlyBundle)) ||
    (hasReadonlyBundle && (hasBaiBaiRole || hasBaiBaiImageTool));
}
export function buildTwinTailIllustrationCompatibilityMessage(): string {
  return [
    ADAPTER_MARKER,
    '你正在执行插图提示词生成任务。遵循当前预设的角色、画风和字段定义；本补充只约束结果质量，不覆盖预设的具体输出格式。',
    '画面内容以本轮明确标记的目标正文为唯一来源。前后文和角色档案仅用于消歧与补全持续状态，不得把未在目标正文出场的人物、事件、动作或地点擅自加入画面。',
    '只描述可见事实：区分实际动作与心理、比喻、假设、否定描述；不要把对白中提及的第三方或回忆内容画入当前镜头。',
    '角色外貌应优先沿用输入中对应角色的固定外貌资料；不得把其他角色的特征混用，也不得臆造未提供的服饰、发色、年龄或身体特征。',
    '优先输出可直接用于生图的精炼英文标签/描述，避免解释性散文、重复标签和与画面无关的元信息。',
    '若当前任务是柏宝绘分镜任务，必须保留原预设规定的多分镜输出协议：输出单个合法 JSON 对象，包含预设要求的 images/pages 与 changes 字段；不得擅自改成 yuedu 单图 positive/negative JSON，也不得丢弃角色档案变更。',
    '每个分镜的字段、position/P编号、提示词语言、角色槽位和可选说明均以原预设 schema 为准；不得自行改名、合并分镜或把多张图压成一条提示词。不要输出 Markdown 代码围栏。',
    '只有原预设明确要求 yuedu 单图提示词格式时，才使用 positive/positive_prompt、negative/negative_prompt、aspect、index、charCaptions/char_captions 等字段。',
    '不要输出完整思考过程；若原预设要求 thinking 标签，仅保留简短的结构核查摘要。',
  ].join('\n');
}

export function prepareTwinTailIllustrationMessages(
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
  model: string,
): Array<{ role: 'system' | 'user' | 'assistant'; content: string }> {
  return twinTailIllustrationRequestHook.beforeRequest!(
    messages as unknown as PipelineMessage[],
    { protocol: 'openai', model, taskKind: 'illustration-prompt', attempt: 0 },
  ) as unknown as Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
}

export const twinTailIllustrationRequestHook: ReaderRequestHook = {
  beforeRequest(messages, context: ReaderRequestContext) {
    if (context.taskKind !== 'illustration-prompt') return messages;
    if (!isTwinTailBaiBaiImageRequest(messages)) return messages;

    const alreadyInjected = messages.some((message) =>
      typeof message.content === 'string' && message.content.includes(ADAPTER_MARKER)
    );
    if (alreadyInjected) return messages;

    const instruction = buildTwinTailIllustrationCompatibilityMessage();
    const firstSystemIndex = messages.findIndex((message) =>
      message.role === 'system' || message.role === 'developer'
    );
    if (firstSystemIndex >= 0) {
      const next = [...messages];
      const target = next[firstSystemIndex];
      next[firstSystemIndex] = {
        ...target,
        content: typeof target.content === 'string'
          ? target.content + '\n\n' + instruction
          : instruction,
      };
      return next;
    }
    return [{ role: 'system', content: instruction }, ...messages];
  },
};


export interface TwinTailStoryboardFrame {
  /** Original frame/page identifier (for example P1). */
  position?: string;
  positive: string;
  negative: string;
  caption?: string;
  index?: number;
  raw: Record<string, unknown>;
}

export interface TwinTailStoryboardResult {
  frames: TwinTailStoryboardFrame[];
  changes: unknown;
  thinking?: string;
}

/**
 * Parse BaiBai-Image's multi-frame envelope without forcing it through
 * parseLlmPromptOutput (which intentionally models one yuedu queue task).
 * Unknown fields are preserved on each frame so later adapters can map
 * version-specific metadata without losing information.
 */
export function parseTwinTailStoryboardOutput(raw: string, allowNl = true): TwinTailStoryboardResult | null {
  let text = raw.trim();
  if (!text) return null;

  const thinkingMatch = text.match(/<thinking>([\s\S]*?)<\/thinking>/i);
  const thinking = thinkingMatch?.[1]?.trim() || undefined;
  text = text.replace(/<thinking>[\s\S]*?<\/thinking>/gi, '').trim();
  const fenceMatch = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fenceMatch) text = fenceMatch[1].trim();

  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;

  let parsed: Record<string, unknown>;
  try {
    const value: unknown = JSON.parse(text.slice(start, end + 1));
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    parsed = value as Record<string, unknown>;
  } catch {
    return null;
  }

  const toRecords = (value: unknown): Record<string, unknown>[] => {
    if (Array.isArray(value)) {
      return value.filter((item): item is Record<string, unknown> =>
        Boolean(item) && typeof item === 'object' && !Array.isArray(item)
      );
    }
    if (value && typeof value === 'object') {
      return Object.entries(value as Record<string, unknown>).map(([key, item]) => {
        if (item && typeof item === 'object' && !Array.isArray(item)) {
          return { position: key, ...(item as Record<string, unknown>) };
        }
        return { position: key, prompt: item };
      });
    }
    return [];
  };

  const candidates = toRecords(parsed.images).length > 0
    ? toRecords(parsed.images)
    : toRecords(parsed.pages);
  const frames = candidates.map((item, arrayIndex): TwinTailStoryboardFrame | null => {
    const prompts = item.prompts && typeof item.prompts === 'object'
      ? item.prompts as Record<string, unknown>
      : {};
    const tagValue =
      item.positive_prompt ?? item.positive ?? item.prompt ?? item.tag ??
      item.danbooru ?? prompts.positive_prompt ?? prompts.positive ?? prompts.prompt;
    const nlValue = allowNl ? (item.nl ?? prompts.nl) : undefined;
    const tag = typeof tagValue === 'string' ? tagValue.trim() : '';
    const nl = allowNl && typeof nlValue === 'string' ? nlValue.trim() : '';
    const positive = tag && nl && !tag.includes(nl) ? `${tag}, ${nl}` : tag || nl;
    const negativeValue =
      item.negative_prompt ?? item.negative ?? item.uc ??
      prompts.negative_prompt ?? prompts.negative ?? prompts.uc;
    if (!positive) return null;

    const positionValue = item.position ?? item.page ?? item.id ?? item.paragraph;
    const rawIndex = typeof item.index === 'number' ? item.index : Number(item.index);
    const index = Number.isFinite(rawIndex) && rawIndex >= 0 ? Math.floor(rawIndex) : arrayIndex;
    const captionValue = item.caption ?? item.title ?? item.description;
    return {
      ...(typeof positionValue === 'string' || typeof positionValue === 'number'
        ? { position: String(positionValue) }
        : {}),
      positive,
      negative: typeof negativeValue === 'string' ? negativeValue.trim() : '',
      ...(typeof captionValue === 'string' && captionValue.trim()
        ? { caption: captionValue.trim() }
        : {}),
      index,
      raw: item,
    };
  }).filter((frame): frame is TwinTailStoryboardFrame => frame !== null);

  if (frames.length === 0) return null;
  return {
    frames,
    changes: parsed.changes,
    ...(thinking ? { thinking } : {}),
  };
}


/**
 * TwinTail v5.6.31 can deliver BaiBai-Image output through its synthetic
 * submit_story_output tool instead of assistant message content. yuedu does
 * not execute that tool; it unwraps only the documented response string so
 * the existing storyboard parser/queue can process it.
 */
export function extractTwinTailStoryboardToolOutput(toolCalls: unknown[]): string | null {
  for (const rawCall of toolCalls) {
    if (!rawCall || typeof rawCall !== 'object') continue;
    const call = rawCall as Record<string, unknown>;
    const fn = call.function;
    if (!fn || typeof fn !== 'object') continue;
    const record = fn as Record<string, unknown>;
    if (record.name !== 'submit_story_output' || typeof record.arguments !== 'string') continue;
    try {
      const args: unknown = JSON.parse(record.arguments);
      if (!args || typeof args !== 'object' || Array.isArray(args)) continue;
      const response = (args as Record<string, unknown>).response;
      if (typeof response !== 'string') continue;
      if (parseTwinTailStoryboardOutput(response)) return response;
    } catch {
      // Ignore unrelated or malformed tool calls and let the ordinary path handle them.
    }
  }
  return null;
}

function asNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed || undefined;
}

function toAliasList(value: unknown, ownName: string): string[] {
  const rawList = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? value.split(/[,，、;；]+/)
      : [];
  const lowerName = ownName.trim().toLowerCase();
  const seen = new Set<string>();
  const aliases: string[] = [];
  for (const item of rawList) {
    if (typeof item !== 'string') continue;
    const clean = item.trim();
    if (!clean || clean.toLowerCase() === lowerName || isGenericCharacterAlias(clean)) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    aliases.push(clean);
  }
  return aliases;
}

/**
 * Convert TwinTail storyboard `changes` metadata into yuedu's standard
 * ExtractedCharacterDraft[] so character cards and continuity memory stay in sync.
 * Supports:
 * - `{ characters: [...] }`
 * - `[ { name, appearance / appearanceTags, aliases, gender, personality, history, status, note } ]`
 * - `{ "角色名": { appearance / appearanceTags, ... } | "tags string" }`
 */
export function extractCharacterDraftsFromStoryboardChanges(
  changes: unknown,
  existingCharacters: CharacterCard[]
): ExtractedCharacterDraft[] {
  if (!changes || typeof changes !== 'object') return [];

  let entries: Array<{ fallbackName?: string; item: unknown }> = [];
  if (Array.isArray(changes)) {
    entries = changes.map((item) => ({ item }));
  } else {
    const obj = changes as Record<string, unknown>;
    if (Array.isArray(obj.characters)) {
      entries = obj.characters.map((item) => ({ item }));
    } else if (obj.characters && typeof obj.characters === 'object') {
      entries = Object.entries(obj.characters as Record<string, unknown>).map(([k, item]) => ({
        fallbackName: k,
        item,
      }));
    } else {
      const reservedMetaKeys = new Set(['summary', 'note', 'notes', 'version', 'scene', 'time', 'location']);
      entries = Object.entries(obj)
        .filter(([k]) => !reservedMetaKeys.has(k.trim().toLowerCase()))
        .map(([k, item]) => ({ fallbackName: k, item }));
    }
  }

  const drafts: ExtractedCharacterDraft[] = [];
  const seenNames = new Set<string>();

  for (const { fallbackName, item } of entries) {
    if (typeof item === 'string') {
      const name = fallbackName?.trim() || '';
      const appearanceTags = item.trim();
      if (!name || !appearanceTags || isGenericCharacterAlias(name)) continue;
      const key = name.toLowerCase();
      if (seenNames.has(key)) continue;
      seenNames.add(key);
      const matched = existingCharacters.find(
        (c) =>
          c.name.trim().toLowerCase() === key ||
          c.aliases.some((a) => a.trim().toLowerCase() === key)
      );
      drafts.push({
        name: matched?.name || name,
        aliases: [],
        appearanceTags,
        note: '',
        ...(matched ? { matchedExistingId: matched.id } : {}),
      });
      continue;
    }

    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const name =
      asNonEmptyString(rec.name) ||
      asNonEmptyString(rec.character) ||
      asNonEmptyString(rec.title) ||
      asNonEmptyString(fallbackName) ||
      '';
    if (!name || isGenericCharacterAlias(name)) continue;

    const appearanceTags =
      asNonEmptyString(rec.appearanceTags) ||
      asNonEmptyString(rec.appearance_tags) ||
      asNonEmptyString(rec.appearance) ||
      asNonEmptyString(rec.tags) ||
      asNonEmptyString(rec.visual) ||
      '';
    const gender = asNonEmptyString(rec.gender);
    const personality = asNonEmptyString(rec.personality);
    const history = asNonEmptyString(rec.history) || asNonEmptyString(rec.background);
    const status = asNonEmptyString(rec.status) || asNonEmptyString(rec.state);
    const note = asNonEmptyString(rec.note) || asNonEmptyString(rec.summary) || '';
    const aliases = toAliasList(rec.aliases ?? rec.alias, name);

    if (!appearanceTags && !gender && !personality && !history && !status && !note) continue;

    const key = name.toLowerCase();
    if (seenNames.has(key)) continue;
    seenNames.add(key);

    const matched = existingCharacters.find(
      (c) =>
        c.name.trim().toLowerCase() === key ||
        c.aliases.some((a) => a.trim().toLowerCase() === key) ||
        aliases.some((a) => a.toLowerCase() === c.name.trim().toLowerCase())
    );

    drafts.push({
      name: matched?.name || name,
      aliases,
      appearanceTags,
      note,
      ...(gender ? { gender } : {}),
      ...(personality ? { personality } : {}),
      ...(history ? { history } : {}),
      ...(status ? { status } : {}),
      ...(matched ? { matchedExistingId: matched.id } : {}),
    });
  }

  return drafts;
}
