/**
 * Minimal host contract for the vendored TwinTail v5.6.31 embedded build.
 *
 * The adapter intentionally does not emulate SillyTavern and does not install
 * or intercept fetch. yuedu owns provider transport and calls prepareRequest.
 */
export interface TwinTailStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
  key?(index: number): string | null;
  readonly length?: number;
}

export interface TwinTailEmbeddedHost {
  mode: 'embedded';
  storage: TwinTailStorage;
  /** Return chat-shaped records used by TwinTail's current-floor resolver. */
  getChatMessages: () => Record<string, unknown>[];
  /** Optional non-SillyTavern context for host metadata. */
  getContext?: () => Record<string, unknown> | null;
  /** Optional diagnostics sink; TwinTail can still use console when absent. */
  onDiagnostic?: (event: Record<string, unknown>) => void;
}

declare global {
  interface Window {
    __TWINTAIL_EMBEDDED_HOST__?: TwinTailEmbeddedHost;
    __twintailPlugin__?: Record<string, unknown> & {
      version?: string;
      prepareRequest?: (
        rawPayload: string,
        targetUrl?: string,
        requestMeta?: Record<string, unknown> | null,
      ) => Record<string, unknown>;
      dispose?: (reason?: string) => void;
      getSettings?: () => unknown;
      setJailbreakEnabled?: (value: boolean) => unknown;
      setExtraInjectionEnabled?: (value: boolean) => unknown;
      setEncourageGuideEnabled?: (value: boolean) => unknown;
      getShushanNpcMemosForSession?: (sessionKey?: string) => unknown[];
      upsertShushanNpcMemoManual?: (record: Record<string, unknown>, sessionKey?: string) => { ok: boolean; reason?: string; record?: unknown; updated?: boolean };
      setShushanNpcMemoLocked?: (name: string, locked: boolean, sessionKey?: string) => boolean;
      deleteShushanNpcMemo?: (name: string, sessionKey?: string) => boolean;
      clearShushanNpcMemos?: (sessionKey?: string) => void;
      _internals?: {
        StreamingUnmasker?: new (enabled?: boolean, opts?: Record<string, unknown>) => {
          feed: (chunkText: string) => string;
          flush: () => string;
        };
      };
      setShushanSpecEnabled?: (value: boolean) => unknown;
      setShushanSpecMode?: (value: string) => unknown;
      setShushanAutoStatureAnchor?: (value: boolean) => unknown;
      setShushanStatureAnchorEnabled?: (value: boolean) => unknown;
      setShushanExperienceAnchorEnabled?: (value: boolean) => unknown;
      setShushanMindAnchorEnabled?: (value: boolean) => unknown;
      setShushanAnchorForceEnabled?: (value: boolean) => unknown;
      setShushanAnchorForcePersist?: (value: boolean) => unknown;
      setShushanMindAnchorEscapeEnabled?: (value: boolean) => unknown;
      setShushanMindAnchorTemplate?: (value: string) => unknown;
      setShushanPersonaAnchorEnabled?: (value: boolean) => unknown;
      setShushanPersonaAllAgesEnabled?: (value: boolean) => unknown;
      setShushanPersonaForceEnabled?: (value: boolean) => unknown;
      setShushanPersonaForcePersist?: (value: boolean) => unknown;
      setShushanNpcMemoEnabled?: (value: boolean) => unknown;
      setShushanNpcMemoAutoCreateEnabled?: (value: boolean) => unknown;
    };
  }
}

/**
 * Install the host contract before loading the classic-script vendor bundle.
 * Pass a stable storage implementation (yuedu should use its own persistent
 * settings store); do not pass window.localStorage implicitly.
 */
export function installTwinTailEmbeddedHost(host: TwinTailEmbeddedHost): () => void {
  if (typeof window === 'undefined') {
    throw new Error('TwinTail embedded host can only be installed in a browser');
  }
  if (!host || host.mode !== 'embedded') {
    throw new Error('Invalid TwinTail embedded host mode');
  }
  if (!host.storage
    || typeof host.storage.getItem !== 'function'
    || typeof host.storage.setItem !== 'function') {
    throw new Error('TwinTail storage must implement getItem/setItem');
  }
  const previous = window.__TWINTAIL_EMBEDDED_HOST__;
  window.__TWINTAIL_EMBEDDED_HOST__ = host;
  return () => {
    if (window.__TWINTAIL_EMBEDDED_HOST__ === host) {
      if (previous) window.__TWINTAIL_EMBEDDED_HOST__ = previous;
      else delete window.__TWINTAIL_EMBEDDED_HOST__;
    }
  };
}

/** Call only after the embedded vendor script has initialized. */
export function getTwinTailApi() {
  const api = typeof window !== 'undefined' ? window.__twintailPlugin__ : undefined;
  if (!api || typeof api.prepareRequest !== 'function') {
    throw new Error('TwinTail API is not initialized; load the embedded vendor bundle first');
  }
  return api;
}


/** Read the original TwinTail settings without maintaining a parallel copy. */
export function getTwinTailSettings(): Record<string, unknown> | null {
  if (typeof window === 'undefined') return null;
  const api = window.__twintailPlugin__;
  const getter = api?.getSettings;
  if (typeof getter !== 'function') return null;
  try {
    const value = (getter as () => unknown).call(api);
    return value && typeof value === 'object' ? value as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

/** TwinTail v5.6.31 factory default is enabled; persisted runtime settings win. */
export function isTwinTailExternalPluginEnabled(): boolean {
  const settings = getTwinTailSettings();
  return settings?.pluginEnabled !== false && settings?.externalPluginEnabled !== false;
}
