import type { CharacterCard, CharacterOutfit, PromptMode } from '../types';
import { closeTruncatedJson } from './responseRecovery';
import { isGenericCharacterAlias } from './promptBuilder';
import type { CharacterMemoryRecord } from './characterMemory';

export interface ExtractedCharacterDraft {
  name: string;
  aliases: string[];
  appearanceTags: string;
  appearanceDescriptionZh?: string;
  visualTextDetails?: string;
  note: string;
  gender?: string;
  personality?: string;
  history?: string;
  status?: string;
  matchedExistingId?: string;
  outfits?: CharacterOutfit[];
}

export function buildCharacterExtractionMessages(params: {
  text: string;
  existingCharacters: CharacterCard[];
  promptMode: PromptMode;
}) {
  const { text, existingCharacters, promptMode } = params;
  const existingSummary =
    existingCharacters.length > 0
      ? existingCharacters
          .map((c) => `- ${c.name}（别名：${c.aliases.join('、') || '无'}）：英文提示词=${c.appearanceTags || '空'}；中文外貌介绍=${c.appearanceDescriptionZh || '空'}；固定视觉特征=${c.visualTextDetails || '空'}；服装档案=${(c.outfits || []).map((o) => `${o.name}：${o.description}`).join('；') || '空'}`)
          .join('\n')
      : '（当前暂无已录入角色）';

  const formatInstruction =
    promptMode === 'natural'
      ? 'appearanceTags 请以英文 Danbooru 标签为主（逗号分隔，如 1girl, silver hair, blue eyes, navy cape），可按需补充简短英文自然语言短语描述固定外貌与常见服饰。'
      : 'appearanceTags 请用英文 Danbooru 标签（逗号分隔），如 1girl, silver hair, blue eyes, navy cape。';

  return [
    {
      role: 'system' as const,
      content: [
        '你是一个小说角色外观档案整理助手。',
        '请阅读提供的小说文本，提取或更新有视觉描写的重要角色（忽略一笔带过的路人）。',
        formatInstruction,
        '必须逐项检查已有角色卡是否完整：英文提示词、中文自然语言外貌介绍、固定视觉特征（纹身/淫纹/胎记/符文等）、服装档案分别检查，不能因为其中一个字段有内容就视为完整。旧角色卡字段为空时，只要本次正文或可靠的已有章节资料能确认，就补齐缺失字段。',
        '已有角色即使本次没有外貌变化，只要某个字段缺失且正文提供了依据，也要返回该角色的补全结果。只有姓名、性别标签或泛化词不构成有效外貌资料。',
        '中文外貌介绍 appearanceDescriptionZh 使用自然中文完整描述稳定外貌；appearanceTags 使用英文生图标签。两者应互相对应，但不得为了凑完整度编造正文未提供的细节。',
        'visualTextDetails 保存角色长期存在的纹身、淫纹、胎记、符文、身体印记等，需写明位置、形状/图案、颜色及可确认的细节。只要正文明确说明角色已经具有该固定特征，即使不是本章新出现，也要补录。衣物遮挡或本章未提及不能视为消失；只有正文明确永久去除才可清空。',
        '服装档案允许灵活补充和完善：已有服装同名时直接完善描述；发现另一套明确服装时可新增，最多四套。颜色、材质、款式、配件等明确细节可以更新原档案；不要因为轻微状态变化而拒绝更新。',
        '如果旧角色卡已有信息比本次输出更详细，不得用简短内容覆盖。已有资料与本次正文冲突时，仅修改正文明确发生变化的部分。',
        '请严格返回 JSON 数组（不要包含多余说明），每项格式：',
        '[{"name":"角色全名","aliases":["常见简称"],"appearanceTags":"完整英文生图标签","appearanceDescriptionZh":"完整中文固定外貌介绍","visualTextDetails":"固定纹身/淫纹/胎记/符文等，含位置和图案","outfits":[{"name":"服装名称","description":"详细服装描述"}],"gender":"明确时填写","personality":"正文明确体现的稳定性格","history":"正文明确交代的经历背景","status":"本次正文结束时的状态","note":"简短中文说明"}]',
        'gender、personality、history、status 均为可选字段；正文没有明确依据时留空或省略，不要推测、补写。',
      ].join('\n'),
    },
    {
      role: 'user' as const,
      content: `【已有角色档案】\n${existingSummary}\n\n【需要扫描的小说正文】\n${text.slice(0, 12000)}`,
    },
  ];
}

