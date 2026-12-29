import type { PipelineMessage, ReaderTaskKind } from './requestPipeline.ts';
import { classifyReaderTask } from './requestPipeline.ts';
import { recoverReaderOutput } from './responseRecovery.ts';

export interface ReaderRequestContext {
  protocol: string;
  model: string;
  taskKind: ReaderTaskKind;
  attempt: number;
}
export interface ReaderResponseContext extends ReaderRequestContext {
  finishReason: string;
}
export interface ReaderRequestHook {
  beforeRequest?: (messages: PipelineMessage[], context: ReaderRequestContext) => PipelineMessage[];
  afterResponse?: (content: string, context: ReaderResponseContext) => string;
}

const hooks: ReaderRequestHook[] = [];

export function registerReaderRequestHook(hook: ReaderRequestHook): () => void {
  hooks.push(hook);
  return () => {
    const index = hooks.indexOf(hook);
    if (index >= 0) hooks.splice(index, 1);
  };
}

export function prepareReaderRequest(
  messages: Record<string, unknown>[],
  context: Omit<ReaderRequestContext, 'taskKind'>
): { messages: Record<string, unknown>[]; taskKind: ReaderTaskKind } {
  const pipelineMessages = messages as unknown as PipelineMessage[];
  const taskKind = classifyReaderTask(pipelineMessages);
  let current = messages.map((message) => ({ ...message }));
  const hookContext: ReaderRequestContext = { ...context, taskKind };

  for (const hook of hooks) {
    if (!hook.beforeRequest) continue;
    try {
      const next = hook.beforeRequest(current as unknown as PipelineMessage[], hookContext);
      if (Array.isArray(next) && next.length > 0) {
        current = next.filter((item) => item && typeof item === 'object')
          .map((item) => ({ ...item })) as unknown as Record<string, unknown>[];
      }
    } catch (error) {
      // Optional integrations must never prevent a reader request from reaching its provider.
      console.warn('[reader-adapter] beforeRequest hook failed:', error);
    }
  }
  return { messages: current, taskKind };
}

export function finalizeReaderResponse(
  content: string,
  context: ReaderResponseContext
): string {
  let current = recoverReaderOutput(content).text;
  for (const hook of hooks) {
    if (!hook.afterResponse) continue;
    try {
      const next = hook.afterResponse(current, context);
      if (typeof next === 'string') current = next;
    } catch (error) {
      console.warn('[reader-adapter] afterResponse hook failed:', error);
    }
  }
  return current;
}


/**
 * Request-level integration point.
 *
 * Unlike ReaderRequestHook (which intentionally works on normalized messages),
 * this hook runs after a provider-specific request has been built. It therefore
 * receives the complete OpenAI/Responses/Gemini/Anthropic body and final URL.
 * TwinTail's prepareRequest(rawPayload, targetUrl, requestMeta) belongs here.
 */
export interface ReaderHostContext {
  messages?: Record<string, unknown>[];
  currentUserText?: string;
  currentUserFloor?: number;
  assistantTail?: string[];
  bookId?: string;
  presetId?: string;
}

export interface ProviderRequestContext {
  protocol: string;
  model: string;
  targetUrl: string;
  attempt: number;
  taskKind: ReaderTaskKind;
  stream: boolean;
  caller: string;
  readerContext?: ReaderHostContext;
  requestMeta?: Record<string, unknown>;
}

export interface ProviderRequestHook {
  beforeProviderRequest?: (
    body: Record<string, unknown>,
    context: ProviderRequestContext,
  ) => Record<string, unknown> | void;
}

const providerRequestHooks: ProviderRequestHook[] = [];

export function registerProviderRequestHook(hook: ProviderRequestHook): () => void {
  providerRequestHooks.push(hook);
  return () => {
    const index = providerRequestHooks.indexOf(hook);
    if (index >= 0) providerRequestHooks.splice(index, 1);
  };
}

export function prepareProviderRequestBody(
  body: Record<string, unknown>,
  context: ProviderRequestContext,
): { body: Record<string, unknown>; appliedHooks: number } {
  let current = { ...body };
  let appliedHooks = 0;
  for (const hook of providerRequestHooks) {
    if (!hook.beforeProviderRequest) continue;
    try {
      const next = hook.beforeProviderRequest(current, context);
      if (next && typeof next === 'object' && !Array.isArray(next)) {
        current = next;
        appliedHooks += 1;
      }
    } catch (error) {
      // Integrations are opt-in and must not make the reader proxy unavailable.
      console.warn('[reader-adapter] provider request hook failed:', error);
    }
  }
  return { body: current, appliedHooks };
}
