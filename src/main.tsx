import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import {ErrorBoundary} from './components/ErrorBoundary.tsx';
import './index.css';
import { installTwinTailEmbeddedHost } from './lib/twintailEmbeddedHost';
import { getCurrentTwinTailChatMessages } from './lib/twintailClientRequest';

async function loadTwinTailRuntime(): Promise<void> {
  try {
    installTwinTailEmbeddedHost({
      mode: 'embedded',
      storage: {
        getItem: (key) => window.localStorage.getItem(`yuedu:twintail:${key}`),
        setItem: (key, value) => window.localStorage.setItem(`yuedu:twintail:${key}`, value),
        removeItem: (key) => window.localStorage.removeItem(`yuedu:twintail:${key}`),
      },
      getChatMessages: getCurrentTwinTailChatMessages,
    });

    await new Promise<void>((resolve, reject) => {
      const script = document.createElement('script');
      script.src = '/vendor/twintail/twintail-v5.6.31.embedded.js';
      script.async = false;
      script.onload = () => resolve();
      script.onerror = () => reject(new Error('TwinTail embedded runtime asset could not be loaded'));
      document.head.appendChild(script);
    });
    // The original userscript schedules init() on the next task.
    await new Promise((resolve) => window.setTimeout(resolve, 0));
    if (typeof window.__twintailPlugin__?.prepareRequest !== 'function') {
      throw new Error('TwinTail embedded API was not exposed after initialization');
    }
    console.info('[yuedu] TwinTail v5.6.31 embedded runtime ready');
  } catch (error) {
    // TwinTail is an optional integration; a missing bundle must not block reading.
    console.warn('[yuedu] TwinTail runtime unavailable; continuing without plugin enhancement', error);
  }
}

void loadTwinTailRuntime().finally(() => {
  createRoot(document.getElementById('root')!).render(
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  );
});
