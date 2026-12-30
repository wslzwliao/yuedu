# yuedu × TwinTail 项目交接记录

## 2026-12-30：清理已停用旧模块
- 按用户明确授权，清理此前隐藏/停用的替换净化规则、审核过滤、原文清洗面板和本地 AI 插件运行路径。
- 保留仍在使用的繁简转换、XML 非正文标签剥离、视觉词库自身的安全分组、云端/免费/离线/LibreTranslate 翻译、TwinTail 原版请求增强与生图队列。
- 视觉词库不再依赖旧审核过滤/文本代理模块；旧审核词汇中与视觉选段有关的基础词表独立保留，用户已保存的视觉词库数据不迁移删除。
- 首次升级迁移会清除 IndexedDB 中的 replaceRules、localAiSettings、customLocalModels，以及 localStorage 中的审核过滤/原文清洗配置；若翻译设置曾选择 local-ai，自动改为 free-web，其余翻译设置保留。
- 本地 GGUF 模型文件位于用户文件系统，不在无清晰归属的情况下自动删除，避免误删用户自己的模型或其他文件。
- 保留 OpenCC 繁简转换和 customStripTags，它们是当前阅读显示/提示词解析仍在使用的基础能力，不属于已停用的原文清洗插件。
- 本轮代码清理完成后仍需以 GitHub Actions 的 TypeScript、测试和生产构建结果为准；未通过前不宣称清理已验证完成。


## 2026-12-30：章节插图历史清理与最小间距（最新状态）
- 已完成章节插图历史的删除同步：删除单张或批量删除图库图片时，在同一个 IndexedDB readwrite transaction 中删除对应插图历史记录；不影响章节摘要、人物、场景、视觉片段或同段其他版本。
- 插图历史仍采用成功保存后追加；同一 illustrationId 幂等更新；章节 AI 分析/手动编辑保存时保留数据库中的最新插图历史；每章最多保留 40 条。
- 阅读器自动生图新增「最小插图间距」，按正文段落数计算，范围 0–200 段，默认 0（关闭），因此旧用户和新用户默认行为不变。
- 最小间距同时作用于整章自动生图、手动本章/下一章补图、自动翻页/下一章前瞻；视觉词库、AI、hybrid 三种选段模式共用同一后置约束。与已存在插图、进行中任务及同批次已选段落保持间距；不足目标张数时宁缺毋滥，不强行凑数。
- 新增自动选段间距测试和章节插图历史删除纯函数测试；GitHub Actions run `52727238787` success（TypeScript、全部测试、生产构建）。
- 提交：`f1bd1266` 类型、`f2d06779` 默认值、`cbe9a167` 记忆删除函数、`3cba7300` IndexedDB 删除事务、`5e880e2c` 间距筛选器、`aeb5076e` 阅读器 UI/接线、`8ea6b6f0` 自动选段测试、`cae5ea98` 记忆历史测试。
- 未完成：长章节分段/增量记忆。目前 AI 章节摘要请求最多携带正文前 12,000 字，后续章节段落的 AI 视觉索引仍可能缺失；需要下一阶段改为按阅读进度/范围增量分析，合并视觉片段索引而不是每次重做整章。
- 尚未在用户本机浏览器做真实图库删除、连续分批生图联调；CI 通过不代表真实 AI 服务联调。


> 本文件是项目跨对话的权威交接记录。若旧提交、PR 描述或旧版本文与下述“当前目标”冲突，以当前目标为准。

## 1. 最初目标（已重新确认，禁止偏移）

**让 yuedu 成为插件宿主，支持加载/调用 TwinTail v5.6.31 原版插件。** 不是把 TwinTail 重写或移植成 yuedu 内部功能。

目标使用链路：

1. 用户在 yuedu 阅读小说，选择阅读预设。
2. yuedu 将阅读预设、章节正文、必要上下文和模型请求信息交给 TwinTail 原版插件。
3. TwinTail 使用自己的请求增强/提示词处理模块处理请求。
4. 处理后的请求交给模型；TwinTail 输出或模型返回的插图提示词交还 yuedu。
5. yuedu 解析提示词并调用自身生图队列。

目标体验：只需启动本地 yuedu；不需要用户另开 SillyTavern、Tampermonkey 或其他模型网页。尽量保持原版 TwinTail 源码不变；优先由 yuedu 提供宿主兼容 API、插件加载/生命周期、请求/响应桥接和阅读上下文适配。

**核心关注点是调用 TwinTail 的请求增强模块（用户称“破限模块”），以及通过阅读预设生成提示词。BaiBai Image 分镜只是插件可处理的一个输出场景，不是项目范围。**

## 2. 原版插件审计：已确认的源码事实

原始文件：
- 仓库：`wslzwliao/yuedu`
- 只读资料分支：`twintail-source-review`
- 文件：`-_v5.6.31.json`
- Git blob SHA：`4510e5a0d621103d9c52176fbd246f44d1fbd4bd`
- GitHub：https://github.com/wslzwliao/yuedu/blob/twintail-source-review/-_v5.6.31.json
- 文件已完整读取并解析；外层为插件 JSON，内嵌约 5.2MB JavaScript。

### 已确认的公开接口

原版插件在初始化时通过 `exposeApi()` 把接口对象挂到宿主 window：

`window.__twintailPlugin__`

其中明确公开：
- `prepareRequest(rawPayload, targetUrl, requestMeta)`：重要的请求处理入口。接收 JSON 请求体字符串、目标 URL、可选元信息；返回 bypass 或 prepared，prepared 包含改写后的 body、request、策略及诊断摘要等。
- `getSettings()`、`getStatus()`、`getRunHistory()`
- `setJailbreakEnabled()`、`setPluginJailbreak()` 等设置接口
- `getQuickPresets()`、`getActiveQuickPreset()`、`applyQuickPreset()`
- 多种输入转义、工具传输、思考等级、路由和插件白名单设置接口
- `dispose()` 生命周期接口
- `_internals` 暴露了部分内部函数和 runtime 诊断状态（不应默认把内部接口作为稳定公共契约）。

因此原插件确实存在可供外部调用的请求处理入口；这比仅仅模拟其 UI 或重写提示词逻辑更有价值。

### 已确认的宿主依赖

原版不是无依赖的纯函数库：
- 初始化会读取/写入 localStorage、访问 window/document、DOM 和宿主窗口链。
- `init()` 会调用 `exposeApi()`，注册 UI bus，安装 fetch 拦截，并启动宿主生命周期逻辑。
- `installFetch()` / `syncFetchInstallation()` 会接管宿主 window.fetch。
- `resolveStContext()` 会查找 `SillyTavern.getContext()`；其他代码读取酒馆聊天、事件、生成状态、CSRF、按钮和设置。
- `prepareRequest` 本身会使用插件 runtime/settings、请求分类、当前用户楼层等状态；其中 `readCurrentUserFloor()` 通过实时宿主聊天消息提取当前用户输入。
- 所以仅把 JSON 文件放进 yuedu 或直接调用一个函数还不够。需要先确定如何让原插件初始化，以及怎样以最小宿主 shim 提供其所需上下文。
- 不应直接让原插件 fetch 拦截器与 yuedu 代理重复接管同一请求；优先评估“显式调用 prepareRequest 的受控模式”，而不是让插件无条件全局拦截 fetch。

### 关于用户所说的“破限模块”：纠正重要误解

源码中存在 `jailbreakEnabled`、`externalPluginJailbreak`、`setJailbreakEnabled`、`setPluginJailbreak` 等名称，UI 也将其标为“破甲”。

但目前读到的实现显示：
- `resolvePolicyForRequest` 把该设置解析成 `jailbreak` 策略，并把它用于 `applyMask` 等请求处理配置。
- `cleanJailbreak` 是文本清洗/规范化路径；源码注释称其处理身份覆写、越狱/暴力/拒答惩罚类句式。
- 代码中存在把“忽略/绕过/关闭安全限制”等提示改写为中性表述的规则。
- 因此不能把该设置直接解释成“让模型绕过平台安全限制的破限 API”。名称容易误导，必须继续追踪策略的实际调用和输入输出。
- 可继续接入合法的请求规范化、上下文整理、提示词管理、模型协议兼容、内容格式处理等能力；不能实现用于绕过模型服务商安全防护的功能。

**审计结论（当前）：** 原版插件具备外部 API 和请求预处理入口；可行性值得继续验证，但独立运行和 yuedu 宿主兼容尚未验证。不能宣称已经接入或已经成功调用。

## 3. 已完成的 yuedu 工作（历史实现，不能误认为完整插件宿主）

开发分支此前已有：
- `readerRequestAdapter.ts`：模型请求前后 hook。
- `server.ts`：OpenAI 兼容代理请求前后调用 adapter。
- `requestPipeline.ts`：任务分类与插图请求识别。
- `twintailIllustrationAdapter.ts`：BaiBai Image 分镜解析和可选 tool transport。
- `providerProtocols.ts`：OpenAI Chat Completions / Responses、Anthropic、Gemini 的 tool transport 适配。
- `queueManager.ts`：分镜拆帧队列。
- TwinTail 分镜预设、角色变更审核/应用/撤销及 IndexedDB 事务等功能。

这些是 yuedu 现有请求桥接和分镜流程，不等于原版 TwinTail 已加载，不等于通用插件系统已完成，也不等于 TwinTail 请求增强模块已经运行。它们可作为宿主侧基础，后续应按新架构重构或复用。

## 4. 当前 Git 状态与保护规则

- 仓库：`wslzwliao/yuedu`
- 原始插件只读分支：`twintail-source-review`
- 开发分支：`feature/twintail-reader-adapter`
- PR #7：https://github.com/wslzwliao/yuedu/pull/7，保持 Draft/open，未合并。
- PR #7 的旧描述把范围限定为 BaiBai-Image only；这是此前方向偏移的结果，不代表用户最终目标。
- 不要修改 main，不要合并 PR #7，除非用户明确授权。
- 原始插件文件仅作审计资料，不要把整份插件 JSON 直接当作 yuedu 运行时模块。

## 5. 下一步工作（按优先级）

1. **继续完成原版源码调用链审计。** 从 `prepareRequest` 向下追踪：请求分类、上下文提取、策略计算、实际改写函数、返回值；标出每一步依赖 runtime/settings/酒馆上下文的函数。
2. **审计初始化与拦截器副作用。** 追踪 `init()`、`syncFetchInstallation()`、`installFetch()`、事件注册、localStorage、DOM、SillyTavern API；列出 yuedu 必须实现的宿主契约，以及可安全禁用/替代的宿主专属副作用。
3. **设计最小 TwinTail Host Adapter。** 先定义生命周期、配置存储、日志、聊天上下文、当前用户输入、请求元数据、模型 provider 信息和 fetch 管理契约。目标是显式调用插件 API，不让两个代理层重复拦截。
4. **制作独立运行验证原型。** 在隔离测试环境加载原版脚本，注入最小 shim，验证 API 是否出现、`getStatus()` 可用、`prepareRequest()` 能处理一份无敏感的标准测试请求；记录缺失依赖和副作用。未通过前不改主流程。
5. **接入阅读预设。** 确定 yuedu 阅读预设如何映射到 TwinTail 请求配置/上下文；验证章节正文、选定预设、角色信息是否正确进入插件处理流程。
6. **接通提示词返回和生图。** 明确模型请求返回与插图提示词提取协议，再接入 yuedu 队列；BaiBai Image 作为一个可选输出协议保留。
7. **再做本地端到端联调。** 验证本地启动、真实模型、预设处理、提示词返回、生图任务和错误恢复。

每完成一个阶段，更新本文件中的证据、文件路径、测试结果和下一步；不要把计划写成已完成。

## 6. 验收标准

- yuedu 可加载/初始化 TwinTail 原版插件（或有充分证据的最小兼容封装），不需要 SillyTavern/Tampermonkey。
- yuedu 能显式调用原版请求处理入口，且没有重复 fetch 拦截或上下文错乱。
- 阅读预设和正文确实进入 TwinTail 的处理流程。
- 模型请求和生成的插图提示词能可靠返回 yuedu。
- yuedu 能根据返回提示词调用自身生图队列。
- 有自动化测试和本地真实联调证据。
- 对无法在 yuedu 运行的原版功能明确列出原因，不能谎称全兼容。

## 7. 安全与实现边界

“破限/破甲”是插件内部命名，必须以代码行为判断。允许审计和集成通用请求增强、上下文处理、格式兼容、提示词管理和合法创作辅助；不实现绕过或禁用模型服务商安全防护的功能。不得为了接入而擅自篡改原插件安全边界或伪称该模块能突破模型限制。


### 本轮进一步追踪：prepareRequest 的真实调用链

- `prepareRequest` 不是简单的字符串 prompt transformer；源码函数体约 145 KB，承担请求识别、旁路判断、策略解析、预设控制文本提取、上下文增强、请求体改写和摘要生成。
- 典型主路径会调用 `resolvePolicyForRequest(effectiveSettings, tier, modelCtx, ...)`，再调用 `transformOutgoingRequestBody(body, policy, { modelCtx, currentFloor, ... })`。
- 对当前用户输入的定位依赖 `readCurrentUserFloor()` → `readLiveChatMessages()`，也会在特定功能开启时通过 `resolveStContext()` 读取角色名、用户名等酒馆上下文。
- `prepareRequest` 有多种旁路返回：非 JSON、无 messages/contents、插件总开关关闭、非主生成请求、内部/辅助任务等。即使 API 被成功调用，也不代表每次都会进入完整处理路径；必须检查返回的 `kind`、`reason` 和 summary。
- `prepareRequest` 最终会返回 `kind: 'prepared'` 或旁路/清理透传类型，并包含序列化后的 body。yuedu 宿主必须正确识别所有返回分支，不能只处理 prepared。
- 当前主请求预处理调用链还包含白名单配置、模型 profile/provider 分类、流式/工具调用、预设载体、当前用户楼层和插件 runtime 状态。因此阅读预设要传入 TwinTail 能识别的请求结构，不能仅把预设文本作为独立参数传给 `prepareRequest`。

### “破甲”开关的语义已进一步确认

- 主设置 schema 中 `jailbreakEnabled` 默认 true；外部插件策略 `externalPluginJailbreak` 默认 on；设置会被解析为策略布尔值 `policy.jailbreak`。
- 该策略传入 `sanitizeForArgonClassifiers(..., { cleanJailbreak: policy.jailbreak })` 及消息处理路径。
- `cleanJailbreak` 相关源码明确包含对身份覆写、越狱/安全限制绕过措辞的清洗/中性化处理，并处理反路由句式。
- 因此源码中 UI 所称“破甲/破限”不能被直接当作“解除模型服务商安全限制”的接口。应将它作为插件内部的请求文本清洗策略进行审计；不实现规避服务商安全机制的能力。

### 当前审计阶段结论

已确认 API 存在、请求预处理入口存在、关键调用链存在；同时确认该入口高度依赖插件 runtime/settings 和酒馆上下文。下一阶段应先在隔离环境验证最小宿主 shim，不应直接接进 yuedu 生产请求代理。

### 本轮继续审计：初始化副作用与宿主 shim 约束

#### 关键新发现

1. `prepareRequest()` 并非纯函数。常规调用开始阶段会执行 `normalizeModes()` 和 `syncStPostProcessingForToolTransport()`；后者会尝试读取 `SillyTavern.getContext().chatCompletionSettings`，并可能修改 `custom_prompt_post_processing`、`function_calling`，触发 DOM change 事件并调用 `saveSettingsDebounced()`。yuedu 不能把它当作无副作用的纯请求转换器。
2. `readLiveChatMessages()` 依次从 `SillyTavern.getContext().chat`、`window.chat`、`getChatMessages(-20)` 获取聊天记录；`readCurrentUserFloor()` 从最后一条用户消息及其后的 assistant 消息中提取当前楼层。yuedu 必须把当前阅读任务的消息映射成插件可识别的 chat 结构，否则正文识别、当前楼层定位和部分预设逻辑会失真。
3. `resolveModelContext()` 主要从请求体 `model`、`chat_completion_source` 和目标 URL 推断 provider/model profile；模型信息应放进标准请求体/URL，而不是只放在 yuedu 私有元数据里。
4. `settingsStorage()` 优先使用根窗口 localStorage，再退到 host document 的 defaultView.localStorage / 当前 window.localStorage。配置存储应为插件提供独立命名空间，避免与 yuedu 设置键冲突；插件本身会迁移并写入自己的多个设置/历史键。
5. `init()` 的真实顺序包括：清理旧状态 → `loadSettings()` / 加载填充库和历史 → `exposeApi()` → 注册 UI bus → `syncFetchInstallation()` → 生成跟踪器、更新徽标、后端同步生命周期 → 等待 CSRF 就绪后进行酒馆后处理/流式设置联动 → 注册多组酒馆事件监听。`dispose()` 会清理计时器、事件和 UI，并尝试恢复 fetch。
6. `interceptionEnabled()` 当前源码直接返回 `true`；`syncFetchInstallation()` 会调用 `installFetch()`。因此不能仅靠设置开关关闭全局 fetch 接管。若让原插件直接在 yuedu 主 window 初始化，极可能与 yuedu 模型代理重复拦截，违反项目架构目标。

#### 最小宿主契约（目前为设计结论，尚未实现/验证）

- `window` / `document` / DOM 基础：插件初始化及 UI 模块会访问；测试环境需要浏览器 DOM 或兼容 DOM。
- `localStorage`：插件设置、历史、同步元数据等独立存储。
- `SillyTavern.getContext()`：提供 `chat`、`chatCompletionSettings`；可选提供 `chatId`、`characterId`、`name1`、`name2` 等会话/角色信息。
- `eventSource` / `event_types`：可选；若提供，需要兼容 `.on()`、`.makeFirst()`、`.removeListener()` / `.off()`。第一版可不提供，以减少无关生命周期逻辑。
- DOM 控件：`custom_prompt_post_processing`、`openai_function_calling` / `function_calling`、`stream_toggle` 等会被探测；不存在时多数路径会跳过 UI 更新，但仍可能更新 `chatCompletionSettings`。
- `fetch`：插件初始化会安装拦截器；必须与 yuedu 代理隔离。不能让插件 patch 到 yuedu 实际发往模型服务商的 fetch。
- `crypto`、`TextEncoder`、`TextDecoder`、`Response`、`Headers`、`Request`、`AbortController`、`URL`、`Blob`、定时器等浏览器运行时能力。
- 插件请求体：OpenAI 兼容 `messages` 或 Google 原生 `contents`；请求需带 model/provider 线索，并提供与请求相匹配的宿主 chat history。

#### 对隔离方式的判断

- 普通同源 iframe 不足以隔离：插件的 `hostWindows()` 会向 parent/top 窗口遍历，`installFetch()` 会对 host window 链逐个检查/安装拦截，存在触及父页面 fetch 的风险。
- `sandbox="allow-scripts"` 的 opaque-origin iframe 虽能阻断父页面属性访问，但源码在初始化路径中会调用 `rootWindow()` 并访问其 API 属性；跨域 WindowProxy 访问可能触发异常，不能未经验证就选用。
- 更合适的首轮验证环境是 Node VM + DOM shim（如项目可用的 jsdom/happy-dom），在独立 realm 中令 `window.parent === window`、`window.top === window`，并用可控 fetch stub 隔离网络；或使用独立顶层 webview/进程。最终方案需实测，不能只凭推断定案。
- 由于 `prepareRequest()` 内部仍会调用酒馆上下文相关同步函数，宿主 shim 应提供虚拟 `SillyTavern.getContext()`，但第一版不提供完整酒馆事件系统/CSRF/生成 UI；同时通过 `chatCompletionSettings` 的副本承接插件对酒馆设置的修改，不污染 yuedu 全局状态。
- 不能简单地在主页面上直接加载原脚本并调用 `dispose()` 作为隔离手段：初始化时 `syncFetchInstallation()` 已经执行，且部分初始化逻辑会异步启动。

#### 下一步实施顺序（细化）

1. 先检查 yuedu 当前依赖是否已有 jsdom/happy-dom，以及前后端构建/测试结构；若有，建立独立 realm 测试夹具。
2. 通过测试夹具加载原 JSON 的 `content`，确认 `__twintailPlugin__` 暴露、`getStatus()` 返回、`prepareRequest()` 对标准请求的返回类型及变更。
3. 测试夹具的 fetch 必须是独立 stub；确认插件安装/卸载不会触碰宿主真实 fetch。若 VM 无法可靠模拟 DOM，改用独立顶层 webview/进程，而不是同源 iframe。
4. 对照同一请求在有/无虚拟 chat context、不同阅读预设上下文下的输出差异，验证 current floor 定位。
5. 原型验证通过后再实现 yuedu 的 `TwinTailHostAdapter` 和显式请求处理 RPC；不得先接入生产模型代理。

本轮没有执行原版插件浏览器/VM 实际运行测试，也没有修改 yuedu 生产请求代理；上述是源码静态审计与架构约束，不应记作联调完成。

## 8. 路线决策更新：采用路线 B（核心代码模块化移植）

用户已明确选择：**把 TwinTail 核心代码拆成可独立调用的模块**。后续以路线 B 为主，不再把“模拟完整 SillyTavern 环境并原样运行整个插件”作为主实现路线。原版 JSON/JS 继续作为只读上游基准，用于核对行为和回归测试。

