# yuedu × TwinTail 项目交接记录

## 目标与范围
- 最终只启动本地 yuedu 阅读器；不依赖 SillyTavern、Tampermonkey 或外部模型网页。
- 只适配用户提供的 TwinTail BaiBai-Image / 柏宝绘分镜预设，不加载或移植其他生图插件。
- 一次生成 1–4 个分镜规划，再拆为独立图片任务进入 yuedu 队列。
- 保留原预设 `images/pages`、`changes.characters[]` schema；正文是画面事实来源，角色档案仅用于消歧和持续状态。
- 模型提出的角色变更不得自动写入，必须由用户审核确认。

## 架构职责（当前统一口径）
1. **请求适配** — `readerRequestAdapter.ts` + `twintailIllustrationAdapter.ts`：识别 TwinTail BaiBai-Image 请求、补充兼容约束；可选 `submit_story_output` tool carrier。
2. **协议传输** — `providerProtocols.ts` + `server.ts`：按 OpenAI Chat Completions / Responses、Anthropic、Gemini 传输 function tool；仅对识别出的 TwinTail 请求生效。
3. **分镜解析与队列** — `twintailIllustrationAdapter.ts` 解析原始结果；`queueManager.ts` 将每帧拆为独立 QueueTask，保存 batch/frame 信息、提示词、角色槽位、比例和原始 changes。
4. **角色变更审核** — `twinTailCharacterChanges.ts`：专门负责从 changes 构建只读审核候选，按完整名称/别名精确匹配，分类 matched/new/ambiguous。它与常规章节角色提取 `characterExtractor.ts` 分离。
5. **角色资料与连续性记忆** — `CharacterCard` 保存名称/别名/外貌标签/备注；`characterMemory.ts` + `db.ts` 保存按书籍隔离的 gender/appearance/personality/history/status、锁定状态和修订记录。角色记忆入口在「配置 → 角色卡 → 选择小说 → 页面底部」。
6. **展示与审核** — `ImageLightbox.tsx` 展示分镜编号、原始 changes，并提供逐条角色变更确认/应用/撤销；`CharacterMemoryPanel.tsx` 管理连续性记忆锁定、删除和单条记忆修订撤销。
7. **角色变更应用事务** — `twinTailCharacterChanges.ts` 现已提供统一审核应用与撤销服务；ImageLightbox 提供逐条确认、歧义候选选择、新角色显式创建、锁定提示和撤销入口；App 协调 IndexedDB 原子持久化，并将同一 storyboard batch 的应用/撤销状态同步到全部分镜图片。持久化前还会在同一 IndexedDB 事务内重新校验受影响角色卡/记忆快照和锁定状态，避免审核期间并发锁定或编辑被覆盖。

