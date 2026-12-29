export interface TwintailProcessResult {
  ok?: boolean;
  messages?: Array<Record<string, unknown>>;
  content?: string;
  toolCalls?: unknown[];
  changed?: boolean;
  changes?: string[];
}
const pluginBaseUrl = (process.env.TWINTAIL_PLUGIN_URL || "http://127.0.0.1:4318").replace(/\/+$/, "");
const pluginToken = (process.env.TWINTAIL_TOKEN || "").trim();
let unavailableUntil = 0;

async function callPlugin(path: string, body?: unknown): Promise<Record<string, unknown> | null> {
  if (Date.now() < unavailableUntil) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 450);
  try {
    const response = await fetch(pluginBaseUrl + path, {
      method: body === undefined ? "GET" : "POST",
      headers: { ...(body === undefined ? {} : { "Content-Type":"application/json" }), ...(pluginToken ? { Authorization:`Bearer ${pluginToken}` } : {}) },
      ...(body === undefined ? {} : { body:JSON.stringify(body) }),
      signal: controller.signal,
    });
    if (!response.ok) { unavailableUntil = Date.now() + 10000; return null; }
    unavailableUntil = 0;
    return await response.json() as Record<string, unknown>;
  } catch {
    unavailableUntil = Date.now() + 10000;
    return null;
  } finally {
    clearTimeout(timer);
  }
}
export async function twintailBeforeRequest(messages: Array<Record<string, unknown>>): Promise<Array<Record<string, unknown>>> {
  const result = await callPlugin("/api/v1/process", { stage:"before-request", messages });
  return result?.ok === true && Array.isArray(result.messages) ? result.messages as Array<Record<string, unknown>> : messages;
}
export async function twintailAfterResponse(input: { content: string; finishReason?: string; toolCalls?: unknown[] }): Promise<{ content:string; toolCalls:unknown[] }> {
  const result = await callPlugin("/api/v1/process", { stage:"after-response", ...input });
  return {
    content: result?.ok === true && typeof result.content === "string" ? result.content : input.content,
    toolCalls: result?.ok === true && Array.isArray(result.toolCalls) ? result.toolCalls : (input.toolCalls ?? []),
  };
}
export async function getTwintailStatus(): Promise<Record<string, unknown> | null> {
  return callPlugin("/api/v1/health");
}