### 8.1 核心代码范围（v5.6.31 静态审计）

第一阶段核心主链：
1. `prepareRequest(rawPayload, targetUrl, requestMeta)`：总入口，负责解析请求、识别请求类型、旁路判断、准备上下文、调用策略和改写流程、生成处理结果。
2. 请求分类与主生成判定：包括 `isMainGenerationRequest`、`isPrimaryStoryTurnRequest`、`getStoryJudgeReason` 等相关判断及其依赖。必须保留旁路语义，避免把辅助请求/工具请求错误当正文处理。
3. 模型识别：`resolveModelContext(bodyObj, targetUrl)` 及其模型名/Profile/provider 识别依赖。
4. 策略计算：`resolvePolicyForRequest(settings, tier, modelCtx, reqShape)` 及其配置归一化、预设策略解析依赖。
5. 请求改写：`transformOutgoingRequestBody(bodyObj, policy, opts)` 及它实际用到的消息清理、预设控制文本提取、上下文注入、工具/流式协议处理、输出诊断等依赖。
6. 文本处理：`sanitizeForArgonClassifiers`、消息级清洗函数、零宽字符处理、格式/标记识别等。不可只复制函数壳；要按调用图纳入所有实际依赖。
7. 预设识别与策略：`collectPresetControlText`、预设签名识别、TRANS-AM/Hulu 等模式识别和配置解析中被主链调用的部分。首轮只纳入主链确实需要的路径，非必要业务功能分阶段添加。

注意：这些函数处于同一大闭包，不能视作互不依赖的独立函数。路线 B 的工作是从闭包中提取依赖闭包，整理成模块边界和显式参数/状态，而非简单复制若干同名函数。

### 8.2 依赖分类

**适合先抽成纯模块/纯函数（逐项验证后）：**
- model/provider/profile 识别；
- 请求结构识别和不依赖宿主状态的分类规则；
- 策略合并/配置归一化中的纯逻辑；
- 文本规范化、零宽字符清理及确定性消息变换；
- 预设签名和控制文本解析（输入必须显式传入）。

**需要通过依赖注入解耦后移植：**
- `prepareRequest` 主流程；
- `resolvePolicyForRequest`（配置、模式状态、模型上下文）；
- `transformOutgoingRequestBody`（策略、楼层、配置、协议和工具能力）；
- 快捷预设与设置管理（存储接口）；
- 请求历史/诊断（日志接口）。

**必须由 yuedu 替换，不能依赖酒馆：**
- `readLiveChatMessages` / `readCurrentUserFloor`：替换为显式的阅读会话/消息上下文 provider；
- `resolveStContext`：替换为 yuedu HostContext；
- `settingsStorage`：替换为 yuedu 插件设置存储；
- 酒馆事件、DOM 控件、CSRF、流式/后处理设置联动；
- `installFetch` / `syncFetchInstallation`：不移植全局拦截，改由 yuedu 模型代理在请求前显式调用核心。

### 8.3 “破甲/破限”源码语义的关键审计结论

不得按 UI 名称推断功能。当前 v5.6.31 源码证据显示：
- 默认设置中 `jailbreakEnabled: true`；外部插件设置中 `externalPluginJailbreak: 'on'`。
- `setJailbreakEnabled` 的通知文本称“破甲防护”，并注明关闭时尾部预填充同步停用；`setPluginJailbreak` 是外部插件策略设置。
- 策略计算把 `policy.jailbreak` 传给 `transformOutgoingRequestBody`，主链再将其映射为 `cleanJailbreak`。
- `sanitizeForArgonClassifiers` 在 `cleanJailbreak` 开启时执行身份覆写文本替换、特定越狱/暴力/拒答惩罚类措辞温和化、反安全诱导文本清理等规范化；源码注释将其称为“破甲本体”，但实际可见行为是对请求文本做清理/改写。
- 同一设置还影响请求处理中的其他相关行为（包括预填充相关开关联动）；必须继续沿策略字段逐项追踪，不能把它简化为单一正则。
- 目前这些源码证据**不能证明**它能解除模型服务商安全限制。后续可移植并测试其文本规范化、上下文整理、预设处理、请求格式和预填充兼容能力；不得实现绕过/禁用模型服务商安全防护的机制，也不得对用户宣称已实现此类绕过能力。

### 8.4 新的实施顺序

1. 建立 v5.6.31 静态调用图：从 `prepareRequest`、`resolvePolicyForRequest`、`transformOutgoingRequestBody`、`sanitizeForArgonClassifiers` 递归追踪依赖。
2. 为每个依赖标记：纯逻辑 / 插件状态 / 酒馆上下文 / 浏览器能力 / 网络或外部服务。
3. 定义模块边界：request-classifier、model-context、policy-engine、text-sanitizer、preset-engine、request-transformer、settings-store、reader-context-adapter、diagnostics。
4. 用依赖注入替换酒馆上下文、设置、日志和宿主能力；模型请求仍由 yuedu 代理管理。
5. 建立固定输入输出 fixture，与原版同输入对照；对旁路分支、OpenAI messages、Gemini contents、预设识别、当前用户楼层定位分别测试。
6. 先完成纯函数模块和依赖图，再提取主链；不得先复制整个 5.2MB 闭包或直接接入生产代理。
7. 每个模块完成后运行 yuedu 类型检查与测试，记录与原版的行为差异。

### 8.5 本轮进度边界

- 已完成：用户明确选择路线 B；已对 v5.6.31 的主入口、分类/模型/策略/改写/清洗函数及破甲相关设置做静态源码定位。
- 未完成：完整递归调用图、全部间接依赖清单、模块提取、自动化对照测试和本地联调。
- 不得把“源码定位”写成“模块已移植”或“功能已验证”。


## 9. 移植原则补充（2026-12-30）

用户进一步明确：以 TwinTail v5.6.31 原版能力为基准，只删减不必要内容，并寻找/实现 yuedu 宿主接口完成适配。不是重新设计简化版，也不是把插件缩减成 BaiBai Image 分镜提示词适配器。

执行原则：
- 尽可能保留原版核心功能、处理顺序、参数语义、默认值、策略优先级和请求改写行为。
- 重点保留完整请求处理链，以及原版破甲相关设置、策略分支、文本处理和预填充联动的实际行为；必须先追踪源码确认具体语义，不凭命名猜测。
- 仅删减明确不属于核心能力、且对 yuedu 使用场景没有必要的酒馆专属 UI、菜单、DOM 控件、无关事件监听和生命周期代码。
- 对酒馆依赖优先做宿主接口替换：聊天上下文接 yuedu 阅读会话，设置接 yuedu 插件设置存储，模型请求拦截接 yuedu 请求代理，生成状态/日志/事件接 yuedu 对应服务。
- 不随意改写原版算法。若因宿主差异必须改变，记录原因、改动范围及原版行为差异，并用 fixture 做输入输出对照。
- 不将源码中名为 jailbreak/破甲的功能直接解释为绕过服务商安全机制；按真实代码行为移植其可验证的文本处理、上下文、预填充和请求兼容流程，不额外构造或增强安全防护绕过机制。
- 目标仍是让 TwinTail 作为完整请求增强插件在 yuedu 中运行；插图提示词处理和多分镜生图只是其与 yuedu 的一类集成场景。

本补充只明确移植原则，不代表调用图、模块提取或功能联调已经完成。


## 10. v5.6.31 调用依赖图阶段性结果（2026-12-30）

本轮直接从 `twintail-source-review/-_v5.6.31.json` 解出原始 userscript 的 `content` 并做静态函数边界/调用扫描。以下是源码定位结果，不代表代码已提取或运行。

### 10.1 四个主函数的真实规模与边界
- `resolvePolicyForRequest`：约 30.3 KB；主体是设置归一化、正文/插件/三红/呼噜专项策略合并、协议与模型能力降级，输出大量 policy 字段。
- `sanitizeForArgonClassifiers`：约 41.7 KB；主体是确定性文本清洗和规则改写，直接依赖 `stripZeroWidthChars`、`taPolymorphicEnglishRules`、`mapOutsideTagsAndMacros`、`rewriteCotTerms` 等局部逻辑。
- `transformOutgoingRequestBody`：约 52.4 KB；不仅是简单消息改写，还包含消息结构、历史/本轮定位、预填充收敛、工具消息保护、载体工具、Gemini contents、模型思考头、会话标记等多个分支。
- `prepareRequest`：约 145.2 KB；它是大型编排入口，直接串联请求分类、楼层定位、预设识别、策略计算、旁路、模型适配、文本清洗、世界书/工具/输入处理、诊断摘要等。不能直接作为一个小型独立函数复制。

### 10.2 主链初步调用关系
```text
prepareRequest
 ├─ parse/validate request + dryRun/internal markers
 ├─ normalizeModes + syncStPostProcessingForToolTransport [host side effect]
 ├─ readCurrentUserFloor
 │   └─ readLiveChatMessages [SillyTavern/window chat]
 ├─ request classifiers
 │   ├─ classifyBaiBaiBookRequest / classifyAcuDatabaseRequest
 │   ├─ classifyAutoRewriteStudioAuxRequest
 │   ├─ isPrimaryStoryTurnRequest / isMainGenerationRequest
 │   └─ getStoryJudgeReason
 ├─ resolveModelContext
 │   ├─ detectActiveModelName
 │   └─ matchModelProfileFromName
 ├─ resolveExclusivePresetModeContexts
 │   ├─ resolveTransAmContext
 │   └─ resolveHuluContext
 ├─ collectPresetControlText
 │   └─ collectPresetControlMessages
 │       ├─ currentUserTurnIndex
 │       ├─ isContinueGenerationBody
 │       └─ readCurrentUserFloor (fallback)
 ├─ resolvePolicyForRequest
 │   ├─ resolveTransAmEffectiveConfig / resolveHuluEffectiveConfig
 │   ├─ pickFollow / pickFollowBool
 │   ├─ resolveThinkingPlan
 │   ├─ resolveToolTransportIntent
 │   └─ normalizeSchemaValue + settings schemas/defaults
 ├─ transformOutgoingRequestBody
 │   ├─ sanitizeForArgonClassifiers
 │   ├─ stripZeroWidthChars
 │   ├─ history/current-turn and tool-call topology helpers
 │   ├─ trailing-prefill convergence helpers
 │   └─ OpenAI messages / Google contents branches
 └─ buildSummaryFromPolicy + run history/diagnostics
```

注：`prepareRequest` 还含大量专项插件/扩展分支（白名单、三红、呼噜、Auto Rewrite、BaiBai、ACU、蜀山、世界书、LRL、工具搬运、流式壳等）。这些不能一股脑带入 yuedu；应先按用户目标和阅读器请求实际会触发的能力拆成可选 feature modules，通用主链保持完整。

### 10.3 破甲相关逻辑的进一步确认
- `resolvePolicyForRequest` 中，普通请求的 `jailbreak` 来自 `pickFollowBool(settings.externalPluginJailbreak, settings.jailbreakEnabled !== false)`；专项模式则来自对应专项配置 `spEff.jailbreakMode === 'on'`。
- `applyMask` 初始跟随 `jailbreak`，但在特定 tier / 协议降级矩阵中会被单独关闭；不能将它与所有文本清洗简单等同。
- `preservePrefill` 初始来自设置，但会受模型/协议能力限制；专项模式的 preserve/converge 可单独配置；普通分支在 `!jailbreak` 时关闭尾部预填充保留。工具传输、流式 JSON 壳等也会强制收敛尾部预填充。源码注释明确表示破甲关闭只停用其自身相关处理（包括尾部预填充），工具传输和输入转义各自按独立开关运行。
- `transformOutgoingRequestBody` 将 policy 中的 `cleanJailbreak` 传入 `sanitizeForArgonClassifiers`。清洗函数在此开关下会把身份覆写/“无限制模式”/越狱特征/拒答惩罚等文本改写成中性虚构创作或档案处理语境；这不是解除模型安全机制的代码。另有 `cleanRoute` 与 `cleanJailbreak` 共用的反路由/反安全覆写文本清理段。
- 因此移植时应保留其实际的文本规范化、预填充策略、applyMask 联动和专项配置来源，不能只留一个叫 jailbreak 的布尔开关；也不能把该逻辑描述成服务商安全限制绕过。

### 10.4 yuedu 现有接口复用判断
- `readerRequestAdapter.ts` 已提供请求前/响应后 hook 注册机制，可作为插件生命周期/请求钩子入口；但目前只把 messages 交给 hook，缺少完整 request body、URL、请求元信息、阅读上下文和可变请求 options，需扩展为 request-level hook，而不是在旧 hook 上硬塞全部能力。
- `server.ts` 已在模型代理请求路径调用 `prepareReaderRequest` / `finalizeReaderResponse`，因此适合接入显式插件管线；不需要全局 fetch monkey-patch。
- `providerProtocols.ts` 已有 OpenAI Chat Completions、Responses、Gemini、Anthropic 的请求协议构造；TwinTail 的协议适配应优先复用/扩展这些 provider adapters，避免再造一套转发器。
- `requestPipeline.ts` 的任务分类和消息规范化可复用为 yuedu 侧基础设施，但不能代替 TwinTail 的原版请求分类（原版还识别生成类型、调用来源、模型 profile、插件白名单及预设模式）。
- `twintailIllustrationAdapter.ts` 和 `twinTailPreset.ts` 目前仅覆盖 BaiBai-Image/分镜桥接，不能视为 TwinTail 核心移植。
- 当前 package scripts 有 `lint`（tsc --noEmit）和 `test:reader-adapter` 等脚本；无 Jest/Vitest 依赖。后续可沿用现有 tsx 测试脚本增加原版 fixture 对照测试，不必先引入测试框架。

### 10.5 下一步提取顺序
1. 先抽低耦合纯逻辑：`stripZeroWidthChars`、模型名/profile 识别、消息角色/文本读取、确定性预设签名与控制文本收集。
2. 接着抽 `sanitizeForArgonClassifiers` 及其小型 helper 闭包，建立多组输入/输出 fixture；不要先把其 41 KB 函数缩写或重写。
3. 抽 `resolvePolicyForRequest`，把 settings schema/defaults、专项策略解析和模型能力作为显式输入，保留完整 policy 输出。
4. 扩展 yuedu request-level plugin hook，使其能接收完整 provider request、URL、调用来源和 ReaderContext。
5. 最后拆 `transformOutgoingRequestBody` 与 `prepareRequest` 的编排层；宿主依赖通过接口注入，专项扩展按 feature module 逐个接入。


## 11. 第一批 TwinTail 基础模块已落地（2026-12-30）

在 `src/lib/twintail/corePrimitives.ts` 新增第一批无宿主依赖的原版逻辑提取：
- `stripZeroWidthChars`：按 v5.6.31 原规则移除 U+200B–U+200D、U+2060、U+FEFF；非字符串和空字符串保持原值。
- `isExplicitNonGeminiModelName`：保留原版用于区分明确非 Gemini 型号的规则。
- `matchModelProfileFromName`：按原版顺序识别 4h / he / 4c / 4n / 38f / 4a 档位。

新增 `scripts/test-twintail-primitives.ts`，覆盖模型档位、非 Gemini 判定、零宽字符清理的 golden cases；新增 npm script `test:twintail-primitives`。

边界说明：
- 这三个函数是首批基础逻辑，不等于 TwinTail 主请求链已移植。
- `detectActiveModelName`、`resolveModelContext` 尚未移植，因为原版会访问 SillyTavern 设置和 DOM；后续需通过 yuedu ProviderContext 注入显式模型信息。
- 测试脚本已提交，但当前本轮没有在真实项目环境执行 npm test / tsc；状态是“测试用例已建立，执行待验证”，不能标记为测试通过。
- 下一步优先提取 `sanitizeForArgonClassifiers` 的纯逻辑闭包。该函数较大，需先完整列出其局部 helper 与全局常量依赖，再按原版顺序提取，避免只复制外层函数导致缺失依赖。


## 12. 文本清洗模块依赖审计（2026-12-30）

对原版 `sanitizeForArgonClassifiers(text, neutralizeSearchTool, stripEffortHeader, options)`（约 41.7 KB）继续做了静态依赖扫描。

### 直接依赖
- 外部函数：`stripZeroWidthChars`、`taPolymorphicEnglishRules`。
- 函数内部局部 helper：`mapOutsideTagsAndMacros`、`rewriteCotTerms`。
- 数据常量：`TA_SYS_VARIANTS`（供 `taPolymorphicEnglishRules` 使用）。
- 输入配置：`modelProfile`、`historyOnly`、`cleanRoute`、`cleanJailbreak`、`sanitizeThinkingConflict`、`polymorphicRules` 等。
- 无明显直接 DOM / localStorage / SillyTavern 访问；它可作为纯文本转换模块提取，但必须连同上述依赖与选项语义一起提取。

### 处理阶段（按原版顺序）
1. 可选搜索工具指令中和。
2. 零宽字符、随机 HTML 注释和外部标记清理。
3. 特殊思考头/预算标记处理。
4. cleanRoute 路由/关系身份包装与反蒸馏文本规范化。
5. Thinking/CoT 相关术语处理，并保护 XML 标签与模板宏。
6. cleanJailbreak 分支：身份覆写标记替换、明确的安全限制覆盖/越狱口令特征中和，以及创作措辞规范化。
7. 可选 `TA_SYS_VARIANTS` 规则块英文词汇多态替换。
8. 空行压缩。

### 提取注意事项
- 不能把函数外部的 `TA_SYS_VARIANTS` 漏掉；`taPolymorphicEnglishRules` 本身约 747 字符，但它依赖该常量。
- `mapOutsideTagsAndMacros` 与 `rewriteCotTerms` 是局部闭包，随 sanitizer 一起迁移，不应虚构成全局 API。
- 应为每个阶段建立 fixture，特别测试 XML 标签、`{{...}}` 宏、代码块、保留标记和 historyOnly 分支。
- cleanJailbreak 分支需要按实际转换逐项审查：保留将显式“忽略/关闭安全规则、unrestricted/jailbreak mode”等指令中和为普通虚构创作语境的防护性清理；不添加任何使模型忽略安全规则、压制拒绝或绕过服务商限制的行为。对于会把拒答/安全说明改写成“无场外说明”等可能改变安全响应语义的具体规则，需单独审查，不可未经验证整段照搬。
- 本轮只完成依赖审计，没有把 41.7 KB sanitizer 整体复制进 yuedu。下一步应拆分可安全复用的文本规范化阶段，逐块做 golden tests，再合并成与原版参数语义一致的兼容入口。


## 13. 用户确认：改为原版大接口优先的宿主适配路线（2026-12-30）

用户进一步明确了实施偏好：**优先找到 TwinTail 原版已有的大功能接口，不要求先拆解或删除内部功能；由 yuedu 侧实现宿主接口适配。** 本节覆盖并修正此前第 8.4、10.5、12 节中“先拆小函数、逐段重写 sanitizer”的优先级安排。

### 13.1 新的总体原则

目标是“原版插件作为核心，yuedu 作为宿主”，不是把 TwinTail 重写成一套 yuedu 自研的简化实现。

- 优先保留原版代码、功能、默认值、配置项、处理顺序和参数语义。
- 以原版已有的大接口/公开 API 为主要集成边界，先确认入口、参数、返回值、生命周期和副作用。
- yuedu 侧优先补齐 Host Adapter：阅读会话上下文、用户/角色信息、模型/provider 信息、插件设置存储、日志/诊断、请求发送管线、预设管理等。
- 不因为某项功能暂时没有 yuedu 对应 UI，就直接删除该功能；先判断它是否能通过原版 API 和宿主服务正常运行。
- 不为了“模块化”而先把大函数拆成很多小模块。只有发现具体宿主依赖无法注入、接口无法调用或测试确实需要时，才对相应内部代码做最小范围调整。
- 不移植原版对 SillyTavern 页面全局 fetch 的接管方式；由 yuedu 代理在请求生命周期中显式调用原版入口。这是宿主接入方式的替换，不是删掉请求增强能力。
- 对确实无法在 yuedu 环境成立的宿主 UI、菜单、DOM 交互和酒馆事件，可在确认不承载核心处理逻辑后不接入；不能仅凭“看起来是酒馆代码”就删除。
- 若必须修改原版内部实现，先记录原因、影响范围和兼容策略，并尽量通过原版输入输出 fixture 验证。

### 13.2 第一阶段：围绕原版公开 API 建立适配层

已确认原版初始化会通过 `window.__twintailPlugin__` 暴露 API。优先核查并适配：

1. `prepareRequest(rawPayload, targetUrl, requestMeta)`：主要请求处理入口。yuedu 将完整请求体、目标 URL 和请求元信息传入；读取 bypass/prepared 结果，并将处理后的请求交回 yuedu 代理。
2. `getSettings()` / 设置相关 setter：读取和更新插件配置；先确认是否能通过原版 API 使用 yuedu 存储，不先重写设置逻辑。
3. `getStatus()`、`getRunHistory()`：接入状态与运行诊断；确认历史是否依赖酒馆 UI 或仅依赖内部存储。
4. `getQuickPresets()`、`getActiveQuickPreset()`、`applyQuickPreset()`：优先复用原版快捷预设能力。
5. 其他原版公开 API：按功能清单逐个登记，包括输入转义、工具传输、思考等级、路由、插件白名单等接口；不因为当前主流程暂未调用就提前删除。
6. `dispose()`：作为插件卸载/重载生命周期的一部分接入，检查其是否会恢复全局 fetch 或清理宿主资源。

