import type { CharacterCard, PromptMode } from '../types';
import { closeTruncatedJson } from './responseRecovery';
import { isGenericCharacterAlias } from './promptBuilder';
import type { CharacterMemoryRecord } from './characterMemory';

export interface ExtractedCharacterDraft {
  name: string;
  aliases: string[];
  appearanceTags: string;
  note: string;
  gender?: string;
  personality?: string;
  history?: string;
  status?: string;
  matchedExistingId?: string;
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
          .map((c) => `- ${c.name}（别名：${c.aliases.join('、') || '无'}）：${c.appearanceTags}`)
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
        '如果某角色已存在于“已有角色档案”中且文本补充/更新了外貌或服饰，请保留原有合理特征并合并更新；没有变化的已有角色无需重复输出。',
        '请严格返回 JSON 数组（不要包含多余说明），每项格式：',
        '[{"name":"角色全名","aliases":["常见简称"],"appearanceTags":"英文外貌标签或短语","gender":"明确时填写","personality":"正文明确体现的稳定性格","history":"正文明确交代的经历背景","status":"本次正文结束时的状态","note":"简短中文说明"}]',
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
    if (!name || !appearanceTags) continue;
    const aliases = Array.isArray(rec.aliases)
      ? rec.aliases.map((a) => (typeof a === 'string' ? a.trim() : '')).filter(Boolean)
      : [];
    const note = typeof rec.note === 'string' ? rec.note.trim() : '';
    const gender = typeof rec.gender === 'string' ? rec.gender.trim() : '';
    const personality = typeof rec.personality === 'string' ? rec.personality.trim() : '';
    const history = typeof rec.history === 'string' ? rec.history.trim() : '';
    const status = typeof rec.status === 'string' ? rec.status.trim() : '';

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
      note,
      ...(gender ? { gender } : {}),
      ...(personality ? { personality } : {}),
      ...(history ? { history } : {}),
      ...(status ? { status } : {}),
      matchedExistingId: matched?.id,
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
              `- ${c.name}${c.aliases.length > 0 ? `（别名：${c.aliases.join('/')}）` : ''}：${c.appearanceTags}`
          )
          .join('\n')
      : '（当前暂无已录入角色）';

  return [
    '【角色卡自动同步（附加可选字段）】',
    '请在返回 JSON 对象时额外包含可选字段 "characters"（数组，若无新角色且已有角色外貌无变化则省略或返回 []）：',
    `1. 若正文出现尚未录入且有明确视觉描写的命名角色（忽略路人），新增一条；appearanceTags 使用${formatHint}。`,
    '2. 若已有角色在本次正文中出现新的外貌、发型、服饰等变化，请结合原特征输出**最新且完整**的 appearanceTags（保留未变的发色/瞳色等固有特征，以最新描写替换已变化部分）。',
    '3. 若某角色出现新的**高辨识度专有称呼/昵称/专属头衔**（如简称、道号、「狐族公主」），请补入 aliases；禁止把「公主、师姐、丫头、殿下、妻子、姑娘、大人」等泛称写进 aliases，人物关系（如「刘桑的妻子」「狐族公主」）请写进 note。',
    '4. 若已有角色外貌和称呼都无变化，请勿重复输出。',
    '格式示例："characters": [{"name":"角色全名","aliases":["专属简称/头衔"],"appearanceTags":"最新完整英文外貌","gender":"明确时填写","personality":"稳定性格","history":"明确经历","status":"当前状态","note":"简短中文说明与人物关系"}]',
    'personality、history、status、gender 仅在正文明确提供依据时填写；不得推测或把暂时行为当成稳定性格。',
    `已有角色档案参考：\n${summary}`,
  ].join('\n');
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
    if (!name || !appearanceTags) continue;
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
      note,
      ...(gender ? { gender } : {}),
      ...(personality ? { personality } : {}),
      ...(history ? { history } : {}),
      ...(status ? { status } : {}),
      matchedExistingId: matched?.id,
    });
  }

  return results;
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
      const tagsChanged = draft.appearanceTags.trim() !== match.appearanceTags.trim();
      const aliasesChanged = mergedAliases.length !== match.aliases.length;
      const noteChanged = Boolean(draft.note) && draft.note !== match.note;

      matchedIds.push(match.id);
      if (tagsChanged || aliasesChanged || noteChanged) {
        next = next.map((c) =>
          c.id === match.id
            ? {
                ...c,
                aliases: mergedAliases,
                appearanceTags: draft.appearanceTags.trim() || c.appearanceTags,
                note: draft.note || c.note,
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
        bookId,
      });
      matchedIds.push(newId);
      added += 1;
    }
  }

  return { next, added, updated, matchedIds };
}
