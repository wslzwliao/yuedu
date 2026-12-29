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
6. **展示** — `ImageLightbox.tsx` 展示分镜编号、原始 changes 和只读角色变更审核预览；`CharacterMemoryPanel.tsx` 管理连续性记忆锁定、删除和撤销。
7. **应用边界（尚未完成）** — ImageLightbox 目前只显示候选，没有“确认应用”写入动作；尚未把审核候选统一写入 CharacterCard 与 CharacterMemory，也没有跨两类资料的一致撤销事务。

## 已完成
- Reader request/response hook 已接入服务端 OpenAI 兼容代理链路。
- TwinTail BaiBai-Image 请求识别、兼容指令、JSON 解析和可选 function tool transport。
- 多帧拆分为独立队列任务；保存 storyboard batch/frame 编号和原始 changes。
- 真实预设字段支持：`positive_prompt`、`negative_prompt`、`char_captions[]`、`center`、`aspect`、`nl`；标签模式不把 nl 拼进 tags。
- 图片详情显示分镜编号、原始 changes 和只读角色审核预览。
- 角色审核只做精确 name/alias 匹配；歧义标记 ambiguous，新角色仅为候选；候选限制在全局角色和当前书籍角色，不跨书匹配。
- 角色记忆已有 IndexedDB 持久化、本地备份、锁定/解锁、按书删除；锁定会阻止自动 upsert 覆盖记忆字段。
- 角色记忆修订新增可选 before 快照及安全撤销；旧修订无快照时不提供撤销。
- 最近一次架构整理：将 TwinTail 角色变更审核从通用 `characterExtractor.ts` 独立到 `twinTailCharacterChanges.ts`，ImageLightbox 与测试统一引用新模块。

## 当前重点与未完成
1. 完成 TwinTail 角色变更的单一应用服务：唯一匹配需确认；歧义需人工选择候选；新角色需明确创建；锁定角色必须先解锁；字段按 CharacterCard / CharacterMemory 明确映射；应用结果需要可回滚。
2. 将 ImageLightbox 审核 UI 接到该服务，并在同一入口显示应用状态；避免每个组件各自直接写角色卡/记忆。
3. 增加应用/撤销测试，覆盖锁定、歧义、跨书隔离、新建、已有角色更新、失败回滚。
4. 检查角色提取与 TwinTail 应用是否存在重复写入/字段覆盖，统一通过服务层写入。
5. 完成用户本地模型、function tool、多分镜队列及图像端点端到端联调。

## 当前 Git 状态
- 仓库：`wslzwliao/yuedu`
- 工作分支：`feature/twintail-reader-adapter`
- 当前分支头：`b41d91d89e3819a578ef45cd05183fe1752d2937`
- PR #7：<https://github.com/wslzwliao/yuedu/pull/7>，保持 Draft/open；未合并。
- PR base 曾落后 main；同步前需重新比较并谨慎处理 diverged 状态。未经用户明确授权，不合并 PR、不修改 main。
- 最近架构整理 CI：<https://github.com/wslzwliao/yuedu/actions/runs/52561560315>（提交后检查中；最终结果待确认）。
- 用户本机未启动项目；本地真实模型/生图服务联调尚未完成。

## 重要约束
- 只支持 TwinTail BaiBai-Image；不加入其他生图插件。
- 不执行酒馆脚本，不依赖酒馆运行环境。
- 不让模型输出直接写角色资料；必须有用户确认。
- 锁定仅保护自动/模型资料覆盖；用户仍可手动管理与解锁。
- 不因为名字相似而模糊匹配角色；ambiguous 必须人工消歧。
- 每隔几个对话更新本文件，记录目标、当前实现、CI、下一步。