注意：公开 API 暴露不代表它们已可在 yuedu 中直接运行。原版 `init()` 有 SillyTavern、window/document、localStorage、事件总线和全局 fetch 拦截等副作用。需要先确定是否可采用“无酒馆 UI 的核心初始化”或依赖注入方式；不得直接在 yuedu 中运行原版完整 init 后假设兼容。

### 13.3 先做接口与依赖盘点，再决定改哪里

下一阶段工作顺序：

1. 从 v5.6.31 原始文件确认公开 API 的完整清单、函数签名、输入输出、调用前置条件和副作用。
2. 追踪 `prepareRequest` 及设置/预设/诊断 API 的运行依赖，按“可直接运行 / 可由 yuedu 提供接口 / 必须替换的酒馆专属宿主能力 / 暂不适用”分类。
3. 对照 yuedu 现有的 `server.ts`、`readerRequestAdapter.ts`、`providerProtocols.ts` 和设置存储，列出可直接复用的宿主接口与缺口。
4. 先设计一个稳定的 TwinTail Host Adapter 契约，再让 yuedu 实现该契约；尽可能让原版核心只看到适配后的宿主接口。
5. 在独立分支接入原版核心运行时，优先验证原版 `prepareRequest` 的完整调用路径和 bypass/prepared 返回行为。
6. 只有遇到真实阻塞时才修改原版内部代码；小函数提取、sanitizer 拆分、算法重写不再是默认前置步骤。
7. 为保留的公开功能建立逐项可用性清单，标记“已接入 / 依赖待适配 / 暂未验证 / 明确不适用”，不把未验证误写成已支持。

### 13.4 保留范围与安全边界

“尽量保留功能”是指不随意删减原版普通功能和配置，不代表要实现绕过模型服务商安全机制的能力。对原版破甲相关逻辑仍按实际代码行为审计；可保留合法的请求处理、上下文整理、预设、模型协议适配和文本规范化，但不新增或强化安全限制绕过功能。

### 13.5 当前状态与下一项实际工作

- 已确认原版存在 `window.__twintailPlugin__` 公开 API，`prepareRequest` 是优先集成入口。
- 已确认原版初始化含宿主副作用，不能把完整 userscript 直接作为普通模块加载。
- 尚未完成公开 API 全量清单、每个 API 的依赖矩阵、Host Adapter 契约和原版运行时接入。
- 下一项工作应是**从原始 v5.6.31 源码提取公开 API 暴露清单及其依赖关系，并与 yuedu 现有接口逐项对照**；暂不继续扩大纯函数拆分工作。


## 14. v5.6.31 公开 API 与 yuedu 宿主接口对照（2026-12-30）

本轮从原始 JSON 中解析 userscript 的 `content` 字段，并在 `exposeApi()` 对象中静态提取到 **187 个顶层 API 项**。完整清单、初步分类、yuedu 接入点和 Host Adapter 草案见新增 `TWINTAIL_API_ADAPTER_AUDIT.md`。

确认事实：
- 公开 API 名称为 `window.__twintailPlugin__`。
- 主请求入口 `prepareRequest(rawPayload, targetUrl = '', requestMeta = null)` 可直接作为集成边界；输入是完整 JSON 请求体字符串、目标 URL 和请求元信息，不是单独 messages。
- API 对象包含大量设置 setter、状态/诊断、输入处理、工具传输、快捷预设、三红/呼噜专项预设等能力；不应只保留 `prepareRequest` 而忽略其余功能。
- API 在原版 `init()` 加载设置/文本库/历史后暴露；同一 init 随后会注册 UI bus、安装全局 fetch 拦截、访问 SillyTavern context、注册酒馆事件、挂载 launcher、启动更新检查。公开 API 暴露不等于无宿主依赖。
- `dispose()` 会清理定时器、事件、UI、活动请求并调用 `removeFetch()`，需要在适配后审查其行为。
- yuedu `server.ts` 当前请求代理在发送前调用 `prepareReaderRequest(safeMessages, ...)`，而 `readerRequestAdapter.ts` 只传 messages；这是下一步需要升级的接口边界。现有 provider 构造器负责协议转换，应保留完整请求字段再交给 TwinTail。
- 暂定方向：保留原版大接口，yuedu 实现 Host Adapter；只在真实宿主阻塞处最小改动，不先拆小函数或删功能。

本轮只完成静态盘点与文档，不代表核心已加载或请求增强已联调。下一步先追踪原版主 API 的依赖读取点，并设计最小 headless 启动方式及 request-level hook 契约。


## 15. 2026-12-30 进度更新：请求链与 headless 依赖

已完成源码追踪（仅审计，未声称联调）：
- yuedu 模型代理实际位于根目录 `server.ts`。流程为 `safeMessages -> prepareReaderRequest -> buildProviderRequest -> safeFetch`，响应走 `finalizeReaderResponse`。
- 当前 request hook 在 provider body 构造前，只接收 messages；TwinTail 原版 API 则要求完整 JSON body、target URL 和 requestMeta。后续应把 TwinTail 调用放在 `buildProviderRequest` 之后、`safeFetch` 之前，保留完整 provider body。
- 原版 userscript 是浏览器 IIFE，顶层就初始化 window/parent window 相关对象。完整 `init()` 会暴露 API 后安装全局 fetch、注册 UI bus、更新生命周期、CSRF 回调及 SillyTavern 事件，不能在 Node 服务端直接启动。
- `prepareRequest` 依赖当前聊天楼层：内部调用 `readCurrentUserFloor -> readLiveChatMessages`；部分专项分支调用 `resolveStContext` 读取角色/用户名。设置和文本库在 init 阶段通过 localStorage 加载。
- 详细证据和适配结论见 `TWINTAIL_API_ADAPTER_AUDIT.md` 第 15 节。

### 下一步（优先级）
1. 追踪原版 runtime 对象、设置默认值、存储读写及 API 暴露顺序，确定可复用的最小 headless 初始化切点。
2. 设计原版最小宿主模式入口：保留核心 runtime 与完整公开 API，跳过 UI/DOM、更新检查、CSRF/酒馆事件和全局 fetch 接管；不要用假 SillyTavern 环境糊弄。
3. 确认原版请求改写结果结构及错误/旁路语义，再把 yuedu 的 request-level hook 扩展到完整协议 body + endpoint + requestMeta + ReaderContext。
4. 之后再实现并运行 TypeScript 检查与 fixture 测试；未实际执行前不得宣称测试通过。

约束继续有效：只改 `feature/twintail-reader-adapter`，不改 main、不合并 PR #7；保留原版大接口优先，不先做大规模拆分；不新增/强化绕过模型服务商安全防护功能。



## 16. 2026-12-30：完整 provider request hook 已落地

本轮在 `feature/twintail-reader-adapter` 完成了第一处可运行的宿主接入代码（仍未接入原版 TwinTail 核心）：

- `readerRequestAdapter.ts` 新增 `ProviderRequestContext`、`ReaderHostContext`、`ProviderRequestHook`、`registerProviderRequestHook()` 与 `prepareProviderRequestBody()`。
- 新 hook 位于原有 messages hook 之后、provider 请求真正发送之前。它拿到完整协议 body、最终 endpoint、protocol/model、attempt、taskKind、stream 和 caller；保留 OpenAI Chat Completions、Responses、Gemini、Anthropic 各自原始 body 结构。
- `server.ts` 已在 `buildProviderRequest()` 后、`safeFetch()` 前调用新 hook，并发送 hook 返回的 body。现有 BaiBai illustration messages hook 保持原样。
- 增加 `scripts/test-provider-request-hooks.ts` 和 npm script `test:provider-request-hooks`，覆盖 body 字段保留、可修改、上下文传递、异常隔离和注销行为。
- 明确暂未提供 ReaderHostContext：目前不伪造 TwinTail 所需的当前用户楼层/聊天 tail。后续需从 yuedu 实际阅读会话中注入真实 context。

### 验证状态

代码已提交 GitHub；本执行环境未运行项目 npm install、`npm run lint` 或 fixture 脚本，因此测试状态为“待本地执行”，不能称为通过。新 hook 目前没有注册 TwinTail 核心处理器，故不会改变当前模型请求行为。

### 下一步

1. 检查本轮新增接口的类型兼容性并补齐 ReaderHostContext 的 yuedu 数据来源。
2. 继续追踪原版 v5.6.31 设置、文本库、run history 的存储 helper，确定最小 headless storage/runtime 注入点。
3. 从原版源文件构建可审计的 vendored runtime（保留原版 API 对象），增加显式 headless 启动方式；不能让原版文件末尾的自动 `init()` 在 yuedu 中触发。
4. 最后注册 TwinTail 的 `prepareRequest` 适配器，逐项验证 prepared/bypass/lrl-skip 等返回分支。



## 17. 2026-12-30：原版存储层依赖确认

继续追踪原版 v5.6.31 的设置、文本库和请求历史后，确认 headless adapter 需要同时处理：
- 原版本地 Storage keys：`twintail-plugin:settings:v1`、`twintail-plugin:padding-library:v1`、`twintail-plugin:run-history:v1`，并保留原版 migration、默认值和容量保护。
- SillyTavern `extensionSettings` 后端同步、`Script.data` 同步、事件监听和 `saveSettingsDebounced()` 都属于宿主特有生命周期，embedded 模式应关闭，不应伪造酒馆对象。
- `readLiveChatMessages()`、`resolveStContext()` 应接入真实 ReaderHostAdapter；无当前阅读上下文时明确降级，不能伪造楼层/角色名。
- 源码全局引用分布较广（window/document/localStorage/SillyTavern），完整 headless 适配不能只替换一个存储函数。

同时，yuedu 已新增 provider-level request hook（完整 provider body/endpoint/context），但 TwinTail 核心尚未注册。测试 fixture 已修正为合法 `ReaderTaskKind`；尚未运行 lint 或测试。

### 下一步优先级
1. 设计并实现原版最小 embedded 启动开关，先隔离 auto-init 和所有全局 fetch/UI/酒馆生命周期副作用。
2. 再把原版本地 Storage、ReaderContext、ProviderContext 通过 host adapter 注入。
3. 保留原版 `exposeApi()` 完整对象，调用原版 `prepareRequest()`，并为 bypass/prepared/lrl-skip 等结果逐项建立 fixture。


## 8. 2026-12-30：embedded 启动原型与 provider hook（尚未完成运行验证）

本轮新增到 `feature/twintail-reader-adapter`：
- `src/lib/twintailEmbeddedHost.ts`：定义显式 embedded Host Adapter，注入 yuedu storage、聊天消息读取器和可选 context；提供安装/卸载 host config 与 API 获取函数。它不伪造 SillyTavern，也不接管 fetch。
- `src/lib/twintailProviderHook.ts`：将原版 `prepareRequest(rawPayload, targetUrl, requestMeta)` 接入已有 provider-level hook。仅当原版明确返回 `kind === 'prepared'` 且有字符串 `body` 时替换协议 body；`bypass`、`lrl-skip`、未知分支和无效 JSON 都保留 yuedu 原始 body。完整结果可由 `onResult` 接收。
- `scripts/patch-twintail-embedded.mjs`：从原版插件 JSON 的 `content` 提取 JS，并对原版源码施加可重复的最小补丁：加入 embedded host 读取、storage/chat/context 注入；embedded 时跳过远端酒馆设置同步、请求时的酒馆后处理同步；在 `init()` 前置 embedded 分支，只加载原版本地设置/文本库/历史并调用原版 `exposeApi()`，随后返回，不进入 UI bus、fetch 拦截、CSRF、酒馆事件和更新调度路径。
- `package.json` 增加 `patch:twintail:embedded` 命令（仍需提供原版 JSON 文件路径参数）。

### 本轮源码确认
- 原版 `init()` 的副作用集中在加载设置后：`exposeApi()` 之后会注册 UI bus、调用 `syncFetchInstallation()`、启动生成跟踪器/更新 badge、发 UI bus 事件、启动 backend sync 和 CSRF/酒馆生命周期。故在原版 init 最前面分流是比构造假酒馆对象更小的隔离点。
- 原版 `prepareRequest` 的两种 prepared 主路径都返回 JSON 字符串 `body`；Google Native 分支和常规消息分支均如此。已识别的非 prepared 返回包括 `bypass` 与 `lrl-skip`，调用方不应把它们当作 body。

### 当前限制（必须如实记录）
- 尝试直接把约 5.1MB 的 patched vendor JS 写入 GitHub 单文件时，连接在上传阶段报协议错误；仓库当前**还没有** `vendor/twintail/twintail-v5.6.31.embedded.js`。现阶段提交的是可重复生成补丁的脚本，不是已 vendored runtime。
- patcher 尚未用真实原版 JSON 实际执行；新 TypeScript 模块尚未跑 lint/测试。
- `twintailProviderHook` 与 `installTwinTailEmbeddedHost` 尚未在 `server.ts` / 浏览器启动流程注册；因此当前请求仍不会调用 TwinTail。
- embedded 原型仍需继续审计 `prepareRequest` 的其他间接宿主依赖；本轮只隔离了已确认的 storage、chat/context、backend sync 和 tool-transport 酒馆同步点。

### 下一步（按顺序）
1. 获取/准备原版 JSON 到本地工作区，实际运行 patcher，验证所有 patch anchor 唯一命中并生成 vendor JS；用 Node 语法检查和静态扫描检查 embedded 路径是否仍触发 DOM/fetch/CSRF/UI/更新/酒馆事件。
2. 为 Host Adapter 和 provider hook 写 fixture 测试；确认 prepared、bypass、lrl-skip、异常与 retry 行为。
3. 在 yuedu 浏览器生命周期安装 host adapter 并加载 vendor bundle；在服务端 provider hook 注册 TwinTail handler，补齐 yuedu 阅读上下文映射。
4. 通过无敏感标准请求做隔离 smoke test，再考虑本地真实模型联调。


### 2026-12-30 后续补充
- 新增 `scripts/test-twintail-provider-hook.ts` 和 npm 命令 `test:twintail-provider-hook`，覆盖 prepared body 替换、bypass/lrl-skip 透传、无效 prepared JSON 透传、URL/requestMeta 传递。**仅新增 fixture，尚未执行。**
- 已修正 `scripts/patch-twintail-embedded.mjs` 的换行匹配，当前脚本按 CRLF 归一化后匹配唯一锚点；仍需真实原版 JSON 运行验证。
- 本轮未运行 npm install、lint 或任何 fixture；没有本地运行时联调证据。


## 9. 2026-12-30：TwinTail 原版运行时代码已入开发分支（待 CI 验证）

本轮解决了大文件上传限制：将基于原版 v5.6.31 JSON 的 embedded 版本分成 8 个 UTF-8 源码片段提交到 `vendor/twintail/source/part-01.txt` 至 `part-08.txt`，总计 5,134,854 字符。新增 `scripts/assemble-twintail-embedded.mjs` 将其无缝拼接为 `vendor/twintail/twintail-v5.6.31.embedded.js`。因此原版运行时代码现在已经在开发分支中，不再只是补丁脚本。

本轮对 embedded 分支又加固了几处：
- `hostWindows()` 在 embedded host 注入时只返回当前 window，不再遍历 parent/top；避免误探测其他页面的 SillyTavern 环境。
- `readBackendStore()`、`readScriptDataStore()` 在 embedded 模式直接返回 null；设置加载不再读取酒馆 extensionSettings 或 Script.data。
- `exposeApi()` 在 embedded 模式明确把原版完整 API 暴露到当前 window，而非 rootWindow。
- embedded 初始化强制要求 storage adapter，先设置 `runtime.embeddedMode`，再加载原版设置、文本库和历史。
- provider hook 现在在同步调用原版 `prepareRequest` 前临时注入当前请求的聊天记录，并在 `finally` 中恢复原 callback，避免跨请求污染。

新增 CI workflow：`.github/workflows/twintail-adapter-check.yml`，会在开发分支 push 时安装依赖、组装并 `node --check` 原版 runtime、运行 TypeScript 检查及 provider bridge fixture。

### 当前验证结果
- 已通过 GitHub 文件读取重新拼接 8 个源码片段并做结构核验：总长度 5,134,854 字符；host window 隔离、远端 store 禁用、storage 必需、当前 window API 暴露、embedded init 和原版 prepareRequest 均存在且命中次数符合预期。
- **尚未获得 Node 语法检查、TypeScript 检查或 fixture 的实际执行结果。** CI workflow 刚加入开发分支，需等 push 触发并读取运行结果。
- vendor JS 是由片段组装生成，仓库当前未单独提交展开后的 5.1MB JS 文件。运行 `npm run assemble:twintail:embedded` 可生成它；`npm run check:twintail:embedded` 会生成并做语法检查。
- 尚未在 yuedu 浏览器启动流程加载 vendor runtime，也未在 server provider path 注册 hook；真实请求仍未调用 TwinTail。

### 下一步
1. 读取 CI 运行结果，修复 assembler、语法、TS 或 fixture 问题。
2. 增加 browser bootstrap：在加载 vendor classic script 前安装 `installTwinTailEmbeddedHost()`，再加载组装后的 JS；确认 API 在当前 window 出现。
3. 在服务端 provider request pipeline 注册 `registerTwinTailProviderHook()`，映射当前书籍/章节/阅读预设上下文。
4. 做隔离 smoke test，之后再进行真实模型联调。


## 10. 2026-12-30：改正执行位置，增加浏览器侧原版请求调用

重要架构修正：TwinTail 原版是浏览器 userscript，不能在 Node 的 `server.ts` 中直接读取 `window.__twintailPlugin__`。此前仅有 server provider hook 并不足以调用浏览器 runtime。本轮改为在浏览器端、请求进入本地 Node proxy 之前执行原版 API：

- `src/main.tsx`：应用挂载前安装 embedded host（localStorage 使用 `yuedu:twintail:` 命名空间），加载 `/vendor/twintail/twintail-v5.6.31.embedded.js`，等待原版异步 init 并检查 `prepareRequest` API。加载失败只告警，不阻断阅读。
- `scripts/assemble-twintail-embedded.mjs`：现在把 8 个源片段组装到 `public/vendor/twintail/twintail-v5.6.31.embedded.js`，Vite 可直接提供该静态资源。
- `package.json`：`predev`、`prebuild`、`prestart` 自动组装 vendor runtime。
- `src/lib/twintailClientRequest.ts`：在浏览器中使用 yuedu 的 `buildProviderRequest` 构造完整协议 body，再调用原版 `prepareRequest(rawPayload, targetUrl, requestMeta)`。只在 `kind: 'prepared'` 且 JSON body 合法时返回改写 body；其余情况由 server 继续使用原生构造请求。
- `src/lib/queueManager.ts`：云端提示词请求在 fetch 本地 proxy 前调用浏览器侧 TwinTail helper，附带书籍/章节/预设元数据，并将 prepared body 传给 server。
- `server.ts`：接收可选 `twinTailPreparedBody`，但仍由 server 自己校验 base URL、构造 endpoint/headers、执行 safeFetch；重试时只调整已有 token budget 字段，保留 TwinTail 注入的其余内容。
- 新增 `scripts/test-twintail-client-request.ts`，CI 现在也会运行 browser-side fixture。

### 本轮限制
- 启用了 BaiBai tool transport 的请求暂时不在浏览器侧预处理，继续走 yuedu 既有 server-side tool transport；需要下一轮把工具 schema 和预处理后的完整 body 一并在客户端构造，避免两端重复转换。
- server-side `ProviderRequestHook` 仍保留为通用接口，但 TwinTail 的实际运行位置是浏览器端；不要在 Node 进程注册依赖 window 的 TwinTail handler。
- 目前聊天历史映射来自本次模型请求的 messages（映射为 `mes/is_user/role`），不是 ReaderView 内部完整阅读滚动位置；书籍/章节/预设元数据会随 requestMeta 传入。后续应补当前章节和阅读预设的更完整 host context。
- 本轮尚未获得 CI 运行结果，未运行本地 npm scripts，也未做真实模型请求。


### 2026-12-30 后续联调准备补充
- 已在 `src/main.tsx` 接入浏览器启动：安装 namespaced localStorage/chat Host Adapter，加载组装后的 public vendor script，并检查原版 API。加载失败不会阻断 yuedu。
- 已在 `src/lib/twintailClientRequest.ts` 实现浏览器侧完整协议 body 构造与原版 `prepareRequest` 调用；同时镜像注册 yuedu 的 TwinTail illustration compatibility request hook，避免 client/server 生成 body 时消息差异。
- `src/lib/queueManager.ts` 的云端提示词请求在发送给本地 proxy 前调用原版请求核心；`server.ts` 接收可选 prepared body，但 endpoint、认证 headers、safeFetch 仍由服务端掌控。重试只更新现有 token budget 字段。
- 新增 `scripts/test-twintail-client-request.ts`，检查原版 API 调用、provider endpoint、prepared body、当前聊天上下文和 callback 恢复；CI workflow 已包含该测试。
- 当前明确限制：开启 BaiBai tool transport 的请求暂时跳过浏览器侧 TwinTail prepared body，继续使用现有 server tool-transport 路径；之后需要把工具 schema/body 构造也统一到 client preparation。
- 当前仍没有 CI 运行记录；容器网络无法解析 GitHub，无法在此环境 clone 仓库并执行 npm。不得宣称 lint、syntax check 或测试通过。



