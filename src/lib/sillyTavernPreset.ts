import type { PromptBlock, PromptPreset, PromptRole } from '../types';

export interface SillyTavernParsedItem {
  identifier: string;
  title: string;
  role: PromptRole;
  content: string;
  enabled: boolean;
  isMarker: boolean;
  defaultSelected: boolean;
}

export interface SillyTavernImportPreview {
  presetName: string;
  items: SillyTavernParsedItem[];
  orderSource: string;
}

interface RawSTPrompt {
  identifier?: unknown;
  name?: unknown;
  role?: unknown;
  content?: unknown;
  enabled?: unknown;
  marker?: unknown;
  system_prompt?: unknown;
}

interface RawSTOrderEntry {
  identifier?: unknown;
  enabled?: unknown;
}

interface RawSTOrderGroup {
  character_id?: unknown;
  order?: unknown;
}

const KNOWN_ST_MARKERS = new Set([
  'worldInfoBefore',
  'worldInfoAfter',
  'charDescription',
  'charPersonality',
  'scenario',
  'dialogueExamples',
  'chatHistory',
  'personaDescription',
]);

function normalizeRole(raw: unknown): PromptRole {
  const value = typeof raw === 'string' ? raw.toLowerCase().trim() : '';
  if (value === 'user' || value === 'assistant') return value;
  return 'system';
}

