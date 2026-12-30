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


## 15. 2026-12-30：真实请求链与 headless 宿主依赖追踪

本节基于分支 `feature/twintail-reader-adapter` 的实际文件和原始 v5.6.31 JSON 源码追踪，不代表已完成移植或联调。

### yuedu 真实模型请求路径

- 服务端入口位于仓库根目录 `server.ts`，不是 `src/server/`。
- `server.ts` 在模块顶部导入 `prepareReaderRequest / finalizeReaderResponse / registerReaderRequestHook`，并注册 `twinTailIllustrationRequestHook`。
- 主请求流程先构造 `safeMessages`，再调用 `prepareReaderRequest(safeMessages, { protocol, model, attempt })`。
- 随后按需运行 BaiBai Image storyboard tool transport，再调用 `buildProviderRequest(...)`，由该函数重新生成 OpenAI Chat Completions、Responses、Gemini 或 Anthropic 的协议请求体，最后 `safeFetch(endpoint, { body: JSON.stringify(providerRequest.body) })`。
- 重试时会再次从原始 `safeMessages` 调用 `prepareReaderRequest`；响应最终经过 `finalizeReaderResponse`。
- 因而当前 hook 发生在协议 body 构造之前，现有 hook 只接收 messages，无法保留/改写 provider 已成型的完整原始 body。若要对接 TwinTail 的 `prepareRequest(rawPayload, targetUrl, requestMeta)`，应调整代理边界：在 provider body 已完整构造之后、safeFetch 之前调用，而不是继续把 messages 当作唯一输入。

### 原版初始化与运行时限制

- 原版源码是立即执行的浏览器 userscript IIFE；脚本顶层创建 `parentWin` 时就会调用 `hostWindows()`、`rootWindow()` 并访问浏览器窗口环境。它不是可直接在 Node 中 import 的普通模块。
- `init()` 在加载设置、文本库和运行历史后调用 `exposeApi()`，紧接着执行 `registerUiBusBindings()`、`syncFetchInstallation()`、生成跟踪器、徽标、启动后端同步生命周期，并继续进入 CSRF 就绪回调和 SillyTavern 事件注册。
- `syncFetchInstallation()` 会安装原版全局 fetch 拦截；不能在 yuedu 服务端调用完整 `init()`，也不能依靠普通插件设置关闭这项接管。
- `prepareRequest()` 内部直接调用 `readCurrentUserFloor()`；后者调用 `readLiveChatMessages()` 从宿主聊天记录池选取消息，并返回当前用户楼层和其后的 assistant tail。该上下文不是从请求 body 自动可靠推导出来的。
- `prepareRequest()` 的部分专项分支还会调用 `resolveStContext()` 读取角色名/用户名等字段。全局设置、文本库和运行历史则由初始化阶段经 `settingsStorage()` 访问 localStorage。
- 当前源码在 `prepareRequest` 函数体内未发现直接的 `window.`、`document.`、`rootWindow()` 或 `hostDocument()` 读取；主要浏览器依赖经闭包中的宿主 helper 间接进入，尤其是聊天楼层和 SillyTavern context。不能据此推断整个插件可在 Node 环境直接执行。

### 对接结论（本轮确认）

1. 目标仍是保留原版公开大接口与业务处理链，不以 yuedu 当前 messages hook 作为 TwinTail 的最终 API。
2. 最小可行方向不是启动完整 userscript，而是为原版增加一个受控的 headless/embedded 初始化入口：加载原版设置和核心 runtime、暴露原版 API，但跳过 UI bus、DOM 面板、更新徽标/更新调度、CSRF 等酒馆生命周期、SillyTavern 事件注册和全局 fetch 接管。
3. 该入口必须显式注入 Host Adapter：settings storage、reader context（messages/current user floor/assistant tail/book/preset）、provider request metadata、diagnostics/lifecycle。对不存在的酒馆上下文应返回明确的空值/能力状态，不能用虚构聊天记录冒充真实上下文。
4. 请求代理应在完整协议 body 成型后显式调用 `prepareRequest(JSON.stringify(body), endpoint, requestMeta)`；仅当结果为 prepared 且包含有效 body 时替换待发送 body；bypass 或错误按明确策略透传/记录。重试的每次 attempt 都应有稳定的 requestMeta 和一致的 reader context。
5. 目前尚未实现此 headless 入口，也尚未把原版核心作为 yuedu 可执行模块，更未做端到端联调。下一步应先确认原版源码可接受的最小补丁位置和运行时初始化顺序，再动代码。

