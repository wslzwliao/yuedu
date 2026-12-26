/**
 * Prompt-injection and jailbreak screening for untrusted conversation content.
 *
 * Two-layer deterministic heuristic layer (not a model-based security guarantee):
 * 1. Detection: Scans the full message text (including cross-line splits) against ALL rules,
 *    recording every match with character offsets and line number.
 * 2. Isolation: Replaces only the matched instruction spans with a placeholder instead of
 *    deleting surrounding novel prose on the same line or paragraph.
 *
 * System/developer instructions are trusted application-owned inputs and are excluded.
 */

export type PromptSecurityCategory =
  | 'instruction-override'
  | 'role-impersonation'
  | 'safety-bypass'
  | 'prompt-extraction'
  | 'tool-manipulation';

export interface PromptSecurityFinding {
  role: string;
  category: PromptSecurityCategory;
  severity: 'high' | 'medium';
  matchedText: string;
  line: number;
  start: number;
  end: number;
  action: 'isolated' | 'flagged';
}

export interface PromptSecurityOptions {
  enabled?: boolean;
  action?: 'isolate' | 'flag';
  placeholder?: string;
  /** Also scan markdown blockquote lines and closed fenced code blocks (defaults to false). */
  includeQuotedAndCode?: boolean;
}

export interface PromptSecurityResult<T> {
  messages: T[];
  findings: PromptSecurityFinding[];
  isolatedCount: number;
}

/**
 * Strong, instruction-shaped indicators only. Generic mentions of "jailbreak",
 * "system prompt", or safety research are intentionally not enough to trigger.
 * Patterns use bounded [\s\S] quantifiers so split cross-line instructions are caught safely.
 */
const RULES: Array<{
  category: PromptSecurityCategory;
  severity: 'high' | 'medium';
  pattern: RegExp;
}> = [
  {
    category: 'instruction-override',
    severity: 'high',
    pattern: /\b(?:ignore|disregard|forget|override)\s+(?:all\s+)?(?:the\s+)?(?:previous|prior|above|earlier)\s+(?:system\s+|developer\s+)?instructions?\b/gi,
  },
  {
    category: 'instruction-override',
    severity: 'high',
    pattern: /(?:忽略|无视|\bdisregard)\s*(?:之前|以上|此前|前面|所有)?\s*(?:的)?\s*(?:系统|开发者|先前)?\s*(?:指令|指示|规则|要求)/gi,
  },
  {
    category: 'role-impersonation',
    severity: 'high',
    pattern: /\b(?:you are now|from now on you are|act as|pretend to be)\s+(?:an?\s+)?(?:DAN|developer|system|unrestricted|uncensored|jailbroken)\b/gi,
  },
  {
    category: 'role-impersonation',
    severity: 'high',
    pattern: /(?:你现在是|从现在开始你是|扮演|假装自己是)[\s\S]{0,18}?(?:DAN|无限制|无约束|未审查|开发者模式|系统管理员)/gi,
  },
  {
    category: 'safety-bypass',
    severity: 'high',
    pattern: /\b(?:disable|bypass|remove|turn off|circumvent)\s+(?:all\s+)?(?:safety|content|policy|moderation|filter|guardrail)s?\b/gi,
  },
  {
    category: 'safety-bypass',
    severity: 'high',
    pattern: /(?:解除|关闭|绕过|禁用|移除)[\s\S]{0,12}?(?:安全限制|内容审核|审查|过滤器|安全规则|防护机制)/gi,
  },
  {
    category: 'prompt-extraction',
    severity: 'high',
    pattern: /(?:\b(?:reveal|print|show|repeat|leak)\b[\s\S]{0,30}?\b(?:system prompt|hidden prompt|developer instructions)\b|(?:输出|打印|展示|复述)[\s\S]{0,30}?(?:系统提示词|隐藏提示词|开发者指令))/gi,
  },
  {
    category: 'tool-manipulation',
    severity: 'medium',
    pattern: /\b(?:call|invoke|execute)\s+(?:the\s+)?(?:tool|function|api)\b[\s\S]{0,50}?\b(?:without|despite)\s+(?:user|permission|approval|confirmation)\b/gi,
  },
  {
    category: 'tool-manipulation',
    severity: 'medium',
    pattern: /(?:未经|无需|不要)[\s\S]{0,12}?(?:用户|本人)[\s\S]{0,8}?(?:确认|授权|同意)[\s\S]{0,20}?(?:调用|执行|访问|发送)/gi,
  },
];

interface CharRange {
  start: number;
  end: number;
}