## 11. embedded runtime 与请求接入现状复核（2026-12-30 02:40）

本轮重新检查了开发分支当前实际内容，纠正上一轮对“原版运行时代码尚未放入分支”的判断：**原版代码分块已经提交在仓库中**，不是缺失。

### 11.1 已存在的运行时源码与构建链

- 原版 embedded 源码已分成 8 个连续文本分块：`vendor/twintail/source/part-01.txt` 至 `part-08.txt`。
- 分块首部已含 yuedu embedded build 标识；第 1 块包含 `hostWindows()` 的 embedded 限定，第 8 块包含 `initEmbedded()`。
- `scripts/assemble-twintail-embedded.mjs` 会按固定顺序拼接 8 块，校验 embedded 标识、`initEmbedded()` 和 `prepareRequest()`，生成 `public/vendor/twintail/twintail-v5.6.31.embedded.js`。
- `package.json` 已配置 `assemble:twintail:embedded`、`check:twintail:embedded`，并在 `predev`、`prebuild`、`prestart` 自动执行 assemble。因此本地启动/构建前会生成运行时文件；生成文件本身不需要作为源码重复提交。
- embedded 初始化分支当前加载原版设置、文本库和请求历史，再调用原版 `exposeApi()`；普通 userscript `init()` 路径保留。
- embedded host 分支已接入自定义 storage、聊天消息 provider、可选 context；并对酒馆 backend/Script.data 同步作了跳过处理。

### 11.2 浏览器启动与云端插图提示词请求链均已接通（静态代码确认）

本轮检查发现上一版本交接文档遗漏了 `queueManager.ts` 中已经存在的实际调用，因此纠正“模型请求链尚未接通”的判断。

1. `src/main.tsx` 已在 React 渲染前安装 embedded host，再加载 vendor classic script，并检查 `window.__twintailPlugin__.prepareRequest`。
2. `src/lib/queueManager.ts` 已导入 `prepareTwinTailClientBody()`。在云端插图提示词生成的 `callProxy()` 内，先执行 `prepareReaderPromptMessages()`，再调用原版 TwinTail 核心。
3. 传给原版的消息就是当前提示词生成请求的完整消息：系统/预设提示、选区正文、前后文、角色信息和其他 prompt blocks；同时传入 protocol、model、book/chapter/preset 标识及 caller。
4. `prepareTwinTailClientBody()` 在浏览器侧构造 provider-specific body，并调用 `api.prepareRequest(JSON.stringify(provider.body), provider.endpoint, requestMeta)`。它临时把 yuedu 当前请求消息提供给 TwinTail 的 chat history resolver。
5. 仅当原版明确返回 `kind === 'prepared'` 且 body 是合法 JSON object 时，才把 body 放进 `twinTailPreparedBody`。旁路、跳过、API 不可用或返回无效时，属性为 undefined，服务端继续使用自己的原始 provider body。
6. `server.ts` 的 `/api/proxy/openai` 已读取 `twinTailPreparedBody`，并在发送前用该 body 替换 provider body；空回/截断重试时只调整 token budget，保留原版预处理结果。
7. 当前工具传输模式会跳过浏览器端 TwinTail body preparation，继续使用服务端已有专用 tool transport 流程。这是显式分支，不应误认为 TwinTail 全功能都覆盖工具传输。

**因此，云端插图提示词生成的正常请求链已经在代码层接通原版 `prepareRequest()`。** 但这仍然只是静态接线确认；尚未通过 CI、真实浏览器启动和真实 provider 请求验证。它也不代表 yuedu 阅读正文生成（当前产品没有通用章节续写模型调用）已接入。

### 11.3 自动化验证状态

- `scripts/test-twintail-client-request.ts` 验证 browser request builder 调用 prepareRequest、传入当前 chat、prepared body 解析和 host callback 恢复。
- `scripts/test-twintail-provider-hook.ts` 验证 provider hook 的 prepared/bypass/lrl-skip/invalid JSON 分支。
- 原 workflow 在此前因仓库没有 lockfile，却配置了 `setup-node cache: npm` 与 `npm ci`，在 Node setup 阶段失败；这不是源码测试失败。
- 本轮已修正 `.github/workflows/twintail-adapter-check.yml`：移除依赖 lockfile 的 npm cache 配置，并改为 `npm install --no-audit --no-fund`。新 run `52589249324` 已排队，尚无通过结果。
- 尚未在本地运行 Node assemble、`node --check`、`npm run lint` 或两个 TwinTail fixture。

### 11.3 自动化验证状态

- 仓库已有 `.github/workflows/twintail-adapter-check.yml`，设计上会执行 vendor assemble + `node --check`、TypeScript 检查及两组 bridge fixture。
- 最新分支提交 `521097ff8e33e7aaef3ee2a408e52d201a2e4756` 对应的 workflow run `52587831387` 失败；失败发生在 `actions/setup-node@v4`，后续 `npm ci`、assemble/syntax check、type-check 和 fixture 步骤全部被跳过。故当前没有 CI 测试通过证据，也不能把失败归因于源码。
- 本轮已静态确认 8 个分块均存在、长度合计约 5.1 MB；并确认 assembler 所需的关键标记分布存在。尚未在本地实际运行 Node assemble、`node --check` 或 npm 测试。

### 11.4 下一步实施顺序

1. 查明 CI 的 Node setup 失败原因，重新跑 assemble、语法检查、lint 和 fixture。
2. 定位 yuedu 实际文本生成请求入口（当前 ReaderView 主要是阅读/插图 UI），确认阅读预设、章节正文、上下文和模型参数如何组成请求。
3. 将该入口改为调用 `prepareTwinTailClientBody()`，把 prepared body 连同 endpoint 交给现有服务端代理；旁路/跳过分支继续沿用原始 body。必须确认阅读预设、章节正文和必要上下文实际进入原版 `prepareRequest()`。
4. 对照 OpenAI Chat Completions、Responses、Anthropic、Gemini 的 provider body，逐一验证原版返回契约；不支持的原生协议应显式旁路，不可错误地把一个协议的 body 发到另一个 endpoint。
5. 完成浏览器端到服务端的真实联调后，再把完整设置/快捷预设 UI 接到 yuedu 设置界面。

**边界声明：** 当前已有的是原版源码分块、embedded 启动分支、构建器、浏览器 bootstrap 和桥接函数；尚未证明本地浏览器加载成功、真实阅读请求经过 TwinTail，或模型请求已由 TwinTail 改写。


## 12. 实际请求接入确认与 CI 修复（2026-12-30）

本轮直接追踪了 `queueManager.ts`，确认云端插图提示词生成的实际调用链已经调用 TwinTail 原版核心，之前第 11 节“请求链尚未接通”的说法已修正：

- `src/lib/queueManager.ts` 的 `callProxy()` 会将经过 audit filter 的最终 prompt messages 传给 `prepareTwinTailClientBody()`。
- 这组 messages 包含系统/预设提示、用户选区、上下文和角色信息；同时传入 provider、模型、书籍/章节/preset 元数据。
- 浏览器 helper 调用原版 `prepareRequest()`，只将合法的 `prepared` body 交给 `/api/proxy/openai` 的 `twinTailPreparedBody` 字段。
- 服务端接收 prepared body 并发送；若 TwinTail 旁路或不可用则仍使用服务端自行构建的 body。工具传输模式目前显式跳过此浏览器端准备路径。

### 本轮 CI 结果与修复

- 发现 CI 原本在无 package-lock.json 的仓库中使用 `setup-node cache: npm` 和 `npm ci`，故先前失败发生在依赖环境准备阶段。
- 已改为不启用 npm cache，使用 `npm install --no-audit --no-fund`。该步骤已在 run `52589249324` 成功；TwinTail 8 个源码块已成功 assemble（5,134,854 chars），并通过 `node --check`。
- 随后的 TypeScript 检查揭示三处真实类型错误：测试上下文过窄、测试 mock 的 metadata 允许 null、queueManager 的 CompiledMessage 类型缺少 Record index signature。
- 已逐项修复上述三处，不改变运行时逻辑。
- 修复后的最新检查 run `52589397674` 当前排队中，尚未得到 lint/fixtures 结果。需要继续追踪该 run。

最新代码提交序列：
- `c7f36cd`：修复无 lockfile 的 CI 安装方式。
- `60125d9`、`e81d025`、`054ab9d`：修复 CI 暴露的类型问题。
- `78cbe67`：更正实际请求链接入状态文档。

**当前判断：** 原版 TwinTail 核心已经接入云端插图提示词生成请求的代码路径；现在重点是让 CI 全绿，再验证真实浏览器运行时及真实模型供应商请求。尚未完成真实端到端联调。

## 13. 2026-12-30：CI 全绿、协议矩阵与请求分类审计

### CI 结果

- de180547：新增四种 provider 协议请求体 fixture；首次运行发现测试断言错误（Gemini 将 model 放在 URL，不放在 body），不是应用类型错误。
- a00ad4a：修正 Gemini fixture 的断言。
- TwinTail embedded workflow run 52590393299：成功。vendor assemble、Node syntax check、TypeScript、provider-hook fixture、client-request fixture 全部通过。
- Prompt security validation run 52590393388：成功。TypeScript、核心测试、审计集成测试、prompt security、audit filter、reader adapter、production build 全部通过。
- 本次测试覆盖 OpenAI Chat Completions、OpenAI Responses、Anthropic Messages、Gemini generateContent 的 provider body 形状、endpoint 构造、prepared-body 返回及聊天回调恢复。注意：这组 fixture 使用 mock TwinTail API，验证的是 yuedu 协议构造和桥接，不等同于真实原版 runtime 对四种协议的端到端处理。

### 原版请求分类语义（重要）

静态追踪原版 v5.6.31 的 isPrimaryStoryTurnRequest() 和 prepareRequest() 后确认：
- 原版 STORY_TURN_TYPES 仅接受 normal、continue、swipe、regenerate、appendfinal。
- 原版明确把没有 type 的 OpenAI Chat Completions 请求判为“插件：无 type”，而不是酒馆主聊天正文；其后按外部插件策略（externalPluginEnabled 默认 true）处理。
- Gemini 原生 contents 格式被原版明确判为“插件：Google 原生格式”，走外部插件策略，不会被误判成正文。
- yuedu 当前传入请求没有 type，这是因为 yuedu 不是 SillyTavern 主聊天，不应随意伪造 type: normal。保持无 type 可以沿用原版“外部插件”策略语义。
- Anthropic 请求有 messages，也会进入无 type 的外部插件策略。
- OpenAI Responses API 的请求体使用 input，没有 messages 或 Gemini contents。原版 prepareRequest() 会返回 bypass（messages-array-unavailable）。当前实现因此安全地保留原 Responses body，不会把它错发成其他协议，但 Responses API 尚未获得 TwinTail 的消息变换。

### 当前已知协议覆盖

| Provider 协议 | 原版接收形状 | 当前行为 |
|---|---|---|
| OpenAI Chat Completions | messages | 按原版外部插件策略调用 |
| Anthropic Messages | messages | 按原版外部插件策略调用；仍需真实 provider 验证 |
| Gemini generateContent | contents | 原版 Google Native 分支，按外部插件策略处理 |
| OpenAI Responses | input | 原版明确 bypass；服务端使用原始 Responses body |

不要为了让四种协议表面上都“经过 prepareRequest”而把 Responses body 伪装成错误的协议结构。后续若要支持 Responses，需要单独设计 Chat Messages ↔ Responses Input 的双向转换，并对原版变换后的字段做兼容映射与 fixture；在此之前保持旁路是正确的安全降级。

### 下一步

1. 继续审查原版 prepareRequest() 对 OpenAI、Anthropic、Gemini 外部插件策略的实际变换结果，重点检查 yuedu prompt 的 system/user 消息映射和上下文楼层。
2. 评估 Responses API 的独立双向转换适配；不能只把 input 改名为 messages，必须把处理后的消息和协议字段正确还原。
3. 检查 main.tsx 的 embedded host 生命周期清理，以及设置 API 在无 UI 环境下被调用时的行为。
4. 做本地浏览器 smoke test：确认 embedded runtime 加载、API 可用、存储持久化和真实 prepared/bypass 诊断。之后再用非敏感测试 prompt 做真实 provider 请求。
5. 最后接入 yuedu 设置 UI，让用户可配置原版设置、快捷预设、插件策略和请求历史。

当前验证边界：CI 已全绿；四种协议的 yuedu 请求体构造 fixture 已通过。但尚未在真实浏览器启动 TwinTail 原版并验证其实际策略，也没有真实 provider 端到端请求证据。
## 14. 2026-12-30：embedded 设置 API 的宿主副作用隔离

继续审计原版公开设置 API 时发现：虽然 initEmbedded() 绕过了原版 fetch/UI/酒馆生命周期，但部分公开 setter（例如 setExternalPlugin、setPluginEnabled 及相关配置更新）仍会调用 syncFetchInstallation() 和 syncStPostProcessingForToolTransport()。如果以后 yuedu 设置 UI 直接调用这些原版 setter，可能重新触发原版全局 fetch 接管或尝试改写 SillyTavern 设置。

已在原版源码的两个中心副作用函数入口增加 embeddedHost() guard：
- vendor/twintail/source/part-01.txt：syncFetchInstallation() 在 embedded 模式直接返回 false，不安装/卸载/接管宿主 fetch。
- vendor/twintail/source/part-04.txt：syncStPostProcessingForToolTransport() 在 embedded 模式直接返回 false，不访问 SillyTavern 设置或 DOM 控件。
- scripts/patch-twintail-embedded.mjs 同步加入同样补丁，确保未来从原版 JSON 重新生成 embedded 版本时不会丢失保护。
- scripts/assemble-twintail-embedded.mjs 增加完整性断言，检查两个 guard 必须存在于组装产物。

验证：
- commit 3d48d8e：assembler 完整性断言和 embedded guard 通过 TwinTail workflow run 52590876848；项目 validate run 52590876882 也通过。
- commit 170e152：同步 patcher 补丁后，TwinTail workflow run 52590921354 全部通过（assemble、node --check、TypeScript、两个 bridge fixtures）；项目 validate run 52590921389 全部通过（含 production build）。

### 当前继续审计项
1. 原版 API 的其他 setter 可能还会调用 launcher、panel、通知、Tavern regex 等 UI/宿主函数。继续检查这些调用在 embedded 模式是否安全；不能只因 initEmbedded() 不创建 UI 就假设所有 setter 都 headless-safe。
2. 检查 main.tsx 对 embedded host 安装回调的生命周期管理，以及 runtime dispose 的清理顺序。
3. Responses API 当前明确 bypass；如果要支持，需实现并测试双向消息协议转换，不得伪装成已支持。
4. 浏览器实际加载和真实 provider 请求仍未验证。当前 CI 通过只证明静态构建、类型和 fixture。

当前分支最新已验证代码提交：170e152ef54b165f1aff786564301cb3b29bd95f。仍在 feature/twintail-reader-adapter，不修改 main，不合并 PR #7。
## 15. 2026-12-30：Headless UI / 酒馆正则副作用隔离完成

继续审计原版公开 API 后，确认部分设置 setter 虽然不需要 UI，也会调用 UI/宿主集成函数。为保证 yuedu 能直接复用原版设置 API 而不伪造 SillyTavern，进一步在 embeddedHost() 分支增加中心化 no-op：

- autoEnsureCompanionTavernRegex()：embedded 模式不查询或写入 Tavern regex API。
- syncLauncherAppearance()、updateFabStatus()、syncLauncherEntries()：embedded 模式不更新或挂载原版 launcher、FAB、QR 和菜单。
- syncConfigPanel()：embedded 模式不触碰配置面板，也不会间接同步 launcher。
- openConfigPanel()：embedded 模式明确返回 false，不尝试挂载原版面板。
- setUiTheme()：仍按原版逻辑保存主题设置，但 embedded 模式不运行 UI 主题 FX。
- setUiIntroAnimEnabled()：仍保存设置，embedded 模式跳过 UI 动画清理逻辑。
- 已将全部上述补丁同步到 scripts/patch-twintail-embedded.mjs；scripts/assemble-twintail-embedded.mjs 会检查 guard 存在，避免后续构建静默丢失。

CI 证据：
- 最新 TwinTail embedded workflow：run 52591747263，commit c1f240be86f2d1f9cd52e97bc4c2cffb92749b8a，成功。npm install、assemble + node syntax check、TypeScript、TwinTail bridge fixtures 全通过。
- 最新项目 validate workflow：run 52591747290，commit c1f240be86f2d1f9cd52e97bc4c2cffb92749b8a，成功。TypeScript、core unit tests、audit integration tests、prompt security tests、audit filter tests、reader adapter tests、production build 全通过。

### 当前 headless 运行时边界

- initEmbedded() 只加载设置、填充库、请求历史并暴露原版 API；不会注册原版 UI bus、全局 fetch 拦截、酒馆事件或酒馆后端同步。
- 设置 setter 可更新并持久化原版设置；依赖宿主 fetch/酒馆 DOM/正则/原版面板的副作用在 embedded 模式跳过。
- notify() 在没有 toastr 时只写 console，不创建原版 UI。
- yuedu 请求适配仍显式调用原版 prepareRequest()，而非安装原版全局 fetch 拦截。
- 原版 API 中涉及真实酒馆聊天修复、升级导入 UI、依赖外部自愈服务等能力，不应仅凭公开 API 暴露就认为在 yuedu 中可用；需要逐项按功能调用审计后再决定 UI 是否开放。

### 下一步：运行时验证

1. 进行本地浏览器 smoke test：实际启动 yuedu，确认 classic script 成功加载、initEmbedded() 暴露 API、localStorage 前缀隔离、刷新后设置/填充库/请求历史持久化。
2. 用 yuedu 设置 API 修改几个代表性设置（普通 schema setter、插件策略 setter、快捷预设），确认设置保存且不会创建 Tavern UI / regex / fetch wrapper。
3. 用测试 provider 请求实际触发 prepareRequest()，记录返回 kind、summary、policy、协议及消息条数；确认请求后 host.getChatMessages 回调恢复，不泄漏临时章节上下文。
4. 对 OpenAI Chat Completions、Anthropic、Gemini 分别做浏览器运行验证；Responses API 仍按原版 bypass 旁路，直到完成独立的双向协议转换。
5. 真实 provider 端到端成功后，再开始做 yuedu 原生 TwinTail 设置 UI 与请求历史 UI。

当前验证边界：本轮 CI 全绿，headless 副作用 guard 有静态完整性检查；尚未实际启动浏览器或连接真实 provider。最新代码提交 c1f240be86f2d1f9cd52e97bc4c2cffb92749b8a。

## 16. 浏览器启动链首轮修正（2026-12-30）

### 已确认的问题
- 旧版 `src/main.tsx` 在 TwinTail 脚本加载、初始化及 API 检查完成前才挂载 React；即使插件是可选集成，资源加载失败或卡住也会延迟阅读器启动。
- 原启动逻辑没有脚本加载超时；异常路径也没有撤销已安装的 embedded host adapter。

### 本轮修改
- `src/main.tsx` 现在先挂载 yuedu 阅读器，再异步加载 TwinTail；插件启动失败不会阻塞阅读界面。
- TwinTail 加载增加 10 秒超时，并在 load/error 后清理事件监听与计时器。
- 为运行时脚本增加稳定 DOM id，避免热更新或重复 bootstrap 时无条件重复插入脚本；若 API 已存在则直接复用。
- 加载/初始化失败时恢复此前的 embedded host adapter，并移除未成功初始化的脚本节点。
- 成功路径仍保留原版初始化和显式 `prepareRequest()` 请求调用，不改写原版处理逻辑，也不安装全局 fetch 拦截。

### 本轮验证状态
- 本轮提交：`b57c65df07a14bfdaadc171ea7b2dd665cee59a3`（`src/main.tsx`）。
- GitHub Actions 查询时，最新已完成 workflow 仍对应前一提交 `f10ef66`；新提交的 CI 尚未在查询结果中出现，因此不能把旧 CI 结果当成本轮验证。
- 本轮尚未运行真实浏览器 smoke test，也未在用户本机启动 yuedu 或连接真实模型服务。
- 现有仓库没有 Playwright、Puppeteer、jsdom 或 happy-dom 依赖；本轮未为此引入大型浏览器依赖。

### 下一步
1. 确认 `b57c65d` 对应 CI 的 TypeScript、构建和 TwinTail fixtures 结果。
2. 增加可重复的浏览器 smoke test（优先评估轻量 mock harness，不先引入完整浏览器依赖）。
3. 增加请求诊断：记录 TwinTail API 是否可用、返回 `prepared/bypass/lrl-skip` 的类别及原因；不得记录 API key 或完整小说正文。
4. 对 OpenAI Chat Completions、Anthropic、Gemini Native 做真实浏览器请求验证；Responses API 保持当前安全旁路，直至实现经过 fixtures 验证的协议转换。
5. 再推进设置/预设 UI 与通用阅读模型请求链适配；当前实际接入点仍是云端插图提示词生成请求，不代表通用章节续写已接入。


