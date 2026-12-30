# TwinTail 接口地图与升级维护基线

> 本文是 yuedu 对接 TwinTail 的长期接口索引。用于后续升级时快速定位原版接口、源码、yuedu 适配点和验证范围。  
> 当前基线：TwinTail **v5.6.31**；仓库分支：`main`。  
> 维护原则：先比较上游版本差异，再按本表定位受影响接口；不凭接口名称推断行为，不擅自改变原版默认值、策略或删减功能。

## 1. 仓库布局与版本基线

### TwinTail 原版源码

| 路径 | 用途 |
|---|---|
| `vendor/twintail/source/part-01.txt` 至 `part-08.txt` | TwinTail v5.6.31 分块源码；升级比较的主要依据 |
| `scripts/assemble-twintail-embedded.mjs` | 按固定顺序组装分块源码，并执行关键完整性断言 |
| `public/vendor/twintail/twintail-v5.6.31.embedded.js` | 组装运行产物；由脚本生成，不应手工编辑 |

源码分块是同一份连续 JavaScript，不代表独立模块。定位函数时应同时搜索函数定义、调用点和设置读写点。

### yuedu 适配代码

| 路径 | 职责 |
|---|---|
| `src/lib/twintailEmbeddedHost.ts` | 定义嵌入式宿主契约、安装宿主、获取原版 API/设置、读取插件启用状态 |
| `src/lib/twintailClientRequest.ts` | 将 yuedu 请求送入 TwinTail 原版 `prepareRequest`，提供聊天上下文、协议桥接、诊断和工具恢复 |
| `src/lib/twintailIllustrationAdapter.ts` | 柏宝绘 Tag/Char/Workflow 任务识别、兼容提示和 yuedu 分镜 carrier |
| `src/lib/providerProtocols.ts` | OpenAI Chat Completions、Responses、Gemini native、Anthropic 请求/消息/工具格式转换 |
| `src/lib/requestPipeline.ts` | 任务分类、消息规范化、响应文本与工具调用解析、provider metadata 保留 |
| `src/lib/queueManager.ts` | 阅读任务队列、请求调用、分镜解析和生图任务消费 |
| `src/components/ConfigView.tsx` | yuedu 设置入口及 TwinTail 原版配置项映射 |
| `src/main.tsx` | 加载嵌入运行时的入口 |
| `server.ts` | 本地代理和服务端请求处理；升级时检查请求/响应边界是否变化 |

## 2. 原版核心 API

### 全局 API 暴露

- 全局对象：`window.__twintailPlugin__`
- 加载标记：`window.__twintailPlugin_loaded__`
- 状态标记：`window.__twintailPlugin_state__`
- 暴露位置：`vendor/twintail/source/part-08.txt`，搜索 `function exposeApi()`。
- 嵌入初始化：同文件搜索 `function initEmbedded()` 和 `function init()`。

### 核心方法

| 原版 API | 用途 | yuedu 使用/状态 |
|---|---|---|
| `prepareRequest(rawPayload, targetUrl, requestMeta)` | 原版请求预处理主入口；接收 JSON 字符串、目标 URL、可选元数据 | **已接入**；由 `twintailClientRequest.ts` 显式调用 |
| `getSettings()` | 返回当前原版设置副本 | **已接入**；读取原版设置，不另建平行配置副本 |
| `getStatus()` / `status()` | 运行状态 | 已公开；yuedu 可用于诊断，需按调用点确认是否使用 |
| `getRunHistory()` | 读取请求运行历史 | 已公开；不是 yuedu 请求链路必需项 |
| `dispose(reason)` | 清理原版运行时 | 生命周期接口；卸载时需验证清理完整性 |
| `setPluginEnabled(value)` | TwinTail 核心启用开关 | 设置 API 已公开；yuedu 设置层有对应总开关 |
| `setExternalPluginEnabled(value)` | 外部插件策略启用开关 | 设置 API 已公开；yuedu 设置层有对应开关 |
| `setPluginJailbreak(value)` | 设置 `externalPluginJailbreak` | 已映射到 yuedu 设置；语义见第 5 节 |
| `getQuickPresets()` / `getActiveQuickPreset()` / `applyQuickPreset()` | 快捷预设查询/应用 | 原版 API 已公开；按需接入，不要自行重写预设逻辑 |
| `setPluginInputMode()`、`setPluginToolTransport()` 等 | 插件策略配置 | 多数原版 setter 已在 yuedu 设置层映射，逐项见第 4 节 |

