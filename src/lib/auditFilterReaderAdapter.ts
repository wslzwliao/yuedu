import {
  DEFAULT_AUDIT_FILTER_CONFIG,
  sanitizePromptMessages,
  restorePrivacyPlaceholders,
  summarizeAuditStats,
  type AuditFilterConfig,
  type AuditRule,
  type AuditRuleAction,
} from './auditFilter';

import { filterPlainText, restorePlainText, clearShushanSessionCache } from './auditFilter/plainTextProxy';

import {
  DEFAULT_AGE_TERMS,
  DEFAULT_SCHOOL_TERMS,
  DEFAULT_OCCUPATION_TERMS,
  DEFAULT_SENSITIVE_TERMS,
} from './auditFilterLexicon';

export const AUDIT_FILTER_STORAGE_KEY = 'yuedu:audit-filter:v1';

function normalizeTerms(value: unknown, fallback: readonly string[]): string[] {
  if (!Array.isArray(value)) return [...fallback];
  return Array.from(new Set(value
    .filter((term): term is string => typeof term === 'string')
    .map((term) => term.trim())
    .filter(Boolean)));
}

function normalizeAction(value: unknown, fallback: AuditRuleAction): AuditRuleAction {
  return value === 'mask' || value === 'remove' || value === 'block' || value === 'flag'
    ? value
    : fallback;
}

function normalizeEnabled(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function normalizeConfig(input: Partial<AuditFilterConfig>): AuditFilterConfig {
  const rules = Array.isArray(input.rules) ? input.rules.filter((rule): rule is AuditRule =>
    !!rule && typeof rule.id === 'string' && typeof rule.name === 'string' &&
    typeof rule.pattern === 'string' &&
    (rule.action === 'mask' || rule.action === 'remove' || rule.action === 'block' || rule.action === 'flag') &&
    (rule.kind === 'literal' || rule.kind === 'regex') &&
    typeof rule.enabled === 'boolean'
  ) : [];
  return {
    ...DEFAULT_AUDIT_FILTER_CONFIG,
    ...input,
    lexicon: {
      age: {
        ...DEFAULT_AUDIT_FILTER_CONFIG.lexicon.age,
        ...(input.lexicon?.age || {}),
        enabled: normalizeEnabled(input.lexicon?.age?.enabled, DEFAULT_AUDIT_FILTER_CONFIG.lexicon.age.enabled),
        action: normalizeAction(input.lexicon?.age?.action, DEFAULT_AUDIT_FILTER_CONFIG.lexicon.age.action),
        threshold: Number.isFinite(Number(input.lexicon?.age?.threshold))
          ? Math.max(1, Math.min(99, Math.floor(Number(input.lexicon?.age?.threshold))))
          : DEFAULT_AUDIT_FILTER_CONFIG.lexicon.age.threshold,
        terms: normalizeTerms(input.lexicon?.age?.terms, DEFAULT_AGE_TERMS),
      },
      school: {
        ...DEFAULT_AUDIT_FILTER_CONFIG.lexicon.school,
        ...(input.lexicon?.school || {}),
        enabled: normalizeEnabled(input.lexicon?.school?.enabled, DEFAULT_AUDIT_FILTER_CONFIG.lexicon.school.enabled),
        action: normalizeAction(input.lexicon?.school?.action, DEFAULT_AUDIT_FILTER_CONFIG.lexicon.school.action),
        terms: normalizeTerms(input.lexicon?.school?.terms, DEFAULT_SCHOOL_TERMS),
      },
      occupation: {
        ...DEFAULT_AUDIT_FILTER_CONFIG.lexicon.occupation,
        ...(input.lexicon?.occupation || {}),
        enabled: normalizeEnabled(input.lexicon?.occupation?.enabled, DEFAULT_AUDIT_FILTER_CONFIG.lexicon.occupation.enabled),
        action: normalizeAction(input.lexicon?.occupation?.action, DEFAULT_AUDIT_FILTER_CONFIG.lexicon.occupation.action),
        terms: normalizeTerms(input.lexicon?.occupation?.terms, DEFAULT_OCCUPATION_TERMS),
      },
      sensitive: {
        ...DEFAULT_AUDIT_FILTER_CONFIG.lexicon.sensitive,
        ...(input.lexicon?.sensitive || {}),
        enabled: normalizeEnabled(input.lexicon?.sensitive?.enabled, DEFAULT_AUDIT_FILTER_CONFIG.lexicon.sensitive.enabled),
        action: normalizeAction(input.lexicon?.sensitive?.action, DEFAULT_AUDIT_FILTER_CONFIG.lexicon.sensitive.action),
        terms: normalizeTerms(input.lexicon?.sensitive?.terms, DEFAULT_SENSITIVE_TERMS),
      },
    },
    privacy: { ...DEFAULT_AUDIT_FILTER_CONFIG.privacy, ...(input.privacy || {}) },
    structure: { ...DEFAULT_AUDIT_FILTER_CONFIG.structure, ...(input.structure || {}) },
    rules,
    blockedPlaceholder: typeof input.blockedPlaceholder === 'string' ? input.blockedPlaceholder : DEFAULT_AUDIT_FILTER_CONFIG.blockedPlaceholder,
    maskPlaceholder: typeof input.maskPlaceholder === 'string' ? input.maskPlaceholder : DEFAULT_AUDIT_FILTER_CONFIG.maskPlaceholder,
    privacyPlaceholder: typeof input.privacyPlaceholder === 'string' ? input.privacyPlaceholder : DEFAULT_AUDIT_FILTER_CONFIG.privacyPlaceholder,
  };
}

export function loadAuditFilterConfig(): AuditFilterConfig {
  if (typeof localStorage === 'undefined') return DEFAULT_AUDIT_FILTER_CONFIG;
  try {
    const raw = localStorage.getItem(AUDIT_FILTER_STORAGE_KEY);
    if (!raw) return DEFAULT_AUDIT_FILTER_CONFIG;
    return normalizeConfig(JSON.parse(raw) as Partial<AuditFilterConfig>);
  } catch {
    return DEFAULT_AUDIT_FILTER_CONFIG;
  }
}

export function saveAuditFilterConfig(config: AuditFilterConfig): void {
  if (typeof localStorage === 'undefined') return;
  localStorage.setItem(AUDIT_FILTER_STORAGE_KEY, JSON.stringify(normalizeConfig(config)));
}

export function serializeAuditFilterConfig(config: AuditFilterConfig): string {
  return JSON.stringify(normalizeConfig(config), null, 2);
}

export function parseAuditFilterConfig(source: string): AuditFilterConfig {
  const parsed: unknown = JSON.parse(source);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('配置文件必须是 JSON 对象');
  }
  return normalizeConfig(parsed as Partial<AuditFilterConfig>);
}

