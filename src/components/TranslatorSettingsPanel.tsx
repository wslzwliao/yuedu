import { useEffect, useState } from 'react';
import { CheckCircle2, Languages, RefreshCw, Save } from 'lucide-react';
import { loadKV, saveKV } from '../lib/db';
import { DEFAULT_TRANSLATOR_SETTINGS, TRANSLATOR_SETTINGS_KV_KEY, type TranslatorBackend, type TranslatorSettings } from '../lib/translator';

const BACKENDS: Array<{ value: TranslatorBackend; label: string }> = [
  { value: 'auto', label: '自动切换（免费在线优先，失败尝试已配置服务与 AI）' },
  { value: 'free-web', label: '免费在线翻译（MyMemory / Google，失败自动切换）' },
  { value: 'offline-dict', label: '纯离线词典翻译（零联网、零模型）' },
  { value: 'libretranslate', label: '独立翻译服务（LibreTranslate / Argos 兼容）' },
  { value: 'cloud', label: '云端 AI 翻译（复用主配置云端接口）' },
  { value: 'custom', label: '自定义翻译 API（独立配置接口）' },
];

export function TranslatorSettingsPanel() {
  const [settings, setSettings] = useState<TranslatorSettings>(DEFAULT_TRANSLATOR_SETTINGS);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [customModels, setCustomModels] = useState<string[]>([]);
  const [fetchingModels, setFetchingModels] = useState(false);

  useEffect(() => {
    let alive = true;
    void loadKV<Partial<TranslatorSettings>>(TRANSLATOR_SETTINGS_KV_KEY).then((saved) => {
      if (!alive) return;
      const backend = BACKENDS.some((item) => item.value === saved?.backend)
        ? saved!.backend as TranslatorBackend
        : DEFAULT_TRANSLATOR_SETTINGS.backend;
      setSettings({ ...DEFAULT_TRANSLATOR_SETTINGS, ...(saved || {}), backend, autoTranslate: saved?.autoTranslate !== false });
      setLoaded(true);
    }).catch(() => { if (alive) setLoaded(true); });
    return () => { alive = false; };
  }, []);

  const update = (patch: Partial<TranslatorSettings>) => {
    setSettings((current) => ({ ...current, ...patch }));
    setNotice('');
  };

  const fetchCustomModels = async () => {
    if (!settings.customBaseUrl.trim()) {
      setNotice('请先填写自定义翻译 API 的 Base URL');
      return;
    }
    setFetchingModels(true);
    setNotice('');
    try {
      const response = await fetch('/api/proxy/openai-models', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          baseUrl: settings.customBaseUrl,
          apiKey: settings.customApiKey,
          protocol: settings.customProtocol,
        }),
      });
      const data = await response.json().catch(() => ({})) as { models?: string[]; error?: string };
      if (!response.ok) throw new Error(data.error || `获取模型失败（HTTP ${response.status}）`);
      const models = Array.isArray(data.models) ? data.models.filter((item): item is string => typeof item === 'string' && !!item.trim()) : [];
      if (!models.length) throw new Error('接口没有返回可用模型');
      setCustomModels(models);
      setSettings((current) => ({
        ...current,
        customModel: models.includes(current.customModel) ? current.customModel : models[0],
      }));
      setNotice(`已获取 ${models.length} 个模型`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : '获取模型列表失败');
    } finally {
      setFetchingModels(false);
    }
  };

  const save = async () => {
    setSaving(true);
    setNotice('');
    try {
      await saveKV(TRANSLATOR_SETTINGS_KV_KEY, settings);
      setNotice('翻译设置已保存');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-3xl space-y-5 pt-6">
      <section className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-4">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 shrink-0 rounded-xl bg-[var(--accent-soft)] text-[var(--accent)] flex items-center justify-center">
            <Languages className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-base font-semibold">自动翻译与提示词翻译</h2>
            <p className="text-xs text-[var(--text-secondary)] mt-1 leading-relaxed">
              支持中译英、英译中。自动模式会在引擎失败时继续尝试下一项；离线词典只作为有限兜底，不保证完整语义。
            </p>
          </div>
        </div>
        <label className="flex items-center gap-2 text-sm cursor-pointer">
          <input type="checkbox" checked={settings.autoTranslate} disabled={!loaded}
            onChange={(event) => update({ autoTranslate: event.target.checked })}
            className="w-4 h-4 accent-[var(--accent)]" />
          <span>转用原文填入提示词框时自动译成英文</span>
        </label>
        <label className="block space-y-1.5">
          <span className="text-xs text-[var(--text-secondary)]">翻译方式</span>
          <select value={settings.backend} disabled={!loaded}
            onChange={(event) => update({ backend: event.target.value as TranslatorBackend })}
            className="w-full h-10 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm">
            {BACKENDS.map((backend) => <option key={backend.value} value={backend.value}>{backend.label}</option>)}
          </select>
        </label>
        {(settings.backend === 'libretranslate' || settings.backend === 'auto' || settings.backend === 'free-web' || settings.backend === 'cloud') && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="text-xs text-[var(--text-secondary)]">LibreTranslate 后备地址（可选，POST /translate）</span>
              <input value={settings.libreTranslateUrl}
                onChange={(event) => update({ libreTranslateUrl: event.target.value })}
                placeholder="http://127.0.0.1:5000/translate"
                className="w-full h-10 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm font-mono-tabular" />
            </label>
            <label className="block space-y-1">
              <span className="text-xs text-[var(--text-secondary)]">后备服务 API Key（可选）</span>
              <input type="password" value={settings.libreTranslateApiKey}
                onChange={(event) => update({ libreTranslateApiKey: event.target.value })}
                placeholder="无密码可留空" autoComplete="off"
                className="w-full h-10 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm font-mono-tabular" />
            </label>
          </div>
        )}
        {(settings.backend === 'custom' || settings.backend === 'auto') && (
          <div className="rounded-xl border border-[var(--border-hairline)] p-4 space-y-3">
            <div>
              <h3 className="text-sm font-semibold">独立自定义翻译 API</h3>
              <p className="text-xs text-[var(--text-secondary)] mt-1">
                兼容 OpenAI Chat Completions 的接口。仅用于翻译，不会修改提示词生成配置；自动模式下也会作为后备引擎。
              </p>
            </div>
            <label className="block space-y-1">
              <span className="text-xs text-[var(--text-secondary)]">Base URL</span>
              <input value={settings.customBaseUrl}
                onChange={(event) => update({ customBaseUrl: event.target.value })}
                placeholder="https://api.example.com/v1"
                className="w-full h-10 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm font-mono-tabular" />
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="text-xs text-[var(--text-secondary)]">API Key</span>
                <input type="password" value={settings.customApiKey}
                  onChange={(event) => update({ customApiKey: event.target.value })}
                  placeholder="可留空（若服务不需要密钥）" autoComplete="off"
                  className="w-full h-10 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm font-mono-tabular" />
              </label>
              <div className="space-y-1">
                <span className="text-xs text-[var(--text-secondary)]">模型名称</span>
                <div className="flex gap-2">
                  <input value={settings.customModel}
                    onChange={(event) => update({ customModel: event.target.value })}
                    placeholder="点击获取模型，或手动输入模型 ID"
                    className="min-w-0 flex-1 h-10 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm font-mono-tabular" />
                  <button type="button" onClick={() => void fetchCustomModels()}
                    disabled={fetchingModels || !settings.customBaseUrl.trim()}
                    className="shrink-0 min-h-[40px] px-3 rounded-lg border border-[var(--border-hairline)] text-xs inline-flex items-center gap-1.5 disabled:opacity-50">
                    <RefreshCw className={`w-3.5 h-3.5 ${fetchingModels ? 'animate-spin' : ''}`} />
                    {fetchingModels ? '获取中…' : '获取模型'}
                  </button>
                </div>
                {customModels.length > 0 && (
                  <select value={customModels.includes(settings.customModel) ? settings.customModel : ''}
                    onChange={(event) => update({ customModel: event.target.value })}
                    className="w-full h-9 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs">
                    <option value="">从已获取的模型中选择</option>
                    {customModels.map((model) => <option key={model} value={model}>{model}</option>)}
                  </select>
                )}
              </div>
            </div>
            <label className="block space-y-1">
              <span className="text-xs text-[var(--text-secondary)]">接口协议</span>
              <select value={settings.customProtocol}
                onChange={(event) => update({ customProtocol: event.target.value as TranslatorSettings['customProtocol'] })}
                className="w-full h-10 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm">
                <option value="openai">OpenAI Chat Completions</option>
                <option value="responses">OpenAI Responses</option>
                <option value="gemini">Gemini</option>
                <option value="anthropic">Anthropic</option>
              </select>
            </label>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => void save()} disabled={!loaded || saving}
            className="min-h-[40px] px-4 rounded-lg bg-[var(--accent)] text-white text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-50">
            <Save className="w-3.5 h-3.5" />
            <span>{saving ? '保存中…' : '保存翻译设置'}</span>
          </button>
          {notice && <span className="text-xs text-[var(--text-secondary)] inline-flex items-center gap-1">
            <CheckCircle2 className="w-3.5 h-3.5 text-[var(--accent)]" />{notice}
          </span>}
        </div>
      </section>
    </div>
  );
}