export function parseExtractedCharacters(
  raw: string,
  existingCharacters: CharacterCard[]
): ExtractedCharacterDraft[] {
  const stripped = raw
    .trim()
    .replace(/<thinking>[\s\S]*?<\/thinking>/gi, '')
    .trim();
  const fenceMatch = stripped.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  let candidate = fenceMatch ? fenceMatch[1].trim() : stripped;
  const recoveredJson = closeTruncatedJson(candidate);
  if (recoveredJson.changed) candidate = recoveredJson.text;
  const start = candidate.indexOf('[');
  const end = candidate.lastIndexOf(']');
  if (start === -1 || end <= start) {
    throw new Error('模型未返回有效的 JSON 角色数组');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(candidate.slice(start, end + 1));
  } catch {
    throw new Error('解析 AI 返回的角色 JSON 失败');
  }
  if (!Array.isArray(parsed)) {
    throw new Error('角色提取结果不是数组格式');
  }

  const results: ExtractedCharacterDraft[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const name = typeof rec.name === 'string' ? rec.name.trim() : '';
    const appearanceTags = typeof rec.appearanceTags === 'string' ? rec.appearanceTags.trim() : '';
    const appearanceDescriptionZh = typeof rec.appearanceDescriptionZh === 'string' ? rec.appearanceDescriptionZh.trim().slice(0, 2400) : '';
    const visualTextDetails = typeof rec.visualTextDetails === 'string' ? rec.visualTextDetails.trim().slice(0, 2000) : '';
    if (!name || (!hasSpecificAppearance(appearanceTags) && !appearanceDescriptionZh && !visualTextDetails && !Array.isArray(rec.outfits))) continue;
    const aliases = Array.isArray(rec.aliases)
      ? rec.aliases.map((a) => (typeof a === 'string' ? a.trim() : '')).filter(Boolean)
      : [];
    const note = typeof rec.note === 'string' ? rec.note.trim() : '';
    const gender = typeof rec.gender === 'string' ? rec.gender.trim() : '';
    const personality = typeof rec.personality === 'string' ? rec.personality.trim() : '';
    const history = typeof rec.history === 'string' ? rec.history.trim() : '';
    const status = typeof rec.status === 'string' ? rec.status.trim() : '';
    const outfits: CharacterOutfit[] = Array.isArray(rec.outfits)
      ? rec.outfits.slice(0, 4).flatMap((value, index) => {
          if (!value || typeof value !== 'object') return [];
          const outfit = value as Record<string, unknown>;
          const outfitName = typeof outfit.name === 'string' ? outfit.name.trim() : '';
          const description = typeof outfit.description === 'string' ? outfit.description.trim() : '';
          if (!outfitName || !description) return [];
          const id = typeof outfit.id === 'string' && outfit.id.trim()
            ? outfit.id.trim()
            : `outfit-${index + 1}-${outfitName.replace(/[^\p{L}\p{N}-]/gu, '').slice(0, 24)}`;
          return [{ id, name: outfitName, description }];
        })
      : [];

    const matched = existingCharacters.find(
      (c) =>
        c.name === name ||
        c.aliases.includes(name) ||
        aliases.some((a) => a === c.name || c.aliases.includes(a))
    );

    results.push({
      name,
      aliases: Array.from(new Set(aliases.filter((a) => a !== name))),
      appearanceTags,
      ...(appearanceDescriptionZh ? { appearanceDescriptionZh } : {}),
      ...(visualTextDetails ? { visualTextDetails } : {}),
      note,
      ...(gender ? { gender } : {}),
      ...(personality ? { personality } : {}),
      ...(history ? { history } : {}),
      ...(status ? { status } : {}),
      matchedExistingId: matched?.id,
      ...(outfits.length ? { outfits } : {}),
    });
  }

  return results;
}


export interface TwinTailCharacterChangeReviewItem {
  name: string;
  aliases: string[];
  appearanceTags?: string;
  gender?: string;
  personality?: string;
  history?: string;
  status?: string;
  note?: string;
  matchStatus: 'matched' | 'new' | 'ambiguous';
  matchedExistingId?: string;
  matchCandidates: Array<{ id: string; name: string }>;
}

/**
 * Convert the preset's changes.characters[] into a read-only review.
 * Matching is deliberately exact (case-insensitive name/alias equality only).
 * Ambiguous matches remain unresolved; this helper never mutates character cards.
 */
export function buildTwinTailCharacterChangeReview(
  changes: unknown,
  existingCharacters: CharacterCard[],
  bookId: string
): TwinTailCharacterChangeReviewItem[] {
  if (!changes || typeof changes !== 'object' || Array.isArray(changes)) return [];
  const rawCharacters = (changes as Record<string, unknown>).characters;
  if (!Array.isArray(rawCharacters)) return [];

  const scoped = existingCharacters.filter((character) => !character.bookId || character.bookId === bookId);
  const clean = (value: unknown, maxLength: number) =>
    typeof value === 'string' ? value.trim().slice(0, maxLength) : '';
  const normalize = (value: string) => value.trim().toLocaleLowerCase();

  return rawCharacters.flatMap((entry): TwinTailCharacterChangeReviewItem[] => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return [];
    const record = entry as Record<string, unknown>;
    const name = clean(record.name, 200);
    if (!name) return [];
    const aliases = Array.isArray(record.aliases)
      ? [...new Set(record.aliases
          .map((value) => clean(value, 120))
          .filter((value) => value && !isGenericCharacterAlias(value) && normalize(value) !== normalize(name)))]
      : [];
    const incomingNames = new Set([name, ...aliases].map(normalize));
    const candidates = scoped.filter((character) => {
      const knownNames = [character.name, ...character.aliases].map(normalize);
      return knownNames.some((known) => incomingNames.has(known));
    }).map((character) => ({ id: character.id, name: character.name }));

    const matchStatus = candidates.length === 1 ? 'matched' : candidates.length > 1 ? 'ambiguous' : 'new';
    const optional = (key: string, maxLength = 4000) => {
      const value = clean(record[key], maxLength);
      return value ? { [key]: value } : {};
    };
    return [{
      name,
      aliases,
      ...optional('appearanceTags'),
      ...optional('gender', 40),
      ...optional('personality'),
      ...optional('history'),
      ...optional('status'),
      ...optional('note', 1000),
      matchStatus,
      ...(matchStatus === 'matched' ? { matchedExistingId: candidates[0].id } : {}),
      matchCandidates: candidates,
    }];
  });
}

