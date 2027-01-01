import {
  anthropicMessagesFromPipeline,
  anthropicSystemFromPipeline,
  buildProviderRequest,
  responsesInputFromMessages,
  type ProviderProtocol,
} from './providerProtocols';
import type { PipelineMessage } from './requestPipeline';
import { prepareReaderRequest, registerReaderRequestHook } from './readerRequestAdapter';
import {
  buildTwinTailStoryboardTool,
  classifyTwinTailBaiBaiTask,
  isTwinTailBaiBaiImageRequest,
  prepareTwinTailToolTransportMessages,
  twinTailIllustrationRequestHook,
} from './twintailIllustrationAdapter';
import { getTwinTailApi, isTwinTailExternalPluginEnabled } from './twintailEmbeddedHost';
import { recordPluginLog } from './pluginLogs';
registerReaderRequestHook(twinTailIllustrationRequestHook);

let currentChatMessages: Record<string, unknown>[] = [];
let currentBookSessionId = '';
interface PendingTwinTailResponseContext {
  npcMemoCtx?: unknown;
  outputArmor: boolean;
}

const pendingTwinTailResponseContexts = new Map<string, PendingTwinTailResponseContext>();

/**
 * Apply TwinTail's original output unmasker to the provider's completed text.
 * The proxy already parses provider protocols, so this uses the original
 * StreamingUnmasker on the extracted content rather than replaying SSE frames.
 */
export function processTwinTailResponse(requestId: string, content: string): string {
  const responseContext = pendingTwinTailResponseContexts.get(requestId);
  pendingTwinTailResponseContexts.delete(requestId);
  if (!content || !responseContext) return content;
  const api = typeof window !== 'undefined' ? window.__twintailPlugin__ : undefined;
  const Decoder = api?._internals?.StreamingUnmasker;
  if (typeof Decoder !== 'function') return content;
  try {
    const decoder = new Decoder(responseContext.outputArmor, {
      ...(responseContext.npcMemoCtx
        ? { captureNpcMemo: true, npcMemoCtx: responseContext.npcMemoCtx }
        : {}),
    });
    return decoder.feed(content) + decoder.flush();
  } catch (error) {
    console.warn('[yuedu][TwinTail] 原版响应解码失败', error);
    return content;
  }
}

export function getCurrentTwinTailContext(): Record<string, unknown> | null {
  return currentBookSessionId ? { chatId: currentBookSessionId } : null;
}

export function getCurrentTwinTailChatMessages(): Record<string, unknown>[] {
  return currentChatMessages;
}

function readOutputTokenLimit(protocol: ProviderProtocol, body: Record<string, unknown>): number | null {
  if (protocol === 'gemini') {
    const generationConfig = body.generationConfig;
    if (generationConfig && typeof generationConfig === 'object') {
      const value = (generationConfig as Record<string, unknown>).maxOutputTokens;
      return typeof value === 'number' ? value : null;
    }
    return null;
  }
  const key = protocol === 'responses' ? 'max_output_tokens' : 'max_tokens';
  const value = body[key];
  return typeof value === 'number' ? value : null;
}

function readThinkingConfig(protocol: ProviderProtocol, body: Record<string, unknown>): string {
  const values: Record<string, unknown> = {};
  for (const key of ['reasoning_effort', 'reasoning', 'thinking']) {
    if (body[key] !== undefined) values[key] = body[key];
  }
  if (protocol === 'gemini') {
    const generationConfig = body.generationConfig;
    if (generationConfig && typeof generationConfig === 'object') {
      const thinkingConfig = (generationConfig as Record<string, unknown>).thinkingConfig;
      if (thinkingConfig !== undefined) values.generationConfigThinkingConfig = thinkingConfig;
    }
  }
  return Object.keys(values).length ? JSON.stringify(values) : '(none)';
}

function contentText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map((part) => {
    if (!part || typeof part !== 'object') return '';
    const item = part as Record<string, unknown>;
    return typeof item.text === 'string' ? item.text : '';
  }).join('');
}