`exposeApi()` 还公开了较多与输入转义、工具传输、LRL、思考策略、路由、白名单、填充槽、历史、UI、其他插件功能相关的方法。升级时应以新版本的 `exposeApi()` 为准重新生成差异，不要只依赖本表的节选。

### prepareRequest 返回值处理

原版入口可能返回旁路、已处理或错误/其他结果；**调用成功不等于请求已被改写**。yuedu 必须检查结果类型、原因、摘要及 body，再决定是否采用处理结果。

已确认的常见旁路原因包括：
- `request-body-is-not-json`
- `body-not-object`
- `dry-run-request`
- `messages-array-unavailable`

请求处理会参考运行时设置、请求体、URL、模型/provider 线索、当前用户楼层和插件运行状态。不能把它当作无状态纯字符串函数。

## 3. 原版请求处理调用链索引

| 环节 | 原版定位 | 说明 |
|---|---|---|
| API 暴露 | part-08：`exposeApi` | 把 `prepareRequest`、设置 getter/setter 等挂到全局对象 |
| 嵌入初始化 | part-08：`initEmbedded` | 检查宿主与 storage，加载设置/填充库/历史，暴露 API |
| 请求入口 | part-04：`prepareRequest` | JSON 解析、请求形态识别、旁路判断、读取上下文并组织处理 |
| 策略解析 | part-03：`resolvePolicyForRequest` | 按 tier、模型上下文、设置和请求形态计算策略 |
| 请求体变换 | part-03：`transformOutgoingRequestBody` | 实际执行消息、参数、工具和输入策略的改写 |
| 文本规范化 | part-01/part-03：`sanitizeForArgonClassifiers` 等 | 多类输入清理/规范化规则；必须按调用上下文理解 |
| 柏宝绘任务识别 | part-03：`classifyBaiBaiBookRequest` | 原版请求分类的一部分；yuedu 有兼容识别层 |
| 设置 schema | part-01：`SETTINGS_SCHEMA`、`DEFAULTS` | 默认值、枚举和设置迁移的权威来源 |
| 设置 setter | part-04 | 原版设置变更入口；优先调用原版 setter |
| API 生命周期 | part-08：`dispose`、`initEmbedded` | 清理与嵌入式初始化 |

**升级时优先检查**：上述函数的签名、调用顺序、返回结构、旁路条件、settings 字段名、上下文依赖，以及新增的副作用。

## 4. 原版设置接口与 v5.6.31 默认值

以下是本次适配审计确认的原版 factory defaults。用户持久化设置会覆盖默认值；实际运行值应以 `getSettings()` 为准。

| 设置键 | v5.6.31 默认值 | 作用/备注 |
|---|---:|---|
| `pluginEnabled` | `true` | TwinTail 核心总开关 |
| `externalPluginEnabled` | `true` | 外部插件策略总开关 |
| `externalPluginPolicyMode` | `custom` | 外部插件策略模式 |
| `externalPluginRoutingLevel` | `clean` | 外部插件路由策略级别 |
| `externalPluginJailbreak` | `on` | 原版“破甲”文本策略开关；真实语义见第 5 节 |
| `pluginInputMode` | `b64` | 插件输入编码/转义模式 |
| `pluginToolTransport` | `on` | 插件工具传输 |
| `pluginToolInputTransport` | `on` | 工具输入/当前聊天传输 |
| `pluginToolForceCall` | `off` | 强制工具调用 |
| `pluginNativeThinkingMode` | `forbid` | 插件原生思考策略 |
| `pluginThinkingLevel` | `medium` | 插件思考等级 |
| `pluginLrlEnabled` | `follow` | LRL 跟随主设置；正文 `inputLrlEnabled` 默认 false，因此默认实际关闭 |
| `pluginExtraInjection` | `off` | 额外注入 |
| `pluginEncourageGuide` | `off` | 引导策略 |
| `pluginSanitizeThinkingConflict` | `off` | 思考冲突清理 |

注意：
- 表格是 v5.6.31 原版 factory defaults，不是 yuedu 所有用户的当前值。
- 不要在升级时将 `follow`、`on`、`off` 擅自合并成布尔值；这些枚举有跟随/覆盖语义。
- 新版新增或删除设置时，应同时更新：原版 schema、setter/API、yuedu 设置 UI、持久化兼容和测试。
- `pluginNativeThinkingMode` 属于 TwinTail 插件策略域；不要与 yuedu 正文请求的 `nativeThinkingMode` 混为一谈。
- 原版默认 `pluginNativeThinkingMode=forbid` 必须保留；不要把它改成允许原生思考。