### 当前边界

- 不在 yuedu 服务端运行浏览器全局 fetch 拦截。
- 不伪造 SillyTavern 全局对象来掩盖依赖。
- 不丢弃 TwinTail 的公开设置/预设/诊断 API；后续应以原版 `exposeApi()` 为基准逐项接入。
- 安全边界不变：只移植合法请求处理、协议适配、预设与文本处理，不新增或强化绕过模型服务商安全防护的能力。


### 15.1 `prepareRequest` 返回契约补充

原版 API 对象直接暴露 `prepareRequest` 函数。源码确认它并非只返回一个改写后的 JSON 字符串：

- 普通 prepared 分支返回 `kind: 'prepared'`、`body`（序列化 JSON）、`request`（对象）、`floor`、`stream`、`policy`、`summary` 及若干分类/工具/诊断字段。
- Google Native 分支也有独立的 prepared 返回结构。
- 还存在 `bypass`、`lrl-skip` 等非 prepared 结果；调用方不能把所有返回值都当成可发送 body。
- 代理适配器应保留完整结果供诊断，并只在明确的 prepared 分支替换 body；对其他分支按原版语义透传或执行对应的安全处理。具体所有返回分支仍需进一步穷举后才能写入正式类型定义。

### 15.2 原版源码的初始化时机

原版文件末尾通过 `setTimeout(() => init(), 0)` 自动启动初始化。仅把 userscript 的 content 字符串包装成模块仍会自动执行完整初始化，因此不适合作为 headless 集成方式。若以最小补丁方式改造，应将自动启动行为改为显式宿主模式判断/启动入口，并确保普通 userscript 模式的原有启动行为不被破坏。



### 16. yuedu provider-level request hook implementation

The development branch now has a provider-level hook boundary in `src/lib/readerRequestAdapter.ts`:

- `registerProviderRequestHook()` registers optional integrations.
- `prepareProviderRequestBody()` receives the full provider-specific body and context, and isolates hook exceptions so an optional integration cannot prevent a request from being sent.
- Context includes protocol, model, final target URL, retry attempt, task kind, stream flag and caller; optional ReaderHostContext fields are defined but are not yet populated by the server.
- `server.ts` calls this hook after `buildProviderRequest()` and before `safeFetch()`, sending the returned body. This is the correct request-level seam for the original TwinTail `prepareRequest(rawPayload, targetUrl, requestMeta)` API.
- A fixture script covers mutation, preservation, context propagation, exception isolation and unregister behavior. It has been added but not executed in this environment.

No TwinTail runtime handler is registered yet, so this change only establishes the adapter boundary and should not alter current request behavior.



### 16.1 原版持久化依赖的进一步确认

原版核心状态并非只有一个 settings JSON。v5.6.31 至少有三类本地存储切片：

- 设置：`twintail-plugin:settings:v1`，通过 `loadSettings()/saveSettings()` 读取和迁移，含 legacy key 迁移及默认值规范化。
- 文本库：`twintail-plugin:padding-library:v1`，由 `loadPaddingLibrary()/savePaddingLibrary()` 管理；加载时还会一次性读取并清理旧版 TRANS-AM 文本库 key。
- 请求历史：`twintail-plugin:run-history:v1`，由 `loadRunHistory()/saveRunHistoryNow()` 管理，最多保留 30 条并有容量保护。

