export type CleaningFileFormat = 'json' | 'txt' | 'csv' | 'tsv';

export interface TextCleaningRule {
  id: string;
  name: string;
  pattern: string;
  replacement: string;
  isRegex: boolean;
  flags?: string;
  enabled: boolean;
  category?: string;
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
  builtin?: boolean;
}

export interface TextCleaningResult {
  text: string;
  changed: boolean;
  originalLength: number;
  cleanedLength: number;
  hits: TextCleaningHit[];
  errors: Array<{ id: string; name: string; error: string }>;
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

function makeRuleId(): string {
  return `clean-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export const DEFAULT_TEXT_CLEANING_RULES: TextCleaningRule[] = [
  {
    id: 'builtin-separator-lines',
    name: '清理纯分割线',
    pattern: '^[\\t ]*[-=_*~—─━·•·]{3,}[\\t ]*$',
    replacement: '',
    isRegex: true,
    flags: 'gm',
    enabled: true,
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
  return {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : makeRuleId(),
    name,
    pattern,
    replacement,
    isRegex,
    ...(flags ? { flags } : {}),
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : true,
    category,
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

export function applyTextCleaning(
  input: string,
  config: TextCleaningConfig = loadTextCleaningConfig(),
  options?: { protectedTerms?: string[]; forceRun?: boolean }
): TextCleaningResult {
  const originalLength = input.length;
  if (!input || (!config.enabled && !options?.forceRun)) {
    return {
      text: input,
      changed: false,
      originalLength,
      cleanedLength: originalLength,
      hits: [],
      errors: [],
    };
  }

  let out = input;
  const hits: TextCleaningHit[] = [];
  const errors: Array<{ id: string; name: string; error: string }> = [];

  // 1. Strip invisible/zero-width/control characters
  if (config.stripControlChars) {
    let count = 0;
    out = out.replace(CONTROL_CHARS_RE, () => {
      count += 1;
      return '';
    });
    if (count > 0) hits.push({ id: 'builtin-ctrl', name: '零宽/控制字符', count, builtin: true });
  }

  // 2. Built-in common novel noise lines (site watermarks, separators, page markers)
  if (config.stripCommonNoiseLines) {
    let count = 0;
    out = out.replace(COMMON_NOISE_LINE_RE, () => {
      count += 1;
      return '';
    });
    if (count > 0) hits.push({ id: 'builtin-noise', name: '常见噪声行/分割线', count, builtin: true });
  }

  // 3. Protect active character names & aliases while custom rules run
  const placeholders: Array<{ token: string; value: string }> = [];
  if (config.protectCharacterNames && options?.protectedTerms && options.protectedTerms.length > 0) {
    const cleanTerms = Array.from(
      new Set(
        options.protectedTerms
          .map((t) => t.trim())
          .filter((t) => t.length >= 2)
      )
    ).sort((a, b) => b.length - a.length);

    if (cleanTerms.length > 0) {
      const shieldRe = new RegExp(cleanTerms.map(escapeRegExp).join('|'), 'g');
      out = out.replace(shieldRe, (match) => {
        const token = `\uE000C${placeholders.length}\uE001`;
        placeholders.push({ token, value: match });
        return token;
      });
    }
  }

  // 4. Custom rules (executed in order)
  for (const rule of config.rules) {
    if (!rule.enabled || !rule.pattern) continue;
    if (rule.isRegex) {
      const { regex, error } = compileCleaningRegex(rule.pattern, rule.flags);
      if (!regex) {
        errors.push({ id: rule.id, name: rule.name, error: error || '无效正则' });
        continue;
      }
      let count = 0;
      const before = out;
      // Use a fresh RegExp replace callback only when needed so $1 backreferences still work.
      const matchCount = Array.from(before.matchAll(new RegExp(regex.source, sanitizeFlags(regex.flags)))).length;
      if (matchCount > 0) {
        const next = before.replace(regex, rule.replacement);
        if (next !== before) {
          count = matchCount;
          out = next;
        }
      }
      if (count > 0) {
        hits.push({ id: rule.id, name: rule.name || rule.pattern, count });
      }
    } else {
      const parts = out.split(rule.pattern);
      const count = parts.length - 1;
      if (count > 0) {
        out = parts.join(rule.replacement);
        hits.push({ id: rule.id, name: rule.name || rule.pattern, count });
      }
    }
  }

  // 5. Restore protected character names
  if (placeholders.length > 0) {
    for (let i = placeholders.length - 1; i >= 0; i -= 1) {
      out = out.split(placeholders[i].token).join(placeholders[i].value);
    }
  }

  // 6. Normalize horizontal whitespace
  if (config.normalizeSpaces) {
    const before = out;
    out = out
      .replace(/\r\n?/g, '\n')
      .replace(/\u3000+/g, ' ')
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/[ \t]+$/gm, '')
      .replace(/^[ \t]+/gm, (lead) => (lead.length > 0 ? '' : lead));
    if (out !== before) {
      hits.push({ id: 'builtin-spaces', name: '空白规整', count: 1, builtin: true });
    }
  }

  // 7. Collapse extra blank lines
  if (config.collapseBlankLines) {
    let count = 0;
    out = out.replace(/\n{3,}/g, () => {
      count += 1;
      return '\n\n';
    });
    if (count > 0) {
      hits.push({ id: 'builtin-blank', name: '合并多余空行', count, builtin: true });
    }
  }

  out = out.trim();

  return {
    text: out,
    changed: out !== input,
    originalLength,
    cleanedLength: out.length,
    hits,
    errors,
  };
}

/**
 * Convenience helper for prompt-building call sites: returns cleaned text
 * while preserving the original input unchanged for UI display & safety checks.
 */
export function cleanPromptTextCopy(
  text: string,
  protectedTerms?: string[]
): string {
  if (!text) return text;
  const config = loadTextCleaningConfig();
  if (!config.enabled) return text;
  return applyTextCleaning(text, config, { protectedTerms }).text;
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
  enabled: 'enabled',
  enable: 'enabled',
  启用: 'enabled',
  开关: 'enabled',
  flags: 'flags',
  flag: 'flags',
  标记: 'flags',
  修饰符: 'flags',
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
  const noteIdx = colIndex('note', 7);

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
    const category = cIdx >= 0 && cells[cIdx]?.trim() ? cells[cIdx].trim() : '导入规则';
    const enabled = parseBoolCell(eIdx >= 0 ? cells[eIdx] : undefined, true);
    const note = noteIdx >= 0 && cells[noteIdx]?.trim() ? cells[noteIdx].trim() : undefined;

    if (isRegex) {
      const check = compileCleaningRegex(pattern, flags);
      if (!check.regex) {
        warnings.push(`第 ${idx + (hasHeader ? 2 : 1)} 行正则有误（${check.error}），已保留为停用状态`);
        rules.push({ id: makeRuleId(), name, pattern, replacement, isRegex, ...(flags ? { flags } : {}), enabled: false, category, ...(note ? { note } : {}) });
        return;
      }
    }
    rules.push({ id: makeRuleId(), name, pattern, replacement, isRegex, ...(flags ? { flags } : {}), enabled, category, ...(note ? { note } : {}) });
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

    // @list: term1, term2, term3 (batch plain-text delete)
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
          category: '批量词表',
        });
      });
      return;
    }

    // Regex line: /pattern/flags => replacement   OR   /pattern/flags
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
          category: '导入正则',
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
          category: '导入正则',
        });
        return;
      }
    }

    // Plain replace: pattern => replacement  |  pattern -> replacement  |  pattern\treplacement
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
        category: '导入规则',
      });
      return;
    }

    // Fallback: whole line is a plain-text delete term
    rules.push({
      id: makeRuleId(),
      name: `删除：${line.slice(0, 14)}`,
      pattern: line,
      replacement: '',
      isRegex: false,
      enabled: true,
      category: '批量词表',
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
        // Always mint fresh ID on import so duplicate imports never collide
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
  const header = ['pattern', 'replacement', 'isRegex', 'name', 'category', 'enabled', 'flags', 'note'];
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
          category: '格式噪声',
        },
        {
          id: 'sample-3',
          name: '普通文本删除',
          pattern: '（本章完）',
          replacement: '',
          isRegex: false,
          enabled: true,
          category: '自定义清洗',
        },
        {
          id: 'sample-4',
          name: '普通文本替换',
          pattern: '旧称呼',
          replacement: '新称呼',
          isRegex: false,
          enabled: false,
          category: '术语标准化',
          note: '改为实际需要统一的词',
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
        category: '作者附言',
        note: '整行删除 PS 附言',
      },
      {
        id: 'sample-2',
        name: '删除本章完',
        pattern: '（本章完）',
        replacement: '',
        isRegex: false,
        enabled: true,
        category: '自定义清洗',
        note: '',
      },
      {
        id: 'sample-3',
        name: '术语统一示例',
        pattern: '旧称呼',
        replacement: '新称呼',
        isRegex: false,
        enabled: false,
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
