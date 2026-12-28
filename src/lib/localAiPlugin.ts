import { prepareReaderPromptMessages } from './auditFilterReaderAdapter';

export type LocalAiRuntime = 'llama.cpp' | 'ollama' | 'lm-studio' | 'openai-compatible';

export interface LocalAiSettings {
  enabled: boolean;
  runtime: LocalAiRuntime;
  baseUrl: string;
  apiKey: string;
  model: string;
  temperature: number;
  maxTokens: number;
  autoStartLocalServer?: boolean;
  managedModelPath?: string;
  managedPort?: number;
}

export interface LocalAiPromptRequest {
  selection: string;
  context?: string;
  characters?: string;
  style?: string;
  userWish?: string;
  promptMode?: 'tags' | 'natural';
}

export interface LocalAiPluginResult {
  text: string;
  model: string;
}

export interface LocalAiPlugin {
  readonly id: string;
  readonly name: string;
  testConnection(settings: LocalAiSettings): Promise<string[]>;
  generatePrompt(settings: LocalAiSettings, request: LocalAiPromptRequest): Promise<LocalAiPluginResult>;
}

export const CUSTOM_LOCAL_MODELS_KV_KEY = 'customLocalModels';

export interface LocalAiModelCatalogEntry {
  id: string;
  name: string;
  modelId?: string;
  parameters: string;
  quantization?: string;
  fileSize?: string;
  fileName?: string;
  description: string;
  downloadUrl?: string;
  repositoryUrl?: string;
  format: 'GGUF' | 'Safetensors' | 'Mixed';
  fit: 'light' | 'standard' | 'anime';
  isDefault?: boolean;
  isCustom?: boolean;
  caveat?: string;
}

