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

export interface LocalAiModelCatalogEntry {
  id: string;
  name: string;
  parameters: string;
  description: string;
  repositoryUrl: string;
  format: 'GGUF' | 'Safetensors' | 'Mixed';
  fit: 'light' | 'standard' | 'anime';
  caveat?: string;
}

export const LOCAL_AI_MODEL_CATALOG: LocalAiModelCatalogEntry[] = [
  {
    id: 'prompt-refine-minicpm5-1b',
    name: 'Prompt-Refine MiniCPM5 1B',
    parameters: '约 1B',
    description: '针对中文/英文简短描述扩写为英文生图提示词；目前仓库提供 Safetensors。',
    repositoryUrl: 'https://huggingface.co/EphemeralYou/Prompt-Refine-MiniCPM5-1B',
    format: 'Safetensors',
    fit: 'light',
    caveat: '不是 GGUF；需要支持 Transformers 的运行后端，尚未确认 llama.cpp 兼容性。',
  },
  {
    id: 'prompt-fungineer-v2',
    name: 'Prompt Fungineer v2',
    parameters: '0.6B',
    description: '轻量提示词扩写模型，训练目标偏向英文短描述扩写，不是中文小说理解模型。',
    repositoryUrl: 'https://huggingface.co/treadon/prompt-fungineer-v2',
    format: 'Safetensors',
    fit: 'light',
    caveat: '模型卡以英文短描述为主要输入；适合做提示词扩写对照测试。',
  },
  {
    id: 'zako-pe',
    name: 'ZAKO Prompt Expander',
    parameters: '约 2.5B',
    description: '基于 MiniCPM5 的动漫提示词扩写模型，适合二次元画面描述。',
    repositoryUrl: 'https://huggingface.co/Johnny-Z/zako-pe',
    format: 'GGUF',
    fit: 'anime',
    caveat: '训练数据偏 Danbooru 动漫标签，复杂小说情节理解能力需要实测。',
  },
  {
    id: 'qwen3-1.7b-gguf',
    name: 'Qwen3 1.7B GGUF',
    parameters: '1.7B',
    description: '通用中文/多语言指令模型，不是专门的生图提示词微调模型，可作为场景提取基线。',
    repositoryUrl: 'https://huggingface.co/ggml-org/Qwen3-1.7B-GGUF',
    format: 'GGUF',
    fit: 'standard',
    caveat: '建议从 Q4_K_M 量化版本开始；需在插件提示词模板中约束输出。',
  },
  {
    id: 'qwen3-4b-gguf',
    name: 'Qwen3 4B GGUF',
    parameters: '4B',
    description: '通用中文指令模型，较 1.7B 有更充足的场景理解能力，可作为标准档本地基座。',
    repositoryUrl: 'https://huggingface.co/ggml-org/Qwen3-4B-GGUF',
    format: 'GGUF',
    fit: 'standard',
    caveat: '不是绘图提示词专用微调模型；Q4_K_M 文件约 2.5GB。',
  },
  {
    id: 'qwen25-3b-instruct-gguf',
    name: 'Qwen2.5 3B Instruct GGUF',
    parameters: '3B',
    description: '成熟的中文指令模型，可作为低资源场景提取与提示词模板测试基线。',
    repositoryUrl: 'https://huggingface.co/Qwen/Qwen2.5-3B-Instruct-GGUF',
    format: 'GGUF',
    fit: 'standard',
    caveat: '通用指令模型而非绘图专用微调；Q4_K_M 文件约 2.1GB。',
  },
  {
    id: 'minicpm5-1b-gguf',
    name: 'MiniCPM5 1B GGUF',
    parameters: '1B',
    description: '面向本地部署的通用中文小模型，可作为轻量场景理解基座。',
    repositoryUrl: 'https://huggingface.co/FenomAI/MiniCPM5-1B-GGUF',
    format: 'GGUF',
    fit: 'light',
    caveat: '这是基础模型量化仓库，不是绘图提示词专用微调版本。',
  },
];

export const DEFAULT_LOCAL_AI_SETTINGS: LocalAiSettings = {
  enabled: false,
  runtime: 'llama.cpp',
  baseUrl: 'http://127.0.0.1:8080/v1',
  apiKey: '',
  model: '',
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

export const localAiPlugin: LocalAiPlugin = {
  id: 'yuedu.local-openai-compatible',
  name: 'yuedu 本地模型接口',
  async testConnection(settings) {
    const data = await requestJson(endpoint(settings.baseUrl, 'models'), settings);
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
      const data = await requestJson(endpoint(settings.baseUrl, 'chat/completions'), settings, {
        model: settings.model,
        temperature: settings.temperature,
        max_tokens: settings.maxTokens,
        messages: filtered.messages,
      });
      const choices = Array.isArray(data.choices) ? data.choices : [];
      const first = choices[0] as { message?: { content?: unknown } } | undefined;
      const content = first?.message?.content;
      if (typeof content !== 'string' || !content.trim()) throw new Error('本地模型没有返回提示词');
      return { text: filtered.restoreText(content.trim()), model: settings.model };
    } finally {
      filtered.dispose();
    }
  },
};
