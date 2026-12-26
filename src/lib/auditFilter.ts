/**
 * Generic prompt audit and privacy filtering core.
 * This module has no browser, storage, or reader dependencies.
 * Privacy restoration is explicit and request-scoped. Content blocks are never reversible.
 */
import { DEFAULT_AGE_TERMS, DEFAULT_SCHOOL_TERMS, DEFAULT_OCCUPATION_TERMS, DEFAULT_SENSITIVE_TERMS } from './auditFilterLexicon';

export type AuditRuleAction = 'mask' | 'remove' | 'block' | 'flag';
export type AuditRuleKind = 'literal' | 'regex';
export type ContentFilterMode = 'lexicon' | 'proxy' | 'both';
export interface AuditRule {
  id: string; name: string; pattern: string; flags?: string;
  action: AuditRuleAction; enabled: boolean; kind: AuditRuleKind; category?: string;
}
export interface AuditFilterConfig {
  enabled: boolean;
  /** Independent toggle for prompt-injection / jailbreak screening. */
  promptSecurityEnabled: boolean;
  /** Whether assistant-role messages are audited (system/developer are always skipped). */
  auditAssistant: boolean;
  contentFilterMode: ContentFilterMode;
  lexicon: {
    age: { enabled: boolean; action: AuditRuleAction; threshold: number; terms: string[] };
    school: { enabled: boolean; action: AuditRuleAction; terms: string[] };
    occupation: { enabled: boolean; action: AuditRuleAction; terms: string[] };
    sensitive: { enabled: boolean; action: AuditRuleAction; terms: string[] };
  };
  privacy: { email: boolean; phone: boolean; apiKey: boolean; };
  structure: { json: boolean; xml: boolean; yaml: boolean; keyValue: boolean; };
  rules: AuditRule[];
  blockedPlaceholder: string; maskPlaceholder: string; privacyPlaceholder: string;
}
export interface AuditStats {
  scannedMessages: number; skippedMessages: number; changedMessages: number; privacyHits: number;
  ruleHits: number; blockedHits: number; structuredValues: number;
  ageHits: number; schoolHits: number; occupationHits: number; sensitiveHits: number;
}
export interface AuditLedger {
  requestId: string;
  entries: Array<{ token: string; original: string; category: string }>;
}
export interface AuditResult<T> { value: T; stats: AuditStats; ledger: AuditLedger; }

export const MAX_CUSTOM_REGEX_LENGTH = 200;
export const MAX_REGEX_SCAN_LENGTH = 100_000;

const TRUSTED_ROLES = new Set(['system', 'developer']);

export const DEFAULT_AUDIT_FILTER_CONFIG: AuditFilterConfig = {
  enabled: true,
  promptSecurityEnabled: true,
  auditAssistant: false,
  contentFilterMode: 'lexicon',
  lexicon: {
    age: { enabled: true, action: 'block', threshold: 18, terms: [...DEFAULT_AGE_TERMS] },
    school: { enabled: true, action: 'flag', terms: [...DEFAULT_SCHOOL_TERMS] },
    occupation: { enabled: true, action: 'flag', terms: [...DEFAULT_OCCUPATION_TERMS] },
    sensitive: { enabled: true, action: 'flag', terms: [...DEFAULT_SENSITIVE_TERMS] },
  },
  privacy: { email: true, phone: true, apiKey: true },
  structure: { json: true, xml: true, yaml: true, keyValue: true },
  rules: [],
  blockedPlaceholder: '[内容已屏蔽]',
  maskPlaceholder: '[已替换]',
  privacyPlaceholder: '[隐私信息]',
};

/**
 * Validate a user-supplied regex and reject patterns prone to catastrophic backtracking (ReDoS).
 */
