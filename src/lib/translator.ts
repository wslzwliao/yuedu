import type { OpenAiConfig } from '../types';
import { fetchAiWithRotation } from './aiEndpointRouter';
import { loadKV } from './db';
import { extractTagHintsFromText } from './visualSceneLexicon';

export type TranslatorBackend = 'auto' | 'free-web' | 'offline-dict' | 'libretranslate' | 'cloud' | 'custom';

export interface TranslatorSettings {
  backend: TranslatorBackend;
  autoTranslate: boolean;
  libreTranslateUrl: string;
  libreTranslateApiKey: string;
  customBaseUrl: string;
  customApiKey: string;
  customModel: string;
  customProtocol: NonNullable<OpenAiConfig['protocol']>;
}

export const TRANSLATOR_SETTINGS_KV_KEY = 'translatorSettings';

export const DEFAULT_TRANSLATOR_SETTINGS: TranslatorSettings = {
  backend: 'auto',
  autoTranslate: true,
  libreTranslateUrl: 'http://127.0.0.1:5000/translate',
  libreTranslateApiKey: '',
  customBaseUrl: '',
  customApiKey: '',
  customModel: '',
  customProtocol: 'openai',
};

const OFFLINE_ZH_EN_PAIRS: Array<[string, string]> = [
  ['特写', 'close-up'],
  ['半身像', 'upper body'],
  ['半身', 'upper body'],
  ['全身', 'full body'],
  ['远景', 'wide shot'],
  ['全景', 'wide shot'],
  ['俯视', 'from above'],
  ['仰视', 'from below'],
  ['背面', 'from behind'],
  ['侧面', 'profile'],
  ['背影', 'from behind'],
  ['逆光', 'backlighting'],
  ['柔光', 'soft lighting'],
  ['月光', 'moonlight'],
  ['阳光', 'sunlight'],
  ['黄昏', 'sunset'],
  ['傍晚', 'dusk'],
  ['清晨', 'morning light'],
  ['夜晚', 'night'],
  ['夜景', 'night scene'],
  ['微风', 'breeze'],
  ['长发', 'long hair'],
  ['短发', 'short hair'],
  ['黑发', 'black hair'],
  ['白发', 'white hair'],
  ['银发', 'silver hair'],
  ['金发', 'blonde hair'],
  ['蓝瞳', 'blue eyes'],
  ['红瞳', 'red eyes'],
  ['黑瞳', 'black eyes'],
  ['微笑', 'smile'],
  ['浅笑', 'gentle smile'],
  ['冷笑', 'smirk'],
  ['害羞', 'blush'],
  ['脸红', 'blush'],
  ['哭泣', 'crying'],
  ['泪眼', 'teary eyes'],
  ['低头', 'looking down'],
  ['抬头', 'looking up'],
  ['回头', 'looking back'],
  ['看向镜头', 'looking at viewer'],
  ['古风', 'traditional chinese style'],
  ['汉服', 'hanfu'],
  ['长裙', 'long dress'],
  ['白裙', 'white dress'],
  ['黑裙', 'black dress'],
  ['红裙', 'red dress'],
  ['制服', 'uniform'],
  ['衬衫', 'shirt'],
  ['大衣', 'coat'],
  ['披风', 'cape'],
  ['室内', 'indoors'],
  ['室外', 'outdoors'],
  ['窗边', 'by window'],
  ['房间', 'room'],
  ['卧室', 'bedroom'],
  ['街头', 'street'],
  ['森林', 'forest'],
  ['庭院', 'courtyard'],
  ['宫殿', 'palace'],
  ['花瓣', 'flower petals'],
  ['樱花', 'cherry blossoms'],
  ['下雨', 'rain'],
  ['雨夜', 'rainy night'],
  ['飘雪', 'snowing'],
  ['水墨', 'ink wash'],
  ['插画', 'illustration'],
  ['高质量', 'high quality'],
  ['细节丰富', 'detailed'],
  ['模糊', 'blurry'],
  ['低质量', 'low quality'],
  ['水印', 'watermark'],
  ['文字', 'text'],
  ['多余手指', 'extra fingers'],
  ['畸形', 'deformed'],
  ['坏手', 'bad hands'],
  ['坏脸', 'bad face'],
  ['女孩', '1girl'],
  ['少女', '1girl'],
  ['女子', '1girl'],
  ['男孩', '1boy'],
  ['少年', '1boy'],
  ['男子', '1boy'],
  ['双人', '2people'],
  ['坐着', 'sitting'],
  ['站着', 'standing'],
  ['躺着', 'lying'],
  ['奔跑', 'running'],
  ['拥抱', 'hug'],
  ['牵手', 'holding hands'],
  ['灯笼', 'lantern'],
  ['烛光', 'candlelight'],
  ['霓虹', 'neon lights'],
];