export interface VisualTextChangeDraft {
  id: string;
  name: string;
  action: 'add' | 'update' | 'remove';
  details?: string;
  reason: string;
  currentDetails: string;
  matchStatus: 'matched' | 'ambiguous' | 'unmatched';
  matchedExistingId?: string;
  matchCandidates: Array<{ id: string; name: string }>;
}

/**
 * Parse review-only fixed-mark changes from the same AI extraction response.
 * This never mutates a character card; the caller must ask the user to confirm.
 */
export function parseVisualTextChangesFromRaw(
  raw: string,
  existingCharacters: CharacterCard[],
  bookId: string
): VisualTextChangeDraft[] {
  const stripped = raw.trim().replace(/<thinking>[\s\S]*?<\/thinking>/gi, '').trim();
  const fenceMatch = stripped.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  let candidate = fenceMatch ? fenceMatch[1].trim() : stripped;
  const recoveredJson = closeTruncatedJson(candidate);
  if (recoveredJson.changed) candidate = recoveredJson.text;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start < 0 || end <= start) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(candidate.slice(start, end + 1));
  } catch {
    return [];
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return [];
  const root = parsed as Record<string, unknown>;
  const rawChanges = root.visualTextChanges ?? root.visual_text_changes;
  if (!Array.isArray(rawChanges)) return [];

  const scoped = existingCharacters.filter((character) => !character.bookId || character.bookId === bookId);
  const clean = (value: unknown, maxLength: number) =>
    typeof value === 'string' ? value.trim().slice(0, maxLength) : '';
  const normalize = (value: string) => value.trim().toLocaleLowerCase();

  return rawChanges.flatMap((entry, index): VisualTextChangeDraft[] => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return [];
    const record = entry as Record<string, unknown>;
    const name = clean(record.name, 200);
    const actionRaw = clean(record.action, 20).toLowerCase();
    const action: VisualTextChangeDraft['action'] | null = actionRaw === 'add' || actionRaw === 'update' || actionRaw === 'remove'
      ? actionRaw as VisualTextChangeDraft['action']
      : null;
    const details = clean(record.details ?? record.visualTextDetails, 2000);
    const reason = clean(record.reason, 600);
    if (!name || !action || !reason) return [];
    if ((action === 'add' || action === 'update') && !details) return [];
    // Removal requires explicit disappearance/removal evidence in the model's cited reason.
    // Being covered, unseen, or simply unmentioned must never clear a persistent record.
    if (action === 'remove' && !/(洗去|抹去|抹除|擦除|解除|去除|剥除|永久移除|永久消失|不复存在|被毁掉|removed|erased|washed off|cleansed|permanently gone|no longer exists|lifted)/i.test(reason)) return [];

    const names = new Set([name].map(normalize));
    const matches = scoped.filter((character) =>
      [character.name, ...character.aliases].some((known) => names.has(normalize(known)))
    );
    const matchStatus = matches.length === 1 ? 'matched' : matches.length > 1 ? 'ambiguous' : 'unmatched';
    const matched = matches.length === 1 ? matches[0] : undefined;
    const currentDetails = matched?.visualTextDetails?.trim() || '';

    // Ignore stale or contradictory model suggestions; absence of a record means no change.
    if (action === 'add' && currentDetails) return [];
    if (action === 'update' && (!currentDetails || currentDetails === details)) return [];
    if (action === 'remove' && !currentDetails) return [];

    return [{
      id: `visual-text-${Date.now().toString(36)}-${index}-${Math.random().toString(36).slice(2, 6)}`,
      name,
      action,
      ...(details && action !== 'remove' ? { details } : {}),
      reason,
      currentDetails,
      matchStatus,
      ...(matched ? { matchedExistingId: matched.id } : {}),
      matchCandidates: matches.map((character) => ({ id: character.id, name: character.name })),
    }];
  });
}

export interface CharacterSyncRankOptions {
  priorityIds?: Iterable<string>;
  memoryRecords?: CharacterMemoryRecord[];
  chapterIndex?: number;
  limit?: number;
}

/**
 * 与记忆召回一致的排序策略：
 * 1) 本段直接命中与前后文候选角色最优先
 * 2) 已锁定角色优先
 * 3) 离当前章节最近出场的角色优先（再按最近更新时间戳）
 */
