# yuedu × TwinTail 项目交接记录

> 本文件是开发进度检查点。每完成几个对话或一个功能阶段后更新，方便新对话继续工作。

## 目标

- 最终只启动本地 yuedu 阅读器，不依赖外部模型网页、SillyTavern 或 Tampermonkey。
- 将用户上传的“双马尾 v5.6.31”中与 BaiBai-Image（柏宝绘）相关的请求增强、多分镜输出协议移植为 yuedu 原生能力。
- 尽量保留第三方原有预设输出协议；不修改、不安装、不加载第三方脚本。
- 多分镜一次规划、拆成独立图片任务并进入 yuedu 队列。
- 当前范围只适配双马尾 BaiBai-Image，不扩展到其他生图插件。

## 原始文件审查结论

- 上传文件 `-_v5.6.31.json` 是 SillyTavern 酒馆脚本配置对象，含约 5.2 MB JavaScript 脚本内容。
- 它依赖酒馆宿主环境（上下文、扩展设置、脚本按钮/面板等），不是可直接安装到 yuedu 的通用插件 API。
- 文件中的 BaiBai-Image 分支规定输出包含 `images/pages` 与 `changes` 的 JSON，并可通过 `submit_story_output` 合成工具交付。
- 后续用户补充上传 `inkframe-presets (1).json`，其中 `preset-twintail-storyboard` 是真实的柏宝绘分镜预设，已补齐分镜字段和 `changes.characters[]` schema；早期“changes schema 未知”的结论已过时。
- 它不是图像生成引擎，也没有可直接由 yuedu 执行的 ComfyUI workflow。yuedu 仍需使用自己的模型配置、提示词预设和图像端点。

## 已完成

- 请求/响应 Hook：`src/lib/readerRequestAdapter.ts`，并接入 `server.ts` 的 OpenAI 兼容代理链路。
- TwinTail BaiBai-Image 请求识别和提示词兼容适配：`src/lib/twintailIllustrationAdapter.ts`。
- 解析 `images/pages`，提取各帧正面/负面提示词、caption、原始字段，并保留 `changes`。
- 多分镜拆分为独立 QueueTask，包含 batch/frame 编号；`changes` 随任务保存到最终 Illustration recipe。
- 新增可选 `submit_story_output` function-tool 传输，支持 OpenAI Chat Completions、OpenAI Responses、Anthropic、Gemini 协议；仅对明确识别的 TwinTail BaiBai-Image 请求生效。
- 新增「双马尾接入」设置页和工具传输开关。开关默认关闭；不启用时仍可解析普通 JSON 输出。
- 本轮在图片详情中显示分镜编号，并可展开查看该批次原始 `changes` JSON。UI 明确说明：原始数据仅留存，尚未自动应用到角色卡。
- 添加 reader adapter / TwinTail tool transport 测试。
- 最新已验证 CI 的提交 `2a0f0c579047ccf14c2c68f7651a2a0f53f602b2`：TypeScript、核心测试、安全测试、reader adapter tests、生产构建均通过。
- 最新额外 UI 更新：`d6570c95a3a9e22f801feb13c0e0f23f260087a6`（图片详情展示 changes）；GitHub Actions run `52554270238` 已通过 TypeScript、全部测试和生产构建。

## 当前未完成 / 风险

1. 新预设字段已接入现有解析和图像 API；仍需本地真实模型与图像服务完成端到端验证。
2. `changes.characters[]` 已有只读审核预览和精确匹配分类；尚未实现用户确认后的写入/撤销流程。
3. 仍需用用户实际配置的模型服务验证 Function Calling 和 tool response 端到端链路。
4. 仍需用用户实际图像服务验证多帧生成、队列执行、图片保存和 recipe 恢复。
5. 目前不移植酒馆其他脚本功能，也不执行外部 ComfyUI workflow。

## 分支 / PR

- 仓库：`wslzwliao/yuedu`
- 工作分支：`feature/twintail-reader-adapter`
- 项目交接文档：`PROJECT_HANDOFF.md`（本文件）。最新记录提交：`e20206ad9f65890b1b6defac2a507b5cc09d1457`。
- PR #7：<https://github.com/wslzwliao/yuedu/pull/7>
- PR 保持 Draft / open，尚未合并。
- 之前 compare 显示分支比 main ahead 72、behind 1；PR base SHA 曾为旧 main `a0d10d40...`。合并前必须重新检查 main、同步分支并处理冲突；未获用户授权不得合并。

## 下一步（按顺序）

1. 为只读角色变更预览补齐测试并确保 CI 全绿；分类只允许精确名称/别名匹配，匹配多条时标记歧义，新角色只作为候选。
2. 设计用户确认后的角色卡写入与撤销：CharacterCard 目前只持有外貌/别名/备注，gender/personality/history/status 需谨慎映射到现有角色记忆存储，不能丢字段或写错位置。
3. 在 yuedu 本地启动后，以用户配置的模型和图像端点做端到端联调。先测普通 JSON，再测 function tool，再测两帧分镜。
4. 经用户确认后再考虑同步 main 或合并 PR。

## 对用户的阶段性说明