const EN_ZH_MAP: Array<[string, string]> = OFFLINE_ZH_EN_PAIRS
  .map(([zh, en]) => [en.toLowerCase(), zh] as [string, string])
  .sort((a, b) => b[0].length - a[0].length);

export function hasChineseChars(text: string): boolean {
  return /[\u4e00-\u9fff]/.test(text);
}

export function normalizeLibreTranslateUrl(raw: string): string {
  const clean = raw.trim().replace(/\/+$/, '');
  if (!clean) return '';
  if (/\/translate$/i.test(clean)) return clean;
  return `${clean}/translate`;
}

function isNetworkFetchError(err: unknown): boolean {
  return err instanceof TypeError && /failed to fetch|networkerror|load failed/i.test(err.message);
}

export function translateWithOfflineDict(text: string, target: 'zh' | 'en'): string {
  const clean = text.trim();
  if (!clean) return '';

  if (target === 'en') {
    const hints = extractTagHintsFromText(clean, 24);
    const matched: string[] = [...hints];
    const seen = new Set(matched.map((item) => item.toLowerCase()));
    for (const [zh, en] of OFFLINE_ZH_EN_PAIRS) {
      if (clean.includes(zh) && !seen.has(en.toLowerCase())) {
        seen.add(en.toLowerCase());
        matched.push(en);
      }
    }
    const existingEn = clean
      .split(/[,，;；\n]+/)
      .map((s) => s.trim())
      .filter((s) => s && !hasChineseChars(s));
    const merged: string[] = [];
    for (const token of [...existingEn, ...matched]) {
      const k = token.toLowerCase();
      if (merged.some((m) => m.toLowerCase() === k)) continue;
      merged.push(token);
    }
    return merged.join(', ');
  }

  return clean
    .split(/[,，\n]+/)
    .map((raw) => {
      const part = raw.trim();
      if (!part) return '';
      if (hasChineseChars(part)) return part;
      const lower = part.toLowerCase().replace(/_/g, ' ');
      const exact = EN_ZH_MAP.find(([en]) => en === lower);
      if (exact) return exact[1];
      let replaced = part;
      for (const [en, zh] of EN_ZH_MAP) {
        if (en.length >= 4 && lower.includes(en)) {
          replaced = replaced.replace(new RegExp(en.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'), zh);
        }
      }
      return replaced;
    })
    .filter(Boolean)
    .join(', ');
}

async function callFreeWebTranslate(
  text: string,
  source: 'zh' | 'en' | 'auto',
  target: 'zh' | 'en'
): Promise<string> {
  const res = await fetch('/api/proxy/translate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      mode: 'free-web',
      text,
      source,
      target,
    }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    translatedText?: string;
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || `免模型在线翻译失败（HTTP ${res.status}）`);
  }
  const translated = typeof data.translatedText === 'string' ? data.translatedText.trim() : '';
  if (!translated) throw new Error('免模型在线翻译未返回有效结果');
  return translated;
}

