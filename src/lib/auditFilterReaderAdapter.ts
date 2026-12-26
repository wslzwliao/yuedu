import {
  DEFAULT_AUDIT_FILTER_CONFIG,
  sanitizePromptMessages,
  summarizeAuditStats,
  type AuditFilterConfig,
} from './auditFilter';

export const AUDIT_FILTER_STORAGE_KEY = 'yuedu:audit-filter:v1';

export function loadAuditFilterConfig(): AuditFilterConfig {
  if (typeof localStorage === 'undefined') return DEFAULT_AUDIT_FILTER_CONFIG;
  try {
    const raw = localStorage.getItem(AUDIT_FILTER_STORAGE_KEY);
    if (!raw) return DEFAULT_AUDIT_FILTER_CONFIG;
    const parsed = JSON.parse(raw) as Partial<AuditFilterConfig>;
    return {
      ...DEFAULT_AUDIT_FILTER_CONFIG,
      ...parsed,
      privacy: { ...DEFAULT_AUDIT_FILTER_CONFIG.privacy, ...(parsed.privacy || {}) },
      rules: Array.isArray(parsed.rules) ? parsed.rules : [],
    };
  } catch {
    return DEFAULT_AUDIT_FILTER_CONFIG;
  }
}

export function saveAuditFilterConfig(config: AuditFilterConfig): void {
  if (typeof localStorage === 'undefined') return;
  localStorage.setItem(AUDIT_FILTER_STORAGE_KEY, JSON.stringify(config));
}

export function prepareReaderPromptMessages<T extends { role: string; content: unknown }>(
  messages: T[],
) {
  const result = sanitizePromptMessages(messages, loadAuditFilterConfig());
  return {
    messages: result.value,
    stats: result.stats,
    summary: summarizeAuditStats(result.stats),
  };
}
