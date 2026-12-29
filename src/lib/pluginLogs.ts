import type { ApiLogAction, ApiLogEntry, ApiLogOutcome } from '../types';

export interface PluginLogInput {
  action: Extract<ApiLogAction, 'lifecycle' | 'prepare' | 'diagnostic'>;
  outcome: ApiLogOutcome;
  source?: string;
  target?: string;
  model?: string;
  status?: number;
  durationMs?: number;
  summary: string;
  detail?: string;
  preview?: string;
}

const STORAGE_KEY = 'yuedu:plugin-logs:v1';
const MAX_PLUGIN_LOGS = 200;
const MAX_DETAIL_LEN = 16000;
const MAX_PREVIEW_LEN = 24000;

function redactClientSecrets(text: string): string {
  return text
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, '$1***')
    .replace(/\b(sk-[A-Za-z0-9_-]{8,})/g, 'sk-***')
    .replace(/\b(lat_sk_[A-Za-z0-9_-]{8,})/g, 'lat_sk_***')
    .replace(/\b(AIza[0-9A-Za-z_-]{20,})/g, 'AIza***')
    .replace(/("?(?:api[_-]?key|authorization|x-api-key)"?\s*[:=]\s*["']?)[^"',\s}\]]{8,}/gi, '$1***');
}

function safeJson(value: unknown): string {
  try {
    return redactClientSecrets(JSON.stringify(value, null, 2));
  } catch {
    return redactClientSecrets(String(value));
  }
}

let memoryLogs: ApiLogEntry[] | null = null;
const listeners = new Set<() => void>();

function loadFromStorage(): ApiLogEntry[] {
  if (memoryLogs !== null) return memoryLogs;
  memoryLogs = [];
  if (typeof window === 'undefined') return memoryLogs;
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return memoryLogs;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      memoryLogs = parsed.slice(0, MAX_PLUGIN_LOGS) as ApiLogEntry[];
    }
  } catch {
    // ignore storage errors
  }
  return memoryLogs;
}

function saveToStorage(logs: ApiLogEntry[]) {
  memoryLogs = logs.slice(0, MAX_PLUGIN_LOGS);
  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(memoryLogs));
    } catch {
      // ignore quota errors
    }
  }
  listeners.forEach((fn) => fn());
}

export function subscribePluginLogs(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getPluginLogs(): ApiLogEntry[] {
  return [...loadFromStorage()];
}

export function clearPluginLogs(): void {
  saveToStorage([]);
}

export function recordPluginLog(input: PluginLogInput): ApiLogEntry {
  const summary = redactClientSecrets(String(input.summary || '')).slice(0, 2000);
  const detail = input.detail ? redactClientSecrets(String(input.detail)).slice(0, MAX_DETAIL_LEN) : undefined;
  const preview = input.preview ? redactClientSecrets(String(input.preview)).slice(0, MAX_PREVIEW_LEN) : undefined;
  const entry: ApiLogEntry = {
    id: `plg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    time: Date.now(),
    category: 'plugin',
    action: input.action,
    method: 'PLUGIN',
    target: input.target || 'TwinTail v5.6.31',
    status: typeof input.status === 'number' ? input.status : 0,
    durationMs: typeof input.durationMs === 'number' ? Math.max(0, Math.round(input.durationMs)) : 0,
    ok: input.outcome === 'success',
    outcome: input.outcome,
    source: input.source || 'TwinTail',
    model: input.model,
    summary,
    detail,
    preview,
  };

  const next = [entry, ...loadFromStorage()].slice(0, MAX_PLUGIN_LOGS);
  saveToStorage(next);

  if (typeof fetch === 'function') {
    void fetch('/api/proxy/logs/client', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        category: 'plugin',
        action: entry.action,
        method: entry.method,
        target: entry.target,
        status: entry.status,
        durationMs: entry.durationMs,
        outcome: entry.outcome,
        source: entry.source,
        model: entry.model,
        summary: entry.summary,
        detail: entry.detail,
        preview: entry.preview,
      }),
    }).catch(() => {
      // Never break app flow on log forwarding failures
    });
  }

  return entry;
}

export interface TwinTailRuntimeSnapshot {
  ready: boolean;
  version: string;
  apiMethodCount: number;
  hasEmbeddedHost: boolean;
  statusText: string;
  internalHistoryText: string;
  storageKeys: string[];
}

export function readTwinTailRuntimeSnapshot(): TwinTailRuntimeSnapshot {
  if (typeof window === 'undefined') {
    return {
      ready: false,
      version: '',
      apiMethodCount: 0,
      hasEmbeddedHost: false,
      statusText: '',
      internalHistoryText: '',
      storageKeys: [],
    };
  }
  const api = window.__twintailPlugin__ as
    | (Record<string, unknown> & {
        version?: string;
        prepareRequest?: unknown;
        getStatus?: () => unknown;
        formatRunHistoryText?: () => string;
        getRunHistory?: () => unknown;
      })
    | undefined;
  const ready = typeof api?.prepareRequest === 'function';
  const version = typeof api?.version === 'string' ? api.version : '';
  const apiMethodCount = api ? Object.keys(api).length : 0;
  const hasEmbeddedHost = Boolean(window.__TWINTAIL_EMBEDDED_HOST__);

  let statusText = '';
  if (typeof api?.getStatus === 'function') {
    try {
      statusText = safeJson(api.getStatus());
    } catch (err) {
      statusText = `读取状态失败: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  let internalHistoryText = '';
  if (typeof api?.formatRunHistoryText === 'function') {
    try {
      const formatted = api.formatRunHistoryText();
      if (typeof formatted === 'string' && formatted.trim()) {
        internalHistoryText = redactClientSecrets(formatted.trim());
      }
    } catch {
      // Fallback to getRunHistory below
    }
  }
  if (!internalHistoryText && typeof api?.getRunHistory === 'function') {
    try {
      const raw = api.getRunHistory();
      if (Array.isArray(raw) && raw.length > 0) {
        internalHistoryText = safeJson(raw);
      } else if (raw && typeof raw === 'object') {
        internalHistoryText = safeJson(raw);
      }
    } catch (err) {
      internalHistoryText = `读取内置日志失败: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  const storageKeys: string[] = [];
  try {
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith('yuedu:twintail:')) storageKeys.push(k);
    }
  } catch {
    // ignore
  }

  return {
    ready,
    version,
    apiMethodCount,
    hasEmbeddedHost,
    statusText,
    internalHistoryText,
    storageKeys,
  };
}

export function formatPluginEventPayload(event: unknown): string {
  return safeJson(event);
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below (important inside iframes)
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}