### 常用 setter 索引

原版 setter 在 part-04；API 导出在 part-08 的 `exposeApi()`。重点映射：
- 核心：`setPluginEnabled`、`setExternalPluginEnabled`、`setExternalPluginPolicyMode`
- 路由/文本策略：`setPluginRoutingLevel`、`setPluginJailbreak`
- 输入：`setPluginInputMode`
- 工具：`setPluginToolTransport`、`setPluginToolForceCall`、`setPluginToolInputTransport`、`setPluginToolForceNonVector`
- LRL：`setPluginLrlEnabled`、`setPluginLrlLang`、`setPluginLrlStrength`、`setPluginLrlScope`
- 思考：`setPluginThinkingLevel`、`setPluginNativeThinkingMode`、`setPluginSanitizeThinkingConflict`、`setPluginForbidReasoningEffort`
- 注入：`setPluginExtraInjection`、`setPluginEncourageGuide`
- 会话与转义：`setPluginSessionSalt`、`setPluginEscapeSync`

## 5. 重要语义澄清：jailbreak / “破甲”

原版 UI/API 使用 `externalPluginJailbreak` / `setPluginJailbreak` 命名。源码调用链将其解析为 `policy.jailbreak`，并传入 `sanitizeForArgonClassifiers(..., { cleanJailbreak })` 等文本处理路径。

已审计到的实际行为包含对身份覆写、越狱/安全限制绕过措辞及相关诱导语句的清理/中性化处理。**不能仅凭 jailbreak/破甲 名称将其描述成突破模型服务商安全限制的接口。**

维护规则：
- 保留原版设置键、默认值、setter 和调用关系。
- 新版若改变实现，重新追踪实际输入/输出和调用点。
- 不把设置名称当作行为证据，也不宣称它能解除服务商安全策略。
- 不擅自删除或重写原版策略。

## 6. yuedu 宿主契约与生命周期

### 宿主接口

`src/lib/twintailEmbeddedHost.ts` 定义：
- `mode: 'embedded'`
- `storage.getItem(key)` / `storage.setItem(key, value)`，可选 remove/key/length
- `getChatMessages()`：返回 TwinTail 当前楼层识别所需的 chat-shaped records
- 可选 `getContext()`
- 可选 `onDiagnostic(event)`

通过 `installTwinTailEmbeddedHost(host)` 在加载原版脚本前安装；`getTwinTailApi()` 获取 `window.__twintailPlugin__`；`getTwinTailSettings()` 读取原版设置。

### 生命周期选择

yuedu 使用原版 `initEmbedded()`，而不是启动完整 SillyTavern userscript `init()`。嵌入初始化加载设置/填充库/运行历史并暴露 API。yuedu 自己拥有 provider transport。

因此：
- 不启动原版全局 fetch 拦截器。
- 不要求 SillyTavern UI、酒馆事件系统或 Tavern regex。
- 不应在 yuedu 主窗口启用完整 userscript 初始化。
- 若新版 `initEmbedded` 不再满足要求，先在隔离环境验证，不得直接改用完整 `init`。
- yuedu 必须把当前请求消息映射成插件可识别的 chat 上下文；缺失上下文可能改变当前楼层识别和策略效果。

## 7. yuedu 请求适配链

核心调用文件：`src/lib/twintailClientRequest.ts`。

当前适配顺序概念：
1. 根据 yuedu 任务构建 provider 原生请求。
2. 读取 TwinTail 核心/外部插件启用状态；关闭时旁路。
3. 取得原版 API。
4. 将当前阅读请求消息映射为 TwinTail chat-shaped 上下文，临时提供 `getChatMessages()`。
5. 构造 requestMeta（caller、protocol、model、taskKind、book/chapter/preset 标识及当前用户文本）。
6. 针对 Responses、Gemini native、Anthropic 的特定形态建立临时桥接视图。
7. 调用原版 `prepareRequest(JSON.stringify(body), endpoint, requestMeta)`。
8. 检查原版返回；将处理结果恢复为对应 provider 原生 body/工具结构。
9. 记录诊断；诊断失败不得影响请求发送。

适配必须保持原版的实际策略输出，不得在 `prepareRequest` 之后把被原版移除的参数擅自加回去。

