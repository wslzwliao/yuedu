export type CleaningFileFormat = 'json' | 'txt' | 'csv' | 'tsv';

export interface SemanticCategoryMeta {
  id: string;
  label: string;
  principle: string;
  isSemantic?: boolean;
}

export const SEMANTIC_CLEANING_CATEGORIES: SemanticCategoryMeta[] = [
  { id: '人物动作', label: '人物动作', principle: '保留动作主体和动作方向', isSemantic: true },
  { id: '身体状态', label: '身体状态', principle: '只描述对应部位的状态', isSemantic: true },
  { id: '人物神态', label: '人物神态', principle: '保留原有人物性格', isSemantic: true },
  { id: '颜色', label: '颜色', principle: '只处理明确需要调整的颜色', isSemantic: true },
  { id: '声音', label: '声音', principle: '不与身体状态混用', isSemantic: true },
  { id: '空间与姿势', label: '空间与姿势', principle: '保留位置、朝向和相对关系', isSemantic: true },
  { id: '生理反应', label: '生理反应', principle: '不重复叠加同义描述', isSemantic: true },
  { id: '格式噪声', label: '格式噪声', principle: '清理分割线、多余空行与不可见字符' },
  { id: '作者附言', label: '作者附言', principle: '清理求票、尾注与作者说明' },
  { id: '术语标准化', label: '术语标准化', principle: '统一固定称呼与专有名词' },
  { id: '自定义清洗', label: '自定义清洗', principle: '其他无害规范化规则' },
];

export interface TextCleaningRule {
  id: string;
  name: string;
  pattern: string;
  replacement: string;
  isRegex: boolean;
  flags?: string;
  enabled: boolean;
  category?: string;
  priority?: number;
  context?: string;
  exclude?: string;
  maxReplacements?: number;
  note?: string;
}

export interface TextCleaningConfig {
  version: 1;
  enabled: boolean;
  stripControlChars: boolean;
  normalizeSpaces: boolean;
  collapseBlankLines: boolean;
  stripCommonNoiseLines: boolean;
  protectCharacterNames: boolean;
  rules: TextCleaningRule[];
}

export interface TextCleaningHit {
  id: string;
  name: string;
  count: number;
  category?: string;
  builtin?: boolean;
}

export interface TextCleaningTrace {
  ruleId: string;
  ruleName: string;
  category: string;
  priority: number;
  start: number;
  end: number;
  original: string;
  replacement: string;
}

export interface TextCleaningConflict {
  droppedRuleId: string;
  droppedRuleName: string;
  droppedMatch: string;
  winnerRuleId: string;
  winnerRuleName: string;
  winnerMatch: string;
  reason: 'overlap' | 'protected-term';
}

export interface TextCleaningChecks {
  expansionWarning: string | null;
  expandedReplacements: Array<{ ruleName: string; original: string; replacement: string }>;
  residualMatches: Array<{ ruleId: string; ruleName: string; match: string; count: number }>;
  duplicateWarnings: string[];
  maxLimitHits: Array<{ ruleId: string; ruleName: string; limit: number }>;
}

export interface TextCleaningResult {
  originalText: string;
  text: string;
  changed: boolean;
  originalLength: number;
  cleanedLength: number;
  hits: TextCleaningHit[];
  traces: TextCleaningTrace[];
  conflictsResolved: TextCleaningConflict[];
  checks: TextCleaningChecks;
  errors: Array<{ id: string; name: string; error: string }>;
}

export type RuleIssueSeverity = 'error' | 'warning' | 'info';
export type RuleIssueKind =
  | 'invalid-regex'
  | 'duplicate-pattern'
  | 'cross-category'
  | 'substring-overlap'
  | 'retrigger-risk'
  | 'length-expansion';

export interface RuleAnalysisIssue {
  id: string;
  kind: RuleIssueKind;
  severity: RuleIssueSeverity;
  message: string;
  ruleIds: string[];
}

export interface ParsedCleaningImport {
  format: CleaningFileFormat;
  rules: TextCleaningRule[];
  options?: Partial<Omit<TextCleaningConfig, 'version' | 'rules'>>;
  warnings: string[];
  errors: string[];
}

export const TEXT_CLEANING_STORAGE_KEY = 'inkframe_text_cleaning_v1';

const VALID_FLAGS_RE = /[^dgimsuvy]/g;
const CONTEXT_WINDOW_CHARS = 36;

