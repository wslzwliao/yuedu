/**
 * Reader Audit Filter v1
 * Generic, local-only text filtering for prompt construction.
 *
 * Privacy redaction is reversible only through an explicit, in-memory ledger.
 * Content-policy blocks are NOT reversible and must never be mapped to euphemisms.
 */

export type AuditRuleAction = 'mask' | 'remove' | 'block';

export interface AuditRule {
  id: string;
  name: string;
  pattern: string;
  flags?: string;
  action: AuditRuleAction;
  enabled: boolean;
  kind: 'literal' | 'regex';
}

export interface AuditFilterConfig {
  enabled: boolean;
  privacy: {
    email: boolean;
    phone: boolean;
    apiKey: boolean;
  };
  rules: AuditRule[];
  blockedPlaceholder: string;
  maskPlaceholder: string;
  privacyPlaceholder: string;
}

export interface AuditStats {
  scannedMessages: number;
  changedMessages: number;
  privacyHits: number;
  ruleHits: number;
  blockedHits: number;
}

export interface AuditLedger {
  requestId: string;
  entries: Array<{ token: string; original: string; category: string }>;
}

export interface AuditResult<T> {
  value: T;
  stats: AuditStats;
  ledger: AuditLedger;
}

export const AUDIT_FILTER_STORAGE_KEY = 'yuedu:audit-filter:v1';

export const DEFAULT_AUDIT_FILTER_CONFIG: AuditFilterConfig = {
  enabled: true,
  privacy: { email: true, phone: true, apiKey: true },
  rules: [],
  blockedPlaceholder: '[内容已屏蔽]',
  maskPlaceholder: '[已替换]',
  privacyPlaceholder: '[隐私信息]',
};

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

function createStats(): AuditStats {
  return { scannedMessages: 0, changedMessages: 0, privacyHits: 0, ruleHits: 0, blockedHits: 0 };
}

function createLedger(requestId: string): AuditLedger {
  return { requestId, entries: [] };
}

function makeToken(index: number): string {
  return `[[YUE_DU_PRIVATE_${index}_END]]`;
}

function replaceMatches(
  text: string,
  regex: RegExp,
  replacement: (match: string) => string
): string {
  return text.replace(regex, (match) => replacement(match));
}

function redactPrivacy(
  text: string,
  config: AuditFilterConfig,
  ledger: AuditLedger,
  stats: AuditStats
): string {
  let result = text;
  const add = (category: string) => (match: string) => {
    const token = makeToken(ledger.entries.length + 1);
    ledger.entries.push({ token, original: match, category });
    stats.privacyHits += 1;
    return token;
  };

  if (config.privacy.email) {
    result = replaceMatches(result, /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, add('email'));
  }
  if (config.privacy.apiKey) {
    result = replaceMatches(
      result,
      /\b(?:sk-[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{25,}|gh[pousr]_[A-Za-z0-9]{20,})\b/g,
      add('api-key')
    );
  }
  if (config.privacy.phone) {
    result = replaceMatches(
      result,
      /(?<!\d)(?:\+?\d{1,3}[ -]?)?(?:\(?\d{2,4}\)?[ -]?)?\d{3,4}[ -]?\d{4}(?!\d)/g,
      (match) => {
        const digits = match.replace(/\D/g, '');
        if (digits.length < 10 || digits.length > 15) return match;
        return add('phone')(match);
      }
    );
  }
  return result;
}

function escapeRegExp(value: string): string {
  return value.replace(/[|\\{}()[\\]^$+*?.]/g, '\\\\function applyRules(text: string, config: AuditFilterConfig, stats: AuditStats): string {');
}

function applyRules(text: string, config: AuditFilterConfig, stats: AuditStats): string {
  let result = text;
  for (const rule of config.rules) {
    if (!rule.enabled || !rule.pattern) continue;
    let regex: RegExp;
    try {
      const flags = Array.from(new Set((rule.flags || 'gi').replace(/[^gimsuy]/g, '').split(''))).join('');
      regex = rule.kind === 'regex'
        ? new RegExp(rule.pattern, flags.includes('g') ? flags : `${flags}g`)
        : new RegExp(rule.pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
    } catch {
      continue;
    }
    let hits = 0;
    result = result.replace(regex, (match) => {
      hits += 1;
      return rule.action === 'remove' ? '' : rule.action === 'block'
        ? config.blockedPlaceholder
        : config.maskPlaceholder;
    });
    if (hits > 0) {
      stats.ruleHits += hits;
      if (rule.action === 'block') stats.blockedHits += hits;
    }
  }
  return result;
}

function sanitizeText(
  text: string,
  config: AuditFilterConfig,
  ledger: AuditLedger,
  stats: AuditStats
): string {
  if (!config.enabled || !text) return text;
  const before = text;
  const privacyRedacted = redactPrivacy(text, config, ledger, stats);
  const filtered = applyRules(privacyRedacted, config, stats);
  if (filtered !== before) stats.changedMessages += 1;
  return filtered;
}

export function sanitizePromptMessages<T extends { role: string; content: unknown }>(
  messages: T[],
  config: AuditFilterConfig = loadAuditFilterConfig(),
  requestId = `audit-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
): AuditResult<T[]> {
  const stats = createStats();
  const ledger = createLedger(requestId);
  if (!config.enabled) return { value: messages, stats, ledger };

  const value = messages.map((message) => {
    stats.scannedMessages += 1;
    if (typeof message.content === 'string') {
      return { ...message, content: sanitizeText(message.content, config, ledger, stats) };
    }
    if (Array.isArray(message.content)) {
      const content = message.content.map((part) => {
        if (!part || typeof part !== 'object') return part;
        const item = part as Record<string, unknown>;
        if (typeof item.text !== 'string') return part;
        return { ...item, text: sanitizeText(item.text, config, ledger, stats) };
      });
      return { ...message, content };
    }
    return message;
  });
  return { value, stats, ledger };
}

/** Explicit, request-scoped restoration for privacy placeholders only. Never restore policy-block tokens. */
export function restorePrivacyPlaceholders(text: string, ledger: AuditLedger): string {
  let result = text;
  for (const entry of ledger.entries) {
    result = result.split(entry.token).join(entry.original);
  }
  return result;
}

export function summarizeAuditStats(stats: AuditStats): string {
  return `扫描 ${stats.scannedMessages} 条消息 · 修改 ${stats.changedMessages} 条 · 隐私脱敏 ${stats.privacyHits} 处 · 规则命中 ${stats.ruleHits} 处`;
}
