import type { PipelineMessage, ReaderTaskKind } from './requestPipeline';
import { classifyReaderTask } from './requestPipeline';
import { recoverReaderOutput } from './responseRecovery';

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