export interface TwinTailClientRequestInput {
  protocol: ProviderProtocol;
  baseUrl: string;
  apiKey: string;
  model: string;
  messages: Record<string, unknown>[];
  temperature: number;
  maxTokens: number;
  reasoningEffort?: string;
  jsonMode?: boolean;
  bookId?: string;
  bookTitle?: string;
  chapterId?: string;
  chapterIndex?: number;
  presetId?: string;
  caller?: string;
  requestId?: string;
  twinTailToolTransport?: boolean;
  /** yuedu-specific minimum output budget for detected Gemini 4 BaiBai-Image Tag tasks. */
  twinTailBaiBaiImageMaxTokens?: number;
  /** Internal consistency-audit calls must not pass through TwinTail's native request transformer. */
  bypassTwinTail?: boolean;
}

export function reportTwinTailRequestSkipped(input: {
  protocol: ProviderProtocol;
  model: string;
  caller: string;
  reason: string;
  messageCount: number;
}): void {
  const event = {
    source: 'yuedu-request-adapter',
    outcome: 'bypass',
    reason: input.reason,
    protocol: input.protocol,
    model: input.model,
    caller: input.caller,
    messageCount: input.messageCount,
    requestId: `tt-${Date.now().toString(36)}`,
  };
  try {
    const host = typeof window !== 'undefined' ? window.__TWINTAIL_EMBEDDED_HOST__ : undefined;
    if (host?.onDiagnostic) {
      host.onDiagnostic(event);
      return;
    }
    recordPluginLog({
      action: 'prepare',
      outcome: 'empty',
      source: input.caller,
      model: input.model,
      summary: `TwinTail 诊断: bypass（${input.reason}）`,
      detail: `protocol=${input.protocol} · messages=${input.messageCount} · requestId=${event.requestId}`,
      preview: JSON.stringify(event),
    });
  } catch { /* Diagnostics must never affect request delivery. */ }
}

/**
 * Runs the original TwinTail request transformer in the browser, where its
 * embedded userscript runtime exists. The server remains responsible for
 * endpoint validation, credentials, network transport and response parsing.
 */