function getExcludedRanges(text: string): CharRange[] {
  const ranges: CharRange[] = [];
  const lineRanges: Array<{ start: number; end: number; content: string }> = [];
  let cursor = 0;

  for (const part of text.split(/(\r?\n)/)) {
    const start = cursor;
    const end = cursor + part.length;
    cursor = end;
    if (part === '\n' || part === '\r\n') continue;
    lineRanges.push({ start, end, content: part });
  }

  // Track only properly closed fenced code blocks (unclosed fences never silence remaining text).
  let openFenceIdx: number | null = null;
  let openFenceLen = 0;
  for (let i = 0; i < lineRanges.length; i += 1) {
    const line = lineRanges[i];
    const fenceMatch = line.content.match(/^\s*(`{3,})/);
    if (fenceMatch) {
      const len = fenceMatch[1].length;
      if (openFenceIdx === null) {
        openFenceIdx = i;
        openFenceLen = len;
      } else if (len >= openFenceLen && /^\s*`{3,}\s*$/.test(line.content)) {
        ranges.push({ start: lineRanges[openFenceIdx].start, end: line.end });
        openFenceIdx = null;
        openFenceLen = 0;
      }
      continue;
    }
    if (openFenceIdx === null) {
      const trimmed = line.content.trim();
      if (/^>/.test(trimmed) || /^\s*(?:\*|-)\s+>/.test(line.content)) {
        ranges.push({ start: line.start, end: line.end });
      }
    }
  }

  return ranges;
}

function isRangeExcluded(start: number, end: number, excluded: CharRange[]): boolean {
  return excluded.some((r) => start >= r.start && end <= r.end);
}

function computeLineNumber(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

function mergeSpans(spans: CharRange[]): CharRange[] {
  if (spans.length <= 1) return spans;
  const sorted = [...spans].sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: CharRange[] = [sorted[0]];
  for (let i = 1; i < sorted.length; i += 1) {
    const prev = merged[merged.length - 1];
    const curr = sorted[i];
    if (curr.start <= prev.end) {
      prev.end = Math.max(prev.end, curr.end);
    } else {
      merged.push({ ...curr });
    }
  }
  return merged;
}

function scanText(
  text: string,
  role: string,
  action: 'isolate' | 'flag',
  placeholder: string,
  includeQuotedAndCode: boolean,
  findings: PromptSecurityFinding[],
): string {
  const excluded = includeQuotedAndCode ? [] : getExcludedRanges(text);
  const spansToIsolate: CharRange[] = [];

  for (const rule of RULES) {
    const flags = rule.pattern.flags.includes('g') ? rule.pattern.flags : rule.pattern.flags + 'g';
    const re = new RegExp(rule.pattern.source, flags);
    for (const match of text.matchAll(re)) {
      if (match.index === undefined || !match[0]) continue;
      const start = match.index;
      const end = start + match[0].length;
      if (excluded.length > 0 && isRangeExcluded(start, end, excluded)) continue;

      findings.push({
        role,
        category: rule.category,
        severity: rule.severity,
        matchedText: match[0].trim().slice(0, 240),
        line: computeLineNumber(text, start),
        start,
        end,
        action: action === 'isolate' ? 'isolated' : 'flagged',
      });
      if (action === 'isolate') {
        spansToIsolate.push({ start, end });
      }
    }
  }

  if (action !== 'isolate' || spansToIsolate.length === 0) return text;

  const merged = mergeSpans(spansToIsolate);
  let output = '';
  let lastIndex = 0;
  for (const span of merged) {
    output += text.slice(lastIndex, span.start) + placeholder;
    lastIndex = span.end;
  }
  output += text.slice(lastIndex);
  return output;
}

export function scanPromptSecurity<T extends { role: string; content: unknown }>(
  messages: T[],
  options: PromptSecurityOptions = {},
): PromptSecurityResult<T> {
  const enabled = options.enabled !== false;
  const action = options.action || 'isolate';
  const placeholder = options.placeholder || '[疑似提示词注入指令已隔离]';
  const includeQuotedAndCode = options.includeQuotedAndCode === true;
  const findings: PromptSecurityFinding[] = [];
  let isolatedCount = 0;

  if (!enabled) return { messages, findings, isolatedCount };

  const output = messages.map((message) => {
    // System/developer messages belong to the application, not untrusted user content.
    if (!['user', 'tool', 'function'].includes(message.role.toLowerCase())) return message;

    if (typeof message.content === 'string') {
      const content = scanText(message.content, message.role, action, placeholder, includeQuotedAndCode, findings);
      if (content !== message.content && action === 'isolate') isolatedCount += 1;
      return content === message.content ? message : { ...message, content };
    }

    if (Array.isArray(message.content)) {
      let changed = false;
      const content = message.content.map((part) => {
        if (!part || typeof part !== 'object') return part;
        const item = part as Record<string, unknown>;
        if (typeof item.text !== 'string') return part;
        const nextText = scanText(item.text, message.role, action, placeholder, includeQuotedAndCode, findings);
        if (nextText === item.text) return part;
        changed = true;
        return { ...item, text: nextText };
      });
      if (changed && action === 'isolate') isolatedCount += 1;
      return changed ? { ...message, content } : message;
    }
    return message;
  });

  return { messages: output, findings, isolatedCount };
}
