# TwinTail v5.6.31 API 与 yuedu 宿主适配盘点

> 源文件：`twintail-source-review/-_v5.6.31.json`（原始文件 SHA `4510e5a0d621103d9c52176fbd246f44d1fbd4bd`）。本文件为静态源码审计，不代表接口已在 yuedu 中运行。

## 1. 核心结论

- 原版通过 `window.__twintailPlugin__` 暴露 API。
- 静态提取到 **187 个顶层 API 项**（包括属性、方法和 `_internals`）。
- 核心请求入口为 `prepareRequest(rawPayload, targetUrl = '', requestMeta = null)`。
- `prepareRequest` 返回旁路或已准备请求的结果；必须保留完整原始请求体和目标 URL，不能只传 messages。
- 原版 API 暴露发生在 `init()` 中的 `loadSettings()`、`loadPaddingLibrary()`、`loadRunHistory()` 之后；而 `init()` 还会安装全局 fetch 拦截、注册酒馆事件、访问 DOM、启动更新检查和 UI。**因此公开 API 本身并不是一个可直接 import 的无宿主模块。**
- 当前最重要的工程任务是让 yuedu 提供宿主接口并安全启动原版核心，不是先重写 API 内部功能。

## 2. 原版公开 API 项目清单


### 核心生命周期与请求

`instanceId`、`version`、`supportsExternalClicheRadar`、`getStatus`、`status`、`getSettings`、`getRunHistory`、`clearRunHistory`、`resetCircuitBreakers`、`formatRunHistoryText`、`diagnoseToolForLog`、`getContinueTransportState`、`setPluginEnabled`、`prepareRequest`、`extractContent`、`dispose`、`_internals`

### 主插件策略与模型控制

`setAllowNonCjkReasoningFallback`、`setHydrogenThinkingLevel`、`setOtherThinkingLevel`、`setSessionSaltMode`、`setSessionSaltEnabled`、`setSanitizeThinkingConflict`、`setNativeThinkingMode`、`setForbidReasoningEffort`、`setExtraInjectionEnabled`、`setEncourageGuideEnabled`、`setRoutingLevel`、`setStreamToolAntiRoute`、`setJailbreakEnabled`、`setPreserveTrailingPrefill`、`setSystemDemote`、`setPerfMode`

### 外部插件策略

`setPluginEnabled`、`setToolTransport`、`setToolOuterCoverEnabled`、`setToolForceCall`、`setToolInputTransport`、`setToolInputPackDemotedTail`、`setToolWorldTransport`、`setToolWorldCloseReceipt`、`setInputEscapeEnabled`、`setInputMode`、`setInputLrlEnabled`、`setInputLrlLang`、`setInputLrlStrength`、`setInputLrlScope`、`setPluginLrlEnabled`、`setPluginLrlLang`、`setPluginLrlStrength`、`setPluginLrlScope`、`setInputEscapeIncludeWorldInfo`、`setInputEscapeIncludeContext`、`setInputEscapeIncludeCurrentTurn`、`setInputEscapeSyncStrength`、`setInputImageB64Enabled`、`setInputImageCurrentTurnB64Strength`、`setInputImageSyncMaxPages`、`setInputImageB64Mode`、`setExternalPluginEnabled`、`setExternalPluginOnly`、`setExternalPluginWhitelistOnly`、`setExternalPluginPolicyMode`、`setPluginThinkingLevel`、`setPluginSessionSalt`、`setPluginSanitizeThinkingConflict`、`setPluginNativeThinkingMode`、`setPluginForbidReasoningEffort`、`setPluginExtraInjection`、`setPluginEncourageGuide`、`setPluginRoutingLevel`、`setPluginJailbreak`、`setPluginInputMode`、`setPluginToolTransport`、`setPluginToolForceCall`、`setPluginToolForceNonVector`、`setPluginToolInputTransport`、`setPluginWhitelistCustomPolicy`、`setPluginWhitelistFolderCustomPolicy`、`setExternalPlugin`

### 输入/工具/缓存/文本处理

`prewarmCurrentChatLrl`、`clearLrlCache`、`getLrlCacheStats`、`toggleInputImageB64Part`、`setPaddingSlot`、`setPaddingSlotText`、`setCustomPaddingEnabled`、`setCustomPaddingLoopFill`、`setCustomPaddingText`、`getCustomPaddingLibrary`、`applyTextLibraryMarkers`、`compactEncode`

### 快捷预设与专项预设