function makeRuleId(): string {
  return `clean-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export const DEFAULT_TEXT_CLEANING_RULES: TextCleaningRule[] = [
  {
    id: 'builtin-separator-lines',
    name: '清理纯分割线',
    pattern: '^[\\t ]*[-=_*~—─━·•]{3,}[\\t ]*$',
    replacement: '',
    isRegex: true,
    flags: 'gm',
    enabled: true,
    priority: 100,
    category: '格式噪声',
    note: '删除整行只包含横线、星号、等号等分隔符的行',
  },
  {
    id: 'builtin-author-requests',
    name: '清理求票/求收藏附言',
    pattern: '^[\\t ]*(?:PS[:：]?|ps[:：]?|作者的话[:：]?|作者有话说[:：]?)?.*(?:求月票|求推荐票|求收藏|求订阅|求打赏|投推荐票|投月票).*$',
    replacement: '',
    isRegex: true,
    flags: 'gm',
    enabled: true,
    priority: 90,
    category: '作者附言',
    note: '整行删除常见求月票、求收藏、作者附言提示',
  },
  {
    id: 'builtin-to-be-continued',
    name: '清理章节结尾提示',
    pattern: '[（(\\[【]\\s*(?:未完待续|本章完|待续|求票|求收藏)\\s*[）)\\]】]',
    replacement: '',
    isRegex: true,
    flags: 'g',
    enabled: true,
    priority: 80,
    category: '作者附言',
    note: '移除“（未完待续）”“【本章完】”等尾注',
  },
  {
    id: 'builtin-site-watermark',
    name: '清理常见网址水印',
    pattern: '(?:https?:\\/\\/|www\\.)[A-Za-z0-9.-]+\\.[A-Za-z]{2,}(?:\\/\\S*)?',
    replacement: '',
    isRegex: true,
    flags: 'gi',
    enabled: false,
    priority: 70,
    category: '格式噪声',
    note: '默认关闭，如小说夹带网址水印可开启',
  },
  {
    id: 'builtin-example-replace',
    name: '示例：括号内舞台注释清理',
    pattern: '（[^）]{1,12}(?:笑|叹气|点头|摇头)）',
    replacement: '',
    isRegex: true,
    flags: 'g',
    enabled: false,
    priority: 10,
    category: '自定义清洗',
    note: '示例规则（默认关闭），可根据需要编辑或停用',
  },
];

export const DEFAULT_TEXT_CLEANING_CONFIG: TextCleaningConfig = {
  version: 1,
  enabled: true,
  stripControlChars: true,
  normalizeSpaces: true,
  collapseBlankLines: true,
  stripCommonNoiseLines: true,
  protectCharacterNames: true,
  rules: DEFAULT_TEXT_CLEANING_RULES,
};

function sanitizeFlags(flags?: string): string {
  const cleaned = (flags || '').replace(VALID_FLAGS_RE, '');
  const unique = Array.from(new Set(cleaned.split(''))).join('');
  return unique.includes('g') ? unique : `${unique}g`;
}

export function compileCleaningRegex(
  pattern: string,
  flags?: string
): { regex: RegExp | null; error: string | null } {
  if (!pattern) return { regex: null, error: '匹配内容为空' };
  const literalMatch = pattern.match(/^\/([\s\S]+)\/([dgimsuvy]*)$/);
  try {
    if (literalMatch) {
      return {
        regex: new RegExp(literalMatch[1], sanitizeFlags(literalMatch[2])),
        error: null,
      };
    }
    return {
      regex: new RegExp(pattern, sanitizeFlags(flags)),
      error: null,
    };
  } catch (err) {
    return {
      regex: null,
      error: err instanceof Error ? err.message : '正则表达式语法错误',
    };
  }
}

function parseOptionalInt(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.trunc(value);
  if (typeof value === 'string' && value.trim()) {
    const n = Number(value.trim());
    if (Number.isFinite(n)) return Math.trunc(n);
  }
  return undefined;
}

function normalizeRule(input: unknown, index = 0): TextCleaningRule | null {
  if (!input || typeof input !== 'object') return null;
  const raw = input as Partial<TextCleaningRule> & {
    find?: unknown;
    search?: unknown;
    replace?: unknown;
    target?: unknown;
    regex?: unknown;
    group?: unknown;
    comment?: unknown;
    max_replacements?: unknown;
    ctx?: unknown;
  };
  const pattern =
    typeof raw.pattern === 'string'
      ? raw.pattern
      : typeof raw.find === 'string'
        ? raw.find
        : typeof raw.search === 'string'
          ? raw.search
          : '';
  if (!pattern) return null;
  const replacement =
    typeof raw.replacement === 'string'
      ? raw.replacement
      : typeof raw.replace === 'string'
        ? raw.replace
        : typeof raw.target === 'string'
          ? raw.target
          : '';
  const isRegex =
    typeof raw.isRegex === 'boolean'
      ? raw.isRegex
      : typeof raw.regex === 'boolean'
        ? raw.regex
        : /^\/[\s\S]+\/[dgimsuvy]*$/.test(pattern);
  const name =
    typeof raw.name === 'string' && raw.name.trim()
      ? raw.name.trim()
      : pattern.length > 18
        ? `规则 ${index + 1}`
        : `清洗：${pattern}`;
  const category =
    typeof raw.category === 'string' && raw.category.trim()
      ? raw.category.trim()
      : typeof raw.group === 'string' && raw.group.trim()
        ? raw.group.trim()
        : '自定义清洗';
  const note =
    typeof raw.note === 'string'
      ? raw.note.trim()
      : typeof raw.comment === 'string'
        ? raw.comment.trim()
        : undefined;
  const flags =
    typeof raw.flags === 'string' && raw.flags.trim()
      ? sanitizeFlags(raw.flags.trim())
      : undefined;
  const priority = parseOptionalInt(raw.priority);
  const maxRaw = parseOptionalInt(raw.maxReplacements ?? raw.max_replacements);
  const maxReplacements = maxRaw && maxRaw > 0 ? maxRaw : undefined;
  const context =
    typeof raw.context === 'string' && raw.context.trim()
      ? raw.context.trim()
      : typeof raw.ctx === 'string' && raw.ctx.trim()
        ? raw.ctx.trim()
        : undefined;
  const exclude =
    typeof raw.exclude === 'string' && raw.exclude.trim()
      ? raw.exclude.trim()
      : undefined;

  return {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : makeRuleId(),
    name,
    pattern,
    replacement,
    isRegex,
    ...(flags ? { flags } : {}),
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : true,
    category,
    ...(priority !== undefined ? { priority } : {}),
    ...(context ? { context } : {}),
    ...(exclude ? { exclude } : {}),
    ...(maxReplacements !== undefined ? { maxReplacements } : {}),
    ...(note ? { note } : {}),
  };
}

export function normalizeTextCleaningConfig(
  input?: Partial<TextCleaningConfig> | null
): TextCleaningConfig {
  if (!input || typeof input !== 'object') {
    return {
      ...DEFAULT_TEXT_CLEANING_CONFIG,
      rules: DEFAULT_TEXT_CLEANING_RULES.map((r) => ({ ...r })),
    };
  }
  const rules = Array.isArray(input.rules)
    ? input.rules
        .map((r, i) => normalizeRule(r, i))
        .filter((r): r is TextCleaningRule => Boolean(r))
    : DEFAULT_TEXT_CLEANING_RULES.map((r) => ({ ...r }));

  return {
    version: 1,
    enabled: typeof input.enabled === 'boolean' ? input.enabled : DEFAULT_TEXT_CLEANING_CONFIG.enabled,
    stripControlChars:
      typeof input.stripControlChars === 'boolean'
        ? input.stripControlChars
        : DEFAULT_TEXT_CLEANING_CONFIG.stripControlChars,
    normalizeSpaces:
      typeof input.normalizeSpaces === 'boolean'
        ? input.normalizeSpaces
        : DEFAULT_TEXT_CLEANING_CONFIG.normalizeSpaces,
    collapseBlankLines:
      typeof input.collapseBlankLines === 'boolean'
        ? input.collapseBlankLines
        : DEFAULT_TEXT_CLEANING_CONFIG.collapseBlankLines,
    stripCommonNoiseLines:
      typeof input.stripCommonNoiseLines === 'boolean'
        ? input.stripCommonNoiseLines
        : DEFAULT_TEXT_CLEANING_CONFIG.stripCommonNoiseLines,
    protectCharacterNames:
      typeof input.protectCharacterNames === 'boolean'
        ? input.protectCharacterNames
        : DEFAULT_TEXT_CLEANING_CONFIG.protectCharacterNames,
    rules,
  };
}

export function loadTextCleaningConfig(): TextCleaningConfig {
  try {
    const raw = globalThis.localStorage?.getItem(TEXT_CLEANING_STORAGE_KEY);
    if (!raw) return normalizeTextCleaningConfig();
    const parsed = JSON.parse(raw) as Partial<TextCleaningConfig>;
    return normalizeTextCleaningConfig(parsed);
  } catch {
    return normalizeTextCleaningConfig();
  }
}

export function saveTextCleaningConfig(config: TextCleaningConfig): void {
  try {
    globalThis.localStorage?.setItem(
      TEXT_CLEANING_STORAGE_KEY,
      JSON.stringify(normalizeTextCleaningConfig(config))
    );
  } catch {
    // ignore storage quota / privacy mode errors
  }
}

export function resetTextCleaningConfig(): TextCleaningConfig {
  const fresh = normalizeTextCleaningConfig();
  saveTextCleaningConfig(fresh);
  return fresh;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const CONTROL_CHARS_RE = /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g;
const COMMON_NOISE_LINE_RE =
  /^[ \t]*(?:(?:[-=_*~—─━·•]{3,})|(?:(?:请记住本书首发域名|手机版阅读网址|最新章节.*地址|最快更新.*无弹窗|笔趣阁.*最新章节|天才一秒记住.*)|第\s*[0-9零一二三四五六七八九十百千万]+\s*页))[ \t]*$/gm;

function isAsciiWordChar(ch: string | undefined): boolean {
  return Boolean(ch && /[A-Za-z0-9_]/.test(ch));
}

function matchesConditionExpr(expr: string, text: string): boolean {
  const trimmed = expr.trim();
  if (!trimmed) return false;
  const literalMatch = trimmed.match(/^\/([\s\S]+)\/([dgimsuvy]*)$/);
  if (literalMatch) {
    try {
      return new RegExp(literalMatch[1], literalMatch[2].replace(/g/g, '')).test(text);
    } catch {
      return false;
    }
  }
  const tokens = trimmed
    .split(/[,，|｜;；]+/)
    .map((t) => t.trim())
    .filter(Boolean);
  return tokens.some((token) => text.includes(token));
}

function getSentenceContext(source: string, start: number, end: number): string {
  const leftBound = Math.max(0, start - CONTEXT_WINDOW_CHARS);
  const rightBound = Math.min(source.length, end + CONTEXT_WINDOW_CHARS);
  let s = leftBound;
  let e = rightBound;
  for (let i = start - 1; i >= leftBound; i -= 1) {
    if (/[。！？\n]/.test(source[i])) {
      s = i + 1;
      break;
    }
  }
  for (let i = end; i < rightBound; i += 1) {
    if (/[。！？\n]/.test(source[i])) {
      e = i + 1;
      break;
    }
  }
  return source.slice(s, e);
}

function renderRegexReplacement(
  template: string,
  match: RegExpExecArray,
  source: string
): string {
  if (!template.includes('$')) return template;
  return template.replace(/\$([&`$']|\d{1,2})/g, (full, token: string) => {
    if (token === '$') return '$';
    if (token === '&') return match[0];
    if (token === '`') return source.slice(0, match.index);
    if (token === "'") return source.slice(match.index + match[0].length);
    const idx = Number(token);
    if (Number.isInteger(idx) && idx >= 1 && idx < match.length) {
      return match[idx] ?? '';
    }
    return full;
  });
}

