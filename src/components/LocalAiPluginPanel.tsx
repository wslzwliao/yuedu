import { useEffect, useState } from 'react';
import { CheckCircle2, ExternalLink, RefreshCw, Save, Server, Wifi, WifiOff } from 'lucide-react';
import { DEFAULT_LOCAL_AI_SETTINGS, LOCAL_AI_MODEL_CATALOG, type LocalAiSettings } from '../lib/localAiPlugin';
import { loadKV, saveKV } from '../lib/db';

export function LocalAiPluginPanel() {
  const [settings, setSettings] = useState<LocalAiSettings>(DEFAULT_LOCAL_AI_SETTINGS);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [models, setModels] = useState<string[]>([]);

  useEffect(() => {
    let alive = true;
    loadKV<Partial<LocalAiSettings>>('localAiSettings').then((saved) => {
      if (!alive) return;
      setSettings({ ...DEFAULT_LOCAL_AI_SETTINGS, ...(saved || {}) });
      setLoaded(true);
    });
    return () => { alive = false; };
  }, []);

  const update = (patch: Partial<LocalAiSettings>) => setSettings((prev) => ({ ...prev, ...patch }));

  const save = async () => {
    setBusy(true);
    try {
      await saveKV('localAiSettings', settings);
      setMessage('本地模型接口设置已保存');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '保存失败');
    } finally {
      setBusy(false);
    }
  };

  const test = async () => {
    setBusy(true);
    setMessage('');
    try {
      const base = settings.baseUrl.trim().replace(/\\/+$/, '');
      if (!base) throw new Error('请填写本地模型服务地址');
      const url = /\\/models$/i.test(base) ? base : `${base}/models`;
      const headers: Record<string, string> = {};
      if (settings.apiKey.trim()) headers.Authorization = `Bearer ${settings.apiKey.trim()}`;
      const response = await fetch(url, { headers });
      const data = await response.json() as { data?: Array<{ id?: string }>; models?: Array<{ name?: string; id?: string }>; error?: string | { message?: string } };
      if (!response.ok) throw new Error(typeof data.error === 'string' ? data.error : data.error?.message || `HTTP ${response.status}`);
      const found = (data.data || data.models || []).map((item) => item.id || item.name || '').filter(Boolean);
      setModels(found);
      if (found.length && !found.includes(settings.model)) update({ model: found[0] });
      setMessage(found.length ? `连接成功，发现 ${found.length} 个模型` : '连接成功，但服务未返回模型列表');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '连接失败；请检查服务是否启动及 CORS 设置');
    } finally {
      setBusy(false);
    }
  };

  if (!loaded) return <div className="py-8 text-sm text-[var(--text-muted)]">正在读取本地模型设置…</div>;

  return (
    <div className="space-y-6 pt-6">
      <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5 space-y-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[var(--accent-soft)] text-[var(--accent)] flex items-center justify-center"><Server className="w-5 h-5" /></div>
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-semibold">本地 AI 插件接口</h2>
            <p className="text-xs text-[var(--text-secondary)] mt-1">通过 OpenAI 兼容接口连接 llama.cpp、Ollama 或 LM Studio；模型在本机或局域网设备运行。</p>
          </div>
          <label className="flex items-center gap-2 text-xs shrink-0">
            <input type="checkbox" checked={settings.enabled} onChange={(e) => update({ enabled: e.target.checked })} className="accent-[var(--accent)]" />
            启用
          </label>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="block space-y-1">
            <span className="text-xs text-[var(--text-secondary)]">推理后端</span>
            <select value={settings.runtime} onChange={(e) => update({ runtime: e.target.value as LocalAiSettings['runtime'] })} className="w-full h-10 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm">
              <option value="llama.cpp">llama.cpp（推荐 GGUF）</option>
              <option value="ollama">Ollama</option>
              <option value="lm-studio">LM Studio</option>
              <option value="openai-compatible">其他 OpenAI 兼容服务</option>
            </select>
          </label>
          <label className="block space-y-1">
            <span className="text-xs text-[var(--text-secondary)]">模型名称（服务端模型 ID）</span>
            <input value={settings.model} onChange={(e) => update({ model: e.target.value })} placeholder="例如：qwen3-1.7b" className="w-full h-10 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm" />
          </label>
        </div>
        <label className="block space-y-1">
          <span className="text-xs text-[var(--text-secondary)]">本地服务 Base URL</span>
          <input value={settings.baseUrl} onChange={(e) => update({ baseUrl: e.target.value })} placeholder="http://127.0.0.1:8080/v1" className="w-full h-10 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm font-mono" />
        </label>
        <label className="block space-y-1">
          <span className="text-xs text-[var(--text-secondary)]">API Key（本地服务需要时填写）</span>
          <input type="password" value={settings.apiKey} onChange={(e) => update({ apiKey: e.target.value })} placeholder="通常可以留空" className="w-full h-10 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm" />
        </label>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={test} disabled={busy} className="h-9 px-3 rounded-lg border border-[var(--border-hairline)] text-xs font-medium flex items-center gap-2 disabled:opacity-50"><Wifi className="w-4 h-4" />{busy ? '正在连接…' : '测试连接 / 获取模型'}</button>
          <button type="button" onClick={save} disabled={busy} className="h-9 px-3 rounded-lg bg-[var(--accent)] text-white text-xs font-medium flex items-center gap-2 disabled:opacity-50"><Save className="w-4 h-4" />保存设置</button>
        </div>
        {message && <p className="text-xs text-[var(--text-secondary)] flex items-center gap-2"><CheckCircle2 className="w-4 h-4 text-[var(--accent)]" />{message}</p>}
        {models.length > 0 && <div className="flex flex-wrap gap-2">{models.map((model) => <button key={model} type="button" onClick={() => update({ model })} className={`px-2.5 py-1.5 rounded-lg border text-xs ${settings.model === model ? 'border-[var(--accent)] text-[var(--accent)] bg-[var(--accent-soft)]' : 'border-[var(--border-hairline)] text-[var(--text-secondary)]'}`}>{model}</button>)}</div>}
        <p className="text-[11px] text-[var(--text-muted)]">浏览器直连本地服务时，推理服务需要允许来自 yuedu 页面地址的 CORS 请求。手机连接电脑时，请使用电脑的局域网 IP，并确保两台设备处于同一网络。</p>
      </section>

      <section className="space-y-3">
        <div>
          <h2 className="text-base font-semibold">内置模型目录</h2>
          <p className="text-xs text-[var(--text-secondary)] mt-1">这里提供经过筛选的模型仓库入口。点击后在模型站点下载；yuedu 不会自动下载或托管模型权重。</p>
        </div>
        <div className="space-y-3">
          {LOCAL_AI_MODEL_CATALOG.map((model) => (
            <article key={model.id} className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-semibold">{model.name}</h3>
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)]">{model.parameters}</span>
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)]">{model.format}</span>
              </div>
              <p className="text-xs text-[var(--text-secondary)]">{model.description}</p>
              {model.caveat && <p className="text-[11px] text-[var(--text-muted)]">注意：{model.caveat}</p>}
              <a href={model.repositoryUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-xs text-[var(--accent)] hover:underline"><ExternalLink className="w-3.5 h-3.5" />打开模型下载页</a>
            </article>
          ))}
        </div>
      </section>

      <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 space-y-2">
        <h2 className="text-sm font-semibold">当前接口范围</h2>
        <p className="text-xs text-[var(--text-secondary)]">本次先完成插件契约、模型目录、连接配置和模型发现。实际阅读流程调用、模型自动下载/校验/安装、移动端原生推理后端尚未接入；不会在未安装推理引擎时假装模型已经可用。</p>
      </section>
    </div>
  );
}