export function stripSillyTavernMacros(content: string): string {
  return content
    .replace(/\{\{\/\/[\s\S]*?\}\}/g, '')
    .replace(/\{\{\s*trim\s*\}\}/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function isSillyTavernPresetJson(data: unknown): boolean {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
  const obj = data as Record<string, unknown>;
  // Native inkframe presets have `presets` or `blocks`
  if (Array.isArray(obj.presets) || Array.isArray(obj.blocks)) return false;
  return Array.isArray(obj.prompts);
}

export function parseSillyTavernPreset(
  data: unknown,
  fallbackName = '导入的酒馆预设'
): SillyTavernImportPreview {
  if (!isSillyTavernPresetJson(data)) {
    throw new Error('JSON 中未找到有效的酒馆 prompts 数组');
  }

  const obj = data as Record<string, unknown>;
  const rawPrompts = obj.prompts as RawSTPrompt[];
  const byId = new Map<string, RawSTPrompt>();
  const orderedIds: string[] = [];

  for (let i = 0; i < rawPrompts.length; i += 1) {
    const p = rawPrompts[i];
    if (!p || typeof p !== 'object') continue;
    const id =
      typeof p.identifier === 'string' && p.identifier.trim()
        ? p.identifier.trim()
        : `st-item-${i}`;
    byId.set(id, p);
    orderedIds.push(id);
  }

  const enabledOverride = new Map<string, boolean>();
  const resolvedOrder: string[] = [];
  let orderSource = 'prompts 数组顺序';

  if (Array.isArray(obj.prompt_order) && obj.prompt_order.length > 0) {
    const first = obj.prompt_order[0] as Record<string, unknown> | undefined;
    let selectedEntries: RawSTOrderEntry[] | null = null;

    if (first && typeof first === 'object' && Array.isArray(first.order)) {
      const groups = obj.prompt_order as RawSTOrderGroup[];
      // Prefer global SillyTavern character_id 100001; otherwise pick longest order list
      const globalGroup = groups.find((g) => Number(g?.character_id) === 100001 && Array.isArray(g.order));
      const chosenGroup =
        globalGroup ||
        [...groups]
          .filter((g) => Array.isArray(g?.order))
          .sort((a, b) => ((b.order as unknown[]).length || 0) - ((a.order as unknown[]).length || 0))[0];

      if (chosenGroup && Array.isArray(chosenGroup.order)) {
        selectedEntries = chosenGroup.order as RawSTOrderEntry[];
        const cid = chosenGroup.character_id !== undefined ? String(chosenGroup.character_id) : '默认';
        orderSource = `prompt_order (${cid})`;
      }
    } else if (first && typeof first === 'object' && 'identifier' in first) {
      selectedEntries = obj.prompt_order as RawSTOrderEntry[];
      orderSource = 'prompt_order';
    }

    if (selectedEntries) {
      for (const entry of selectedEntries) {
        if (!entry || typeof entry !== 'object') continue;
        const id = typeof entry.identifier === 'string' ? entry.identifier.trim() : '';
        if (!id || !byId.has(id)) continue;
        if (!resolvedOrder.includes(id)) {
          resolvedOrder.push(id);
        }
        if (typeof entry.enabled === 'boolean') {
          enabledOverride.set(id, entry.enabled);
        }
      }
    }
  }

  // Append any prompts not referenced in prompt_order so nothing is silently lost
  const inOrderSet = new Set(resolvedOrder);
  for (const id of orderedIds) {
    if (!inOrderSet.has(id)) {
      resolvedOrder.push(id);
    }
  }

  const items: SillyTavernParsedItem[] = resolvedOrder.map((id, idx) => {
    const raw = byId.get(id)!;
    const rawTitle =
      typeof raw.name === 'string' && raw.name.trim()
        ? raw.name.trim()
        : id || `条目 ${idx + 1}`;
    const content = typeof raw.content === 'string' ? raw.content : '';
    const isMarker = raw.marker === true || KNOWN_ST_MARKERS.has(id);
    const hasOrderOverride = enabledOverride.has(id);
    const enabled = hasOrderOverride
      ? Boolean(enabledOverride.get(id))
      : raw.enabled !== false;
    const defaultSelected = enabled && !isMarker && content.trim().length > 0 && inOrderSet.has(id || '') ? true : enabled && !isMarker && content.trim().length > 0 && orderSource === 'prompts 数组顺序';

    return {
      identifier: id,
      title: rawTitle,
      role: normalizeRole(raw.role),
      content,
      enabled,
      isMarker,
      defaultSelected,
    };
  });

  const rawName = typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : fallbackName;

  return {
    presetName: rawName.replace(/\.json$/i, ''),
    items,
    orderSource,
  };
}

export function buildPresetFromSillyTavernSelection(params: {
  name: string;
  items: SillyTavernParsedItem[];
  selectedIdentifiers: Set<string>;
  cleanMacros: boolean;
  appendProtocolBlocks: boolean;
  makeId: (prefix: string) => string;
}): PromptPreset {
  const { name, items, selectedIdentifiers, cleanMacros, appendProtocolBlocks, makeId } = params;

  const blocks: PromptBlock[] = [];
  let hasSelectionVar = false;

  for (const item of items) {
    if (!selectedIdentifiers.has(item.identifier)) continue;
    const content = cleanMacros ? stripSillyTavernMacros(item.content) : item.content.trim();
    if (!content) continue;
    if (/\{\{\s*selection\s*\}\}/.test(content)) {
      hasSelectionVar = true;
    }
    blocks.push({
      id: makeId('blk'),
      title: item.title,
      role: item.role,
      content,
      enabled: true,
      modeFilter: 'all',
      source: 'sillytavern',
    });
  }

  if (appendProtocolBlocks && !hasSelectionVar) {
    blocks.push({
      id: makeId('blk'),
      title: '小说上下文与角色变量',
      role: 'user',
      enabled: true,
      modeFilter: 'all',
      source: 'native',
      content: [
        '【提示词模式】{{mode}}',
        '【当前画风参考】{{style}}',
        '',
        '【出场角色外观档案】',
        '{{characters}}',
        '',
        '【前后文语境】',
        '{{context}}',
        '',
        '【需要配图的目标正文】',
        '{{selection}}',
      ].join('\n'),
    });
    blocks.push({
      id: makeId('blk'),
      title: '输出格式约束（墨绘阅读 JSON）',
      role: 'user',
      enabled: true,
      modeFilter: 'all',
      source: 'native',
      content:
        '请严格返回如下 JSON 格式，不要附加额外解释或空内容：\n{\n  "positive": "最终英文正面提示词",\n  "negative": "需要额外避免的英文元素（可留空）",\n  "aspect": "portrait 或 landscape 或 square",\n  "characters": [\n    { "name": "新增或外貌有变化的角色原名", "aliases": ["别名"], "appearanceTags": "最新完整英文外貌标签", "note": "简短中文说明" }\n  ]\n}',
    });
  }

  return {
    id: makeId('preset'),
    name: name.trim() || '导入的酒馆预设',
    description: `从酒馆预设导入（共 ${blocks.length} 条）`,
    blocks,
    stPlacement: 'before',
  };
}