function rangesOverlap(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && bStart < aEnd;
}

interface CandidateSpan {
  ruleId: string;
  ruleName: string;
  category: string;
  priority: number;
  order: number;
  builtin?: boolean;
  maxReplacements?: number;
  start: number;
  end: number;
  matchText: string;
  replacement: string;
}

function collectRuleCandidates(
  source: string,
  rule: TextCleaningRule,
  order: number
): { candidates: CandidateSpan[]; error?: string } {
  const candidates: CandidateSpan[] = [];
  if (!rule.enabled || !rule.pattern) return { candidates };

  const priority = rule.priority ?? 0;
  const category = rule.category || '自定义清洗';

  const passesContext = (start: number, end: number, matchText: string): boolean => {
    if (!rule.context && !rule.exclude) return true;
    const windowText = getSentenceContext(source, start, end);
    if (rule.context && !matchesConditionExpr(rule.context, windowText)) return false;
    if (rule.exclude && (matchesConditionExpr(rule.exclude, matchText) || matchesConditionExpr(rule.exclude, windowText))) {
      return false;
    }
    return true;
  };

  if (rule.isRegex) {
    const { regex, error } = compileCleaningRegex(rule.pattern, rule.flags);
    if (!regex) return { candidates, error: error || '无效正则' };
    regex.lastIndex = 0;
    let m: RegExpExecArray | null;
    let guard = 0;
    while ((m = regex.exec(source)) !== null) {
      guard += 1;
      if (guard > 5000) break;
      const matchText = m[0];
      if (matchText.length === 0) {
        regex.lastIndex += 1;
        continue;
      }
      const start = m.index;
      const end = start + matchText.length;
      if (passesContext(start, end, matchText)) {
        candidates.push({
          ruleId: rule.id,
          ruleName: rule.name || rule.pattern,
          category,
          priority,
          order,
          maxReplacements: rule.maxReplacements,
          start,
          end,
          matchText,
          replacement: renderRegexReplacement(rule.replacement, m, source),
        });
      }
    }
  } else {
    const pat = rule.pattern;
    const enforceAsciiBoundary = /^[A-Za-z0-9_]+$/.test(pat);
    let idx = 0;
    while ((idx = source.indexOf(pat, idx)) !== -1) {
      const start = idx;
      const end = idx + pat.length;
      const boundaryOk =
        !enforceAsciiBoundary ||
        (!isAsciiWordChar(source[start - 1]) && !isAsciiWordChar(source[end]));
      if (boundaryOk && passesContext(start, end, pat)) {
        candidates.push({
          ruleId: rule.id,
          ruleName: rule.name || pat,
          category,
          priority,
          order,
          maxReplacements: rule.maxReplacements,
          start,
          end,
          matchText: pat,
          replacement: rule.replacement,
        });
      }
      idx += Math.max(1, pat.length);
    }
  }

  return { candidates };
}

function findProtectedRanges(source: string, terms: string[]): Array<{ start: number; end: number; value: string }> {
  const cleanTerms = Array.from(
    new Set(terms.map((t) => t.trim()).filter((t) => t.length >= 2))
  ).sort((a, b) => b.length - a.length);
  if (cleanTerms.length === 0) return [];
  const re = new RegExp(cleanTerms.map(escapeRegExp).join('|'), 'g');
  const ranges: Array<{ start: number; end: number; value: string }> = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(source)) !== null) {
    if (!m[0]) {
      re.lastIndex += 1;
      continue;
    }
    ranges.push({ start: m.index, end: m.index + m[0].length, value: m[0] });
  }
  return ranges;
}