export function rankCharactersForSync(
  existingCharacters: CharacterCard[],
  options: CharacterSyncRankOptions = {}
): CharacterCard[] {
  const limit = Math.max(1, Math.min(100, options.limit ?? 30));
  if (existingCharacters.length <= limit) return existingCharacters;
  const prioritySet = new Set(options.priorityIds || []);
  const memByCharId = new Map<string, CharacterMemoryRecord>();
  for (const r of options.memoryRecords || []) {
    const prev = memByCharId.get(r.characterId);
    if (!prev || r.lastSeenAt > prev.lastSeenAt) {
      memByCharId.set(r.characterId, r);
    }
  }
  const hasChapter = typeof options.chapterIndex === 'number' && Number.isFinite(options.chapterIndex);
  const currentCh = hasChapter ? (options.chapterIndex as number) : 0;

  return [...existingCharacters]
    .sort((a, b) => {
      const pa = prioritySet.has(a.id) ? 0 : 1;
      const pb = prioritySet.has(b.id) ? 0 : 1;
      if (pa !== pb) return pa - pb;
      const ma = memByCharId.get(a.id);
      const mb = memByCharId.get(b.id);
      const la = ma?.locked ? 0 : 1;
      const lb = mb?.locked ? 0 : 1;
      if (la !== lb) return la - lb;
      if (hasChapter) {
        const da = ma?.lastSeenChapter == null ? Number.MAX_SAFE_INTEGER : Math.abs(currentCh - ma.lastSeenChapter);
        const db = mb?.lastSeenChapter == null ? Number.MAX_SAFE_INTEGER : Math.abs(currentCh - mb.lastSeenChapter);
        if (da !== db) return da - db;
      }
      return (mb?.lastSeenAt || 0) - (ma?.lastSeenAt || 0);
    })
    .slice(0, limit);
}

/**
 * Keep ordinary appearance-tag synchronization isolated from prompt compilation.
 * The model returns only the final tag set; its private reasoning is not part of the schema.
 */
function buildCharacterTagUpdateInstruction(formatHint: string, summary: string): string {
  return [
    '【角色标签更新模块】',
    '请在同一次生图分析中完成角色标签核对，不要另发请求，也不要输出思维链或分析过程。',
    '在返回 JSON 根对象中附加可选字段 "characters"；无变化时省略或返回 []。每个角色单独一项。',
    `新增角色的 appearanceTags 使用${formatHint}；已有角色发生变化时，输出合并后的最新完整 appearanceTags，而不是只输出增量。`,
    '将正文明确的新外貌特征合并进旧标签；保留未被正文改变的固有特征。没有依据的特征不猜测，不得用短标签覆盖已有详细标签。',
    '必须区分长期外貌与当前画面状态：永久发色、瞳色、体貌等可更新角色卡；当前服装、妆容、姿势、表情、伤口、湿发等只用于本次画面，除非正文明确说明是长期变化。',
    '纹身、胎记、文字、符文、淫纹和印记属于角色固定视觉特征，正文有明确依据时直接补入 characters.visualTextDetails；不能只放在章节记忆或待审核列表。',
    '图片提示词必须直接采用本次分析得到的最新角色外貌；新外貌与旧角色卡冲突时，以正文明确的新设定为准，同时保留未改变的特征。',
    '每个角色必须独立输出，不能把多名角色合并为 girl/1girl。至少保留正文明确且有辨识度的发色、发型、瞳色、肤色、体型、脸部特征、服装和配饰；未提及的项目不编造。',
    '新角色必须有明确身份及至少一项可辨识外貌依据；只有姓名或泛化性别标签时不新增。专属昵称/头衔可加入 aliases，普通称谓不得加入；关系说明写入 note。',
    '服装档案允许积极补全：已有服装描述不完整时，结合正文中明确细节完善同一套服装；同名服装直接更新描述，不要因小幅款式、颜色、材质或配件变化而拒绝更新。明确出现不同服装时可新增档案，每角色最多四套；达到上限时仍可更新已有档案。临时穿脱、污渍、破损、湿透等状态记录到 status，不必新建服装档案。',
    'gender、personality、history、status 仅在正文明确提供依据时填写。',
    '格式示例："characters": [{"name":"角色全名","aliases":[],"appearanceTags":"完整英文外貌标签","appearanceDescriptionZh":"完整中文外貌介绍","visualTextDetails":"固定淫纹/纹身的位置和图案","outfits":[{"name":"女仆工作服","description":"完整服装细节"}],"note":"简短中文说明"}]',
    `已有角色档案参考：\n${summary}`,
  ].join('\n');
}

export function buildCharacterSyncInstruction(
  existingCharacters: CharacterCard[],
  promptMode: PromptMode,
  options?: CharacterSyncRankOptions
): string {
  const formatHint =
    promptMode === 'natural'
      ? '英文 Danbooru 标签（逗号分隔）为主，可附带简短英文自然语言细节（外貌、发型发色、瞳色、年龄感与常服）'
      : '英文 Danbooru 标签（逗号分隔，如 1girl, silver hair, blue eyes, navy cape）';
  const ranked = rankCharactersForSync(existingCharacters, options);
  const summary =
    ranked.length > 0
      ? ranked
          .map(
            (c) =>
              `- ${c.name}${c.aliases.length > 0 ? `（别名：${c.aliases.join('/')}）` : ''}：英文提示词=${c.appearanceTags || '空'}；中文外貌介绍=${c.appearanceDescriptionZh || '空'}；固定视觉特征=${c.visualTextDetails || '空'}；服装档案=${(c.outfits || []).map((o) => `${o.name}：${o.description}`).join('；') || '空'}`
          )
          .join('\n')
      : '（当前暂无已录入角色）';

  return [
    '【角色卡自动同步（附加可选字段）】',
    '固定视觉特征（纹身、淫纹、胎记、符文、身体印记、永久文字等）直接写入 characters.visualTextDetails，不再要求用户通过额外审核才能进入角色卡。只依据正文或可靠的已有角色资料；不得猜测归属、位置、图案。',
    '对旧角色卡逐项补全：只要已有角色在本次正文/上下文中被明确提及，检查英文提示词、中文外貌介绍、固定视觉特征、服装档案是否缺失。仅姓名、人物状态或一个有内容的提示词框不算完整角色卡。',
    '角色已经拥有的固定印记，即使本章只是再次提到或正文明确说明其早已存在，也应写入 visualTextDetails；不要只在新增/改变时才记录。没有提及不能推断为不存在或删除。',
    '服装档案同名时直接更新并补充细节；明确是另一套服装时新增，最多四套。四套上限不阻止更新已有服装。',
    '章节状态、当前穿着、临时伤口/污渍/湿透不写入固定外貌或固定视觉特征；这些保留在本章记忆/当前状态。',
    buildCharacterTagUpdateInstruction(formatHint, summary),
  ].join('\n');
}

