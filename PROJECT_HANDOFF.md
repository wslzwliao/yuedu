# yuedu × TwinTail 项目交接记录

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