function findNewAdjacentDuplicates(before: string, after: string): string[] {
  const dupRe = /([\u4e00-\u9fa5A-Za-z]{2,8})\1/g;
  const beforeSet = new Set<string>();
  let bm: RegExpExecArray | null;
  while ((bm = dupRe.exec(before)) !== null) beforeSet.add(bm[0]);

  const warnings = new Set<string>();
  dupRe.lastIndex = 0;
  let am: RegExpExecArray | null;
  while ((am = dupRe.exec(after)) !== null) {
    if (!beforeSet.has(am[0])) warnings.add(am[0]);
  }
  return Array.from(warnings).slice(0, 6);
}

/**
 * Deterministic single-pass cleaning pipeline:
 * 原文 → 词语匹配 → 优先级判断 → 冲突消解 → 一次性替换 → 结果检查
 *
 * Replacement text is NEVER rescanned by subsequent rules.
 */
export function applyTextCleaning(
  input: string,
  config: TextCleaningConfig = loadTextCleaningConfig(),
  options?: { protectedTerms?: string[]; forceRun?: boolean }
): TextCleaningResult {
  const originalLength = input.length;
  const emptyChecks: TextCleaningChecks = {
    expansionWarning: null,
    expandedReplacements: [],
    residualMatches: [],
    duplicateWarnings: [],
    maxLimitHits: [],
  };
  if (!input || (!config.enabled && !options?.forceRun)) {
    return {
      originalText: input,
      text: input,
      changed: false,
      originalLength,
      cleanedLength: originalLength,
      hits: [],
      traces: [],
      conflictsResolved: [],
      checks: emptyChecks,
      errors: [],
    };
  }

  // Stage 1: Immutable snapshot & candidate matching (词语匹配)
  const source = input;
  const errors: Array<{ id: string; name: string; error: string }> = [];
  const candidates: CandidateSpan[] = [];

  if (config.stripControlChars) {
    const re = new RegExp(CONTROL_CHARS_RE.source, 'g');
    let m: RegExpExecArray | null;
    while ((m = re.exec(source)) !== null) {
      candidates.push({
        ruleId: 'builtin-ctrl',
        ruleName: '零宽/控制字符',
        category: '格式噪声',
        priority: 10000,
        order: -2,
        builtin: true,
        start: m.index,
        end: m.index + m[0].length,
        matchText: m[0],
        replacement: '',
      });
    }
  }

  if (config.stripCommonNoiseLines) {
    const re = new RegExp(COMMON_NOISE_LINE_RE.source, 'gm');
    let m: RegExpExecArray | null;
    while ((m = re.exec(source)) !== null) {
      if (!m[0]) {
        re.lastIndex += 1;
        continue;
      }
      candidates.push({
        ruleId: 'builtin-noise',
        ruleName: '常见噪声行/分割线',
        category: '格式噪声',
        priority: 9999,
        order: -1,
        builtin: true,
        start: m.index,
        end: m.index + m[0].length,
        matchText: m[0],
        replacement: '',
      });
    }
  }

  config.rules.forEach((rule, index) => {
    const { candidates: ruleSpans, error } = collectRuleCandidates(source, rule, index);
    if (error) {
      errors.push({ id: rule.id, name: rule.name, error });
    } else {
      candidates.push(...ruleSpans);
    }
  });

  const protectedRanges =
    config.protectCharacterNames && options?.protectedTerms?.length
      ? findProtectedRanges(source, options.protectedTerms)
      : [];

  // Stage 2: Priority judgment (优先级判断: priority desc → longer match desc → rule order asc → start asc)
  candidates.sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority;
    const lenDiff = b.end - b.start - (a.end - a.start);
    if (lenDiff !== 0) return lenDiff;
    if (a.order !== b.order) return a.order - b.order;
    return a.start - b.start;
  });

  // Stage 3: Conflict resolution (冲突消解: protected terms + overlap elimination + max_replacements)
  const accepted: CandidateSpan[] = [];
  const conflictsResolved: TextCleaningConflict[] = [];
  const usedCounts = new Map<string, number>();
  const maxLimitSet = new Map<string, { ruleName: string; limit: number }>();

  for (const span of candidates) {
    // Skip no-op matches unless rule explicitly matched something
    if (span.replacement === span.matchText) continue;

    // Check protected character-name ranges (only protect user/custom rules, never invisible control chars)
    if (!span.builtin && protectedRanges.length > 0) {
      const hitProtected = protectedRanges.find((p) =>
        rangesOverlap(span.start, span.end, p.start, p.end)
      );
      if (hitProtected) {
        conflictsResolved.push({
          droppedRuleId: span.ruleId,
          droppedRuleName: span.ruleName,
          droppedMatch: span.matchText,
          winnerRuleId: 'protected-char',
          winnerRuleName: '角色名保护',
          winnerMatch: hitProtected.value,
          reason: 'protected-term',
        });
        continue;
      }
    }

    // Check overlap against already-accepted higher-priority spans
    const conflict = accepted.find((a) => rangesOverlap(span.start, span.end, a.start, a.end));
    if (conflict) {
      conflictsResolved.push({
        droppedRuleId: span.ruleId,
        droppedRuleName: span.ruleName,
        droppedMatch: span.matchText,
        winnerRuleId: conflict.ruleId,
        winnerRuleName: conflict.ruleName,
        winnerMatch: conflict.matchText,
        reason: 'overlap',
      });
      continue;
    }

    // Check max_replacements limit
    const curCount = usedCounts.get(span.ruleId) ?? 0;
    if (span.maxReplacements && curCount >= span.maxReplacements) {
      maxLimitSet.set(span.ruleId, { ruleName: span.ruleName, limit: span.maxReplacements });
      continue;
    }

    accepted.push(span);
    usedCounts.set(span.ruleId, curCount + 1);
  }

  // Stage 4: Single-pass unified replacement (一次性替换 — new text never enters matching)
  accepted.sort((a, b) => a.start - b.start);
  let out = '';
  let cursor = 0;
  const traces: TextCleaningTrace[] = [];
  const hitMap = new Map<string, TextCleaningHit>();

  for (const span of accepted) {
    out += source.slice(cursor, span.start);
    out += span.replacement;
    cursor = span.end;

    if (!span.builtin) {
      traces.push({
        ruleId: span.ruleId,
        ruleName: span.ruleName,
        category: span.category,
        priority: span.priority,
        start: span.start,
        end: span.end,
        original: span.matchText,
        replacement: span.replacement,
      });
    }

    const existing = hitMap.get(span.ruleId);
    if (existing) {
      existing.count += 1;
    } else {
      hitMap.set(span.ruleId, {
        id: span.ruleId,
        name: span.ruleName,
        count: 1,
        category: span.category,
        builtin: span.builtin,
      });
    }
  }
  out += source.slice(cursor);

  // Optional whitespace tidy (pure formatting, never modifies words)
  if (config.normalizeSpaces) {
    const before = out;
    out = out
      .replace(/\r\n?/g, '\n')
      .replace(/\u3000+/g, ' ')
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/[ \t]+$/gm, '')
      .replace(/^[ \t]+/gm, '');
    if (out !== before) {
      hitMap.set('builtin-spaces', {
        id: 'builtin-spaces',
        name: '空白规整',
        count: 1,
        category: '格式噪声',
        builtin: true,
      });
    }
  }

  if (config.collapseBlankLines) {
    let count = 0;
    out = out.replace(/\n{3,}/g, () => {
      count += 1;
      return '\n\n';
    });
    if (count > 0) {
      hitMap.set('builtin-blank', {
        id: 'builtin-blank',
        name: '合并多余空行',
        count,
        category: '格式噪声',
        builtin: true,
      });
    }
  }

  out = out.trim();

  // Stage 5: Post-replacement result checks (结果检查)
  const expandedReplacements = traces
    .filter(
      (t) =>
        t.original.length > 0 &&
        t.replacement.length >= 12 &&
        t.replacement.length > t.original.length * 2.5
    )
    .map((t) => ({ ruleName: t.ruleName, original: t.original, replacement: t.replacement }));

  const expansionWarning =
    out.length > originalLength * 1.35 + 10
      ? `清洗后文本明显变长（原 ${originalLength} 字 → 后 ${out.length} 字，增加 ${out.length - originalLength} 字），请检查是否存在扩写替换规则`
      : null;

  const duplicateWarnings = findNewAdjacentDuplicates(source, out);

  // Check residual matches against final cleaned output (skip rules that intentionally hit max limit)
  const residualMatches: TextCleaningChecks['residualMatches'] = [];
  if (out) {
    const protectedAfter =
      config.protectCharacterNames && options?.protectedTerms?.length
        ? findProtectedRanges(out, options.protectedTerms)
        : [];
    for (let i = 0; i < config.rules.length; i += 1) {
      const rule = config.rules[i];
      if (!rule.enabled || !rule.pattern || maxLimitSet.has(rule.id)) continue;
      const { candidates: left } = collectRuleCandidates(out, rule, i);
      const actionable = left.filter(
        (span) =>
          span.replacement !== span.matchText &&
          !protectedAfter.some((p) => rangesOverlap(span.start, span.end, p.start, p.end))
      );
      if (actionable.length > 0) {
        residualMatches.push({
          ruleId: rule.id,
          ruleName: rule.name || rule.pattern,
          match: actionable[0].matchText,
          count: actionable.length,
        });
      }
    }
  }

  return {
    originalText: input,
    text: out,
    changed: out !== input,
    originalLength,
    cleanedLength: out.length,
    hits: Array.from(hitMap.values()),
    traces,
    conflictsResolved,
    checks: {
      expansionWarning,
      expandedReplacements,
      residualMatches,
      duplicateWarnings,
      maxLimitHits: Array.from(maxLimitSet.entries()).map(([ruleId, meta]) => ({
        ruleId,
        ruleName: meta.ruleName,
        limit: meta.limit,
      })),
    },
    errors,
  };
}

