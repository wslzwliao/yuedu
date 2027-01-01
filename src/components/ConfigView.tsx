import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Eye,
  EyeOff,
  Globe,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import {
  DEFAULT_PRESETS,
  DEFAULT_STRIP_TAGS,
  IMAGE_MODEL_PRESETS,
  isNaturalLanguageModel,
} from '../defaults';
import {
  buildCharacterExtractionMessages,
  parseExtractedCharacters,
  type ExtractedCharacterDraft,
} from '../lib/characterExtractor';
import { getChaptersByBook, loadCharacterMemory, saveCharacterMemory } from '../lib/db';
import { recallCharacterMemories, renderCharacterMemoryContext, upsertCharacterMemory } from '../lib/characterMemory';
import { CharacterMemoryPanel } from './CharacterMemoryPanel';
import { ShushanMemoryPanel } from './ShushanMemoryPanel';
import { createRunRecord, finishRunRecord, loadRunHistory, saveRunHistory } from '../lib/runHistory';
import {
  buildPresetFromSillyTavernSelection,
  isSillyTavernPresetJson,
  parseSillyTavernPreset,
  type SillyTavernImportPreview,
} from '../lib/sillyTavernPreset';
import {
  applyConversion,
  parseStripTagList,
  stripCustomXmlTags,
} from '../lib/textEngine';
import { VisualSceneLexiconPanel } from './VisualSceneLexiconPanel';
import { ChapterMemoryManagerPanel } from './ChapterMemoryManagerPanel';
import { SystemUpdatePanel } from './SystemUpdatePanel';
import { translatePromptText } from '../lib/translator';
import { TranslatorSettingsPanel } from './TranslatorSettingsPanel';
import { fetchAiWithRotation } from '../lib/aiEndpointRouter';
import type {
  AiFallbackEndpoint,
  AiProtocol,
  AspectPreset,
  AuthHeaderMode,
  Book,
  CharacterCard,
  ConfigSection,
  ImageEndpoint,
  ImageScheme,
  Illustration,
  OpenAiConfig,
  PayloadFormat,
  PromptBlock,
  PromptMode,
  PromptPreset,
  PromptRole,
  QueueTask,
  ReaderSettings,
} from '../types';

interface ConfigViewProps {
  section: ConfigSection;
  onChangeSection: (section: ConfigSection) => void;
  books: Book[];
  activeBookId: string | null;
  endpoints: ImageEndpoint[];
  openaiConfig: OpenAiConfig;
  presets: PromptPreset[];
  schemes: ImageScheme[];
  characters: CharacterCard[];
  queueTasks: QueueTask[];
  readerSettings: ReaderSettings;
  activePresetId: string;
  activeSchemeId: string;
  activeEndpointId: string;
  schemePreviewImages: Record<string, Illustration>;
  schemePreviewTaskIds: Record<string, string>;
  onPreviewScheme: (scheme: ImageScheme, previewText: string) => void;
  onSetEndpoints: (next: ImageEndpoint[]) => void;
  onSetReaderSettings: (patch: Partial<ReaderSettings>) => void;
  onSetOpenaiConfig: (next: OpenAiConfig) => void;
  onSetPresets: (next: PromptPreset[]) => void;
  onSetSchemes: (next: ImageScheme[]) => void;
  onSetCharacters: (next: CharacterCard[]) => void;
  onSetActivePresetId: (id: string) => void;
  onSetActiveSchemeId: (id: string) => void;
  onSetActiveEndpointId: (id: string) => void;
  onClearFinishedTasks: () => void;
  onRetryTask: (taskId: string) => void;
  onOpenLogs?: () => void;
}

const DEFAULT_SCHEME_PREVIEW_TEXT =
  '午后的阳光透过窗户洒进教室，少女坐在靠窗的位置，轻轻翻开手中的小说，微风吹动她的发梢。';

const OFFICIAL_AI_BASE_URLS: Record<Exclude<AiProtocol, 'openai'>, string> = {
  responses: 'https://api.openai.com/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
  anthropic: 'https://api.anthropic.com/v1',
};

const switchAiProtocol = (
  config: OpenAiConfig,
  nextProtocol: AiProtocol,
): OpenAiConfig => {
  const currentProtocol = config.protocol || 'openai';
  if (currentProtocol === nextProtocol) return config;
  const protocolProfiles = {
    ...config.protocolProfiles,
    [currentProtocol]: {
      baseUrl: config.baseUrl,
      apiKey: config.apiKey,
      model: config.model,
    },
  };
  const savedProfile = protocolProfiles[nextProtocol];
  if (savedProfile) {
    return { ...config, ...savedProfile, protocol: nextProtocol, protocolProfiles };
  }
  if (nextProtocol === 'openai') {
    return {
      ...config,
      baseUrl: 'https://api.openai.com/v1',
      apiKey: '',
      model: '',
      protocol: nextProtocol,
      protocolProfiles,
    };
  }
  return {
    ...config,
    baseUrl: OFFICIAL_AI_BASE_URLS[nextProtocol],
    apiKey: '',
    model: '',
    protocol: nextProtocol,
    protocolProfiles,
  };
};

type TwinTailSettingOption = { value: string; label: string };