export function isSafeHttpUrl(raw?: string): boolean {
  if (!raw || !raw.trim()) return false;
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function formatModelFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes >= 1024 ** 3) return `约 ${(bytes / 1024 ** 3).toFixed(2)} GB`;
  if (bytes >= 1024 ** 2) return `约 ${Math.round(bytes / 1024 ** 2)} MB`;
  return `约 ${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function parseModelMetadataFromFile(file: { name: string; size: number }): {
  name: string;
  modelId: string;
  parameters: string;
  quantization: string;
  format: 'GGUF' | 'Safetensors' | 'Mixed';
  fileSize: string;
  fileName: string;
} {
  const fileName = file.name.trim();
  const baseFileName = fileName.split(';')[0].trim() || fileName;
  const extMatch = baseFileName.match(/\.(gguf|safetensors|bin|pt|pth|onnx)$/i);
  const ext = extMatch ? extMatch[1].toLowerCase() : '';
  const format: 'GGUF' | 'Safetensors' | 'Mixed' =
    ext === 'gguf' ? 'GGUF' : ext === 'safetensors' ? 'Safetensors' : 'Mixed';
  const stem = extMatch ? baseFileName.slice(0, -extMatch[0].length) : baseFileName;

  const quantMatch = stem.match(/[-_.]((?:IQ|Q)\d(?:_[A-Z0-9]+)+|Q[2-8]_[01]|BF16|FP?16|FP?32|INT[48])$/i);
  const quantization = quantMatch ? quantMatch[1].toUpperCase() : '';
  const cleanedName = (quantMatch ? stem.slice(0, stem.length - quantMatch[0].length) : stem)
    .replace(/[-_]+$/, '')
    .trim() || stem;

  const paramMatch = cleanedName.match(/(\d+(?:\.\d+)?)\s*[Bb]\b/);
  const parameters = paramMatch ? `${paramMatch[1]}B` : '';

  return {
    name: cleanedName,
    modelId: cleanedName,
    parameters,
    quantization,
    format,
    fileSize: formatModelFileSize(file.size),
    fileName,
  };
}

export const LOCAL_AI_MODEL_CATALOG: LocalAiModelCatalogEntry[] = [
  {
    id: 'minicpm5-1b-q4_k_m',
    name: 'MiniCPM5-1B',
    parameters: '1B',
    quantization: 'Q4_K_M',
    fileSize: '约 656 MB',
    description: '轻量默认模型，适合快速处理。',
    downloadUrl: 'https://huggingface.co/openbmb/MiniCPM5-1B-GGUF/resolve/main/MiniCPM5-1B-Q4_K_M.gguf',
    repositoryUrl: 'https://huggingface.co/openbmb/MiniCPM5-1B-GGUF',
    format: 'GGUF',
    fit: 'light',
    isDefault: true,
    caveat: '下载后请加载到 llama.cpp、Ollama 或 LM Studio，再通过 OpenAI 兼容本地接口接入。',
  },
  {
    id: 'qwen3-4b-q5_k_m',
    name: 'Qwen3-4B',
    parameters: '4B',
    quantization: 'Q5_K_M',
    fileSize: '约 2.69 GB',
    description: '高质量模型，适合性能较好的电脑。',
    downloadUrl: 'https://huggingface.co/Qwen/Qwen3-4B-GGUF/resolve/main/Qwen3-4B-Q5_K_M.gguf',
    repositoryUrl: 'https://huggingface.co/Qwen/Qwen3-4B-GGUF',
    format: 'GGUF',
    fit: 'standard',
    caveat: '体积较大，建议具备较充足内存或显存的电脑使用；通过 OpenAI 兼容本地接口接入。',
  },
];

export const DEFAULT_LOCAL_AI_SETTINGS: LocalAiSettings = {
  enabled: false,
  runtime: 'llama.cpp',
  baseUrl: 'http://127.0.0.1:8080/v1',
  apiKey: '',
  model: 'MiniCPM5-1B',
  temperature: 0.35,
  maxTokens: 900,
};

function endpoint(baseUrl: string, suffix: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, '');
  if (!clean) throw new Error('请先填写本地模型服务地址');
  if (/\/(chat\/completions|models)$/i.test(clean)) {
    return clean.replace(/\/(chat\/completions|models)$/i, `/${suffix}`);
  }
  return `${clean}/${suffix}`;
}

async function requestJson(url: string, settings: LocalAiSettings, body?: unknown): Promise<Record<string, unknown>> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (settings.apiKey.trim()) headers.Authorization = `Bearer ${settings.apiKey.trim()}`;
  const response = await fetch(url, {
    method: body === undefined ? 'GET' : 'POST',
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const raw = await response.text();
  let data: Record<string, unknown> = {};
  try {
    data = raw ? JSON.parse(raw) as Record<string, unknown> : {};
  } catch {
    throw new Error(`本地模型服务返回了无法解析的响应（HTTP ${response.status}）`);
  }
  if (!response.ok) {
    const error = data.error;
    const message = error && typeof error === 'object' && 'message' in error
      ? String((error as { message: unknown }).message)
      : typeof error === 'string' ? error : `HTTP ${response.status}`;
    throw new Error(message);
  }
  return data;
}

function isNetworkFetchError(err: unknown): boolean {
  return err instanceof TypeError && /failed to fetch|networkerror|load failed/i.test(err.message);
}

function describeLocalConnectionError(baseUrl: string, detail?: string): string {
  const cleanUrl = baseUrl.trim() || 'http://127.0.0.1:8080/v1';
  const isHttpsPage = typeof window !== 'undefined' && window.location.protocol === 'https:';
  if (isHttpsPage && /^http:\/\//i.test(cleanUrl)) {
    return `当前是 HTTPS 页面，浏览器会拦截对本地 HTTP 服务（${cleanUrl}）的直连请求。请在本地地址（如 http://127.0.0.1:3080）打开阅读页面后再使用本地模型。`;
  }
  const suffix = detail && !/failed to fetch/i.test(detail) ? `（${detail}）` : '';
  return `无法连接本地模型服务（${cleanUrl}）${suffix}：请确认 llama-server 已启动、端口一致且未被后台杀掉。`;
}

async function requestProxyJson(path: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const raw = await response.text();
  let data: Record<string, unknown> = {};
  try {
    data = raw ? JSON.parse(raw) as Record<string, unknown> : {};
  } catch {
    throw new Error(`本地代理返回了无法解析的响应（HTTP ${response.status}）`);
  }
  if (!response.ok) {
    const message = typeof data.error === 'string' && data.error.trim()
      ? data.error.trim()
      : `HTTP ${response.status}`;
    throw new Error(message);
  }
  return data;
}