此外，设置/预设/白名单还有 SillyTavern `extensionSettings` 后端同步和酒馆助手 `Script.data` 同步层：`readBackendStore()`、`readScriptDataStore()`、`syncSliceToBackend()`、`scheduleBackendSyncLifecycle()` 会依赖酒馆 context、事件源、脚本变量 API 与 `saveSettingsDebounced()`。headless 模式不能启动这些同步生命周期；需要保留原版本地 schema/migration/save 逻辑，同时让持久化落到 yuedu 提供的 storage adapter，并显式关闭两种酒馆远端同步。

源码中的浏览器全局引用分布并非只在初始化函数：静态文本计数约有 39 处 `window`、9 处 `document`、11 处 `localStorage`、42 处 `SillyTavern`、34 处 `parentWin` 和 81 处 `setTimeout`。因此 headless 方案必须做全局依赖盘点与运行时能力隔离，不能只给 `settingsStorage()` 加一个注入参数就认为可在 Node 直接运行。

### 16.2 headless 模式的最小适配要求

- 将 `settingsStorage()` 的后端改为可注入 Storage 兼容对象，保留原版 key、迁移与序列化行为。
- 将 `readLiveChatMessages()` 改为优先读取显式 ReaderHostAdapter 提供的上下文；无上下文时返回空集合，并把 floor=-1 的降级状态纳入诊断。
- 将 `resolveStContext()` 的角色/用户信息读取改为 Host Adapter 可选能力；缺失时返回 null，不创建伪 SillyTavern context。
- 把自动启动 `setTimeout(init, 0)` 改为双模式：普通 userscript 保持原启动，embedded 模式必须由宿主显式调用；embedded init 不触发 UI、全局 fetch、CSRF、酒馆事件、更新和 Script.data/backend sync。
- 原版公开 API 对象继续由 `exposeApi()` 构建；headless 模式只替换不适用的宿主能力，不裁剪原版设置/预设 API。UI 专属 API 若被调用，应返回明确的 unsupported 状态或 no-op，而不是悄悄伪造成功。


## 8. Embedded 原型新增接口（2026-12-30，未验证运行）

新增文件与职责：
- `src/lib/twintailEmbeddedHost.ts`：yuedu 注入 storage/chat/context 的 host contract；不构造 SillyTavern 全局，不拦截 fetch。
- `src/lib/twintailProviderHook.ts`：调用原版公开 API `prepareRequest`，仅消费 `kind: 'prepared'` 的 `body`；旁路/跳过/异常结果保留原始 provider body。
- `scripts/patch-twintail-embedded.mjs`：从原版 JSON content 生成 embedded JS 的最小补丁工具。

embedded 启动设计：原版 `init()` 最前面检测 `window.__TWINTAIL_EMBEDDED_HOST__`。若启用，则只执行原版本地设置、文本库、请求历史加载和 `exposeApi()`，然后退出；不进入普通 userscript 的 UI bus、全局 fetch 安装、CSRF、酒馆事件与更新启动。普通 userscript 分支保持原样。storage/chat/context 由 host adapter 注入；本地配置同步不写入 SillyTavern backend/Script.data。

原版 `prepareRequest` 的 Google Native 与常规 prepared 分支都提供序列化 `body`；`bypass` 和 `lrl-skip` 不是可发送的新 body。provider bridge 按此契约处理。

**状态：原型代码已提交，但 patcher 未用真实 JSON 执行，未生成 vendor 文件，未运行 lint/测试，也未在启动流程注册。不得视为已接入。** 直接上传约 5.1MB vendor JS 的尝试因 GitHub 工具连接协议错误失败；后续应在本地生成并以可行方式加入仓库，或使用分块 Git blob/tree 方式。


## 9. 原版运行时代码与 embedded 隔离补丁已提交（2026-12-30）