`getQuickPresets`、`getActiveQuickPreset`、`applyQuickPreset`、`saveCurrentAsCustomPreset`、`addQuickCustomSlot`、`removeQuickCustomSlot`、`renameQuickCustomSlot`、`setQuickCustomSlotPage`、`getTransAmQuickPresets`、`getActiveTransAmQuickPreset`、`applyTransAmQuickPreset`、`saveCurrentTransAmAsCustomPreset`、`addTransAmQuickCustomSlot`、`removeTransAmQuickCustomSlot`、`renameTransAmQuickCustomSlot`、`setTransAmQuickCustomSlotPage`、`getHuluQuickPresets`、`getActiveHuluQuickPreset`、`applyHuluQuickPreset`、`saveCurrentHuluAsCustomPreset`、`addHuluQuickCustomSlot`、`removeHuluQuickCustomSlot`、`renameHuluQuickCustomSlot`、`setHuluQuickCustomSlotPage`

### 三红/呼噜及专项能力

`setShushanSpecEnabled`、`setShushanSpecMode`、`setShushanAutoStatureAnchor`、`setShushanStatureAnchorEnabled`、`setShushanExperienceAnchorEnabled`、`setShushanMindAnchorEnabled`、`setShushanAnchorForceEnabled`、`setShushanAnchorForcePersist`、`setShushanMindAnchorEscapeEnabled`、`setShushanMindAnchorTemplate`、`setShushanPersonaAnchorEnabled`、`setShushanPersonaAllAgesEnabled`、`setShushanPersonaForceEnabled`、`setShushanPersonaForcePersist`、`setShushanNpcMemoEnabled`、`setShushanNpcMemoAutoCreateEnabled`、`getShushanNpcMemosForSession`、`upsertShushanNpcMemoManual`、`setShushanNpcMemoLocked`、`deleteShushanNpcMemo`、`clearShushanNpcMemos`、`getTransAmStatus`、`setTransAmMode`、`setTransAmRoutingLevel`、`setTransAmCacheFirst`、`setTransAmProfile`、`setTransAmCustomSetting`、`setTransAmThemeRed`、`getTransAmQuickPresets`、`setTransAmQuickCustomSlotPage`、`setTransAmBurstEnabled`、`getTransAmEffectiveConfig`、`getHuluStatus`、`setHuluMode`、`setHuluCacheFirst`、`setHuluCustomSetting`、`setHuluThemeAccent`、`setHuluBurstEnabled`、`getHuluEffectiveConfig`、`getHuluQuickPresets`、`setHuluQuickCustomSlotPage`

### UI/兼容/维护接口

`openPanel`、`checkUpdate`、`getUpdateInfo`、`closePanel`、`testSelfHealSubApi`、`testSelfHealEndpoint`、`fetchSelfHealModels`、`setExternalPluginEnabled`、`setExternalPluginOnly`、`setExternalPluginWhitelistOnly`、`setExternalPluginPolicyMode`、`setExternalPlugin`、`setSystemDemote`、`setUiEntries`、`getUiEntries`、`listLegacySettings`、`cleanLegacySettings`、`resetDefaultSettings`、`openUpgradePrompt`、`setUiLightMode`、`setUiFontScale`、`getUiFontScales`、`setUiTheme`、`setUiIntroAnimEnabled`、`getUiThemes`

### 白名单/讽刺雷达与其他扩展

`supportsExternalClicheRadar`、`getClicheRadarState`、`getClicheRadarConfig`、`setClicheRadarConfig`、`addClicheRadarWhitelist`、`removeClicheRadarWhitelist`、`clearClicheRadarWhitelist`、`scanClicheRadarPreview`、`setExternalPluginEnabled`、`setExternalPluginOnly`、`setExternalPluginWhitelistOnly`、`setExternalPluginPolicyMode`、`getPluginWhitelistCustomPolicy`、`getPluginWhitelistFolderCustomPolicy`、`setPluginWhitelistCustomPolicy`、`setPluginWhitelistFolderCustomPolicy`、`setExternalPlugin`、`setUiEntries`、`getUiEntries`、`salvageLastResponse`、`repairLastFloorEscapes`

### 完整顶层名称清单

以下按原版对象定义顺序提取，便于后续逐项核对，不代表每项都需要 yuedu 提供独立 UI：

