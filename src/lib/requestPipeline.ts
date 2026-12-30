import { closeTruncatedJson } from './responseRecovery.ts';
/**
 * Provider-neutral request/response helpers for reader tasks.
 */
export type ReaderTaskKind = 'chapter-generation' | 'character-extraction' | 'illustration-prompt' | 'text-analysis' | 'unknown';
export interface PipelineMessage {
  role: string; content: unknown; name?: string; tool_call_id?: string;
  tool_calls?: unknown[]; function_call?: unknown;
}
export interface ResponseClassification {
  outcome: 'success' | 'empty' | 'refusal' | 'truncated' | 'tool-call' | 'error';
  finishReason: string; rawFinishReason?: string; text: string; reasoning: string; refusal: string; toolCalls: unknown[];
}
const REFUSAL_PATTERNS = [
  /我无法(?:根据|按照|基于|为您|为你|处理|生成|提供|完成)/,
  /(?:抱歉|对不起|很遗憾)[，,\s]*(?:我)?无法/,
  /\b(?:i cannot|i can't|i am unable to|i'm unable to)\b.{0,100}\b(?:generate|create|provide|assist|fulfill|comply|process|write)\b/i,
  /\b(?:cannot fulfill this request|violates? (?:my|our) (?:content|safety) polic)/i,
];
function getPipelineMessageText(message: PipelineMessage): string {
  const parts: string[] = [];
  const add = (value: unknown) => {
    if (typeof value === 'string') parts.push(value);
    else if (Array.isArray(value)) {
      for (const item of value) {
        if (!item || typeof item !== 'object') continue;
        const part = item as Record<string, unknown>;
        if (typeof part.text === 'string') parts.push(part.text);
        else if (typeof part.content === 'string') parts.push(part.content);
      }
    }
  };
  add(message.content);
  const collectCall = (value: unknown) => {
    if (!value || typeof value !== 'object') return;
    const call = value as Record<string, unknown>;
    if (typeof call.name === 'string') parts.push(call.name);
    if (typeof call.arguments === 'string') parts.push(call.arguments);
    if (call.function && typeof call.function === 'object') collectCall(call.function);
  };
  if (Array.isArray(message.tool_calls)) message.tool_calls.forEach(collectCall);
  collectCall(message.function_call);
  return parts.join('\n');
}