async function callLibreTranslate(
  text: string,
  source: 'zh' | 'en' | 'auto',
  target: 'zh' | 'en',
  settings: TranslatorSettings
): Promise<string> {
  const url = normalizeLibreTranslateUrl(settings.libreTranslateUrl);
  if (!url) throw new Error('请先填写翻译服务地址（例如 http://127.0.0.1:5000/translate）');
  const payload: Record<string, unknown> = {
    q: text,
    source,
    target,
    format: 'text',
    ...(settings.libreTranslateApiKey.trim()
      ? { api_key: settings.libreTranslateApiKey.trim() }
      : {}),
  };

  let rawText = '';
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = (await res.json().catch(() => ({}))) as { translatedText?: string; error?: string };
    if (!res.ok) {
      throw new Error(data.error || `翻译服务返回错误（HTTP ${res.status}）`);
    }
    rawText = typeof data.translatedText === 'string' ? data.translatedText.trim() : '';
  } catch (err) {
    if (!isNetworkFetchError(err)) throw err;
    const proxyRes = await fetch('/api/proxy/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'libretranslate',
        endpointUrl: url,
        apiKey: settings.libreTranslateApiKey.trim(),
        text,
        source,
        target,
      }),
    });
    const proxyData = (await proxyRes.json().catch(() => ({}))) as {
      translatedText?: string;
      error?: string;
    };
    if (!proxyRes.ok) {
      throw new Error(proxyData.error || `连接本地翻译服务失败（HTTP ${proxyRes.status}）`);
    }
    rawText = typeof proxyData.translatedText === 'string' ? proxyData.translatedText.trim() : '';
  }

  if (!rawText) throw new Error('翻译服务未返回有效结果');
  return rawText;
}

async function callOpenAiCompatibleTranslate(
  text: string,
  target: 'zh' | 'en',
  config: {
    baseUrl: string;
    apiKey: string;
    model: string;
    protocol?: string;
    maxTokens?: number;
  },
  rotationConfig?: OpenAiConfig
): Promise<string> {
  if (!config.baseUrl.trim() || !config.model.trim()) {
    throw new Error('请先在配置中填写云端 AI 接口 Base URL 与模型名称');
  }
  const system =
    target === 'en'
      ? 'You are a concise translator for image-generation prompts. Translate the input Chinese description or tags into clear English prompt phrases/tags separated by commas when appropriate. Preserve existing English tags unchanged. Output ONLY the translated text without explanations or quotes.'
      : '你是简洁精准的绘图提示词翻译器。请将输入的英文绘图提示词或 Danbooru 标签翻译成自然、易读的简体中文（保持逗号分隔结构，方便对照修改）。只输出译文，不要附加解释或引号。';

  const messages = [
    { role: 'system', content: system },
    { role: 'user', content: text },
  ];
  const maxTokens = Math.max(400, Math.min(config.maxTokens || 1200, 2000));


  const { response: res } = await fetchAiWithRotation(
    rotationConfig || ({
      protocol: (config.protocol || 'openai') as OpenAiConfig['protocol'],
      baseUrl: config.baseUrl,
      apiKey: config.apiKey,
      model: config.model,
      temperature: 0.2,
      maxTokens,
      contextBefore: 0,
      contextAfter: 0,
      promptMode: 'tags',
      customStripTags: '',
      reasoningEffort: '',
      jsonMode: false,
    } as OpenAiConfig),
    (endpoint) => ({
      baseUrl: endpoint.baseUrl,
      protocol: endpoint.protocol,
      apiKey: endpoint.apiKey,
      model: endpoint.model,
      messages,
      temperature: 0.2,
      maxTokens,
      reasoningEffort: '',
      jsonMode: false,
    }),
    '提示词翻译'
  );
  const data = (await res.json().catch(() => ({}))) as { content?: string; error?: string };
  if (!res.ok) {
    throw new Error(data.error || `翻译请求失败（HTTP ${res.status}）`);
  }
  const content = (data.content || '').trim();
  if (!content) throw new Error('翻译接口返回为空');
  return content;
}