const GENERIC_APPEARANCE_ONLY = new Set([
  '1girl', '2girls', '3girls', '1boy', '2boys', '3boys', 'girl', 'girls', 'boy', 'boys',
  'woman', 'women', 'man', 'men', 'female', 'male', 'person', 'beautiful', 'pretty',
  'cute', 'solo', 'multiple girls', 'multiple boys',
]);

function hasSpecificAppearance(appearanceTags: string): boolean {
  const normalized = appearanceTags.trim().toLowerCase();
  if (!normalized) return false;
  const parts = normalized.split(/[,，;；\n]+/).map((part) => part.trim()).filter(Boolean);
  const specific = parts.filter((part) => !GENERIC_APPEARANCE_ONLY.has(part));
  // Do not allow a category label such as "1girl" to create or overwrite a character card.
  return specific.length > 0 && (parts.length > 1 || specific.some((part) => part.length >= 8));
}

export function parseCharacterUpdatesFromRaw(
  raw: string,
  existingCharacters: CharacterCard[]
): ExtractedCharacterDraft[] {
  const stripped = raw
    .trim()
    .replace(/<thinking>[\s\S]*?<\/thinking>/gi, '')
    .trim();
  const fenceMatch = stripped.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  let candidate = fenceMatch ? fenceMatch[1].trim() : stripped;
  const recoveredJson = closeTruncatedJson(candidate);
  if (recoveredJson.changed) candidate = recoveredJson.text;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end <= start) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(candidate.slice(start, end + 1));
  } catch {
    return [];
  }
  if (!parsed || typeof parsed !== 'object') return [];
  const list = (parsed as { characters?: unknown }).characters;
  if (!Array.isArray(list) || list.length === 0) return [];

  const results: ExtractedCharacterDraft[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const name = typeof rec.name === 'string' ? rec.name.trim() : '';
    const appearanceTags = typeof rec.appearanceTags === 'string' ? rec.appearanceTags.trim() : '';
    const appearanceDescriptionZh = typeof rec.appearanceDescriptionZh === 'string' ? rec.appearanceDescriptionZh.trim().slice(0, 2400) : '';
    const visualTextDetails = typeof rec.visualTextDetails === 'string' ? rec.visualTextDetails.trim().slice(0, 2000) : '';
    if (!name || (!hasSpecificAppearance(appearanceTags) && !appearanceDescriptionZh && !visualTextDetails && !Array.isArray(rec.outfits))) continue;
    const aliases = Array.isArray(rec.aliases)
      ? rec.aliases
          .map((a) => (typeof a === 'string' ? a.trim() : ''))
          .filter((a) => a && !isGenericCharacterAlias(a))
      : [];
    const note = typeof rec.note === 'string' ? rec.note.trim() : '';
    const gender = typeof rec.gender === 'string' ? rec.gender.trim() : '';
    const personality = typeof rec.personality === 'string' ? rec.personality.trim() : '';
    const history = typeof rec.history === 'string' ? rec.history.trim() : '';
    const status = typeof rec.status === 'string' ? rec.status.trim() : '';
    const outfits: CharacterOutfit[] = Array.isArray(rec.outfits)
      ? rec.outfits.flatMap((entry, index) => {
          if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return [];
          const outfit = entry as Record<string, unknown>;
          const outfitName = typeof outfit.name === 'string' ? outfit.name.trim().slice(0, 100) : '';
          const description = typeof outfit.description === 'string' ? outfit.description.trim().slice(0, 2000) : '';
          return outfitName && description ? [{ id: `outfit-auto-${Date.now().toString(36)}-${index}`, name: outfitName, description }] : [];
        }).slice(0, 4)
      : [];

    const nameLower = name.toLowerCase();
    const aliasLowers = aliases.map((a) => a.toLowerCase());
    const matched = existingCharacters.find((c) => {
      const cName = c.name.trim().toLowerCase();
      const cAliases = c.aliases.map((a) => a.trim().toLowerCase());
      return (
        cName === nameLower ||
        cAliases.includes(nameLower) ||
        aliasLowers.some((a) => a === cName || cAliases.includes(a))
      );
    });

    results.push({
      name,
      aliases: Array.from(new Set(aliases.filter((a) => a !== name))),
      appearanceTags,
      ...(appearanceDescriptionZh ? { appearanceDescriptionZh } : {}),
      ...(visualTextDetails ? { visualTextDetails } : {}),
      note,
      ...(gender ? { gender } : {}),
      ...(personality ? { personality } : {}),
      ...(history ? { history } : {}),
      ...(status ? { status } : {}),
      ...(outfits.length ? { outfits } : {}),
      matchedExistingId: matched?.id,
    });
  }

  return results;
}

