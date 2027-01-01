import type { CharacterCard } from '../types';
import type { CharacterMemoryRecord } from './characterMemory';

export interface CharacterConsistencyReference {
  text: string;
  hasExplicitAgeOrBodyFacts: boolean;
}

const AGE_PATTERNS = [
  /(?:\d{1,2}\s*(?:岁|周岁)|\b\d{1,2}[- ]year[- ]old\b|\b(?:child|children|kid|teenager|teenage|adolescent|adult|young adult|middle-aged|elderly)\b|幼儿|儿童|小孩|孩子|少年|少女|青少年|未成年|成年|中年|老年|年仅[一二三四五六七八九十百\d]{1,4}|年方[一二三四五六七八九十百\d]{1,4})/i,
];
const BODY_PATTERNS = [
  /\b(?:petite|slender|slim|thin|lean|skinny|curvy|voluptuous|buxom|muscular|athletic|stocky|broad-shouldered|large build|small frame|tall|short stature)\b|娇小|纤细|瘦削|消瘦|丰满|丰腴|健壮|壮硕|肌肉发达|高挑|矮小|身材高大|身形瘦弱|宽肩|窄肩|苗条|纤瘦|壮实|魁梧|骨感|匀称|矮胖|身高\s*\d{2,3}\s*(?:cm|厘米)?|体重\s*\d{2,3}\s*(?:kg|公斤)?|height\s*\d{2,3}\s*cm|weight\s*\d{2,3}\s*kg/i,
];

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function sourceSentences(text: string, names: string[], otherNames: string[] = []): string[] {
  const candidates = text.split(/(?<=[。！？!?；;\n])/).map((item) => item.trim()).filter(Boolean);
  const needles = names.filter(Boolean);
  const matchedIndexes = candidates.flatMap((sentence, index) =>
    needles.some((name) => new RegExp(escapeRegExp(name), 'i').test(sentence)) ? [index] : []
  );
  const selected = new Set<number>();
  matchedIndexes.forEach((index) => {
    selected.add(index);
    for (const adjacent of [index - 1, index + 1]) {
      const sentence = candidates[adjacent];
      if (!sentence || otherNames.some((name) => name && new RegExp(escapeRegExp(name), 'i').test(sentence))) continue;
      if (AGE_PATTERNS.some((pattern) => pattern.test(sentence)) || BODY_PATTERNS.some((pattern) => pattern.test(sentence))) {
        selected.add(adjacent);
      }
    }
  });
  return [...selected].sort((a, b) => a - b).map((index) => candidates[index]).slice(0, 8);
}

function profileText(character: CharacterCard, memory?: CharacterMemoryRecord): string {
  return [
    character.appearanceDescriptionZh,
    character.appearanceTags,
    character.note,
    memory?.appearance,
  ].filter((value): value is string => typeof value === 'string' && value.trim().length > 0).join('；');
}

/** Build an evidence-only reference. Unknown age/body facts are deliberately left unknown. */
export function buildCharacterConsistencyReference(
  targetText: string,
  characters: CharacterCard[],
  memoryRecords: CharacterMemoryRecord[] = [],
): CharacterConsistencyReference {
  if (characters.length === 0) return { text: '', hasExplicitAgeOrBodyFacts: false };
  const rows: string[] = [];
  let hasExplicitAgeOrBodyFacts = false;
  const allNames = characters.flatMap((character) => [character.name, ...(character.aliases || [])]).filter(Boolean);
  for (const character of characters) {
    const aliases = [character.name, ...(character.aliases || [])].map((name) => name.trim()).filter(Boolean);
    const otherNames = allNames.filter((name) => !aliases.includes(name));
    const sentences = sourceSentences(targetText, aliases, otherNames);
    const memory = memoryRecords.find((record) => record.characterId === character.id);
    const profile = profileText(character, memory);
    const ageStoryEvidence = sentences.filter((value) => AGE_PATTERNS.some((pattern) => pattern.test(value)));
    const ageProfileEvidence = profile && AGE_PATTERNS.some((pattern) => pattern.test(profile)) ? [profile] : [];
    const bodyStoryEvidence = sentences.filter((value) => BODY_PATTERNS.some((pattern) => pattern.test(value)));
    const bodyProfileEvidence = profile && BODY_PATTERNS.some((pattern) => pattern.test(profile)) ? [profile] : [];
    if (ageStoryEvidence.length || ageProfileEvidence.length || bodyStoryEvidence.length || bodyProfileEvidence.length) {
      hasExplicitAgeOrBodyFacts = true;
    }
    rows.push([
      '角色：' + character.name,
      '正文中与该角色直接关联的原文：' + (sentences.join(' | ') || '本段未找到直接点名句；不得仅凭其他角色线索推断。'),
      '正文年龄证据（最高优先级）：' + (ageStoryEvidence.join(' | ') || '正文没有明确年龄/年龄阶段证据。'),
      '角色卡年龄证据（仅作辅助，若与正文冲突则服从正文）：' + (ageProfileEvidence.join(' | ') || '角色卡没有明确年龄/年龄阶段证据。'),
      '角色卡/连续性外貌资料：' + (profile || '暂无明确资料'),
      '正文体型证据：' + (bodyStoryEvidence.join(' | ') || '正文没有明确体型证据。'),
      '角色卡体型证据（仅作辅助，若与正文冲突则服从正文）：' + (bodyProfileEvidence.join(' | ') || '角色卡没有明确体型证据。'),
    ].join('\n'));
  }
  return {
    text: [
      '【本次生成的角色年龄与体型基准｜只依据明确证据】',
      '以下资料是生成前建立的逐角色基准。正文明确设定优先，其次是角色卡与本书连续性记忆；不同角色的资料不得互相套用。',
      '年龄或体型没有明确证据时必须标记为未知，不得推测成年、未成年、成熟外观或具体身材。',
      '不得为了通过内容审核而改变角色年龄，也不得把未成年角色改写成成年人；本校验不用于规避任何服务商安全规则。',
      rows.join('\n\n'),
    ].join('\n\n'),
    hasExplicitAgeOrBodyFacts,
  };
}

