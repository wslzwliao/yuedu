import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import {ErrorBoundary} from './components/ErrorBoundary.tsx';
import './index.css';
import { installTwinTailEmbeddedHost } from './lib/twintailEmbeddedHost';
import { getCurrentTwinTailChatMessages } from './lib/twintailClientRequest';

const TWIN_TAIL_SCRIPT_ID = 'yuedu-twintail-v5631-runtime';
const TWIN_TAIL_LOAD_TIMEOUT_MS = 10_000;

async function loadTwinTailRuntime(): Promise<void> {
  if (typeof window.__twintailPlugin__?.prepareRequest === 'function') return;

  let restoreHost: (() => void) | undefined;
  let script: HTMLScriptElement | null = null;
  try {
    restoreHost = installTwinTailEmbeddedHost({
      mode: 'embedded',
      storage: {
        getItem: (key) => window.localStorage.getItem(`yuedu:twintail:${key}`),
        setItem: (key, value) => window.localStorage.setItem(`yuedu:twintail:${key}`, value),
        removeItem: (key) => window.localStorage.removeItem(`yuedu:twintail:${key}`),
      },
      getChatMessages: getCurrentTwinTailChatMessages,
      onDiagnostic: (event) => console.info('[yuedu][TwinTail diagnostic]', event),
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
    console.info('[yuedu] TwinTail v5.6.31 embedded runtime ready');
  } catch (error) {
    restoreHost?.();
    if (script && !window.__twintailPlugin__?.prepareRequest) script?.remove();
    // TwinTail is optional: its failure must never block reading.
    console.warn('[yuedu] TwinTail runtime unavailable; continuing without plugin enhancement', error);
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