```text
instanceId, version, supportsExternalClicheRadar, openPanel, checkUpdate, getUpdateInfo, closePanel, getStatus, status, getSettings, getRunHistory, clearRunHistory, resetCircuitBreakers, formatRunHistoryText, diagnoseToolForLog, testSelfHealSubApi, testSelfHealEndpoint, fetchSelfHealModels, getClicheRadarState, getClicheRadarConfig, setClicheRadarConfig, addClicheRadarWhitelist, removeClicheRadarWhitelist, clearClicheRadarWhitelist, scanClicheRadarPreview, getContinueTransportState, setAllowNonCjkReasoningFallback, setPluginEnabled, setHydrogenThinkingLevel, setOtherThinkingLevel, setSessionSaltMode, setSessionSaltEnabled, setSanitizeThinkingConflict, setNativeThinkingMode, setForbidReasoningEffort, setExtraInjectionEnabled, setEncourageGuideEnabled, setRoutingLevel, setStreamToolAntiRoute, setJailbreakEnabled, setShushanSpecEnabled, setShushanSpecMode, setShushanAutoStatureAnchor, setShushanStatureAnchorEnabled, setShushanExperienceAnchorEnabled, setShushanMindAnchorEnabled, setShushanAnchorForceEnabled, setShushanAnchorForcePersist, setShushanMindAnchorEscapeEnabled, setShushanMindAnchorTemplate, setShushanPersonaAnchorEnabled, setShushanPersonaAllAgesEnabled, setShushanPersonaForceEnabled, setShushanPersonaForcePersist, setShushanNpcMemoEnabled, setShushanNpcMemoAutoCreateEnabled, getShushanNpcMemosForSession, upsertShushanNpcMemoManual, setShushanNpcMemoLocked, deleteShushanNpcMemo, clearShushanNpcMemos, setStreamJsonShell, setStreamJsonShellSubMode, setStreamJsonShellStrength, setAntiTruncBoostEnabled, setAntiTruncBoostMode, setToolTransport, setToolOuterCoverEnabled, setToolForceCall, setToolInputTransport, setToolInputPackDemotedTail, setToolWorldTransport, setToolWorldCloseReceipt, setInputEscapeEnabled, setInputMode, setInputLrlEnabled, setInputLrlLang, setInputLrlStrength, setInputLrlScope, setPluginLrlEnabled, setPluginLrlLang, setPluginLrlStrength, setPluginLrlScope, prewarmCurrentChatLrl, clearLrlCache, getLrlCacheStats, setInputEscapeIncludeWorldInfo, setInputEscapeIncludeContext, setInputEscapeIncludeCurrentTurn, setInputEscapeSyncStrength, setInputImageB64Enabled, setInputImageCurrentTurnB64Strength, setInputImageSyncMaxPages, setInputImageB64Mode, toggleInputImageB64Part, setPreserveTrailingPrefill, setExternalPluginEnabled, setExternalPluginOnly, setExternalPluginWhitelistOnly, setExternalPluginPolicyMode, setPluginThinkingLevel, setPluginSessionSalt, setPluginSanitizeThinkingConflict, setPluginNativeThinkingMode, setPluginForbidReasoningEffort, setPluginExtraInjection, setPluginEncourageGuide, setPluginRoutingLevel, setPluginJailbreak, setPluginInputMode, setPluginToolTransport, setPluginToolForceCall, setPluginToolForceNonVector, setPluginToolInputTransport, getPluginWhitelistCustomPolicy, getPluginWhitelistFolderCustomPolicy, setPluginWhitelistCustomPolicy, setPluginWhitelistFolderCustomPolicy, setPaddingSlot, setPaddingSlotText, setCustomPaddingEnabled, setCustomPaddingLoopFill, setCustomPaddingText, getCustomPaddingLibrary, setExternalPlugin, setSystemDemote, applyTextLibraryMarkers, compactEncode, prepareRequest, extractContent, setUiEntries, getUiEntries, salvageLastResponse, repairLastFloorEscapes, listLegacySettings, setPerfMode, cleanLegacySettings, resetDefaultSettings, getTransAmStatus, setTransAmMode, setTransAmRoutingLevel, setTransAmCacheFirst, setTransAmProfile, openUpgradePrompt, setTransAmCustomSetting, setTransAmThemeRed, setUiLightMode, setUiFontScale, getUiFontScales, setUiTheme, setUiIntroAnimEnabled, getUiThemes, getQuickPresets, getActiveQuickPreset, applyQuickPreset, saveCurrentAsCustomPreset, addQuickCustomSlot, removeQuickCustomSlot, renameQuickCustomSlot, setQuickCustomSlotPage, getTransAmQuickPresets, getActiveTransAmQuickPreset, applyTransAmQuickPreset, saveCurrentTransAmAsCustomPreset, addTransAmQuickCustomSlot, removeTransAmQuickCustomSlot, renameTransAmQuickCustomSlot, setTransAmQuickCustomSlotPage, setTransAmBurstEnabled, getTransAmEffectiveConfig, getHuluStatus, setHuluMode, setHuluCacheFirst, setHuluCustomSetting, setHuluThemeAccent, setHuluBurstEnabled, getHuluEffectiveConfig, getHuluQuickPresets, getActiveHuluQuickPreset, applyHuluQuickPreset, saveCurrentHuluAsCustomPreset, addHuluQuickCustomSlot, removeHuluQuickCustomSlot, renameHuluQuickCustomSlot, setHuluQuickCustomSlotPage, dispose, _internals
```