export function validateCustomRegex(
  pattern: string,
  flags = 'gi',
): { ok: boolean; error?: string; regex?: RegExp } {
  if (!pattern) return { ok: true };
  if (pattern.length > MAX_CUSTOM_REGEX_LENGTH) {
    return {
      ok: false,
      error: `正则表达式过长（超过 ${MAX_CUSTOM_REGEX_LENGTH} 个字符）`,
    };
  }
  // Detect nested quantifiers like (a+)+, (\w*)+, (.*a){2,}, (?:[a-z]+)+
  const nestedQuantifier = /\((?:[^()\\]|\\.)*(?:[+*]|\{\d+,?\d*\})(?:[^()\\]|\\.)*\)\s*(?:[+*]|\{\d+,?\d*\})/;
  if (nestedQuantifier.test(pattern)) {
    return {
      ok: false,
      error: '检测到嵌套量词（如 (a+)+），可能导致灾难性回溯卡死页面',
    };
  }
  // Detect repeated dot-star/overlapping alternation inside a quantified group like (a|a)+
  const quantifiedAlternation = /\((?:[^()\\]|\\.)*\|(?:[^()\\]|\\.)*\)\s*(?:[+*]|\{\d+,?\d*\})/;
  if (quantifiedAlternation.test(pattern)) {
    const inside = pattern.match(/\(((?:[^()\\]|\\.)*\|(?:[^()\\]|\\.)*)\)\s*(?:[+*]|\{\d+,?\d*\})/);
    if (inside && inside[1]) {
      const branches = inside[1].split('|').map((b) => b.trim());
      const hasWildcard = branches.some((b) => b === '.' || b === '.*' || b === '.+' || b === '\\w+' || b === '\\s+');
      const hasDuplicate = new Set(branches).size !== branches.length;
      if (hasWildcard || hasDuplicate) {
        return {
          ok: false,
          error: '检测到高风险分支重复量词（如 (.+|a)+），请简化正则',
        };
      }
    }
  }
  // Reject backreferences combined with quantifiers (NP-hard matching)
  if (/\\[1-9]/.test(pattern) && /(?:[+*]|\{\d+,?\d*\})/.test(pattern)) {
    return {
      ok: false,
      error: '不支持将反向引用与量词组合使用，请简化正则',
    };
  }
  try {
    const rawFlags = (flags || 'gi').replace(/[^gimsuy]/g, '');
    const uniqueFlags = Array.from(new Set(rawFlags.split(''))).join('');
    const finalFlags = uniqueFlags.includes('g') ? uniqueFlags : uniqueFlags + 'g';
    const regex = new RegExp(pattern, finalFlags);
    return { ok: true, regex };
  } catch {
    return { ok: false, error: '正则表达式语法无效' };
  }
}

export function shouldAuditMessageRole(role: string, config: Pick<AuditFilterConfig, 'auditAssistant'>): boolean {
  const normalized = (role || '').toLowerCase();
  if (TRUSTED_ROLES.has(normalized)) return false;
  if (normalized === 'assistant') return config.auditAssistant === true;
  return true;
}

