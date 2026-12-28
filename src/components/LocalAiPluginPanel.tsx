import { useEffect, useRef, useState } from 'react';
import { Check, CheckCircle2, Download, ExternalLink, Eye, EyeOff, Languages, Play, Plus, RefreshCw, Save, Server, Square, Trash2, Upload, Wifi, X } from 'lucide-react';
import {
  CUSTOM_LOCAL_MODELS_KV_KEY,
  DEFAULT_LOCAL_AI_SETTINGS,
  LOCAL_AI_MODEL_CATALOG,
  formatModelFileSize,
  isSafeHttpUrl,
  localAiPlugin,
  parseModelMetadataFromFile,
  type LocalAiModelCatalogEntry,
  type LocalAiSettings,
} from '../lib/localAiPlugin';
import {
  DEFAULT_TRANSLATOR_SETTINGS,
  TRANSLATOR_SETTINGS_KV_KEY,
  type TranslatorBackend,
  type TranslatorSettings,
} from '../lib/translator';
import { loadKV, saveKV } from '../lib/db';

interface CustomModelDraft {
  name: string;
  modelId: string;
  parameters: string;
  quantization: string;
  format: LocalAiModelCatalogEntry['format'];
  fileSize: string;
  fileName: string;
  downloadUrl: string;
  repositoryUrl: string;
  description: string;
}

const EMPTY_DRAFT: CustomModelDraft = {
  name: '',
  modelId: '',
  parameters: '',
  quantization: '',
  format: 'GGUF',
  fileSize: '',
  fileName: '',
  downloadUrl: '',
  repositoryUrl: '',
  description: '',
};