## 3. yuedu 现有接入点对照

| yuedu 现有位置 | 当前职责 | TwinTail 适配判断 |
|---|---|---|
| `src/lib/readerRequestAdapter.ts` | 当前只传 messages 和 protocol/model/taskKind/attempt | 需升级为完整请求级插件钩子：body、targetUrl、requestMeta、provider context、阅读上下文；返回完整修改后的 body/URL/options |
| `server.ts` 模型代理 | 调用 prepareReaderRequest，构造 provider request，发送 fetch | 是最合适的显式请求生命周期集成点；在 provider request 最终发送前调用 TwinTail |
| `src/lib/providerProtocols.ts` | OpenAI、Responses、Gemini、Anthropic 请求构造 | 保留现有协议构造器；TwinTail 应看到与原版兼容的完整协议 body，不应先压缩成统一 messages 丢失字段 |
| `twintailIllustrationAdapter.ts` | BaiBai Image 分镜和工具桥接 | 继续作为一个可选专项适配器，不代表 TwinTail 主体 |

## 4. 宿主依赖初步分类

### yuedu 可以提供的宿主服务
- 阅读会话消息、当前用户输入、历史楼层索引及最近 assistant 输出。
- 当前模型名、provider、请求 URL、协议类型、流式状态和调用来源。
- 插件设置持久化、预设配置存储、运行日志和诊断记录。
- 请求发送/响应结束/取消等生命周期事件。
- 当前阅读预设及必要的角色/书籍元信息。

### 必须特别处理的原版宿主依赖
- `resolveStContext()`：从 `SillyTavern.getContext()` 获取 chat、eventSource、preset 等上下文。
- `readLiveChatMessages()` / `readCurrentUserFloor()`：依赖酒馆实时聊天消息。
- `settingsStorage()`：访问宿主 localStorage。
- `syncFetchInstallation()` / `installFetch()` / `removeFetch()`：接管/恢复宿主全局 fetch；yuedu 不应安装这层全局拦截，应由 server 代理显式调用核心。
- `init()`：除核心初始化外还会执行 DOM 面板/悬浮入口、CSRF 就绪、酒馆事件注册、更新调度、生成跟踪和 UI 生命周期。
- `dispose()`：清理计时器、事件、UI、活动请求，并调用 `removeFetch()`；不能不加区分地直接调用，需确认适配后的卸载行为。

### 当前判断
首选是让原版核心继续使用其完整的 `prepareRequest` 和公开设置/预设 API，同时把宿主依赖路由到 yuedu 服务。不能直接在 Node 服务端运行依赖 `window/document` 的完整 userscript，也不能在未审计 init 副作用前直接注入浏览器页面。

## 5. 推荐的宿主适配契约（待实现）

```ts
interface TwinTailHostAdapter {
  getReaderContext(): {
    messages: Array<Record<string, unknown>>;
    currentUserText: string;
    currentUserFloor: number;
    assistantTail: string[];
    bookId?: string;
    presetId?: string;
  };
  getProviderContext(): {
    protocol: string;
    model: string;
    targetUrl: string;
    isStream: boolean;
    caller: string;
  };
  settings: {
    get<T>(key: string): T | undefined;
    set<T>(key: string, value: T): Promise<void> | void;
    getAll(): Record<string, unknown>;
  };
  diagnostics: {
    record(event: Record<string, unknown>): void;
  };
  lifecycle: {
    on(event: string, listener: (...args: unknown[]) => void): () => void;
  };
}
```

此接口是 yuedu 侧适配目标草案，不是声称原版已支持该接口。下一步需从原版函数读取点确认字段和语义后再定稿。

## 6. 实施顺序

1. 完整盘点原版 API 的参数、返回值、配置副作用和依赖。
2. 确认原版核心能否在无酒馆 UI 模式启动；若不能，做最小启动隔离，不重写业务功能。
3. 建立 Host Adapter，实现阅读上下文、模型上下文、设置存储、事件和诊断。
4. 在 yuedu 模型代理中调用原版 `prepareRequest`，并保留旁路/已改写两种结果。
5. 接通设置和预设 API，再逐项接入其余公开功能。
6. 用原版输入输出 fixture 验证，不把静态审计当作联调通过。

## 7. 状态

- 已完成：公开 API 名称提取；确认 187 项；定位 `prepareRequest`；定位原版 init/fetch/DOM/酒馆事件副作用；定位 yuedu 请求代理现有接入点。
- 未完成：每个公开方法的精确参数/返回值与调用依赖矩阵；Host Adapter 实现；原版核心运行时接入；端到端测试。