- 原版 v5.6.31 JS 的 yuedu embedded 构建已保存在 `vendor/twintail/source/part-01.txt` 至 `part-08.txt`，共 8 个文本片段。通过 `npm run assemble:twintail:embedded` 生成 `vendor/twintail/twintail-v5.6.31.embedded.js`。
- embedded host 初始化会绕过原版完整 userscript init：只加载原版设置/文本库/请求历史并调用 `exposeApi()`，不会进入 UI bus、fetch interception、CSRF、酒馆事件或更新调度。
- 为避免隐式跨页面宿主发现，embedded `hostWindows()` 仅返回当前 window；`readBackendStore` / `readScriptDataStore` 禁用远端酒馆存储；API 暴露到当前 window。
- yuedu provider bridge 通过 `prepareRequest(rawPayload, targetUrl, requestMeta)` 调用原版 API，并在同步调用期间临时提供当前请求 chat history。仅消费 `kind: 'prepared'` 的 body。
- CI workflow `.github/workflows/twintail-adapter-check.yml` 已加入：组装、Node syntax check、TS check、provider bridge fixture。

结构检查已从 GitHub 重新读取并拼接全部 8 个片段通过；**CI 执行状态尚未确认**。目前尚未加载进 yuedu 浏览器生命周期，也未在 server.ts 注册 provider hook，因此仍不能称为已完成插件接入。


## 10. 浏览器侧调用原版 API（2026-12-30）

TwinTail userscript runtime 在浏览器中运行，不能由 Node `server.ts` 直接访问 `window.__twintailPlugin__`。实际调用位置因此改为 yuedu 浏览器端：

1. `src/main.tsx` 安装 embedded host 并加载 public vendor script。
2. `src/lib/twintailClientRequest.ts` 使用共享 `buildProviderRequest` 生成完整协议 body，显式调用原版 `prepareRequest(rawPayload, targetUrl, requestMeta)`。
3. `src/lib/queueManager.ts` 在请求本地代理前调用该 helper，并将 prepared body 作为可选字段发送。
4. `server.ts` 仍负责 Base URL 校验、provider endpoint/headers、网络请求和响应处理；prepared body 不能更改服务端目标 endpoint。

仅消费合法 `kind: 'prepared'` 返回体。旁路/跳过/异常继续使用服务端原始构造 body。BaiBai tool transport 暂时不走客户端预处理，后续需统一其工具 schema 和 prepared body 生成路径。

当前尚无 CI 与真实模型联调结果；不能视为完整插件接入。


### Browser bootstrap and proxy handoff

- The app installs the embedded Host Adapter before loading the generated classic script from `/vendor/twintail/twintail-v5.6.31.embedded.js`; startup continues if this optional asset fails.
- The cloud prompt path now invokes TwinTail in the browser before POSTing to the local proxy. The client uses the same `buildProviderRequest` protocol builder, calls original `prepareRequest`, and sends a valid prepared body to the proxy. The server continues to own endpoint validation, auth headers, network transport and response parsing.
- Client-side request messages run through the same yuedu reader hook used by the server. Current chat-shaped records are scoped to the synchronous call and restored afterwards.
- BaiBai tool-transport requests currently skip client prepared-body injection and retain the previous server-side tool transport flow. No CI or local test execution has yet been confirmed.


## 8. 柏宝绘三个任务的原版分类与社区实际调用点（2026-12-30）

### 原版 TwinTail v5.6.31 分类语义

从原始 userscript 的请求分类代码和 `resolvePolicyForRequest()` 静态核对：
- `baibai_image_tag`：柏宝绘自动 tag、漫画分镜、单槽重写；使用绘画提示词策略。
- `baibai_image_char`：人物外貌中文描述转结构化 Danbooru 字段；有独立 tier guard，策略不能与 Tag 混用。
- `baibai_image_workflow`：ComfyUI API workflow 动态参数定位；原版明确早期原样放行。
- 原版普通插件工具传输集合包括 Tag 和 Char，不包括 Workflow。
- 原版策略解析会按 tier 应用不同 guard；不能把“识别为柏宝绘”简化成一个布尔开关后对所有任务统一改写。

### 社区柏宝绘调用链