function createStats(): AuditStats {
  return {
    scannedMessages: 0, skippedMessages: 0, changedMessages: 0, privacyHits: 0, ruleHits: 0,
    blockedHits: 0, structuredValues: 0, ageHits: 0, schoolHits: 0,
    occupationHits: 0, sensitiveHits: 0,
  };
}
function createLedger(requestId: string): AuditLedger { return { requestId, entries: [] }; }
function makeToken(index: number): string { return '[[YUE_DU_PRIVATE_' + index + '_END]]'; }
function replaceMatches(text: string, regex: RegExp, replacement: (match: string) => string): string {
  return text.replace(regex, (match) => replacement(match));
}
function redactPrivacy(text: string, config: AuditFilterConfig, ledger: AuditLedger, stats: AuditStats): string {
  let result = text;
  const add = (category: string) => (match: string) => {
    const token = makeToken(ledger.entries.length + 1);
    ledger.entries.push({ token, original: match, category });
    stats.privacyHits += 1;
    return token;
  };
  if (config.privacy.email) result = replaceMatches(result, /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, add('email'));
  if (config.privacy.apiKey) result = replaceMatches(result, /\b(?:sk-[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{25,}|gh[pousr]_[A-Za-z0-9]{20,})\b/g, add('api-key'));
  if (config.privacy.phone) {
    result = replaceMatches(result, /(?<!\d)(?:\+?\d{1,3}[ -]?)?(?:\(?\d{2,4}\)?[ -]?)?\d{3,4}[ -]?\d{4}(?!\d)/g, (match) => {
      const digits = match.replace(/\D/g, '');
      return digits.length >= 10 && digits.length <= 15 ? add('phone')(match) : match;
    });
  }
  return result;
}
function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^\${}()|[\]\\]/g, '\\$&');
}
function applyRules(text: string, config: AuditFilterConfig, stats: AuditStats): string {
  let result = text;
  for (const rule of config.rules) {
    if (!rule.enabled || !rule.pattern) continue;
    let regex: RegExp;
    if (rule.kind === 'regex') {
      if (result.length > MAX_REGEX_SCAN_LENGTH) continue;
      const check = validateCustomRegex(rule.pattern, rule.flags);
      if (!check.ok || !check.regex) continue;
      regex = check.regex;
    } else {
      try {
        regex = new RegExp(escapeRegExp(rule.pattern), 'gi');
      } catch {
        continue;
      }
    }
    let hits = 0;
    result = result.replace(regex, (match) => {
      hits += 1;
      if (rule.action === 'remove') return '';
      if (rule.action === 'flag') return match;
      return rule.action === 'block' ? config.blockedPlaceholder : config.maskPlaceholder;
    });
    stats.ruleHits += hits;
    if (rule.action === 'block') stats.blockedHits += hits;
  }
  return result;
}
function parseAgeNumber(raw: string): number {
  const token = String(raw || '').trim();
  if (/^\d+$/.test(token)) return Number(token);
  const digits: Record<string, number> = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  if (token === '十') return 10;
  if (token.length === 1 && digits[token] !== undefined) return digits[token];
  if (token.length === 2 && token[0] === '十' && digits[token[1]] !== undefined) return 10 + digits[token[1]];
  if (token.length === 2 && token[1] === '十' && digits[token[0]] !== undefined) return digits[token[0]] * 10;
  if (token.length === 3 && token[1] === '十' && digits[token[0]] !== undefined && digits[token[2]] !== undefined) return digits[token[0]] * 10 + digits[token[2]];
  return Number.NaN;
}

function applyLexiconAction(match: string, action: AuditRuleAction, config: AuditFilterConfig): string {
  if (action === 'flag') return match;
  if (action === 'remove') return '';
  return action === 'mask' ? config.maskPlaceholder : config.blockedPlaceholder;
}

function applyTermLexicon(
  text: string,
  terms: readonly string[],
  action: AuditRuleAction,
  category: 'age' | 'school' | 'occupation' | 'sensitive',
  config: AuditFilterConfig,
  stats: AuditStats,
): string {
  if (!terms.length) return text;
  const sorted = [...terms].sort((a, b) => b.length - a.length);
  const regex = new RegExp(sorted.map(escapeRegExp).join('|'), 'giu');
  return text.replace(regex, (match) => {
    if (category === 'age') stats.ageHits += 1;
    else if (category === 'school') stats.schoolHits += 1;
    else if (category === 'occupation') stats.occupationHits += 1;
    else stats.sensitiveHits += 1;
    if (action === 'block') stats.blockedHits += 1;
    return applyLexiconAction(match, action, config);
  });
}

function applyAgeLexicon(text: string, config: AuditFilterConfig, stats: AuditStats): string {
  const setting = config.lexicon.age;
  if (!setting.enabled) return text;
  let result = applyTermLexicon(text, setting.terms, setting.action, 'age', config, stats);
  const agePattern = /(\d{1,3}|[零〇一二两三四五六七八九十]{1,3})\s*(?:周?岁|岁半|years?\s*old|yo)/giu;
  result = result.replace(agePattern, (match, raw: string) => {
    const age = parseAgeNumber(raw);
    if (!Number.isFinite(age) || age <= 0 || age >= setting.threshold) return match;
    stats.ageHits += 1;
    if (setting.action === 'block') stats.blockedHits += 1;
    return applyLexiconAction(match, setting.action, config);
  });
  return result;
}

