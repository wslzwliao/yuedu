import {
  DEFAULT_AUDIT_FILTER_CONFIG,
  sanitizePromptMessages,
  restorePrivacyPlaceholders,
  summarizeAuditStats,
  type AuditFilterConfig,
  type AuditRule,
  type AuditRuleAction,
  type ContentFilterMode,
} from './auditFilter';

import { filterPlainText, restorePlainText, clearShushanSessionCache } from './auditFilter/plainTextProxy';
import { scanPromptSecurity } from './promptSecurity';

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

function normalizeMode(value: unknown, fallback: ContentFilterMode): ContentFilterMode {
  return value === 'lexicon' || value === 'proxy' || value === 'both' ? value : fallback;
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
    enabled: normalizeEnabled(input.enabled, DEFAULT_AUDIT_FILTER_CONFIG.enabled),
    promptSecurityEnabled: normalizeEnabled(
      input.promptSecurityEnabled,
      DEFAULT_AUDIT_FILTER_CONFIG.promptSecurityEnabled,
    ),
    auditAssistant: normalizeEnabled(
      input.auditAssistant,
      DEFAULT_AUDIT_FILTER_CONFIG.auditAssistant,
    ),
    contentFilterMode: normalizeMode(input.contentFilterMode, DEFAULT_AUDIT_FILTER_CONFIG.contentFilterMode),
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

function looksLikeJsonDocument(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed || (trimmed[0] !== '{' && trimmed[0] !== '[')) return false;
  try {
    JSON.parse(trimmed);
    return true;
  } catch {
    return false;
  }
}

export function prepareReaderPromptMessages<T extends { role: string; content: unknown }>(
  messages: T[],
  inputConfig: AuditFilterConfig = loadAuditFilterConfig(),
  options?: { preview?: boolean },
) {
  const config = normalizeConfig(inputConfig);
  const mode = config.contentFilterMode;
  const useProxy = config.enabled && (mode === 'proxy' || mode === 'both');
  const useLexicon = config.enabled && (mode === 'lexicon' || mode === 'both');
  const sessionKey = `reader-audit-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const proxyResults: Array<ReturnType<typeof filterPlainText>> = [];

  // Screen untrusted user/tool/function content independently of config.enabled.
  // System/developer messages are excluded by scanPromptSecurity itself.
  const securityResult = scanPromptSecurity(messages, {
    enabled: config.promptSecurityEnabled,
    action: 'isolate',
  });

  // Apply plain-text proxy only to non-JSON string messages when enabled
  const proxyMessages = useProxy
    ? securityResult.messages.map((message) => {
        if (typeof message.content === 'string') {
          if (config.structure.json && looksLikeJsonDocument(message.content)) return message;
          const filtered = filterPlainText(message.content, { sessionKey });
          proxyResults.push(filtered);
          return { ...message, content: filtered.text };
        }
        // OpenAI multimodal content is an array of typed parts. Transform text
        // segments while leaving image/audio/other payloads byte-for-byte intact.
        if (Array.isArray(message.content)) {
          let changed = false;
          const content = message.content.map((part) => {
            if (!part || typeof part !== 'object') return part;
            const item = part as Record<string, unknown>;
            if (typeof item.text !== 'string') return part;
            if (config.structure.json && looksLikeJsonDocument(item.text)) return part;
            const filtered = filterPlainText(item.text, { sessionKey });
            proxyResults.push(filtered);
            changed ||= filtered.changed;
            return { ...item, text: filtered.text };
          });
          return changed ? { ...message, content } : message;
        }
        return message;
      })
    : securityResult.messages;

  // Respect user's structure toggles; disable category lexicons when running pure 'proxy' mode so the two systems don't fight
  const effectiveConfig: AuditFilterConfig = useLexicon
    ? config
    : {
        ...config,
        lexicon: {
          age: { ...config.lexicon.age, enabled: false },
          school: { ...config.lexicon.school, enabled: false },
          occupation: { ...config.lexicon.occupation, enabled: false },
          sensitive: { ...config.lexicon.sensitive, enabled: false },
        },
      };

  const result = sanitizePromptMessages(proxyMessages, effectiveConfig);
  const proxyChangedMessages = proxyResults.filter((item) => item.changed).length;

  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    if (useProxy) clearShushanSessionCache(sessionKey);
  };

  if (options?.preview) {
    dispose();
  }

  const restoreText = (text: string): string => {
    if (typeof text !== 'string' || !config.enabled) return text;
    let restored = text;
    if (useProxy) {
      for (const item of proxyResults) restored = restorePlainText(restored, item);
    }
    restored = restorePrivacyPlaceholders(restored, result.ledger);
    return restored;
  };

  const modeLabel =
    mode === 'proxy'
      ? `双向代理替换 ${proxyChangedMessages} 条消息`
      : mode === 'both'
        ? `代理+词库叠加（代理替换 ${proxyChangedMessages} 条消息）`
        : '分类词库模式';
  const securityLabel = !config.promptSecurityEnabled
    ? '提示词安全已关闭'
    : securityResult.findings.length
      ? `提示词安全命中 ${securityResult.findings.length} 处（隔离 ${securityResult.isolatedCount} 条）`
      : '提示词安全未命中';
  const summary = config.enabled
    ? `${securityLabel} · ${modeLabel} · ${summarizeAuditStats(result.stats)}`
    : `${securityLabel} · 普通审核与隐私过滤已关闭`;
  return {
    messages: result.value,
    stats: result.stats,
    ledger: result.ledger,
    summary,
    restoreText,
    dispose,
    proxyChangedMessages,
    securityFindings: securityResult.findings,
    securityStats: {
      detected: securityResult.findings.length,
      isolated: securityResult.isolatedCount,
    },
  };
}