/**
 * Read stable appearance and reusable clothing from TwinTail storyboard character slots.
 * Matching is exact after Unicode/punctuation normalization; transient scene tags are ignored.
 */
export function parseTwinTailCharacterAppearanceUpdates(
  raw: string,
  existingCharacters: CharacterCard[]
): ExtractedCharacterDraft[] {
  const stripped = raw.trim().replace(/<thinking>[\s\S]*?<\/thinking>/gi, '').trim();
  const start = stripped.indexOf('{');
  const end = stripped.lastIndexOf('}');
  if (start < 0 || end <= start) return [];
  let root: unknown;
  try { root = JSON.parse(stripped.slice(start, end + 1)); } catch { return []; }
  if (!root || typeof root !== 'object' || Array.isArray(root)) return [];
  const payload = root as Record<string, unknown>;
  const images = payload.images;
  const changes = payload.changes;
  if (!Array.isArray(images) && !Array.isArray(changes)) return [];

  const normalizeName = (value: string) => value
    .normalize('NFKC')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/[\s·・•「」『』【】［］()（）]/g, '')
    .toLocaleLowerCase();
  const byName = new Map<string, CharacterCard>();
  for (const character of existingCharacters) {
    byName.set(normalizeName(character.name), character);
    for (const alias of character.aliases || []) byName.set(normalizeName(alias), character);
  }
  const stableTag = (tag: string): boolean => {
    const value = tag.trim().toLowerCase().replace(/_/g, ' ').replace(/\s+/g, ' ');
    if (!value || value.length > 64) return false;
    return /^(?:(?:black|white|red|blue|green|brown|blonde|silver|grey|gray|pink|purple|orange|golden|auburn|platinum blonde|multicolored) hair|(?:long|short|medium|very long|very short|ponytail|twintails|braided|curly|wavy|straight|bob cut|hime cut|hair bun|bun) hair?|(?:red|blue|green|brown|black|grey|gray|purple|pink|amber|golden|violet|heterochromia|two tone) eyes|(?:fair|pale|dark|tan|olive|brown) skin|(?:slim|petite|tall|short stature|muscular|athletic|curvy|slender|toned|large breasts|small breasts|flat chest|freckles|dimples|pointed ears|elf ears|horns|wings|adult woman|adult man))$/.test(value);
  };
  const transient = /^(?:clothes? (?:lift|lifted|opened|parted|pulled)|(?:partially|slightly) (?:lifted|opened|pulled|removed)|(?:standing|kneeling|sitting|lying|looking|smiling|frowning|blushing|flushed|sweating|panting)|(?:open|closed) (?:mouth|eyes)|bare (?:thighs?|shoulders?)|midriff|navel|stomach|cleavage|underwear|lingerie|nude|naked|wet|torn|dirty|disheveled|ahegao|blush|sweat|saliva|magic glow|glowing)/i;
  const clothing = /(?:armor|armour|breastplate|pauldrons|gauntlets|cloak|cape|robe|dress|uniform|maid|apron|workwear|work clothes|coat|jacket|shirt|blouse|skirt|trousers|pants|shorts|boots|shoes|gloves|hat|hood|collar|corset|kimono|suit|attire|garment|clothing|clothes|ribbon|hair ornament)/i;
  const results = new Map<string, ExtractedCharacterDraft>();
  const getDraft = (matched: CharacterCard): ExtractedCharacterDraft => results.get(matched.id) || {
    name: matched.name,
    aliases: matched.aliases || [],
    appearanceTags: matched.appearanceTags || '',
    note: matched.note || '',
    matchedExistingId: matched.id,
  };
  const addOutfit = (draft: ExtractedCharacterDraft, matched: CharacterCard, tags: string[]) => {
    const usable = tags.map((tag) => tag\n      .replace(/[,，;；]?\\s*(?:lower hem|hem|clothing|fabric)\\s*(?:is\\s*)?(?:partially|slightly)?\\s*(?:lift|lifted|opened|parted|pulled|removed)[^,，;；]*/ig, '')\n      .replace(/\\s+/g, ' ')\n      .trim())\n      .filter((tag) => tag && !transient.test(tag));
    if (!usable.length) return;
    const description = usable.join(', ');
    const lower = description.toLowerCase();
    const outfitName = /maid/.test(lower) ? '女仆装'
      : /armor|armour|breastplate|pauldrons/.test(lower) ? '铠甲服装'
      : /uniform/.test(lower) ? '制服'
      : /dress/.test(lower) ? '连衣裙'
      : /kimono/.test(lower) ? '和服'
      : /cloak|cape/.test(lower) ? '披风服装'
      : /robe/.test(lower) ? '长袍'
      : /suit/.test(lower) ? '套装'
      : '常用服装';
    const outfits = [...(draft.outfits || matched.outfits || [])];
    const index = outfits.findIndex((item) => item.name.trim().toLowerCase() === outfitName.toLowerCase());
    if (index >= 0) {
      const old = outfits[index].description.trim();
      const merged = [...new Set([...old.split(/[,，;；]+/).map((v) => v.trim()).filter(Boolean), ...usable])].join(', ');
      if (merged !== old) outfits[index] = { ...outfits[index], description: merged };
    } else if (outfits.length < 4) {
      const same = outfits.some((item) => item.description.toLowerCase() === description.toLowerCase());
      if (!same) outfits.push({ id: 'outfit-twintail-' + matched.id + '-' + outfits.length, name: outfitName, description });
    }
    if (outfits.length) draft.outfits = outfits;
  };

  for (const image of Array.isArray(images) ? images : []) {
    if (!image || typeof image !== 'object' || Array.isArray(image)) continue;
    const people = (image as Record<string, unknown>).characters;
    if (!Array.isArray(people)) continue;
    for (const person of people) {
      if (!person || typeof person !== 'object' || Array.isArray(person)) continue;
      const record = person as Record<string, unknown>;
      const name = typeof record.name === 'string' ? record.name.trim() : '';
      const tag = typeof record.tag === 'string' ? record.tag : '';
      if (!name || !tag) continue;
      const matched = byName.get(normalizeName(name));
      if (!matched) continue;
      const tags = tag.split(/[,，;；\n]+/).map((part) => part.trim()).filter(Boolean);
      const stable = tags.filter(stableTag);
      const outfitTags = tags.filter((part) => clothing.test(part) && !transient.test(part));
      const markTags = tags.filter((part) => /\b(?:tattoo|birthmark|inscription|rune tattoo|permanent mark)\b/i.test(part));
      const draft = getDraft(matched);
      if (markTags.length) {
        draft.visualTextDetails = mergePersistentDetails(
          draft.visualTextDetails || matched.visualTextDetails || '',
          markTags.join(', ').replace(/\bglowing\b/gi, '').trim()
        );
      }
      if (stable.length) {
        draft.appearanceTags = mergeAppearanceTags(draft.appearanceTags, stable.join(', '));
      }
      addOutfit(draft, matched, outfitTags);
      if (draft.appearanceTags !== (matched.appearanceTags || '') || draft.outfits?.length) {
        results.set(matched.id, draft);
      }
    }
  }

  // TwinTail changes are supplemental: clothing and permanent marks are persisted separately.
  for (const entry of Array.isArray(changes) ? changes : []) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const name = typeof record.name === 'string' ? record.name.trim() : '';
    const field = typeof record.field === 'string' ? record.field.trim().toLowerCase() : '';
    const value = typeof record.value === 'string' ? record.value.trim().slice(0, 2000) : '';
    if (!name || !value) continue;
    const matched = byName.get(normalizeName(name));
    if (!matched) continue;
    const draft = getDraft(matched);
    if (['tattoo', 'visualtextdetails', 'visual_text_details', 'permanent_mark', 'mark'].includes(field)) {
      draft.visualTextDetails = mergePersistentDetails(draft.visualTextDetails || matched.visualTextDetails || '', value);
    } else if (['clothing', 'outfit', '服装', '衣着'].includes(field)) {
      addOutfit(draft, matched, value.split(/[,，;；\n]+/).map((part) => part.trim()).filter(Boolean));
    } else if (['appearance_description', 'appearance_description_zh', 'appearance_zh'].includes(field)) {
      const previous = draft.appearanceDescriptionZh || matched.appearanceDescriptionZh || '';
      if (value.length >= Math.max(12, previous.length * 0.7)) draft.appearanceDescriptionZh = value;
    } else if (['appearance', 'appearance_tags', 'appearancetags', 'traits'].includes(field)) {
      const stable = value.split(/[,，;；\n]+/).map((part) => part.trim()).filter(stableTag);
      if (stable.length) draft.appearanceTags = mergeAppearanceTags(draft.appearanceTags, stable.join(', '));
    }
    if (draft.visualTextDetails || draft.outfits?.length || draft.appearanceDescriptionZh || draft.appearanceTags !== (matched.appearanceTags || '')) {
      results.set(matched.id, draft);
    }
  }
  return [...results.values()];
}