export const localAiPlugin: LocalAiPlugin = {
  id: 'yuedu.local-openai-compatible',
  name: 'yuedu 本地模型接口',
  async testConnection(settings) {
    let data: Record<string, unknown>;
    try {
      data = await requestJson(endpoint(settings.baseUrl, 'models'), settings);
    } catch (err) {
      if (!isNetworkFetchError(err)) throw err;
      try {
        const proxyData = await requestProxyJson('/api/proxy/openai-models', {
          baseUrl: settings.baseUrl,
          apiKey: settings.apiKey,
          protocol: 'openai',
        });
        return Array.isArray(proxyData.models)
          ? proxyData.models.map((item) => String(item)).filter(Boolean)
          : [];
      } catch (proxyErr) {
        const proxyMsg = proxyErr instanceof Error ? proxyErr.message : '';
        throw new Error(describeLocalConnectionError(settings.baseUrl, proxyMsg));
      }
    }
    const rows = Array.isArray(data.data) ? data.data : Array.isArray(data.models) ? data.models : [];
    return rows.map((row) => {
      if (typeof row === 'string') return row;
      if (row && typeof row === 'object' && 'id' in row) return String((row as { id: unknown }).id);
      if (row && typeof row === 'object' && 'name' in row) return String((row as { name: unknown }).name);
      return '';
    }).filter(Boolean);
  },
  async generatePrompt(settings, request) {
    if (!settings.model.trim()) throw new Error('请先填写或选择本地模型名称');
    const system = [
      '你是小说场景到绘图提示词的转换器。',
      '只根据【目标正文】确定当前画面；上下文只用于确认人物身份和连续性，角色资料只补充固定外貌。',
      '不得把上下文中其他时间发生的动作、服饰或环境拼接到当前画面；不得编造正文没有依据的可见事实。',
      '提取画面主体、人物数量、动作、表情、服饰、环境、光线和镜头构图。',
      '输出简洁、具体、适合图像生成模型的英文正向提示词，不输出质量词、负面提示词或解释。',
      request.promptMode === 'tags' ? '优先使用清晰的英文标签与短语。' : '使用自然流畅、连贯的英文画面描述。',
    ].join('\n');
    const user = [
      request.style ? `【画风】\n${request.style}` : '',
      request.characters ? `【角色固定资料】\n${request.characters}` : '',
      request.context ? `【前后文（仅供身份和连续性参考）】\n${request.context}` : '',
      `【目标正文】\n${request.selection}`,
      request.userWish ? `【额外画面要求】\n${request.userWish}` : '',
      '请只输出最终英文正向提示词。',
    ].filter(Boolean).join('\n\n');
    const filtered = prepareReaderPromptMessages([
      { role: 'system', content: system },
      { role: 'user', content: user },
    ]);
    try {
      if (filtered.stats.changedMessages > 0) {
        console.info('[audit-filter]', filtered.summary);
      }
      let content: unknown;
      try {
        const data = await requestJson(endpoint(settings.baseUrl, 'chat/completions'), settings, {
          model: settings.model,
          temperature: settings.temperature,
          max_tokens: settings.maxTokens,
          messages: filtered.messages,
        });
        const choices = Array.isArray(data.choices) ? data.choices : [];
        const first = choices[0] as { message?: { content?: unknown } } | undefined;
        content = first?.message?.content;
      } catch (err) {
        if (!isNetworkFetchError(err)) throw err;
        try {
          const proxyData = await requestProxyJson('/api/proxy/openai', {
            baseUrl: settings.baseUrl,
            apiKey: settings.apiKey,
            protocol: 'openai',
            model: settings.model,
            temperature: settings.temperature,
            maxTokens: settings.maxTokens,
            messages: filtered.messages,
          });
          content = proxyData.content;
        } catch (proxyErr) {
          const proxyMsg = proxyErr instanceof Error ? proxyErr.message : '';
          throw new Error(describeLocalConnectionError(settings.baseUrl, proxyMsg));
        }
      }
      if (typeof content !== 'string' || !content.trim()) throw new Error('本地模型没有返回提示词');
      return { text: filtered.restoreText(content.trim()), model: settings.model };
    } finally {
      filtered.dispose();
    }
  },
};