| 功能 | 源码入口 | API 调用 | 是否 Tag 主链必经 |
|---|---|---|---|
| 自动 tag / 分镜 / 单槽重写 | `src/autoTag/runner.ts` | `requestViaPreset` / `requestCompletion` / `requestViaMainApi` | 是 |
| 人物外貌批量转换 | `src/autoTag/charAnchors.ts:generateCharTags` | `requestCompletion` 或 `requestViaMainApi` | 否，角色管理页手动功能 |
| ComfyUI 工作流参数定位 | `src/backends/comfyWorkflowAssistant.ts:configureWorkflowWithAi` | `requestCompletion` 或 `requestViaMainApi` | 否，ComfyUI 专属功能 |

Tag 独立模式会自行构建世界书、角色卡、人设、精选剧情、角色外貌库和目标正文；current/named preset 模式则使用 TavernHelper / SillyTavern 预设管线，避免重复注入独立模式上下文。yuedu 必须适配最终消息与 provider body，不应假设存在 TavernHelper。

### 当前 yuedu 覆盖差距

- Tag 主链：已真实联调，TwinTail 返回 `prepared` / tier `baibai_image_tag`，多分镜工具传输和 NAI 多图生成成功。
- Char：原版分类存在，但 yuedu 尚无与社区角色管理页等价的独立请求入口和 tier fixture；且它不是自动 Tag 主链的前置依赖。
- Workflow：原版分类存在但明确 passthrough；用户当前 NAI 4.5 Full 配置不需要 ComfyUI workflow 请求。没有 ComfyUI 使用场景前不应为此增加工作流 UI 或强制工具调用。
- 当前 yuedu 的 `classifyReaderTask()` 是通用 taskKind，`isTwinTailBaiBaiImageRequest()` 是 Tag/分镜布尔识别器；尚未形成明确的 BaiBai task-tier mapping。

### 实施建议

先完善 Tag 的原版分类条件映射、上下文与策略回归；随后评估 yuedu 人物库功能是否需要 Char 转换入口；Workflow 保持未来 ComfyUI 适配项。任何 bypass/passthrough 都要原样保留，不要把“经过 prepareRequest”误当成“被增强改写”。


## 9. Tag 分类与策略语义的精确性核对（2026-12-30）

### 原版事实
1. `prepareRequest()` 从最终 provider body 直接调用 `classifyBaiBaiBookRequest()`，并基于结果设置 tier。宿主传入的通用 `taskKind` 不会替代原版分类。
2. 对无 `body.type` 的请求，Tag 识别支持：
   - system/developer message 中的 `[COMPANION ILLUSTRATION METADATA MODE`；
   - 全文 strict companion header + role prompt 或 readonly source/target 组合；
   - 单条消息内同时具有 readonly story source、角色固定外貌库和目标正文的 execution bundle；
   - 非正文 fallback 中的 role prompt，或同一条消息里的角色固定外貌库 + 目标正文。
3. 原版在该识别之前会优先检查 vector/rerank 和非 Max Qwen 模型，后者被归为 passthrough。
4. Tag guard 只将 hybrid-image 降级到 json_escape；Char guard 会关闭额外注入、引导、LRL，并把复杂输入模式降级。两者不能混成同一策略。
5. Tag / Char 属于原版普通插件工具传输可用 tier；Workflow 不属于，且原版 Workflow 请求直接旁路。

### yuedu 适配核对
- Tag 识别现在镜像上述主要特征与顺序，且测试包含 companion header-only、role prompt、readonly bundle、Char、Workflow、普通文本及 prompt 字段讨论的负例。
- 模型资格过滤防止在非 Max Qwen 或 vector/rerank 模型上提前加 `submit_story_output`。
- yuedu 的 provider body 仍不添加 `type: normal`，让原版插件分类器按插件请求处理。
- 运行时诊断映射已增加 `toolInputTransport`、`toolPlusArmorInjected`、`nativeThinkingModeApplied`、`inputModeDegradedFrom`、`transportBypassReason` 等操作字段，避免只看到“prepared”却无法判断输入与工具策略的实际结果。

### 当前边界
这次是分类与策略观测适配，不等于把 TwinTail UI 或所有插件策略设置面板移植进 yuedu。当前优先维持用户已验证的 Tag + Gemini + submit_story_output + yuedu 多分镜队列链路；不擅自把 Char / Workflow 纳入这条链路。