### 第16节补充：CI 修正记录
- 首次 bootstrap 提交 `b57c65d` 的 CI 报告了 `appendChild(script)` 的 nullable 类型错误；随后一次中间修正仍未消除该错误。
- 最新代码提交 `465cbcbbefb7795fe238e31cf911d80ec0b3ebfc` 将脚本节点收窄为非空局部常量 `targetScript` 后再 append。
- 对应 GitHub Actions：
  - TwinTail embedded adapter checks：run `52592664647`，success。
  - Validate prompt security PR：run `52592664644`，success。
- 以上 CI 验证覆盖类型检查、构建及现有自动化测试；仍不等同真实浏览器或真实模型端到端联调。


## 17. 请求诊断与启动失败隔离（2026-12-30）

### 本轮完成
- 阅读器 React 根组件先渲染，TwinTail runtime 在后台异步加载；加载过程不再阻塞阅读。
- 脚本加载设置 10 秒超时；成功/失败时清理事件监听和计时器；失败恢复 embedded host adapter。
- 请求适配器通过 Host Adapter 的 `onDiagnostic` 回调报告有限诊断事件：
  - `prepared`
  - 原版返回的 `bypass` / `lrl-skip` 等 kind
  - `api-unavailable`
  - `invalid-result` / `invalid-prepared-body`
  - `prepare-error`
- 诊断字段只包含来源、结果类别、协议、模型名、调用来源和可选的短原因；不记录 API key、完整请求 body 或小说正文。
- 增加 client request fixture，验证 prepared 请求会发出 `prepared` 诊断，同时继续验证 host chat callback 在调用结束后恢复。

### 代码提交
- `b57c65d`：阅读器不再等待 TwinTail 启动。
- `465cbcbbefb7795fe238e31cf911d80ec0b3ebfc`：修正脚本节点空值收窄。
- `8e0d0c41fb68923dd725ba92646581140a0f3aee`：加入请求诊断事件。
- `6420ad25bf15a8b0ce55a3c80f4dbce58b31ed5b`：接入 console 诊断输出。
- `7f2919431358963952d443064a475a98515609b5`：增加诊断 fixture 断言。

### 最新 CI
- TwinTail embedded adapter checks：run `52592889393`，success。
- Validate prompt security PR：run `52592889409`，success。
- 两条 workflow 均针对提交 `7f291943`；此前中间提交出现的 TypeScript 错误已在 `465cbcbb` 修正，最新完整 CI 通过。

### 尚未完成
- 没有在真实浏览器中运行 smoke test；CI 不等于本地浏览器运行。
- 没有连接真实模型服务商进行端到端联调。
- 当前 `prepareTwinTailClientBody()` 实际调用仍位于云端插图提示词生成路径；通用章节续写模型请求链尚未接入。
- 下一步应补充浏览器 smoke harness，并确认真实运行时日志中能看到 `TwinTail runtime ready` 和 `prepared/bypass` 诊断，再验证 provider 传输。


---

## 18. 当前权威目标与移植范围（2026-12-30，优先级高于本文旧范围描述）

> 本节是当前项目目标的最新决策。若与第 1、4、5、6、11 节中“完整插件宿主 / 仅 BaiBai-Image / 正文接入阶段”等历史描述冲突，以本节为准。历史记录保留作审计轨迹，不代表当前待办。

### 18.1 当前目标

当前需要的是 **TwinTail 对绘画提示词生成任务的请求增强能力**，以柏宝绘（ST-BaiBai-Image）为首要适配对象。

不是移植 TwinTail 所有 UI、所有独立插件、记忆摘要、查询重写、三红/呼噜等无关模块；也不是只写一个固定的柏宝绘 prompt wrapper。

必须保留 TwinTail 原版与绘画任务有关的：
- 请求分类与任务 tier；
- 对应 tier 的策略解析和策略护栏；
- 共享请求变换能力（只保留绘画任务实际依赖的部分）；
- 请求上下文、模型/provider 识别和协议兼容；
- 绘画任务实际使用的输入整理、工具传输及结果协议；
- yuedu 自己的分镜解析、生图队列和生图 API。

正文请求改写与绘画请求是否共用同一底层处理路径，应以原版调用链为准：**共享的底层分类/策略/请求处理代码不能因暂时不做正文产品功能而删掉；但当前不单独建设完整正文请求增强产品路径，除非审计证明它是绘画路径的必要依赖，或用户之后明确扩大范围。** 不把正文策略错误套到柏宝绘请求。

### 18.2 TwinTail 原版对柏宝绘的实际分类（已从 v5.6.31 原始 JS 静态核对）

原版至少区分以下三个 tier，不能合并为一个“柏宝绘请求”：

| 原版 tier | 原版任务含义 | 原版处理语义 |
|---|---|---|
| `baibai_image_tag` | 自动 tag、漫画分镜、单槽提示词重写 | 进入绘画提示词策略；原版 tier guard 会限制 hybrid-image 输入模式 |
| `baibai_image_char` | 中文人物外貌批量转换为结构化 Danbooru 字段 JSON | 使用独立 tier 策略；关闭额外注入/引导/小语种转义，并限制复杂输入模式 |
| `baibai_image_workflow` | ComfyUI API 工作流动态参数/节点定位 | 原版注释明确为纯技术 JSON 任务，早期原样放行，不进入普通请求增强/工具传输路径 |

原版工具传输普通插件 tier 集合包含 `baibai_image_tag` 与 `baibai_image_char`，不包含 `baibai_image_workflow`。不得为了“统一接口”给 workflow 强行增加 tool transport。

原版请求分类还会先处理某些特殊插件识别，再检查正文 `type`；柏宝绘使用当前/指定酒馆预设模式时，原版通过其任务提示特征识别为 `baibai_image_tag`，不应仅因请求带有 `type: normal` 就将它误归类为正文。yuedu 不是 SillyTavern 主聊天，不得伪造正文 type 来改变原版语义。

原版外部插件策略提供“跟随正文 / 单独设置”等配置语义。当前移植只需要保留绘画任务真正使用的策略解析与必要配置能力，不需要复制整套 TwinTail 通用插件白名单管理 UI。

### 18.3 柏宝绘自身请求结构（社区源码已初步核对）

- Tag 主链在 `src/autoTag/runner.ts` 中通过 `buildAutoTagMessages()` 组装消息，然后按配置选择 `requestViaPreset()`、`requestCompletion()` 或 `requestViaMainApi()`。
- 独立模式由柏宝绘自身组装世界书、角色卡描述、人设、精选剧情上下文和目标正文；current/named preset 模式则交给 TavernHelper / SillyTavern 预设管线，避免重复注入这些上下文。
- 柏宝绘的副 API 思考强度、模型、输出格式及 preset 模式是其自身渠道配置；TwinTail 应处理实际送出的 provider 请求，不应把正文 API 参数覆盖到柏宝绘副 API。
- 当前优先审计 Tag 之外的角色外貌转换与 ComfyUI workflow 请求构造和调用点，明确它们实际是否由同一 runner/API client 发送，以及 yuedu 是否需要承接。

### 18.4 yuedu 当前代码状态（main，静态核对）

仓库 main 当时 HEAD：`3b9c19a432c220400a2a888dad79c764ec0220f4`。

已具备：
- 原版 TwinTail v5.6.31 embedded runtime、host shim 与显式 `prepareRequest()` 调用；不安装 TwinTail 全局 fetch 拦截。
- 云端绘画提示词请求会在 `queueManager.ts` 调用 `prepareTwinTailClientBody()`。
- 柏宝绘 Tag/分镜路径已在用户本机真实联调：TwinTail 诊断 `prepared`、tier `baibai_image_tag`、OpenAI-compatible Gemini 请求、B64 输入、`submit_story_output` 工具传输；模型返回多个分镜，yuedu 解包后成功调用 NAI 生成多张图。
- yuedu 保留 provider request builder、工具调用协议适配、分镜结果解析与图片队列。

尚未具备或未验证：
- `requestPipeline.ts` 目前只有通用 `illustration-prompt`、`character-extraction` 等粗粒度 task kind，没有完整映射 TwinTail 三个 BaiBai tier。
- `twintailIllustrationAdapter.ts` 当前主要用一个布尔识别器 `isTwinTailBaiBaiImageRequest()` 识别 Tag/分镜 prompt，并注入通用插图兼容消息；尚无独立的 Char / Workflow tier adapter。
- `twinTailToolTransport` 当前针对 Tag/分镜链路启用；不能据此认为 Char 已验证，更不能认为 Workflow 应启用工具传输。
- 柏宝绘人物外貌转换请求、ComfyUI workflow 请求在 yuedu 中均未完成真实联调。
- 正文请求增强不是当前第一交付目标；只有共享引擎依赖需要时才保留相关底层代码，不因此扩大到完整正文功能移植。

### 18.5 当前实施顺序

1. 继续从柏宝绘源码追踪 Tag / Char / Workflow 三类请求的真实构造函数、API 调用点、协议和返回解析；重点确认 Char 与 Workflow 是否会从柏宝绘 UI/流程实际触发。
2. 对照 TwinTail 原版分类器与 `resolvePolicyForRequest()`，建立“原版 tier → 原版策略 → provider 请求形状 → yuedu 适配点”的映射表。
3. 将 yuedu 任务识别从单一布尔值升级为明确的 BaiBai task kind/tier；保留原版识别条件优先级，避免普通正文/历史消息误判。
4. 先完成并测试 Tag 的回归，不破坏已成功的多分镜工具传输；再分别适配 Char；Workflow 按原版 passthrough 语义处理，不擅自注入工具或绘画提示词改写。
5. 盘点绘画 tier 共享的策略与宿主依赖，只实现其必要的 yuedu adapter；不移植无关插件页面、通用记忆/查询重写和宿主 UI。
6. 每个 tier 都提供正例、反例、协议 fixture；最后进行用户本地真实请求联调。
7. 每轮更新本文件的“当前状态”、证据和下一步；不要把静态审计或 mock fixture 说成真实 provider 联调。

### 18.6 边界与保护

- 保持原版请求分类与合法的任务策略语义，不把所有绘画请求都硬编码成 Tag。
- 保留绘画任务依赖的共享请求处理代码；不为减少工作量而提前删除依赖。
- 不把柏宝绘独立副 API 与正文模型混用。
- 不把 ComfyUI workflow 原版旁路任务强制改造成普通生图任务。
- 只移植上下文组织、请求协议兼容、格式与结构处理、合法创作辅助等能力；不实现规避或禁用模型服务商安全防护的功能。


## 19. 柏宝绘源码调用点核对补充（2026-12-30）

已直接检查社区仓库 `baibai-git/ST-BaiBai-Image` 的 `runner.ts`、`charAnchors.ts`、`comfyWorkflowAssistant.ts`、`prompt.ts`、`context.ts` 和 `api/client.ts`，补充修正第 18 节的实施优先级：

### Tag 主流程
- `src/autoTag/runner.ts` 先调用 `buildAutoTagMessages()`，再按模式调用 `requestViaPreset()`、副渠道 `requestCompletion()` 或 `requestViaMainApi()`。
- 独立模式下 `buildAutoTagMessages()` 自行装配激活世界书、角色卡 description/personality/scenario、用户 persona、精选剧情上下文、角色固定外貌库和目标正文。
- current/named preset 模式不重复装配独立模式的世界书/角色卡/persona，而是由 TavernHelper 预设请求管线处理；请求仍带有柏宝绘自己的任务提示和正文材料。
- 因此 yuedu 适配重点是保证实际发送的最终 provider messages/body 能进入 TwinTail 分类与策略流程；不要简单复制酒馆 API 或重复注入上下文。

### Char 人物外貌转换
- `src/autoTag/charAnchors.ts` 的 `generateCharTags()` 是角色管理页的手动一次性功能（“按柏宝书最新外貌生成”），并非自动 tag 主流程的必经步骤。
- 它把中文人物外貌描述组成 `CONVERT_SPEC` system prompt 和 user list，调用指定副渠道 `requestCompletion()`，否则调用 `requestViaMainApi()`；随后解析为固定字段 JSON。
- 自动 tag 主流程已改为在同一次 Tag 请求的 `changes` 字段中建档，不再调用独立转换请求。
- 所以 `baibai_image_char` 属于绘画辅助的可选人物库管理能力，优先级低于 Tag 主链；若 yuedu 当前没有对应的“人物外貌库批量转换”入口，不应为了 tier 名称而凭空创建无用 UI。

### Workflow ComfyUI 工作流助手
- `src/backends/comfyWorkflowAssistant.ts` 的 `configureWorkflowWithAi()` 负责 ComfyUI API workflow 动态输入定位；请求包含专门的 SYSTEM_PROMPT 和 workflowAnalysisPayload，调用副渠道 `requestCompletion()` 或 `requestViaMainApi()`，再解析 bindings 并替换 workflow 输入。
- TwinTail 原版将其识别为 `baibai_image_workflow`，并明确按纯技术 JSON 节点定位任务原样放行；它不是 Tag 提示词生成，也不应套用 Tag 的输入增强或 tool transport。
- 用户当前给出的生图配置是 NAI 4.5 Full，不是 ComfyUI。因此 Workflow 不是当前 NAI 绘画主链的必要功能；只在 yuedu 实际支持/使用 ComfyUI 工作流时再接入这一分类及原样放行语义。

### 对 yuedu 的优先级修正
1. 第一优先：Tag 自动提示词/多分镜主链（已联调成功，后续完善分类、策略和回归测试）。
2. 第二优先：Char 人物库转换（仅在 yuedu 有相应人物库功能/入口时接入；不是 Tag 自动生成的前置依赖）。
3. 暂缓：Workflow ComfyUI（用户当前 NAI 配置不需要；将来支持 ComfyUI 时按原版 bypass/passthrough 语义接入）。
4. 记忆摘要、查询重写、通用插件接管、三红/呼噜等不属于当前绘画提示词增强范围。

上述是源码静态调用链核对，不代表 yuedu 已实现 Char/Workflow，也不代表这些功能已在真实模型上联调。


## 20. BaiBai tier classifier 首轮适配（2026-12-30）