function mergeAppearanceTags(existing: string, incoming: string): string {
  const oldTags = existing.split(/[,，]+/).map((part) => part.trim()).filter(Boolean);
  const newTags = incoming.split(/[,，]+/).map((part) => part.trim()).filter(Boolean);
  if (!newTags.length) return existing;
  // The model is instructed to return the complete current tag set. Accept a similarly detailed
  // replacement (so changed hair/eyes do not leave contradictory old tags); otherwise preserve old data.
  if (newTags.length >= Math.max(2, Math.ceil(oldTags.length * 0.7))) return newTags.join(', ');
  if (newTags.length >= Math.max(2, Math.ceil(oldTags.length * 0.7))) return newTags.join(', ');
  const merged = [...oldTags];
  const seen = new Set(oldTags.map((part) => part.toLocaleLowerCase()));
  newTags.forEach((part) => {
    if (!seen.has(part.toLocaleLowerCase())) { seen.add(part.toLocaleLowerCase()); merged.push(part); }
  });
  return merged.join(', ');
}

function mergePersistentDetails(existing = '', incoming = ''): string {
  const oldParts = existing.split(/[；;\n]+/).map((part) => part.trim()).filter(Boolean);
  const newParts = incoming.split(/[；;\n]+/).map((part) => part.trim()).filter(Boolean);
  if (!newParts.length) return existing;
  const merged = [...oldParts];
  const seen = new Set(oldParts.map((part) => part.toLocaleLowerCase()));
  newParts.forEach((part) => {
    if (!seen.has(part.toLocaleLowerCase())) { seen.add(part.toLocaleLowerCase()); merged.push(part); }
  });
  return merged.join('；');
}

