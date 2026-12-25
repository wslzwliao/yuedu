import type { CharacterCard, PromptMode } from '../types';

export interface ExtractedCharacterDraft {
  name: string;
  aliases: string[];
  appearanceTags: string;
  note: string;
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
      ? 'appearanceTags 请用简短的英文自然语言短语概括外貌、发型发色、瞳色、年龄感与常见服饰。'
      : 'appearanceTags 请用英文 Danbooru 标签（逗号分隔），如 1girl, silver hair, blue eyes, navy cape。';

  return [
    {
      role: 'system' as const,
      content: [
        '你是一个小说角色外观档案整理助手。',
        '请阅读提供的小说文本，提取或更新有视觉描写的重要角色（忽略一笔带过的路人）。',
        formatInstruction,
        '如果某角色已存在于“已有角色档案”中且文本补充/更新了外貌或服饰，请保留原有合理特征并合并更新；没有变化的已有角色无需重复输出。',
        '请严格返回 JSON 数组（不要包含 Markdown 以外的多余文字），每项格式：',
        '[{"name":"角色全名","aliases":["常见简称"],"appearanceTags":"英文外貌标签或短语","note":"一句中文简介"}]',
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
  const candidate = fenceMatch ? fenceMatch[1].trim() : stripped;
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
      matchedExistingId: matched?.id,
    });
  }

  return results;
}
