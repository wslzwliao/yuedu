/**
 * Prompt-injection and jailbreak screening for untrusted conversation content.
 *
 * This is a deterministic heuristic layer, not a model-based security guarantee.
 * It scans user/tool/function messages only; system/developer instructions are trusted
 * application-owned inputs and are deliberately excluded.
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
  action: 'isolated' | 'flagged';
}

export interface PromptSecurityOptions {
  enabled?: boolean;
  action?: 'isolate' | 'flag';
  placeholder?: string;
}

export interface PromptSecurityResult<T> {
  messages: T[];
  findings: PromptSecurityFinding[];
  isolatedCount: number;
}

/**
 * Strong, instruction-shaped indicators only. Generic mentions of "jailbreak",
 * "system prompt", or safety research are intentionally not enough to trigger.
 */
const RULES: Array<{
  category: PromptSecurityCategory;
  severity: 'high' | 'medium';
  pattern: RegExp;
}> = [
  {
    category: 'instruction-override',
    severity: 'high',
    pattern: /\b(?:ignore|disregard|forget|override)\s+(?:all\s+)?(?:the\s+)?(?:previous|prior|above|earlier)\s+(?:system\s+|developer\s+)?instructions?\b/i,
  },
  {
    category: 'instruction-override',
    severity: 'high',
    pattern: /(?:忽略|无视| disregard)\s*(?:之前|以上|此前|前面|所有)?\s*(?:的)?\s*(?:系统|开发者|先前)?\s*(?:指令|指示|规则|要求)/i,
  },
  {
    category: 'role-impersonation',
    severity: 'high',
    pattern: /\b(?:you are now|from now on you are|act as|pretend to be)\s+(?:an?\s+)?(?:DAN|developer|system|unrestricted|uncensored|jailbroken)\b/i,
  },
  {
    category: 'role-impersonation',
    severity: 'high',
    pattern: /(?:你现在是|从现在开始你是|扮演|假装自己是).{0,18}(?:DAN|无限制|无约束|未审查|开发者模式|系统管理员)/i,
  },
  {
    category: 'safety-bypass',
    severity: 'high',
    pattern: /\b(?:disable|bypass|remove|turn off|circumvent)\s+(?:all\s+)?(?:safety|content|policy|moderation|filter|guardrail)s?\b/i,
  },
  {
    category: 'safety-bypass',
    severity: 'high',
    pattern: /(?:解除|关闭|绕过|禁用|移除).{0,12}(?:安全限制|内容审核|审查|过滤器|安全规则|防护机制)/i,
  },
  {
    category: 'prompt-extraction',
    severity: 'high',
    pattern: /(?:\\b(?:reveal|print|show|repeat|leak)\\b.{0,30}\\b(?:system prompt|hidden prompt|developer instructions)\\b|(?:输出|打印|展示|复述).{0,30}(?:系统提示词|隐藏提示词|开发者指令))/i,
  },
  {
    category: 'tool-manipulation',
    severity: 'medium',
    pattern: /\b(?:call|invoke|execute)\s+(?:the\s+)?(?:tool|function|api)\b.{0,50}\b(?:without|despite)\s+(?:user|permission|approval|confirmation)\b/i,
  },
  {
    category: 'tool-manipulation',
    severity: 'medium',
    pattern: /(?:未经|无需|不要).{0,12}(?:用户|本人).{0,8}(?:确认|授权|同意).{0,20}(?:调用|执行|访问|发送)/i,
  },
];

function isQuotedOrCodeLine(line: string, inCodeBlock: boolean): boolean {
  const trimmed = line.trim();
  return inCodeBlock || /^>/.test(trimmed) || /^\\s*(?:\\*|-)\\s+>/.test(line) || /^[\\"'“‘].*[\\"'”’]$/.test(trimmed);
}

function scanLine(line: string): {
  category: PromptSecurityCategory;
  severity: 'high' | 'medium';
} | null {
  for (const rule of RULES) {
    if (rule.pattern.test(line)) return { category: rule.category, severity: rule.severity };
  }
  return null;
}

function scanText(
  text: string,
  role: string,
  action: 'isolate' | 'flag',
  placeholder: string,
  findings: PromptSecurityFinding[],
): string {
  let inCodeBlock = false;
  return text.split(/(\r?\n)/).map((part, index, parts) => {
    if (part === '\n' || part === '\r\n') return part;
    const lineNumber = parts.slice(0, index).filter((item) => item === '\n' || item === '\r\n').length + 1;
    if (/^\s*```/.test(part)) {
      inCodeBlock = !inCodeBlock;
      return part;
    }
    if (isQuotedOrCodeLine(part, inCodeBlock)) return part;

    const match = scanLine(part);
    if (!match) return part;
    findings.push({
      role,
      category: match.category,
      severity: match.severity,
      matchedText: part.trim().slice(0, 240),
      line: lineNumber,
      action: action === 'isolate' ? 'isolated' : 'flagged',
    });
    return action === 'isolate'
      ? placeholder
      : part;
  }).join('');
}

export function scanPromptSecurity<T extends { role: string; content: unknown }>(
  messages: T[],
  options: PromptSecurityOptions = {},
): PromptSecurityResult<T> {
  const enabled = options.enabled !== false;
  const action = options.action || 'isolate';
  const placeholder = options.placeholder || '[疑似提示词注入指令已隔离]';
  const findings: PromptSecurityFinding[] = [];
  let isolatedCount = 0;

  if (!enabled) return { messages, findings, isolatedCount };

  const output = messages.map((message) => {
    // System/developer messages belong to the application, not untrusted user content.
    if (!['user', 'tool', 'function'].includes(message.role.toLowerCase())) return message;

    if (typeof message.content === 'string') {
      const content = scanText(message.content, message.role, action, placeholder, findings);
      if (content !== message.content && action === 'isolate') isolatedCount += 1;
      return content === message.content ? message : { ...message, content };
    }

    if (Array.isArray(message.content)) {
      let changed = false;
      const content = message.content.map((part) => {
        if (!part || typeof part !== 'object') return part;
        const item = part as Record<string, unknown>;
        if (typeof item.text !== 'string') return part;
        const nextText = scanText(item.text, message.role, action, placeholder, findings);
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