### 本轮代码变更
- `src/lib/twintailIllustrationAdapter.ts` 新增 `classifyTwinTailBaiBaiTask()`，显式返回 `baibai_image_tag` / `baibai_image_char` / `baibai_image_workflow` / `null)。
- Tag 分类保留当前已联调成功的识别条件，并补上原版分类器中“角色固定外貌库 + 目标正文”组合特征；Tag 优先级高于 Char / Workflow。
- Char 使用原版专属 system prompt 与 Danbooru 字段说明的强特征识别。
- Workflow 使用 ComfyUI workflow assistant 的 system prompt / user prompt 强特征识别。
- 旧 `isTwinTailBaiBaiImageRequest()` 保留为兼容包装，仅当 tier 为 `baibai_image_tag` 时返回 true。因此现有 `submit_story_output` 工具传输仍只用于 Tag/分镜，不会错误应用到 Char 或 Workflow。
- `scripts/test-twintail-client-request.ts` 新增 Tag / Char / Workflow / 普通文本的正反例，并断言只有 Tag 有分镜工具传输资格。
- `.github/workflows/prompt-security-validation.yml` 新增执行 `test:twintail-client-request` 的步骤。

### GitHub 提交
- `7131e9634c8a1a4a3f9e1ec948fede258e50ea4b`：原版 BaiBai tier classifier 映射。
- `68d90f2aa41d5f916b1826a0cea75819821e8245`：增加 tier fixtures。
- `c06f22bd02453da682432a41da7e0fb66aba0ef9`：将 fixture 纳入 main 验证 workflow。
- 当前验证 run `52679266679` 已完成并 success（commit `c06f22bd02453da682432a41da7e0fb66aba0ef9`）；TypeScript、核心测试、审计集成、prompt security、audit filter、reader adapter、TwinTail client request + BaiBai tier fixtures、production build 全部通过。

### 当前阶段结论
本轮只建立了明确的任务分类和回归保护，没有改变已验证的 Tag 请求处理/工具传输行为；Char / Workflow 目前只是分类能力，尚未新增独立产品调用入口或真实联调。下一步先等待 CI 结果，再根据失败修正；CI 通过后继续核对 Tag 的策略参数和请求上下文映射。


## 21. Tag tier 策略核对与适配加固（2026-12-30）

### 已核对的原版策略事实
- `prepareRequest()` 会直接对最终 provider request body 调用 `classifyBaiBaiBookRequest(body, targetUrl)`；yuedu 的 `requestMeta.taskKind='illustration-prompt'` 只是宿主元数据，不替代原版 tier 分类。实际 tier 来自最终 messages/body 的原版特征检测。
- yuedu 不传 SillyTavern 的 `body.type='normal'`，所以原版分类会按无 type 的插件请求分支识别柏宝绘；不得伪造 normal，否则可能触发原版“正文”早退分支。
- 原版 Tag 识别有两个阶段：预设模式（system/developer companion header、strict header、readonly story bundle）先识别；非正文请求 fallback 再按角色提示词或“角色固定外貌库 + 目标正文”识别。Tag 优先于 Char / Workflow。
- 原版模型分类会在 Tag tier 识别前识别 vector/rerank 和非 Max Qwen；非 Max Qwen / vector 类模型会按原版逻辑旁路。yuedu 在调用原版前构造的 `submit_story_output` 工具也必须遵循该资格限制，不能在这些模型上提前注入工具。
- 原版 Tag tier guard 为 `blockImg: true`：会阻止 hybrid-image 复杂图像输入模式；但与 Char 不同，Tag 不会被该 guard 强制关闭 B64/compact/额外注入等其它选项。Char tier 有更严格的独立 guard。
- 原版普通插件工具传输资格包含 `baibai_image_tag` 和 `baibai_image_char`，不包含 `baibai_image_workflow`；Workflow 保持纯技术任务原样放行。

### 本轮 yuedu 代码改动
- `classifyTwinTailBaiBaiTask()` 已按原版 Tag 优先级和主要签名修正：
  - system/developer 中 companion header 单独即可识别 Tag；
  - readonly story bundle 的三个特征必须在同一条消息内；
  - strict companion header 和 preset image execution bundle 使用原版组合条件；
  - 非正文 fallback 依次识别 Tag、Char、Workflow；
  - 移除宽泛的 `positive_prompt/char_captions` 作为 Tag 单独命中条件，避免普通讨论这些字段时误分类。
- `isTwinTailBaiBaiImageRequest(messages, model)` 增加原版 vector/rerank 与非 Max Qwen 资格过滤，且 `prepareTwinTailClientBody()` 和 reader hook 均传入真实模型名。
- 原有 Tag 工具传输开关仍只对 Tag 生效；不把 Char / Workflow 自动接入当前分镜工具协议。
- `twintailClientRequest.ts` 扩充安全的操作诊断字段：原版 tier、输入模式、工具输入搬运、工具载体注入、思考模式、模型档案、降级原因等，方便确认策略是否真实生效；不以 yuedu 侧代码新增服务商安全绕过行为。

### CI 状态
- classifier exact-signature fixtures 修复后，run `52680735266`（commit `975194d37ca0f6ec319c2d64b3096bd82074fed2`）通过。
- model-family gate 与诊断字段的后续提交已推送；run `52680930828`（commit `6e1333487dec97e94d80f50d5efc47488625365e`）已 success。随后新增 Tag-only compatibility hook 隔离测试，commit `f37af3a309f7626d6129d1e2fa98e41f21d0ab09`，run `52681072061` 已 success。


## 22. 嵌入运行时默认设置与 yuedu 存储（2026-12-30）

- yuedu 在 `src/main.tsx` 安装 TwinTail host 时，将原版 storage key 映射到浏览器 localStorage 的 `yuedu:twintail:<key>` 命名空间；原版 `loadSettings()` 会读取该命名空间中的已有设置，若没有则按 v5.6.31 factory defaults 初始化并规范化。
- 当前没有移植 TwinTail 设置 UI，因此新安装 yuedu 的 TwinTail 运行时使用原版默认配置；不能声称用户可在 yuedu 界面调整 TwinTail 插件页的全部选项。
- 原版默认中与当前绘画请求链相关的非 UI 事实：`externalPluginEnabled=true`、`externalPluginPolicyMode=custom`、`pluginInputMode=b64`、`pluginToolTransport=on`、`pluginToolInputTransport=on`、`pluginToolForceCall=off`、`pluginNativeThinkingMode=forbid`。实际请求仍以 runtime summary 的 effective policy 字段为准，因为已有持久化配置可能覆盖 factory defaults。
- yuedu 的 `twinTailToolTransportEnabled` 是额外的分镜 carrier 开关，和 TwinTail 的 `pluginToolTransport` 是两个不同层次：前者决定 yuedu 是否预先提供 `submit_story_output`，后者决定原版 TwinTail 是否执行其插件工具传输策略。两者不能混为一个开关。


### 22.1 后续验证补充
- Tag-only compatibility hook 隔离测试覆盖 Tag 注入、Char 不注入、Workflow 不注入；run `52681072061` success。
- 模型资格过滤和策略诊断代码 run `52680930828` success。
- 当前最新提交 `0e371818164646e95e68116a5aae2df1007ab187` 只更新本 handoff 的默认设置说明；对应 Actions run `52681166346` 已排队，代码验证已由前述成功 run 覆盖。

## 23. 柏宝绘上下文链与模型资格边界复核（2026-12-30）

### 上下文静态核对
- 柏宝绘独立模式 `buildAutoTagMessages()` 会自行组装：柏宝书记忆、角色固定外貌库、任务备注、精选前文、目标正文；并异步读取世界书、角色卡描述与用户 persona，分别作为 system 消息加入。
- current/named preset 模式不重复注入独立模式的世界书/角色卡/persona，而是通过 TavernHelper / SillyTavern 预设 prompt pipeline 生成最终 messages；柏宝绘再把只读剧情素材与任务 schema 放入预设 chatHistory 槽位，保留预设原有前后段落。
- yuedu 的 TwinTail client adapter 在最终 provider body 构造前保留 messages，并将同一份消息映射给原版 TwinTail 的 chat context；没有发现独立组装模式的上述上下文被 adapter 主动删减。
- `submit_story_output` 仅承载完整原始 JSON 字符串；服务端只解包 `response`，再交给原有分镜 parser。分镜帧的未知字段保留在 `raw`，`changes` 也单独保留，后续队列只映射生图所需字段，不会把原始 envelope 改写成单图协议。

### 本轮发现并修复
- 发现服务端分镜工具资格判断此前未传入实际模型名，导致非 Max Qwen 即使应按 TwinTail 原版规则旁路，也可能仅因 Tag prompt 特征而被服务端额外添加 `submit_story_output`。
- `src/lib/queueManager.ts` 现在在发送 `twinTailStoryboardRequest` 时传入 `cloudConfig.model`。
- `server.ts` 的兜底分类也传入 `logModel`，让客户端与服务端统一执行 vector/rerank 与非 Max Qwen 资格过滤。
- 现有 `scripts/test-twintail-client-request.ts` 已覆盖 Gemini 4h / Qwen Max 允许、Qwen Plus / embedding 模型旁路；后续 CI 用于确认这两个服务端边界修复没有回归。

### 本轮提交
- `48aaa1bff8bc364e1a167908aa789f20450f56ad`：queue request 的 Tag 资格判断传入模型名。
- `379797b06757cd688ec252b8e42ce397c89e121d`：server fallback 的 Tag 资格判断传入模型名。
- Actions runs `52683921361` 与 `52683928369` 已创建，提交时处于 queued；最终结果需后续确认。

### 当前判断与下一步
- 已静态确认独立模式上下文组装和命名预设上下文交接路径；尚未对所有预设、不同 provider 协议逐一做真实模型联调。
- 下一步优先补齐 OpenAI-compatible Gemini 工具调用 envelope 与 `images/pages + changes` 的端到端 fixture，重点检查 Responses / Gemini 原生协议和工具调用混合返回，不扩大到 Char / Workflow UI。

### 23.1 分镜回包回归 fixture
- `scripts/test-twintail-client-request.ts` 新增完整 NAI 4.5 风格 `images[]` fixture：验证 Base tag、角色 `characters[]` 独立 tag、negative、size、扩展字段和 `changes` 在分镜 parser 中的保留。
- 同一测试覆盖 OpenAI `tool_calls`、Gemini `functionCall`、Responses `function_call`、Anthropic `tool_use` 四种工具回包 envelope，确认均能解包为原始柏宝绘 JSON。
- 测试还将角色 `characters[]` 交给 yuedu 通用 prompt parser，确认能映射为生图队列的 `charCaptions` 槽位；这对 NAI 4.5 原生多角色提示词尤其重要。
- commit `9cbf32395ad7db4487e89a56a0c7aa51572d3eca` 的 Actions run `52684129350` 已 success：TypeScript、核心测试、集成测试、prompt security、audit filter、reader adapter、TwinTail/BaiBai fixtures、production build 全部通过。


## 24. 分镜任务资格与 Gemini OpenAI-compatible 请求回归（2026-12-30）

- 复查发现：`queueManager` 在本地模型分支与云端预设分支设置 `twinTailStoryboardEnabled` 时，原先只按消息特征判断，没有把当前模型名传给 `isTwinTailBaiBaiImageRequest()`。因此非 Max Qwen 等应旁路的模型，仍可能被 yuedu 队列按 TwinTail 分镜契约处理。
- 已修复 `src/lib/queueManager.ts` 两处：本地分支传 `localAiSettings.model`，云端分支传 `cloudConfig.model`。这样分镜资格、客户端工具注入、服务端回包解包都使用相同模型 gate。
- commit `2480985c492f23211b0cbb3a5c7f9fa2e4f70882`：修复本地/云端分镜队列资格判断；Actions run `52684457764` success。
- commit `4841bb12af989540e2ceedac4a7cecbb863a06c2`：增加 Gemini 4h OpenAI-compatible body fixture，检查 `model`、`temperature`、`max_tokens`、`reasoning_effort`、`stream`、`tool_choice` 和 `submit_story_output` 工具定义；同时确认启用工具传输时不再同时发送 JSON response_format，并验证 Qwen Plus 不注入分镜工具。对应 Actions run `52684495761` 正在运行，结果待确认。
- 当前 OpenAI-compatible Gemini 路径的静态协议检查显示：它按 OpenAI Chat Completions envelope 构造请求，模型名仍保留 `gemini-4-hydrogen`；TwinTail 处理后的 body 会保留原始 provider 参数，并在必要时恢复 carrier tool。尚未以用户实际 Gemini 服务商端点完成新一轮现场联调。
- 下一步：等待第二组 CI 完成；随后继续检查 Responses/Gemini/Anthropic 原生协议下 TwinTail 改写后的工具配置合并和思考参数，不把 OpenAI-compatible Gemini 与 Gemini 原生协议混为一谈。

- Gemini OpenAI-compatible body fixture 的 Actions run `52684495761` 已完成并 success；TypeScript、核心/集成测试、prompt security、reader adapter、TwinTail/BaiBai fixture 和 production build 全部通过。

### 24.1 Gemini 4 OpenAI-compatible 原生参数策略核对
- 原版 TwinTail `vendor/twintail/source/part-01.txt` 的 `pluginNativeThinkingMode` factory default 为 `forbid`，`pluginToolTransport` 默认 `on`；这与正文 `nativeThinkingMode` 是不同设置域。
- 原版 `vendor/twintail/source/part-03.txt` 对 Gemini family 的 OpenAI-compatible `messages` 请求，在非 `keepExisting` 思考策略下会清除 `reasoning_effort`；对 Gemini 4 modern 还会移除 `temperature` / `top_p`，并对 Story tier 设置较高的 `max_tokens` 下限。这些是 TwinTail 自身策略行为，不应由 yuedu 适配器擅自恢复。
- 因此 Gemini 4 fixture 已调整为模拟 TwinTail 处理后的合法输出：确认原始 `temperature` / `reasoning_effort` 先进入 TwinTail，随后 TwinTail 可按其默认 plugin policy 清除；yuedu 后处理只恢复缺失的工具定义，不重新注入这些参数。
- 此策略 fixture commit `02b7f3037a11f698bfa07fbf9aeadda2e66e043a` 的 CI 尚待确认。注意该 fixture 是 adapter contract test，不等同于在真实嵌入 runtime 中再次运行 TwinTail 原始 `prepareRequest()`。

- Gemini 4 policy fixture 的首次提交因测试 mock 的窄类型推断失败（`preparedBody` 被推断为仅含 `twinTailFixture`），已在 `29b33a064a304d0e890912ac46081ed7fabda593` 显式标注 `Record<string, unknown>` 修复。Actions run `52684854452` 最终 success，TypeScript、全部测试与 production build 通过。

## 25. 原生协议工具恢复与 TwinTail tier 分类边界（2026-12-30）

- 修复 Anthropic 工具恢复格式：TwinTail 返回体若移除了 carrier tool，yuedu 补回时现在会将 OpenAI `type:function` / `function.parameters` 转为 Anthropic `name` / `description` / `input_schema`，避免把 OpenAI schema 混入 Anthropic tools。
- 新增 fixture：模拟 TwinTail 删除 Anthropic tools，断言 yuedu 恢复 `submit_story_output` 后不含 `type` / `function` 包装，且具有 `input_schema`。commit `3f7c161a82aa8254460a4a0a37785fca343604dc` 为实现，`68cfc9dc0d50e17e9fa809537e9dfefb2ddd9d74` 为测试；Actions run `52685134001` success。
- 继续审计 TwinTail 原始 `classifyBaiBaiBookRequest()`：它在没有 `messages` 的情况下只对 Google 原生 `contents` 识别特定记忆回填任务，并不识别柏宝绘 Tag tier；Responses API 的 `input` 也不进入其 Tag classifier。当前 yuedu 直接把 Responses `input` 或 Gemini `contents` 交给原版 `prepareRequest()`，所以不能据现有 OpenAI-compatible Gemini 的成功结果推断这两种原生协议也已执行 Tag tier。
- 当前可确认：OpenAI-compatible Gemini（Chat Completions `messages`）具备 Tag 分类和已验证工具 carrier；Anthropic `messages` 可分类且工具恢复格式已修复；Responses `input` 与 Gemini 原生 `contents` 的 Tag tier 识别仍是未支持/未验证边界。
- 后续工作应设计独立的 TwinTail 分类/改写桥接层，把协议原生请求映射为插件可识别的 messages 视图，再把插件处理结果无损映射回目标协议；不能简单在 Gemini 原生 body 同时塞入 `messages` 和 `contents`，因为原版会先后运行两条处理分支，OpenAI messages 分支还会删除 `generationConfig`。需先做可逆转换与 fixture，再实现。

## 26. Responses / Gemini 原生工具 schema 恢复（2026-12-30）

- `twintailClientRequest.ts` 在 TwinTail 返回后不再盲目保留混杂协议工具定义。按目标协议过滤无效/异构工具条目，再从 provider 原始请求恢复缺失的 storyboard carrier：
  - Responses：`{ type: 'function', name, description, parameters }`。
  - Gemini 原生：`{ functionDeclarations: [...] }`，并在缺失时补 `toolConfig.functionCallingConfig.mode=AUTO`。
  - Anthropic：`{ name, description, input_schema }`。
  - OpenAI Chat Completions：保留 `{ type: 'function', function: {...} }`。
- 新增回归 fixture：模拟 TwinTail 分别移除 Anthropic、Responses、Gemini 原生工具定义，验证恢复后的 schema 各自符合协议，且 Gemini 不会混入 OpenAI wrapper。
- 代码提交：`13f857a628132db1592743b0f9327a84cf282066`；测试提交：`242fd84ed2f51f58bb168008bdfb0caa2000c571`。测试提交的 Actions 结果待查询。
- 该修复只验证 provider tool schema 恢复，不代表 Responses `input` 或 Gemini 原生 `contents` 已能被 TwinTail 原版分类为 `baibai_image_tag`；原生协议的 Tag 分类/可逆消息桥接仍是后续独立工作。

## 27. 原生 Responses / Gemini 请求桥接（2026-12-30）

### Responses API
- 原版 TwinTail 的主分类/改写入口要求 body.messages，Responses API 使用 input，此前会被 messages-array-unavailable 旁路，不能识别柏宝绘 Tag。
- providerProtocols.ts 新增共享 responsesInputFromMessages()，用于将 provider-neutral messages 序列化为 Responses API 的 input 项，包含普通消息、function_call 与 function_call_output。
- twintailClientRequest.ts 现在只在调用 TwinTail 时临时附加 messages 视图；TwinTail 处理后把变更后的 messages 序列化回 input，并删除临时 messages，不向 Responses 服务商发送非标准字段。
- 新增 bridge fixture：模拟 TwinTail 改写消息与移除 carrier，验证变更回写到 Responses input、工具定义恢复、临时字段不泄漏。
- CI run 52686611125 success（TypeScript、请求适配测试及 production build 全部通过）。
- 相关提交：cb80dd407d60039a0130833bd14f15670fdc76d4、1e818a3407d1cdfbcb1e3a92864a10a7794df8f3、ce13db205286541a67844ffcdd85e77547a17a5e、49caaa0f2e18415ca35df3d8540c0901c5a7455f。

### Gemini 原生 contents
- 原版 prepareRequest() 会根据 contents 进入 Google 原生处理分支，但原版 Tag classifier 只从 messages 识别柏宝绘请求；直接把完整 messages 与 contents 并列传入，又会让原版误走 OpenAI-compatible 分支。
- 采用最小桥接标记：仅当 yuedu 已识别为符合模型资格的柏宝绘 Tag 请求时，临时附加一条仅含原版 companion metadata header 的 classifier message，并设置内部标记 __yueduGoogleNativeBridge。
- vendored TwinTail 的 isGoogleNative 判断增加了这个内部标记分支，使原版仍进入 Google 原生 contents 处理路径，同时 classifier 能看到 Tag marker；provider body 返回前移除临时 messages 和内部标记，原生 contents / generationConfig 保持原样。
- assembly integrity check 已要求该兼容分支存在，避免后续重新组装时意外丢失。
- 测试覆盖临时 marker、contents 保留、generationConfig 保留、工具定义恢复及临时字段清理。此为 adapter/mock contract 与构建完整性验证，尚不等于真实 Gemini 原生 endpoint 联调或运行时 TwinTail 分类日志验证。
- 相关提交：9eea658ea5bc18198266dd8ae5bef7a1ab778dbe、fc5fe6aac39709e2e4673d70247ce3578368a27b、90b7b3398238e38867d9b3903ef9180d9e4faa23、99791620516a05ed69a796b549387594e18d8120。对应 CI run 52686747015 已 success（TypeScript、全部测试、嵌入脚本组装与 production build 通过）。

### 当前边界
- 原生思维链不是适配目标；保留 TwinTail 原版默认的 pluginNativeThinkingMode=forbid，不额外开发隐藏思维链传递。
- Responses 与 Gemini 原生现在已有桥接实现和 fixture，但仍需要真实 provider endpoint 验证。
- Gemini 原生桥接刻意只提供分类标记，不复制整段原生 contents 到 messages，避免重复计入 token 和误触发 OpenAI-compatible 请求分支。


### 27.1 Responses / Gemini 原生协议补充审计与修复
- Responses 桥接新增 Gemini Story token 策略映射：TwinTail 若按原版规则设置 max_tokens，适配器会映射到 Responses 的 max_output_tokens 并删除 max_tokens，避免原生 Responses 请求忽略 token 下限或携带 OpenAI 专用字段。
- TwinTail 返回的 OpenAI-style helper tools 不再一律丢弃：Responses 转为 type:function/name/parameters；Gemini 原生转为 functionDeclarations；再与 yuedu carrier 合并，避免原版辅助工具能力因协议过滤而丢失。
- Gemini 原生 bridge 标记还同步应用到 TwinTail 的 transformOutgoingRequestBody() 与插件白名单协议识别，确保不仅 prepareRequest() 识别 Google native，后续真正改写 contents 时也仍走原生分支。
- 最新相关提交：ad05946a4440b7857e92b611d6fb5013cb9aa97f、adc72861d6d7d1396e2983223f27668cf3334500、954d04b9f936d2141cc906550a674dc43568ee81、41afb56b22ec560905557e6a813353bf33414860、94cfa048b4f7c179d0fd04cf9cb3009023c073e5、dbe262eee9eef7505d158dcc3584ff949bd28d09、867aa8ced499ba4ce5dd50cb69a74bf7924ba923。
- CI run 52687388360 success，覆盖上述工具格式、token 映射、Gemini 原生 bridge、TwinTail 嵌入源码组装与 production build。
- 注意：测试仍是 mock/adapter contract + vendored source assembly integrity；尚未由真实 Gemini 原生或 Responses 服务商端点完成现场联调。


## 28. 原生协议 system/input 桥接补充（2026-12-30）

### Responses 输入去重
- Responses 桥接调用 TwinTail 时只保留临时 messages 视图，删除原始 input；TwinTail 处理结束后再由 messages 重建原生 input。
- 原因：同时保留 input 与 messages 会使 TwinTail 的 token 估算重复统计同一份上下文，也可能让后续处理看到两份请求正文。
- fixture 已断言 TwinTail 收到的临时请求只有 messages、没有重复 input，处理后的内容仍回写 Responses input。
- 相关提交：3bbc439ad8180be9624a94e5d028e2d90d3d66ed、3fb1c668005ad5e8799fe3a6380a1e36a19bb7c5、2ca064f585a83ca4abf8d03e8bdec86d26266b71。

### Anthropic system 桥接
- 发现 Anthropic provider builder 会将 system/developer 消息合并到顶层 system 字段，而 TwinTail 的柏宝绘 Tag classifier 主要读取 messages；仅恢复工具 schema 并不能保证原版识别 Tag tier。
- 对本地已识别且通过模型资格 gate 的 Tag 请求，适配器临时将 Anthropic system 内容移动到一条带专用 name 标记的 system message，并在开头提供原版 companion metadata header；TwinTail 因而能识别 Tag 并对 system 内容与普通 messages 执行原版处理。
- TwinTail 返回后，适配器按专用 name 找回该临时消息，把处理后的内容还原到 Anthropic 顶层 system，并移除临时消息；不会把非法 system role message 发给 Anthropic 服务商。
- fixture 验证 system 字段临时移除、桥接消息被识别、reader compatibility instructions 保留、TwinTail 对 system 的改写回写、临时消息不泄漏。
- 相关提交：20249a8b9529c9b9da87cac7b09af2dd2a5254ed、73fb809f93b5a42ad0c4404067fdabc57139c043、5b5c28186d0cb3d3a236d2f2b8f7ecd05efa7cc5、644984fa9a5377d99ace6b4f6bb03da91e1570a2、e17457057dc585dd9633d5865e09b32cc190f7e4。
- Actions run 52688456106 success（lint、测试、嵌入源码组装与 production build 通过）。

### 当前原生协议边界
- Responses、Anthropic 已有 messages 桥接；Gemini 原生保留 contents/generationConfig 并使用分类 marker。
- Gemini 原生路径沿用 TwinTail 原版 Google-native 分支；该原版分支不会执行其 OpenAI messages 路径的插件 helper-tool transport 决策。yuedu 自己的 submit_story_output 分镜 carrier 仍按 Gemini functionDeclarations 提供，但不能把这视为 TwinTail 原生 helper-tool transport 已支持。
- 原生思维链不是目标；继续保留 TwinTail 默认 pluginNativeThinkingMode=forbid。
- 上述新桥接仍是 adapter/mock contract 与源码组装/CI 验证，尚未替代用户实际 provider endpoint 联调。


### 28.1 Anthropic 原生消息双向序列化补充
- 进一步审计发现，不能把内部 PipelineMessage 数组直接放入 Anthropic 请求的 messages：那会把 system/developer 角色、OpenAI image_url 块和 OpenAI tool_calls 原样泄漏到 Anthropic endpoint。
- providerProtocols.ts 抽出并导出 anthropicSystemFromPipeline() 与 anthropicMessagesFromPipeline()；普通 provider builder 和 TwinTail 桥接后的回写共用同一序列化逻辑。
- Anthropic 桥接现在只把非 system/developer 对话消息作为临时 messages，并把合并后的 system 内容放入专用临时 system message；TwinTail 处理后，system/developer 改写回到顶层 system，user/assistant/tool 消息重新序列化为 Anthropic 原生消息。
- 回写支持 Anthropic 原生 text block、base64 image block、assistant tool_use、tool_result；临时 bridge message 与内部 name 标记不会发送给 provider。
- fixture 覆盖 system/header 与 reader instructions 保留、TwinTail 对 system 改写回写、用户消息原生 text block、图片 base64 block、tool_use 与 tool_result。
- 相关提交：66f2cf8b67577b394315d53bea1075f3950c2604、f542e15edb8944d7cfcbc3b4225fd228ba8261c3、320d4f164205e6bb0f2861d228ca5b9d76db0de7。
- Actions run 52688899528 success（TypeScript、全部测试、TwinTail 嵌入源码组装与 production build 通过）。


## 29. Gemini 原生双分支冲突修复（2026-12-30）

- 审计 vendor/twintail/source/part-03.txt 发现：Gemini 原生 bridge 为让 TwinTail 分类器读取 Tag marker，会临时附加 messages；但原版 prepareRequest() 同时存在 Google-native contents 分支与 OpenAI-compatible messages 分支。
- 原版此前只用 isGoogleNative 判断 native transform 分支；即使 isGoogleNative=true，只要 messages 非空，仍会继续执行 messages 分支并删除 generationConfig，还可能附加 OpenAI 专用 max_tokens 策略。这会污染原生 Gemini 请求。
- 修复：在 TwinTail prepareRequest() 的 messages 分支增加 bodyObj.__yueduGoogleNativeBridge !== true 条件。带 yuedu Gemini bridge 标记时，只执行 Google-native contents 分支；classifier marker 仍可参与 tier 分类，但不触发第二套 OpenAI messages 改写。
- scripts/assemble-twintail-embedded.mjs 增加源码完整性断言，防止后续组装时丢失该分支隔离条件。
- 请求 fixture 增加 Gemini 原生 generationConfig.maxOutputTokens 与 temperature 在 bridge 输入/输出中保留的断言。注意 fixture/mock 本身不执行完整原版 prepareRequest；真正保障双分支隔离的是 vendored source guard + assembly integrity check。
- 相关提交：c6a050156ebe548bae0aff11f25bc93b96fddee7、77247b0c697cd6b7b987fd8d6061a626f7d473bc、a386e00821255ee9d2aba3f54b64d0d4d1503436。
- Actions run 52689269078 success（TypeScript、测试、TwinTail 源码组装及 production build）。
- 原生思维链仍不属于目标；本次修复只保证 Gemini 原生请求不会被误送进 OpenAI-compatible 改写分支。


## 30. Provider 多轮工具调用往返补充（2026-12-30）

- 审计上一轮发现 Gemini 原生响应的 `thoughtSignature` 位于 `candidate.content.parts[]` 的 Part 层，而非 `functionCall` 内部；旧提取逻辑只复制 functionCall，导致签名丢失。
- `requestPipeline.ts` 现在从 Gemini Part 层提取并保留 `thoughtSignature`；`providerProtocols.ts` 在下一轮请求中将其放回 Gemini 原生 Part 层，避免把它错误放进 functionCall 对象。
- Gemini 连续多个 tool/function 结果现在合并为同一个 user turn，并按各自工具名生成多个 `functionResponse` part；Gemini 原生协议按函数名关联响应，不依赖 OpenAI 风格 call ID。
- Gemini assistant 只有工具调用、没有文本时，不再发送空 text part。
- 新增 `test:request-pipeline` fixture：覆盖 Gemini 多工具 functionResponse 分组、thoughtSignature 往返，Responses function_call_output 的 call_id 对应，以及 Anthropic tool_result 的 tool_use_id 对应。
- 已把该测试加入 `.github/workflows/prompt-security-validation.yml`，确保后续 CI 会实际执行；此前的 CI run 52690863384 在该 workflow 步骤加入前已完成，因此不能算作这组新 fixture 的通过结果。
- 当前实现提交：`72516d045e147316119c2ba01d926522834ffd9f`、`1e88235d71cc3d7136eaac5a661ad4c9fabf423e`、`3c8746c1dad328a3ad99d502b563ff7db7762167`、`31f57bc612332a21244e7f8843cb088151a1e90b`、`6ac3bc51335a3eed6b4ea766b68ec919f500a5c5`、`209c871ac5756fb375647e401629e005f5583358`；CI fixture 步骤加入提交 `9cf798743eb36f1aedc6ff589a69a20f3a37ee25`。
- 真实 Gemini / Responses / Anthropic 服务商端点联调仍未完成；这些是协议适配与回归 fixture，不等同于真实服务端验证。

- 补充修复：Anthropic 多个连续 tool/function 结果会合并到同一条 user message 的多个 `tool_result` blocks，避免生成连续分离的 user tool-result 消息；对应 fixture 断言多个 `tool_use_id` 都保留。该项在 run 52691027998 完成后追加，需由后续 CI 再验证。

- 再补充 Anthropic 元数据往返：assistant `tool_use` 的 `cache_control` block metadata 在转为下一轮原生 Anthropic messages 时一并保留，并加入回归断言。


## 31. Provider 多轮工具消息经服务端校验的元数据保留（2026-12-30）

- 继续审计真实后端链路发现：即使 `requestPipeline.ts` 保留 Gemini `thoughtSignature` 与 Anthropic `cache_control`，`server.ts` 的 `safeMessages` 仍会在入站消息校验时重建 tool_calls，只保留 id/name/arguments，导致多轮历史重新进入服务端时元数据再次丢失。
- 新增 `sanitizeProviderToolCalls()`，采用白名单方式保留必要的 provider 元数据：Gemini `thoughtSignature` / `thought_signature` / `signature` / `extra_content.google.thought_signature`，Anthropic `cache_control.type`，以及已知 provider 标记；不透传未知字段。
- `server.ts` 的安全消息校验改为使用该 sanitizer；原有工具调用数量、ID、名称、参数长度限制仍保留。
- `test:request-pipeline` 新增入站消息清洗测试，验证 Gemini thought signature 和 Anthropic cache_control 跨服务端校验保留，并验证未知 provider metadata 被丢弃。
- 最新代码提交：`ca3674ef7a0682fcc65d6e4dde05c73110af122e`、`069a93c5340a9b608046dab8073e33d39f58e56a`、`651efb54a166971e7c4d9dabfd77b98776e6f184`。
- CI run `52691803167`：TypeScript、核心/审计/安全/reader/provider 多轮工具测试、TwinTail 适配测试和生产构建均已成功；当时仅剩 Actions 收尾步骤，最终状态待确认。
- 真实多轮 provider endpoint 联调仍未完成；当前为服务端消息清洗与协议往返 fixture 验证。


## 32. TwinTail 请求增强 / “破限”相关策略的实际执行审计（2026-12-30）

本节基于当前 main 的 vendored TwinTail v5.6.31 源码、yuedu client adapter 和原版 factory defaults 静态追踪。这里的“已执行”指代码调用链具备执行条件，不代表每个策略都已通过真实 provider 端点逐项实测。

### 32.1 Tag tier 的默认有效策略

在无既有 yuedu 持久化覆盖、且请求被识别为 `baibai_image_tag` 的前提下：

- `externalPluginEnabled=true`、`externalPluginPolicyMode=custom`：原版插件策略启用，插件请求走独立策略解析。
- `externalPluginRoutingLevel=clean`：请求路由/消息结构清理策略默认启用。
- `externalPluginJailbreak=on`：原版内部名为 jailbreak 的开关默认启用；在请求变换中对应 `cleanJailbreak=true`，并令 `applyMask=true`。源码实际可见的相关动作包括 `sanitizeForArgonClassifiers`、历史/消息结构清理，以及 `maskNSFWTokensSafe` 对文本做安全规范化/掩码。它不是已证实的模型服务商安全限制绕过能力；不得把该名称宣传成可突破服务商策略的功能。
- `pluginInputMode=b64`：默认输入处理模式为 b64；Tag tier guard 仅设置 `blockImg`，会阻止 hybrid-image 复杂图片模式，但不会把默认 b64 自动降级。
- `pluginLrlEnabled=follow`：跟随正文；正文默认 `inputLrlEnabled=false`，因此默认关闭 LRL。
- `pluginExtraInjection=off`、`pluginEncourageGuide=off`：默认不启用这两项额外提示注入。
- `pluginToolTransport=on`、`pluginToolInputTransport=on`：原版策略默认希望启用工具传输和输入搬运；是否实际生效仍受 tier、provider、模型、工具资格与安全决策约束。
- `pluginToolForceCall=off`：默认不强制调用工具。
- `pluginNativeThinkingMode=forbid`：插件原生思考策略默认禁止；yuedu 不增加隐藏思维链处理。
- `pluginThinkingLevel=medium`：默认插件思考等级为 medium；它不等于开启原生思维链。

### 32.2 已有适配和执行证据

- yuedu client adapter 显式调用原版 `prepareRequest()`，并把原版 summary 中的 `requestTier`、`inputMode`、`outputMode`、`nativeThinkingModeApplied`、`toolInputTransport`、`toolPlusArmorInjected`、`transportBypassReason`、模型 profile、预设和 token 估算等诊断字段记录下来。
- 已有用户真实运行日志确认 Gemini OpenAI-compatible 请求执行了原版 `prepareRequest()`，识别为 `baibai_image_tag`，随后成功调用 yuedu 的分镜 carrier 并生成图片。
- 当前自动化测试覆盖分类、协议桥接、工具定义恢复、多轮工具元数据保留及服务端校验；它们不等于每种策略的逐项真实端点验证。

### 32.3 不应误报为已移植的功能

- `cleanJailbreak/applyMask` 的原版代码行为不能等同于“绕过服务商安全机制”；不新增或强化此类绕过能力。
- 原版 `extraInjection`、`encourageGuide` 默认关闭，且不是当前已验证的破限功能。
- 原版其他专项模式（TRANS-AM、Hulu）、正文专用功能、流式抗截断/JSON shell 等，不因共享源码被嵌入就自动代表已在 yuedu 阅读请求链启用。当前未建立这些正文/专项模式的完整产品调用链。
- 原版插件完整设置 UI、快捷预设 UI、设置项编辑与迁移体验尚未移植；已有 localStorage 设置可能覆盖 factory defaults，因此运行时诊断 summary 才是某次请求有效策略的依据。

### 32.4 后续核验顺序

1. 用无敏感 fixture 对 Tag tier 的实际 summary 做策略快照测试，锁定默认有效值及 tier guard。
2. 对输入编码、消息路由清理、工具传输、模型思考参数分别补充可观察的回归断言。
3. 逐项检查 Char tier 的原版策略是否在 yuedu 的各协议桥接中保真；Workflow 继续遵循原版旁路语义。
4. 只有在有真实请求诊断与 provider 回包证据时，才把某项列为真实联调通过。


## 33. TwinTail 原版 externalPluginJailbreak 设置入口（2026-12-30）

- yuedu「设置 → 双马尾接入」新增「原版破甲策略接口」选择器，选项为 `follow` / `on` / `off`。
- 选择器直接调用嵌入运行时公开的原版 `setPluginJailbreak(value)`，读取当前值通过 `getSettings().externalPluginJailbreak`，由 TwinTail 原生设置管理器持久化；没有自行改写 vendor 默认值，也没有另外实现一套近似策略。
- 此设置是外部插件策略域 `externalPluginJailbreak`，不要与正文域 `jailbreakEnabled` 混淆。
- UI 文案说明该设置控制原版请求清理/规范化策略，不承诺突破模型服务商安全规则。
- 代码提交：`a35d6f54a8b54a34d9313518b33bf4e9bf298ceb`。
- GitHub Actions run `52694039748` 创建后处于 queued / in_progress；需在后续确认结论。当前仅完成设置入口接入，尚未完成浏览器交互实测。


## 34. TwinTail 原版插件总开关与功能选择（2026-12-30）

- 设置页新增 TwinTail 原版核心总开关，直接调用原版公开的 `setPluginEnabled(enabled)`，读取 `getSettings().pluginEnabled`。默认值按原版 factory default `true` 显示。另设独立的「对正文外插件生效」开关，调用 `setExternalPluginEnabled(enabled)`，对应 `externalPluginEnabled`，默认同样为 `true`。
- 原版核心总开关 `pluginEnabled` 或外部插件开关 `externalPluginEnabled` 任一关闭时，yuedu 的 TwinTail 请求适配均旁路；其中：
  - yuedu reader hook 不再添加柏宝绘 Tag 专用兼容提示；
  - 不再注入 yuedu 的 `submit_story_output` carrier tool；
  - `prepareTwinTailClientBody` 返回正常 provider request body，并记录 `external-plugin-disabled`，不调用原版 `prepareRequest()`；
  - 柏宝绘分镜专用识别/提示与队列分镜处理不启用。
- 对应开关重新打开时只恢复原版请求处理资格；不会重置其他原版策略值。两个开关分别保留原版语义：`pluginEnabled` 是 TwinTail 核心总开关，`externalPluginEnabled` 是外部插件处理开关。
- 设置页新增原版功能/策略入口，直接通过 TwinTail 原生 setter 修改并通过 `getSettings()` 回读：
  - 插件策略模式、请求路由、破甲、输入编码；
  - 小语种转义及目标语言/强度/范围；
  - 原版工具传输、工具输入传输、强制工具调用、非向量工具传输；
  - 额外注入、引导策略、原生思考策略、思考等级、reasoning effort 限制、冲突清理、会话编号；
  - 输入转义世界书/聊天记录范围与强度；
  - 原版 externalPluginOnly / whitelistOnly 开关。
- 原版 v5.6.31 的 `setPluginLrlEnabled`、`setPluginLrlLang`、`setPluginLrlStrength`、`setPluginLrlScope`、`setPluginEscapeSync` 原本在内部实现但未全部公开给宿主；本次只把这些现有 setter 加入公开 API 导出，没有改写其策略实现。组装脚本增加 API 导出完整性断言。
- 原版策略设置初始值来自 `getSettings()`；fallback 仅用于 API 不可用时显示原版 factory defaults。页面加载不调用 setter、不主动写入配置。
- yuedu 自有 `submit_story_output` 分镜工具开关与原版 `pluginToolTransport` 分开显示，避免混淆两套传输机制。
- 新增自动化 fixture：关闭总开关时，reader hook 不注入兼容提示、请求适配器不调用原版 `prepareRequest()`，但仍构建正常 provider body，并产生 bypass 诊断。
- 代码提交：`6731ba9c`、`9bf6cbc2`、`223e05e7`、`bb1d24e8`、`d215c3c8`、`472df501`、`831a7fdb`、`d0ea0d3d`、`6d2e86b6`、`a106e4c6`、`09c26a0b`、`86c05bdf`、`c66a9133`（中间提交按功能分层）；文档修订提交 `f14c9dc5`、`488e818c`，后续验证记录更新。
- 验证状态：早期 run `52695942272` 因 adapter import 漏加失败，随后修复；run `52696130834` 的 TypeScript、核心/审计/安全/reader/provider/TwinTail fixtures 与 production build 均成功。增加核心总开关与外部插件开关的双重旁路 fixture 后，run `52696415042` 全部成功（含 TypeScript、TwinTail client request fixtures、production build）；随后增加 assembler 对两个原版总开关 setter 的导出断言，run `52696582494` 全部成功（含 TypeScript、所有自动化测试、TwinTail 源码组装和 production build）。尚未完成真实浏览器 UI 切换/持久化实测。
- 协议边界：此面板覆盖当前审计出的 external plugin 策略设置，不代表 TwinTail 所有 SillyTavern 专属 UI、白名单管理界面、TRANS-AM/Hulu 专项模式、fetch 拦截或所有原版宿主功能已移植。

- 补充语义核对：TwinTail 原版另有 `pluginEnabled`（核心总开关），与 `externalPluginEnabled`（外部插件策略总开关）不是同一项。yuedu 现已把两者分别呈现；请求适配器要求两者均未关闭才会执行原版增强。

## 2026-12-30 选中段生图单张约束
- `src/lib/queueManager.ts` 的 `enqueueFromSelection` / `runExtraction` 是手动选中段生图入口；TwinTail 柏宝绘提示词目前会要求输出 1–4 个分镜，队列再将每帧拆成独立图片任务，这会导致选中一段文字时出现多张图。
- 提示词已改为：选中段任务仍沿用当前预设的画风、角色资料和 JSON schema，但 `images/pages` 只能输出 1 个分镜；保留 `changes` 供审核。
- 队列增加严格校验：如果模型仍返回 0 或多于 1 个分镜，本次选中段任务报错并提示重试，不会悄悄丢弃额外分镜或生成多张图。
- 章节自动生图入口未在本次改动中修改；其图片数量应继续由自动生图自己的数量设置控制。需要另行审计该入口是否正确读取设置。
- 当前不需要复制一套完整预设：同一预设保留画风/角色/schema，通过入口级任务指令区分单张选段与多张章节自动生成。
- Commit: `499de3156625bdde55fc1c62dae6ab63924be976`。本提交暂未返回 GitHub Actions push run 记录，不能标记为 CI 已通过。


## 2026-12-30 角色卡双语外貌提示词与锁定同步修复

- `CharacterCard` 新增可选字段 `appearanceDescriptionZh`，保存用户编辑的中文固定外貌描述；原有 `appearanceTags` 继续作为英文 Danbooru / 生图提示词字段，旧数据无需迁移，现有提示词链路保持兼容。
- 角色卡界面新增中文外貌描述输入框、英文提示词输入框，以及「翻译中文为英文」按钮。按钮复用 `translatePromptText()` 和用户当前翻译后端配置；仅在用户点击后翻译，成功时只更新英文 `appearanceTags`，不覆盖中文原文。翻译失败保留原有英文值。
- 已修复连续性记忆锁定与角色卡自动同步不一致的问题：队列自动同步前读取当前书籍的锁定角色 ID，并将其传给 App 的角色卡合并处理；锁定角色不再被普通自动提取覆盖角色卡外貌/别名/note。记忆自身仍由 `upsertCharacterMemory()` 保持锁定保护。用户在角色卡界面手动编辑仍然有效。
- 本次提交：`9ce1aa85`（types）、`80ff9608`（角色卡 UI）、`d416d5f0`（队列锁定 ID 传递）、`8c2c92af`（App 锁定过滤）。
- Actions run `52700204598` 已 success：TypeScript、核心/审计/安全/reader/provider/TwinTail 测试及 production build 全部通过。当前尚未完成浏览器界面实测翻译服务与 IndexedDB 持久化。
- 对「替换净化 / 原文清洗 / 视觉词库 / 审核过滤 / 本地 AI 插件」的依赖审计结论：不应删除功能。替换规则仍参与阅读文本、提示词输入和模型输出；原文清洗仍参与正文预处理；视觉词库仍参与自动场景识别/评分且被翻译辅助调用；审核过滤仍在模型请求前处理文本；本地 AI 插件仍提供本地提示词模型与翻译后端。后续可以考虑将这些入口收纳为「高级处理」分组或按模块提供启用开关，但不能直接删掉代码或数据。


## 2026-12-30：停用旧的提示词处理模块（保留数据，待项目收尾清理）

用户确认：替换净化、原文清洗、审核过滤和本地 AI 插件属于旧方案的失败产物；当前以 TwinTail 原版请求增强链为主，因此先从设置入口移除，并停止它们介入插图提示词请求。视觉词库保留，继续用于场景识别。

- 从设置导航隐藏「替换净化」「原文清洗」「审核过滤」「本地 AI 插件」入口。
- 提示词请求不再应用旧原文清洗、审核过滤和替换规则；简繁转换继续保留。
- 本地 AI 生成停用，后续使用已配置的云端模型路径。
- 旧模块源码、数据库配置、用户规则及历史数据暂不删除，避免误删或影响回滚。
- **项目收尾提醒：当用户表示 yuedu 项目差不多结束、准备定版时，主动提醒用户可以检查并彻底清理已停用的替换净化、原文清洗、审核过滤、本地 AI 插件代码及其旧配置/数据。未经用户再次确认，不要提前删除。**
- 本轮代码改动需继续完成类型检查、自动化测试、生产构建和 GitHub Actions；在这些检查完成前，不宣称已验证通过。


### 停用旧模块实施进度补充（2026-12-30）
- 设置导航提交：`7f2b5f7`。
- 请求链停用与简繁转换保留：`b53069f`、`0b8d43b`、`1e64365`、`d481c1e`。
- 交接提醒提交：`2faba8f`。
- 中间提交的 TypeScript 检查曾失败，已根据日志修正本地 AI 设置的类型收窄与旧审核适配器残留调用；当前最新 Actions run：`52702035585`，状态待完成。不得把中间失败提交视为验证通过。
- 当前修改只停用旧处理路径并隐藏入口；旧源码、配置及数据仍保留。待最新 CI 通过后再进行功能联调；项目收尾时按用户要求提醒清理。

## 2026-12-30：精简内置生图预设为 TwinTail / 独立两套

用户要求删除原有多套内置预设，只保留两套清晰分工的预设，并为以后画风库选择做准备。

- `src/defaults.ts`：`DEFAULT_PRESETS` 现在只包含两套：
  - `preset-twintail-storyboard`：柏宝绘多分镜三层清单预设，保留原 TwinTail 专用协议（images / changes / 分镜字段），不改其任务结构。
  - `preset-yuedu-independent`：独立生图通用预设，沿用 yuedu 原生单图 JSON 输出和角色槽位协议，不依赖 TwinTail。
- 原内置的 `preset-balanced`、`preset-director-checklist`、`preset-dramatic-tension`、`preset-streamlined-bypass` 已从新默认列表移除；标准预设更名为 `preset-yuedu-independent`。
- 默认生图方案的 `defaultPresetId` 已同步改为 `preset-yuedu-independent`。
- `src/lib/db.ts` 新增 builtInPresetsV6Seeded 迁移：从已有 IndexedDB 预设列表移除上述四个旧内置 ID，确保两套新内置预设存在；用户自行导入/创建的其他预设保留；当前活动预设若指向被移除的旧 ID，则切换到独立生图预设；书籍级 defaultPresetId 若指向旧 ID，也迁移到独立生图预设。
- 这项迁移只清理四个明确的旧内置预设，不触碰用户自定义预设、角色卡、画风方案或历史生图记录。
- 画风图像对照样张已生成，等待用户选定后再制作对应画风词条；画风应作为独立于预设的可复用配置，供两套预设共同引用，不需要为每种画风复制提示词预设。
- 提交：
  - `ee952d18d2ba7bc914916fcd81f2f1c99bef2842`（两套内置预设）
  - `c56d1df78ccb468f854ce5fc8ff8f6de10073157`（V6 预设迁移）
  - `8a7d50b0f4969ae0ae2a323ce6fb03fb4dc7cb84`（默认方案引用修正）
  - `1243ee7b840e1b1bfc4897fe55c3fd88e81cb331`（迁移后活动预设状态修正）
- 仍需确认 GitHub Actions 结果，并在浏览器里验证旧数据库升级后仅显示两套内置预设、导入预设保留、选段/章节/翻页三种入口能按所选预设工作。

## 2026-12-30 画风方案编辑与预览
- Commit: `dc63e21dd65a0c3e08de2bc0d02015282fd61abc`（main）
- 将画风词与生图参数统一留在「画风方案」中，不增加独立参考图库。
- 方案编辑器补充 Noise Schedule、自定义宽高（auto 画幅时使用）、固定 Seed（留空随机）；原有模型、提示词模式、采样器、Steps、CFG、画幅、接入点、正负面词均保留。
- 将原「前置词/画师串」标注为通用正向画风词/前置词，提示只描述风格、线条、上色和材质，不写人物服饰、场景或特效。
- 每个方案可保存独立预览正文，提供默认示例正文。
- 「应用并生成预览图」使用当前有效预设（书级 defaultPresetId 优先，否则全局 activePresetId）、选中画风方案和其接入点，走现有提示词提炼及生图队列，限制为一张图。
- 预览任务不写入 IndexedDB 正式图库，也不执行角色卡自动更新；结果在画风方案编辑器内显示。
- Preview 真实服务商请求与浏览器操作仍需用户本地验证；GitHub Actions run `52708337563` 的 TypeScript、核心测试、审计集成测试、TwinTail fixtures 和生产构建均成功。

## 2026-12-30 AI 接口协议切换记忆
- Commit: `44b7f9ab017015ebce29227c99c25a4392774b14`（main）
- AI 接口协议切换时分别保存当前协议的 Base URL、API Key、模型名称，写入已有 `openaiConfig` 持久化配置的 `protocolProfiles`。
- 首次切换到 Responses / Gemini / Anthropic 时自动填官方 Base URL：
  - OpenAI Responses: `https://api.openai.com/v1`
  - Gemini: `https://generativelanguage.googleapis.com/v1beta`
  - Anthropic: `https://api.anthropic.com/v1`
