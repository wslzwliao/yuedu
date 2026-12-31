import type { PipelineMessage } from './requestPipeline.ts';
import type { ReaderRequestContext, ReaderRequestHook } from './readerRequestAdapter.ts';
import { isTwinTailExternalPluginEnabled } from './twintailEmbeddedHost.ts';

const ADAPTER_MARKER = '[Yuedu × TwinTail illustration compatibility]';

/**
 * TwinTail's original BaiBai-Image task tiers. Keep these distinct because the
 * original plugin applies different policies to Tag, character conversion and
 * ComfyUI workflow analysis (workflow is an intentional passthrough).
 */
export type TwinTailBaiBaiTaskTier =
  | 'baibai_image_tag'
  | 'baibai_image_char'
  | 'baibai_image_workflow';

/** Mirrors the stable task signatures used by TwinTail v5.6.31. */
export function classifyTwinTailBaiBaiTask(
  messages: PipelineMessage[],
): TwinTailBaiBaiTaskTier | null {
  const entries = messages.map((message) => {
    const chunks: string[] = [];
    if (typeof message.content === 'string') chunks.push(message.content);
    else if (Array.isArray(message.content)) {
      for (const part of message.content) {
        if (part && typeof part === 'object') {
          const item = part as Record<string, unknown>;
          if (typeof item.text === 'string') chunks.push(item.text);
          else if (typeof item.content === 'string') chunks.push(item.content);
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
    return { role: String(message.role || '').toLowerCase(), text: chunks.join('\n') };
  });
  const allText = entries.map((entry) => entry.text).join('\n');
  const headText = entries.slice(0, 3).map((entry) => entry.text).join('\n');
  const tailText = entries.at(-1)?.text ?? '';

  // Match TwinTail v5.6.31's preset-mode Tag signatures and ordering:
  // system/developer companion header alone is sufficient; otherwise require
  // the stronger role-prompt / readonly-story bundle combinations.
  const hasCompanionHeaderInSystem = entries.some((entry) =>
    (entry.role === 'system' || entry.role === 'developer') &&
    entry.text.includes('[COMPANION ILLUSTRATION METADATA MODE')
  );
  const hasBaiBaiImageRolePrompt =
    allText.includes('你是严谨的剧情画面规划与生图提示词编写员') ||
    allText.includes('你是严谨的漫画分镜师与生图提示词编写员');
  const hasReadonlyStoryBundle = entries.some((entry) =>
    entry.text.includes('<readonly_story_source>') &&
    entry.text.includes('【角色固定外貌库】') &&
    entry.text.includes('--- 目标正文｜')
  );
  const hasCompanionHeaderStrict =
    allText.includes('[COMPANION ILLUSTRATION METADATA MODE') &&
    (hasBaiBaiImageRolePrompt ||
      (allText.includes('<readonly_story_source>') && allText.includes('--- 目标正文｜')));
  const hasPresetImageExecutionBundle =
    hasReadonlyStoryBundle &&
    (hasBaiBaiImageRolePrompt ||
      allText.includes('输出配套的视觉分镜与生图 JSON') ||
      allText.includes('⟦P1⟧'));

  if (
    hasCompanionHeaderInSystem ||
    hasCompanionHeaderStrict ||
    hasPresetImageExecutionBundle
  ) {
    return 'baibai_image_tag';
  }

  // Original fallback Tag detection runs before Char/Workflow detection.
  if (
    hasBaiBaiImageRolePrompt ||
    (tailText.includes('【角色固定外貌库】') && tailText.includes('--- 目标正文｜')) ||
    entries.some((entry) =>
      entry.text.includes('【角色固定外貌库】') &&
      entry.text.includes('--- 目标正文｜')
    )
  ) {
    return 'baibai_image_tag';
  }

  if (
    headText.includes('你是外貌 tag 转换器') &&
    allText.includes('把给出的角色中文外貌描述拆成固定字段的 danbooru 短 tag')
  ) {
    return 'baibai_image_char';
  }

  if (
    headText.includes('你是 ComfyUI API 格式工作流的动态参数定位器') ||
    tailText.includes('请定位以下 ComfyUI API 工作流的动态输入')
  ) {
    return 'baibai_image_workflow';
  }

  return null;
}

/**
 * Compatibility layer for TwinTail's BaiBai-Image preset family.
 *
 * This deliberately does not execute the userscript or rewrite its source. It
 * preserves the preset's own BaiBai-Image storyboard envelope and maps it
 * into yuedu's per-image queue tasks.
 */
const TRUE_VECTOR_OR_RERANK_MODEL_RX = /embedding|text-?embed|embedqa|(?:^|[^a-z])(?:embed(?:ding)?s?|rerank(?:er)?|bge|m3e|bce-(?:embedding|reranker)|gte-(?:small|base|large|multilingual|qwen)|(?:thenlper|alibaba-nlp)\/gte|multilingual-e5|(?:intfloat\/)?e5-(?:small|base|large|mistral)|voyage-(?:[2-9]|lite|large|code|law|finance|multilingual|rerank)|nomic-embed|jina-(?:embed|rerank))(?:[^a-z]|$)/i;
const QWEN_MODEL_RX = /(?:^|[^a-z])qwen|千问/i;
const QWEN_MAX_MODEL_RX = /(?:(?:^|[^a-z])qwen|千问)(?:[-_.\s\d.]*|(?:[^/\s]*?[-_.\s/\d]))max(?:$|[^a-z])/i;

/** Original TwinTail classification bypasses vector/rerank and non-Max Qwen models. */
export function isTwinTailBaiBaiImageRequest(messages: PipelineMessage[], model = ''): boolean {
  const modelName = model.trim();
  if (modelName && TRUE_VECTOR_OR_RERANK_MODEL_RX.test(modelName)) return false;
  if (modelName && QWEN_MODEL_RX.test(modelName) && !QWEN_MAX_MODEL_RX.test(modelName)) return false;
  return classifyTwinTailBaiBaiTask(messages) === 'baibai_image_tag';
}

export function buildTwinTailIllustrationCompatibilityMessage(): string {
  return [
    ADAPTER_MARKER,
    '你正在执行插图提示词生成任务。遵循当前预设的角色、画风和字段定义；本补充只约束结果质量，不覆盖预设的具体输出格式。',
    '画面内容以本轮明确标记的目标正文为唯一来源。前后文和角色档案仅用于消歧与补全持续状态，不得把未在目标正文出场的人物、事件、动作或地点擅自加入画面。',
    '只描述可见事实：区分实际动作与心理、比喻、假设、否定描述；不要把对白中提及的第三方或回忆内容画入当前镜头。',
    '角色外貌应优先沿用输入中对应角色的固定外貌资料；不得把其他角色的特征混用，也不得臆造未提供的服饰、发色、年龄或身体特征。',
    '角色档案同步要求：images[].characters[].tag 应包含角色稳定且可见的发色、发型、瞳色、肤色和体貌标签；服装标签只服务于当前图片提示词，不得从分镜 tag 自动写入角色卡服装档案。若正文/角色档案明确角色已有纹身、淫纹、胎记、符文或永久印记，且当前画面可见，应在 changes[] 中为该角色输出 field="tattoo" 或 field="mark"，value 写明位置与图案；若当前被遮挡或不入镜，不得为了同步而改变衣物或镜头。服装变化使用 field="clothing"，只描述当前画面实际穿着状态，交由当前服装审核/连续性记忆处理；不得把它当成新服装模板自动写入角色卡。',
    '优先输出可直接用于生图的精炼英文标签/描述，避免解释性散文、重复标签和与画面无关的元信息。',
    '若当前任务是柏宝绘任务，必须保留原预设规定的 JSON 输出协议与 images/pages、changes 字段；但分镜数量必须严格服从本次 yuedu 任务明确给出的帧数策略：要求单帧时 images/pages 必须且只能包含 1 项，不得因原预设通常支持多帧而扩展数量。不得擅自改成 yuedu 单图 positive/negative JSON，也不得丢弃角色档案变更。',
    '每个分镜的字段、position/P编号、提示词语言、角色槽位和可选说明均以原预设 schema 为准；不得自行改名、合并分镜或把多张图压成一条提示词。不要输出 Markdown 代码围栏。',
    '只有原预设明确要求 yuedu 单图提示词格式时，才使用 positive/positive_prompt、negative/negative_prompt、aspect、index、charCaptions/char_captions 等字段。',
    '不要输出完整思考过程；若原预设要求 thinking 标签，仅保留简短的结构核查摘要。',
  ].join('\n');
}

/** OpenAI-compatible carrier used only when yuedu's TwinTail tool transport option is enabled. */
export function buildTwinTailStoryboardTool(): Record<string, unknown> {
  return {
    type: 'function',
    function: {
      name: 'submit_story_output',
      description: 'Submit the complete BaiBai-Image result while obeying the explicit frame-count policy in the prompt. Put the original JSON object, including images/pages and changes, as a JSON string in response.',
      parameters: {
        type: 'object',
        properties: {
          response: {
            type: 'string',
            description: 'The complete original preset JSON object serialized as a string, including images/pages and changes fields, with frame count obeying the explicit task policy.',
          },
        },
        required: ['response'],
        additionalProperties: false,
      },
    },
  };
}

const TWIN_TAIL_TOOL_TRANSPORT_MARKER = '[Yuedu × TwinTail submit_story_output transport]';

/** Add the carrier instruction without changing the preset's inner JSON schema. */
export function prepareTwinTailToolTransportMessages(messages: PipelineMessage[]): PipelineMessage[] {
  if (messages.some((message) => typeof message.content === 'string' && message.content.includes(TWIN_TAIL_TOOL_TRANSPORT_MARKER))) {
    return messages;
  }
  const instruction = [
    TWIN_TAIL_TOOL_TRANSPORT_MARKER,
    '当前请求提供了 submit_story_output 工具。请通过该工具提交完整结果，response 参数必须是遵循本次任务帧数策略的原预设 JSON 对象字符串。',
    'response 内部必须保留原预设的 images/pages、changes 及每个分镜的全部字段；若本次任务明确要求单帧，images/pages 必须且只能包含 1 项。不得改成单图 positive/negative 格式，也不要省略角色槽位或状态变更。',
    '不要在工具外输出分镜正文；如果模型端无法调用该工具，则直接输出原预设要求的 JSON 对象。',
  ].join('\n');
  const systemIndex = messages.findIndex((message) => message.role === 'system' || message.role === 'developer');
  if (systemIndex >= 0) {
    const next = [...messages];
    const target = next[systemIndex];
    next[systemIndex] = {
      ...target,
      content: typeof target.content === 'string'
        ? target.content + '\n\n' + instruction
        : Array.isArray(target.content)
          ? [...target.content, { type: 'text', text: instruction }]
          : String(target.content ?? '') + '\n\n' + instruction,
    };
    return next;
  }
  return [{ role: 'system', content: instruction }, ...messages];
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
    if (!isTwinTailExternalPluginEnabled()) return messages;
    if (context.taskKind !== 'illustration-prompt') return messages;
    if (!isTwinTailBaiBaiImageRequest(messages, context.model)) return messages;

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
 * Apply yuedu's per-entry frame policy after parsing TwinTail's native
 * storyboard envelope. Single-frame entries keep the first valid frame while
 * preserving the original changes/thinking metadata and each frame's raw data.
 */
export function applyTwinTailStoryboardFramePolicy(
  result: TwinTailStoryboardResult | null,
  policy: 'single' | 'preset',
): TwinTailStoryboardResult | null {
  if (!result || policy === 'preset' || result.frames.length <= 1) return result;
  return {
    ...result,
    frames: result.frames.slice(0, 1),
  };
}

export function validateTwinTailStoryboard(result: TwinTailStoryboardResult | null): string | null {
  if (!result || result.frames.length === 0) {
    return '双马尾分镜输出无法解析，请检查模型是否完整返回 images/pages JSON；本次不会降级为单张图片。';
  }
  if (result.frames.length > 4) {
    return `双马尾分镜一次最多生成 4 帧，模型返回了 ${result.frames.length} 帧；请缩短正文范围后重试。`;
  }
  return null;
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

  const imageCandidates = toRecords(parsed.images);
  const candidates = imageCandidates.length > 0 ? imageCandidates : toRecords(parsed.pages);
  const selectedSource = imageCandidates.length > 0 ? parsed.images : parsed.pages;
  if (Array.isArray(selectedSource) && selectedSource.some((item) =>
    !item || typeof item !== 'object' || Array.isArray(item)
  )) {
    return null;
  }
  const mappedFrames = candidates.map((item, arrayIndex): TwinTailStoryboardFrame | null => {
    const prompts = item.prompts && typeof item.prompts === 'object'
      ? item.prompts as Record<string, unknown>
      : {};
    const tagValue =
      item.positive_prompt ?? item.positive ?? item.prompt ?? item.tag ??
      item.danbooru ?? prompts.positive_prompt ?? prompts.positive ?? prompts.prompt;
    const nlValue = allowNl ? (item.nl ?? prompts.nl) : undefined;
    const tag = typeof tagValue === 'string' ? tagValue.trim() : '';
    const nl = typeof nlValue === 'string' ? nlValue.trim() : '';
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
  });
  // Do not silently drop malformed frames and queue an incomplete storyboard.
  if (mappedFrames.length === 0 || mappedFrames.some((frame) => frame === null)) return null;
  const frames = mappedFrames as TwinTailStoryboardFrame[];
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
      const rawResponse = (args as Record<string, unknown>).response;
      const response = typeof rawResponse === 'string'
        ? rawResponse
        : rawResponse && typeof rawResponse === 'object' && !Array.isArray(rawResponse)
          ? JSON.stringify(rawResponse)
          : '';
      if (!response) continue;
      if (parseTwinTailStoryboardOutput(response)) return response;
    } catch {
      // Ignore unrelated or malformed tool calls and let the ordinary path handle them.
    }
  }
  return null;
}

/**
 * Unwrap TwinTail's synthetic submit_story_output carrier for non-storyboard
 * reader requests prepared by the embedded TwinTail runtime.
 */
export function extractTwinTailToolResponse(toolCalls: unknown[]): string | null {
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
      const rawResponse = (args as Record<string, unknown>).response;
      if (typeof rawResponse === 'string' && rawResponse.trim()) {
        return rawResponse.trim();
      }
      if (rawResponse && typeof rawResponse === 'object' && !Array.isArray(rawResponse)) {
        return JSON.stringify(rawResponse);
      }
    } catch {
      // Ignore unrelated or malformed tool calls.
    }
  }
  return null;
}