- 用户不需要安装 Tampermonkey 或打开其他模型网页。
- 当前开发在 GitHub 分支上进行；没有在用户本机实际启动 yuedu，也没有完成其本机服务联调。
- 用户希望每隔几个对话收到一次简洁的进度检查点，并确认目标、现状、后续计划。


## 2026-12-29 补充：真实柏宝绘预设已收到

- 用户补充上传 `inkframe-presets (1).json`，顶层 `version: 1`、共 7 套预设；本项目仅采用 `preset-twintail-storyboard`，不导入其他预设。
- 分镜位于 `images[]`（兼容 `pages[]`）。单帧字段：`position`、`caption`、`aspect`、`positive_prompt`、可选 `nl`、`negative_prompt`、`char_captions[]`。
- `char_captions[]` 元素：`name`、`caption`、可选 `nl`、`center: {x, y}`。
- 角色变化位于 `changes.characters[]`，字段包括 `name`、`aliases[]`、`appearanceTags`、`gender`、`personality`、`history`、`status`、`note`。
- 预设要求通常 1–4 帧；单一可见瞬间保持 1 帧，只有明显镜头/动作阶段/空间转换才拆分。正文是画面唯一事实来源；角色档案只用于消歧和持续状态。
- `positive_prompt` 是英文 Danbooru 标签；`nl` 只在自然语言模式启用时输出。`aspect` 取 `portrait` / `landscape` / `square`，缺省按 portrait。
- `changes.characters[]` 只用于新角色或永久外貌/专属称呼变化，不应把临时表情、动作写成永久角色信息。
- 当前代码状态：parser 已能读取 `positive_prompt` / `negative_prompt`，但尚未把 `char_captions[]`、`center` 和 `aspect` 完整映射到 QueueTask/API；changes 仅保留原始 JSON，尚无角色审核写入 UI。
- 最新分支比较：`feature/twintail-reader-adapter` 相对 `main` ahead 75、behind 1，状态 diverged。不要直接合并；先处理 main 的 1 个新提交并复查冲突。
- 当前工作分支仍为 `feature/twintail-reader-adapter`，PR #7 保持 Draft/open，未合并；本次更新后继续以真实预设 schema 为开发基准。


## 2026-12-29 补充：真实预设字段适配与验证

- `parseTwinTailStoryboardOutput(raw, allowNl)` 新增模式参数；标签模式不再把可选 `nl` 自然语言误拼入 Danbooru tags，自然语言模式才合并 `nl`。
- 队列生成、空输出判断和本地模型路径均按当前 `promptMode` 传递该参数。
- 已确认每帧原始对象会交给现有 `parseLlmPromptOutput`；该解析器原本就支持 `char_captions`、角色 `center: {x,y}`（归一化并限制在 0–1）和 `aspect`，队列随后将坐标传入生图请求，服务端 NovelAI v4+ 逻辑会生成 `centers` / `use_coords`。
- 测试 fixture 已改为真实预设字段：`positive_prompt`、`negative_prompt`、`char_captions[]`、`nl`、`center`、`aspect`；新增 tags-only 模式断言，确认 `nl` 不会污染标签，同时确认中心坐标与比例保留。
- 最新代码提交：`89dbae76a0cac8baf1e2c826eb8033aad70f80ac`。
- GitHub Actions run [#52556617386](https://github.com/wslzwliao/yuedu/actions/runs/52556617386) 已通过：TypeScript check、核心测试、审计测试、提示词安全测试、现有 audit filter 测试、reader adapter 测试、生产构建。
- PR #7 描述已更新为真实预设 schema 和当前实现边界；仍为 Draft/open，未合并。
- 当前剩余重点：设计 `changes.characters[]` 的可审核角色卡预览/确认流程；不要直接写入角色卡。之后再做用户本机模型与图像端点端到端联调。


## 2026-12-29 补充：角色变更审核预览

- 新增 `buildTwinTailCharacterChangeReview(changes, existingCharacters, bookId)`，只读取 `changes.characters[]`，仅按不区分大小写的完整 name/alias 相等匹配，不做模糊匹配。
- 预览分类为 `matched`（唯一匹配）、`new`（无匹配，新角色候选）、`ambiguous`（多个候选，必须人工消歧）；只搜索全局角色和当前书籍角色，不跨书匹配。
- 字段按白名单读取：name、aliases、appearanceTags、gender、personality、history、status、note；字符串有长度限制，泛称 alias 会过滤。
- 图片详情现显示待审核字段预览和原始 JSON；该 UI 只展示，不写入角色卡。角色卡写入和撤销还未实现。
- 增加测试覆盖唯一匹配、别名匹配、歧义匹配、新角色候选、跨书隔离和无效数据。
- 当前代码验证：Actions run [#52557405930](https://github.com/wslzwliao/yuedu/actions/runs/52557405930) 正在运行；此前两次尝试失败原因是 helper commit 未进入最终分支头，现已将 helper 正式补入分支并重新触发 CI，最终结果待确认。
- 最新代码提交（helper 正式进入分支）：`bebf7a80577bcf436a0700a77da6ed366d1051fa`。
- PR #7 仍为 Draft/open，未合并；PR 描述已补充只读审核预览能力。