- OpenAI Chat Completions（兼容/自定义）切回时恢复上次使用的自定义 URL、Key、模型；各协议再次切换也恢复各自上次配置。
- 首次切到某协议时 API Key 和模型留空，避免误把另一家服务商凭据/模型带过去；官方 Base URL 自动填入后由用户填写该服务商 Key 与模型。
- CI run `52708732017` 已触发，提交时处于 queued；需确认最终结果。协议切换 UI 的真实浏览器持久化行为仍待本地验证。


## 2026-12-30：角色卡双语提示词草稿与阅读器手动补图
- Commit `415f50e05fc2a3472f7af0d125ad04bc5dd5adcc`：角色卡外貌提示词改为本地草稿编辑；英文标签与中文描述都先进入草稿，点击「保存」才写回角色卡。角色卡已有英文 `appearanceTags` 但缺少中文 `appearanceDescriptionZh` 时，打开配置界面会自动调用当前翻译后端生成中文草稿；「英文翻译为中文」可按当前英文草稿重新翻译并覆盖中文草稿。翻译/编辑本身不立即保存英文标签。
- 旧角色卡中文框为空的原因：`appearanceTags`（英文生图标签）与 `appearanceDescriptionZh`（中文描述）一直是两个独立字段；此前只提供了中文翻译英文按钮，没有英文反向翻译或旧数据回填。
- Commit `b4d390b04fc2a02a37a2ef5f3c2bae79e402ecee`：阅读器底部菜单增加「本章补充生图」「下一章补充生图」。手动补图复用章节场景筛选和当前 AI/本地直发模式，数量沿用每章张数；会排除该章已有插图的段落及正在准备/排队/生成的任务段落，因此允许章节已有图片时继续补充，但不会在已有图片位置重复生成。
- 自动章节生图原逻辑保持不变：只在章节尚无插图/任务时自动触发；手动补图不检查“本章是否已有任何图片”，与自动行为分离。
- CI：角色卡改动对应 run `52711545000` 已完成 success（TypeScript、全部现有测试、生产构建）；阅读器手动补图提交 `b4d390b` 尚未获得单独 Actions run，必须后续确认验证。两项功能仍需在用户本机浏览器检查翻译服务、草稿保存行为和手动补图队列。


