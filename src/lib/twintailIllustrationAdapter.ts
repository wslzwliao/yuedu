import type { PipelineMessage } from './requestPipeline';
import type { ReaderRequestContext, ReaderRequestHook } from './readerRequestAdapter';

const ADAPTER_MARKER = '[Yuedu × TwinTail illustration compatibility]';

/**
 * Compatibility layer for TwinTail's BaiBai-Image preset family.
 *
 * This deliberately does not execute the userscript or rewrite its source. It
 * adds a small, provider-neutral output contract that matches yuedu's existing
 * prompt parser (positive/negative/aspect/index/charCaptions).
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

function hasChatu8XmlProtocol(messages: PipelineMessage[]): boolean {
  const text = messages.map((message) => typeof message.content === 'string' ? message.content : '').join('\n');
  return /<剧情原文>/.test(text) &&
    (/使用regex在文本中插入图片|<images>|image###/i.test(text));
}

export function buildTwinTailIllustrationCompatibilityMessage(): string {
  return [
    ADAPTER_MARKER,
    '你正在执行插图提示词生成任务。遵循当前预设的角色、画风和字段定义；本补充只约束结果质量，不覆盖预设的具体输出格式。',
    '画面内容以本轮明确标记的目标正文为唯一来源。前后文和角色档案仅用于消歧与补全持续状态，不得把未在目标正文出场的人物、事件、动作或地点擅自加入画面。',
    '只描述可见事实：区分实际动作与心理、比喻、假设、否定描述；不要把对白中提及的第三方或回忆内容画入当前镜头。',
    '角色外貌应优先沿用输入中对应角色的固定外貌资料；不得把其他角色的特征混用，也不得臆造未提供的服饰、发色、年龄或身体特征。',
    '优先输出可直接用于生图的精炼英文标签/描述，避免解释性散文、重复标签和与画面无关的元信息。',
    '若当前任务使用 yuedu 提示词解析格式，输出单个 JSON 对象：positive（或 positive_prompt）、negative（或 negative_prompt）、可选 aspect（portrait/landscape/square）、可选 index，以及可选 charCaptions（或 char_captions）数组。不要输出 Markdown 代码围栏。',
    'charCaptions 仅在确有多个独立角色槽位需求时填写；每项使用 name、caption，可选 negative。不要把角色永久外貌变化、瞬态表情动作或未出现角色混写。',
    '不要输出完整思考过程；若原预设要求 thinking 标签，仅保留简短的结构核查摘要。',
  ].join('\n');
}

export const twinTailIllustrationRequestHook: ReaderRequestHook = {
  beforeRequest(messages, context: ReaderRequestContext) {
    if (context.taskKind !== 'illustration-prompt') return messages;
    if (hasChatu8XmlProtocol(messages)) return messages;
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
