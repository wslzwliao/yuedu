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
- 上传文件本身没有包含完整 BaiBai-Image 提示词预设，也没有定义 `changes` 字段的具体 schema；不能擅自推断 changes 的字段含义。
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

1. `changes` 的真实 schema 未在上传脚本中定义。当前安全做法是原样保留、可查看，不自动写入角色卡。
2. yuedu 已有角色卡合并能力（`src/lib/characterExtractor.ts`）和角色连续性记忆（`src/lib/characterMemory.ts`），但需要拿到真实 BaiBai-Image preset 的 changes 示例，才能设计确定性的映射和冲突策略。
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

1. 检查 `d6570c9` 后的 GitHub Actions，修复可能的类型/构建问题。
2. 检查图片详情 UI 与 recipe 持久化是否完整；补测试确认 `changes` 跨队列到图片详情无损。
3. 查找/请用户提供实际使用的 BaiBai-Image 提示词预设（不是当前上传的酒馆脚本 JSON），取得真实 `changes` 样例。
4. 根据真实 schema 设计安全映射：匹配角色（name/aliases/id）、字段白名单、锁定记忆优先、变更审阅/撤销；禁止模型输出直接覆盖用户锁定资料。
5. 在 yuedu 本地启动后，以用户配置的模型和图像端点进行端到端联调。先测普通 JSON，再测 function tool，再测两帧分镜。
6. 更新本文件与 PR 描述；经用户确认后再考虑同步 main 或合并 PR。

## 对用户的阶段性说明

- 用户不需要安装 Tampermonkey 或打开其他模型网页。
- 当前开发在 GitHub 分支上进行；没有在用户本机实际启动 yuedu，也没有完成其本机服务联调。
- 用户希望每隔几个对话收到一次简洁的进度检查点，并确认目标、现状、后续计划。