### 开关边界

- TwinTail 核心总开关 `pluginEnabled` 与外部插件策略开关 `externalPluginEnabled` 分开。
- yuedu 自有的柏宝绘分镜 carrier 开关与原版 `pluginToolTransport` 分开；不能混为同一个设置。
- 关闭 TwinTail 时，yuedu 应旁路原版处理及相关兼容注入。
- 各功能开关应调用原版 setter/读取原版设置，而不是另造一套行为近似的实现。

## 8. Provider 协议映射

协议适配文件：`src/lib/providerProtocols.ts`；响应解析在 `src/lib/requestPipeline.ts`。

| Provider | 请求形态 | yuedu 适配重点 | 状态边界 |
|---|---|---|---|
| OpenAI Chat Completions | `messages`、`tools`、`tool_choice` | 原生 messages/tool schema | 已有请求构建与回包解析 |
| OpenAI Responses | `input`、`max_output_tokens`、function call items | 临时 messages 供 TwinTail 处理，再写回原生 input | 已有桥接；需持续回归 |
| Gemini native | `contents`、`generationConfig`、`functionDeclarations` | marker + `__yueduGoogleNativeBridge`；避免 TwinTail OpenAI messages 分支污染 Gemini 原生参数 | 已有专门桥接；fixture 不等于完整真实 provider 联调 |
| Anthropic | 顶层 `system`、messages content blocks、`tools`、`tool_use` | system 临时桥接；恢复 `input_schema`、tool_use/tool_result 和原生消息结构 | 已有桥接；需持续回归 |

协议升级时逐项检查：
- system/developer 内容是否丢失或重复。
- 图片 content block 是否保留。
- 工具 schema、tool choice、tool call ID/arguments 是否完整。
- Gemini thought signature、Anthropic cache_control 等 provider metadata 是否保留。
- Responses input/output item 的类型及 token 参数名称是否变化。
- TwinTail 处理后是否误把 provider 原生字段转换成另一协议格式。

## 9. 柏宝绘任务层（非整个 TwinTail 的范围）

`src/lib/twintailIllustrationAdapter.ts` 定义：
- `classifyTwinTailBaiBaiTask(messages)`
- `isTwinTailBaiBaiImageRequest(messages, model)`
- `buildTwinTailIllustrationCompatibilityMessage()`
- `buildTwinTailStoryboardTool()`
- `prepareTwinTailToolTransportMessages(messages)`
- `twinTailIllustrationRequestHook`