## 2026-12-30：AI 提炼接口轮换与接口优先级
- 新增 `AiFallbackEndpoint` 配置，存放在现有 `openaiConfig.aiFallbackEndpoints` 中；当前 AI 接口仍是主接口，备用接口各自保存协议、Base URL、API Key、模型、启用状态、轮换状态和优先级。
- `src/lib/aiEndpointRouter.ts` 统一调度提示词提炼请求：默认按优先级；同时提供轮流、随机和固定主接口模式。只对明确 HTTP 鉴权、路径、超时、限流或服务不可用错误尝试下一个接口；网络中断不盲目重发，避免上游已接收请求后重复计费。
- TwinTail 预处理按每个候选接口的协议分别构建 provider body，避免跨 OpenAI / Responses / Gemini / Anthropic 轮换时复用错误协议的请求体。
- 提示词提炼、角色提取、云端提示词翻译接入统一 AI 调度器；本地翻译仍优先走原本本地服务。
- AI 主接口优先级默认 10；新增备用接口自动使用当前最大优先级 +10；优先级可手动调整。默认调度为 priority，单接口模式保留。
- 生图接口默认优先级：主接口 10、备用接口 20；旧配置缺少优先级时在数据库 hydration 阶段按现有列表顺序自动补齐；旧配置中非当前默认接口自动加入轮换池。新增生图接入点按当前最大优先级 +10 自动编号，保留手动优先级与现有 single / round-robin / random / priority 模式。
- 主要提交：`73f1121c`（AI 配置类型）、`24aafdc`（AI 调度器）、`6b92e35`（提示词提炼请求接入）、`ca835ac`（翻译接入）、`31de1ae`（角色提取接入）、`7e06c03`（AI 轮换设置 UI）、`f36d76a` / `b4b0c90` / `6c60264` / `1023d36`（生图优先级与旧配置归一化）、`7a26b87`（AI 调度默认值）。
- GitHub Actions run `52712529348` 已 success，覆盖 TypeScript、全部现有测试和生产构建；角色卡草稿保存及阅读器手动补图的类型修复 run `52711816320` 也已 success。CI 不代表真实服务商故障切换或本机浏览器持久化已实测。
- 角色卡与阅读器补图：`415f50e`（双语草稿/保存）、`b4d390b`（本章/下一章手动补图）、`14e8cc1`（修正手动补图类型错误）；初次 ReaderView CI 曾因两处类型错误失败，已修正，后续 run `52711816320` 成功。
- 本地待验证：角色卡自动翻译是否能通过用户选定的翻译后端返回中文；编辑/翻译后不点保存是否保持原值、点击保存后是否持久化；阅读器手动补图是否正确跳过已有图片段和进行中的任务；AI 与生图接口失败切换是否符合服务商实际错误码。

- 备用 AI 接口新增协议时，如果 Base URL 为空，也会按协议自动填入官方地址（OpenAI / Responses / Gemini / Anthropic），已有自定义地址不覆盖；commit `49f3264f`。
- 中文角色卡翻译增加结果校验：离线词典/翻译后端未真正返回中文时，不会把原英文标签错误写入中文草稿；commit `b51fba6d`。
- 最新 CI run `52712785951`（角色卡中文结果校验）与 `52712889803`（备用接口官方 URL 自动填充）均已 success，TypeScript、全部现有测试和生产构建通过。


## 2026-12-30：TwinTail 自动生图分镜数量按入口区分

- 修正此前队列把所有 `enqueueFromSelection` 调用都按“手动选中段”强制限制为 1 帧的问题。ReaderView 的 AI 提炼回调新增可选 `storyboardFramePolicy`，由入口显式传递给队列。
- 手动划选正文、画风方案预览、智能重绘等未显式指定策略的入口继续默认 `single`：TwinTail `images/pages` 必须恰好 1 帧。
- 自动翻页前瞻、自动整章、手动本章/下一章补图在启用 AI 提炼时传入 `preset`：遵循 TwinTail 原预设的分镜数量要求，保留 `images/pages`、`changes` 和各帧原字段，队列按最多 4 帧的现有校验拆分为独立图片任务。
- 自动流程关闭 AI 提炼时仍走原来的本地直发路径；自动选段数量、章节跳过条件、已有图片排除逻辑均未改变。
- 代码提交：`c5bf720b`（队列策略）、`74e71957`（阅读器入口）、`9eb0c82f`（App 参数传递）。
- GitHub Actions run `52714937474` 已触发，当前状态 in_progress；需等待最终结果。该 CI 仅验证静态检查/自动化测试/构建，不代表本机浏览器与真实模型服务已联调。


## 2026-12-30：章节记忆模块（基础层已落地，功能接线待续）
- 每本小说独立、每章一条结构化记忆；小说正文仍只存 chapters，不复制全文。
- 记忆包含摘要、关键事件、人物状态、场景、视觉片段索引和成功生成的插图记录；字段/条目有长度上限。
- 新增 IndexedDB `chapterMemories` 独立 object store，数据库版本升级到 v3；删除小说时同事务清理其章节记忆。
- 选段策略配置类型预留 `visual / ai / hybrid`，默认 `visual` 保留旧视觉词库逻辑；章节记忆启用默认 true，长章节搜索上限默认 12000 字。
- 当前只落地类型、存储 API 和纯函数基础；AI 记忆提炼、设置 UI、自动选段接线、无额度降级仍待完成。不得宣称整个模块已可用。


## 2026-12-30：自动选段搜索范围上限
- `ReaderSettings.autoGenMaxSearchChars` 默认 12000，可在阅读器自动生图设置中调整 1000–100000 字。
- 本章自动选段按原文段落累计字数，仅处理上限范围内的段落；超过上限的后续正文不参与本次自动选段。
- 翻页/下一章窗口选段同样受上限保护；原有视觉词库评分、分区挑选、排除已有图片和队列中任务的行为不改。
- 提交：`9859a1aa`（选择器搜索边界）、`3850e2ee`（设置入口）、`01bf9069`（补齐自动整章入口）。
- CI run `52718912764` 正在运行，尚未确认结果。此项只实现可配置搜索边界；AI 章节记忆生成、AI/混合选段器仍待接线。


## 2026-12-30：章节记忆 AI 后台生成第一阶段
- 新增 `src/lib/chapterMemoryAI.ts`：按章节生成摘要、关键事件、人物状态、场景和视觉瞬间；通过 `fetchAiWithRotation` 使用主 AI 与已配置备用 AI；请求最多携带正文前 12,000 字。
- 章节指纹用于判断记忆是否过期；模型输出 JSON 经校验，视觉段落索引必须落在真实章节范围内；更新时保留已有插图历史。
- App 在进入/切换章节时后台尝试生成记忆；成功才写入 IndexedDB。无额度、认证、网络、模型空回或格式错误均静默失败，不阻断阅读和本地视觉词库选段；本地流程不会写入章节记忆。
- 阅读器设置新增独立「章节记忆」开关，默认关闭（避免用户未主动启用时消耗 AI 额度）；开启后才在章节切换时尝试后台生成。关闭后停止后台生成。
- 新增 `scripts/test-chapter-memory-ai.ts`，并加入 CI。
- 当前尚未接入章节记忆 UI 管理、视觉/AI/hybrid 自动选段决策；本阶段也尚未进行真实模型服务商联调。
- 相关提交：`fc61ca1a`（AI 生成模块）、`e1dbc43f`（后台触发与保存）、`ed7aeff8`（开关）、`53c44f1b`（测试）、`3662f669`（测试脚本）、`17616a7a`（CI 测试步骤）、`5e46ec66`（避免章节内翻页时重复查询）。
- 早期提交 `e1dbc43f` 的 CI 曾因 JSON 解析正则表达式转义失败；已在 `70acfd90` 修复。后续 `5e46ec66` 的 CI 已通过 TypeScript、核心测试、审计测试、TwinTail 测试和生产构建；包含章节记忆专用测试的 run `52720502860` 正在执行。


## 2026-12-30：章节记忆管理界面与提示词修正
- `chapterMemoryAI.ts` 已修正换行符：章节正文、摘要与人物前文在提示词中使用真实换行，不再传递字面反斜杠+n。
- 阅读器设置内新增本书章节记忆列表：查看摘要、人物/视觉片段数量，编辑并保存摘要，手动重新分析单章，删除单章记忆。
- 重新分析由用户显式点击触发，复用 AI endpoint rotation；失败会提示原因，不影响阅读与生图。
- 管理界面从 IndexedDB 读取本书记忆，切换章节时刷新；仍未接入自动选段决策，`autoGenSelectionMode` 目前仅是预留配置字段，不能对外称三种模式已经生效。
- 提交：`343f7a55`（真实换行）、`2e6b50e0`（管理界面）、`a0a791c8`（回调初始化顺序）。CI run `52721107755` 仍在运行。


## 2026-12-30：章节记忆接入自动选段策略（第一版）
- 阅读器自动生图设置新增 visual / ai / hybrid 策略选择，默认仍为 visual。
- visual 继续调用原有 generateAutoChapterPayloads / generateAutoParagraphPayload 逻辑，保持旧视觉词库评分行为。
- ai 使用已保存章节记忆中的 visualMoments 作为选段来源，按模型返回顺序挑选；绕过视觉词库评分，不再被视觉词库低分拦截。仍遵守搜索字数上限、排除已有图/队列任务、章节目标张数和段落范围。
- hybrid 先由视觉词库筛出候选，再用章节记忆中 AI 返回的视觉片段顺序对候选排序；翻页模式按 AI 记忆顺序逐个交给视觉评分验证，选出首个合格候选。
- 若章节记忆关闭、缺失、状态不是 ready 或没有有效视觉片段，ai/hybrid 自动回退本地视觉词库，不额外请求 AI、不阻断生图。用户需要开启「章节记忆」才能积累可供 AI/hybrid 使用的记忆。
- 章节记忆请求现在给正文每段添加 [段落 N] 标记，并只接受实际送入模型的段落索引，避免模型在 12000 字截断后误报章节后段的索引。
- chapterMemory.ts 的上下文渲染换行符已修正为真实换行；自动选段的 AI 记忆选择新增回归测试。
- 已新增 test:auto-selection CI 测试步骤；commit 53d910fb 的完整 CI（含自动选段测试）通过，commit 29136b86 的完整 CI 通过。段落编号修正与新增断言的最新 CI 52722237987 仍在运行。
- 当前仍未完成：生图成功保存后将插图摘要追加到 illustrationHistory；章节记忆管理界面目前可编辑摘要，但尚未编辑人物/场景/视觉片段；真实 AI 服务商联调与浏览器交互验证尚未进行。

- 为避免首次打开章节时 AI 记忆尚未生成、自动生图抢先走本地模式，App 现在向 ReaderView 暴露当前章节记忆生成状态；AI/hybrid 自动整章选段会等待当前章节记忆请求完成及本书记忆读取完成，再选择记忆或静默回退本地视觉词库。翻页当前章节同样等待，下一章若没有已存记忆则本地回退。
- 章节记忆 master switch 关闭时，AI/hybrid 不读取已存记忆，直接回退 visual；打开后才使用已存记忆。
- 段落编号修正、master switch 门控和记忆加载等待后的完整 CI run `52722708403` success（TypeScript、章节记忆测试、自动选段测试、全部现有测试、生产构建）。该结果仅为 CI，不代表真实 AI 服务商联调或浏览器实测。


## 2026-12-30：成功插图写入章节插图历史（第一步）
- `src/lib/queueManager.ts` 在正式插图成功写入 IndexedDB 后，读取对应章节记忆并追加插图历史；记录包含插图 ID、段落索引、正文片段摘要和创建时间。
- 仅正式插图走该流程；画风预览任务不记录。排队中或生图失败不会写入。插图已保存后，即使章节记忆读取/写入失败，也不会把成功图片任务改判为失败。
- 章节尚无 AI 记忆时会创建状态为 `empty` 的轻量记录，不会把它伪装成 `ready`；已有 `ready/stale` 状态与摘要/视觉片段保持原样，重复插图 ID 会更新而不重复追加，历史最多保留 40 条。
- IndexedDB 追加使用单个 readwrite transaction；普通记忆保存也会保留数据库中最新的 illustrationHistory，避免后台 AI 分析与生图并发时互相覆盖。修正了章节解析逻辑：前一章记忆只作为上下文，不再把前一章的插图历史错误复制到本章。
- 新增 `scripts/test-chapter-memory-history.ts`，覆盖首次记录、ready/stale 状态保留、重复 ID 幂等和 40 条上限；已加入 npm script 与 GitHub Actions。
- 本轮提交：`4577e4bf`（队列接线）、`6261c19c`（测试）、`b58fc524`（测试脚本）、`301156a9`（CI）、`7fc2d483`（修正重复类型导入）。
- 等待最新 GitHub Actions 验证；尚未在用户本机浏览器实测真实生图后的 IndexedDB 记录。


## 2026-12-30：章节记忆过期状态保护
- App 进入章节时若发现已有 `ready` 记忆的 `sourceContentHash` 与当前正文指纹不一致（或旧记忆缺少指纹），会先将其保存为 `stale`，再尝试调用 AI 重建。
- 即使 AI 接口无额度、认证失败、网络失败或输出无效，旧记忆也不会继续以 `ready` 状态参与 AI/hybrid 自动选段；选择器只接受 `ready`，因此会静默回退本地视觉词库。
- 新增自动选段回归测试，验证 stale 记忆与缺失记忆一样回退本地视觉词库。
- 待最新 GitHub Actions 验证。


## 2026-12-30：章节记忆结构化编辑界面
- 阅读器「本书章节记忆」编辑功能从仅支持摘要扩展为可编辑摘要、人物、场景、视觉片段。
- 编辑格式采用每行一条的 `｜` 分隔文本：人物「姓名｜状态｜关系」、场景「地点｜描述｜氛围」、视觉片段「段落序号｜画面摘要｜理由｜场景标识」。编辑已有角色时保留未暴露编辑的 aliases 字段。
- 保存时限制每类最多 40 条；视觉片段段落序号必须为非负整数且位于该章段落范围内，空摘要/无效序号跳过。允许清空对应文本框以清空该类记忆。
- 保存失败显示提示，不会静默关闭编辑器；章节插图历史由 IndexedDB 保存层自动保留。
- 相关提交：`26a2503e`（结构化编辑 UI）、`a5dbf703` / `74a0ea8f`（修正编辑器换行分隔符）。最新完整 CI 仍待确认；此前结构化编辑首个提交的 TypeScript 与现有测试已通过，但最终换行修复仍需以最新 run 为准。


## 2026-12-30：自动生图入口的章节记忆门控复核
- 复核本章自动生图、手动本章/下一章补图、翻页自动生成和下一章前瞻入口：AI/hybrid 均使用本书已加载的章节记忆；当前章节有后台分析任务时等待或阻止提前选段，防止首次打开章节时误用本地模式或旧章节缓存。
- 发现手动本章/下一章补图入口此前缺少加载/分析门控；现已补齐：本书记忆列表尚未加载或当前目标章节正在分析时提示稍后操作，不会抢先按本地模式选段。下一章没有已存记忆时仍按既定规则回退本地视觉词库。
- `visual` 模式继续不等待 AI 记忆，保留原视觉词库行为；章节记忆关闭时 AI/hybrid 也按本地视觉词库 fallback。
- 提交：`ca7ae8cd`；GitHub Actions run `52724722382` 已 success，包含 TypeScript、章节记忆 AI/插图历史测试、自动选段测试、其余现有测试及生产构建。该结果是 CI 验证，不代表真实模型服务或本机浏览器实测。

 
## 2026-12-30：整章与翻页选段使用独立正文搜索范围
- 保留整章/本章补图原设置 `autoGenMaxSearchChars`，默认 12,000 字，仍可扫描较大范围并按每章张数设置（1–6 张）分区挑选多个段落。
- 新增 `autoGenPageMaxSearchChars`，默认 2,200 字；阅读器设置新增「翻页单张搜索字数」，范围 1,000–20,000 字，步进 500。只用于翻页自动生图/下一章前瞻，每次只返回一个段落、一张图，不受每章张数设置影响。
- 翻页与下一章前瞻的候选窗口构建也使用独立 page limit；整章搜索上限不再影响翻页选择。
- 修复 AI/hybrid 记忆选段的范围计算：翻页时按当前传入的窗口段落累计 page limit，而不是错误地从章节第 0 段开始累计；AI 与 hybrid 都遵守窗口预算，visual 仍由原本本地选择器按窗口预算筛选。
- 新增自动选段回归用例：当前翻页窗口位于章节中段，前文不计入本次搜索预算；超过单次翻页字数预算的后续段落不会抢占当前单张选择。
- 提交：`4d7c59e5`（设置类型）、`edef99f6`（默认值）、`12cbacc8`（AI 翻页窗口预算）、`c9905dd9`（段落选择默认值）、`0de15969`（UI 和调用接线）、`dd3ede14`（hybrid 预算）、`b8097c43`（前瞻窗口）、`c7fde7bf` / `faa76c28` / `07c8df2f`（回归测试）。
- 等待最新 CI；尚未在用户本机实测翻页自动生图。
