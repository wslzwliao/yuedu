import {
  registerProviderRequestHook,
  type ProviderRequestContext,
} from './readerRequestAdapter';
import { getTwinTailApi } from './twintailEmbeddedHost';

export interface TwinTailRequestResult {
  kind?: string;
  reason?: string;
  body?: string;
  request?: Record<string, unknown>;
  floor?: number;
  stream?: boolean;
  policy?: Record<string, unknown>;
  summary?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface TwinTailHookOptions {
  /** Supplies chat-shaped history from yuedu's current book/session. */
  getChatMessages: (context: ProviderRequestContext) => Record<string, unknown>[];
  /** Supplies original plugin metadata when the host knows it. */
  getRequestMeta?: (context: ProviderRequestContext) => Record<string, unknown>;
  /** Receives the full result for diagnostics; never required for transport. */
  onResult?: (result: TwinTailRequestResult, context: ProviderRequestContext) => void;
}

/**
 * Connect the original TwinTail prepareRequest API to yuedu's provider-level
 * request hook. The plugin remains responsible for its own classification and
 * transformation. Only an explicit "prepared" result replaces the wire body;
 * bypass/lrl-skip/unknown results preserve the provider body unchanged.
 */
export function registerTwinTailProviderHook(options: TwinTailHookOptions): () => void {
  return registerProviderRequestHook({
    beforeProviderRequest(body, context) {
      const api = getTwinTailApi();
      const requestMeta = {
        ...(context.requestMeta || {}),
        ...(options.getRequestMeta?.(context) || {}),
        yuedu: {
          protocol: context.protocol,
          model: context.model,
          taskKind: context.taskKind,
          attempt: context.attempt,
          caller: context.caller,
        },
      };

      // TwinTail reads the live user floor from the host adapter. Update the
      // callback per request without fabricating a SillyTavern context.
      const host = window.__TWINTAIL_EMBEDDED_HOST__;
      const previousGetChatMessages = host?.getChatMessages;
      if (host) {
        const messages = options.getChatMessages(context);
        host.getChatMessages = () => messages;
      }

      try {
        const raw = JSON.stringify(body);
        const result = api.prepareRequest?.(raw, context.targetUrl, requestMeta) as
          | TwinTailRequestResult
          | undefined;
        if (!result || typeof result !== 'object') return body;
        options.onResult?.(result, context);

        if (result.kind !== 'prepared' || typeof result.body !== 'string') {
          return body;
        }
        try {
          const prepared = JSON.parse(result.body);
          if (prepared && typeof prepared === 'object' && !Array.isArray(prepared)) {
            return prepared as Record<string, unknown>;
          }
        } catch (error) {
          console.warn('[twintail-adapter] TwinTail returned invalid prepared JSON; preserving provider body', error);
        }
        return body;
      } finally {
        // prepareRequest is synchronous; restore the host callback immediately
        // so concurrent/re-entrant requests cannot leak one chapter's history.
        if (host && previousGetChatMessages) host.getChatMessages = previousGetChatMessages;
      }
    },
  });
}