function parseJsonObject(raw: string): Record<string, unknown> | null {
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const value: unknown = JSON.parse(raw.slice(start, end + 1));
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

function promptFields(): string[] {
  return ['positive_prompt', 'positive', 'prompt', 'tag', 'danbooru', 'nl'];
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(stableStringify).join(',') + ']';
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return '{' + Object.keys(record).sort().map((key) => JSON.stringify(key) + ':' + stableStringify(record[key])).join(',') + '}';
  }
  return JSON.stringify(value) ?? String(value);
}

function isAppearanceChange(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const field = String((value as Record<string, unknown>).field || '').trim().toLowerCase();
  return ['appearance', 'appearance_tags', 'appearancetags', 'traits', 'appearance_description', 'appearance_description_zh', 'appearance_zh'].includes(field);
}

function mergeAppearanceChanges(original: unknown, corrected: unknown): unknown[] | null {
  if (!Array.isArray(original) || !Array.isArray(corrected) || original.length !== corrected.length) return null;
  const merged: unknown[] = [];
  for (let index = 0; index < original.length; index += 1) {
    const source = original[index];
    const revised = corrected[index];
    if (!source || typeof source !== 'object' || Array.isArray(source) ||
        !revised || typeof revised !== 'object' || Array.isArray(revised)) return null;
    const current = source as Record<string, unknown>;
    const update = revised as Record<string, unknown>;
    if (stableStringify(current.name ?? null) !== stableStringify(update.name ?? null) ||
        stableStringify(current.field ?? null) !== stableStringify(update.field ?? null)) return null;
    if (isAppearanceChange(current)) {
      const currentOther = { ...current }; delete currentOther.value;
      const updateOther = { ...update }; delete updateOther.value;
      if (stableStringify(currentOther) !== stableStringify(updateOther)) return null;
      merged.push(typeof update.value === 'string' ? { ...current, value: update.value } : source);
    } else {
      if (stableStringify(current) !== stableStringify(update)) return null;
      merged.push(source);
    }
  }
  return merged;
}

/**
 * Merge only prompt text and permitted appearance corrections. Frame counts, clothing,
 * tattoo changes, metadata and character identities remain untouched.
 */