export function mergeCharacterDrafts(
  existing: CharacterCard[],
  drafts: ExtractedCharacterDraft[],
  bookId: string
): {
  next: CharacterCard[];
  added: number;
  updated: number;
  matchedIds: string[];
} {
  if (drafts.length === 0) {
    return { next: existing, added: 0, updated: 0, matchedIds: [] };
  }

  let next = [...existing];
  let added = 0;
  let updated = 0;
  const matchedIds: string[] = [];

  for (const draft of drafts) {
    const scopeChars = next.filter((c) => !c.bookId || c.bookId === bookId);
    const nameLower = draft.name.trim().toLowerCase();
    const aliasLowers = draft.aliases.map((a) => a.toLowerCase());
    const match =
      (draft.matchedExistingId
        ? scopeChars.find((c) => c.id === draft.matchedExistingId)
        : undefined) ||
      scopeChars.find((c) => {
        const cName = c.name.trim().toLowerCase();
        const cAliases = c.aliases.map((a) => a.trim().toLowerCase());
        return (
          cName === nameLower ||
          cAliases.includes(nameLower) ||
          aliasLowers.some((a) => a === cName || cAliases.includes(a))
        );
      });

    if (match) {
      const mergedAliases = Array.from(new Set([...match.aliases, ...draft.aliases])).filter(
        (a) => a !== match.name && !isGenericCharacterAlias(a)
      );
      const mergedTags = mergeAppearanceTags(match.appearanceTags, draft.appearanceTags);
      const tagsChanged = mergedTags !== match.appearanceTags;
      const incomingDescriptionZh = draft.appearanceDescriptionZh?.trim() || '';
      const oldDescriptionZh = match.appearanceDescriptionZh || '';
      const descriptionZh = incomingDescriptionZh && (!oldDescriptionZh || incomingDescriptionZh.length >= Math.max(12, oldDescriptionZh.length * 0.7)) ? incomingDescriptionZh : oldDescriptionZh;
      const descriptionChanged = descriptionZh !== (match.appearanceDescriptionZh || '');
      const oldVisualText = match.visualTextDetails || '';
      const incomingVisualText = draft.visualTextDetails?.trim() || '';
      const visualTextDetails = incomingVisualText && incomingVisualText.length >= Math.max(12, oldVisualText.length * 0.7) ? incomingVisualText : mergePersistentDetails(oldVisualText, incomingVisualText);
      const visualTextChanged = visualTextDetails !== (match.visualTextDetails || '');
      const aliasesChanged = mergedAliases.length !== match.aliases.length;
      const noteChanged = Boolean(draft.note) && draft.note !== match.note;
      const existingOutfits = match.outfits || [];
      const mergedOutfits = [...existingOutfits];
      for (const incoming of draft.outfits || []) {
        const sameNameIndex = mergedOutfits.findIndex((outfit) =>
          outfit.name.trim().toLocaleLowerCase() === incoming.name.trim().toLocaleLowerCase()
        );
        if (sameNameIndex >= 0) {
          if (incoming.description.trim() !== mergedOutfits[sameNameIndex].description.trim()) {
            mergedOutfits[sameNameIndex] = { ...mergedOutfits[sameNameIndex], description: incoming.description.trim() };
          }
          continue;
        }
        const sameDescription = mergedOutfits.some((outfit) =>
          outfit.description.trim().toLocaleLowerCase() === incoming.description.trim().toLocaleLowerCase()
        );
        if (!sameDescription && mergedOutfits.length < 4) mergedOutfits.push(incoming);
      }
      const outfitsChanged = JSON.stringify(mergedOutfits) !== JSON.stringify(existingOutfits);

      matchedIds.push(match.id);
      if (tagsChanged || descriptionChanged || visualTextChanged || aliasesChanged || noteChanged || outfitsChanged) {
        next = next.map((c) =>
          c.id === match.id
            ? {
                ...c,
                aliases: mergedAliases,
                appearanceTags: mergedTags,
                ...(descriptionChanged ? { appearanceDescriptionZh: descriptionZh } : {}),
                ...(visualTextChanged ? { visualTextDetails } : {}),
                note: draft.note || c.note,
                ...(outfitsChanged ? { outfits: mergedOutfits } : {}),
              }
            : c
        );
        updated += 1;
      }
    } else {
      const newId = `char-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      next.unshift({
        id: newId,
        name: draft.name,
        aliases: draft.aliases,
        appearanceTags: draft.appearanceTags,
        note: draft.note || undefined,
        outfits: (draft.outfits || []).slice(0, 4),
        ...(draft.appearanceDescriptionZh ? { appearanceDescriptionZh: draft.appearanceDescriptionZh } : {}),
        ...(draft.visualTextDetails ? { visualTextDetails: draft.visualTextDetails } : {}),
        bookId,
      });
      matchedIds.push(newId);
      added += 1;
    }
  }

  return { next, added, updated, matchedIds };
}