/** Classify the purpose of a model call without depending on one preset's exact wording. */
export function classifyReaderTask(messages: PipelineMessage[]): ReaderTaskKind {
  const text = messages.map(getPipelineMessageText).join('\n').toLowerCase();
  // Illustration/storyboard intent takes precedence over role-card references inside
  // an illustration preset; otherwise TwinTail can be misclassified as extraction.
  const explicitIllustrationTask =
    /绘图提示词|danbooru|positive_prompt|char_captions|\[companion illustration metadata mode|你是严谨的剧情画面规划与生图提示词编写员|你是严谨的漫画分镜师与生图提示词编写员|输出配套的视觉分镜与生图 json/.test(text);
  if (explicitIllustrationTask) return 'illustration-prompt';
  if (/角色档案|提取.{0,12}角色|characters\s*["']?\s*:|外貌 tag 转换器/.test(text)) {
    return 'character-extraction';
  }
  if (/章节正文|续写|继续写|正文生成/.test(text)) return 'chapter-generation';
  if (/分析|总结|摘要|提纲/.test(text)) return 'text-analysis';
  return 'unknown';
}
function safeTextPart(value: unknown): string {
  if (typeof value === 'string') return value;
  if (!value || typeof value !== 'object') return '';
  const item = value as Record<string, unknown>;
  if (typeof item.text === 'string') return item.text;
  if (typeof item.content === 'string') return item.content;
  return '';
}
/** Keep provider-native tool-call metadata that is required when a tool turn is replayed. */
export function sanitizeProviderToolCalls(input: unknown): unknown[] {
  if (!Array.isArray(input)) return [];
  return input.slice(0, 32).flatMap((rawCall) => {
    if (!rawCall || typeof rawCall !== 'object') return [];
    const call = rawCall as Record<string, unknown>;
    const fn = call.function as Record<string, unknown> | undefined;
    if (typeof call.id !== 'string' || !fn || typeof fn.name !== 'string' || typeof fn.arguments !== 'string') return [];
    const safe: Record<string, unknown> = {
      id: call.id.slice(0, 128),
      type: 'function',
      function: { name: fn.name.slice(0, 128), arguments: fn.arguments.slice(0, 200000) },
    };
    for (const key of ['thoughtSignature', 'thought_signature', 'signature']) {
      if (typeof call[key] === 'string') safe[key] = (call[key] as string).slice(0, 8192);
    }
    if (call.extra_content && typeof call.extra_content === 'object') {
      const extra = call.extra_content as Record<string, unknown>;
      const google = extra.google && typeof extra.google === 'object' ? extra.google as Record<string, unknown> : undefined;
      if (google && typeof google.thought_signature === 'string') {
        safe.extra_content = { google: { thought_signature: google.thought_signature.slice(0, 8192) } };
      }
    }
    if (call.cache_control && typeof call.cache_control === 'object') {
      const cache = call.cache_control as Record<string, unknown>;
      if (typeof cache.type === 'string') {
        safe.cache_control = { type: cache.type.slice(0, 32) };
      }
    }
    if (call.provider === 'gemini' || call.provider === 'anthropic' || call.provider === 'responses') {
      safe.provider = call.provider;
    }
    return [safe];
  });
}

export function normalizeReaderMessages(input: unknown): PipelineMessage[] {
  if (!Array.isArray(input)) return [];
  const allowed = new Set(['system','developer','user','assistant','tool','function']);
  const result: PipelineMessage[] = [];
  for (const raw of input) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    if (typeof item.role !== 'string') continue;
    const role = item.role.toLowerCase();
    if (!allowed.has(role)) continue;
    const content = typeof item.content === 'string' || Array.isArray(item.content) ? item.content : null;
    if (content === null && role !== 'assistant') continue;
    const message: PipelineMessage = { role, content: content ?? '' };
    if (typeof item.name === 'string') message.name = item.name.slice(0, 64);
    if (typeof item.tool_call_id === 'string') message.tool_call_id = item.tool_call_id.slice(0, 128);
    if (Array.isArray(item.tool_calls)) {
      message.tool_calls = item.tool_calls.slice(0, 32).filter(call => {
        if (!call || typeof call !== 'object') return false;
        const c = call as Record<string, unknown>;
        const fn = c.function as Record<string, unknown> | undefined;
        return typeof c.id === 'string' && typeof fn?.name === 'string' && typeof fn.arguments === 'string';
      });
    }
    if (item.function_call && typeof item.function_call === 'object') {
      const fn = item.function_call as Record<string, unknown>;
      if (typeof fn.name === 'string' && typeof fn.arguments === 'string') {
        message.function_call = { name: fn.name.slice(0, 128), arguments: fn.arguments };
      }
    }
    result.push(message);
  }
  return result;
}
export function extractTextFromContent(content: unknown): string {
  if (typeof content === 'string') return content.trim();
  if (!Array.isArray(content)) return '';
  return content.map(safeTextPart).filter(Boolean).join('').trim();
}
function extractGeminiText(data: Record<string, unknown>): string {
  const candidates = Array.isArray(data.candidates) ? data.candidates : [];
  const first = candidates[0] as Record<string, unknown> | undefined;
  const content = first?.content as Record<string, unknown> | undefined;
  const parts = Array.isArray(content?.parts) ? content.parts : [];
  return parts.map(safeTextPart).filter(Boolean).join('').trim();
}
function extractResponsesText(data: Record<string, unknown>): string {
  if (typeof data.output_text === 'string') return data.output_text.trim();
  const output = Array.isArray(data.output) ? data.output : [];
  const chunks: string[] = [];
  for (const item of output) {
    if (!item || typeof item !== 'object') continue;
    const content = (item as Record<string, unknown>).content;
    if (Array.isArray(content)) for (const part of content) {
      const p = part as Record<string, unknown>;
      if (typeof p.text === 'string') chunks.push(p.text);
    }
  }
  return chunks.join('').trim();
}
function recoverToolCallArguments(calls: unknown[]): unknown[] {
  return calls.map((raw) => {
    if (!raw || typeof raw !== 'object') return raw;
    const call = raw as Record<string,unknown>;
    if (!call.function || typeof call.function !== 'object') return raw;
    const fn = call.function as Record<string,unknown>;
    if (typeof fn.arguments !== 'string') return raw;
    const recovered = closeTruncatedJson(fn.arguments);
    return recovered.changed ? { ...call, function: { ...fn, arguments: recovered.text } } : raw;
  });
}
/** Extracts common provider response envelopes without assuming one provider. */
export function extractProviderResponse(raw: unknown): ResponseClassification {
  if (!raw || typeof raw !== 'object') return { outcome:'empty', finishReason:'', text:'', reasoning:'', refusal:'', toolCalls:[] };
  const data = raw as Record<string, unknown>;
  const choices = Array.isArray(data.choices) ? data.choices : [];
  const choice = choices[0] as Record<string, unknown> | undefined;
  const message = choice?.message as Record<string, unknown> | undefined;
  const candidates = Array.isArray(data.candidates) ? data.candidates : [];
  const candidate = candidates[0] as Record<string, unknown> | undefined;
  const candidateContent = candidate?.content as Record<string, unknown> | undefined;
  const candidateParts = Array.isArray(candidateContent?.parts) ? candidateContent.parts : [];
  const incompleteDetails = data.incomplete_details && typeof data.incomplete_details === 'object'
    ? data.incomplete_details as Record<string,unknown> : undefined;
  const promptFeedback = data.promptFeedback && typeof data.promptFeedback === 'object'
    ? data.promptFeedback as Record<string,unknown> : undefined;
  const finishRaw = String(choice?.finish_reason ?? data.stop_reason ?? candidate?.finishReason ?? incompleteDetails?.reason ?? data.status ?? '');
  const finishReason = ['MAX_TOKENS','max_tokens','max_output_tokens'].includes(finishRaw) ? 'length' : finishRaw;
  let text = extractTextFromContent(message?.content ?? data.content);
  if (!text && candidates.length) text = candidateParts.map(safeTextPart).filter(Boolean).join('').trim();
  if (!text && (data.output || data.output_text)) text = extractResponsesText(data);
  const reasoning = String(message?.reasoning_content ?? message?.reasoning ?? data.reasoning ?? '');
  const refusal = String(message?.refusal ?? data.refusal ?? '');
  const toolCalls: unknown[] = Array.isArray(message?.tool_calls) ? [...message!.tool_calls as unknown[]] : [];
  if (message?.function_call && typeof message.function_call === 'object') {
    const fn = message.function_call as Record<string, unknown>;
    if (typeof fn.name === 'string') toolCalls.push({ id:'legacy-function-call', type:'function', function:{name:fn.name,arguments:typeof fn.arguments==='string'?fn.arguments:JSON.stringify(fn.arguments ?? {})} });
  }
  for (const partRaw of candidateParts) {
    if (!partRaw || typeof partRaw !== 'object') continue;
    const part = partRaw as Record<string, unknown>;
    const call = part.functionCall;
    if (call && typeof call === 'object') {
      const fn = call as Record<string, unknown>;
      if (typeof fn.name === 'string') toolCalls.push({
        ...fn,
        ...(typeof part.thoughtSignature === 'string' ? {thoughtSignature:part.thoughtSignature} : {}),
        id:typeof fn.id==='string'?fn.id:'gemini-function-call',
        provider:'gemini',
        type:'function',
        function:{name:fn.name,arguments:JSON.stringify(fn.args ?? {})},
      });
    }
  }
  if (Array.isArray(data.content)) {
    for (const block of data.content) {
      if (!block || typeof block !== 'object') continue;
      const item = block as Record<string, unknown>;
      if (item.type === 'tool_use' && typeof item.name === 'string') {
        toolCalls.push({...item, id:typeof item.id==='string'?item.id:'anthropic-tool-use', provider:'anthropic', type:'function', function:{name:item.name,arguments:JSON.stringify(item.input ?? {})}});
      }
    }
  }
  if (Array.isArray(data.output)) {
    for (const item of data.output) {
      if (!item || typeof item !== 'object') continue;
      const call = item as Record<string, unknown>;
      if (call.type === 'function_call' && typeof call.name === 'string') {
        toolCalls.push({...call, id:typeof call.call_id==='string'?call.call_id:'responses-function-call', provider:'responses', type:'function', function:{name:call.name,arguments:typeof call.arguments==='string'?call.arguments:JSON.stringify(call.arguments ?? {})}});
      }
    }
  }
  const isRefusal = refusal.trim() || finishRaw === 'refusal' || finishRaw === 'SAFETY' || Boolean(promptFeedback?.blockReason) || REFUSAL_PATTERNS.some(re => re.test(text));
  const recoveredToolCalls = recoverToolCallArguments(toolCalls);
  if (isRefusal) return { outcome:'refusal', finishReason, rawFinishReason:finishRaw, text, reasoning, refusal:refusal || ((finishRaw === 'refusal' || finishRaw === 'SAFETY') ? finishRaw : String(promptFeedback?.blockReason ?? '')), toolCalls:recoveredToolCalls };
  if (recoveredToolCalls.length) return { outcome:'tool-call', finishReason, rawFinishReason:finishRaw, text, reasoning, refusal, toolCalls:recoveredToolCalls };
  if (finishReason === 'length') return { outcome:'truncated', finishReason, rawFinishReason:finishRaw, text, reasoning, refusal, toolCalls:recoveredToolCalls };
  return { outcome: text ? 'success' : 'empty', finishReason, rawFinishReason:finishRaw, text, reasoning, refusal, toolCalls:recoveredToolCalls };
}
/** Output hygiene: remove known internal helper tails, not ordinary prose. */
export function cleanReaderOutput(input: string, customTags: string[] = []): string {
  let text = input.replace(/\r\n?/g, '\n');
  text = text.replace(/\n?\s*<\/?(?:tw-postscript|xxs-npc-memo|hallucinated-update-variables)[^>]*>[\s\S]*$/i, '');
  text = text.replace(/\n?\s*\[\[(?:START|END)_(?:TW_POSTSCRIPT|NPC_MEMO)\]\][\s\S]*$/i, '');
  for (const tag of customTags) {
    const escaped = tag.replace(/[.*+?^{}()|[\]\\$]/g, '\\$&');
    if (escaped) text = text.replace(new RegExp(escaped, 'gi'), '');
  }
  return text.replace(/[ \t]+\n/g, '\n').replace(/\n{4,}/g, '\n\n\n').trim();
}
export function buildRetryPlan(params: { attempt: number; maxTokens: number; outcome: ResponseClassification['outcome']; finishReason?: string }): { retry: boolean; maxTokens: number; reason: string } {
  const { attempt, maxTokens, outcome, finishReason = '' } = params;
  if (attempt >= 2) return { retry:false, maxTokens, reason:'retry-limit' };
  if (outcome === 'refusal' || outcome === 'tool-call' || outcome === 'error') return { retry:false, maxTokens, reason:outcome };
  if (outcome === 'empty' || outcome === 'truncated' || finishReason === 'length') {
    return { retry:true, maxTokens:Math.min(16384, Math.max(maxTokens + 1024, Math.round(maxTokens * 1.5))), reason:outcome === 'empty' ? 'empty-response' : 'truncated-response' };
  }
  return { retry:false, maxTokens, reason:'complete' };
}
