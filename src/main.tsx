import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import {ErrorBoundary} from './components/ErrorBoundary.tsx';
import './index.css';
import { installTwinTailEmbeddedHost } from './lib/twintailEmbeddedHost';
import { getCurrentTwinTailChatMessages, getCurrentTwinTailContext } from './lib/twintailClientRequest';
import { formatPluginEventPayload, recordPluginLog } from './lib/pluginLogs';

const TWIN_TAIL_SCRIPT_ID = 'yuedu-twintail-v5631-runtime';
const TWIN_TAIL_LOAD_TIMEOUT_MS = 10_000;

async function loadTwinTailRuntime(): Promise<void> {
  if (typeof window.__twintailPlugin__?.prepareRequest === 'function') return;

  const loadStartedAt = Date.now();
  let restoreHost: (() => void) | undefined;
  let script: HTMLScriptElement | null = null;
  recordPluginLog({
    action: 'lifecycle',
    outcome: 'pending',
    source: 'TwinTail',
    target: '/vendor/twintail/twintail-v5.6.31.embedded.js',
    summary: '正在加载 TwinTail v5.6.31 嵌入运行时...',
  });
  try {
    restoreHost = installTwinTailEmbeddedHost({
      mode: 'embedded',
      storage: {
        getItem: (key) => window.localStorage.getItem(`yuedu:twintail:${key}`),
        setItem: (key, value) => window.localStorage.setItem(`yuedu:twintail:${key}`, value),
        removeItem: (key) => window.localStorage.removeItem(`yuedu:twintail:${key}`),
      },
      getChatMessages: getCurrentTwinTailChatMessages,
      getContext: getCurrentTwinTailContext,
      onDiagnostic: (event) => {
        console.info('[yuedu][TwinTail diagnostic]', event);
        const rawOutcome = typeof event.outcome === 'string' ? event.outcome : 'diagnostic';
        const outcome =
          rawOutcome === 'prepared' || rawOutcome === 'ready' || rawOutcome === 'success'
            ? 'success'
            : rawOutcome === 'api-unavailable' || rawOutcome === 'prepare-error' || rawOutcome === 'invalid-prepared-body' || rawOutcome === 'error'
              ? 'error'
              : rawOutcome === 'bypass' || rawOutcome === 'passthrough-clean' || rawOutcome === 'lrl-skip' || rawOutcome === 'invalid-result'
                ? 'empty'
                : 'success';
        const reason = typeof event.reason === 'string' && event.reason ? `（${event.reason}）` : '';
        const tier = typeof event.tier === 'string' && event.tier ? ` · tier=${event.tier}` : '';
        const outputMode = typeof event.outputMode === 'string' && event.outputMode ? ` · output=${event.outputMode}` : '';
        recordPluginLog({
          action: event.source === 'yuedu-request-adapter' ? 'prepare' : 'diagnostic',
          outcome,
          source: typeof event.caller === 'string' && event.caller ? event.caller : 'TwinTail',
          target: typeof event.endpoint === 'string' && event.endpoint ? event.endpoint : 'TwinTail v5.6.31',
          model: typeof event.model === 'string' ? event.model : undefined,
          summary: `TwinTail 诊断: ${rawOutcome}${reason}${tier}${outputMode}`,
          detail: typeof event.detail === 'string' ? event.detail : undefined,
          preview: formatPluginEventPayload(event),
        });
      },
    });

    const existing = document.getElementById(TWIN_TAIL_SCRIPT_ID);
    const targetScript = existing instanceof HTMLScriptElement ? existing : document.createElement('script');
    script = targetScript;
    const shouldAppend = !existing;
    if (shouldAppend) {
      targetScript.id = TWIN_TAIL_SCRIPT_ID;
      targetScript.src = '/vendor/twintail/twintail-v5.6.31.embedded.js';
      targetScript.async = false;
    }

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const finish = (error?: Error) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timeout);
        script?.removeEventListener('load', onLoad);
        script?.removeEventListener('error', onError);
        if (error) reject(error);
        else resolve();
      };
      const onLoad = () => finish();
      const onError = () => finish(new Error('TwinTail embedded runtime asset could not be loaded'));
      const timeout = window.setTimeout(
        () => finish(new Error(`TwinTail runtime load timed out after ${TWIN_TAIL_LOAD_TIMEOUT_MS}ms`)),
        TWIN_TAIL_LOAD_TIMEOUT_MS,
      );
      targetScript.addEventListener('load', onLoad, { once: true });
      targetScript.addEventListener('error', onError, { once: true });
      if (shouldAppend) document.head.appendChild(targetScript);
      // An existing script may already have completed before this bootstrap ran.
      if (typeof window.__twintailPlugin__?.prepareRequest === 'function') finish();
    });

    // The original userscript schedules init() on the next task after evaluation.
    await new Promise((resolve) => window.setTimeout(resolve, 0));
    if (typeof window.__twintailPlugin__?.prepareRequest !== 'function') {
      throw new Error('TwinTail embedded API was not exposed after initialization');
    }
    const apiKeys = Object.keys(window.__twintailPlugin__);
    const version = typeof window.__twintailPlugin__.version === 'string' ? window.__twintailPlugin__.version : '5.6.31';
    console.info('[yuedu] TwinTail v5.6.31 embedded runtime ready');
    recordPluginLog({
      action: 'lifecycle',
      outcome: 'success',
      source: 'TwinTail',
      target: '/vendor/twintail/twintail-v5.6.31.embedded.js',
      durationMs: Date.now() - loadStartedAt,
      summary: `TwinTail v${version} 嵌入运行时已就绪（暴露 ${apiKeys.length} 个 API 项）`,
      detail: `prepareRequest=${typeof window.__twintailPlugin__.prepareRequest} · host=embedded · storage=yuedu:twintail:*`,
    });
  } catch (error) {
    restoreHost?.();
    if (script && !window.__twintailPlugin__?.prepareRequest) script?.remove();
    // TwinTail is optional: its failure must never block reading.
    console.warn('[yuedu] TwinTail runtime unavailable; continuing without plugin enhancement', error);
    const message = error instanceof Error ? error.message : String(error);
    recordPluginLog({
      action: 'lifecycle',
      outcome: message.includes('timed out') ? 'timeout' : 'error',
      source: 'TwinTail',
      target: '/vendor/twintail/twintail-v5.6.31.embedded.js',
      durationMs: Date.now() - loadStartedAt,
      summary: `TwinTail 启动失败，已降级为无插件模式：${message}`,
      preview: error instanceof Error ? error.stack || error.message : String(error),
    });
  }
}

// Render the reader immediately. TwinTail loads independently and is only needed
// when a cloud prompt-generation request is made.
createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);
void loadTwinTailRuntime();