/**
 * Static conflict & hygiene detector for the cleaning rule list.
 */
export function analyzeCleaningRules(rules: TextCleaningRule[]): RuleAnalysisIssue[] {
  const issues: RuleAnalysisIssue[] = [];
  const enabled = rules.filter((r) => r.enabled && r.pattern);

  // 1. Invalid regex & overly long expansion checks
  for (const r of enabled) {
    if (r.isRegex) {
      const check = compileCleaningRegex(r.pattern, r.flags);
      if (!check.regex) {
        issues.push({
          id: `invalid-${r.id}`,
          kind: 'invalid-regex',
          severity: 'error',
          message: `规则「${r.name}」正则语法有误：${check.error}`,
          ruleIds: [r.id],
        });
      }
    }
    if (r.replacement) {
      const baseLen = r.isRegex ? Math.max(2, r.pattern.length / 2) : Math.max(1, r.pattern.length);
      const sentenceLike = /[。！？]/.test(r.replacement) || (r.replacement.match(/[，,]/g)?.length ?? 0) >= 2;
      if (r.replacement.length >= 16 && (r.replacement.length > baseLen * 2.5 || sentenceLike)) {
        issues.push({
          id: `expand-${r.id}`,
          kind: 'length-expansion',
          severity: 'warning',
          message: `规则「${r.name}」替换结果较长（${r.replacement.length} 字），可能把短词扩写成句子`,
          ruleIds: [r.id],
        });
      }
    }
  }

  // 2. Pairwise duplicate, cross-category, substring overlap, and retrigger checks
  for (let i = 0; i < enabled.length; i += 1) {
    const a = enabled[i];
    for (let j = i + 1; j < enabled.length; j += 1) {
      const b = enabled[j];
      const catA = a.category || '自定义清洗';
      const catB = b.category || '自定义清洗';

      // Exact same pattern
      if (a.pattern === b.pattern && a.isRegex === b.isRegex) {
        const cross = catA !== catB;
        issues.push({
          id: `dup-${a.id}-${b.id}`,
          kind: cross ? 'cross-category' : 'duplicate-pattern',
          severity: cross ? 'warning' : 'warning',
          message: cross
            ? `跨类别冲突：「${a.name}」（${catA}）与「${b.name}」（${catB}）匹配完全相同，将按优先级决定`
            : `重复匹配：「${a.name}」与「${b.name}」匹配词相同，将按优先级决定`,
          ruleIds: [a.id, b.id],
        });
        continue;
      }

      // Plain-text substring overlap
      if (!a.isRegex && !b.isRegex && a.pattern && b.pattern) {
        if (a.pattern.includes(b.pattern) || b.pattern.includes(a.pattern)) {
          const shortRule = a.pattern.length < b.pattern.length ? a : b;
          const longRule = shortRule === a ? b : a;
          const cross = catA !== catB;
          issues.push({
            id: `sub-${shortRule.id}-${longRule.id}`,
            kind: cross ? 'cross-category' : 'substring-overlap',
            severity: cross ? 'warning' : 'info',
            message: cross
              ? `短词被长词包含（跨类别）：「${shortRule.name}」（${shortRule.category || '未分类'}）⊂「${longRule.name}」（${longRule.category || '未分类'}），同优先级下长词优先`
              : `短词被长词包含：「${shortRule.name}」⊂「${longRule.name}」，同优先级下长词优先`,
            ruleIds: [shortRule.id, longRule.id],
          });
        }
      }
    }
  }

  // 3. Replacement re-triggering checks (even though single-pass prevents chaining, flag hygiene issues)
  for (const src of enabled) {
    if (!src.replacement) continue;
    for (const target of enabled) {
      if (src.id === target.id) continue;
      let hit = false;
      if (!target.isRegex) {
        hit = src.replacement.includes(target.pattern);
      } else {
        const compiled = compileCleaningRegex(target.pattern, target.flags);
        if (compiled.regex) {
          compiled.regex.lastIndex = 0;
          hit = compiled.regex.test(src.replacement);
        }
      }
      if (hit) {
        issues.push({
          id: `retrigger-${src.id}-${target.id}`,
          kind: 'retrigger-risk',
          severity: 'warning',
          message: `替换词重叠风险：「${src.name}」的替换结果包含「${target.name}」的匹配词（单遍替换已阻止二次命中，但建议调整规则）`,
          ruleIds: [src.id, target.id],
        });
      }
    }
  }

  return issues;
}

