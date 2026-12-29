import type { PipelineMessage } from './requestPipeline.ts';

/**
 * Yuedu's server-side model request interception layer.
 *
 * It runs only on requests sent through Yuedu's own model gateway. It does not
 * patch window.fetch or intercept unrelated browser traffic.
 */
export type ReaderAssistTaskKind =
  | 'chapter-generation'
  | 'character-extraction'
  | 'illustration-prompt'
  | 'text-analysis'
  | 'prompt-review'
  | 'prompt-comparison'
  | 'prompt-optimization'
  | 'unknown';

export interface ReaderRequestInput {
  taskKind?: unknown;
  messages: PipelineMessage[];
}

export interface InterceptedReaderRequest {
  taskKind: ReaderAssistTaskKind;
  messages: PipelineMessage[];
  auxiliary: boolean;
  label: string;
}

const VALID_TASK_KINDS = new Set<ReaderAssistTaskKind>([
  'chapter-generation',
  'character-extraction',
  'illustration-prompt',
  'text-analysis',
  'prompt-review',
  'prompt-comparison',
  'prompt-optimization',
  'unknown',
]);

function messageText(message: PipelineMessage): string {
  const content = message.content;
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map((part) => {
    if (typeof part === 'string') return part;
    if (!part || typeof part !== 'object') return '';
    const value = part as Record<string, unknown>;
    if (typeof value.text === 'string') return value.text;
    if (typeof value.content === 'string') return value.content;
    return '';
  }).join('\n');
}

export function classifyReaderRequest(input: ReaderRequestInput): ReaderAssistTaskKind {
  if (typeof input.taskKind === 'string') {
    const explicit = input.taskKind.trim().toLowerCase() as ReaderAssistTaskKind;
    if (VALID_TASK_KINDS.has(explicit) && explicit !== 'unknown') return explicit;
  }

  const text = input.messages.map(messageText).join('\n').toLowerCase();

  // Auto-Rewrite Studio's three auxiliary workflows are intentionally
  // classified before normal rewrite/continuation wording.
  if (/auto_rewrite_aux|auto[-_ ]?rewrite[-_ ]?studio|独立审稿|独立审校|盲审评析|交叉盲评/.test(text)) {
    if (/提示词优化|prompt[_ -]?opt(?:imization)?|提示词迭代工坊/.test(text)) return 'prompt-optimization';
    if (/对比评析|多版本|版本对比|compare|盲审评析|交叉盲评/.test(text)) return 'prompt-comparison';
    return 'prompt-review';
  }
  if (/提示词优化|prompt[_ -]?opt(?:imization)?|提示词迭代工坊/.test(text)) return 'prompt-optimization';
  if (/独立审稿|独立审校|审稿意见|审校报告|critic(?:al)? review/.test(text)) return 'prompt-review';
  if (/对比评析|多版本盲审|版本对比|交叉盲评|compare(?:\s+versions?)?/.test(text)) return 'prompt-comparison';
  if (/角色档案|提取.*角色|characters\s*["']?\s*:/.test(text)) return 'character-extraction';
  if (/绘图提示词|danbooru|positive_prompt|char_captions/.test(text)) return 'illustration-prompt';
  if (/章节正文|续写|继续写|正文生成/.test(text)) return 'chapter-generation';
  if (/分析|总结|摘要|提纲/.test(text)) return 'text-analysis';
  return 'unknown';
}

const TASK_LABELS: Record<ReaderAssistTaskKind, string> = {
  'chapter-generation': '正文续写',
  'character-extraction': '角色提取',
  'illustration-prompt': '插图提示词',
  'text-analysis': '文本分析',
  'prompt-review': '辅助审稿',
  'prompt-comparison': '多版本对比',
  'prompt-optimization': '提示词优化',
  unknown: '未分类请求',
};

/**
 * Interception is deliberately non-destructive: it classifies and snapshots
 * the messages but does not rewrite prompts or silently change model settings.
 * This keeps existing reader generation behavior byte-for-byte compatible.
 */
export function interceptReaderRequest(input: ReaderRequestInput): InterceptedReaderRequest {
  const taskKind = classifyReaderRequest(input);
  const messages = input.messages.map((message) => ({ ...message }));
  const auxiliary = taskKind === 'prompt-review'
    || taskKind === 'prompt-comparison'
    || taskKind === 'prompt-optimization';
  return {
    taskKind,
    messages,
    auxiliary,
    label: TASK_LABELS[taskKind],
  };
}
