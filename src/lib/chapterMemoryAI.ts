import type { Chapter, ChapterMemory, OpenAiConfig } from '../types';
import { fetchAiWithRotation } from './aiEndpointRouter';
import { normalizeChapterMemory } from './chapterMemory';

const MEMORY_MAX_SOURCE_CHARS = 40000;

function getChapterMemorySource(chapter: Chapter): { text: string; includedIndices: Set<number> } {
  let remaining = MEMORY_MAX_SOURCE_CHARS;
  const lines: string[] = [];
  const includedIndices = new Set<number>();
  chapter.paragraphs.forEach((paragraph, index) => {
    if (remaining <= 0) return;
    const line = `[段落 ${index}] ${paragraph.slice(0, Math.max(0, remaining - 12))}`;
    if (line.length <= 12) return;
    lines.push(line);
    includedIndices.add(index);
    remaining -= line.length + 1;
  });
  return { text: lines.join('\n'), includedIndices };
}

export function hashChapterContent(chapter: Chapter): string {
  // Stable, dependency-free FNV-1a fingerprint; used only for stale detection, not security.
  const source = chapter.title + '\n' + chapter.paragraphs.join('\n');
  let hash = 0x811c9dc5;
  for (let index = 0; index < source.length; index += 1) {
    hash ^= source.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function buildChapterMemoryMessages(chapter: Chapter, previous?: ChapterMemory) {
  const source = getChapterMemorySource(chapter).text;
  const prior = previous?.status === 'ready'
    ? [
        '【已有章节记忆，仅用于延续人物状态，不得覆盖本章明确的新变化】',
        previous.summary,
        '人物：' + previous.characters.map((item) => item.name + (item.state ? '：' + item.state : '')).join('；'),
      ].join('\n')
    : '（无）';
  return [
    {
      role: 'system',
      content: [
        '你是小说阅读辅助系统的章节记忆整理器。只依据正文记录事实，不推测未写明的信息。',
        '请只返回 JSON 对象，不要 Markdown 或解释。字段：',
        '{"summary":"本章摘要","keyEvents":["关键事件"],"characters":[{"name":"人物名","aliases":["别名"],"state":"本章结束时状态","relationship":"关系变化"}],"outfitTimeline":[{"paragraphIndex":0,"characterName":"角色名","outfit":"该段结束后当前完整穿着","change":"本段发生的服装变化","evidence":"正文依据"}],"scenes":[{"location":"地点","description":"场景概述","mood":"氛围"}],"visualMoments":[{"paragraphIndex":0,"summary":"可视化瞬间","reason":"适合插图的原因","sceneKey":"稳定场景标识"}],"fantasyElements":["本章魔法、幻术、幻象、幻想生物、异能、超自然现象及其视觉表现"]}',
        'outfitTimeline 必须按段落顺序记录本章明确写出的角色服装变化，并在每次变化后给出该角色此时完整的当前穿着；首次明确穿着也记录。没有明确变化不得臆测。临时破损、湿透、沾污、敞开、脱下等只记录为本章状态，不写入永久服装档案。最多 80 条。\n正文已用 [段落 N] 明确标注原始段落序号。paragraphIndex 必须使用这些标签中的 N，不得猜测或编造序号。只记录值得保留的视觉瞬间，不要为了凑数制造场景。',
        '摘要简洁，事件最多 12 条，人物最多 20 个，场景最多 12 个，视觉瞬间最多 20 个，幻想/超自然要素最多 16 条。魔法、幻术、幻境、召唤、幻想生物、异能、能量与特殊视觉效果属于章节记忆，不得误写成人物永久外貌。',
      ].join('\n'),
    },
    {
      role: 'user',
      content: [
        '【前文记忆】',
        prior,
        '【本章标题】' + chapter.title,
        '【正文段落（最多前 12000 字）】',
        source,
      ].join('\n\n'),
    },
  ];
}

export function parseChapterMemoryResponse(
  raw: string,
  chapter: Chapter,
  previous?: ChapterMemory
): ChapterMemory {
  const clean = raw.trim().replace(/^\uFEFF/, '').replace(/<thinking>[\s\S]*?<\/thinking>/gi, '').trim();
  const fenced = clean.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  const candidate = fenced ? fenced[1].trim() : clean;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('章节记忆未返回 JSON 对象');
  let parsed: unknown;
  try { parsed = JSON.parse(candidate.slice(start, end + 1)); }
  catch { throw new Error('章节记忆 JSON 格式无效'); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('章节记忆格式无效');
  const row = parsed as Record<string, unknown>;
  const asText = (value: unknown, max: number) => typeof value === 'string' ? value.trim().slice(0, max) : '';
  const list = (value: unknown) => Array.isArray(value) ? value : [];
  const characters = list(row.characters).flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const value = item as Record<string, unknown>;
    const name = asText(value.name, 120);
    return name ? [{ name, aliases: list(value.aliases).filter((v): v is string => typeof v === 'string').slice(0, 8), state: asText(value.state, 300), relationship: asText(value.relationship, 300) }] : [];
  }).slice(0, 20);
  const scenes = list(row.scenes).flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const value = item as Record<string, unknown>;
    const location = asText(value.location, 160);
    return location ? [{ location, description: asText(value.description, 300), mood: asText(value.mood, 120) }] : [];
  }).slice(0, 12);
  const includedParagraphIndices = getChapterMemorySource(chapter).includedIndices;
  const visualMoments = list(row.visualMoments).flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const value = item as Record<string, unknown>;
    const paragraphIndex = Number(value.paragraphIndex);
    const summary = asText(value.summary, 400);
    if (!Number.isInteger(paragraphIndex) || !includedParagraphIndices.has(paragraphIndex) || !summary) return [];
    return [{ paragraphIndex, summary, reason: asText(value.reason, 240), sceneKey: asText(value.sceneKey, 120) }];
  }).slice(0, 20);
  const outfitTimeline = list(row.outfitTimeline).flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const value = item as Record<string, unknown>;
    const paragraphIndex = Number(value.paragraphIndex);
    const characterName = asText(value.characterName, 120);
    const outfit = asText(value.outfit, 600);
    const change = asText(value.change, 300);
    if (!Number.isInteger(paragraphIndex) || !includedParagraphIndices.has(paragraphIndex) || !characterName || (!outfit && !change)) return [];
    return [{ paragraphIndex, characterName, outfit, change, evidence: asText(value.evidence, 300) }];
  }).sort((a, b) => a.paragraphIndex - b.paragraphIndex).slice(0, 80);
  const keyEvents = list(row.keyEvents).filter((v): v is string => typeof v === 'string').map((v) => v.trim().slice(0, 400)).filter(Boolean).slice(0, 12);
  const memory: ChapterMemory = {
    id: chapter.id, bookId: chapter.bookId, chapterId: chapter.id, chapterIndex: chapter.index,
    chapterTitle: chapter.title, version: 1, status: 'ready',
    summary: asText(row.summary, 2400), keyEvents, characters, scenes, visualMoments, outfitTimeline,
    fantasyElements: list(row.fantasyElements).filter((v): v is string => typeof v === 'string').map((v) => v.trim().slice(0, 300)).filter(Boolean).slice(0, 16),
    illustrationHistory: [],
    sourceContentHash: hashChapterContent(chapter), generatedAt: Date.now(), updatedAt: Date.now(),
  };
  const normalized = normalizeChapterMemory(memory);
  if (!normalized || !normalized.summary) throw new Error('章节记忆缺少有效摘要');
  return normalized;
}

export async function generateChapterMemory(
  config: OpenAiConfig,
  chapter: Chapter,
  previous?: ChapterMemory
): Promise<{ memory: ChapterMemory; endpointName: string }> {
  const messages = buildChapterMemoryMessages(chapter, previous);
  const { response, endpoint } = await fetchAiWithRotation(
    config,
    (target) => ({
      baseUrl: target.baseUrl,
      apiKey: target.apiKey,
      protocol: target.protocol,
      model: target.model,
      messages,
      temperature: 0.2,
      maxTokens: 2200,
      jsonMode: true,
    }),
    '章节记忆生成'
  );
  const data = await response.json().catch(() => ({})) as { content?: unknown; error?: string };
  if (!response.ok) throw new Error(data.error || '章节记忆生成失败（HTTP ' + response.status + '）');
  if (typeof data.content !== 'string' || !data.content.trim()) throw new Error('章节记忆模型返回空内容');
  return { memory: parseChapterMemoryResponse(data.content, chapter, previous), endpointName: endpoint.name };
}