/**
 * Convenience helper for prompt-building call sites: returns cleaned text
 * while preserving the original input unchanged for UI display & safety checks.
 */
export function cleanPromptTextCopy(
  text: string,
  protectedTerms?: string[],
  options?: { forceEnabled?: boolean }
): string {
  if (!text) return text;
  const config = loadTextCleaningConfig();
  const enabled = options?.forceEnabled !== undefined ? options.forceEnabled : config.enabled;
  if (!enabled) return text;
  return applyTextCleaning(text, { ...config, enabled }, { protectedTerms }).text;
}

// ---------- Multi-format Import & Export ----------

function parseDelimitedRows(text: string, delimiter: ',' | '\t'): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      if (text[i + 1] === '\n') i += 1;
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((cell) => cell.trim() !== ''));
}

function parseBoolCell(raw: string | undefined, fallback: boolean): boolean {
  if (raw === undefined) return fallback;
  const v = raw.trim().toLowerCase();
  if (!v) return fallback;
  if (['true', '1', 'yes', 'y', '是', '开', '开启', '启用', '正则'].includes(v)) return true;
  if (['false', '0', 'no', 'n', '否', '关', '关闭', '停用', '禁用', '文本'].includes(v)) return false;
  return fallback;
}

const HEADER_ALIASES: Record<string, string> = {
  pattern: 'pattern',
  find: 'pattern',
  search: 'pattern',
  查找: 'pattern',
  原文: 'pattern',
  匹配: 'pattern',
  规则: 'pattern',
  replacement: 'replacement',
  replace: 'replacement',
  target: 'replacement',
  替换: 'replacement',
  替换为: 'replacement',
  结果: 'replacement',
  isregex: 'isRegex',
  regex: 'isRegex',
  正则: 'isRegex',
  正则表达式: 'isRegex',
  name: 'name',
  title: 'name',
  名称: 'name',
  规则名: 'name',
  规则名称: 'name',
  category: 'category',
  group: 'category',
  分类: 'category',
  分组: 'category',
  语义分类: 'category',
  enabled: 'enabled',
  enable: 'enabled',
  启用: 'enabled',
  开关: 'enabled',
  flags: 'flags',
  flag: 'flags',
  标记: 'flags',
  修饰符: 'flags',
  priority: 'priority',
  优先级: 'priority',
  context: 'context',
  ctx: 'context',
  语境: 'context',
  适用语境: 'context',
  上下文: 'context',
  exclude: 'exclude',
  排除: 'exclude',
  排除条件: 'exclude',
  maxreplacements: 'maxReplacements',
  max_replacements: 'maxReplacements',
  max: 'maxReplacements',
  最大次数: 'maxReplacements',
  最大替换次数: 'maxReplacements',
  note: 'note',
  comment: 'note',
  desc: 'note',
  备注: 'note',
  说明: 'note',
};

function parseCsvOrTsv(content: string, format: 'csv' | 'tsv'): ParsedCleaningImport {
  const delimiter: ',' | '\t' = format === 'tsv' ? '\t' : ',';
  const rows = parseDelimitedRows(content.replace(/^\uFEFF/, ''), delimiter);
  const warnings: string[] = [];
  const errors: string[] = [];
  if (rows.length === 0) {
    return { format, rules: [], warnings, errors: ['文件内容为空'] };
  }

  const firstCells = rows[0].map((c) => HEADER_ALIASES[c.trim().toLowerCase()] || '');
  const hasHeader = firstCells.includes('pattern');
  const dataRows = hasHeader ? rows.slice(1) : rows;
  const colIndex = (key: string, fallbackIdx: number) =>
    hasHeader ? firstCells.indexOf(key) : fallbackIdx;

  const pIdx = colIndex('pattern', 0);
  const rIdx = colIndex('replacement', 1);
  const rxIdx = colIndex('isRegex', 2);
  const nIdx = colIndex('name', 3);
  const cIdx = colIndex('category', 4);
  const eIdx = colIndex('enabled', 5);
  const fIdx = colIndex('flags', 6);
  const prIdx = colIndex('priority', 7);
  const ctxIdx = colIndex('context', 8);
  const exIdx = colIndex('exclude', 9);
  const maxIdx = colIndex('maxReplacements', 10);
  const noteIdx = colIndex('note', 11);

  const rules: TextCleaningRule[] = [];
  dataRows.forEach((cells, idx) => {
    const pattern = (pIdx >= 0 ? cells[pIdx] : '') ?? '';
    if (!pattern) {
      warnings.push(`第 ${idx + (hasHeader ? 2 : 1)} 行缺少查找内容，已跳过`);
      return;
    }
    const replacement = (rIdx >= 0 ? cells[rIdx] : '') ?? '';
    const isRegexRaw = rxIdx >= 0 ? cells[rxIdx] : undefined;
    const isRegex = parseBoolCell(isRegexRaw, /^\/[\s\S]+\/[dgimsuvy]*$/.test(pattern));
    const flags = fIdx >= 0 && cells[fIdx]?.trim() ? sanitizeFlags(cells[fIdx].trim()) : undefined;
    const name = nIdx >= 0 && cells[nIdx]?.trim() ? cells[nIdx].trim() : `导入规则 ${rules.length + 1}`;
    const category = cIdx >= 0 && cells[cIdx]?.trim() ? cells[cIdx].trim() : '自定义清洗';
    const enabled = parseBoolCell(eIdx >= 0 ? cells[eIdx] : undefined, true);
    const priority = prIdx >= 0 ? parseOptionalInt(cells[prIdx]) : undefined;
    const context = ctxIdx >= 0 && cells[ctxIdx]?.trim() ? cells[ctxIdx].trim() : undefined;
    const exclude = exIdx >= 0 && cells[exIdx]?.trim() ? cells[exIdx].trim() : undefined;
    const maxRaw = maxIdx >= 0 ? parseOptionalInt(cells[maxIdx]) : undefined;
    const maxReplacements = maxRaw && maxRaw > 0 ? maxRaw : undefined;
    const note = noteIdx >= 0 && cells[noteIdx]?.trim() ? cells[noteIdx].trim() : undefined;

    const ruleObj: TextCleaningRule = {
      id: makeRuleId(),
      name,
      pattern,
      replacement,
      isRegex,
      ...(flags ? { flags } : {}),
      enabled,
      category,
      ...(priority !== undefined ? { priority } : {}),
      ...(context ? { context } : {}),
      ...(exclude ? { exclude } : {}),
      ...(maxReplacements !== undefined ? { maxReplacements } : {}),
      ...(note ? { note } : {}),
    };

    if (isRegex) {
      const check = compileCleaningRegex(pattern, flags);
      if (!check.regex) {
        warnings.push(`第 ${idx + (hasHeader ? 2 : 1)} 行正则有误（${check.error}），已保留为停用状态`);
        ruleObj.enabled = false;
      }
    }
    rules.push(ruleObj);
  });

  return { format, rules, warnings, errors };
}