export function prepareTwinTailClientBody(
  input: TwinTailClientRequestInput,
): { endpoint: string; body?: Record<string, unknown>; result?: Record<string, unknown>; requestId: string } {
  const twinTailEnabled = isTwinTailExternalPluginEnabled() && input.bypassTwinTail !== true;
  const manualProfile = (() => {
    try {
      if (typeof window === 'undefined') return 'auto';
      const value = window.localStorage.getItem('yuedu:twintail:modelProfileOverride') || 'auto';
      return ['4a', '4h', 'he', '4c', '4n', '38f'].includes(value) ? value : 'auto';
    } catch { return 'auto'; }
  })();
  const isGemini4Profile = ['4a', '4h', 'he', '4c', '4n'].includes(manualProfile)
    || /gemini[-_.\\s]*4/i.test(input.model);
  const isBaiBaiImageTag = isTwinTailBaiBaiImageRequest(
    input.messages as unknown as PipelineMessage[],
    input.model,
  );
  const rawBaiBaiImageMaxTokens = input.twinTailBaiBaiImageMaxTokens ?? 2400;
  const configuredBaiBaiImageMaxTokens = Number.isFinite(rawBaiBaiImageMaxTokens)
    ? Math.min(65536, Math.max(2400, Math.floor(rawBaiBaiImageMaxTokens)))
    : 2400;
  const applyBaiBaiImageOutputBudget =
    twinTailEnabled && isGemini4Profile && isBaiBaiImageTag;
  const requestMaxTokens = applyBaiBaiImageOutputBudget
    ? Math.max(input.maxTokens, configuredBaiBaiImageMaxTokens)
    : input.maxTokens;
  const storyboardToolTransport = twinTailEnabled && input.twinTailToolTransport === true &&
    isTwinTailBaiBaiImageRequest(input.messages as unknown as PipelineMessage[], input.model);
  const sourceMessages = storyboardToolTransport
    ? prepareTwinTailToolTransportMessages(input.messages as unknown as PipelineMessage[]) as unknown as Record<string, unknown>[]
    : input.messages;
  const readerPreparation = prepareReaderRequest(sourceMessages, {
    protocol: input.protocol,
    model: input.model,
    attempt: 0,
  });
  const requestMessages = readerPreparation.messages as unknown as PipelineMessage[];
  const provider = buildProviderRequest({
    protocol: input.protocol,
    baseUrl: input.baseUrl,
    apiKey: input.apiKey,
    model: input.model,
    messages: requestMessages,
    temperature: input.temperature,
    maxTokens: requestMaxTokens,
    reasoningEffort: input.reasoningEffort,
    jsonMode: input.jsonMode && !storyboardToolTransport,
    ...(storyboardToolTransport
      ? { tools: [buildTwinTailStoryboardTool()], toolChoice: 'auto' }
      : {}),
  });
  currentBookSessionId = input.bookId ? `yuedu-book:${input.bookId}` : '';
  const host = typeof window !== 'undefined' ? window.__TWINTAIL_EMBEDDED_HOST__ : undefined;
  const requestId = input.requestId || `tt-${Date.now().toString(36)}`;
  const diagnostic = (outcome: string, reason?: string, extra?: Record<string, unknown>) => {
    const event = {
      source: 'yuedu-request-adapter',
      outcome,
      requestId,
      protocol: input.protocol,
      endpoint: provider.endpoint,
      model: input.model,
      caller: input.caller || 'yuedu-reader',
      messageCount: input.messages.length,
      outputLimitBefore: readOutputTokenLimit(input.protocol, provider.body),
      thinkingBefore: readThinkingConfig(input.protocol, provider.body),
      ...(applyBaiBaiImageOutputBudget ? {
        baiBaiImageOutputLimitConfigured: configuredBaiBaiImageMaxTokens,
        baiBaiImageOutputLimitApplied: requestMaxTokens,
      } : {}),
      ...(input.presetId ? { presetId: input.presetId } : {}),
      ...(input.bookId ? { bookId: input.bookId } : {}),
      ...(typeof input.chapterIndex === 'number' ? { chapterIndex: input.chapterIndex } : {}),
      ...(reason ? { reason: reason.slice(0, 500) } : {}),
      ...(extra || {}),
    };
    try {
      if (host?.onDiagnostic) {
        host.onDiagnostic(event);
      } else {
        recordPluginLog({
          action: 'prepare',
          outcome: outcome === 'prepared' ? 'success' : outcome === 'prepare-error' || outcome === 'api-unavailable' ? 'error' : 'empty',
          source: input.caller || 'TwinTail',
          target: provider.endpoint,
          model: input.model,
          summary: `TwinTail 诊断: ${outcome}${reason ? `（${reason.slice(0, 180)}）` : ''}`,
          detail: `requestId=${requestId} · protocol=${input.protocol} · messages=${input.messages.length}`,
          preview: JSON.stringify(event),
        });
      }
    } catch { /* Diagnostics must never affect request delivery. */ }
  };
  if (!twinTailEnabled) {
    diagnostic('bypass', input.bypassTwinTail === true ? 'consistency-audit-bypass' : 'external-plugin-disabled');
    return { endpoint: provider.endpoint, body: provider.body, requestId };
  }
  if (!host) {
    diagnostic('host-unavailable', 'TwinTail embedded host 未安装');
    return { endpoint: provider.endpoint, requestId };
  }
  let api: ReturnType<typeof getTwinTailApi>;
  try {
    api = getTwinTailApi();
  } catch {
    diagnostic('api-unavailable', 'TwinTail API 未初始化');
    return { endpoint: provider.endpoint, requestId };
  }

  const previous = host.getChatMessages;
  const chat = readerPreparation.messages.map((message) => ({
    role: message.role,
    is_user: message.role === 'user',
    is_system: message.role === 'system' || message.role === 'developer',
    mes: contentText(message.content),
    content: message.content,
    name: message.name,
  }));
  currentChatMessages = chat;
  host.getChatMessages = () => chat;
  try {
    const taskKind = readerPreparation.taskKind;
    const requestMeta: Record<string, unknown> = {
      caller: input.caller || 'yuedu-reader',
      protocol: input.protocol,
      model: input.model,
      taskKind,
      bookId: input.bookId,
      bookTitle: input.bookTitle,
      chapterId: input.chapterId,
      chapterIndex: input.chapterIndex,
      presetId: input.presetId,
      currentUserText: [...chat].reverse().find((message) => message.is_user)?.mes || '',
    };
    // Responses API uses "input" rather than "messages". Supply TwinTail a
    // temporary message view for its classifier/transformer, then serialize the
    // transformed messages back to native Responses input below.
    const nativeGeminiTagBridge = input.protocol === 'gemini'
      && classifyTwinTailBaiBaiTask(requestMessages) === 'baibai_image_tag'
      && isTwinTailBaiBaiImageRequest(requestMessages, input.model);
    const nativeAnthropicTagBridge = input.protocol === 'anthropic'
      && classifyTwinTailBaiBaiTask(requestMessages) === 'baibai_image_tag'
      && isTwinTailBaiBaiImageRequest(requestMessages, input.model);
    const anthropicSystemBridgeName = '__yuedu_twintail_system_bridge__';
    const twinTailRequestBody = input.protocol === 'responses'
      ? (() => {
          const body: Record<string, unknown> = { ...provider.body, messages: requestMessages };
          // The temporary messages view is authoritative during TwinTail
          // processing; keeping the original input would double-count tokens.
          delete body.input;
          return body;
        })()
      : nativeGeminiTagBridge
        ? {
            ...provider.body,
            // Classifier-only marker: the original native contents remain authoritative.
            messages: [{ role: 'system', content: '[COMPANION ILLUSTRATION METADATA MODE v1]' }],
            __yueduGoogleNativeBridge: true,
          }
        : nativeAnthropicTagBridge
          ? (() => {
              const body: Record<string, unknown> = {
                ...provider.body,
                messages: requestMessages.filter((message) => message.role !== 'system' && message.role !== 'developer'),
              };
              const system = anthropicSystemFromPipeline(requestMessages);
              delete body.system;
              (body.messages as PipelineMessage[]).unshift({
                role: 'system',
                name: anthropicSystemBridgeName,
                content: '[COMPANION ILLUSTRATION METADATA MODE v1]' + (system ? '\n\n' + system : ''),
              });
              return body;
            })()
          : provider.body;
    // yuedu's LLM calls are standalone provider requests, not SillyTavern chat payloads.
    // Add the original normal-chat discriminator only for TwinTail's in-memory classification;
    // it is removed from the provider body after TwinTail has applied its native request logic.
    const injectedStoryType = typeof twinTailRequestBody.type !== 'string';
    if (injectedStoryType) twinTailRequestBody.type = 'normal';
    // Manual profile selection is a classifier-only alias. The real provider model
    // remains unchanged in the outbound request after TwinTail has classified it.
    const originalModelValue = twinTailRequestBody.model;
    const profileAliases: Record<string, string> = {
      '4a': 'gemini-4-argon',
      '4h': 'gemini-4-hydrogen',
      he: 'gemini-4-helium',
      '4c': 'gemini-4-carbon',
      '4n': 'gemini-4-neon',
      '38f': 'gemini-3.8-flash',
    };
    if (manualProfile !== 'auto') twinTailRequestBody.model = profileAliases[manualProfile];
    const result = api.prepareRequest?.(
      JSON.stringify(twinTailRequestBody),
      provider.endpoint,
      requestMeta,
    ) as Record<string, unknown> | undefined;
    const npcMemoCtx = result?.npcMemoCtx && typeof result.npcMemoCtx === 'object'
      ? {
          ...(result.npcMemoCtx as Record<string, unknown>),
          // Chat floor indices have no stable equivalent in yuedu; keep the original
          // memo record book-scoped instead of letting swipe/delete-floor cleanup
          // mistake a changing prompt-message count for deleted chat floors.
          userFloorIndex: -1,
          replyFloorIndex: -1,
        }
      : undefined;
    const outputArmor = Boolean(result?.summary && typeof result.summary === 'object' && (result.summary as Record<string, unknown>).outputArmor === true);
    if (npcMemoCtx || outputArmor) {
      pendingTwinTailResponseContexts.set(requestId, { npcMemoCtx, outputArmor });
      while (pendingTwinTailResponseContexts.size > 32) {
        const oldest = pendingTwinTailResponseContexts.keys().next().value;
        if (oldest) pendingTwinTailResponseContexts.delete(oldest);
      }
    }
    const rawSummary = result?.summary && typeof result.summary === 'object'
      ? result.summary as Record<string, unknown>
      : undefined;
    const summaryInfo = rawSummary
      ? {
          tier: rawSummary.requestTier,
          tierReason: rawSummary.tierReason,
          bypassed: rawSummary.bypassed,
          bypassReason: rawSummary.bypassReason,
          inputMode: rawSummary.inputMode,
          outputMode: rawSummary.outputMode,
          outputArmor: rawSummary.outputArmor,
          maintenanceMode: rawSummary.maintenanceMode,
          nativeThinkingModeApplied: rawSummary.nativeThinkingModeApplied,
          inputModeDegradedFrom: rawSummary.inputModeDegradedFrom,
          escapeSyncStrengthApplied: rawSummary.escapeSyncStrengthApplied,
          toolWanted: rawSummary.toolWanted,
          toolInputTransport: rawSummary.toolInputTransport,
          toolPlusArmorInjected: rawSummary.toolPlusArmorInjected,
          toolIntentSource: rawSummary.toolIntentSource,
          transportBypassReason: rawSummary.transportBypassReason,
          detectedModel: rawSummary.detectedModel,
          modelProfile: rawSummary.modelProfile,
          activePreset: rawSummary.activePreset,
          wlSummary: rawSummary.wlSummary,
          rawEstimatedInputTokens: rawSummary.rawEstimatedInputTokens,
          estimatedInputTokens: rawSummary.estimatedInputTokens,
          pluginAddedInputTokens: rawSummary.pluginAddedInputTokens,
          prepNotes: rawSummary.prepNotes,
        }
      : undefined;
    // TwinTail's passthrough-clean is not a full bypass: the original runtime
    // may have intentionally cleaned the payload before allowing it through.
    // Preserve that exact body. True bypass/lrl-skip results remain untouched.
    if (!result
      || (result.kind !== 'prepared' && result.kind !== 'passthrough-clean')
      || typeof result.body !== 'string') {
      const reason = typeof result?.reason === 'string' ? result.reason : undefined;
      diagnostic(
        typeof result?.kind === 'string' ? result.kind : 'invalid-result',
        reason,
        {
          taskKind,
          toolTransport: storyboardToolTransport,
          changed: result?.changed,
          ...(summaryInfo ? { summary: summaryInfo, tier: summaryInfo.tier, outputMode: summaryInfo.outputMode } : {}),
        },
      );
      return { endpoint: provider.endpoint, result, requestId };
    }
    try {
      const parsed = JSON.parse(result.body);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const body = parsed as Record<string, unknown>;
        if (manualProfile !== 'auto') {
          if (originalModelValue === undefined) delete body.model;
          else body.model = originalModelValue;
        }
        if (injectedStoryType && body.type === 'normal') delete body.type;
        if (input.protocol === 'gemini' && nativeGeminiTagBridge) {
          delete body.messages;
          delete body.__yueduGoogleNativeBridge;
        }
        if (input.protocol === 'anthropic' && nativeAnthropicTagBridge && Array.isArray(body.messages)) {
          const messages = body.messages as PipelineMessage[];
          const marker = '[COMPANION ILLUSTRATION METADATA MODE v1]';
          const systemMessages = messages
            .filter((message) => message.role === 'system' || message.role === 'developer')
            .map((message) => {
              if (message.name !== anthropicSystemBridgeName) return message;
              const bridgeContent = contentText(message.content);
              return {
                ...message,
                content: bridgeContent.startsWith(marker)
                  ? bridgeContent.slice(marker.length).replace(/^\s*\n\s*\n/, '')
                  : bridgeContent,
              };
            });
          const restoredSystem = anthropicSystemFromPipeline(systemMessages);
          if (restoredSystem) body.system = restoredSystem;
          else if (typeof provider.body.system === 'string') body.system = provider.body.system;
          else delete body.system;
          body.messages = anthropicMessagesFromPipeline(
            messages.filter((message) => message.role !== 'system' && message.role !== 'developer'),
          );
        }
        if (input.protocol === 'responses') {
          if (Array.isArray(body.messages)) {
            body.input = responsesInputFromMessages(body.messages as PipelineMessage[]);
            delete body.messages;
          }
          // TwinTail's Gemini-family Story policy uses the OpenAI-compatible
          // max_tokens field; Responses API names the same limit max_output_tokens.
          if (typeof body.max_tokens === 'number') {
            body.max_output_tokens = body.max_tokens;
            delete body.max_tokens;
          }
        }
        let anthropicNormalized = false;
        if (input.protocol === 'anthropic') {
          anthropicNormalized = true;
          if (!('user' in provider.body) && 'user' in body) {
            delete body.user;
          }
          if (!('max_tokens' in body) && 'max_tokens' in provider.body) {
            body.max_tokens = provider.body.max_tokens;
          }
          if (Array.isArray(body.tools)) {
            body.tools = body.tools.map((rawTool) => {
              if (!rawTool || typeof rawTool !== 'object') return rawTool;
              const tool = rawTool as Record<string, unknown>;
              const fn = tool.function;
              if (tool.type === 'function' && fn && typeof fn === 'object') {
                const record = fn as Record<string, unknown>;
                return {
                  name: record.name,
                  ...(typeof record.description === 'string' ? { description: record.description } : {}),
                  input_schema: record.parameters && typeof record.parameters === 'object'
                    ? record.parameters
                    : { type: 'object', properties: {} },
                };
              }
              return rawTool;
            });
          }
          if (typeof body.tool_choice === 'string') {
            if (body.tool_choice === 'auto') body.tool_choice = { type: 'auto' };
            else if (body.tool_choice === 'required') body.tool_choice = { type: 'any' };
            else if (body.tool_choice === 'none') delete body.tool_choice;
          }
        }
        if (storyboardToolTransport && Array.isArray(provider.body.tools)) {
          const rawCurrentTools = Array.isArray(body.tools) ? body.tools : [];
          // Keep the post-TwinTail tool list homogeneous: each provider has a
          // different top-level schema and mixed OpenAI/native entries are invalid.
          const currentTools = rawCurrentTools.flatMap((rawTool): Record<string, unknown>[] => {
            if (!rawTool || typeof rawTool !== 'object') return [];
            const tool = rawTool as Record<string, unknown>;
            const fn = tool.function as Record<string, unknown> | undefined;
            if (input.protocol === 'gemini') {
              if (Array.isArray(tool.functionDeclarations)) return [tool];
              if (tool.type === 'function' && typeof fn?.name === 'string') {
                return [{
                  functionDeclarations: [{
                    name: fn.name,
                    ...(typeof fn.description === 'string' ? { description: fn.description } : {}),
                    parameters: fn.parameters && typeof fn.parameters === 'object'
                      ? fn.parameters
                      : { type: 'object', properties: {} },
                  }],
                }];
              }
              return [];
            }
            if (input.protocol === 'responses') {
              if (tool.type === 'function' && typeof tool.name === 'string') return [tool];
              if (tool.type === 'function' && typeof fn?.name === 'string') {
                return [{
                  type: 'function',
                  name: fn.name,
                  ...(typeof fn.description === 'string' ? { description: fn.description } : {}),
                  parameters: fn.parameters && typeof fn.parameters === 'object'
                    ? fn.parameters
                    : { type: 'object', properties: {} },
                }];
              }
              return [];
            }
            if (input.protocol === 'anthropic') {
              return typeof tool.name === 'string' && 'input_schema' in tool ? [tool] : [];
            }
            if (input.protocol === 'openai') {
              return tool.type === 'function' && Boolean(tool.function) ? [tool] : [];
            }
            return [tool];
          });
          for (const providerTool of provider.body.tools) {
            if (!providerTool || typeof providerTool !== 'object') continue;
            const candidate = providerTool as Record<string, unknown>;
            const candidateFn = candidate.function as Record<string, unknown> | undefined;
            const candidateName = typeof candidate.name === 'string'
              ? candidate.name
              : typeof candidateFn?.name === 'string' ? candidateFn.name : '';
            // The canonical provider body is already protocol-shaped. TwinTail may
            // return OpenAI-style function tools even for Anthropic; normalize any
            // restored OpenAI function definition before merging it into Anthropic.
            const protocolTool = candidate.type === 'function' && candidateFn
              ? input.protocol === 'anthropic'
                ? {
                    name: candidateFn.name,
                    ...(typeof candidateFn.description === 'string' ? { description: candidateFn.description } : {}),
                    input_schema: candidateFn.parameters && typeof candidateFn.parameters === 'object'
                      ? candidateFn.parameters
                      : { type: 'object', properties: {} },
                  }
                : input.protocol === 'responses'
                  ? {
                      type: 'function',
                      name: candidateFn.name,
                      ...(typeof candidateFn.description === 'string' ? { description: candidateFn.description } : {}),
                      parameters: candidateFn.parameters && typeof candidateFn.parameters === 'object'
                        ? candidateFn.parameters
                        : { type: 'object', properties: {} },
                    }
                  : input.protocol === 'gemini'
                    ? {
                        functionDeclarations: [{
                          name: candidateFn.name,
                          ...(typeof candidateFn.description === 'string' ? { description: candidateFn.description } : {}),
                          parameters: candidateFn.parameters && typeof candidateFn.parameters === 'object'
                            ? candidateFn.parameters
                            : { type: 'object', properties: {} },
                        }],
                      }
                    : candidate
              : candidate;
            if (Array.isArray(candidate.functionDeclarations)) {
              const existing = currentTools.find((item) =>
                Boolean(item) && typeof item === 'object' &&
                Array.isArray((item as Record<string, unknown>).functionDeclarations)
              ) as Record<string, unknown> | undefined;
              if (existing) {
                const declarations = existing.functionDeclarations as unknown[];
                const known = new Set(declarations.flatMap((item) =>
                  item && typeof item === 'object' && typeof (item as Record<string, unknown>).name === 'string'
                    ? [(item as Record<string, unknown>).name as string] : []
                ));
                existing.functionDeclarations = [
                  ...declarations,
                  ...(candidate.functionDeclarations as unknown[]).filter((item) =>
                    item && typeof item === 'object' &&
                    typeof (item as Record<string, unknown>).name === 'string' &&
                    !known.has((item as Record<string, unknown>).name as string)
                  ),
                ];
              } else {
                currentTools.push(candidate);
              }
              continue;
            }
            const alreadyPresent = candidateName && currentTools.some((item) => {
              if (!item || typeof item !== 'object') return false;
              const record = item as Record<string, unknown>;
              const fn = record.function as Record<string, unknown> | undefined;
              return record.name === candidateName || fn?.name === candidateName;
            });
            if (!alreadyPresent) currentTools.push(protocolTool);
          }
          if (currentTools.length > 0) body.tools = currentTools;
          if (input.protocol === 'openai' || input.protocol === 'responses') {
            if (body.tool_choice === undefined) body.tool_choice = 'auto';
          } else if (input.protocol === 'anthropic') {
            if (body.tool_choice === undefined) body.tool_choice = { type: 'auto' };
          } else if (input.protocol === 'gemini' && body.toolConfig === undefined) {
            body.toolConfig = { functionCallingConfig: { mode: 'AUTO' } };
          }
        }
        const toolNames = Array.isArray(body.tools)
          ? body.tools.flatMap((t) => {
              if (!t || typeof t !== 'object') return [String(t)];
              const item = t as Record<string, unknown>;
              const fn = item.function as Record<string, unknown> | undefined;
              if (typeof fn?.name === 'string') return [fn.name];
              if (typeof item.name === 'string') return [item.name];
              if (Array.isArray(item.functionDeclarations)) {
                return item.functionDeclarations.flatMap((declaration) =>
                  declaration && typeof declaration === 'object' &&
                  typeof (declaration as Record<string, unknown>).name === 'string'
                    ? [(declaration as Record<string, unknown>).name as string] : []
                );
              }
              return [];
            })
          : [];
        const detailParts = [
          `protocol=${input.protocol}`,
          `taskKind=${taskKind}`,
          summaryInfo?.tier ? `tier=${String(summaryInfo.tier)}` : '',
          summaryInfo?.inputMode ? `input=${String(summaryInfo.inputMode)}` : '',
          summaryInfo?.outputMode ? `output=${String(summaryInfo.outputMode)}` : '',
          typeof summaryInfo?.toolInputTransport === 'boolean' ? `toolInputTransport=${summaryInfo.toolInputTransport}` : '',
          typeof summaryInfo?.toolPlusArmorInjected === 'boolean' ? `toolArmor=${summaryInfo.toolPlusArmorInjected}` : '',
          summaryInfo?.nativeThinkingModeApplied ? `nativeThinking=${String(summaryInfo.nativeThinkingModeApplied)}` : '',
          `providerModel=${input.model || '(empty)'}`,
          `classifierModel=${String(twinTailRequestBody.model ?? '(empty)')}`,
          `manualProfileOverride=${manualProfile}`,
          summaryInfo?.detectedModel ? `detectedModel=${String(summaryInfo.detectedModel)}` : 'detectedModel=(not-reported)',
          summaryInfo?.modelProfile ? `effectiveModelProfile=${String(summaryInfo.modelProfile)}` : 'effectiveModelProfile=(not-reported)',
          summaryInfo?.inputModeDegradedFrom ? `inputDegradedFrom=${String(summaryInfo.inputModeDegradedFrom)}` : '',
          summaryInfo?.transportBypassReason ? `transportBypass=${String(summaryInfo.transportBypassReason)}` : '',
          toolNames.length > 0 ? `tools=[${toolNames.join(',')}]` : 'tools=[]',
          storyboardToolTransport ? 'storyboardToolTransport=true' : '',
          typeof summaryInfo?.rawEstimatedInputTokens === 'number' && typeof summaryInfo?.estimatedInputTokens === 'number'
            ? `tokens=${summaryInfo.rawEstimatedInputTokens}->${summaryInfo.estimatedInputTokens}`
            : '',
          anthropicNormalized ? 'anthropicNormalized=true' : '',
          `bodyKeys=[${Object.keys(body).join(',')}]`,
          `maxTokens=${readOutputTokenLimit(input.protocol, provider.body) ?? '(unset)'}->${readOutputTokenLimit(input.protocol, body) ?? '(unset)'}`,
          `thinking=${readThinkingConfig(input.protocol, provider.body)}->${readThinkingConfig(input.protocol, body)}`,
        ].filter(Boolean);
        diagnostic(result.kind === 'passthrough-clean' ? 'passthrough-clean' : 'prepared',
          typeof summaryInfo?.tierReason === 'string' ? summaryInfo.tierReason : undefined, {
          taskKind,
          toolTransport: storyboardToolTransport,
          detail: detailParts.join(' · '),
          tier: summaryInfo?.tier,
          outputMode: summaryInfo?.outputMode,
          providerModel: input.model,
          classifierModel: twinTailRequestBody.model,
          manualProfileOverride: manualProfile,
          detectedModel: summaryInfo?.detectedModel,
          effectiveModelProfile: summaryInfo?.modelProfile,
          toolNames,
          anthropicNormalized,
          outputLimitAfter: readOutputTokenLimit(input.protocol, body),
          thinkingAfter: readThinkingConfig(input.protocol, body),
          outputLimitChanged: readOutputTokenLimit(input.protocol, provider.body) !== readOutputTokenLimit(input.protocol, body),
          summary: summaryInfo,
        });
        return { endpoint: provider.endpoint, body, result, requestId };
      }
    } catch (error) {
      diagnostic('invalid-prepared-body', error instanceof Error ? error.message : String(error), {
        taskKind,
        summary: summaryInfo,
      });
      console.warn('[twintail-client] TwinTail returned invalid request JSON; using server-built body', error);
    }
    return { endpoint: provider.endpoint, result, requestId };
  } catch (error) {
    diagnostic('prepare-error', error instanceof Error ? error.message : 'unknown-error', {
      stack: error instanceof Error ? error.stack : undefined,
    });
    console.warn('[twintail-client] TwinTail prepareRequest failed; using server-built body', error);
    return { endpoint: provider.endpoint, requestId };
  } finally {
    host.getChatMessages = previous;
    currentChatMessages = [];
  }
}