function sanitizeAgeFieldScalar(value: string, config: AuditFilterConfig, stats: AuditStats): string | null {
  const setting = config.lexicon.age;
  if (!setting.enabled) return null;
  const match = value.match(/^(\s*)(['"]?)(\d{1,3}|[零〇一二两三四五六七八九十]{1,3})(?:\s*(?:周?岁|岁半|years?\s*old|yo))?\2(\s*)$/iu);
  if (!match) return null;
  const age = parseAgeNumber(match[3]);
  if (!Number.isFinite(age) || age <= 0 || age >= setting.threshold) return null;
  stats.ageHits += 1;
  if (setting.action === 'block') stats.blockedHits += 1;
  if (setting.action === 'flag') return value;
  if (setting.action === 'remove') return '';
  const placeholder = setting.action === 'mask' ? config.maskPlaceholder : config.blockedPlaceholder;
  const replacement = match[2] ? match[2] + placeholder + match[2] : JSON.stringify(placeholder);
  return match[1] + replacement + match[4];
}

function applyLexicons(text: string, config: AuditFilterConfig, stats: AuditStats): string {
  let result = applyAgeLexicon(text, config, stats);
  if (config.lexicon.school.enabled) {
    result = applyTermLexicon(result, config.lexicon.school.terms, config.lexicon.school.action, 'school', config, stats);
  }
  if (config.lexicon.occupation.enabled) {
    result = applyTermLexicon(result, config.lexicon.occupation.terms, config.lexicon.occupation.action, 'occupation', config, stats);
  }
  if (config.lexicon.sensitive.enabled) {
    result = applyTermLexicon(result, config.lexicon.sensitive.terms, config.lexicon.sensitive.action, 'sensitive', config, stats);
  }
  return result;
}

function sanitizeScalar(value: string, config: AuditFilterConfig, ledger: AuditLedger, stats: AuditStats): string {
  const before = value;
  const filtered = applyRules(applyLexicons(redactPrivacy(value, config, ledger, stats), config, stats), config, stats);
  if (filtered !== before) stats.structuredValues += 1;
  return filtered;
}
function sanitizeJson(text: string, config: AuditFilterConfig, ledger: AuditLedger, stats: AuditStats): string | null {
  if (!config.structure.json || !/^\s*[\[{]/.test(text)) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    const walk = (value: unknown): unknown => {
      if (typeof value === 'string') return sanitizeScalar(value, config, ledger, stats);
      if (Array.isArray(value)) return value.map(walk);
      if (value && typeof value === 'object') {
        const output: Record<string, unknown> = {};
        for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
          const isAgeField = /^(?:真实)?(?:年龄|年纪|岁数|芳龄|age)$/i.test(key.trim());
          if (config.lexicon.age.enabled && isAgeField && (typeof child === 'number' || typeof child === 'string')) {
            const raw = String(child).match(/^(\d{1,3}|[零〇一二两三四五六七八九十]{1,3})(?:\s*(?:周?岁|岁半|years?\s*old|yo))?$/iu)?.[1];
            const age = raw ? parseAgeNumber(raw) : Number.NaN;
            if (Number.isFinite(age) && age > 0 && age < config.lexicon.age.threshold) {
              stats.ageHits += 1;
              if (config.lexicon.age.action === 'block') stats.blockedHits += 1;
              if (config.lexicon.age.action === 'remove') continue;
              output[key] = config.lexicon.age.action === 'flag'
                ? child
                : applyLexiconAction(String(child), config.lexicon.age.action, config);
              continue;
            }
          }
          output[key] = walk(child);
        }
        return output;
      }
      return value;
    };
    const newline = text.match(/\n([ \t]+)["}]/);
    const indent = newline ? newline[1].length : 0;
    return JSON.stringify(walk(parsed), null, indent || undefined);
  } catch { return null; }
}
function sanitizeXmlTextNodes(text: string, config: AuditFilterConfig, ledger: AuditLedger, stats: AuditStats): string {
  if (!config.structure.xml || !/<[A-Za-z_!?/]/.test(text)) return text;
  return text.replace(/>([^<>]+)(?=<)/g, (whole, value: string) => {
    if (/^\s*(?:<!--|<!\[CDATA\[)/.test(value)) return whole;
    return '>' + sanitizeScalar(value, config, ledger, stats);
  });
}
function sanitizeYamlAndKeyValue(text: string, config: AuditFilterConfig, ledger: AuditLedger, stats: AuditStats): string {
  if (!config.structure.yaml && !config.structure.keyValue) return text;
  return text.split('\n').map((line) => {
    if (/^\s*(?:#|\/\/|;)/.test(line) || !line.trim()) return line;
    const yaml = config.structure.yaml ? line.match(/^(\s*(?:-\s*)?(?:[^:#\n][^:\n]*?)\s*:\s*)(.*)$/) : null;
    const kv = config.structure.keyValue ? line.match(/^(\s*[^=\n]+?=)(.*)$/) : null;
    const match = yaml || kv;
    if (!match || !match[2]) return line;
    const value = match[2];
    const keyName = match[1].replace(/^\s*(?:-\s*)?/, '').replace(/[:=]\s*$/, '').replace(/^['"]|['"]$/g, '').trim();
    if (/^(?:真实)?(?:年龄|年纪|岁数|芳龄|age)$/i.test(keyName)) {
      const ageValue = sanitizeAgeFieldScalar(value, config, stats);
      if (ageValue !== null) return match[1] + ageValue;
    }
    const quote = value.match(/^(['"])([\s\S]*)\1$/);
    const nextValue = quote ? quote[1] + sanitizeScalar(quote[2], config, ledger, stats) + quote[1] : sanitizeScalar(value, config, ledger, stats);
    return match[1] + nextValue;
  }).join('\n');
}
function sanitizeText(text: string, config: AuditFilterConfig, ledger: AuditLedger, stats: AuditStats): string {
  if (!config.enabled || !text) return text;
  const before = text;
  const json = sanitizeJson(text, config, ledger, stats);
  let result = json === null ? text : json;
  if (json === null) {
    result = sanitizeXmlTextNodes(result, config, ledger, stats);
    result = sanitizeYamlAndKeyValue(result, config, ledger, stats);
    if (result === text) result = sanitizeScalar(text, config, ledger, stats);
  }
  if (result !== before) stats.changedMessages += 1;
  return result;
}
export function sanitizePromptMessages<T extends { role: string; content: unknown }>(
  messages: T[],
  config: AuditFilterConfig = DEFAULT_AUDIT_FILTER_CONFIG,
  requestId = 'audit-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
): AuditResult<T[]> {
  const stats = createStats();
  const ledger = createLedger(requestId);
  if (!config.enabled) return { value: messages, stats, ledger };
  const value = messages.map((message) => {
    // Never mutate trusted system/developer instructions; assistant depends on auditAssistant policy.
    if (!shouldAuditMessageRole(message.role, config)) {
      stats.skippedMessages += 1;
      return message;
    }
    stats.scannedMessages += 1;
    if (typeof message.content === 'string') return { ...message, content: sanitizeText(message.content, config, ledger, stats) };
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
export function restorePrivacyPlaceholders(text: string, ledger: AuditLedger): string {
  let result = text;
  for (const entry of ledger.entries) result = result.split(entry.token).join(entry.original);
  return result;
}
export function createPrivacyStreamBuffer(ledger: AuditLedger) {
  let pending = '';
  const maxTokenLength = ledger.entries.reduce((max, entry) => Math.max(max, entry.token.length), 0);
  return {
    push(chunk: string, restore = false): string {
      const combined = pending + chunk;
      let boundary = combined.length;
      if (restore && maxTokenLength > 1) {
        for (const entry of ledger.entries) {
          const token = entry.token;
          const limit = Math.min(token.length - 1, combined.length);
          for (let size = 1; size <= limit; size += 1) {
            if (combined.endsWith(token.slice(0, size))) {
              boundary = Math.min(boundary, combined.length - size);
            }
          }
        }
      }
      let safe = combined.slice(0, boundary);
      pending = combined.slice(boundary);
      if (restore) safe = restorePrivacyPlaceholders(safe, ledger);
      return safe;
    },
    flush(restore = false): string {
      let safe = pending;
      pending = '';
      if (restore) safe = restorePrivacyPlaceholders(safe, ledger);
      return safe;
    },
  };
}
export function summarizeAuditStats(stats: AuditStats): string {
  const skipped = stats.skippedMessages > 0 ? `（跳过可信/助手 ${stats.skippedMessages} 条）` : '';
  return '扫描 ' + stats.scannedMessages + ' 条消息' + skipped + ' · 修改 ' + stats.changedMessages +
    ' 条 · 隐私脱敏 ' + stats.privacyHits + ' 处 · 规则命中 ' + stats.ruleHits +
    ' 处 · 结构化字段 ' + stats.structuredValues + ' 处 · 年龄 ' + stats.ageHits +
    ' · 校园 ' + stats.schoolHits + ' · 职业 ' + stats.occupationHits + ' · 敏感词 ' + stats.sensitiveHits;
}