## 已完成
- Reader request/response hook 已接入服务端 OpenAI 兼容代理链路。
- TwinTail BaiBai-Image 请求识别、兼容指令、JSON 解析和可选 function tool transport。
- 从用户提供的 `inkframe-presets (1).json` 中只抽取 `preset-twintail-storyboard`，保存为 `src/lib/twinTailPreset.ts` 并加入 `DEFAULT_PRESETS`；未导入其余六个预设。
- 多帧拆分为独立队列任务；保存 storyboard batch/frame 编号和原始 changes。
- 最近运行链路检查修复：分镜任务明确继承当前选定的生图 endpointId/endpointName；TwinTail 首次响应无效时不会再调用通用单图提示词兜底；TwinTail 专属系统指令不再混入通用角色自动同步模板，避免改变插件输出协议；超过 4 帧的响应会明确报错并拒绝入队。
- `hydrateDatabase()` 新增 `builtInPresetsV5Seeded` 迁移：为已有用户数据库增量安装 TwinTail 预设，不覆盖用户预设、不改变当前启用预设。
- 「配置 → 双马尾接入」新增一键启用 TwinTail 预设入口，并说明无需安装酒馆脚本。
- 生图端点增加原生角色槽位能力校验：只有 NovelAI 兼容格式 + NAI 4/4.5/5 才允许传递 `char_captions[]`；不兼容的 simple / OpenAI Images / Latent async 格式或旧模型会明确报错，避免静默丢失角色槽位。Latent 服务可切换其 NovelAI 兼容格式。
- 修复任务分类优先级：TwinTail 专用角色规划 prompt 同时包含「角色档案」与插图意图，旧分类器会误判为角色提取，导致服务端请求 hook 不注入适配指令；现已让明确的插图/分镜意图优先分类，并新增回归测试。
- TwinTail 每帧 `aspect` 强制优先于用户画风方案固定比例；帧级 `negative_prompt`、`char_captions[]`、`center`、`width/height` 均沿独立 QueueTask 传递；生成结果保存到 IndexedDB recipe 和图库，并保留 batch/frame/changes 元数据。
- 分镜解析不再过滤无效帧后继续生成部分结果；若 `images/pages` 数组含格式错误帧，整批规划失败并明确报错，避免静默漏帧。
- 多帧任务由独立 QueueTask 运行，单帧失败只标记该帧 error，队列继续处理同批其他帧。
- 真实预设字段支持：`positive_prompt`、`negative_prompt`、`char_captions[]`、`center`、`aspect`、`nl`；标签模式不把 nl 拼进 tags。
- 本轮 CI：内置预设/一键启用/数据库迁移运行 `52568201617`、`52568156349`、`52568086331`（success）；无效分镜不降级单图运行 `52567819327`（success）；角色槽位端点兼容校验与测试运行 `52568526998`、`52568555552`（success）；逐帧比例修复运行 `52568656970`（进行中）。
- 图片详情显示分镜编号、原始 changes，并已接入逐条审核、应用和撤销 UI。
- 角色审核只做精确 name/alias 匹配；歧义标记 ambiguous，新角色仅为候选；候选限制在全局角色和当前书籍角色，不跨书匹配。
- TwinTail 角色变更统一应用服务已完成：matched 必须逐条确认；ambiguous 必须明确选择候选；new 必须勾选明确新建；再次校验目标属于全局或当前书籍；连续性记忆锁定时拒绝应用。
- 角色字段映射已统一：CharacterCard 更新别名/外貌标签/备注；CharacterMemory 更新性别/外观/性格/经历/状态。已有角色保留原 canonical name，并把模型给出的不同名称补为别名。
- 角色卡、连续性记忆和同一 storyboard batch 全部图片上的 undo token 通过同一个 IndexedDB readwrite transaction 原子保存；一组分镜只应用一次，任意同组图片详情都能撤销。撤销同时恢复角色卡和记忆/删除本次新建记录。若应用后角色又被编辑，撤销会拒绝覆盖后续修改。
- TwinTail 分镜响应明确绕过通用 `parseCharacterUpdatesFromRaw` 自动角色同步路径；`changes.characters[]` 只保留审核预览和用户确认应用，不会在分镜规划阶段自动写角色卡或连续性记忆。
- ImageLightbox 已加入逐条勾选、ambiguous 下拉选择、new 显式创建、锁定说明、应用按钮和撤销按钮；读取锁定状态完成前禁止应用，读取失败时明确提示；App 是唯一协调持久化的入口。
- TwinTail 角色资料保存会在 IndexedDB readwrite transaction 内核验当前角色卡和连续性记忆是否仍等于审核时快照，并再次检查锁定状态；并发编辑/锁定会中止事务，不覆盖新数据。
- 删除最后一张承载 undo token 的分镜，或批量删除整组已应用分镜前，会提示撤销入口将被删除，角色资料不会自动回滚。
- 新增应用/撤销测试：已有角色更新、新角色创建、歧义选择、锁定拒绝、跨书拒绝、撤销 existing/new、后续编辑冲突保护、无效选择失败不写入。
- 角色记忆已有 IndexedDB 持久化、本地备份、锁定/解锁、按书删除；锁定会阻止自动 upsert 覆盖记忆字段。
- 角色记忆修订新增可选 before 快照及安全撤销；旧修订无快照时不提供撤销。
- 最近一次架构整理：将 TwinTail 角色变更审核从通用 `characterExtractor.ts` 独立到 `twinTailCharacterChanges.ts`，ImageLightbox 与测试统一引用新模块。

## 当前重点与未完成
1. 等待最新 CI 验证任务分类优先级与实际内置预设自动识别测试。
2. 已补充 OpenAI Chat Completions、OpenAI Responses、Anthropic、Gemini 四种 tool response fixture，验证 `submit_story_output` 均可归一化并还原完整分镜 JSON；等待最新 CI。
3. 本地端到端联调：启动 yuedu，验证真实模型、function tool（如启用）、1–4 帧规划、逐帧队列和 NovelAI 兼容生图端点。
4. 不扩展其他插件；不合并 PR #7、不修改 main，除非用户明确授权。

## 当前 Git 状态
- 仓库：`wslzwliao/yuedu`
- 工作分支：`feature/twintail-reader-adapter`
- 工作分支：<https://github.com/wslzwliao/yuedu/tree/feature/twintail-reader-adapter>（最新代码提交：`a93bbdbec37facba7b49f1cc79c13ead8bece089`；等待四家 provider tool response fixture CI）
- PR #7：<https://github.com/wslzwliao/yuedu/pull/7>，保持 Draft/open；未合并。
- PR base 曾落后 main；同步前需重新比较并谨慎处理 diverged 状态。未经用户明确授权，不合并 PR、不修改 main。
- 角色事务、并发锁定/编辑保护及锁定状态加载 UI CI：<https://github.com/wslzwliao/yuedu/actions/runs/52564707277>（success；TypeScript、Reader adapter tests、生产构建通过）。删除最后撤销入口的确认保护 CI：<https://github.com/wslzwliao/yuedu/actions/runs/52564982015>（success）。TwinTail 绕过通用自动角色同步的 CI：<https://github.com/wslzwliao/yuedu/actions/runs/52565084629>（success）。分镜端点继承、1–4 帧校验、无效 JSON 不降级及 reader adapter 测试的最新 CI：<https://github.com/wslzwliao/yuedu/actions/runs/52565902459>（success；TypeScript、核心/集成/安全测试、Reader adapter tests、生产构建全部通过）。
- 用户本机未启动项目；本地真实模型/生图服务联调尚未完成。

## 重要约束
- 只支持 TwinTail BaiBai-Image；不加入其他生图插件。
- 不执行酒馆脚本，不依赖酒馆运行环境。
- 不让模型输出直接写角色资料；必须有用户确认。
- 锁定仅保护自动/模型资料覆盖；用户仍可手动管理与解锁。
- 不因为名字相似而模糊匹配角色；ambiguous 必须人工消歧。
- 每隔几个对话更新本文件，记录目标、当前实现、CI、下一步。