当前识别的 tier：
- `baibai_image_tag)：插图 Tag/分镜提示词任务。
- `baibai_image_char)：角色外貌描述到 Danbooru tag 的转换。
- `baibai_image_workflow)：ComfyUI workflow 分析。

识别层遵循原版主要签名与顺序，并过滤 vector/rerank 及非 Max Qwen 模型。该 adapter 是 yuedu 侧兼容层，不是 TwinTail 全部任务分类器的替代品。

特别注意：
- yuedu 的 `submit_story_output` 是分镜结果 carrier。
- TwinTail 的 `fetch_latest_draft_input` 是插件工具传输上下文的一部分；仅看到工具定义不代表 yuedu 应执行任意工具。
- yuedu 不应把未知工具调用交给通用执行器。
- Workflow 的原版行为可能是 passthrough；不要把它误报为已完整实现。
- 不要因柏宝绘 Tag 已验证就声称 Char、Workflow 或所有 TwinTail tier 均已验证。

## 10. 测试与验证证据

### 自动化覆盖

重点测试文件（以当前仓库实际存在版本为准）：
- `scripts/test-twintail-client-request.ts`
- `scripts/test-request-pipeline.ts`
- `scripts/test-reader-adapter.ts`
- 相关 provider response / multi-tool round-trip tests
- `scripts/assemble-twintail-embedded.mjs` 的源码完整性断言

测试应覆盖：
- 原版嵌入源码组装完整性。
- Tag/Char/Workflow 分类与模型资格过滤。
- 开关关闭时旁路。
- OpenAI、Responses、Gemini、Anthropic 的请求/响应/工具结构。
- 原版处理后的参数不得被 yuedu 错误恢复。
- provider metadata 和 tool call round-trip。
- API 不可用、旁路、异常时的诊断与请求行为。

### 已知真实联调证据（2026-12-30 用户提供日志）

曾有一次真实运行记录：
- TwinTail v5.6.31 embedded runtime ready，API 暴露 187 项。
- `prepareRequest=function`。
- 本地 Gemini 兼容端点请求 HTTP 200，模型 `gemini-4-hydrogen`。
- 返回 `finish_reason=tool_calls`，工具调用 `submit_story_output` 成功由 yuedu 分镜流程解包。
- NovelAI 生图请求 HTTP 200，生成两张图。

这证明当次柏宝绘 Tag → 原版 prepareRequest → tool call → yuedu 解包 → 生图链路真实执行。**不能据此证明所有 tier、所有设置项或所有 provider 的完整兼容。**

### CI 与真实联调必须区分

CI/fixture 通过只证明对应自动化契约和构建通过；不能写成真实服务商联调成功。每次维护应记录：
- commit SHA、Actions run ID 和状态。
- 具体测试名称。
- 是否做浏览器端 UI/持久化测试。
- 是否做真实 provider 请求。
- 真实 provider 的协议、模型和成功/失败现象（不要记录密钥）。

## 11. TwinTail 升级操作流程

每次发现上游新版本，按以下顺序执行：

1. **锁定版本**：记录新版本号、上游文件来源、下载日期和内容 hash。
2. **源码差异**：对比 part-01 至 part-08；如果上游不再分块，先按函数/符号建立新旧映射。
3. **API 差异**：比较 `exposeApi()` 的公开方法、函数签名、参数和返回值；识别新增、删除、重命名和语义变化。
4. **默认值差异**：比较 `DEFAULTS` / `SETTINGS_SCHEMA` / 迁移逻辑；不要覆盖用户持久化设置。
5. **请求链差异**：比较 `prepareRequest`、`resolvePolicyForRequest`、`transformOutgoingRequestBody`、分类器、旁路条件和返回结构。
6. **宿主依赖差异**：检查 `initEmbedded`、storage、window/document、fetch、SillyTavern、事件、DOM 和定时器依赖。
7. **适配影响分析**：逐一映射到第 6–9 节的 yuedu 文件；标记无需改动、需改动、待确认。
8. **同步原版**：优先同步原版逻辑；仅对 yuedu 宿主副作用做最小必要隔离，并增加组装断言。不要为了方便重写原版策略。
9. **设置同步**：为新增原版功能增加 yuedu 设置入口；保留原版默认值、follow 语义和用户可选范围。
10. **回归测试**：先静态/单元/fixture，再浏览器 UI 与持久化，最后真实 provider 联调。
11. **更新本文**：更新版本、接口签名、默认值、文件位置、适配状态、测试证据和未完成项。
12. **交接同步**：同步更新 `PROJECT_HANDOFF.md` 的当前版本、commit 和后续工作。

### 升级差异记录模板

| 项目 | 旧版 | 新版 | yuedu 影响 | 处理/测试 |
|---|---|---|---|---|
| 版本 | v5.6.31 | 待填 | 基线变化 | 待执行 |
| API | 待对比 | 待对比 | 待定位 | 待验证 |
| defaults/schema | 待对比 | 待对比 | 设置 UI/迁移 | 待验证 |
| prepareRequest | 待对比 | 待对比 | 请求桥接 | 待验证 |
| provider 协议 | 待对比 | 待对比 | providerProtocols | 待验证 |
| 宿主生命周期 | initEmbedded | 待对比 | embedded host | 待验证 |

## 12. 当前已知边界与待持续审计

- 目前的版本基线是 v5.6.31；上游未来改版不能假定 API 稳定。
- 原版内部函数（非 `exposeApi()` 公开方法）不应视为稳定公共 API；可用于源码定位，但升级必须重新确认。
- 柏宝绘 Tag 有一次真实端到端证据；Char、Workflow、其他原版 tier 和全部设置项不因此自动获得“已验证”状态。
- Gemini/Anthropic/Responses 的桥接已有代码和 fixture；需按实际服务商与模型继续验证。
- yuedu 不执行任意未知工具调用。
- 不能将插件设置名、UI 标签或注释直接当作真实行为；必须追踪调用链。
- 旧版非 TwinTail 模块的停用与清理按 `PROJECT_HANDOFF.md` 的用户决定执行，不属于 TwinTail 升级时可擅自删除的范围。

---

## 变更记录

- 2026-12-30：建立 v5.6.31 接口地图，记录原版公开 API、源码定位、默认设置、宿主契约、provider 桥接、柏宝绘任务适配及升级流程。