export function prepareReaderPromptMessages<T extends { role: string; content: unknown }>(
  messages: T[],
  inputConfig: AuditFilterConfig = loadAuditFilterConfig(),
) {
  const config = normalizeConfig(inputConfig);
  const sessionKey = `reader-audit-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const proxyResults: Array<ReturnType<typeof filterPlainText>> = [];

  // The extracted original logic is intentionally applied only to ordinary text strings.
  // Chat message wrappers remain intact; JSON/XML/YAML/KV parsing is disabled here.
  const proxyMessages = config.enabled
    ? messages.map((message) => {
        if (typeof message.content !== 'string') return message;
        const filtered = filterPlainText(message.content, { sessionKey });
        proxyResults.push(filtered);
        return { ...message, content: filtered.text };
      })
    : messages;

  const result = sanitizePromptMessages(proxyMessages, {
    ...config,
    structure: { json: false, xml: false, yaml: false, keyValue: false },
  });

  const proxyChangedMessages = proxyResults.filter((item) => item.changed).length;
  const proxyHits = proxyResults.reduce(
    (total, item) => total + (Number(item.sanitizationHits) || 0) + (item.nsfwMasked ? 1 : 0),
    0,
  );

  const restoreText = (text: string): string => {
    if (typeof text !== 'string' || !config.enabled) return text;
    let restored = text;
    for (const item of proxyResults) restored = restorePlainText(restored, item);
    restored = restorePrivacyPlaceholders(restored, result.ledger);
    clearShushanSessionCache(sessionKey);
    return restored;
  };

  const summary = `${summarizeAuditStats(result.stats)} · 原版代理替换 ${proxyChangedMessages} 条消息 / ${proxyHits} 处`;
  return {
    messages: result.value,
    stats: result.stats,
    ledger: result.ledger,
    summary,
    restoreText,
    proxyChangedMessages,
    proxyHits,
  };
}
