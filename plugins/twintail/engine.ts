export interface TwintailConfig {
  enabled: boolean;
  cleanInternalTails: boolean;
  recoverTruncatedJson: boolean;
  maxInputMessages: number;
  requestTimeoutMs: number;
}
export const DEFAULT_TWINTAIL_CONFIG: TwintailConfig = {
  enabled: true,
  cleanInternalTails: true,
  recoverTruncatedJson: true,
  maxInputMessages: 160,
  requestTimeoutMs: 8000,
};
export interface PluginMessage {
  role: string;
  content: unknown;
  [key: string]: unknown;
}
export interface ProcessInput {
  stage: "before-request" | "after-response";
  requestId?: string;
  messages?: PluginMessage[];
  content?: string;
  finishReason?: string;
  toolCalls?: unknown[];
}
export interface ProcessOutput {
  ok: true;
  stage: ProcessInput["stage"];
  messages?: PluginMessage[];
  content?: string;
  toolCalls?: unknown[];
  changed: boolean;
  changes: string[];
}
function closeJson(input: string): string {
  const text = input.trim();
  if (!text || (!text.startsWith("{") && !text.startsWith("["))) return input;
  const stack: string[] = [];
  let quoted = false;
  let escaped = false;
  for (const char of text) {
    if (quoted) {
      if (escaped) escaped = false;
      else if (char === "\\\\") escaped = true;
      else if (char === '"') quoted = false;
      continue;
    }
    if (char === '"') quoted = true;
    else if (char === "{") stack.push("}");
    else if (char === "[") stack.push("]");
    else if (char === "}" || char === "]") {
      if (stack[stack.length - 1] !== char) return input;
      stack.pop();
    }
  }
  if (!quoted && stack.length === 0) return input;
  let candidate = text;
  if (quoted) candidate += '"';
  candidate = candidate.replace(/,\\s*$/, "") + stack.reverse().join("");
  try { JSON.parse(candidate); return candidate; } catch { return input; }
}
export function processWithTwintail(input: ProcessInput, config: TwintailConfig): ProcessOutput {
  if (input.stage === "before-request") {
    const messages = Array.isArray(input.messages) ? input.messages.slice(-config.maxInputMessages) : [];
    return { ok:true, stage:input.stage, messages, changed:messages.length !== (input.messages?.length ?? 0),
      changes:messages.length !== (input.messages?.length ?? 0) ? ["message-window-limited"] : [] };
  }
  let content = typeof input.content === "string" ? input.content : "";
  const changes: string[] = [];
  if (config.cleanInternalTails) {
    const cleaned = content
      .replace(/\\n?\\s*<\\/?(?:tw-postscript|xxs-npc-memo|hallucinated-update-variables)[^>]*>[\\s\\S]*$/i, "")
      .replace(/\\n?\\s*\\[\\[(?:START|END)_(?:TW_POSTSCRIPT|NPC_MEMO)\\]\\][\\s\\S]*$/i, "")
      .trim();
    if (cleaned !== content) { content = cleaned; changes.push("internal-tail-cleaned"); }
  }
  if (config.recoverTruncatedJson) {
    const recovered = closeJson(content);
    if (recovered !== content) { content = recovered; changes.push("truncated-json-recovered"); }
  }
  return { ok:true, stage:input.stage, content, toolCalls:input.toolCalls ?? [], changed:changes.length>0, changes };
}