function parseTxtRules(content: string): ParsedCleaningImport {
  const lines = content.replace(/^\uFEFF/, '').split(/\r?\n/);
  const rules: TextCleaningRule[] = [];
  const warnings: string[] = [];

  lines.forEach((rawLine, idx) => {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('//')) return;

    if (line.toLowerCase().startsWith('@list:') || line.startsWith('词表:')) {
      const body = line.slice(line.indexOf(':') + 1);
      const terms = body
        .split(/[,，、;；]+/)
        .map((t) => t.trim())
        .filter(Boolean);
      terms.forEach((term) => {
        rules.push({
          id: makeRuleId(),
          name: `删除：${term}`,
          pattern: term,
          replacement: '',
          isRegex: false,
          enabled: true,
          category: '自定义清洗',
        });
      });
      return;
    }

    if (line.startsWith('/')) {
      const regexReplaceMatch = line.match(/^(\/(?:\\\/|[^/\n])+\/[dgimsuvy]*)\s*(?:=>|->|\t)\s*([\s\S]*)$/);
      if (regexReplaceMatch) {
        const pattern = regexReplaceMatch[1];
        const replacement = regexReplaceMatch[2];
        const check = compileCleaningRegex(pattern);
        if (!check.regex) {
          warnings.push(`第 ${idx + 1} 行正则有误（${check.error}），已停用导入`);
        }
        rules.push({
          id: makeRuleId(),
          name: `正则 ${rules.length + 1}`,
          pattern,
          replacement,
          isRegex: true,
          enabled: Boolean(check.regex),
          category: '自定义清洗',
        });
        return;
      }
      const soloRegexMatch = line.match(/^(\/(?:\\\/|[^/\n])+\/[dgimsuvy]*)$/);
      if (soloRegexMatch) {
        const pattern = soloRegexMatch[1];
        const check = compileCleaningRegex(pattern);
        if (!check.regex) {
          warnings.push(`第 ${idx + 1} 行正则有误（${check.error}），已停用导入`);
        }
        rules.push({
          id: makeRuleId(),
          name: `正则删除 ${rules.length + 1}`,
          pattern,
          replacement: '',
          isRegex: true,
          enabled: Boolean(check.regex),
          category: '自定义清洗',
        });
        return;
      }
    }

    const sepMatch = line.match(/^(.+?)\s*(?:=>|->|\t)\s*([\s\S]*)$/);
    if (sepMatch) {
      const pattern = sepMatch[1].trim();
      const replacement = sepMatch[2];
      if (!pattern) {
        warnings.push(`第 ${idx + 1} 行左侧查找词为空，已跳过`);
        return;
      }
      rules.push({
        id: makeRuleId(),
        name: replacement ? `替换：${pattern.slice(0, 14)}` : `删除：${pattern.slice(0, 14)}`,
        pattern,
        replacement,
        isRegex: false,
        enabled: true,
        category: '术语标准化',
      });
      return;
    }

    rules.push({
      id: makeRuleId(),
      name: `删除：${line.slice(0, 14)}`,
      pattern: line,
      replacement: '',
      isRegex: false,
      enabled: true,
      category: '自定义清洗',
    });
  });

  return { format: 'txt', rules, warnings, errors: [] };
}

export function detectCleaningFileFormat(filename: string, content: string): CleaningFileFormat {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.json')) return 'json';
  if (lower.endsWith('.csv')) return 'csv';
  if (lower.endsWith('.tsv')) return 'tsv';
  if (lower.endsWith('.txt')) return 'txt';

  const trimmed = content.replace(/^\uFEFF/, '').trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) return 'json';
  if (trimmed.includes('\t')) return 'tsv';
  if (trimmed.split('\n')[0]?.split(',').length >= 2 && !trimmed.includes('=>')) return 'csv';
  return 'txt';
}

export function parseCleaningRuleFile(filename: string, content: string): ParsedCleaningImport {
  const format = detectCleaningFileFormat(filename, content);
  if (!content.trim()) {
    return { format, rules: [], warnings: [], errors: ['文件为空'] };
  }

  if (format === 'json') {
    try {
      const parsed = JSON.parse(content.replace(/^\uFEFF/, '')) as
        | Partial<TextCleaningConfig>
        | TextCleaningRule[];
      const warnings: string[] = [];
      const rawList = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.rules)
          ? parsed.rules
          : [];
      const rules: TextCleaningRule[] = [];
      rawList.forEach((item, idx) => {
        const normalized = normalizeRule(item, idx);
        if (!normalized) {
          warnings.push(`第 ${idx + 1} 条规则缺少 pattern 字段，已跳过`);
          return;
        }
        normalized.id = makeRuleId();
        if (normalized.isRegex) {
          const check = compileCleaningRegex(normalized.pattern, normalized.flags);
          if (!check.regex) {
            warnings.push(`规则「${normalized.name}」正则有误（${check.error}），已停用导入`);
            normalized.enabled = false;
          }
        }
        rules.push(normalized);
      });

      const options: Partial<Omit<TextCleaningConfig, 'version' | 'rules'>> = {};
      if (!Array.isArray(parsed) && parsed && typeof parsed === 'object') {
        const optSrc =
          (parsed as { options?: Partial<TextCleaningConfig> }).options || parsed;
        if (typeof optSrc.enabled === 'boolean') options.enabled = optSrc.enabled;
        if (typeof optSrc.stripControlChars === 'boolean') options.stripControlChars = optSrc.stripControlChars;
        if (typeof optSrc.normalizeSpaces === 'boolean') options.normalizeSpaces = optSrc.normalizeSpaces;
        if (typeof optSrc.collapseBlankLines === 'boolean') options.collapseBlankLines = optSrc.collapseBlankLines;
        if (typeof optSrc.stripCommonNoiseLines === 'boolean') options.stripCommonNoiseLines = optSrc.stripCommonNoiseLines;
        if (typeof optSrc.protectCharacterNames === 'boolean') options.protectCharacterNames = optSrc.protectCharacterNames;
      }

      return {
        format: 'json',
        rules,
        options: Object.keys(options).length > 0 ? options : undefined,
        warnings,
        errors: rules.length === 0 ? ['JSON 中未找到有效清洗规则（需要 rules 数组或规则对象数组）'] : [],
      };
    } catch (err) {
      return {
        format: 'json',
        rules: [],
        warnings: [],
        errors: [`JSON 解析失败：${err instanceof Error ? err.message : '格式错误'}`],
      };
    }
  }

  if (format === 'csv' || format === 'tsv') {
    return parseCsvOrTsv(content, format);
  }

  return parseTxtRules(content);
}

