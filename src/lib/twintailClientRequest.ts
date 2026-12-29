import {
  buildProviderRequest,
  type ProviderProtocol,
} from './providerProtocols';
import type { PipelineMessage } from './requestPipeline';
import { prepareReaderRequest, registerReaderRequestHook } from './readerRequestAdapter';
import { twinTailIllustrationRequestHook } from './twintailIllustrationAdapter';
import { getTwinTailApi } from './twintailEmbeddedHost';

registerReaderRequestHook(twinTailIllustrationRequestHook);

let currentChatMessages: Record<string, unknown>[] = [];

export function getCurrentTwinTailChatMessages(): Record<string, unknown>[] {
  return currentChatMessages;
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
}

/**
 * Runs the original TwinTail request transformer in the browser, where its
 * embedded userscript runtime exists. The server remains responsible for
 * endpoint validation, credentials, network transport and response parsing.
 */
export function prepareTwinTailClientBody(
  input: TwinTailClientRequestInput,
): { endpoint: string; body?: Record<string, unknown>; result?: Record<string, unknown> } {
  const readerPreparation = prepareReaderRequest(input.messages, {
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
    maxTokens: input.maxTokens,
    reasoningEffort: input.reasoningEffort,
    jsonMode: input.jsonMode,
  });
  const host = typeof window !== 'undefined' ? window.__TWINTAIL_EMBEDDED_HOST__ : undefined;
  const diagnostic = (outcome: string, reason?: string) => {
    const event = {
      source: 'yuedu-request-adapter',
      outcome,
      protocol: input.protocol,
      model: input.model,
      caller: input.caller || 'yuedu-reader',
      ...(reason ? { reason: reason.slice(0, 120) } : {}),
    };
    try {
      if (host?.onDiagnostic) host.onDiagnostic(event);
      else console.info('[yuedu][TwinTail diagnostic]', event);
    } catch { /* Diagnostics must never affect request delivery. */ }
  };
  diagnostic('entered');
  if (!host) {
    diagnostic('host-unavailable', 'embedded-host-not-installed');
    return { endpoint: provider.endpoint };
  }
  let api: ReturnType<typeof getTwinTailApi>;
  try {
    api = getTwinTailApi();
  } catch {
    diagnostic('api-unavailable');
    return { endpoint: provider.endpoint };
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
    const result = api.prepareRequest?.(
      JSON.stringify(provider.body),
      provider.endpoint,
      requestMeta,
    ) as Record<string, unknown> | undefined;
    if (!result || result.kind !== 'prepared' || typeof result.body !== 'string') {
      const reason = typeof result?.reason === 'string' ? result.reason : undefined;
      diagnostic(typeof result?.kind === 'string' ? result.kind : 'invalid-result', reason);
      return { endpoint: provider.endpoint, result };
    }
    try {
      const body = JSON.parse(result.body);
      if (body && typeof body === 'object' && !Array.isArray(body)) {
        diagnostic('prepared');
        return { endpoint: provider.endpoint, body: body as Record<string, unknown>, result };
      }
    } catch (error) {
      diagnostic('invalid-prepared-body');
      console.warn('[twintail-client] TwinTail returned invalid request JSON; using server-built body', error);
    }
    return { endpoint: provider.endpoint, result };
  } catch (error) {
    diagnostic('prepare-error', error instanceof Error ? error.message : 'unknown-error');
    console.warn('[twintail-client] TwinTail prepareRequest failed; using server-built body', error);
    return { endpoint: provider.endpoint };
  } finally {
    host.getChatMessages = previous;
    currentChatMessages = [];
  }
}