function readTwinTailSettings(): Record<string, unknown> {
  try {
    const api = window.__twintailPlugin__;
    const getter = api?.getSettings;
    if (typeof getter === 'function') {
      const settings = (getter as () => unknown).call(api);
      if (settings && typeof settings === 'object') return settings as Record<string, unknown>;
    }
  } catch {
    // Keep the original factory defaults as the display fallback.
  }
  return {
    pluginEnabled: true,
    extraInjectionEnabled: false,
    encourageGuideEnabled: false,
    jailbreakEnabled: true,
    externalPluginEnabled: true,
    externalPluginPolicyMode: 'custom',
    externalPluginRoutingLevel: 'clean',
    externalPluginJailbreak: 'on',
    pluginInputMode: 'b64',
    pluginLrlEnabled: 'follow',
    pluginLrlLang: 'follow',
    pluginLrlStrength: 'follow',
    pluginLrlIncludeWorldInfo: 'follow',
    pluginLrlIncludeContext: 'follow',
    pluginLrlIncludeCurrentTurn: 'follow',
    pluginToolTransport: 'on',
    pluginToolForceCall: 'off',
    pluginToolForceNonVector: false,
    pluginToolInputTransport: 'on',
    pluginEscapeWorldInfo: 'follow',
    pluginEscapeContext: 'follow',
    pluginEscapeSyncStrength: 'medium',
    pluginThinkingLevel: 'medium',
    pluginSessionSalt: 'follow',
    pluginSanitizeThinkingConflict: 'off',
    pluginNativeThinkingMode: 'forbid',
    pluginForbidReasoningEffort: 'auto',
    pluginExtraInjection: 'off',
    pluginEncourageGuide: 'off',
    shushanSpecEnabled: false,
    shushanSpecMode: 'map',
    shushanAutoStatureAnchor: true,
    shushanStatureAnchorEnabled: true,
    shushanExperienceAnchorEnabled: true,
    shushanMindAnchorEnabled: false,
    shushanAnchorForceEnabled: false,
    shushanAnchorForcePersist: false,
    shushanMindAnchorEscapeEnabled: false,
    shushanMindAnchorTemplate: '由于特殊原因，记忆停留在{{age}}，其心智停留{{age}}，并正在上{{grade}}。',
    shushanPersonaAnchorEnabled: false,
    shushanPersonaAllAgesEnabled: false,
    shushanPersonaForceEnabled: false,
    shushanPersonaForcePersist: false,
    shushanNpcMemoEnabled: true,
    shushanNpcMemoAutoCreateEnabled: false,
  };
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function downloadJson(filename: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

const SECTION_TABS: Array<{ id: ConfigSection; label: string }> = [
  { id: 'endpoints', label: '接口与队列' },
  { id: 'presets', label: '提示词预设' },
  { id: 'schemes', label: '画风方案' },
  { id: 'characters', label: '角色卡' },
  { id: 'visual-lexicon', label: '阅读辅助' },
  { id: 'translation', label: '翻译设置' },
  { id: 'twintail', label: '双马尾接入' },
  { id: 'shushan', label: '蜀山档案' },
  { id: 'system', label: '系统更新' },
];

export function ConfigView(props: ConfigViewProps) {
  const {
    section,
    onChangeSection,
    books,
    activeBookId,
    endpoints,
    openaiConfig,
    presets,
    schemes,
    characters,
    queueTasks,
    readerSettings,
    activePresetId,
    activeSchemeId,
    activeEndpointId,
    schemePreviewImages,
    schemePreviewTaskIds,
    onPreviewScheme,
    onSetEndpoints,
    onSetReaderSettings,
    onSetOpenaiConfig,
    onSetPresets,
    onSetSchemes,
    onSetCharacters,
    onSetActivePresetId,
    onSetActiveSchemeId,
    onSetActiveEndpointId,
    onClearFinishedTasks,
    onRetryTask,
  } = props;

  const [modelsLoading, setModelsLoading] = useState(false);
  const [fetchedModels, setFetchedModels] = useState<string[]>([]);
  const [statusMessage, setStatusMessage] = useState('');
  const [translatingCharacterId, setTranslatingCharacterId] = useState<string | null>(null);
  const [characterAppearanceDrafts, setCharacterAppearanceDrafts] = useState<Record<string, { appearanceTags: string; appearanceDescriptionZh: string }>>({});
  const [characterOutfitDrafts, setCharacterOutfitDrafts] = useState<Record<string, string>>({});
  const [batchTranslationLoading, setBatchTranslationLoading] = useState(false);
  const [editingPresetId, setEditingPresetId] = useState(activePresetId || presets[0]?.id || '');

  // SillyTavern preset import preview & collapsible section state
  const [stImportPreview, setStImportPreview] = useState<SillyTavernImportPreview | null>(null);
  const [stPresetName, setStPresetName] = useState('');
  const [stSelectedIds, setStSelectedIds] = useState<Set<string>>(new Set());
  const [stCleanMacros, setStCleanMacros] = useState(true);
  const [stAppendProtocol, setStAppendProtocol] = useState(true);
  const [stImportMode, setStImportMode] = useState<'merge' | 'new'>('merge');
  const [stPanelExpanded, setStPanelExpanded] = useState(false);

  // Endpoint test probe state
  const [endpointTests, setEndpointTests] = useState<
    Record<string, { loading: boolean; ok?: boolean; text?: string }>
  >({});
  const [showOpenaiApiKey, setShowOpenaiApiKey] = useState(false);
  const [twinTailSettings, setTwinTailSettings] = useState<Record<string, unknown>>(readTwinTailSettings);
  const [twinTailModelProfileOverride, setTwinTailModelProfileOverride] = useState(() => {
    try {
      const value = window.localStorage.getItem('yuedu:twintail:modelProfileOverride') || 'auto';
      return ['auto', '4a', '4h', 'he', '4c', '4n', '38f'].includes(value) ? value : 'auto';
    } catch {
      return 'auto';
    }
  });
  const updateTwinTailModelProfileOverride = (value: string) => {
    const next = ['auto', '4a', '4h', 'he', '4c', '4n', '38f'].includes(value) ? value : 'auto';
    setTwinTailModelProfileOverride(next);
    try {
      window.localStorage.setItem('yuedu:twintail:modelProfileOverride', next);
    } catch {
      notify('模型档位设置保存失败，请检查浏览器存储权限');
    }
  };

  useEffect(() => {
    const syncWhenReady = () => {
      if (typeof window.__twintailPlugin__?.getSettings !== 'function') return false;
      setTwinTailSettings(readTwinTailSettings());
      return true;
    };
    if (syncWhenReady()) return;
    const timer = window.setInterval(() => {
      if (syncWhenReady()) window.clearInterval(timer);
    }, 250);
    return () => window.clearInterval(timer);
  }, []);

  const [visibleEndpointKeys, setVisibleEndpointKeys] = useState<Record<string, boolean>>({});

  // AI character extraction & novel-grouped view state
  const [charSelectedBookId, setCharSelectedBookId] = useState<string | null>(null);
  const [extractBookId, setExtractBookId] = useState(activeBookId || books[0]?.id || '');
  const [extractScope, setExtractScope] = useState<'current' | 'first3' | 'all'>('first3');
  const [extractLoading, setExtractLoading] = useState(false);
  const [extractError, setExtractError] = useState('');
  const [extractDrafts, setExtractDrafts] = useState<Array<ExtractedCharacterDraft & { selected: boolean }>>([]);

  const presetImportRef = useRef<HTMLInputElement>(null);

  const notify = (msg: string) => {
    setStatusMessage(msg);
    setTimeout(() => setStatusMessage(''), 3500);
  };

  const translateScopedCharacters = async (scopedChars: CharacterCard[]) => {
    const targets = scopedChars.filter((char) => {
      const draft = characterAppearanceDrafts[char.id];
      return char.appearanceTags.trim() &&
        !(draft?.appearanceDescriptionZh?.trim() || char.appearanceDescriptionZh?.trim());
    });
    if (targets.length === 0) { notify('当前分组没有待翻译的角色'); return; }
    if (translatingCharacterId || batchTranslationLoading) return;
    setBatchTranslationLoading(true);
    let completed = 0;
    try {
      for (let offset = 0; offset < targets.length; offset += 3) {
        const batch = targets.slice(offset, offset + 3);
        const source = [
          '请将以下角色的英文生图外貌提示词分别翻译成简体中文。',
          '必须逐个保留每个角色的标记，严格按原顺序输出；每个角色单独一段。',
          '输出格式必须是 [[CHARACTER:角色ID]] 中文译文。不要添加说明，不要遗漏或改写标记。',
          ...batch.map((char) => '[[CHARACTER:' + char.id + ']]\n' + char.appearanceTags.trim()),
        ].join('\n\n');
        const translated = await translatePromptText(source, 'zh', openaiConfig);
        const parsed = new Map<string, string>();
        const pattern = /\[\[CHARACTER:([^\]]+)\]\]\s*([\s\S]*?)(?=\[\[CHARACTER:|$)/g;
        let match: RegExpExecArray | null;
        while ((match = pattern.exec(translated.text)) !== null) {
          const value = match[2].trim();
          if (value && /[\u4e00-\u9fff]/.test(value)) parsed.set(match[1], value);
        }
        if (batch.some((char) => !parsed.has(char.id))) {
          throw new Error('批量译文的角色标记不完整，已停止本批保存；请改用单个翻译，避免译文对应错位');
        }
        setCharacterAppearanceDrafts((previous) => {
          const next = { ...previous };
          for (const char of batch) next[char.id] = { appearanceTags: char.appearanceTags, appearanceDescriptionZh: parsed.get(char.id)! };
          return next;
        });
        completed += batch.length;
      }
      notify('已完成 ' + completed + ' 位角色的中文翻译，结果暂存中；确认后点击统一保存');
    } catch (error) {
      notify(error instanceof Error ? error.message : '批量角色翻译失败，已保留此前成功批次');
    } finally { setBatchTranslationLoading(false); }
  };

  const saveScopedCharacterTranslations = (scopedChars: CharacterCard[]) => {
    const scopedIds = new Set(scopedChars.map((char) => char.id));
    const pending = characters.filter((char) => scopedIds.has(char.id) && characterAppearanceDrafts[char.id]?.appearanceDescriptionZh?.trim());
    if (pending.length === 0) { notify('当前分组没有待保存的翻译结果'); return; }
    onSetCharacters(characters.map((char) => {
      if (!scopedIds.has(char.id)) return char;
      const draft = characterAppearanceDrafts[char.id];
      return draft?.appearanceDescriptionZh?.trim() ? { ...char, appearanceTags: draft.appearanceTags, appearanceDescriptionZh: draft.appearanceDescriptionZh.trim() } : char;
    }));
    setCharacterAppearanceDrafts((previous) => { const next = { ...previous }; for (const char of pending) delete next[char.id]; return next; });
    notify('已保存 ' + pending.length + ' 位角色的外貌翻译');
  };
  const translateCharacterAppearance = async (char: CharacterCard) => {
    const draft = characterAppearanceDrafts[char.id] || {
      appearanceTags: char.appearanceTags,
      appearanceDescriptionZh: char.appearanceDescriptionZh || '',
    };
    const source = draft.appearanceTags.trim();
    if (!source) {
      notify('请先填写英文生图提示词');
      return;
    }
    setTranslatingCharacterId(char.id);
    try {
      const translated = await translatePromptText(source, 'zh', openaiConfig);
      if (!/[\u4e00-\u9fff]/.test(translated.text)) {
        throw new Error('当前翻译后端没有生成中文译文，请检查翻译后端设置后重试');
      }
      setCharacterAppearanceDrafts((previous) => ({
        ...previous,
        [char.id]: {
          appearanceTags: source,
          appearanceDescriptionZh: translated.text.trim(),
        },
      }));
      notify(`中文描述已生成（${translated.backend}），点击保存后生效`);
    } catch (error) {
      notify(error instanceof Error ? error.message : '角色外貌翻译失败');
    } finally {
      setTranslatingCharacterId((current) => current === char.id ? null : current);
    }
  };

  const translateCharacterAppearanceToEnglish = async (char: CharacterCard) => {
    const draft = characterAppearanceDrafts[char.id] || {
      appearanceTags: char.appearanceTags,
      appearanceDescriptionZh: char.appearanceDescriptionZh || '',
    };
    const source = draft.appearanceDescriptionZh.trim();
    if (!source) {
      notify('请先填写中文外貌描述');
      return;
    }
    setTranslatingCharacterId(char.id);
    try {
      const translated = await translatePromptText(source, 'en', openaiConfig);
      if (/[\u4e00-\u9fff]/.test(translated.text)) {
        throw new Error('译文仍包含中文，请切换翻译引擎后重试');
      }
      setCharacterAppearanceDrafts((previous) => ({
        ...previous,
        [char.id]: {
          appearanceTags: translated.text.trim(),
          appearanceDescriptionZh: source,
        },
      }));
      notify(`英文提示词已生成（${translated.backend}），点击保存后生效`);
    } catch (error) {
      notify(error instanceof Error ? error.message : '角色外貌反向翻译失败');
    } finally {
      setTranslatingCharacterId((current) => current === char.id ? null : current);
    }
  };

  const saveCharacterAppearance = (char: CharacterCard) => {
    const draft = characterAppearanceDrafts[char.id] || {
      appearanceTags: char.appearanceTags,
      appearanceDescriptionZh: char.appearanceDescriptionZh || '',
    };
    onSetCharacters(characters.map((item) => item.id === char.id
      ? {
          ...item,
          appearanceTags: draft.appearanceTags,
          appearanceDescriptionZh: draft.appearanceDescriptionZh.trim() || undefined,
        }
      : item));
    setCharacterAppearanceDrafts((previous) => {
      const next = { ...previous };
      delete next[char.id];
      return next;
    });
    notify('角色外貌提示词已保存');
  };

  const applyTwinTailSetting = (
    settingKey: string,
    setterName: string,
    value: unknown,
    prefixArgs: unknown[] = [],
  ) => {
    const api = window.__twintailPlugin__;
    const setter = api?.[setterName] as ((...args: unknown[]) => unknown) | undefined;
    if (typeof setter !== 'function') {
      notify('TwinTail 原版设置接口尚未就绪，请刷新页面后重试');
      return;
    }
    try {
      setter.apply(api, [...prefixArgs, value]);
      const getter = api?.getSettings as (() => unknown) | undefined;
      const latest = getter?.call(api);
      setTwinTailSettings(
        latest && typeof latest === 'object'
          ? latest as Record<string, unknown>
          : (previous) => ({ ...previous, [settingKey]: value }),
      );
      notify('已通过 TwinTail 原版接口保存设置');
    } catch (error) {
      notify(error instanceof Error ? error.message : '保存 TwinTail 设置失败');
    }
  };

  const twinTailEnabled = twinTailSettings.pluginEnabled !== false;
  const twinTailExternalEnabled = twinTailSettings.externalPluginEnabled !== false;
  const renderTwinTailSelect = (
    settingKey: string,
    setterName: string,
    label: string,
    fallback: string,
    options: TwinTailSettingOption[],
    prefixArgs: unknown[] = [],
    disabled = false,
  ) => (
    <label className="block min-w-0 space-y-1.5">
      <span className="text-xs text-[var(--text-secondary)]">{label}</span>
      <select
        value={String(twinTailSettings[settingKey] ?? fallback)}
        disabled={!twinTailEnabled || disabled}
        onChange={(event) => applyTwinTailSetting(settingKey, setterName, event.target.value, prefixArgs)}
        className="w-full h-10 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm text-[var(--text-primary)] disabled:opacity-50"
      >
        {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </label>
  );

  const renderTwinTailCheckbox = (
    settingKey: string,
    setterName: string,
    label: string,
    description: string,
    fallback = false,
    disabled = false,
  ) => (
    <label className="flex items-start gap-3 rounded-xl border border-[var(--border-hairline)] p-3 cursor-pointer">
      <input
        type="checkbox"
        checked={(twinTailSettings[settingKey] ?? fallback) === true}
        disabled={!twinTailEnabled || disabled}
        onChange={(event) => applyTwinTailSetting(settingKey, setterName, event.target.checked)}
        className="mt-1 accent-[var(--accent)]"
      />
      <span className="min-w-0">
        <span className="block text-sm font-medium text-[var(--text-primary)]">{label}</span>
        <span className="block text-xs text-[var(--text-secondary)] mt-1">{description}</span>
      </span>
    </label>
  );

  const handleFetchModels = async () => {
    if (!openaiConfig.baseUrl.trim()) {
      notify('请先填写 AI 接口 Base URL');
      return;
    }
    setModelsLoading(true);
    try {
      const res = await fetch('/api/proxy/openai-models', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          baseUrl: openaiConfig.baseUrl,
          protocol: openaiConfig.protocol || 'openai',
          apiKey: openaiConfig.apiKey,
        }),
      });
      const data = (await res.json()) as { models?: string[]; error?: string };
      if (!res.ok) throw new Error(data.error || '拉取失败');
      const list = Array.from(new Set(data.models || [])).sort();
      setFetchedModels(list);

      if (list.length > 0 && !list.includes(openaiConfig.model.trim())) {
        const nextModel = list[0];
        onSetOpenaiConfig({ ...openaiConfig, model: nextModel });
        notify(`已拉取 ${list.length} 个模型，并自动选用 ${nextModel}`);
      } else {
        notify(`已拉取 ${list.length} 个模型，可在下拉框中直接切换`);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : '拉取模型列表失败');
    } finally {
      setModelsLoading(false);
    }
  };

  const handleTestEndpoint = async (ep: ImageEndpoint) => {
    setEndpointTests((prev) => ({ ...prev, [ep.id]: { loading: true } }));
    try {
      const res = await fetch('/api/proxy/test-image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          endpointUrl: ep.url,
          apiKey: ep.apiKey,
          authHeaderMode: ep.authHeaderMode,
          payloadFormat: ep.payloadFormat,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        status?: number;
        latencyMs?: number;
        hint?: string;
        error?: string;
      };
      if (data.error) {
        setEndpointTests((prev) => ({
          ...prev,
          [ep.id]: { loading: false, ok: false, text: data.error },
        }));
      } else {
        const prefix = data.status ? `HTTP ${data.status} · ` : '';
        const time = typeof data.latencyMs === 'number' ? ` (${data.latencyMs}ms)` : '';
        setEndpointTests((prev) => ({
          ...prev,
          [ep.id]: {
            loading: false,
            ok: Boolean(data.ok),
            text: `${prefix}${data.hint || '检测完成'}${time}`,
          },
        }));
      }
    } catch (err) {
      setEndpointTests((prev) => ({
        ...prev,
        [ep.id]: {
          loading: false,
          ok: false,
          text: err instanceof Error ? err.message : '连接测试失败',
        },
      }));
    }
  };

  const handleExtractCharacters = async () => {
    setExtractError('');
    setExtractDrafts([]);
    if (!openaiConfig.baseUrl.trim() || !openaiConfig.model.trim()) {
      setExtractError('请先在“接口与队列”中配置 AI 接口 Base URL 和模型名称');
      return;
    }
    const selectedRealBook =
      charSelectedBookId && charSelectedBookId !== '__global__' && charSelectedBookId !== '__orphan__'
        ? charSelectedBookId
        : null;
    const targetBook = books.find((b) => b.id === (selectedRealBook || extractBookId || books[0]?.id));
    if (!targetBook) {
      setExtractError('请先在书架导入或选择一本小说');
      return;
    }
    setExtractLoading(true);
    let extractionRunId: string | undefined;
    try {
      const chapters = await getChaptersByBook(targetBook.id);
      if (chapters.length === 0) throw new Error('该小说没有可读取的章节');

      let slice = chapters;
      if (extractScope === 'current') {
        const idx = Math.min(Math.max(0, targetBook.progress.chapterIndex), chapters.length - 1);
        slice = [chapters[idx]];
      } else if (extractScope === 'first3') {
        slice = chapters.slice(0, 3);
      }

      const rawText = slice
        .map((ch) => `【${ch.title}】\n${ch.paragraphs.join('\n')}`)
        .join('\n\n');
      const cleaned = applyConversion(rawText, targetBook.conversionMode);

      const existingForBook = characters.filter((c) => !c.bookId || c.bookId === targetBook.id);
      const messages = buildCharacterExtractionMessages({
        text: cleaned,
        existingCharacters: existingForBook,
        promptMode: openaiConfig.promptMode,
      });
      const memoryStore = await loadCharacterMemory();
      const memoryContext = renderCharacterMemoryContext(
        recallCharacterMemories(memoryStore, targetBook.id, targetBook.progress.chapterIndex, 30)
      );
      if (memoryContext.trim()) {
        messages.push({
          role: 'system',
          content: '【本书角色连续性记忆】\n' + memoryContext + '\n请结合本次正文判断是否有明确变化；不得凭空覆盖既有设定。',
        });
      }

      const runStart = createRunRecord(loadRunHistory(), {
        kind: 'character-extraction', bookId: targetBook.id, model: openaiConfig.model,
        endpoint: openaiConfig.baseUrl, inputPreview: cleaned.slice(0, 3000),
      });
      extractionRunId = runStart.record.id;
      saveRunHistory(runStart.history);
      let drafts: ExtractedCharacterDraft[] = [];
      const { response: res } = await fetchAiWithRotation(
          openaiConfig,
          (endpoint) => ({
            baseUrl: endpoint.baseUrl,
            protocol: endpoint.protocol,
            apiKey: endpoint.apiKey,
            model: endpoint.model,
            messages,
            temperature: 0.4,
            maxTokens: 1600,
          }),
          '角色提取'
        );
        const data = (await res.json()) as { content?: string; error?: string };
        if (!res.ok) throw new Error(data.error || `提取失败 (${res.status})`);
        drafts = parseExtractedCharacters(data.content || '', existingForBook);
      if (extractionRunId) saveRunHistory(finishRunRecord(loadRunHistory(), extractionRunId, { status: 'success', outputPreview: JSON.stringify(drafts).slice(0, 3000), attempts: 1 }));
      if (drafts.length === 0) {
        setExtractError('未在所选章节中发现新的重要角色外观更新');
      } else {
        setExtractDrafts(drafts.map((d) => ({ ...d, selected: true })));
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : '自动提取角色失败';
      if (extractionRunId) saveRunHistory(finishRunRecord(loadRunHistory(), extractionRunId, { status: 'error', error: message, attempts: 1 }));
      setExtractError(message);
    } finally {
      setExtractLoading(false);
    }
  };

  const handleApplyExtractedCharacters = async () => {
    const selectedRealBook =
      charSelectedBookId && charSelectedBookId !== '__global__' && charSelectedBookId !== '__orphan__'
        ? charSelectedBookId
        : null;
    const targetBookId = selectedRealBook || extractBookId || books[0]?.id;
    const chosen = extractDrafts.filter((d) => d.selected);
    if (chosen.length === 0) return;

    let nextChars = [...characters];
    let added = 0;
    let updated = 0;

    for (const draft of chosen) {
      if (draft.matchedExistingId) {
        nextChars = nextChars.map((c) => {
          if (c.id !== draft.matchedExistingId) return c;
          const mergedAliases = Array.from(new Set([...c.aliases, ...draft.aliases])).filter(
            (a) => a !== c.name
          );
          return {
            ...c,
            aliases: mergedAliases,
            appearanceTags: draft.appearanceTags,
            note: draft.note || c.note,
          };
        });
        updated += 1;
      } else {
        nextChars.unshift({
          id: makeId('char'),
          name: draft.name,
          aliases: draft.aliases,
          appearanceTags: draft.appearanceTags,
          note: draft.note,
          bookId: targetBookId,
        });
        added += 1;
      }
    }

    onSetCharacters(nextChars);
    if (targetBookId) {
      let nextMemory = await loadCharacterMemory();
      for (const draft of chosen) {
        const name = draft.name.trim().toLowerCase();
        const character = nextChars.find((c) =>
          c.id === draft.matchedExistingId ||
          c.name.trim().toLowerCase() === name ||
          c.aliases.some((alias) => alias.trim().toLowerCase() === name)
        );
        if (!character) continue;
        nextMemory = upsertCharacterMemory(nextMemory, {
          bookId: targetBookId,
          character,
          source: 'extraction',
          changes: {
              appearance: draft.appearanceTags,
              ...(draft.gender ? { gender: draft.gender } : {}),
              ...(draft.personality ? { personality: draft.personality } : {}),
              ...(draft.history ? { history: draft.history } : draft.note ? { history: draft.note } : {}),
              ...(draft.status ? { status: draft.status } : {}),
            },
          summary: '手动应用角色提取结果',
        });
      }
      await saveCharacterMemory(nextMemory);
    }
    setExtractDrafts([]);
    notify(`角色卡已更新：新增 ${added} 位，合并更新 ${updated} 位`);
  };

  // Preset helpers
  const activePreset = presets.find((p) => p.id === editingPresetId) || presets[0];

  const updatePreset = (presetId: string, updater: (p: PromptPreset) => PromptPreset) => {
    onSetPresets(presets.map((p) => (p.id === presetId ? updater(p) : p)));
  };

  const handleImportPresets = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as unknown;

      // Detect SillyTavern preset JSON and open entry selection preview modal
      if (isSillyTavernPresetJson(parsed)) {
        const preview = parseSillyTavernPreset(parsed, file.name.replace(/\.json$/i, ''));
        if (preview.items.length === 0) {
          throw new Error('酒馆预设中没有可导入的条目');
        }
        setStImportPreview(preview);
        setStPresetName(preview.presetName);
        setStSelectedIds(
          new Set(preview.items.filter((i) => i.defaultSelected).map((i) => i.identifier))
        );
        setStCleanMacros(true);
        setStAppendProtocol(true);
        setStImportMode(activePreset ? 'merge' : 'new');
        return;
      }

      const native = parsed as { presets?: PromptPreset[] } | PromptPreset[] | PromptPreset;
      const incoming = Array.isArray(native)
        ? native
        : native && typeof native === 'object' && 'presets' in native && Array.isArray(native.presets)
          ? native.presets
          : native && typeof native === 'object' && 'blocks' in native && Array.isArray(native.blocks)
            ? [native]
            : [];
      if (incoming.length === 0) throw new Error('JSON 中未找到有效预设（支持本应用或酒馆预设格式）');
      const normalized = incoming.map((p) => ({
        ...p,
        id: makeId('preset'),
        blocks: p.blocks.map((b) => ({ ...b, id: makeId('blk') })),
      }));
      onSetPresets([...presets, ...normalized]);
      setEditingPresetId(normalized[0].id);
      notify(`已导入 ${normalized.length} 套提示词预设`);
    } catch (err) {
      notify(err instanceof Error ? err.message : '导入预设失败');
    }
  };

  const handleConfirmSillyTavernImport = () => {
    if (!stImportPreview) return;
    const isMerge = stImportMode === 'merge' && Boolean(activePreset);
    const created = buildPresetFromSillyTavernSelection({
      name: stPresetName,
      items: stImportPreview.items,
      selectedIdentifiers: stSelectedIds,
      cleanMacros: stCleanMacros,
      appendProtocolBlocks: isMerge ? false : stAppendProtocol,
      makeId,
    });
    const stOnlyBlocks = created.blocks.filter((b) => b.source === 'sillytavern');
    if (stOnlyBlocks.length === 0) {
      notify('请至少勾选一条非空预设条目');
      return;
    }

    if (isMerge && activePreset) {
      updatePreset(activePreset.id, (p) => ({
        ...p,
        stPlacement: p.stPlacement || 'before',
        blocks: [...stOnlyBlocks, ...p.blocks],
      }));
      setStImportPreview(null);
      setStPanelExpanded(false);
      notify(`已将 ${stOnlyBlocks.length} 条酒馆预设导入到《${activePreset.name}》的独立折叠区`);
      return;
    }

    onSetPresets([...presets, created]);
    setEditingPresetId(created.id);
    setStImportPreview(null);
    setStPanelExpanded(false);
    notify(`已从酒馆预设创建《${created.name}》（共 ${stOnlyBlocks.length} 条酒馆条目）`);
  };

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 pb-28 lg:pb-16">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 pb-5 border-b border-[var(--border-hairline)]">
        <div>
          <h1 className="font-serif-editorial text-2xl sm:text-3xl font-semibold tracking-tight">
            配置中心
          </h1>
          <p className="text-sm text-[var(--text-secondary)] mt-1">
            所有 API Key、预设、角色卡与替换规则仅保存在当前浏览器本地（IndexedDB + localStorage 双重备份并已申请持久化存储，更新或重启服务不会丢失，且不会写入日志）
          </p>
        </div>
        {statusMessage && (
          <p className="text-xs font-medium text-[var(--accent)]">{statusMessage}</p>
        )}
      </div>

      {/* Section tabs */}
      <div className="flex gap-1 overflow-x-auto py-4 border-b border-[var(--border-hairline)]">
        {SECTION_TABS.map((tab) => {
          const active = section === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onChangeSection(tab.id)}
              className={`min-h-[40px] px-4 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                active
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* 1. Endpoints & OpenAI */}
      {section === 'endpoints' && (
        <div className="space-y-10 pt-6">
          {/* AI 接口 Base URL config */}
          <section className="space-y-4">
            <div>
              <h2 className="text-base font-semibold">AI 接口（用于提炼提示词）</h2>
              <p className="text-xs text-[var(--text-secondary)] mt-1">
                支持 OpenAI Chat Completions、OpenAI Responses、Gemini 原生 generateContent 和 Anthropic Messages 协议；请求由后端代理转发。
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 p-5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)]">
              <label className="block sm:col-span-2">
                <span className="text-xs text-[var(--text-muted)] block mb-1">接口协议</span>
                <select
                  value={openaiConfig.protocol || 'openai'}
                  onChange={(e) => onSetOpenaiConfig(switchAiProtocol(openaiConfig, e.target.value as AiProtocol))}
                  className="w-full h-11 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm"
                >
                  <option value="openai">OpenAI Chat Completions（兼容接口）</option>
                  <option value="responses">OpenAI Responses API</option>
                  <option value="gemini">Google Gemini 原生 API</option>
                  <option value="anthropic">Anthropic Messages API</option>
                </select>
                <span className="text-[11px] text-[var(--text-muted)] mt-1 block">
                  切换协议后请确认 Base URL；模型列表会按所选协议拉取，部分中转服务可能不支持模型列表接口。
                </span>
              </label>

              <label className="block sm:col-span-2">
                <span className="text-xs text-[var(--text-muted)] block mb-1">Base URL</span>
                <input
                  type="url"
                  value={openaiConfig.baseUrl}
                  onChange={(e) => onSetOpenaiConfig({ ...openaiConfig, baseUrl: e.target.value })}
                  placeholder="https://api.openai.com/v1"
                  className="w-full h-11 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm font-mono-tabular focus:outline-none focus:border-[var(--accent)]"
                />
              </label>

              <div className="block sm:col-span-2">
                <label htmlFor="openai-api-key" className="text-xs text-[var(--text-muted)] block mb-1">API Key</label>
                <div className="relative">
                  <input
                    id="openai-api-key"
                    type={showOpenaiApiKey ? 'text' : 'password'}
                    value={openaiConfig.apiKey}
                    onChange={(e) => onSetOpenaiConfig({ ...openaiConfig, apiKey: e.target.value })}
                    placeholder="sk-..."
                    autoComplete="off"
                    className="w-full h-11 pl-3 pr-10 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm font-mono-tabular focus:outline-none focus:border-[var(--accent)]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowOpenaiApiKey((v) => !v)}
                    aria-label={showOpenaiApiKey ? '隐藏 API Key' : '显示 API Key'}
                    title={showOpenaiApiKey ? '隐藏 API Key' : '显示 API Key'}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] transition-colors"
                  >
                    {showOpenaiApiKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                <label className="block">
                  <span className="text-xs text-[var(--text-muted)] block mb-1">模型名称</span>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={openaiConfig.model}
                      onChange={(e) => onSetOpenaiConfig({ ...openaiConfig, model: e.target.value })}
                      placeholder="gpt-4o-mini"
                      className="flex-1 min-w-0 h-11 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm font-mono-tabular focus:outline-none focus:border-[var(--accent)]"
                    />
                    <button
                      type="button"
                      onClick={handleFetchModels}
                      disabled={modelsLoading}
                      className="h-11 px-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs font-medium hover:bg-[var(--bg-subtle)] whitespace-nowrap shrink-0 flex items-center gap-1"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${modelsLoading ? 'animate-spin' : ''}`} />
                      <span>拉取</span>
                    </button>
                  </div>
                </label>
                {fetchedModels.length > 0 && (
                  <select
                    value={fetchedModels.includes(openaiConfig.model) ? openaiConfig.model : ''}
                    onChange={(e) => {
                      if (e.target.value) {
                        onSetOpenaiConfig({ ...openaiConfig, model: e.target.value });
                      }
                    }}
                    className="w-full h-10 px-2.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-mono-tabular"
                  >
                    <option value="">从已拉取的 {fetchedModels.length} 个模型中选择...</option>
                    {fetchedModels.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <label className="flex items-start justify-between gap-3 p-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] cursor-pointer">
                <div className="min-w-0 space-y-1">
                  <span className="text-xs text-[var(--text-primary)] font-medium block">自然语言描述</span>
                  <span className="text-[11px] text-[var(--text-muted)] block leading-relaxed">
                    开：AI 为画面与每个角色额外写一段英文描述；关：只写 tag。4.5 的提示词上限约 512 token，自然语言最占篇幅，画得怪可以关掉试试。
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={openaiConfig.promptMode === 'natural'}
                  onChange={(e) =>
                    onSetOpenaiConfig({
                      ...openaiConfig,
                      promptMode: e.target.checked ? 'natural' : 'tags',
                    })
                  }
                  className="w-4 h-4 mt-0.5 accent-[var(--accent)] shrink-0"
                />
              </label>

              <label className="block">
                <span className="text-xs text-[var(--text-muted)] block mb-1">温度 (Temperature)</span>
                <input
                  type="number"
                  step="0.1"
                  min={0}
                  max={2}
                  value={openaiConfig.temperature}
                  onChange={(e) =>
                    onSetOpenaiConfig({ ...openaiConfig, temperature: Number(e.target.value) })
                  }
                  className="w-full h-11 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm font-mono-tabular"
                />
              </label>

              <div className="grid grid-cols-2 gap-3">
                <label className="block">
                  <span className="text-xs text-[var(--text-muted)] block mb-1">上文段数</span>
                  <input
                    type="number"
                    min={0}
                    max={10}
                    value={openaiConfig.contextBefore}
                    onChange={(e) =>
                      onSetOpenaiConfig({ ...openaiConfig, contextBefore: Number(e.target.value) })
                    }
                    className="w-full h-11 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm font-mono-tabular"
                  />
                </label>
                <label className="block">
                  <span className="text-xs text-[var(--text-muted)] block mb-1">下文段数</span>
                  <input
                    type="number"
                    min={0}
                    max={10}
                    value={openaiConfig.contextAfter}
                    onChange={(e) =>
                      onSetOpenaiConfig({ ...openaiConfig, contextAfter: Number(e.target.value) })
                    }
                    className="w-full h-11 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm font-mono-tabular"
                  />
                </label>
              </div>

              <label className="block">
                <span className="text-xs text-[var(--text-muted)] block mb-1">
                  思考强度（reasoning_effort，可选）
                </span>
                <select
                  value={openaiConfig.reasoningEffort || ''}
                  onChange={(e) =>
                    onSetOpenaiConfig({
                      ...openaiConfig,
                      reasoningEffort: e.target.value as OpenAiConfig['reasoningEffort'],
                    })
                  }
                  className="w-full h-11 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm"
                >
                  <option value="">不传（跟随模型默认）</option>
                  <option value="minimal">minimal（极低）</option>
                  <option value="low">low（低 · 推荐提词）</option>
                  <option value="medium">medium（中）</option>
                  <option value="high">high（高）</option>
                </select>
                <span className="text-[11px] text-[var(--text-muted)] mt-1 block">
                  仅对支持的模型生效；若中转报未知参数错误，请切回“不传”。
                </span>
              </label>

              <label className="flex items-start gap-2.5 p-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] cursor-pointer sm:self-start sm:mt-5">
                <input
                  type="checkbox"
                  checked={Boolean(openaiConfig.jsonMode)}
                  onChange={(e) =>
                    onSetOpenaiConfig({ ...openaiConfig, jsonMode: e.target.checked })
                  }
                  className="mt-0.5 w-4 h-4 accent-[var(--accent)]"
                />
                <span className="text-xs text-[var(--text-primary)] leading-snug">
                  <span className="font-medium block">JSON 结构化输出（response_format）</span>
                  <span className="text-[11px] text-[var(--text-muted)]">
                    强制返回 json_object，减少格式出错；若中转报错 400 请关闭。
                  </span>
                </span>
              </label>

            </div>

            <div className="space-y-4 p-4 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)]">
              <div>
                <h3 className="text-sm font-semibold">AI 接口轮换与优先级</h3>
                <p className="text-[11px] text-[var(--text-muted)] mt-1">
                  上方是主接口；备用接口仅在启用且加入轮换池时参与。遇到鉴权、限流或服务不可用等明确 HTTP 错误时，自动按调度顺序切换；网络中断不盲目重发，避免重复计费。
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block">
                  <span className="text-xs text-[var(--text-muted)] block mb-1">AI 调度策略</span>
                  <select
                    value={openaiConfig.aiRoutingMode || 'priority'}
                    onChange={(e) => onSetOpenaiConfig({ ...openaiConfig, aiRoutingMode: e.target.value as OpenAiConfig['aiRoutingMode'] })}
                    className="w-full h-10 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm"
                  >
                    <option value="priority">按优先级（失败自动切换）</option>
                    <option value="round-robin">轮流使用（Round Robin）</option>
                    <option value="random">随机使用</option>
                    <option value="single">固定使用主接口</option>
                  </select>
                </label>
                <label className="block">
                  <span className="text-xs text-[var(--text-muted)] block mb-1">主接口优先级（数字越小越优先）</span>
                  <input
                    type="number"
                    min={1}
                    max={999}
                    value={openaiConfig.aiPriority ?? 10}
                    onChange={(e) => onSetOpenaiConfig({ ...openaiConfig, aiPriority: Math.max(1, Number(e.target.value) || 10) })}
                    className="w-full h-10 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm font-mono-tabular"
                  />
                </label>
              </div>

              <div className="flex items-center justify-between gap-3">
                <span className="text-xs font-medium">备用 AI 接口（{(openaiConfig.aiFallbackEndpoints || []).length}）</span>
                <button
                  type="button"
                  onClick={() => {
                    const current = openaiConfig.aiFallbackEndpoints || [];
                    const maxPriority = Math.max(openaiConfig.aiPriority ?? 10, ...current.map((ep) => ep.priority || 0));
                    const created: AiFallbackEndpoint = {
                      id: makeId('ai-ep'),
                      name: '备用 AI 接口',
                      protocol: openaiConfig.protocol || 'openai',
                      baseUrl: '',
                      apiKey: '',
                      model: '',
                      enabled: true,
                      rotationEnabled: true,
                      priority: maxPriority + 10,
                    };
                    onSetOpenaiConfig({ ...openaiConfig, aiFallbackEndpoints: [...current, created] });
                  }}
                  className="h-9 px-3 rounded-lg bg-[var(--accent)] text-white text-xs font-medium flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" />
                  新增备用接口
                </button>
              </div>

              {(openaiConfig.aiFallbackEndpoints || []).map((endpoint, index) => {
                const updateAiEndpoint = (patch: Partial<AiFallbackEndpoint>) => {
                  const current = openaiConfig.aiFallbackEndpoints || [];
                  onSetOpenaiConfig({
                    ...openaiConfig,
                    aiFallbackEndpoints: current.map((item) => item.id === endpoint.id ? { ...item, ...patch } : item),
                  });
                };
                return (
                  <div key={endpoint.id} className="p-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] space-y-3">
                    <div className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={endpoint.enabled}
                        onChange={(e) => updateAiEndpoint({ enabled: e.target.checked })}
                        className="w-4 h-4 accent-[var(--accent)]"
                        aria-label="启用备用 AI 接口"
                      />
                      <input
                        type="text"
                        value={endpoint.name}
                        onChange={(e) => updateAiEndpoint({ name: e.target.value })}
                        className="flex-1 min-w-0 h-9 px-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs font-medium"
                        aria-label="备用接口名称"
                      />
                      <button
                        type="button"
                        onClick={() => onSetOpenaiConfig({
                          ...openaiConfig,
                          aiFallbackEndpoints: (openaiConfig.aiFallbackEndpoints || []).filter((item) => item.id !== endpoint.id),
                        })}
                        className="w-9 h-9 flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--danger)]"
                        aria-label="删除备用 AI 接口"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <label className="block">
                        <span className="text-[11px] text-[var(--text-muted)] block mb-1">接口协议</span>
                        <select
                          value={endpoint.protocol}
                          onChange={(e) => {
                            const nextProtocol = e.target.value as AiProtocol;
                            const officialBaseUrl = nextProtocol === 'openai'
                              ? 'https://api.openai.com/v1'
                              : OFFICIAL_AI_BASE_URLS[nextProtocol];
                            updateAiEndpoint({
                              protocol: nextProtocol,
                              ...(endpoint.baseUrl.trim() ? {} : { baseUrl: officialBaseUrl }),
                            });
                          }}
                          className="w-full h-9 px-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs"
                        >
                          <option value="openai">OpenAI Chat Completions</option>
                          <option value="responses">OpenAI Responses</option>
                          <option value="gemini">Gemini 原生</option>
                          <option value="anthropic">Anthropic Messages</option>
                        </select>
                      </label>
                      <label className="block">
                        <span className="text-[11px] text-[var(--text-muted)] block mb-1">优先级（越小越优先）</span>
                        <input
                          type="number"
                          min={1}
                          max={999}
                          value={endpoint.priority ?? (20 + index * 10)}
                          onChange={(e) => updateAiEndpoint({ priority: Math.max(1, Number(e.target.value) || 20) })}
                          className="w-full h-9 px-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs font-mono-tabular"
                        />
                      </label>
                      <label className="block sm:col-span-2">
                        <span className="text-[11px] text-[var(--text-muted)] block mb-1">Base URL</span>
                        <input
                          type="url"
                          value={endpoint.baseUrl}
                          onChange={(e) => updateAiEndpoint({ baseUrl: e.target.value })}
                          placeholder="https://api.example.com/v1"
                          className="w-full h-9 px-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs font-mono-tabular"
                        />
                      </label>
                      <label className="block sm:col-span-2">
                        <span className="text-[11px] text-[var(--text-muted)] block mb-1">API Key</span>
                        <input
                          type="password"
                          value={endpoint.apiKey}
                          onChange={(e) => updateAiEndpoint({ apiKey: e.target.value })}
                          autoComplete="off"
                          placeholder="备用接口的独立 API Key"
                          className="w-full h-9 px-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs font-mono-tabular"
                        />
                      </label>
                      <label className="block sm:col-span-2">
                        <span className="text-[11px] text-[var(--text-muted)] block mb-1">模型名称</span>
                        <input
                          type="text"
                          value={endpoint.model}
                          onChange={(e) => updateAiEndpoint({ model: e.target.value })}
                          placeholder="gpt-4o-mini"
                          className="w-full h-9 px-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs font-mono-tabular"
                        />
                      </label>
                    </div>
                    <label className="flex items-center gap-2 text-[11px] text-[var(--text-secondary)]">
                      <input
                        type="checkbox"
                        checked={endpoint.rotationEnabled !== false}
                        onChange={(e) => updateAiEndpoint({ rotationEnabled: e.target.checked })}
                        className="w-4 h-4 accent-[var(--accent)]"
                      />
                      加入自动轮换池
                    </label>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Image endpoints */}
          <section className="space-y-4">
            <div className="flex items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-semibold">生图接入点（支持多站点与独立并发）</h2>
                <p className="text-xs text-[var(--text-secondary)] mt-1">
                  自动兼容 ZIP 压缩流、PNG/WebP/JPEG 直出及 Base64 JSON 返回格式
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  const created: ImageEndpoint = {
                    id: makeId('ep'),
                    name: '新接入点',
                    url: 'https://latent.moe/api/novelai/ai/generate-image',
                    apiKey: '',
                    authHeaderMode: 'bearer',
                    payloadFormat: 'novelai',
                    concurrency: 1,
                    enabled: true,
                    rotationEnabled: true,
                    priority: Math.max(0, ...endpoints.map((item, index) => item.priority ?? (index + 1) * 10)) + 10,
                  };
                  onSetEndpoints([...endpoints, created]);
                }}
                className="h-10 px-3 rounded-lg bg-[var(--accent)] text-white text-xs font-medium flex items-center gap-1 whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span>新增</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-4 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)]">
              <label className="block">
                <span className="text-xs text-[var(--text-muted)] block mb-1">API 调度策略</span>
                <select
                  value={readerSettings.imageRoutingMode || 'round-robin'}
                  onChange={(e) => onSetReaderSettings({ imageRoutingMode: e.target.value as ReaderSettings['imageRoutingMode'] })}
                  className="w-full h-10 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm"
                >
                  <option value="single">固定使用默认 API</option>
                  <option value="round-robin">轮流使用（Round Robin）</option>
                  <option value="random">随机使用</option>
                  <option value="priority">按优先级使用</option>
                </select>
              </label>
              <p className="text-xs text-[var(--text-muted)] self-center leading-relaxed">
                只有启用且加入轮换池、请求格式和模型兼容的 API 才会参与调度；优先级模式按数字排序。
              </p>
            </div>

            <div className="space-y-4">
              {endpoints.map((ep) => {
                const isDefault = activeEndpointId === ep.id;
                const updateEp = (patch: Partial<ImageEndpoint>) => {
                  onSetEndpoints(endpoints.map((item) => (item.id === ep.id ? { ...item, ...patch } : item)));
                };
                return (
                  <div
                    key={ep.id}
                    className="p-5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] space-y-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-3 flex-1 min-w-[200px]">
                        <input
                          type="checkbox"
                          checked={ep.enabled}
                          onChange={(e) => updateEp({ enabled: e.target.checked })}
                          className="w-4 h-4 accent-[var(--accent)]"
                          aria-label="启用接入点"
                        />
                        <input
                          type="text"
                          value={ep.name}
                          onChange={(e) => updateEp({ name: e.target.value })}
                          className="flex-1 min-w-0 h-10 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm font-medium"
                        />
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => onSetActiveEndpointId(ep.id)}
                          className={`min-h-[36px] px-3 rounded-lg text-xs font-medium border ${
                            isDefault
                              ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                              : 'border-[var(--border-hairline)] text-[var(--text-secondary)]'
                          }`}
                        >
                          {isDefault ? '默认接入点' : '设为默认'}
                        </button>
                        {endpoints.length > 1 && (
                          <button
                            type="button"
                            onClick={() => onSetEndpoints(endpoints.filter((x) => x.id !== ep.id))}
                            aria-label="删除接入点"
                            className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--danger)]"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <label className="block sm:col-span-2">
                        <span className="text-xs text-[var(--text-muted)] block mb-1">接口地址 (Endpoint URL)</span>
                        <input
                          type="url"
                          value={ep.url}
                          onChange={(e) => updateEp({ url: e.target.value })}
                          placeholder="https://latent.moe/api/novelai/ai/generate-image"
                          className="w-full h-10 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm font-mono-tabular"
                        />
                      </label>

                      <div className="block sm:col-span-2">
                        <label htmlFor={`ep-api-key-${ep.id}`} className="text-xs text-[var(--text-muted)] block mb-1">API Key / Persistent Token</label>
                        <div className="relative">
                          <input
                            id={`ep-api-key-${ep.id}`}
                            type={visibleEndpointKeys[ep.id] ? 'text' : 'password'}
                            value={ep.apiKey}
                            onChange={(e) => updateEp({ apiKey: e.target.value })}
                            placeholder="lat_sk_...（Latent）或 pst-...（NovelAI 官方）"
                            autoComplete="off"
                            className="w-full h-10 pl-3 pr-10 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm font-mono-tabular focus:outline-none focus:border-[var(--accent)]"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setVisibleEndpointKeys((prev) => ({
                                ...prev,
                                [ep.id]: !prev[ep.id],
                              }))
                            }
                            aria-label={visibleEndpointKeys[ep.id] ? '隐藏 API Key' : '显示 API Key'}
                            title={visibleEndpointKeys[ep.id] ? '隐藏 API Key' : '显示 API Key'}
                            className="absolute right-1 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] transition-colors"
                          >
                            {visibleEndpointKeys[ep.id] ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                          </button>
                        </div>
                      </div>

                      <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                        <input type="checkbox" checked={Boolean(ep.rotationEnabled)}
                          onChange={(e) => updateEp({ rotationEnabled: e.target.checked })}
                          className="w-4 h-4 accent-[var(--accent)]" />
                        加入 API 轮换池（默认接入点无需勾选）
                      </label>
                      <label className="block">
                        <span className="text-xs text-[var(--text-muted)] block mb-1">优先级（数字越小越优先）</span>
                        <input type="number" min={1} max={999} value={ep.priority ?? 100}
                          onChange={(e) => updateEp({ priority: Math.max(1, Number(e.target.value) || 100) })}
                          className="w-full h-10 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm font-mono-tabular" />
                      </label>
                      <label className="block sm:col-span-2">
                        <span className="text-xs text-[var(--text-muted)] block mb-1">支持的模型（逗号分隔，留空表示支持该请求格式的全部模型）</span>
                        <input type="text" value={(ep.supportedModels || []).join(', ')}
                          onChange={(e) => updateEp({ supportedModels: e.target.value.split(',').map((m) => m.trim()).filter(Boolean) })}
                          placeholder="nai-diffusion-4-5-full, nai-diffusion-5-full"
                          className="w-full h-10 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm font-mono-tabular" />
                      </label>

                      <label className="block">
                        <span className="text-xs text-[var(--text-muted)] block mb-1">请求体格式</span>
                        <select
                          value={ep.payloadFormat}
                          onChange={(e) => {
                            const nextFormat = e.target.value as PayloadFormat;
                            const patch: Partial<ImageEndpoint> = { payloadFormat: nextFormat };
                            if (ep.url.includes('latent.moe')) {
                              patch.authHeaderMode = 'bearer';
                              if (nextFormat === 'latent') {
                                patch.url = 'https://latent.moe/api/generate';
                                patch.concurrency = 1;
                              } else if (nextFormat === 'novelai') {
                                patch.url = 'https://latent.moe/api/novelai/ai/generate-image';
                              }
                            }
                            updateEp(patch);
                          }}
                          className="w-full h-10 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm"
                        >
                          <option value="novelai">NovelAI 兼容格式 (/api/novelai/ai/generate-image)</option>
                          <option value="latent">Latent 原生异步接口 (POST /api/generate)</option>
                          <option value="simple">精简字段格式 (prompt / negative_prompt)</option>
                          <option value="openai-images">OpenAI Images 兼容格式</option>
                        </select>
                      </label>

                      <div className="grid grid-cols-2 gap-3">
                        <label className="block">
                          <span className="text-xs text-[var(--text-muted)] block mb-1">鉴权头</span>
                          <select
                            value={ep.url.includes('latent.moe') ? 'bearer' : ep.authHeaderMode}
                            disabled={ep.url.includes('latent.moe')}
                            onChange={(e) => updateEp({ authHeaderMode: e.target.value as AuthHeaderMode })}
                            className="w-full h-10 px-2.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm disabled:opacity-70"
                          >
                            <option value="bearer">Bearer</option>
                            <option value="x-api-key">x-api-key</option>
                            <option value="raw">原始值</option>
                          </select>
                        </label>

                        <label className="block">
                          <span className="text-xs text-[var(--text-muted)] block mb-1">最大并发</span>
                          <input
                            type="number"
                            min={1}
                            max={6}
                            value={ep.concurrency}
                            onChange={(e) => updateEp({ concurrency: Number(e.target.value) || 1 })}
                            className="w-full h-10 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm font-mono-tabular"
                          />
                        </label>
                      </div>

                      {ep.url.includes('latent.moe') && (
                        <p className="sm:col-span-2 text-xs text-[var(--text-muted)] leading-relaxed bg-[var(--bg-canvas)] border border-[var(--border-hairline)] rounded-lg px-3 py-2">
                          Latent 需在密钥页面创建 <span className="font-mono-tabular">lat_sk_...</span> 并固定使用 Bearer 认证；同时仅限 1 个任务，步数会自动调整为 4–8，尺寸映射为 928×1536 / 1536×928 / 1024×1024（CFG 固定为 1）。
                        </p>
                      )}
                    </div>

                    <div className="pt-3 border-t border-[var(--border-hairline)] flex flex-wrap items-center gap-3">
                      <button
                        type="button"
                        onClick={() => void handleTestEndpoint(ep)}
                        disabled={endpointTests[ep.id]?.loading}
                        className="h-9 px-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs font-medium hover:bg-[var(--bg-subtle)] flex items-center gap-1.5 whitespace-nowrap shrink-0"
                      >
                        <Activity className={`w-3.5 h-3.5 ${endpointTests[ep.id]?.loading ? 'animate-pulse' : ''}`} />
                        <span>{endpointTests[ep.id]?.loading ? '测试中...' : '测试连接'}</span>
                      </button>
                      {endpointTests[ep.id]?.text && (
                        <p
                          className={`text-xs break-all ${
                            endpointTests[ep.id]?.ok ? 'text-[var(--accent)]' : 'text-[var(--danger)]'
                          }`}
                        >
                          {endpointTests[ep.id]?.text}
                        </p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Queue monitor */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold tabular-nums">
                生图任务队列（{queueTasks.length}）
              </h2>
              {queueTasks.some((t) => t.status === 'done' || t.status === 'error') && (
                <button
                  type="button"
                  onClick={onClearFinishedTasks}
                  className="text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] min-h-[36px]"
                >
                  清理已完成 / 失败
                </button>
              )}
            </div>
            {queueTasks.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)] py-4">暂无生图任务</p>
            ) : (
              <div className="divide-y divide-[var(--border-hairline)] rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)]">
                {queueTasks.slice(0, 15).map((task) => (
                  <div key={task.id} className="px-4 py-3 flex items-center justify-between gap-3 text-xs">
                    <div className="min-w-0">
                      <p className="truncate font-medium">
                        {task.chapterTitle} · P{task.paragraphIndex + 1} · {task.endpointName}
                      </p>
                      <p className="text-[var(--text-muted)] truncate mt-0.5">
                        {task.status === 'preparing'
                          ? '后台准备中'
                          : task.status === 'queued'
                            ? '排队中'
                            : task.status === 'running'
                              ? '生成中'
                              : task.status === 'done'
                                ? '已完成并归档'
                                : `失败：${task.error}`}
                      </p>
                    </div>
                    {task.status === 'error' && (
                      <button
                        type="button"
                        onClick={() => onRetryTask(task.id)}
                        className="text-[var(--accent)] font-medium shrink-0 min-h-[36px]"
                      >
                        重试
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Shortcut to standalone API logs page */}
          <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold">接口调用日志已独立成页</h2>
              <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                可在顶部/底部「日志」页实时查看进行中、成功、破限/拒答、空回、超时与错误并一键清理
              </p>
            </div>
            {props.onOpenLogs && (
              <button
                type="button"
                onClick={props.onOpenLogs}
                className="h-9 px-3.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs font-medium hover:bg-[var(--bg-subtle)] shrink-0"
              >
                打开日志页
              </button>
            )}
          </section>
        </div>
      )}

      {/* 2. Modular Prompt Presets */}
      {section === 'presets' && (
        <div className="space-y-6 pt-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={activePreset?.id || ''}
                onChange={(e) => setEditingPresetId(e.target.value)}
                className="h-11 px-3 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-sm font-medium"
              >
                {presets.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              {activePreset && (
                <button
                  type="button"
                  onClick={() => {
                    onSetActivePresetId(activePreset.id);
                    notify(`已将「${activePreset.name}」设为默认预设`);
                  }}
                  className={`h-11 px-3 rounded-lg border text-xs font-medium whitespace-nowrap ${
                    activePresetId === activePreset.id
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'border-[var(--border-hairline)] text-[var(--text-secondary)]'
                  }`}
                >
                  {activePresetId === activePreset.id ? '当前默认' : '设为默认'}
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const created: PromptPreset = {
                    id: makeId('preset'),
                    name: `新建预设 ${presets.length + 1}`,
                    description: '',
                    blocks: [
                      {
                        id: makeId('blk'),
                        title: '系统指令 / 前置引导',
                        role: 'system',
                        enabled: true,
                        modeFilter: 'all',
                        content: '',
                      },
                      {
                        id: makeId('blk'),
                        title: '段落与上下文',
                        role: 'user',
                        enabled: true,
                        modeFilter: 'all',
                        content: '{{characters}}\n\n{{context}}\n\n{{selection}}',
                      },
                    ],
                  };
                  onSetPresets([...presets, created]);
                  setEditingPresetId(created.id);
                }}
                className="h-10 px-3 rounded-lg bg-[var(--accent)] text-white text-xs font-medium flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>新建</span>
              </button>
              {activePreset && DEFAULT_PRESETS.some((p) => p.id === activePreset.id) && (
                <button
                  type="button"
                  onClick={() => {
                    const fresh = DEFAULT_PRESETS.find((p) => p.id === activePreset.id);
                    if (!fresh) return;
                    onSetPresets(presets.map((p) => (p.id === activePreset.id ? fresh : p)));
                  }}
                  title="将当前内置预设重置为最新版默认结构（包含生图规范与思维链拆分）"
                  className="h-10 px-3 rounded-lg border border-[var(--border-hairline)] text-xs font-medium flex items-center gap-1"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>重置默认</span>
                </button>
              )}
              {activePreset && (
                <button
                  type="button"
                  onClick={() => {
                    const cloned: PromptPreset = {
                      ...activePreset,
                      id: makeId('preset'),
                      name: `${activePreset.name} 副本`,
                      blocks: activePreset.blocks.map((b) => ({ ...b, id: makeId('blk') })),
                    };
                    onSetPresets([...presets, cloned]);
                    setEditingPresetId(cloned.id);
                  }}
                  className="h-10 px-3 rounded-lg border border-[var(--border-hairline)] text-xs font-medium flex items-center gap-1"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>复制</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => presetImportRef.current?.click()}
                className="h-10 px-3 rounded-lg border border-[var(--border-hairline)] text-xs font-medium flex items-center gap-1"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>导入</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!activePreset) {
                    notify('请先选择要导出的预设');
                    return;
                  }
                  const safeName = activePreset.name.trim().replace(/[\\\\/:*?"<>|]/g, '_') || 'preset';
                  downloadJson(`inkframe-${safeName}.json`, {
                    version: 1,
                    presets: [activePreset],
                  });
                }}
                className="h-10 px-3 rounded-lg border border-[var(--border-hairline)] text-xs font-medium flex items-center gap-1"
              >
                <Download className="w-3.5 h-3.5" />
                <span>导出</span>
              </button>
              <input
                ref={presetImportRef}
                type="file"
                accept=".json,application/json"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleImportPresets(file);
                  e.target.value = '';
                }}
              />
            </div>
          </div>

          {activePreset && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-4 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)]">
                <label className="block">
                  <span className="text-xs text-[var(--text-muted)] block mb-1">预设名称</span>
                  <input
                    type="text"
                    value={activePreset.name}
                    onChange={(e) =>
                      updatePreset(activePreset.id, (p) => ({ ...p, name: e.target.value }))
                    }
                    className="w-full h-10 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm"
                  />
                </label>
                <div className="flex items-end gap-2">
                  <label className="block flex-1">
                    <span className="text-xs text-[var(--text-muted)] block mb-1">备注说明</span>
                    <input
                      type="text"
                      value={activePreset.description}
                      onChange={(e) =>
                        updatePreset(activePreset.id, (p) => ({ ...p, description: e.target.value }))
                      }
                      className="w-full h-10 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm"
                    />
                  </label>
                  {presets.length > 1 && (
                    <button
                      type="button"
                      onClick={() => {
                        const rest = presets.filter((p) => p.id !== activePreset.id);
                        onSetPresets(rest);
                        setEditingPresetId(rest[0].id);
                      }}
                      aria-label="删除预设"
                      className="h-10 w-10 flex items-center justify-center rounded-lg border border-[var(--border-hairline)] text-[var(--text-muted)] hover:text-[var(--danger)]"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>

              <p className="text-xs text-[var(--text-muted)] leading-relaxed">
                当前预设启用的 <span className="font-mono-tabular text-[var(--text-secondary)]">system</span> 及通用{' '}
                <span className="font-mono-tabular text-[var(--text-secondary)]">user/assistant</span> 条目会同步应用于<strong>手动选段生图、每章自动生图与翻页预生成</strong>；导入支持<strong>本应用预设 JSON</strong> 与<strong>酒馆（SillyTavern）预设 JSON（可逐条勾选）</strong>。可用变量：
                <span className="font-mono-tabular text-[var(--text-secondary)]">
                  {' {{selection}}'} 选中/窗口正文 · {'{{context}}'} 前后文 · {'{{characters}}'} 匹配角色卡 · {'{{chapter_cast}}'} 本章已出现角色（隐藏参考） · {'{{style}}'} 画风方案 · {'{{mode}}'} 提示词模式
                </span>
                （支持 <span className="font-mono-tabular text-[var(--text-secondary)]">{'{{#nl}}...{{/nl}}'}</span> / <span className="font-mono-tabular text-[var(--text-secondary)]">{'{{^nl}}...{{/nl}}'}</span> 按是否启用自然语言切换）
              </p>

              {(() => {
                const stBlocks = activePreset.blocks.filter((b) => b.source === 'sillytavern');
                const nativeBlocks = activePreset.blocks.filter((b) => b.source !== 'sillytavern');
                const stEnabledCount = stBlocks.filter((b) => b.enabled).length;
                const stPlacement = activePreset.stPlacement || 'before';

                const renderBlockCard = (
                  block: PromptBlock,
                  idx: number,
                  group: PromptBlock[],
                  groupKind: 'sillytavern' | 'native'
                ) => {
                  const updateBlock = (patch: Partial<PromptBlock>) => {
                    updatePreset(activePreset.id, (p) => ({
                      ...p,
                      blocks: p.blocks.map((b) => (b.id === block.id ? { ...b, ...patch } : b)),
                    }));
                  };
                  const moveBlockInGroup = (dir: -1 | 1) => {
                    const nextIdx = idx + dir;
                    if (nextIdx < 0 || nextIdx >= group.length) return;
                    updatePreset(activePreset.id, (p) => {
                      const st = p.blocks.filter((b) => b.source === 'sillytavern');
                      const nat = p.blocks.filter((b) => b.source !== 'sillytavern');
                      const target = groupKind === 'sillytavern' ? [...st] : [...nat];
                      const [item] = target.splice(idx, 1);
                      target.splice(nextIdx, 0, item);
                      return {
                        ...p,
                        blocks: groupKind === 'sillytavern' ? [...target, ...nat] : [...st, ...target],
                      };
                    });
                  };
                  return (
                    <div
                      key={block.id}
                      className={`p-4 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] space-y-3 ${
                        block.enabled ? '' : 'opacity-60'
                      }`}
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="checkbox"
                          checked={block.enabled}
                          onChange={(e) => updateBlock({ enabled: e.target.checked })}
                          className="w-4 h-4 accent-[var(--accent)]"
                          aria-label="启用条目"
                        />
                        <input
                          type="text"
                          value={block.title}
                          onChange={(e) => updateBlock({ title: e.target.value })}
                          className="flex-1 min-w-[140px] h-9 px-2.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm font-medium"
                        />
                        <select
                          value={block.role}
                          onChange={(e) => updateBlock({ role: e.target.value as PromptRole })}
                          className="h-9 px-2 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-mono-tabular"
                        >
                          <option value="system">system</option>
                          <option value="user">user</option>
                          <option value="assistant">assistant</option>
                        </select>
                        <select
                          value={block.modeFilter}
                          onChange={(e) =>
                            updateBlock({ modeFilter: e.target.value as 'all' | PromptMode })
                          }
                          className="h-9 px-2 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs"
                        >
                          <option value="all">全部模式</option>
                          <option value="tags">仅关闭自然语言时（纯 Tag）</option>
                          <option value="natural">仅启用自然语言时（Tag+NL）</option>
                        </select>
                        <div className="flex items-center gap-0.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => moveBlockInGroup(-1)}
                            disabled={idx === 0}
                            aria-label="上移"
                            className="w-8 h-8 flex items-center justify-center rounded-md hover:bg-[var(--bg-subtle)] disabled:opacity-30"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => moveBlockInGroup(1)}
                            disabled={idx === group.length - 1}
                            aria-label="下移"
                            className="w-8 h-8 flex items-center justify-center rounded-md hover:bg-[var(--bg-subtle)] disabled:opacity-30"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              updatePreset(activePreset.id, (p) => ({
                                ...p,
                                blocks: p.blocks.filter((b) => b.id !== block.id),
                              }))
                            }
                            aria-label="删除条目"
                            className="w-8 h-8 flex items-center justify-center rounded-md text-[var(--text-muted)] hover:text-[var(--danger)]"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                      <textarea
                        rows={4}
                        value={block.content}
                        onChange={(e) => updateBlock({ content: e.target.value })}
                        placeholder="在此编写该条目的系统提示词、前置指令、生图规范或尾注约束..."
                        className="w-full p-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs leading-relaxed focus:outline-none focus:border-[var(--accent)]"
                      />
                    </div>
                  );
                };

                return (
                  <div className="space-y-5">
                    {/* Independent collapsible drawer for imported SillyTavern preset entries */}
                    <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] overflow-hidden">
                      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3.5">
                        <button
                          type="button"
                          onClick={() => setStPanelExpanded((v) => !v)}
                          className="flex items-center gap-2 text-left min-w-0 flex-1"
                        >
                          {stPanelExpanded ? (
                            <ChevronDown className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                          ) : (
                            <ChevronRight className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                          )}
                          <span className="text-sm font-semibold text-[var(--text-primary)]">
                            酒馆预设（独立折叠区）
                          </span>
                          <span className="text-xs text-[var(--text-muted)] tabular-nums">
                            {stBlocks.length > 0
                              ? `已启用 ${stEnabledCount} / ${stBlocks.length} 条`
                              : '未导入条目'}
                          </span>
                        </button>
                        <div className="flex items-center gap-2 shrink-0">
                          <select
                            value={stPlacement}
                            onChange={(e) =>
                              updatePreset(activePreset.id, (p) => ({
                                ...p,
                                stPlacement: e.target.value as 'before' | 'after',
                              }))
                            }
                            aria-label="酒馆预设插入顺序"
                            className="h-8 px-2.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs text-[var(--text-secondary)]"
                          >
                            <option value="before">置于生图规范之前（推荐）</option>
                            <option value="after">置于生图规范之后 · 输出约束之前</option>
                          </select>
                        </div>
                      </div>

                      {stPanelExpanded && (
                        <div className="border-t border-[var(--border-hairline)] p-4 bg-[var(--bg-canvas)]/60 space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-xs text-[var(--text-muted)] leading-relaxed">
                              此处仅存放从酒馆导入的条目，与下方原生生图规范/思维链分开管理；无论选择前置或后置，<strong>JSON 输出约束都会固定锚定在最末尾</strong>。
                            </p>
                            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => presetImportRef.current?.click()}
                                className="h-8 px-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)] flex items-center gap-1"
                              >
                                <Upload className="w-3 h-3" />
                                <span>导入酒馆预设</span>
                              </button>
                              {stBlocks.length > 0 && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const nextEnabled = stEnabledCount < stBlocks.length;
                                      updatePreset(activePreset.id, (p) => ({
                                        ...p,
                                        blocks: p.blocks.map((b) =>
                                          b.source === 'sillytavern' ? { ...b, enabled: nextEnabled } : b
                                        ),
                                      }));
                                    }}
                                    className="h-8 px-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs text-[var(--text-secondary)]"
                                  >
                                    {stEnabledCount < stBlocks.length ? '全部启用' : '全部停用'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updatePreset(activePreset.id, (p) => ({
                                        ...p,
                                        blocks: p.blocks.filter((b) => b.source !== 'sillytavern'),
                                      }))
                                    }
                                    className="h-8 px-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs text-[var(--text-muted)] hover:text-[var(--danger)]"
                                  >
                                    清空
                                  </button>
                                </>
                              )}
                            </div>
                          </div>

                          {stBlocks.length === 0 ? (
                            <p className="text-xs text-[var(--text-muted)] py-5 text-center border border-dashed border-[var(--border-hairline)] rounded-xl">
                              当前预设暂无酒馆条目，点击右上角「导入酒馆预设」即可导入并逐条筛选。
                            </p>
                          ) : (
                            <div className="space-y-3">
                              {stBlocks.map((block, idx) =>
                                renderBlockCard(block, idx, stBlocks, 'sillytavern')
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </section>

                    {/* Native illustration preset blocks */}
                    <section className="space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-xs font-medium text-[var(--text-secondary)]">
                          原生生图条目（生图规范 / 思维链 / 上下文与输出约束）
                        </h3>
                        <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
                          {nativeBlocks.length} 条
                        </span>
                      </div>
                      <div className="space-y-3">
                        {nativeBlocks.map((block, idx) =>
                          renderBlockCard(block, idx, nativeBlocks, 'native')
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() =>
                          updatePreset(activePreset.id, (p) => ({
                            ...p,
                            blocks: [
                              ...p.blocks,
                              {
                                id: makeId('blk'),
                                title: '自定义指令块',
                                role: 'system',
                                content: '',
                                enabled: true,
                                modeFilter: 'all',
                                source: 'native',
                              },
                            ],
                          }))
                        }
                        className="w-full h-11 rounded-xl border border-dashed border-[var(--border-hairline)] text-sm text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)] transition-colors flex items-center justify-center gap-1.5"
                      >
                        <Plus className="w-4 h-4" />
                        <span>添加原生生图条目</span>
                      </button>
                    </section>
                  </div>
                );
              })()}
            </div>
          )}
        </div>
      )}

      {/* 3. Image Schemes */}
      {section === 'schemes' && (
        <div className="space-y-4 pt-6">
          <div className="flex items-center justify-between gap-4">
            <p className="text-sm text-[var(--text-secondary)]">
              将模型、画师串/质量词、负面词、采样参数与画幅打包成方案，按小说一键切换
            </p>

            <button
              type="button"
              onClick={() => {
                const created: ImageScheme = {
                  id: makeId('scheme'),
                  name: '新画风方案',
                  model: 'nai-diffusion-4-5-full',
                  sampler: 'k_euler_ancestral',
                  steps: 28,
                  scale: 5.5,
                  noiseSchedule: 'karras',
                  aspect: 'portrait',
                  width: 832,
                  height: 1216,
                  prefixPrompt: '',
                  suffixPrompt: 'best quality, amazing quality, very aesthetic',
                  negativePrompt: 'lowres, worst quality, text, watermark, signature',
                  endpointId: endpoints[0]?.id,
                };
                onSetSchemes([...schemes, created]);
              }}
              className="h-10 px-3 rounded-lg bg-[var(--accent)] text-white text-xs font-medium flex items-center gap-1 whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>新增方案</span>
            </button>
          </div>

          <div className="space-y-4">
            {schemes.map((scheme) => {
              const updateScheme = (patch: Partial<ImageScheme>) => {
                onSetSchemes(schemes.map((s) => (s.id === scheme.id ? { ...s, ...patch } : s)));
              };
              const isDefault = activeSchemeId === scheme.id;
              return (
                <div
                  key={scheme.id}
                  className="p-5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] space-y-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <input
                      type="text"
                      value={scheme.name}
                      onChange={(e) => updateScheme({ name: e.target.value })}
                      className="flex-1 min-w-[180px] h-10 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm font-medium"
                    />
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onSetActiveSchemeId(scheme.id)}
                        className={`min-h-[36px] px-3 rounded-lg text-xs font-medium border ${
                          isDefault
                            ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                            : 'border-[var(--border-hairline)] text-[var(--text-secondary)]'
                        }`}
                      >
                        {isDefault ? '默认方案' : '设为默认'}
                      </button>
                      {schemes.length > 1 && (
                        <button
                          type="button"
                          onClick={() => onSetSchemes(schemes.filter((s) => s.id !== scheme.id))}
                          aria-label="删除方案"
                          className="min-w-[36px] min-h-[36px] flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--danger)]"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-2">
                      <label className="block">
                        <span className="text-xs text-[var(--text-muted)] block mb-1">选择模型</span>
                        <select
                          value={
                            IMAGE_MODEL_PRESETS.some((m) => m.id === scheme.model)
                              ? scheme.model
                              : '__custom__'
                          }
                          onChange={(e) => {
                            const val = e.target.value;
                            if (val === '__custom__') return;
                            const presetMeta = IMAGE_MODEL_PRESETS.find((m) => m.id === val);
                            updateScheme({
                              model: val,
                              preferredPromptMode: presetMeta?.recommendedMode || (isNaturalLanguageModel(val) ? 'natural' : 'tags'),
                            });
                          }}
                          className="w-full h-10 px-2.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm"
                        >
                          {IMAGE_MODEL_PRESETS.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.label}
                            </option>
                          ))}
                          <option value="__custom__">自定义模型名称</option>
                        </select>
                      </label>
                      <input
                        type="text"
                        value={scheme.model}
                        onChange={(e) => {
                          const nextModel = e.target.value;
                          updateScheme({
                            model: nextModel,
                            ...(isNaturalLanguageModel(nextModel) ? { preferredPromptMode: 'natural' as PromptMode } : {}),
                          });
                        }}
                        placeholder="可手动填写中转站或自定义模型 ID"
                        className="w-full h-9 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-mono-tabular"
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <label className="flex items-start justify-between gap-2.5 p-2.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] cursor-pointer">
                        <div className="min-w-0 space-y-0.5">
                          <span className="text-xs text-[var(--text-primary)] font-medium block">自然语言描述</span>
                          <span className="text-[11px] text-[var(--text-muted)] block leading-snug">
                            开：AI 为画面与每个角色额外写一段英文描述；关：只写 tag。4.5 约 512 token 上限，画得怪可关掉试试。
                          </span>
                        </div>
                        <input
                          type="checkbox"
                          checked={
                            (scheme.preferredPromptMode ||
                              (isNaturalLanguageModel(scheme.model) ? 'natural' : 'tags')) === 'natural'
                          }
                          onChange={(e) =>
                            updateScheme({
                              preferredPromptMode: (e.target.checked ? 'natural' : 'tags') as PromptMode,
                            })
                          }
                          className="w-4 h-4 mt-0.5 accent-[var(--accent)] shrink-0"
                        />
                      </label>

                      <label className="block">
                        <span className="text-xs text-[var(--text-muted)] block mb-1">默认画幅</span>
                        <select
                          value={scheme.aspect}
                          onChange={(e) => updateScheme({ aspect: e.target.value as AspectPreset })}
                          className="w-full h-10 px-2.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm"
                        >
                          <option value="portrait">竖屏 (832×1216)</option>
                          <option value="landscape">横屏 (1216×832)</option>
                          <option value="square">方图 (1024×1024)</option>
                          <option value="auto">由 AI 自动建议</option>
                        </select>
                      </label>

                      <label className="block col-span-2">
                        <span className="text-xs text-[var(--text-muted)] block mb-1">采样器</span>
                        <input
                          type="text"
                          value={scheme.sampler}
                          onChange={(e) => updateScheme({ sampler: e.target.value })}
                          className="w-full h-9 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-mono-tabular"
                        />
                      </label>
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-3">
                    <label className="block">
                      <span className="text-xs text-[var(--text-muted)] block mb-1">步数</span>
                      <input
                        type="number"
                        min={1}
                        max={50}
                        value={scheme.steps}
                        onChange={(e) => updateScheme({ steps: Number(e.target.value) || 28 })}
                        className="w-full h-10 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-mono-tabular"
                      />
                    </label>
                    <label className="block">
                      <span className="text-xs text-[var(--text-muted)] block mb-1">CFG / Scale</span>
                      <input
                        type="number"
                        step="0.5"
                        min={0}
                        max={20}
                        value={scheme.scale}
                        onChange={(e) => updateScheme({ scale: Number(e.target.value) || 5.5 })}
                        className="w-full h-10 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-mono-tabular"
                      />
                    </label>
                    <label className="block">
                      <span className="text-xs text-[var(--text-muted)] block mb-1">绑定接入点</span>
                      <select
                        value={scheme.endpointId || ''}
                        onChange={(e) => updateScheme({ endpointId: e.target.value || undefined })}
                        className="w-full h-10 px-2 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs"
                      >
                        <option value="">跟随默认</option>
                        {endpoints.map((ep) => (
                          <option key={ep.id} value={ep.id}>
                            {ep.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  <label className="block">
                    <span className="text-xs text-[var(--text-muted)] block mb-1">通用正向画风词 / 前置词</span>
                    <input
                      type="text"
                      value={scheme.prefixPrompt}
                      onChange={(e) => updateScheme({ prefixPrompt: e.target.value })}
                      placeholder="只描述画风、线条、上色和材质，不写人物服饰、场景或特效"
                      className="w-full h-10 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-mono-tabular"
                    />
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label className="block">
                      <span className="text-xs text-[var(--text-muted)] block mb-1">后置质量词 / 补充画风词</span>
                    <input
                      type="text"
                      value={scheme.suffixPrompt}
                      onChange={(e) => updateScheme({ suffixPrompt: e.target.value })}
                      className="w-full h-10 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-mono-tabular"
                    />
                    </label>
                    <label className="block">
                      <span className="text-xs text-[var(--text-muted)] block mb-1">Noise Schedule</span>
                      <input type="text" value={scheme.noiseSchedule}
                        onChange={(e) => updateScheme({ noiseSchedule: e.target.value })}
                        className="w-full h-10 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-mono-tabular" />
                    </label>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <label className="block">
                      <span className="text-xs text-[var(--text-muted)] block mb-1">自定义宽度（auto 画幅）</span>
                      <input type="number" min={64} step={64} value={scheme.width}
                        onChange={(e) => updateScheme({ width: Number(e.target.value) || scheme.width })}
                        className="w-full h-10 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-mono-tabular" />
                    </label>
                    <label className="block">
                      <span className="text-xs text-[var(--text-muted)] block mb-1">自定义高度（auto 画幅）</span>
                      <input type="number" min={64} step={64} value={scheme.height}
                        onChange={(e) => updateScheme({ height: Number(e.target.value) || scheme.height })}
                        className="w-full h-10 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-mono-tabular" />
                    </label>
                    <label className="block">
                      <span className="text-xs text-[var(--text-muted)] block mb-1">固定 Seed（留空随机）</span>
                      <input type="number" min={-1} value={scheme.seed ?? ''}
                        onChange={(e) => updateScheme({ seed: e.target.value.trim() === '' ? undefined : Number(e.target.value) })}
                        className="w-full h-10 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-mono-tabular" />
                    </label>
                  </div>
                  <label className="block">
                    <span className="text-xs text-[var(--text-muted)] block mb-1">默认负面词</span>
                    <textarea
                      rows={2}
                      value={scheme.negativePrompt}
                      onChange={(e) => updateScheme({ negativePrompt: e.target.value })}
                      className="w-full p-2.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-mono-tabular"
                    />
                  </label>
                  <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h4 className="text-sm font-semibold">画风预览</h4>
                        <p className="text-[11px] text-[var(--text-muted)]">使用当前生效预设与本方案参数，只生成一张临时预览图，不写入图库。</p>
                      </div>
                      <button type="button"
                        onClick={() => onPreviewScheme(scheme, scheme.previewText?.trim() || DEFAULT_SCHEME_PREVIEW_TEXT)}
                        disabled={queueTasks.some((task) => task.id === schemePreviewTaskIds[scheme.id] && ['preparing', 'queued', 'running'].includes(task.status))}
                        className="h-9 px-3 rounded-lg bg-[var(--accent)] text-white text-xs font-medium disabled:opacity-50">
                        {queueTasks.some((task) => task.id === schemePreviewTaskIds[scheme.id] && ['preparing', 'queued', 'running'].includes(task.status)) ? '正在生成…' : '应用并生成预览图'}
                      </button>
                    </div>
                    <label className="block">
                      <span className="text-xs text-[var(--text-muted)] block mb-1">预览正文</span>
                      <textarea rows={3} value={scheme.previewText ?? DEFAULT_SCHEME_PREVIEW_TEXT}
                        onChange={(e) => updateScheme({ previewText: e.target.value })}
                        className="w-full p-2.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-xs leading-6" />
                    </label>
                    {schemePreviewTaskIds[scheme.id] && (() => {
                      const task = queueTasks.find((item) => item.id === schemePreviewTaskIds[scheme.id]);
                      return task?.error ? <p className="text-xs text-[var(--danger)]">{task.error}</p> : null;
                    })()}
                    {schemePreviewImages[scheme.id] && (
                      <div className="space-y-2">
                        <img src={schemePreviewImages[scheme.id].imageDataUrl} alt="画风方案预览结果" className="w-full max-w-md rounded-lg border border-[var(--border-hairline)]" />
                        <p className="text-[11px] text-[var(--text-muted)]">模型：{schemePreviewImages[scheme.id].recipe.model} · {schemePreviewImages[scheme.id].recipe.width}×{schemePreviewImages[scheme.id].recipe.height} · Seed：{schemePreviewImages[scheme.id].recipe.seed}</p>
                      </div>
                    )}
                  </section>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 4. Character Cards — Grouped by Novel */}
      {section === 'characters' && (() => {
        const bookIdSet = new Set(books.map((b) => b.id));
        const globalChars = characters.filter((c) => !c.bookId);
        const orphanChars = characters.filter((c) => c.bookId && !bookIdSet.has(c.bookId));
        const activeCharBook =
          charSelectedBookId && charSelectedBookId !== '__global__' && charSelectedBookId !== '__orphan__'
            ? books.find((b) => b.id === charSelectedBookId) || null
            : null;
        const resolvedViewId =
          charSelectedBookId === '__global__'
            ? '__global__'
            : charSelectedBookId === '__orphan__' && orphanChars.length > 0
              ? '__orphan__'
              : activeCharBook
                ? activeCharBook.id
                : null;

        const openCharGroup = (groupId: string) => {
          setCharSelectedBookId(groupId);
          setExtractDrafts([]);
          setExtractError('');
          if (groupId !== '__global__' && groupId !== '__orphan__') {
            setExtractBookId(groupId);
          }
        };

        const renderCharacterCard = (char: CharacterCard) => {
          const updateChar = (patch: Partial<CharacterCard>) => {
            const { appearanceTags, appearanceDescriptionZh, ...metadata } = patch;
            if (appearanceTags !== undefined || appearanceDescriptionZh !== undefined) {
              setCharacterAppearanceDrafts((previous) => ({
                ...previous,
                [char.id]: {
                  appearanceTags: appearanceTags ?? previous[char.id]?.appearanceTags ?? char.appearanceTags,
                  appearanceDescriptionZh: appearanceDescriptionZh ?? previous[char.id]?.appearanceDescriptionZh ?? char.appearanceDescriptionZh ?? '',
                },
              }));
            }
            if (Object.keys(metadata).length > 0) {
              onSetCharacters(characters.map((c) => (c.id === char.id ? { ...c, ...metadata } : c)));
            }
          };
          return (
            <div
              key={char.id}
              className="p-4 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] space-y-3"
            >
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="block">
                  <span className="text-xs text-[var(--text-muted)] block mb-1">角色名</span>
                  <input
                    type="text"
                    value={char.name}
                    onChange={(e) => updateChar({ name: e.target.value })}
                    className="w-full h-10 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm font-medium"
                  />
                </label>
                <label className="block">
                  <span className="text-xs text-[var(--text-muted)] block mb-1">别名（逗号分隔）</span>
                  <input
                    type="text"
                    value={char.aliases.join(', ')}
                    onChange={(e) =>
                      updateChar({
                        aliases: e.target.value
                          .split(/[,，]/)
                          .map((s) => s.trim())
                          .filter(Boolean),
                      })
                    }
                    className="w-full h-10 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm"
                  />
                </label>
                <div className="flex items-end gap-2">
                  <label className="block flex-1">
                    <span className="text-xs text-[var(--text-muted)] block mb-1">所属小说</span>
                    <select
                      value={char.bookId || ''}
                      onChange={(e) => updateChar({ bookId: e.target.value || undefined })}
                      className="w-full h-10 px-2.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm"
                    >
                      <option value="">全局通用</option>
                      {books.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.title}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    type="button"
                    onClick={() => onSetCharacters(characters.filter((c) => c.id !== char.id))}
                    aria-label="删除角色"
                    className="h-10 w-10 flex items-center justify-center rounded-lg border border-[var(--border-hairline)] text-[var(--text-muted)] hover:text-[var(--danger)]"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
              {(() => {
                const appearanceDraft = characterAppearanceDrafts[char.id] || {
                  appearanceTags: char.appearanceTags,
                  appearanceDescriptionZh: char.appearanceDescriptionZh || '',
                };
                const appearanceDirty =
                  appearanceDraft.appearanceTags !== char.appearanceTags ||
                  appearanceDraft.appearanceDescriptionZh !== (char.appearanceDescriptionZh || '');
                return (
                  <>
                    <label className="block">
                      <span className="text-xs text-[var(--text-muted)] block mb-1">中文外貌描述（可编辑）</span>
                      <textarea
                        rows={2}
                        value={appearanceDraft.appearanceDescriptionZh}
                        onChange={(e) => updateChar({ appearanceDescriptionZh: e.target.value })}
                        placeholder="可手动翻译或使用上方批量翻译；翻译结果确认后再保存"
                        className="w-full p-2.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs"
                      />
                    </label>
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => void translateCharacterAppearanceToEnglish(char)}
                        disabled={batchTranslationLoading || translatingCharacterId === char.id || !appearanceDraft.appearanceDescriptionZh.trim()}
                        className="h-8 px-3 rounded-lg border border-[var(--border-hairline)] text-xs font-medium text-[var(--accent)] disabled:opacity-40"
                      >
                        {translatingCharacterId === char.id ? '翻译中…' : '中文翻译为英文'}
                      </button>
                    </div>
                    <label className="block">
                      <span className="text-xs text-[var(--text-muted)] block mb-1">服装档案（最多四套；每行一套，格式：名称：完整服装描述）</span>
                      <textarea rows={4} value={characterOutfitDrafts[char.id] ?? (char.outfits || []).map((outfit) => outfit.name + '：' + outfit.description).join('\\n')} onChange={(e) => setCharacterOutfitDrafts((previous) => ({ ...previous, [char.id]: e.target.value }))} placeholder={'日常服：白色衬衫、深蓝百褶裙……\\n战斗服：黑色贴身皮甲、银色护肩……'} className="w-full p-2.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs" />
                      <div className="mt-1 flex items-center justify-between gap-2">
                        <p className="text-[10px] text-[var(--text-muted)]">最多四套；同款只保留一条，污渍、破损、湿透和配件变化不另建档。</p>
                        <button type="button" onClick={() => {
                          const seen = new Set<string>();
                          const outfits = (characterOutfitDrafts[char.id] || '').split(/\\r?\\n/).map((line) => line.trim()).filter(Boolean).map((line) => {
                            const splitAt = line.search(/[：:]/); const name = (splitAt >= 0 ? line.slice(0, splitAt) : line).trim(); const description = (splitAt >= 0 ? line.slice(splitAt + 1) : line).trim(); const key = name.toLowerCase();
                            if (!name || !description || seen.has(key)) return null; seen.add(key); const old = (char.outfits || []).find((item) => item.name.toLowerCase() === key); return { id: old?.id || makeId('outfit'), name, description };
                          }).filter((item): item is NonNullable<typeof item> => item !== null).slice(0, 4);
                          onSetCharacters(characters.map((item) => item.id === char.id ? { ...item, outfits } : item));
                          setCharacterOutfitDrafts((previous) => { const next = { ...previous }; delete next[char.id]; return next; }); notify('服装档案已保存');
                        }} disabled={characterOutfitDrafts[char.id] === undefined} className="h-8 px-3 rounded-lg bg-[var(--accent)] text-white text-xs font-medium disabled:opacity-40 shrink-0">保存服装档案</button>
                      </div>
                    </label>
                    <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3 space-y-2">
                      <div>
                        <span className="text-xs font-medium text-[var(--text-primary)]">该角色的服装风格倾向</span>
                        <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-muted)]">默认跟随整本小说设置；也可以单独覆盖。只影响正文和服装档案未说明的细节。</p>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {([
                          { value: 'inherit', label: '跟随小说设置', description: '使用本书统一倾向' },
                          { value: 'conservative', label: '保守', description: '端庄、覆盖度较高' },
                          { value: 'moderate', label: '适中', description: '兼顾设定与美感' },
                          { value: 'open', label: '开放', description: '更性感、较高露肤度' },
                        ] as const).map((option) => {
                          const selected = option.value === 'inherit'
                            ? !char.clothingStylePreference
                            : char.clothingStylePreference === option.value;
                          return (
                            <button
                              key={option.value}
                              type="button"
                              onClick={() => updateChar({ clothingStylePreference: option.value === 'inherit' ? undefined : option.value })}
                              aria-pressed={selected}
                              className={`min-w-0 flex items-start gap-2 rounded-lg border p-3 text-left transition-colors ${
                                selected
                                  ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                                  : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:border-[var(--accent)]'
                              }`}
                            >
                              <span className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                                selected ? 'border-[var(--accent)] bg-[var(--accent)] text-white' : 'border-[var(--text-muted)]'
                              }`}>{selected ? <Check className="h-3 w-3" /> : null}</span>
                              <span className="min-w-0">
                                <span className="block text-xs font-medium">{option.label}</span>
                                <span className="mt-0.5 block text-[11px] leading-snug text-[var(--text-muted)]">{option.description}</span>
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </section>
                    <label className="block">
                      <span className="text-xs text-[var(--text-muted)] block mb-1">固定视觉文字 / 纹身 / 印记（中文或英文）</span>
                      <textarea
                        rows={2}
                        value={char.visualTextDetails || ''}
                        onChange={(e) => updateChar({ visualTextDetails: e.target.value || undefined })}
                        placeholder={'例如：文字「勿忘」；左侧锁骨下方；黑色毛笔行书。也可填写符文、淫纹或其他固定印记。'}
                        className="w-full p-2.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs"
                      />
                      <p className="mt-1 text-[10px] text-[var(--text-muted)]">
                        保存后自动加入该角色提示词；只在对应部位实际露出时绘制，不强制穿透衣物。
                      </p>
                    </label>
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs text-[var(--text-muted)]">英文生图提示词（Danbooru 标签）</span>
                        <button
                          type="button"
                          onClick={() => void translateCharacterAppearance(char)}
                          disabled={batchTranslationLoading || translatingCharacterId === char.id || !appearanceDraft.appearanceTags.trim()}
                          className="h-8 px-3 rounded-lg border border-[var(--border-hairline)] text-xs font-medium text-[var(--accent)] disabled:opacity-40"
                        >
                          {translatingCharacterId === char.id ? '翻译中…' : '英文翻译为中文'}
                        </button>
                      </div>
                      <textarea
                        rows={3}
                        value={appearanceDraft.appearanceTags}
                        onChange={(e) => updateChar({ appearanceTags: e.target.value })}
                        className="w-full p-2.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-mono-tabular"
                      />
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-[10px] text-[var(--text-muted)]">
                          编辑和翻译先保存在草稿中；点击保存后才更新角色卡并用于后续生图。
                        </p>
                        <button
                          type="button"
                          onClick={() => saveCharacterAppearance(char)}
                          disabled={!appearanceDirty}
                          className="h-8 px-3 rounded-lg bg-[var(--accent)] text-white text-xs font-medium disabled:opacity-40 shrink-0"
                        >
                          保存
                        </button>
                      </div>
                    </div>
                  </>
                );
              })()}
            </div>
          );
        };

        // Summary overview screen grouped by novel
        if (resolvedViewId === null) {
          return (
            <div className="space-y-5 pt-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-sm text-[var(--text-secondary)]">
                    角色卡已按小说分类汇总。点击任意小说进入独立管理与 AI 自动提取界面；生图提炼时也会自动同步更新对应小说的角色外貌与新角色。
                  </p>
                </div>
                <span className="text-xs text-[var(--text-muted)] tabular-nums shrink-0">
                  共 {books.length} 本小说 · {characters.length} 位角色
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {books.map((book) => {
                  const list = characters.filter((c) => c.bookId === book.id);
                  const previewNames = list.slice(0, 4).map((c) => c.name).join('、');
                  return (
                    <button
                      key={book.id}
                      type="button"
                      onClick={() => openCharGroup(book.id)}
                      className="text-left p-4 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] hover:border-[var(--accent)] transition-colors flex flex-col justify-between gap-3 group"
                    >
                      <div className="flex items-start gap-3">
                        {book.coverDataUrl ? (
                          <img
                            src={book.coverDataUrl}
                            alt={book.title}
                            className="w-12 h-16 rounded-md object-cover shrink-0 border border-[var(--border-hairline)]"
                          />
                        ) : (
                          <div className="w-12 h-16 rounded-md bg-[var(--bg-subtle)] border border-[var(--border-hairline)] flex items-center justify-center text-[var(--text-muted)] shrink-0">
                            <BookOpen className="w-5 h-5" />
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <h3 className="text-sm font-semibold text-[var(--text-primary)] truncate group-hover:text-[var(--accent)] transition-colors">
                            {book.title}
                          </h3>
                          {book.author && (
                            <p className="text-xs text-[var(--text-muted)] truncate mt-0.5">{book.author}</p>
                          )}
                          <p className="text-xs font-medium text-[var(--accent)] mt-2 tabular-nums flex items-center gap-1">
                            <Users className="w-3.5 h-3.5" />
                            <span>{list.length} 位角色</span>
                          </p>
                        </div>
                        <ChevronRight className="w-4 h-4 text-[var(--text-muted)] group-hover:text-[var(--accent)] shrink-0 mt-1" />
                      </div>
                      <p className="text-xs text-[var(--text-muted)] truncate border-t border-[var(--border-hairline)] pt-2.5">
                        {list.length > 0
                          ? `${previewNames}${list.length > 4 ? ` 等 ${list.length} 人` : ''}`
                          : '暂无专属角色卡，点击添加或自动提取'}
                      </p>
                    </button>
                  );
                })}

                {/* Global shared character bucket */}
                <button
                  type="button"
                  onClick={() => openCharGroup('__global__')}
                  className="text-left p-4 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] hover:border-[var(--accent)] transition-colors flex flex-col justify-between gap-3 group"
                >
                  <div className="flex items-start gap-3">
                    <div className="w-12 h-16 rounded-md bg-[var(--accent-soft)] border border-[var(--border-hairline)] flex items-center justify-center text-[var(--accent)] shrink-0">
                      <Globe className="w-5 h-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <h3 className="text-sm font-semibold text-[var(--text-primary)] group-hover:text-[var(--accent)] transition-colors">
                        全局通用角色
                      </h3>
                      <p className="text-xs text-[var(--text-muted)] mt-0.5">跨小说生效</p>
                      <p className="text-xs font-medium text-[var(--accent)] mt-2 tabular-nums flex items-center gap-1">
                        <Users className="w-3.5 h-3.5" />
                        <span>{globalChars.length} 位角色</span>
                      </p>
                    </div>
                    <ChevronRight className="w-4 h-4 text-[var(--text-muted)] group-hover:text-[var(--accent)] shrink-0 mt-1" />
                  </div>
                  <p className="text-xs text-[var(--text-muted)] truncate border-t border-[var(--border-hairline)] pt-2.5">
                    {globalChars.length > 0
                      ? `${globalChars.slice(0, 4).map((c) => c.name).join('、')}${globalChars.length > 4 ? ` 等 ${globalChars.length} 人` : ''}`
                      : '暂无全局通用角色'}
                  </p>
                </button>

                {/* Orphaned characters bucket, shown only if any exist */}
                {orphanChars.length > 0 && (
                  <button
                    type="button"
                    onClick={() => openCharGroup('__orphan__')}
                    className="text-left p-4 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] hover:border-[var(--accent)] transition-colors flex flex-col justify-between gap-3 group"
                  >
                    <div className="flex items-start gap-3">
                      <div className="w-12 h-16 rounded-md bg-[var(--bg-subtle)] border border-[var(--border-hairline)] flex items-center justify-center text-[var(--text-muted)] shrink-0">
                        <Users className="w-5 h-5" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <h3 className="text-sm font-semibold text-[var(--text-primary)] group-hover:text-[var(--accent)] transition-colors">
                          未关联书籍角色
                        </h3>
                        <p className="text-xs text-[var(--text-muted)] mt-0.5">原书籍已移除</p>
                        <p className="text-xs font-medium text-[var(--accent)] mt-2 tabular-nums flex items-center gap-1">
                          <Users className="w-3.5 h-3.5" />
                          <span>{orphanChars.length} 位角色</span>
                        </p>
                      </div>
                      <ChevronRight className="w-4 h-4 text-[var(--text-muted)] group-hover:text-[var(--accent)] shrink-0 mt-1" />
                    </div>
                    <p className="text-xs text-[var(--text-muted)] truncate border-t border-[var(--border-hairline)] pt-2.5">
                      {orphanChars.slice(0, 4).map((c) => c.name).join('、')}
                      {orphanChars.length > 4 ? ` 等 ${orphanChars.length} 人` : ''}
                    </p>
                  </button>
                )}
              </div>
            </div>
          );
        }

        // Single novel / group detail view
        const scopedChars =
          resolvedViewId === '__global__'
            ? globalChars
            : resolvedViewId === '__orphan__'
              ? orphanChars
              : characters.filter((c) => c.bookId === resolvedViewId);

        const groupTitle =
          resolvedViewId === '__global__'
            ? '全局通用角色'
            : resolvedViewId === '__orphan__'
              ? '未关联书籍角色'
              : activeCharBook?.title || '';

        const groupSubtitle =
          resolvedViewId === '__global__'
            ? '适用于所有小说的通用角色档案'
            : resolvedViewId === '__orphan__'
              ? '原关联小说已不在书架中，可重新指定所属小说或删除'
              : `${activeCharBook?.author ? `${activeCharBook.author} · ` : ''}专属角色档案`;

        return (
          <div className="space-y-4 pt-6">
            {/* Back bar + group header */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => {
                    setCharSelectedBookId(null);
                    setExtractDrafts([]);
                    setExtractError('');
                  }}
                  className="h-9 px-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)] text-xs font-medium flex items-center gap-1.5 shrink-0"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>返回汇总</span>
                </button>
                <div className="min-w-0">
                  <h2 className="text-base font-semibold text-[var(--text-primary)] truncate">
                    {groupTitle}
                    <span className="ml-2 text-xs font-normal text-[var(--text-muted)] tabular-nums">
                      （{scopedChars.length} 位角色）
                    </span>
                  </h2>
                  <p className="text-xs text-[var(--text-muted)] truncate">{groupSubtitle}</p>
                </div>
              </div>
              {resolvedViewId !== '__orphan__' && (
                <button
                  type="button"
                  onClick={() => {
                    onSetCharacters([
                      {
                        id: makeId('char'),
                        name: '新角色',
                        aliases: [],
                        appearanceTags: '1girl, ',
                        bookId: resolvedViewId === '__global__' ? undefined : resolvedViewId,
                      },
                      ...characters,
                    ]);
                  }}
                  className="h-10 px-3 rounded-lg bg-[var(--accent)] text-white text-xs font-medium flex items-center gap-1 whitespace-nowrap shrink-0"
                >
                  <Plus className="w-4 h-4" />
                  <span>新增角色</span>
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2">
              <button type="button" onClick={() => void translateScopedCharacters(scopedChars)}
                disabled={batchTranslationLoading || !!translatingCharacterId || !scopedChars.some((char) => char.appearanceTags.trim() && !characterAppearanceDrafts[char.id]?.appearanceDescriptionZh?.trim() && !char.appearanceDescriptionZh?.trim())}
                className="h-9 px-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs font-medium text-[var(--accent)] disabled:opacity-40">
                {batchTranslationLoading ? '批量翻译中…' : '批量翻译本组缺失中文的角色'}
              </button>
              <button type="button" onClick={() => saveScopedCharacterTranslations(scopedChars)}
                disabled={batchTranslationLoading || !scopedChars.some((char) => characterAppearanceDrafts[char.id]?.appearanceDescriptionZh?.trim())}
                className="h-9 px-3 rounded-lg bg-[var(--accent)] text-white text-xs font-medium disabled:opacity-40">保存本组暂存译文</button>
            </div>
            {activeCharBook && (
              <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 space-y-3">
                <div>
                  <h3 className="text-sm font-semibold text-[var(--text-primary)]">整本小说的服装风格</h3>
                  <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">作为《{activeCharBook.title}》所有角色的默认倾向。角色卡单独设置后，以角色卡为准；正文和已有服装档案始终优先。</p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {([
                    { value: 'conservative', label: '保守', description: '端庄、覆盖度较高' },
                    { value: 'moderate', label: '适中', description: '兼顾设定与美感' },
                    { value: 'open', label: '开放', description: '更性感、较高露肤度' },
                  ] as const).map((option) => {
                    const selected = (readerSettings.bookClothingStylePreferences?.[activeCharBook.id] || 'moderate') === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        onClick={() => onSetReaderSettings({
                          bookClothingStylePreferences: {
                            ...(readerSettings.bookClothingStylePreferences || {}),
                            [activeCharBook.id]: option.value,
                          },
                        })}
                        aria-pressed={selected}
                        className={`min-w-0 flex items-start gap-2 rounded-lg border p-3 text-left transition-colors ${
                          selected
                            ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                            : 'border-[var(--border-hairline)] bg-[var(--bg-canvas)] hover:border-[var(--accent)]'
                        }`}
                      >
                        <span className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                          selected ? 'border-[var(--accent)] bg-[var(--accent)] text-white' : 'border-[var(--text-muted)]'
                        }`}>{selected ? <Check className="h-3 w-3" /> : null}</span>
                        <span className="min-w-0">
                          <span className="block text-xs font-medium">{option.label}</span>
                          <span className="mt-0.5 block text-[11px] leading-snug text-[var(--text-muted)]">{option.description}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>
            )}

            {/* AI Auto-Extract / Update Characters scoped to current novel */}
            {activeCharBook && (
              <div className="p-4 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold">AI 自动提取 / 更新本书角色卡</h3>
                    <p className="text-xs text-[var(--text-muted)] mt-0.5">
                      扫描《{activeCharBook.title}》正文并合并到已有角色档案，预览确认后保存
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={extractScope}
                      onChange={(e) => setExtractScope(e.target.value as 'current' | 'first3' | 'all')}
                      className="h-9 px-2.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs"
                    >
                      <option value="current">当前阅读章</option>
                      <option value="first3">前 3 章</option>
                      <option value="all">全书（前 1.2 万字）</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => void handleExtractCharacters()}
                      disabled={extractLoading}
                      className="h-9 px-3 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-xs font-medium flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>{extractLoading ? '正在扫描...' : '开始提取'}</span>
                    </button>
                  </div>
                </div>

                {extractError && (
                  <p className="text-xs text-[var(--danger)]">{extractError}</p>
                )}

                {extractDrafts.length > 0 && (
                  <div className="space-y-2.5 pt-2 border-t border-[var(--border-hairline)]">
                    {extractDrafts.map((draft, idx) => (
                      <label
                        key={`${draft.name}-${idx}`}
                        className="flex items-start gap-2.5 p-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] cursor-pointer text-xs"
                      >
                        <input
                          type="checkbox"
                          checked={draft.selected}
                          onChange={(e) =>
                            setExtractDrafts((prev) =>
                              prev.map((item, i) => (i === idx ? { ...item, selected: e.target.checked } : item))
                            )
                          }
                          className="mt-0.5 w-4 h-4 accent-[var(--accent)] shrink-0"
                        />
                        <div className="min-w-0 flex-1 space-y-1">
                          <p className="font-medium text-[var(--text-primary)]">
                            {draft.name}
                            <span className="ml-2 font-normal text-[var(--accent)]">
                              {draft.matchedExistingId ? '合并更新已有角色' : '新增角色'}
                            </span>
                            {draft.aliases.length > 0 && (
                              <span className="ml-2 font-normal text-[var(--text-muted)]">
                                别名：{draft.aliases.join(' / ')}
                              </span>
                            )}
                          </p>
                          <p className="font-mono-tabular text-[var(--text-secondary)] break-words">
                            {draft.appearanceTags}
                          </p>
                          {draft.note && (
                            <p className="text-[var(--text-muted)]">{draft.note}</p>
                          )}
                        </div>
                      </label>
                    ))}
                    <div className="flex items-center justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => setExtractDrafts([])}
                        className="h-9 px-3 rounded-lg border border-[var(--border-hairline)] text-xs text-[var(--text-secondary)]"
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        onClick={handleApplyExtractedCharacters}
                        className="h-9 px-4 rounded-lg bg-[var(--accent)] text-white text-xs font-medium flex items-center gap-1"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>应用所选（{extractDrafts.filter((d) => d.selected).length}）</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Scoped character cards list */}
            {scopedChars.length === 0 ? (
              <div className="p-8 rounded-xl bg-[var(--bg-surface)] border border-dashed border-[var(--border-hairline)] text-center space-y-2">
                <p className="text-sm text-[var(--text-secondary)]">暂无角色卡</p>
                <p className="text-xs text-[var(--text-muted)]">
                  {activeCharBook
                    ? '可点击右上角「新增角色」手动添加，或使用上方 AI 自动提取'
                    : '可点击右上角「新增角色」添加全局通用角色'}
                </p>
              </div>
            ) : (
              <div className="space-y-3">{scopedChars.map(renderCharacterCard)}</div>
            )}
            {activeCharBook && <CharacterMemoryPanel bookId={activeCharBook.id} />}
          </div>
        );
      })()}

      {section === 'visual-lexicon' && (
        <div className="space-y-6 pt-6">
          <ChapterMemoryManagerPanel books={books} activeBookId={activeBookId} />
          <VisualSceneLexiconPanel books={books} activeBookId={activeBookId} characters={characters} schemes={schemes} activeSchemeId={activeSchemeId} defaultPromptMode={openaiConfig.promptMode} stripTags={openaiConfig.customStripTags} />
        </div>
      )}
      {section === 'translation' && <TranslatorSettingsPanel />}

      {section === 'twintail' && (
        <div className="space-y-6 pt-6">
          <section className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-3">
            <h2 className="text-base font-semibold">TwinTail / 双马尾原生适配</h2>
            <p className="text-sm text-[var(--text-secondary)] leading-6">
              yuedu 已内置适配双马尾 v5.6.31 的柏宝绘（BaiBai-Image）分镜协议，并直接运行原生适配代码，不执行酒馆脚本。无需安装 Tampermonkey，也无需打开酒馆或其他模型网页。
            </p>
            <p className="text-sm text-[var(--text-secondary)] leading-6">
              已从你提供的 inkframe-presets 文件中单独集成「柏宝绘多分镜三层清单预设（TwinTail）」。其他预设不会被导入。yuedu 使用自己的模型接口和生图端点。
            </p>
          </section>

          <section className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold">内置分镜预设</h3>
                <p className="mt-1 text-xs text-[var(--text-secondary)]">
                  {presets.some((preset) => preset.id === 'preset-twintail-storyboard')
                    ? '预设已安装，可直接用于阅读配图。'
                    : '当前配置尚未加载内置预设，请重新启动或刷新 yuedu 完成配置迁移。'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setEditingPresetId('preset-twintail-storyboard');
                  onSetActivePresetId('preset-twintail-storyboard');
                }}
                disabled={!presets.some((preset) => preset.id === 'preset-twintail-storyboard')}
                className="h-9 px-3 rounded-lg bg-[var(--accent)] text-white text-xs font-medium disabled:opacity-40"
              >
                {activePresetId === 'preset-twintail-storyboard' ? '当前已启用' : '启用 TwinTail 预设'}
              </button>
            </div>
            <p className="text-xs text-[var(--text-secondary)]">
              启用后，从阅读页面生成插图时会按该预设规划 1–4 个分镜；每帧独立进入生图队列。你仍可在「提示词预设」中切换回其他预设。
            </p>
          </section>

          <section className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-3">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold">TwinTail 原版插件总开关</h3>
                <p className="mt-1 text-xs text-[var(--text-secondary)]">
                  直接控制原版 pluginEnabled 总开关。关闭后，yuedu 不再执行 TwinTail 请求增强，也不会注入柏宝绘专用兼容提示或分镜工具；其他策略设置会保留，不会被重置。
                </p>
              </div>
              <input
                type="checkbox"
                aria-label="启用 TwinTail 原版插件"
                checked={twinTailEnabled}
                onChange={(event) => applyTwinTailSetting('pluginEnabled', 'setPluginEnabled', event.target.checked)}
                className="mt-1 h-5 w-5 shrink-0 accent-[var(--accent)]"
              />
            </div>
            <p className="text-xs text-[var(--text-muted)]">
              当前状态：{twinTailEnabled ? '已启用' : '已停用'}。默认值遵循 TwinTail v5.6.31（开启）。
            </p>
          </section>

          <section className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-3">
            <div>
              <h3 className="text-sm font-semibold">模型档位识别</h3>
              <p className="mt-1 text-xs text-[var(--text-secondary)] leading-5">
                默认自动识别实际模型名称。遇到模型别名、代理重写模型名或识别不准确时，可手动指定 TwinTail 原版模型档位；只影响插件内部策略识别，不会修改实际发给服务商的模型 ID。
              </p>
            </div>
            <label className="block space-y-1.5">
              <span className="text-xs text-[var(--text-secondary)]">模型档位</span>
              <select
                value={twinTailModelProfileOverride}
                disabled={!twinTailEnabled}
                onChange={(event) => updateTwinTailModelProfileOverride(event.target.value)}
                className="w-full h-10 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm text-[var(--text-primary)] disabled:opacity-50"
              >
                <option value="auto">自动识别（默认）</option>
                <option value="4a">Argon / Gemini 4A</option>
                <option value="4h">Hydrogen / Gemini 4H</option>
                <option value="he">Helium / Gemini 4HE</option>
                <option value="4c">Carbon / Gemini 4C</option>
                <option value="4n">Neon / Gemini 4N</option>
                <option value="38f">Gemini 3.8 Flash（38F）</option>
              </select>
            </label>
            <p className="text-[11px] text-[var(--text-muted)]">
              手动档位仅用于覆盖 TwinTail 的模型分类结果；各档位具体规则仍由原版源码执行。选择“自动识别”即可恢复原版行为。
            </p>
          </section>

          <section className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-3">
            <div>
              <h3 className="text-sm font-semibold">正文路径原版设置</h3>
              <p className="mt-1 text-xs text-[var(--text-secondary)] leading-5">
                这三项对应 TwinTail 原版正文业务设置，只影响正文请求；不会替代或覆盖下方的「插件破甲策略」「插件额外注入」等独立选项。默认值遵循原版 v5.6.31。
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {([
                ["jailbreakEnabled", "setJailbreakEnabled", "正文破甲防护", true],
                ["extraInjectionEnabled", "setExtraInjectionEnabled", "正文额外注入（塞垃圾）", false],
                ["encourageGuideEnabled", "setEncourageGuideEnabled", "正文原生思维引导", false],
              ] as const).map(([key, setter, label, defaultValue]) => (
                <label key={key} className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border-hairline)] p-3">
                  <span className="text-xs text-[var(--text-secondary)]">{label}</span>
                  <input
                    type="checkbox"
                    aria-label={label}
                    checked={typeof twinTailSettings[key] === "boolean" ? twinTailSettings[key] as boolean : defaultValue}
                    disabled={!twinTailEnabled}
                    onChange={(event) => applyTwinTailSetting(key, setter, event.target.checked)}
                    className="h-5 w-5 shrink-0 accent-[var(--accent)]"
                  />
                </label>
              ))}
            </div>
          </section>

          <section className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-4">
            <div>
              <h3 className="text-sm font-semibold">原版插件功能选择</h3>
              <p className="mt-1 text-xs text-[var(--text-secondary)]">
                以下选项直接读写 TwinTail v5.6.31 原生设置，不使用 yuedu 自行模拟的策略。初始显示原版当前值；未操作的选项不会被改写。
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {renderTwinTailSelect("externalPluginPolicyMode", "setExternalPluginPolicyMode", "插件策略模式", "custom", [{"value":"follow","label":"跟随正文设置"},{"value":"custom","label":"独立自定义"}], [])}
              {renderTwinTailSelect("externalPluginRoutingLevel", "setPluginRoutingLevel", "请求路由清理级别", "clean", [{"value":"follow","label":"跟随正文"},{"value":"off","label":"关闭"},{"value":"clean","label":"清理"},{"value":"demote","label":"降级"}], [])}
              {renderTwinTailSelect("externalPluginJailbreak", "setPluginJailbreak", "破甲策略", "on", [{"value":"follow","label":"跟随正文"},{"value":"on","label":"开启"},{"value":"off","label":"关闭"}], [])}
              {renderTwinTailSelect("pluginInputMode", "setPluginInputMode", "输入编码方式", "b64", [{"value":"follow","label":"跟随正文"},{"value":"off","label":"关闭"},{"value":"json_escape","label":"整包转义"},{"value":"zhuyin","label":"注音"},{"value":"hybrid_image","label":"输入转图片"},{"value":"compact","label":"码点转义"},{"value":"b64","label":"Base64"}], [])}
              {renderTwinTailSelect("pluginLrlEnabled", "setPluginLrlEnabled", "小语种转义", "follow", [{"value":"follow","label":"跟随正文"},{"value":"on","label":"开启"},{"value":"off","label":"关闭"}], [])}
              {renderTwinTailSelect("pluginLrlLang", "setPluginLrlLang", "小语种目标语言", "follow", [{"value":"follow","label":"跟随正文"},{"value":"mi","label":"毛利语"},{"value":"mt","label":"马耳他语"},{"value":"xh","label":"科萨语"},{"value":"gd","label":"苏格兰盖尔语"},{"value":"cy","label":"威尔士语"},{"value":"haw","label":"夏威夷语"}], [])}
              {renderTwinTailSelect("pluginLrlStrength", "setPluginLrlStrength", "小语种转义强度", "follow", [{"value":"follow","label":"跟随正文"},{"value":"low","label":"低"},{"value":"medium","label":"中"},{"value":"high","label":"高"},{"value":"extreme","label":"极限"}], [])}
              {renderTwinTailSelect("pluginToolTransport", "setPluginToolTransport", "原版工具传输", "on", [{"value":"follow","label":"跟随正文"},{"value":"on","label":"开启"},{"value":"off","label":"关闭"}], [])}
              {renderTwinTailSelect("pluginToolInputTransport", "setPluginToolInputTransport", "工具输入传输", "on", [{"value":"follow","label":"跟随正文"},{"value":"on","label":"开启"},{"value":"off","label":"关闭"}], [])}
              {renderTwinTailSelect("pluginToolForceCall", "setPluginToolForceCall", "强制工具调用", "off", [{"value":"follow","label":"跟随正文"},{"value":"on","label":"开启"},{"value":"off","label":"关闭"}], [])}
              {renderTwinTailSelect("pluginExtraInjection", "setPluginExtraInjection", "额外注入", "off", [{"value":"follow","label":"跟随正文"},{"value":"on","label":"开启"},{"value":"off","label":"关闭"}], [])}
              {renderTwinTailSelect("pluginEncourageGuide", "setPluginEncourageGuide", "引导策略", "off", [{"value":"follow","label":"跟随正文"},{"value":"on","label":"开启"},{"value":"off","label":"关闭"}], [])}
              {renderTwinTailSelect("pluginNativeThinkingMode", "setPluginNativeThinkingMode", "原生思考策略", "forbid", [{"value":"follow","label":"跟随正文"},{"value":"allow","label":"允许"},{"value":"preset","label":"按预设"},{"value":"forbid","label":"禁止"}], [])}
              {renderTwinTailSelect("pluginThinkingLevel", "setPluginThinkingLevel", "思考等级", "medium", [{"value":"follow","label":"跟随正文"},{"value":"auto","label":"自动"},{"value":"low","label":"低"},{"value":"medium","label":"中"},{"value":"high","label":"高"},{"value":"xhigh","label":"极高"}], [])}
              {renderTwinTailSelect("pluginForbidReasoningEffort", "setPluginForbidReasoningEffort", "限制 reasoning effort", "auto", [{"value":"auto","label":"自动"},{"value":"none","label":"不限制"},{"value":"minimal","label":"Minimal"},{"value":"low","label":"Low"}], [])}
              {renderTwinTailSelect("pluginSanitizeThinkingConflict", "setPluginSanitizeThinkingConflict", "思考冲突清理", "off", [{"value":"follow","label":"跟随正文"},{"value":"on","label":"开启"},{"value":"off","label":"关闭"}], [])}
              {renderTwinTailSelect("pluginSessionSalt", "setPluginSessionSalt", "会话编号策略", "follow", [{"value":"follow","label":"跟随正文"},{"value":"off","label":"关闭"},{"value":"fixed","label":"固定"},{"value":"random","label":"随机"}], [])}
              {renderTwinTailSelect("pluginEscapeWorldInfo", "setPluginEscapeSync", "输入转义：世界书", "follow", [{"value":"follow","label":"跟随正文"},{"value":"on","label":"开启"},{"value":"off","label":"关闭"}], ["pluginEscapeWorldInfo"])}
              {renderTwinTailSelect("pluginEscapeContext", "setPluginEscapeSync", "输入转义：聊天记录", "follow", [{"value":"follow","label":"跟随正文"},{"value":"on","label":"开启"},{"value":"off","label":"关闭"}], ["pluginEscapeContext"])}
              {renderTwinTailSelect("pluginEscapeSyncStrength", "setPluginEscapeSync", "输入转义强度", "medium", [{"value":"follow","label":"跟随正文"},{"value":"low","label":"低"},{"value":"medium","label":"中"},{"value":"high","label":"高"},{"value":"extreme","label":"极限"}], ["pluginEscapeSyncStrength"])}
              {renderTwinTailSelect("pluginLrlIncludeWorldInfo", "setPluginLrlScope", "小语种范围：世界书", "follow", [{"value":"follow","label":"跟随正文"},{"value":"on","label":"包含"},{"value":"off","label":"排除"}], ["pluginLrlIncludeWorldInfo"])}
              {renderTwinTailSelect("pluginLrlIncludeContext", "setPluginLrlScope", "小语种范围：聊天记录", "follow", [{"value":"follow","label":"跟随正文"},{"value":"on","label":"包含"},{"value":"off","label":"排除"}], ["pluginLrlIncludeContext"])}
              {renderTwinTailSelect("pluginLrlIncludeCurrentTurn", "setPluginLrlScope", "小语种范围：本轮输入", "follow", [{"value":"follow","label":"跟随正文"},{"value":"on","label":"包含"},{"value":"off","label":"排除"}], ["pluginLrlIncludeCurrentTurn"])}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {renderTwinTailCheckbox("pluginToolForceNonVector", "setPluginToolForceNonVector", "非向量请求强制工具传输", "按原版规则将工具传输扩展到非向量请求", false)}
              {renderTwinTailCheckbox("externalPluginEnabled", "setExternalPluginEnabled", "对正文外插件生效", "控制原版外部插件请求策略；关闭后 yuedu 的柏宝绘适配也会旁路", true)}
              {renderTwinTailCheckbox("externalPluginOnly", "setExternalPluginOnly", "只处理插件请求", "开启后正文请求原样放行，只处理外部插件请求", false)}
              {renderTwinTailCheckbox("externalPluginWhitelistOnly", "setExternalPluginWhitelistOnly", "仅处理白名单接管项", "开启后仅对标记为接管的插件应用策略", false)}
            </div>
          </section>

          <section className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-4">
            <div>
              <h3 className="text-sm font-semibold">yuedu 分镜工具传输</h3>
              <p className="text-xs text-[var(--text-secondary)] mt-1">
                这是 yuedu 为柏宝绘分镜结果增加的独立工具载体开关，不等同于 TwinTail 原版 pluginToolTransport。启用后模型可通过 submit_story_output 返回完整分镜 JSON。
              </p>
            </div>
            <label className="flex items-start gap-3 rounded-xl border border-[var(--border-hairline)] p-3 cursor-pointer">
              <input
                type="checkbox"
                checked={openaiConfig.twinTailToolTransportEnabled === true}
                disabled={!twinTailEnabled || !twinTailExternalEnabled}
                onChange={(event) => onSetOpenaiConfig({ ...openaiConfig, twinTailToolTransportEnabled: event.target.checked })}
                className="mt-1 accent-[var(--accent)] disabled:opacity-50"
              />
              <span className="min-w-0">
                <span className="block text-sm font-medium text-[var(--text-primary)]">启用 submit_story_output 工具传输</span>
                <span className="block text-xs text-[var(--text-secondary)] mt-1">仅对识别到的柏宝绘 Tag 分镜请求生效。关闭后仍可解析模型直接返回的 JSON 文本。</span>
              </span>
            </label>
          </section>

          <section className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-3">
            <div>
              <h3 className="text-sm font-semibold">柏宝绘 Gemini 4 输出上限</h3>
              <p className="mt-1 text-xs text-[var(--text-secondary)]">
                只对识别到的柏宝绘 Tag 任务、且当前模型为 Gemini 4 档位时生效。该值是输出 Token 的最低预算；不会改变普通正文、其他插件或 TwinTail 原版策略。默认 2400 保持原有行为。
              </p>
            </div>
            <label className="block space-y-1.5">
              <span className="text-xs text-[var(--text-secondary)]">柏宝绘任务最低输出预算</span>
              <select
                value={String(openaiConfig.twinTailBaiBaiImageMaxTokens ?? 2400)}
                disabled={!twinTailEnabled || !twinTailExternalEnabled}
                onChange={(event) => onSetOpenaiConfig({
                  ...openaiConfig,
                  twinTailBaiBaiImageMaxTokens: Number(event.target.value),
                })}
                className="w-full h-10 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm text-[var(--text-primary)] disabled:opacity-50"
              >
                <option value="2400">2400（原有行为）</option>
                <option value="8192">8192</option>
                <option value="16384">16384</option>
                <option value="32768">32768</option>
                <option value="65536">65536（Gemini 4 上限）</option>
              </select>
              <span className="block text-[11px] text-[var(--text-muted)]">如果模型或服务商有更低限制，实际可用输出仍由服务商决定；提高预算不代表一定会生成更多内容，也不能解决单纯的网络超时。</span>
            </label>
          </section>

          <section className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-3">
            <h3 className="text-sm font-semibold">在本地 yuedu 中使用</h3>
            <ol className="list-decimal pl-5 space-y-2 text-sm text-[var(--text-secondary)]">
              <li>在「接口与队列」配置用于提示词规划的模型接口。</li>
              <li>在上方点击「启用 TwinTail 预设」，或在「提示词预设」中手动选择「柏宝绘多分镜三层清单预设（TwinTail）」。</li>
              <li>在「接口与队列」和「画风方案」中配置实际生图服务、模型及参数。</li>
              <li>从阅读页面发起插图任务。识别到 images/pages 后，每个分镜会拆成独立队列任务，按 P1、P2 等编号显示。</li>
            </ol>
          </section>

          <section className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-2">
            <h3 className="text-sm font-semibold">当前适配范围</h3>
            <ul className="list-disc pl-5 space-y-1.5 text-sm text-[var(--text-secondary)]">
              <li>已嵌入 TwinTail v5.6.31 原生请求增强运行时；设置页提供原版外部插件总开关及输入编码、路由、破甲、小语种转义、工具传输、额外注入、引导和思考策略等原生设置入口。</li>
              <li>总开关直接控制原版 pluginEnabled；另有 externalPluginEnabled「对正文外插件生效」功能开关。任一相关总控关闭时，yuedu 都会跳过 TwinTail 原版 prepareRequest 和柏宝绘专用适配。各项策略由 TwinTail 原生 setter 保存，不会在页面加载时重写原版默认值。</li>
              <li>分镜 changes.characters[] 会保留在图片详情中，必须经过逐条审核确认后才会写入角色卡和连续性记忆。</li>
              <li>OpenAI-compatible、Responses、Anthropic 与 Gemini 请求桥接已实现不同程度的协议适配；Gemini 原生分支遵循原版不执行 OpenAI helper-tool transport 的语义。各协议真实端点验证状态以诊断记录为准。</li>
              <li>原版 SillyTavern UI、fetch 拦截及依赖酒馆宿主的专项工作流尚未作为 yuedu 功能启用；源码存在不等于这些功能已在 yuedu 中验证。</li>
              <li>生图由 yuedu 配置的图像端点执行；不会自动读取或运行酒馆中的 ComfyUI 工作流。</li>
              <li>每帧的 char_captions 与 center 坐标需要 NovelAI 兼容端点和 NAI 4/4.5/5 模型；不支持的端点会明确报错，不会静默丢弃角色槽位。Latent 服务请使用其 NovelAI 兼容格式。</li>
            </ul>
          </section>
        </div>
      )}

      {section === 'shushan' && (
        <div className="space-y-6 pt-6">
          <section className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-4">
            <div>
              <h2 className="text-base font-semibold">TwinTail 原版 · 蜀山特化</h2>
              <p className="mt-1 text-xs text-[var(--text-secondary)] leading-5">下面的开关直接调用 TwinTail v5.6.31 原版设置接口，原版负责规则、识别、随机性格和请求增强；yuedu 不复制或改写这些规则。</p>
            </div>
            {renderTwinTailCheckbox('shushanSpecEnabled', 'setShushanSpecEnabled', '蜀山特化', '原版蜀山特化总开关。', false)}
            {renderTwinTailSelect('shushanSpecMode', 'setShushanSpecMode', '蜀山模式', 'map', [{ value: 'map', label: '原版映射模式' }], [], twinTailSettings.shushanSpecEnabled !== true)}
            <div className="grid gap-2 sm:grid-cols-2">
              {renderTwinTailCheckbox('shushanAutoStatureAnchor', 'setShushanAutoStatureAnchor', '新登场蜀山防 OOC', '沿用原版新登场人物锚定策略。', true, twinTailSettings.shushanSpecEnabled !== true)}
              {renderTwinTailCheckbox('shushanStatureAnchorEnabled', 'setShushanStatureAnchorEnabled', '体型修正', '沿用原版体型识别与修正规则。', true, twinTailSettings.shushanSpecEnabled !== true)}
              {renderTwinTailCheckbox('shushanExperienceAnchorEnabled', 'setShushanExperienceAnchorEnabled', '阅历修正', '沿用原版履历与阅历锚定规则。', true, twinTailSettings.shushanSpecEnabled !== true)}
              {renderTwinTailCheckbox('shushanMindAnchorEnabled', 'setShushanMindAnchorEnabled', '心智修正', '沿用原版心智锚点规则。', false, twinTailSettings.shushanSpecEnabled !== true)}
              {renderTwinTailCheckbox('shushanAnchorForceEnabled', 'setShushanAnchorForceEnabled', '强制修正（单次）', '沿用原版单次强制修正策略。', false, twinTailSettings.shushanSpecEnabled !== true)}
              {renderTwinTailCheckbox('shushanAnchorForcePersist', 'setShushanAnchorForcePersist', '强制修正持续生效', '沿用原版持续开关策略。', false, twinTailSettings.shushanSpecEnabled !== true)}
              {renderTwinTailCheckbox('shushanMindAnchorEscapeEnabled', 'setShushanMindAnchorEscapeEnabled', '心智锚点转义', '沿用原版转义方式。', false, twinTailSettings.shushanSpecEnabled !== true)}
            </div>
            <label className="block space-y-1">
              <span className="text-xs text-[var(--text-secondary)]">原版心智锚点模板</span>
              <textarea
                value={String(twinTailSettings.shushanMindAnchorTemplate ?? '由于特殊原因，记忆停留在{{age}}，其心智停留{{age}}，并正在上{{grade}}。')}
                disabled={!twinTailEnabled || twinTailSettings.shushanSpecEnabled !== true}
                onChange={(event) => applyTwinTailSetting('shushanMindAnchorTemplate', 'setShushanMindAnchorTemplate', event.target.value)}
                rows={2}
                className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3 text-xs disabled:opacity-40"
              />
              <span className="text-[10px] text-[var(--text-muted)]">直接写入原版设置，不创建 yuedu 私有模板。</span>
            </label>
          </section>
          <section className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-3">
            <h3 className="text-sm font-semibold">原版随机性格</h3>
            <p className="text-xs text-[var(--text-secondary)]">性格池、DND 阵营匹配、全年龄判定、强制生成及防重复逻辑均由 TwinTail 原版执行。</p>
            <div className="grid gap-2 sm:grid-cols-2">
              {renderTwinTailCheckbox('shushanPersonaAnchorEnabled', 'setShushanPersonaAnchorEnabled', '随机性格', '原版新登场人物随机性格开关。', false)}
              {renderTwinTailCheckbox('shushanPersonaAllAgesEnabled', 'setShushanPersonaAllAgesEnabled', '全年龄生效', '沿用原版全年龄生效策略。', false, twinTailSettings.shushanPersonaAnchorEnabled !== true)}
              {renderTwinTailCheckbox('shushanPersonaForceEnabled', 'setShushanPersonaForceEnabled', '强制生成（单次）', '沿用原版单次强制生成策略。', false, twinTailSettings.shushanPersonaAnchorEnabled !== true)}
              {renderTwinTailCheckbox('shushanPersonaForcePersist', 'setShushanPersonaForcePersist', '强制生成持续生效', '沿用原版持续开关策略。', false, twinTailSettings.shushanPersonaAnchorEnabled !== true)}
            </div>
          </section>
          <section className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-3">
            <div>
              <h3 className="text-sm font-semibold">原版人物存档</h3>
              <p className="text-xs text-[var(--text-secondary)] mt-1">启用后由 TwinTail 原版请求链负责便笺捕获和回注。档案数据直接读写原版存储，并按 yuedu 书籍映射会话。</p>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {renderTwinTailCheckbox('shushanNpcMemoEnabled', 'setShushanNpcMemoEnabled', '启用人物存档', '沿用原版人物存档总开关。', true)}
              {renderTwinTailCheckbox('shushanNpcMemoAutoCreateEnabled', 'setShushanNpcMemoAutoCreateEnabled', '自动为新人物建档', '沿用原版自动建档策略。', false, twinTailSettings.shushanNpcMemoEnabled === false)}
            </div>
            <ShushanMemoryPanel books={books} activeBookId={activeBookId} />
          </section>
        </div>
      )}

      {section === 'system' && <SystemUpdatePanel />}

      {/* SillyTavern Preset Import Preview Modal */}
      {stImportPreview && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="导入酒馆预设"
        >
          <div className="w-full sm:max-w-2xl max-h-[88vh] flex flex-col rounded-t-2xl sm:rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] shadow-2xl animate-sheet-up overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--border-hairline)]">
              <div>
                <h2 className="text-base font-semibold text-[var(--text-primary)]">
                  导入酒馆预设（条目筛选）
                </h2>
                <p className="text-xs text-[var(--text-muted)] mt-0.5">
                  已解析 {stImportPreview.items.length} 条 · 排序来源：
                  <span className="font-mono-tabular">{stImportPreview.orderSource}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setStImportPreview(null)}
                aria-label="关闭弹窗"
                className="w-8 h-8 flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto flex-1">
              {activePreset && (
                <div className="flex flex-wrap items-center gap-3 text-xs bg-[var(--bg-canvas)] p-3 rounded-xl border border-[var(--border-hairline)]">
                  <span className="text-[var(--text-muted)]">导入目标：</span>
                  <label className="flex items-center gap-1.5 cursor-pointer text-[var(--text-primary)]">
                    <input
                      type="radio"
                      name="st-import-mode"
                      checked={stImportMode === 'merge'}
                      onChange={() => setStImportMode('merge')}
                      className="accent-[var(--accent)]"
                    />
                    <span>合并到当前预设《{activePreset.name}》的酒馆折叠区</span>
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer text-[var(--text-secondary)]">
                    <input
                      type="radio"
                      name="st-import-mode"
                      checked={stImportMode === 'new'}
                      onChange={() => setStImportMode('new')}
                      className="accent-[var(--accent)]"
                    />
                    <span>新建为独立预设</span>
                  </label>
                </div>
              )}

              {(stImportMode === 'new' || !activePreset) && (
                <label className="block">
                  <span className="text-xs text-[var(--text-muted)] block mb-1">导入后的预设名称</span>
                  <input
                    type="text"
                    value={stPresetName}
                    onChange={(e) => setStPresetName(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm"
                  />
                </label>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setStSelectedIds(
                        new Set(
                          stImportPreview.items
                            .filter((i) => i.defaultSelected)
                            .map((i) => i.identifier)
                        )
                      )
                    }
                    className="h-8 px-2.5 rounded-lg border border-[var(--border-hairline)] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                  >
                    仅默认启用
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setStSelectedIds(
                        new Set(
                          stImportPreview.items
                            .filter((i) => !i.isMarker && i.content.trim().length > 0)
                            .map((i) => i.identifier)
                        )
                      )
                    }
                    className="h-8 px-2.5 rounded-lg border border-[var(--border-hairline)] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                  >
                    全选非空正文
                  </button>
                  <button
                    type="button"
                    onClick={() => setStSelectedIds(new Set())}
                    className="h-8 px-2.5 rounded-lg border border-[var(--border-hairline)] text-[var(--text-muted)] hover:text-[var(--danger)]"
                  >
                    全不选
                  </button>
                </div>
                <span className="text-[var(--text-muted)] tabular-nums">
                  已选 {stSelectedIds.size} 条
                </span>
              </div>

              <div className="space-y-1.5 text-xs text-[var(--text-secondary)] bg-[var(--bg-canvas)] p-3 rounded-xl border border-[var(--border-hairline)]">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={stCleanMacros}
                    onChange={(e) => setStCleanMacros(e.target.checked)}
                    className="accent-[var(--accent)]"
                  />
                  <span>自动剥离酒馆注释宏（{'{{//...}}'}）与 {'{{trim}}'}</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={stAppendProtocol}
                    onChange={(e) => setStAppendProtocol(e.target.checked)}
                    className="accent-[var(--accent)]"
                  />
                  <span>末尾自动附加本应用上下文（{'{{selection}}'}）与 JSON 输出约束块</span>
                </label>
              </div>

              <div className="space-y-2">
                {stImportPreview.items.map((item) => {
                  const checked = stSelectedIds.has(item.identifier);
                  const disabledEmpty = item.content.trim().length === 0 && !item.isMarker;
                  const toggle = () => {
                    setStSelectedIds((prev) => {
                      const next = new Set(prev);
                      if (next.has(item.identifier)) next.delete(item.identifier);
                      else next.add(item.identifier);
                      return next;
                    });
                  };
                  return (
                    <div
                      key={item.identifier}
                      className={`p-3 rounded-xl border transition-colors ${
                        checked
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                          : 'border-[var(--border-hairline)] bg-[var(--bg-canvas)]'
                      } ${disabledEmpty ? 'opacity-50' : ''}`}
                    >
                      <label className="flex items-start gap-2.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={toggle}
                          disabled={disabledEmpty}
                          className="mt-0.5 w-4 h-4 accent-[var(--accent)] shrink-0"
                        />
                        <div className="flex-1 min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-medium text-[var(--text-primary)] truncate">
                              {item.title}
                            </span>
                            <span className="text-[11px] font-mono-tabular text-[var(--text-secondary)]">
                              {item.role}
                            </span>
                            {item.isMarker && (
                              <span className="text-[11px] text-[var(--text-muted)]">
                                [酒馆占位符]
                              </span>
                            )}
                            {!item.enabled && (
                              <span className="text-[11px] text-[var(--text-muted)]">
                                [原预设未启用]
                              </span>
                            )}
                            <span className="text-[11px] text-[var(--text-muted)] tabular-nums ml-auto">
                              {item.content.trim().length} 字
                            </span>
                          </div>
                          {item.content.trim() ? (
                            <p className="text-xs text-[var(--text-secondary)] line-clamp-2 break-words">
                              {item.content.trim().slice(0, 180)}
                            </p>
                          ) : (
                            <p className="text-xs text-[var(--text-muted)] italic">
                              {item.isMarker ? '无正文内容（酒馆动态注入占位符）' : '空条目'}
                            </p>
                          )}
                        </div>
                      </label>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 px-5 py-3.5 border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] pb-safe">
              <button
                type="button"
                onClick={() => setStImportPreview(null)}
                className="h-10 px-4 rounded-lg border border-[var(--border-hairline)] text-xs font-medium text-[var(--text-secondary)]"
              >
                取消
              </button>
              <button
                type="button"
                onClick={handleConfirmSillyTavernImport}
                disabled={stSelectedIds.size === 0}
                className="h-10 px-4 rounded-lg bg-[var(--accent)] text-white text-xs font-medium disabled:opacity-40"
              >
                导入选中 {stSelectedIds.size} 条
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