export function exportCleaningRulesJson(config: TextCleaningConfig): string {
  return JSON.stringify(
    {
      version: 1,
      options: {
        enabled: config.enabled,
        stripControlChars: config.stripControlChars,
        normalizeSpaces: config.normalizeSpaces,
        collapseBlankLines: config.collapseBlankLines,
        stripCommonNoiseLines: config.stripCommonNoiseLines,
        protectCharacterNames: config.protectCharacterNames,
      },
      rules: config.rules.map((r) => ({
        name: r.name,
        pattern: r.pattern,
        replacement: r.replacement,
        isRegex: r.isRegex,
        ...(r.flags ? { flags: r.flags } : {}),
        enabled: r.enabled,
        category: r.category || '自定义清洗',
        priority: r.priority ?? 0,
        ...(r.context ? { context: r.context } : {}),
        ...(r.exclude ? { exclude: r.exclude } : {}),
        ...(r.maxReplacements ? { max_replacements: r.maxReplacements } : {}),
        ...(r.note ? { note: r.note } : {}),
      })),
    },
    null,
    2
  );
}

export function exportCleaningRulesTxt(rules: TextCleaningRule[]): string {
  const lines = [
    '# 原文清洗规则（TXT 格式）',
    '# 语法：纯文本删除 / 查找词 => 替换词 / /正则/gi => 替换词 / @list: 词1, 词2',
    '# 提示：如需完整保留 priority / context / exclude / max_replacements 请使用 JSON 或 CSV',
    '',
  ];
  for (const r of rules) {
    if (r.name) lines.push(`# [${r.category || '自定义清洗'}] ${r.name}${r.enabled ? '' : '（已停用）'}`);
    if (r.isRegex) {
      const wrapped = /^\/[\s\S]+\/[dgimsuvy]*$/.test(r.pattern)
        ? r.pattern
        : `/${r.pattern}/${r.flags || 'g'}`;
      lines.push(r.replacement ? `${wrapped} => ${r.replacement}` : wrapped);
    } else {
      lines.push(r.replacement ? `${r.pattern} => ${r.replacement}` : r.pattern);
    }
  }
  return lines.join('\n');
}

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function exportCleaningRulesCsv(rules: TextCleaningRule[]): string {
  const header = [
    'pattern',
    'replacement',
    'isRegex',
    'name',
    'category',
    'enabled',
    'flags',
    'priority',
    'context',
    'exclude',
    'max_replacements',
    'note',
  ];
  const rows = [header.join(',')];
  for (const r of rules) {
    rows.push(
      [
        r.pattern,
        r.replacement,
        r.isRegex ? 'true' : 'false',
        r.name,
        r.category || '自定义清洗',
        r.enabled ? 'true' : 'false',
        r.flags || '',
        String(r.priority ?? 0),
        r.context || '',
        r.exclude || '',
        r.maxReplacements ? String(r.maxReplacements) : '',
        r.note || '',
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }
  return `\uFEFF${rows.join('\n')}`;
}

export function buildSampleCleaningTemplate(format: 'json' | 'txt' | 'csv'): string {
  if (format === 'json') {
    return exportCleaningRulesJson({
      version: 1,
      enabled: true,
      stripControlChars: true,
      normalizeSpaces: true,
      collapseBlankLines: true,
      stripCommonNoiseLines: true,
      protectCharacterNames: true,
      rules: [
        {
          id: 'sample-1',
          name: '删除作者附言行',
          pattern: '^[\\t ]*PS[:：].*$',
          replacement: '',
          isRegex: true,
          flags: 'gm',
          enabled: true,
          priority: 100,
          category: '作者附言',
          note: '整行删除以 PS: 开头的附言',
        },
        {
          id: 'sample-2',
          name: '统一常用省略号',
          pattern: '…{2,}',
          replacement: '……',
          isRegex: true,
          flags: 'g',
          enabled: true,
          priority: 50,
          category: '格式噪声',
        },
        {
          id: 'sample-3',
          name: '限定语境的术语统一',
          pattern: '旧称呼',
          replacement: '新称呼',
          isRegex: false,
          enabled: false,
          priority: 20,
          context: '书信, 称呼',
          exclude: '外号',
          maxReplacements: 3,
          category: '术语标准化',
          note: '仅在含指定语境且不含排除词时替换，最多 3 次',
        },
      ],
    });
  }

  if (format === 'csv') {
    return exportCleaningRulesCsv([
      {
        id: 'sample-1',
        name: '删除作者附言行',
        pattern: '^[\\t ]*PS[:：].*$',
        replacement: '',
        isRegex: true,
        flags: 'gm',
        enabled: true,
        priority: 100,
        category: '作者附言',
        note: '整行删除 PS 附言',
      },
      {
        id: 'sample-2',
        name: '限定语境的术语统一',
        pattern: '旧称呼',
        replacement: '新称呼',
        isRegex: false,
        enabled: false,
        priority: 20,
        context: '书信, 称呼',
        exclude: '外号',
        maxReplacements: 3,
        category: '术语标准化',
        note: '默认关闭，按需开启',
      },
    ]);
  }

  return [
    '# 原文清洗规则模板（TXT）',
    '# 以 # 或 // 开头的行会被忽略',
    '# 1. 普通删除（一行一个词）',
    '（未完待续）',
    '',
    '# 2. 逗号分隔批量删除',
    '@list: 求推荐票, 求收藏, 求打赏',
    '',
    '# 3. 普通替换（支持 =>、-> 或 Tab 分隔）',
    '旧称呼 => 新称呼',
    '',
    '# 4. 正则删除 / 正则替换',
    '/^[\\t ]*[-=_*]{3,}[\\t ]*$/gm',
    '/…{2,}/g => ……',
  ].join('\n');
}

export { makeRuleId };