export function mergeCharacterConsistencyCorrection(
  originalRaw: string,
  correctedRaw: string,
  storyboard: boolean,
): string | null {
  const original = parseJsonObject(originalRaw);
  const corrected = parseJsonObject(correctedRaw);
  if (!original || !corrected) return null;

  if (storyboard) {
    const collectionKey = Array.isArray(original.images) ? 'images' : Array.isArray(original.pages) ? 'pages' : '';
    if (!collectionKey || !Array.isArray(corrected[collectionKey])) return null;
    const sourceFrames = original[collectionKey] as unknown[];
    const revisedFrames = corrected[collectionKey] as unknown[];
    if (sourceFrames.length === 0 || sourceFrames.length !== revisedFrames.length) return null;
    const mergedChanges = original.changes == null && corrected.changes == null
      ? original.changes
      : mergeAppearanceChanges(original.changes, corrected.changes);
    if (original.changes != null && !mergedChanges) return null;
    if (original.changes == null && corrected.changes != null) return null;
    const mergedFrames = sourceFrames.map((source, index) => {
      if (!source || typeof source !== 'object' || Array.isArray(source)) return source;
      const revised = revisedFrames[index];
      if (!revised || typeof revised !== 'object' || Array.isArray(revised)) return source;
      const next = { ...(source as Record<string, unknown>) };
      const revisedRecord = revised as Record<string, unknown>;
      for (const identityKey of ['position', 'page', 'id', 'paragraph', 'index']) {
        if (stableStringify((source as Record<string, unknown>)[identityKey] ?? null) !== stableStringify(revisedRecord[identityKey] ?? null)) {
          return source;
        }
      }
      for (const key of promptFields()) {
        if (typeof revisedRecord[key] === 'string') next[key] = revisedRecord[key];
      }
      if (next.prompts && typeof next.prompts === 'object' && revisedRecord.prompts && typeof revisedRecord.prompts === 'object') {
        const prompts = { ...(next.prompts as Record<string, unknown>) };
        const revisedPrompts = revisedRecord.prompts as Record<string, unknown>;
        for (const key of promptFields()) if (typeof revisedPrompts[key] === 'string') prompts[key] = revisedPrompts[key];
        next.prompts = prompts;
      }
      if (Array.isArray(next.characters) && Array.isArray(revisedRecord.characters)) {
        const revisedCharacters = revisedRecord.characters as unknown[];
        next.characters = (next.characters as unknown[]).map((character) => {
          if (!character || typeof character !== 'object' || Array.isArray(character)) return character;
          const current = character as Record<string, unknown>;
          const match = revisedCharacters.find((candidate) => candidate && typeof candidate === 'object' && !Array.isArray(candidate) &&
            String((candidate as Record<string, unknown>).name || '') === String(current.name || ''));
          if (!match || typeof (match as Record<string, unknown>).tag !== 'string') return character;
          return { ...current, tag: (match as Record<string, unknown>).tag };
        });
      }
      return next;
    });
    return JSON.stringify({ ...original, [collectionKey]: mergedFrames, ...(Array.isArray(mergedChanges) ? { changes: mergedChanges } : {}) });
  }

  const next = { ...original };
  const keys = ['positive', 'positive_prompt', 'prompt', 'tag', 'nl'];
  let changedField = false;
  for (const key of keys) {
    if (typeof corrected[key] === 'string' && typeof original[key] === 'string') {
      next[key] = corrected[key];
      changedField = true;
    }
  }
  if (Array.isArray(original.charCaptions) && Array.isArray(corrected.charCaptions) &&
      original.charCaptions.length === corrected.charCaptions.length) {
    next.charCaptions = (original.charCaptions as unknown[]).map((item, index) => {
      const revised = (corrected.charCaptions as unknown[])[index];
      if (!item || typeof item !== 'object' || Array.isArray(item) || !revised || typeof revised !== 'object' || Array.isArray(revised)) return item;
      const current = item as Record<string, unknown>;
      const update = revised as Record<string, unknown>;
      if (String(current.name || '') !== String(update.name || '')) return item;
      if (typeof update.caption !== 'string') return item;
      changedField = true;
      return { ...current, caption: update.caption };
    });
  }
  if (!changedField) return null;
  return JSON.stringify(next);
}

export function buildCharacterConsistencyAuditMessages(
  reference: string,
  originalOutput: string,
): { role: 'system' | 'user'; content: string }[] {
  return [
    {
      role: 'system',
      content: [
        '你是插图提示词的角色设定一致性复核器，不负责重新创作画面。',
        '只检查并修正每个角色的年龄/年龄阶段、身高和体型描述是否违背给定基准。仅在基准有明确证据且输出存在明确冲突时修改。',
        '不得推测未知年龄或体型；不得把儿童、青少年或其他未成年角色改成成年人，也不得把成年人改成未成年人。',
        '不得为了通过审核改变年龄、身体发育阶段或外貌；不得新增裸露、性行为或任何性化内容；不得弱化、隐藏或规避服务商安全审核。',
        '只修改必要的年龄/体型词句，保留动作、姿势、镜头、服装、画风、光影、场景、分镜顺序和所有无关标签。',
        '严格保留输入 JSON 的顶层结构、字段名称、分镜数量、分镜顺序、角色名称、服装/纹身等 changes 项、负面提示词和所有元数据。只有 changes 中明确属于 appearance/appearance_tags/appearance_description 的 value 可以为修正年龄或体型而作最小修改；其他 changes 项必须原样保留。不要添加说明或 Markdown 围栏。',
        '如果没有明确冲突，原样返回输入 JSON。输出必须是完整 JSON。',
      ].join('\n'),
    },
    {
      role: 'user',
      content: reference + '\n\n【待复核的原始模型输出 JSON】\n' + originalOutput,
    },
  ];
}