export function LocalAiPluginPanel() {
  const [settings, setSettings] = useState<LocalAiSettings>(DEFAULT_LOCAL_AI_SETTINGS);
  const [customModels, setCustomModels] = useState<LocalAiModelCatalogEntry[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [models, setModels] = useState<string[]>([]);
  const [showApiKey, setShowApiKey] = useState(false);
  const [showAddForm, setShowAddForm] = useState(false);
  const [draft, setDraft] = useState<CustomModelDraft>(EMPTY_DRAFT);
  const [formError, setFormError] = useState('');
  const [serverBusy, setServerBusy] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [uploadLabel, setUploadLabel] = useState('');
  const [translatorSettings, setTranslatorSettings] = useState<TranslatorSettings>(DEFAULT_TRANSLATOR_SETTINGS);
  const [translatorMsg, setTranslatorMsg] = useState('');
  const [translatorBusy, setTranslatorBusy] = useState(false);
  const [confirmUninstallPath, setConfirmUninstallPath] = useState<string | null>(null);
  const [serverStatus, setServerStatus] = useState<{
    available: boolean;
    reason?: string;
    binaryFound?: boolean;
    binaryPath?: string;
    modelDir?: string;
    models?: Array<{ name: string; path: string; sizeBytes: number }>;
    gpuSupported?: boolean;
    gpuDevices?: string[];
    running?: boolean;
    state?: 'stopped' | 'starting' | 'running' | 'error';
    activeModel?: string;
    activePort?: number;
    activeGpuLayers?: number;
    activeThreads?: number;
    activeContextSize?: number;
    activeVulkanCompat?: boolean;
    lastError?: string;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const refreshServerStatus = async () => {
    try {
      const res = await fetch('/api/system/local-ai/status');
      if (!res.ok) return null;
      const data = await res.json();
      setServerStatus(data);
      return data;
    } catch {
      return null;
    }
  };

  useEffect(() => {
    let alive = true;
    Promise.all([
      loadKV<Partial<LocalAiSettings>>('localAiSettings'),
      loadKV<LocalAiModelCatalogEntry[]>(CUSTOM_LOCAL_MODELS_KV_KEY),
      loadKV<Partial<TranslatorSettings>>(TRANSLATOR_SETTINGS_KV_KEY),
    ]).then(([saved, savedCustom, savedTranslator]) => {
      if (!alive) return;
      const merged = { ...DEFAULT_LOCAL_AI_SETTINGS, ...(saved || {}) };
      setSettings(merged);
      setCustomModels(Array.isArray(savedCustom) ? savedCustom : []);
      setTranslatorSettings({ ...DEFAULT_TRANSLATOR_SETTINGS, ...(savedTranslator || {}) });
      setLoaded(true);
    });
    void refreshServerStatus();
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (serverStatus?.state !== 'starting') return;
    const timer = window.setTimeout(() => {
      void refreshServerStatus();
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [serverStatus?.state]);

  const update = (patch: Partial<LocalAiSettings>) => setSettings((prev) => ({ ...prev, ...patch }));

  const startManagedServer = async (targetSettings: LocalAiSettings) => {
    const modelPath = targetSettings.managedModelPath || serverStatus?.models?.[0]?.path || '';
    const port = targetSettings.managedPort || 8080;
    if (!modelPath) {
      setMessage('请先在模型目录中放入 .gguf 文件并选择要启动的模型');
      return;
    }
    const gpuLayers = Math.max(0, Math.min(999, Math.trunc(Number(targetSettings.gpuLayers) || 0)));
    const threads = Math.max(0, Math.min(32, Math.trunc(Number(targetSettings.threads) || 0)));
    const contextSize = Number(targetSettings.managedContextSize) === 4096 ? 4096 : 2048;
    const vulkanCompatMode = Boolean(targetSettings.vulkanCompatMode);
    setServerBusy(true);
    try {
      const res = await fetch('/api/system/local-ai/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ modelPath, port, contextSize, gpuLayers, threads, vulkanCompatMode }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || '启动本地服务失败');
      const nextUrl = data.baseUrl || `http://127.0.0.1:${port}/v1`;
      const updated = {
        ...targetSettings,
        baseUrl: nextUrl,
        managedModelPath: modelPath,
        managedPort: port,
        gpuLayers,
        threads,
        managedContextSize: contextSize,
        vulkanCompatMode,
      };
      setSettings(updated);
      await saveKV('localAiSettings', updated);
      await refreshServerStatus();
      const accelHint = gpuLayers > 0
        ? ` · GPU -ngl ${gpuLayers}${vulkanCompatMode ? ' (Vulkan兼容)' : ''}`
        : ' · 纯 CPU';
      const threadHint = threads > 0 ? ` · ${threads} 线程` : '';
      setMessage(
        data.state === 'running'
          ? `本地模型服务已启动：${data.activeModel || ''}${accelHint}${threadHint} · -c ${contextSize}`
          : '本地模型服务正在加载，请稍候…'
      );
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '启动本地模型服务失败');
      await refreshServerStatus();
    } finally {
      setServerBusy(false);
    }
  };

  const stopManagedServer = async () => {
    setServerBusy(true);
    try {
      const res = await fetch('/api/system/local-ai/stop', { method: 'POST' });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || '停止本地服务失败');
      await refreshServerStatus();
      setMessage('已停止本机 llama-server 服务');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '停止本地服务失败');
    } finally {
      setServerBusy(false);
    }
  };

  const handleUninstallModel = async (target: { name: string; path: string; sizeBytes: number }) => {
    setServerBusy(true);
    setMessage('');
    try {
      const res = await fetch('/api/system/local-ai/models/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ modelPath: target.path }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || '卸载模型失败');
      setConfirmUninstallPath(null);
      const latestStatus = await refreshServerStatus();
      const remainingModels: Array<{ name: string; path: string; sizeBytes: number }> =
        Array.isArray(latestStatus?.models) ? latestStatus.models : [];

      if (settings.managedModelPath === target.path) {
        const nextModelPath = remainingModels[0]?.path || '';
        const nextSettings: LocalAiSettings = {
          ...settings,
          managedModelPath: nextModelPath,
        };
        setSettings(nextSettings);
        await saveKV('localAiSettings', nextSettings);
      }

      const matchingCustom = customModels.filter((item) => item.fileName === target.name);
      if (matchingCustom.length > 0) {
        const nextCustom = customModels.filter((item) => item.fileName !== target.name);
        setCustomModels(nextCustom);
        await saveKV(CUSTOM_LOCAL_MODELS_KV_KEY, nextCustom);
      }

      const freedLabel = formatModelFileSize(Number(data.freedBytes) || target.sizeBytes);
      const stopNote = data.stoppedRunning ? '（已自动停止正在运行的服务）' : '';
      setMessage(`已卸载 ${data.deletedName || target.name}${freedLabel ? `，释放${freedLabel}` : ''}${stopNote}`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '卸载模型失败');
    } finally {
      setServerBusy(false);
    }
  };

  const handleToggleEnabled = async (checked: boolean) => {
    const next = { ...settings, enabled: checked };
    setSettings(next);
    await saveKV('localAiSettings', next);
    if (next.autoStartLocalServer === false || !serverStatus?.available) return;
    if (checked) {
      if (serverStatus.binaryFound && !serverStatus.running) {
        await startManagedServer(next);
      } else if (!serverStatus.binaryFound) {
        setMessage('已切换为本地模型模式，但尚未检测到 llama-server 可执行文件，请先完成编译或安装。');
      } else if ((serverStatus.models || []).length === 0) {
        setMessage('已切换为本地模型模式，请先导入一个 .gguf 模型文件。');
      }
    } else if (serverStatus.running) {
      await stopManagedServer();
    }
  };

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

  const saveTranslator = async () => {
    setTranslatorBusy(true);
    try {
      await saveKV(TRANSLATOR_SETTINGS_KV_KEY, translatorSettings);
      setTranslatorMsg('翻译接口设置已保存');
    } catch (error) {
      setTranslatorMsg(error instanceof Error ? error.message : '保存失败');
    } finally {
      setTranslatorBusy(false);
    }
  };

  const test = async () => {
    setBusy(true);
    setMessage('');
    try {
      const found = await localAiPlugin.testConnection(settings);
      setModels(found);
      if (found.length && !found.includes(settings.model)) update({ model: found[0] });
      setMessage(found.length ? `连接成功，发现 ${found.length} 个模型` : '连接成功，但服务未返回模型列表');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '连接失败；请检查服务是否启动及 CORS 设置');
    } finally {
      setBusy(false);
    }
  };

  const uploadModelFile = (file: File): Promise<{ name: string; path: string; sizeBytes: number }> => new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/system/local-ai/models/upload?filename=${encodeURIComponent(file.name)}`);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable && evt.total > 0) {
        setUploadProgress(Math.min(100, Math.round((evt.loaded / evt.total) * 100)));
      }
    };
    xhr.onload = () => {
      try {
        const data = JSON.parse(xhr.responseText || '{}');
        if (xhr.status >= 200 && xhr.status < 300 && data.ok && data.model?.path) {
          resolve(data.model);
          return;
        }
        reject(new Error(data.error || `导入失败（HTTP ${xhr.status}）`));
      } catch {
        reject(new Error(`导入失败（HTTP ${xhr.status}）`));
      }
    };
    xhr.onerror = () => reject(new Error('导入连接中断，请重试'));
    xhr.onabort = () => reject(new Error('导入已取消'));
    xhr.send(file);
  });

  const handlePickModelFile = async (file: File) => {
    const meta = parseModelMetadataFromFile(file);
    if (serverStatus?.available) {
      setUploadProgress(0);
      setUploadLabel(file.name);
      setMessage('');
      setFormError('');
      try {
        const savedModel = await uploadModelFile(file);
        const cleanMeta = parseModelMetadataFromFile({ name: savedModel.name, size: savedModel.sizeBytes });
        const matchedBuiltin = LOCAL_AI_MODEL_CATALOG.find(
          (item) => item.name.toLowerCase() === cleanMeta.name.toLowerCase()
        );
        const targetModelId = matchedBuiltin ? (matchedBuiltin.modelId || matchedBuiltin.name) : cleanMeta.modelId;

        if (!matchedBuiltin) {
          const entry: LocalAiModelCatalogEntry = {
            id: `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
            name: cleanMeta.name,
            modelId: targetModelId,
            parameters: cleanMeta.parameters || '自定义',
            quantization: cleanMeta.quantization || undefined,
            fileSize: cleanMeta.fileSize || undefined,
            fileName: savedModel.name,
            format: 'GGUF',
            fit: 'standard',
            isCustom: true,
            description: `已导入本地模型目录：${savedModel.name}`,
            caveat: '已保存到本机模型目录，可通过上方“使用本地模型替代云端提示词模型”开关直接启停使用。',
          };
          const filtered = customModels.filter((item) => item.fileName !== savedModel.name && item.modelId !== targetModelId);
          const nextCustom = [...filtered, entry];
          setCustomModels(nextCustom);
          await saveKV(CUSTOM_LOCAL_MODELS_KV_KEY, nextCustom);
        }

        const nextSettings: LocalAiSettings = {
          ...settings,
          model: targetModelId,
          managedModelPath: savedModel.path,
          autoStartLocalServer: settings.autoStartLocalServer !== false,
        };
        setSettings(nextSettings);
        await saveKV('localAiSettings', nextSettings);
        const latestStatus = await refreshServerStatus();

        if (nextSettings.enabled && latestStatus?.binaryFound) {
          setMessage(`已导入 ${savedModel.name}，正在自动启动本地模型服务…`);
          await startManagedServer(nextSettings);
        } else if (!latestStatus?.binaryFound) {
          setMessage(`已导入到 ${savedModel.path}，但尚未检测到 llama-server，完成编译后打开开关即可直接启动。`);
        } else {
          setMessage(`已导入并绑定 ${savedModel.name}；开启上方“使用本地模型替代云端提示词模型”开关即可自动启动。`);
        }
      } catch (err) {
        setMessage(err instanceof Error ? err.message : '导入模型文件失败');
      } finally {
        setUploadProgress(null);
        setUploadLabel('');
      }
      return;
    }

    setDraft((prev) => ({
      ...prev,
      name: meta.name,
      modelId: meta.modelId,
      parameters: meta.parameters,
      quantization: meta.quantization,
      format: meta.format,
      fileSize: meta.fileSize,
      fileName: meta.fileName,
      description: prev.description || `本地导入的模型文件：${meta.fileName}`,
    }));
    const fallbackReason = serverStatus?.reason
      ? `${serverStatus.reason} 当前只能登记模型信息，无法直接写入本机模型目录。`
      : '当前无法连接到本机模型托管接口（可能正在云端预览页面中，或本地服务尚未重启）。请确认在手机浏览器打开的是 http://127.0.0.1:3080 并已更新重启墨绘阅读。';
    setFormError(fallbackReason);
    setShowAddForm(true);
  };

  const handleAddCustomModel = async () => {
    const name = draft.name.trim();
    if (!name) {
      setFormError('请先填写模型名称（或选择一个本地模型文件）');
      return;
    }
    const downloadUrl = draft.downloadUrl.trim();
    const repositoryUrl = draft.repositoryUrl.trim();
    if (downloadUrl && !isSafeHttpUrl(downloadUrl)) {
      setFormError('下载链接必须以 http:// 或 https:// 开头');
      return;
    }
    if (repositoryUrl && !isSafeHttpUrl(repositoryUrl)) {
      setFormError('仓库链接必须以 http:// 或 https:// 开头');
      return;
    }
    const entry: LocalAiModelCatalogEntry = {
      id: `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      name,
      modelId: draft.modelId.trim() || name,
      parameters: draft.parameters.trim() || '自定义',
      quantization: draft.quantization.trim() || undefined,
      fileSize: draft.fileSize.trim() || undefined,
      fileName: draft.fileName.trim() || undefined,
      format: draft.format,
      fit: 'standard',
      isCustom: true,
      description: draft.description.trim() || '用户自定义添加的本地模型。',
      downloadUrl: downloadUrl || undefined,
      repositoryUrl: repositoryUrl || undefined,
      caveat: draft.fileName.trim()
        ? '仅记录本地文件信息，不会上传权重；请将该文件加载到 llama.cpp、Ollama 或 LM Studio 后使用。'
        : '请将该模型加载到 llama.cpp、Ollama 或 LM Studio，再通过 OpenAI 兼容本地接口接入。',
    };
    const next = [...customModels, entry];
    setCustomModels(next);
    await saveKV(CUSTOM_LOCAL_MODELS_KV_KEY, next);
    setDraft(EMPTY_DRAFT);
    setFormError('');
    setShowAddForm(false);
    setMessage(`已添加自定义模型：${entry.name}`);
  };

  const handleDeleteCustomModel = async (id: string) => {
    const next = customModels.filter((item) => item.id !== id);
    setCustomModels(next);
    await saveKV(CUSTOM_LOCAL_MODELS_KV_KEY, next);
    setMessage('已移除自定义模型');
  };

  const handleSelectModel = async (model: LocalAiModelCatalogEntry) => {
    const targetId = model.modelId || model.name;
    const normalizedName = model.name.toLowerCase();
    const matchedFile = serverStatus?.models?.find((item) => {
      if (model.fileName && item.name === model.fileName) return true;
      return item.name.toLowerCase().includes(normalizedName);
    });
    const next: LocalAiSettings = {
      ...settings,
      model: targetId,
      ...(matchedFile ? { managedModelPath: matchedFile.path } : {}),
    };
    setSettings(next);
    await saveKV('localAiSettings', next);
    setMessage(
      matchedFile
        ? `已选择并绑定本地文件：${matchedFile.name}`
        : `已选择模型：${targetId}`
    );
  };

  const allModels = [...LOCAL_AI_MODEL_CATALOG, ...customModels];

  if (!loaded) return <div className="py-8 text-sm text-[var(--text-muted)]">正在读取本地模型设置…</div>;

  return (
    <div className="space-y-6 pt-6">
      <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
          <div className="flex items-start gap-3 min-w-0 flex-1">
            <div className="w-10 h-10 shrink-0 rounded-xl bg-[var(--accent-soft)] text-[var(--accent)] flex items-center justify-center"><Server className="w-5 h-5" /></div>
            <div className="min-w-0 flex-1">
              <h2 className="text-base font-semibold">本地 AI 插件接口</h2>
              <p className="text-xs text-[var(--text-secondary)] mt-1 leading-relaxed">启用后，选区生图和章节自动生图使用本地模型；关闭则继续使用原来的云端 AI。通过 OpenAI 兼容接口连接 llama.cpp、Ollama 或 LM Studio。</p>
            </div>
          </div>
          <label className="flex items-center gap-2 text-xs shrink-0 px-3 py-2 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] sm:border-0 sm:bg-transparent sm:p-0 cursor-pointer">
            <input type="checkbox" checked={settings.enabled} onChange={(e) => void handleToggleEnabled(e.target.checked)} className="w-4 h-4 accent-[var(--accent)] shrink-0" />
            <span>使用本地模型替代云端提示词模型</span>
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
            <input value={settings.model} onChange={(e) => update({ model: e.target.value })} placeholder="例如：Qwen3-1.7B-abliterated" className="w-full h-10 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm" />
          </label>
        </div>
        <label className="block space-y-1">
          <span className="text-xs text-[var(--text-secondary)]">本地服务 Base URL</span>
          <input value={settings.baseUrl} onChange={(e) => update({ baseUrl: e.target.value })} placeholder="http://127.0.0.1:8080/v1" className="w-full h-10 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm font-mono" />
        </label>
        <div className="block space-y-1">
          <label htmlFor="local-ai-api-key" className="text-xs text-[var(--text-secondary)] block">API Key（本地服务需要时填写）</label>
          <div className="relative">
            <input
              id="local-ai-api-key"
              type={showApiKey ? 'text' : 'password'}
              value={settings.apiKey}
              onChange={(e) => update({ apiKey: e.target.value })}
              placeholder="通常可以留空"
              autoComplete="off"
              className="w-full h-10 pl-3 pr-10 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm font-mono-tabular focus:outline-none focus:border-[var(--accent)]"
            />
            <button
              type="button"
              onClick={() => setShowApiKey((v) => !v)}
              aria-label={showApiKey ? '隐藏 API Key' : '显示 API Key'}
              title={showApiKey ? '隐藏 API Key' : '显示 API Key'}
              className="absolute right-1 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] transition-colors"
            >
              {showApiKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
        </div>
        <div className="rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-xs font-medium">自动启停本机 llama-server</span>
              {serverStatus?.available && (
                <span className={`text-[10px] px-2 py-0.5 rounded-full font-medium ${
                  serverStatus.state === 'running'
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                    : serverStatus.state === 'starting'
                      ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                      : serverStatus.state === 'error'
                        ? 'bg-red-500/15 text-[var(--danger)]'
                        : 'bg-[var(--bg-subtle)] text-[var(--text-muted)]'
                }`}>
                  {serverStatus.state === 'running'
                    ? `运行中${serverStatus.activePort ? ` :${serverStatus.activePort}` : ''}`
                    : serverStatus.state === 'starting'
                      ? '启动中…'
                      : serverStatus.state === 'error'
                        ? '启动出错'
                        : '未启动'}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => void refreshServerStatus()}
              disabled={serverBusy}
              className="text-[11px] text-[var(--text-secondary)] hover:text-[var(--accent)] inline-flex items-center gap-1"
            >
              <RefreshCw className={`w-3 h-3 ${serverBusy ? 'animate-spin' : ''}`} />
              <span>刷新</span>
            </button>
          </div>

          {!serverStatus?.available ? (
            <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
              {serverStatus?.reason || '当前环境不支持在网页内直接启动本机进程（仅在本地电脑或 Termux 开启 ALLOW_LOCAL_PROXY=true 并安装 llama-server 后可用）。'}
            </p>
          ) : (
            <div className="space-y-3">
              <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.autoStartLocalServer !== false}
                  onChange={(e) => update({ autoStartLocalServer: e.target.checked })}
                  className="w-4 h-4 accent-[var(--accent)] shrink-0"
                />
                <span>开启“使用本地模型”时自动启动，关闭时自动停止</span>
              </label>

              {!serverStatus.binaryFound && (
                <p className="text-[11px] text-[var(--danger)] leading-relaxed">
                  未检测到 llama-server 可执行文件。请先安装或在环境变量中设置 LLAMA_SERVER_BIN。
                </p>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <label className="block sm:col-span-2 space-y-1">
                  <span className="text-[11px] text-[var(--text-muted)]">
                    要启动的 GGUF 模型（目录：{serverStatus.modelDir}）
                  </span>
                  <select
                    value={settings.managedModelPath || serverStatus.models?.[0]?.path || ''}
                    onChange={(e) => update({ managedModelPath: e.target.value })}
                    className="w-full h-9 px-2.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-xs"
                  >
                    {(serverStatus.models || []).length === 0 ? (
                      <option value="">目录中暂无 .gguf 文件</option>
                    ) : (
                      (serverStatus.models || []).map((item) => (
                        <option key={item.path} value={item.path}>
                          {item.name}
                        </option>
                      ))
                    )}
                  </select>
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] text-[var(--text-muted)]">端口</span>
                  <input
                    type="number"
                    min={1024}
                    max={65535}
                    value={settings.managedPort || 8080}
                    onChange={(e) => update({ managedPort: Number(e.target.value) || 8080 })}
                    className="w-full h-9 px-2.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-xs font-mono-tabular"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1 border-t border-[var(--border-hairline)]">
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-[var(--text-muted)]">GPU 加速层数（-ngl）</span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => update({ gpuLayers: 0 })}
                        className={`px-1.5 py-0.5 rounded text-[10px] border ${
                          (settings.gpuLayers || 0) === 0
                            ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                            : 'border-[var(--border-hairline)] text-[var(--text-muted)]'
                        }`}
                      >
                        纯 CPU
                      </button>
                      <button
                        type="button"
                        onClick={() => update({ gpuLayers: 99 })}
                        className={`px-1.5 py-0.5 rounded text-[10px] border ${
                          (settings.gpuLayers || 0) === 99
                            ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                            : 'border-[var(--border-hairline)] text-[var(--text-muted)]'
                        }`}
                      >
                        全 GPU (99)
                      </button>
                    </div>
                  </div>
                  <input
                    type="number"
                    min={0}
                    max={999}
                    value={settings.gpuLayers ?? 0}
                    onChange={(e) => {
                      const n = Math.trunc(Number(e.target.value));
                      update({ gpuLayers: Number.isFinite(n) ? Math.max(0, Math.min(999, n)) : 0 });
                    }}
                    className="w-full h-9 px-2.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-xs font-mono-tabular"
                  />
                  <p className="text-[10px] text-[var(--text-muted)] leading-relaxed">
                    {serverStatus.gpuSupported && serverStatus.gpuDevices?.length
                      ? `检测到 GPU 设备：${serverStatus.gpuDevices.join(' / ')}`
                      : '未检测到 GPU 后端（当前 llama-server 为纯 CPU 版，填 >0 仍需重新编译 Vulkan/CUDA/OpenCL）。'}
                  </p>
                </div>

                <label className="block space-y-1">
                  <span className="text-[11px] text-[var(--text-muted)]">CPU 线程数（-t，0 为自动）</span>
                  <input
                    type="number"
                    min={0}
                    max={32}
                    value={settings.threads ?? 0}
                    onChange={(e) => {
                      const n = Math.trunc(Number(e.target.value));
                      update({ threads: Number.isFinite(n) ? Math.max(0, Math.min(32, n)) : 0 });
                    }}
                    className="w-full h-9 px-2.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-xs font-mono-tabular"
                  />
                  <span className="text-[10px] text-[var(--text-muted)] block leading-relaxed">
                    填 0 会占满 8 核导致整机卡顿；骁龙 8 Gen 3 推荐填 4（留核心给系统和浏览器）。
                  </span>
                </label>

                <label className="block space-y-1 sm:col-span-2">
                  <span className="text-[11px] text-[var(--text-muted)]">上下文长度（-c）</span>
                  <select
                    value={Number(settings.managedContextSize) === 4096 ? 4096 : 2048}
                    onChange={(e) => update({ managedContextSize: Number(e.target.value) === 4096 ? 4096 : 2048 })}
                    className="w-full h-9 px-2.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-xs font-mono-tabular"
                  >
                    <option value={2048}>2048（推荐手机端，省内存更快）</option>
                    <option value={4096}>4096（更长上下文，内存占用更高）</option>
                  </select>
                </label>
              </div>

              <label className="flex items-start gap-2 pt-1 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={settings.disableThinking !== false}
                  onChange={(e) => update({ disableThinking: e.target.checked })}
                  className="mt-0.5 rounded border-[var(--border-hairline)] accent-[var(--accent)]"
                />
                <span className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
                  关闭 Qwen3 思考模式（跳过 <span className="font-mono-tabular">&lt;think&gt;</span> 推理过程，显著提速并减少手机持续满载）
                </span>
              </label>

              {(serverStatus.gpuSupported || (settings.gpuLayers || 0) > 0 || settings.vulkanCompatMode) && (
                <label className="flex items-start gap-2 pt-1 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={Boolean(settings.vulkanCompatMode)}
                    onChange={(e) => update({ vulkanCompatMode: e.target.checked })}
                    className="mt-0.5 rounded border-[var(--border-hairline)] accent-[var(--accent)]"
                  />
                  <span className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
                    Vulkan 兼容模式（禁用 CoopMat / FP16 / BF16 / 整数点积 / MMVQ / 算子融合 / 异步传输；Adreno 等手机 GPU 报 <span className="font-mono-tabular">createComputePipeline: ErrorUnknown</span> 时勾选）
                  </span>
                </label>
              )}

              {serverStatus.running && (
                <p className="text-[11px] text-[var(--text-secondary)]">
                  当前运行参数：{(serverStatus.activeGpuLayers || 0) > 0 ? `GPU -ngl ${serverStatus.activeGpuLayers}${serverStatus.activeVulkanCompat ? '（Vulkan兼容）' : ''}` : '纯 CPU'}
                  {(serverStatus.activeThreads || 0) > 0 ? ` · ${serverStatus.activeThreads} 线程` : ' · 自动线程'}
                  {serverStatus.activeContextSize ? ` · -c ${serverStatus.activeContextSize}` : ''}
                </p>
              )}

              {serverStatus.lastError && (
                <div className="space-y-1.5">
                  <p className="text-[11px] text-[var(--danger)] break-all">{serverStatus.lastError}</p>
                  {/createComputePipeline|ErrorUnknown|vk::Device/i.test(serverStatus.lastError) && (
                    <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-2 space-y-1.5">
                      <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
                        检测到手机 GPU（如 Adreno 750）Vulkan 驱动编译计算着色器失败，建议先用兼容模式重试，或直接切回纯 CPU（骁龙 8 Gen 3 跑 1.7B 纯 CPU 也很快）。
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {!settings.vulkanCompatMode && (settings.gpuLayers || 0) > 0 && (
                          <button
                            type="button"
                            disabled={serverBusy}
                            onClick={() => {
                              const next = { ...settings, vulkanCompatMode: true };
                              setSettings(next);
                              void startManagedServer(next);
                            }}
                            className="h-7 px-2.5 rounded-md border border-[var(--accent)] text-[var(--accent)] text-[11px] font-medium disabled:opacity-50"
                          >
                            兼容模式重试
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={serverBusy}
                          onClick={() => {
                            const next = { ...settings, gpuLayers: 0 };
                            setSettings(next);
                            void startManagedServer(next);
                          }}
                          className="h-7 px-2.5 rounded-md border border-[var(--border-hairline)] text-[var(--text-secondary)] text-[11px] font-medium disabled:opacity-50"
                        >
                          切回纯 CPU 启动
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void startManagedServer(settings)}
                  disabled={serverBusy || !serverStatus.binaryFound || (serverStatus.models || []).length === 0}
                  className="min-h-[38px] sm:h-8 px-3 rounded-lg bg-[var(--accent)] text-white text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>{serverStatus.running ? '重新检测 / 切换' : '立即启动'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void stopManagedServer()}
                  disabled={serverBusy || !serverStatus.running}
                  className="min-h-[38px] sm:h-8 px-3 rounded-lg border border-[var(--border-hairline)] text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  <Square className="w-3.5 h-3.5" />
                  <span>停止服务</span>
                </button>
              </div>

              {(serverStatus.models || []).length > 0 && (
                <div className="pt-2.5 border-t border-[var(--border-hairline)] space-y-2">
                  <span className="text-[11px] font-medium text-[var(--text-secondary)] block">
                    已下载 / 已导入的本地模型（{(serverStatus.models || []).length}）
                  </span>
                  <div className="space-y-1.5">
                    {(serverStatus.models || []).map((item) => {
                      const isActive =
                        serverStatus.running && serverStatus.activeModel === item.name;
                      const confirming = confirmUninstallPath === item.path;
                      return (
                        <div
                          key={item.path}
                          className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)]"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="text-xs font-mono-tabular truncate text-[var(--text-primary)]">
                                {item.name}
                              </span>
                              {isActive && (
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--accent-soft)] text-[var(--accent)] shrink-0">
                                  运行中
                                </span>
                              )}
                            </div>
                            <span className="text-[10px] text-[var(--text-muted)]">
                              {formatModelFileSize(item.sizeBytes)}
                            </span>
                          </div>
                          {confirming ? (
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                disabled={serverBusy}
                                onClick={() => void handleUninstallModel(item)}
                                className="h-7 px-2.5 rounded-md bg-[var(--danger)] text-white text-[11px] font-medium disabled:opacity-50"
                              >
                                确认卸载
                              </button>
                              <button
                                type="button"
                                disabled={serverBusy}
                                onClick={() => setConfirmUninstallPath(null)}
                                className="h-7 px-2 rounded-md border border-[var(--border-hairline)] text-[11px] text-[var(--text-secondary)]"
                              >
                                取消
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              disabled={serverBusy}
                              onClick={() => setConfirmUninstallPath(item.path)}
                              className="h-7 px-2.5 rounded-md border border-[var(--border-hairline)] text-[11px] text-[var(--text-secondary)] hover:border-[var(--danger)] hover:text-[var(--danger)] inline-flex items-center gap-1 shrink-0 transition-colors disabled:opacity-50"
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>卸载</span>
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={test} disabled={busy} className="min-h-[40px] sm:h-9 px-3.5 rounded-lg border border-[var(--border-hairline)] text-xs font-medium flex items-center gap-2 disabled:opacity-50"><Wifi className="w-4 h-4" />{busy ? '正在连接…' : '测试连接 / 获取模型'}</button>
          <button type="button" onClick={save} disabled={busy} className="min-h-[40px] sm:h-9 px-3.5 rounded-lg bg-[var(--accent)] text-white text-xs font-medium flex items-center gap-2 disabled:opacity-50"><Save className="w-4 h-4" />保存设置</button>
        </div>
        {message && <p className="text-xs text-[var(--text-secondary)] flex items-center gap-2"><CheckCircle2 className="w-4 h-4 text-[var(--accent)]" />{message}</p>}
        {models.length > 0 && <div className="flex flex-wrap gap-2">{models.map((model) => <button key={model} type="button" onClick={() => update({ model })} className={`px-2.5 py-1.5 rounded-lg border text-xs ${settings.model === model ? 'border-[var(--accent)] text-[var(--accent)] bg-[var(--accent-soft)]' : 'border-[var(--border-hairline)] text-[var(--text-secondary)]'}`}>{model}</button>)}</div>}
        <p className="text-[11px] text-[var(--text-muted)]">浏览器直连本地服务时，推理服务需要允许来自 yuedu 页面地址的 CORS 请求。手机连接电脑时，请使用电脑的局域网 IP，并确保两台设备处于同一网络。</p>
      </section>

      <section className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base font-semibold">推荐与自定义本地模型</h2>
            <p className="text-xs text-[var(--text-secondary)] mt-1 leading-relaxed">支持浏览器直接下载推荐 GGUF 文件，也支持导入/登记其他本地模型。加载到 OpenAI 兼容服务（llama.cpp、Ollama、LM Studio）后即可接入，不影响云端模型。</p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <input
              ref={fileInputRef}
              type="file"
              accept=".gguf,.safetensors,.bin,.pt,.pth,.onnx"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handlePickModelFile(file);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploadProgress !== null}
              className="h-9 px-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs font-medium flex items-center gap-1.5 hover:bg-[var(--bg-subtle)] disabled:opacity-50"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>{uploadProgress !== null ? `正在导入 ${uploadProgress}%` : '导入本地文件'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setShowAddForm((prev) => !prev);
                setFormError('');
              }}
              className="h-9 px-3 rounded-lg bg-[var(--accent)] text-white text-xs font-medium flex items-center gap-1.5 hover:opacity-90"
            >
              {showAddForm ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
              <span>{showAddForm ? '收起表单' : '手动添加模型'}</span>
            </button>
          </div>
        </div>

        {uploadProgress !== null && (
          <div className="rounded-xl border border-[var(--accent)]/40 bg-[var(--bg-surface)] p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="truncate text-[var(--text-primary)]">正在导入模型到本机目录：{uploadLabel}</span>
              <span className="font-mono-tabular text-[var(--accent)] shrink-0">{uploadProgress}%</span>
            </div>
            <div className="h-2 rounded-full bg-[var(--bg-canvas)] overflow-hidden">
              <div
                className="h-full bg-[var(--accent)] transition-all duration-150"
                style={{ width: `${uploadProgress}%` }}
              />
            </div>
            <p className="text-[11px] text-[var(--text-muted)]">会自动校验 GGUF 文件头并清理乱码文件名（如 `; filename=...` 和多余 `.bin` 后缀）。</p>
          </div>
        )}

        {showAddForm && (
          <div className="rounded-xl border border-[var(--accent)]/40 bg-[var(--bg-surface)] p-4 space-y-3">
            <div className="space-y-1">
              <h3 className="text-sm font-semibold">添加其他本地模型</h3>
              <p className="text-[11px] text-[var(--text-muted)]">
                选择本地文件时仅读取文件名、大小与量化信息，不会将数 GB 权重上传到浏览器缓存或服务器；请同时在本地推理服务中加载对应模型文件。
              </p>
            </div>
            {draft.fileName && (
              <p className="text-xs text-[var(--accent)] bg-[var(--accent-soft)] px-3 py-1.5 rounded-lg">
                已识别文件：{draft.fileName}{draft.fileSize ? `（${draft.fileSize}）` : ''}
              </p>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="text-xs text-[var(--text-secondary)]">模型名称 *</span>
                <input
                  value={draft.name}
                  onChange={(e) => setDraft((prev) => ({ ...prev, name: e.target.value }))}
                  placeholder="例如：Qwen3-8B"
                  className="w-full h-9 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs text-[var(--text-secondary)]">服务端模型 ID（默认同名称）</span>
                <input
                  value={draft.modelId}
                  onChange={(e) => setDraft((prev) => ({ ...prev, modelId: e.target.value }))}
                  placeholder="例如：qwen3-8b"
                  className="w-full h-9 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm font-mono-tabular"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs text-[var(--text-secondary)]">参数量（选填）</span>
                <input
                  value={draft.parameters}
                  onChange={(e) => setDraft((prev) => ({ ...prev, parameters: e.target.value }))}
                  placeholder="例如：8B"
                  className="w-full h-9 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm"
                />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className="block space-y-1">
                  <span className="text-xs text-[var(--text-secondary)]">量化（选填）</span>
                  <input
                    value={draft.quantization}
                    onChange={(e) => setDraft((prev) => ({ ...prev, quantization: e.target.value }))}
                    placeholder="Q4_K_M"
                    className="w-full h-9 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs text-[var(--text-secondary)]">格式</span>
                  <select
                    value={draft.format}
                    onChange={(e) => setDraft((prev) => ({ ...prev, format: e.target.value as LocalAiModelCatalogEntry['format'] }))}
                    className="w-full h-9 px-2.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm"
                  >
                    <option value="GGUF">GGUF</option>
                    <option value="Safetensors">Safetensors</option>
                    <option value="Mixed">其他</option>
                  </select>
                </label>
              </div>
              <label className="block space-y-1 sm:col-span-2">
                <span className="text-xs text-[var(--text-secondary)]">直链下载地址（选填）</span>
                <input
                  type="url"
                  value={draft.downloadUrl}
                  onChange={(e) => setDraft((prev) => ({ ...prev, downloadUrl: e.target.value }))}
                  placeholder="https://huggingface.co/.../model.gguf"
                  className="w-full h-9 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm font-mono-tabular"
                />
              </label>
              <label className="block space-y-1 sm:col-span-2">
                <span className="text-xs text-[var(--text-secondary)]">模型仓库链接（选填）</span>
                <input
                  type="url"
                  value={draft.repositoryUrl}
                  onChange={(e) => setDraft((prev) => ({ ...prev, repositoryUrl: e.target.value }))}
                  placeholder="https://huggingface.co/..."
                  className="w-full h-9 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm font-mono-tabular"
                />
              </label>
              <label className="block space-y-1 sm:col-span-2">
                <span className="text-xs text-[var(--text-secondary)]">简介（选填）</span>
                <input
                  value={draft.description}
                  onChange={(e) => setDraft((prev) => ({ ...prev, description: e.target.value }))}
                  placeholder="例如：长文本理解更强，适合高配电脑"
                  className="w-full h-9 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm"
                />
              </label>
            </div>
            {formError && <p className="text-xs text-[var(--danger)]">{formError}</p>}
            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                onClick={() => void handleAddCustomModel()}
                className="h-9 px-4 rounded-lg bg-[var(--accent)] text-white text-xs font-medium hover:opacity-90"
              >
                保存到本地模型列表
              </button>
              <button
                type="button"
                onClick={() => {
                  setDraft(EMPTY_DRAFT);
                  setFormError('');
                  setShowAddForm(false);
                }}
                className="h-9 px-3 rounded-lg border border-[var(--border-hairline)] text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
              >
                取消
              </button>
            </div>
          </div>
        )}

        <div className="space-y-3">
          {allModels.map((model) => {
            const targetId = model.modelId || model.name;
            const isCurrent = settings.model === targetId;
            return (
              <article key={model.id} className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-semibold">{model.name}</h3>
                    {model.isDefault && (
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] font-medium">轻量默认</span>
                    )}
                    {model.isCustom && (
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-[var(--bg-subtle)] text-[var(--text-primary)] font-medium">自定义</span>
                    )}
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)]">{model.parameters}</span>
                    {model.quantization && (
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)]">{model.quantization}</span>
                    )}
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)]">{model.format}</span>
                    {model.fileSize && (
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)]">{model.fileSize}</span>
                    )}
                  </div>
                  {model.isCustom && (
                    <button
                      type="button"
                      onClick={() => void handleDeleteCustomModel(model.id)}
                      aria-label={`删除 ${model.name}`}
                      className="h-8 px-2 rounded-lg text-xs text-[var(--text-muted)] hover:text-[var(--danger)] hover:bg-[var(--bg-subtle)] inline-flex items-center gap-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>删除</span>
                    </button>
                  )}
                </div>
                <p className="text-xs text-[var(--text-secondary)]">{model.description}</p>
                {model.fileName && (
                  <p className="text-[11px] text-[var(--text-muted)] font-mono-tabular">文件：{model.fileName}</p>
                )}
                {model.caveat && <p className="text-[11px] text-[var(--text-muted)]">注意：{model.caveat}</p>}
                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => handleSelectModel(model)}
                    className={`inline-flex items-center gap-1.5 min-h-[38px] sm:h-8 px-3 rounded-lg text-xs font-medium border transition-colors ${
                      isCurrent
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'border-[var(--border-hairline)] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
                    }`}
                  >
                    {isCurrent && <Check className="w-3.5 h-3.5" />}
                    <span>{isCurrent ? '当前已选中' : '设为当前模型'}</span>
                  </button>
                  {isSafeHttpUrl(model.downloadUrl) && (
                    <a
                      href={model.downloadUrl}
                      target="_blank"
                      rel="noreferrer"
                      download
                      className="inline-flex items-center gap-1.5 min-h-[38px] sm:h-8 px-3 rounded-lg bg-[var(--accent)] text-white text-xs font-medium hover:opacity-90 transition-opacity"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>直接下载 GGUF</span>
                    </a>
                  )}
                  {isSafeHttpUrl(model.repositoryUrl) && (
                    <a
                      href={model.repositoryUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 min-h-[38px] sm:h-8 text-xs text-[var(--text-secondary)] hover:text-[var(--accent)] hover:underline"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>模型仓库</span>
                    </a>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      </section>

      <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5 space-y-3.5">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 shrink-0 rounded-xl bg-[var(--accent-soft)] text-[var(--accent)] flex items-center justify-center">
            <Languages className="w-4 h-4" />
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-semibold">自动翻译与提示词翻译</h2>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5 leading-relaxed">
              默认不走任何大模型（无需 API Key、不占本地模型）：仅在 AI 提炼失败/未配置转用原文，或点击“填入正面词 / 用原文填充”时先把原文自动译成英文再填入提示词框；已在提示词框里修改过的内容不会被自动翻译。
            </p>
          </div>
        </div>

        <label className="flex items-center gap-2 text-xs text-[var(--text-primary)] cursor-pointer">
          <input
            type="checkbox"
            checked={translatorSettings.autoTranslate !== false}
            onChange={(e) =>
              setTranslatorSettings((prev) => ({
                ...prev,
                autoTranslate: e.target.checked,
              }))
            }
            className="w-4 h-4 accent-[var(--accent)] shrink-0"
          />
          <span>转用原文填入提示词框时自动译成英文（不改已编辑的提示词）</span>
        </label>

        <label className="block space-y-1">
          <span className="text-xs text-[var(--text-secondary)]">翻译方式</span>
          <select
            value={translatorSettings.backend}
            onChange={(e) =>
              setTranslatorSettings((prev) => ({
                ...prev,
                backend: e.target.value as TranslatorBackend,
              }))
            }
            className="w-full h-10 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm"
          >
            <option value="free-web">免模型在线翻译（默认，不走大模型，失败自动回退离线词典）</option>
            <option value="offline-dict">纯离线词典翻译（零联网、零模型，常用画面词即时转换）</option>
            <option value="libretranslate">独立本地翻译服务（LibreTranslate / Argos 兼容）</option>
            <option value="cloud">云端 AI 翻译（可选，复用主配置云端接口）</option>
            <option value="local-ai">本地大模型翻译（可选，复用本页 llama-server）</option>
          </select>
        </label>

        {translatorSettings.backend === 'libretranslate' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="text-xs text-[var(--text-secondary)]">翻译服务地址（POST /translate）</span>
              <input
                value={translatorSettings.libreTranslateUrl}
                onChange={(e) =>
                  setTranslatorSettings((prev) => ({ ...prev, libreTranslateUrl: e.target.value }))
                }
                placeholder="http://127.0.0.1:5000/translate"
                className="w-full h-10 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm font-mono-tabular"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs text-[var(--text-secondary)]">API Key（可选）</span>
              <input
                type="password"
                value={translatorSettings.libreTranslateApiKey}
                onChange={(e) =>
                  setTranslatorSettings((prev) => ({ ...prev, libreTranslateApiKey: e.target.value }))
                }
                placeholder="无密码可留空"
                autoComplete="off"
                className="w-full h-10 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm font-mono-tabular"
              />
            </label>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void saveTranslator()}
            disabled={translatorBusy}
            className="min-h-[38px] sm:h-9 px-3.5 rounded-lg bg-[var(--accent)] text-white text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            <Save className="w-3.5 h-3.5" />
            <span>保存翻译设置</span>
          </button>
          {translatorMsg && (
            <span className="text-xs text-[var(--text-secondary)] inline-flex items-center gap-1">
              <CheckCircle2 className="w-3.5 h-3.5 text-[var(--accent)]" />
              {translatorMsg}
            </span>
          )}
        </div>
      </section>

      <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 space-y-2">
        <h2 className="text-sm font-semibold">当前接口范围与 Android 说明</h2>
        <p className="text-xs text-[var(--text-secondary)] leading-relaxed">在本地电脑或 Termux（开启 ALLOW_LOCAL_PROXY=true 并编译好 llama-server）访问时，「导入本地文件」会直接流式导入 GGUF 文件到本机模型目录并绑定；开启“使用本地模型替代云端提示词模型”开关即可自动启动 llama-server（支持 -ngl GPU 卸载与 -t 线程数），关闭即自动停止并切回云端。若在云端预览网址打开，导入只会登记模型信息，无法在浏览器内直接运行 GGUF 权重。</p>
      </section>
    </div>
  );
}