export async function loadTranslatorSettings(): Promise<TranslatorSettings> {
  const saved = await loadKV<Partial<TranslatorSettings>>(TRANSLATOR_SETTINGS_KV_KEY);
  const allowed = new Set<TranslatorBackend>(['auto', 'free-web', 'offline-dict', 'libretranslate', 'cloud', 'custom']);
  const backend = allowed.has(saved?.backend as TranslatorBackend) ? saved!.backend as TranslatorBackend : DEFAULT_TRANSLATOR_SETTINGS.backend;
  return { ...DEFAULT_TRANSLATOR_SETTINGS, ...(saved || {}), backend, autoTranslate: saved?.autoTranslate !== false };
}

export async function translatePromptText(
  text: string,
  target: 'zh' | 'en',
  openaiConfig?: OpenAiConfig | null
): Promise<{ text: string; backend: TranslatorBackend }> {
  const clean = text.trim();
  if (!clean) throw new Error('待翻译内容为空');

  const settings = await loadTranslatorSettings();

  if (settings.backend === 'offline-dict') {
    const out = translateWithOfflineDict(clean, target);
    if (!out || out === clean) throw new Error('离线词典未匹配到可替换词条，无法完成完整翻译');
    return { text: out, backend: 'offline-dict' };
  }

  const source = target === 'en' ? 'zh' : 'en';
  const attempts: Array<{ backend: TranslatorBackend; run: () => Promise<string> }> = [];

  if (settings.backend === 'custom') {
    if (settings.customBaseUrl.trim() && settings.customModel.trim()) {
      attempts.push({ backend: 'custom', run: () => callOpenAiCompatibleTranslate(clean, target, {
        baseUrl: settings.customBaseUrl, apiKey: settings.customApiKey, model: settings.customModel,
        protocol: settings.customProtocol, maxTokens: 1200,
      }) });
    }
  } else if (settings.backend === 'libretranslate') {
    attempts.push({ backend: 'libretranslate', run: () => callLibreTranslate(clean, source, target, settings) });
  } else if (settings.backend === 'cloud') {
    if (openaiConfig?.baseUrl.trim() && openaiConfig.model.trim()) {
      attempts.push({ backend: 'cloud', run: () => callOpenAiCompatibleTranslate(clean, target, {
        baseUrl: openaiConfig.baseUrl, apiKey: openaiConfig.apiKey, model: openaiConfig.model,
        protocol: openaiConfig.protocol || 'openai', maxTokens: openaiConfig.maxTokens,
      }, openaiConfig) });
    }
  } else {
    attempts.push({ backend: 'free-web', run: () => callFreeWebTranslate(clean, source, target) });
  }

  if (settings.backend !== 'libretranslate' && settings.libreTranslateUrl.trim()) {
    attempts.push({ backend: 'libretranslate', run: () => callLibreTranslate(clean, source, target, settings) });
  }
  if (settings.backend !== 'custom' && settings.customBaseUrl.trim() && settings.customModel.trim()) {
    attempts.push({ backend: 'custom', run: () => callOpenAiCompatibleTranslate(clean, target, {
      baseUrl: settings.customBaseUrl, apiKey: settings.customApiKey, model: settings.customModel,
      protocol: settings.customProtocol, maxTokens: 1200,
    }) });
  }
  if (settings.backend !== 'cloud' && openaiConfig?.baseUrl.trim() && openaiConfig.model.trim()) {
    attempts.push({ backend: 'cloud', run: () => callOpenAiCompatibleTranslate(clean, target, {
      baseUrl: openaiConfig.baseUrl, apiKey: openaiConfig.apiKey, model: openaiConfig.model,
      protocol: openaiConfig.protocol || 'openai', maxTokens: openaiConfig.maxTokens,
    }, openaiConfig) });
  }

  const errors: string[] = [];
  for (const attempt of attempts) {
    try {
      const translated = (await attempt.run()).trim();
      if (!translated || translated === clean) throw new Error('返回空译文或未发生翻译');
      if (target === 'zh' && !hasChineseChars(translated)) throw new Error('返回内容不是中文');
      if (target === 'en' && hasChineseChars(translated)) throw new Error('返回内容仍包含中文，疑似翻译不完整');
      return { text: translated, backend: attempt.backend };
    } catch (error) {
      errors.push(`${attempt.backend}: ${error instanceof Error ? error.message : '请求失败'}`);
    }
  }

  const offline = translateWithOfflineDict(clean, target);
  if (offline && offline !== clean) return { text: offline, backend: 'offline-dict' };
  throw new Error(`所有翻译引擎均失败：${errors.join('；') || '未配置可用引擎'}`);
}

/**
 * Automatically translates only the Chinese segments inside a prompt to English,
 * preserving existing English tags, LoRA weights, artist tags, and quality suffixes.
 * Never throws: returns the original prompt if translation is unavailable.
 */
export async function autoTranslateChineseSegmentsToEnglish(
  prompt: string,
  openaiConfig?: OpenAiConfig | null
): Promise<string> {
  if (!hasChineseChars(prompt)) return prompt;
  const settings = await loadTranslatorSettings();
  if (!settings.autoTranslate) return prompt;

  const parts = prompt.split(/([,\n]+)/);
  const zhIndices: number[] = [];
  const zhValues: string[] = [];
  for (let i = 0; i < parts.length; i += 2) {
    const segment = parts[i].trim();
    if (segment && hasChineseChars(segment)) {
      zhIndices.push(i);
      zhValues.push(segment);
    }
  }
  if (zhValues.length === 0) return prompt;

  try {
    const joined = zhValues.join('\n');
    const result = await translatePromptText(joined, 'en', openaiConfig);
    const lines = result.text.split(/\n+/).map((s) => s.trim());
    if (lines.length === zhValues.length) {
      for (let k = 0; k < zhIndices.length; k += 1) {
        if (lines[k]) parts[zhIndices[k]] = lines[k];
      }
      return parts.join('').replace(/\s*,\s*,+/g, ', ').trim();
    }
    // Single combined replacement when free web collapses newlines
    const singleTranslated = result.text.replace(/\s*\n+\s*/g, ', ').trim();
    if (singleTranslated) {
      const keptEnglish = parts
        .filter((seg, idx) => idx % 2 === 0 && seg.trim() && !hasChineseChars(seg))
        .map((seg) => seg.trim());
      return [...keptEnglish, singleTranslated].join(', ');
    }
  } catch {
    const offline = translateWithOfflineDict(zhValues.join(', '), 'en');
    if (offline) {
      const keptEnglish = parts
        .filter((seg, idx) => idx % 2 === 0 && seg.trim() && !hasChineseChars(seg))
        .map((seg) => seg.trim());
      return [...keptEnglish, offline].join(', ');
    }
  }
  return prompt;
}

/**
 * Translates Chinese segments of a freshly generated direct-raw prompt into English
 * before inserting it into the prompt box. Preserves existing English tags verbatim.
 */
export async function translateRawTextForPrompt(
  rawPrompt: string,
  openaiConfig?: OpenAiConfig | null
): Promise<{ text: string; translated: boolean }> {
  const clean = rawPrompt.trim();
  if (!clean || !hasChineseChars(clean)) {
    return { text: clean, translated: false };
  }
  const settings = await loadTranslatorSettings();
  if (!settings.autoTranslate) {
    return { text: clean, translated: false };
  }
  const translated = await autoTranslateChineseSegmentsToEnglish(clean, openaiConfig);
  return {
    text: translated,
    translated: translated !== clean,
  };
}
