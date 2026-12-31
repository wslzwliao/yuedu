# yuedu 项目交接记忆

> 本文件是仓库内的开发交接记录，供后续维护和跨对话继续开发时查阅。只记录代码结构、接口契约、重要决策和待办，不记录 API Key、个人凭据或其他秘密。
> 更新代码接口或公共功能时，应同步更新本文件；若信息过期，以当前源码为准，并在核实后修订本文。

## 项目目标与维护原则

- yuedu 是独立网页小说阅读与插图提示词生成工具。
- 插图提示词生成以 TwinTail v5.6.31 原版运行时适配为重点；尽量由 yuedu 适配原版，不随意改动插件原有策略。
- 不主动删除原版已有功能，不擅自改变默认值或策略逻辑。
- 不把普通提示词请求伪装成柏宝绘任务；是否进入插件路径由原版识别和策略决定。
- 自动翻页/每章本地直发与 AI 提炼提示词是两条不同路径，新增功能必须明确覆盖范围。
- 用户侧说明使用中文名称；源码文件名可括号补充，不要求用户理解代码结构。
- 真实服务商 API 联调必须明确区分代码测试、模拟测试与用户真实凭据下的端到端测试。

## 核心生图链路

### AI 提炼提示词

1. 阅读器中的手动选区、启用 AI 提炼的自动章节/翻页任务，调用主程序传入的 `onEnqueueFromSelection`。
2. 主程序（`src/App.tsx`）调用 `imageQueue.enqueueFromSelection(input)`。
3. 图片队列管理器（`src/lib/queueManager.ts`）保存 `BackgroundExtractInput`，再执行 `runExtraction(task)`。
4. `runExtraction` 整理正文、前后文、角色卡和章节人物记忆。
5. `compilePresetMessages()`（`src/lib/promptBuilder.ts`）编译预设；`ensureSelectionInMessages()` 确保目标正文存在。
6. 请求经 `prepareTwinTailClientBody()`、`fetchAiWithRotation()` 发出；响应经 `processTwinTailResponse()` 解码，再由 `parseLlmPromptOutput()` 解析。
7. TwinTail 柏宝绘分镜由 `parseTwinTailStoryboardOutput()` 解析并扩展为多张队列任务；普通输出生成单张任务。
8. 最终图片请求、轮换、重试、压缩、保存统一由 `imageQueue` 处理。

### 本地直发（不调用提示词模型）

- 自动选段在 `src/lib/autoIllustrator.ts` 使用 `generateAutoParagraphPayload()` 和 `buildDirectRawPrompt()` 本地生成提示词。
- 阅读器将 payload 交给主程序的 `onEnqueueImage`，再由 `imageQueue.enqueue(payload)` 进入统一图片队列。
- 本地直发不经过预设编译、AI 提炼、TwinTail 提示词请求增强。
- AI 提炼失败/缺少 AI 配置时，队列内存在原文直发兜底；这是 AI 提炼失败后的 fallback，不等于主动选择的本地自动直发。

### 其他入口

- 画风方案预览：主程序构造临时书籍/章节，再调用 `enqueueFromSelection`，带 `previewOnly`。
- 智能重绘：`src/App.tsx` 的 `handleRegenerateFromLightbox`；thinking 模式重新调用 `enqueueFromSelection`，直接编辑模式调用 `enqueue`。
- 普通重绘（直接修改提示词）不重新调用 AI 提炼。
- `src/components/PromptActionSheet.tsx` 当前没有在主程序/阅读器挂载链中找到引用；保留文件，不因未挂载而擅自删除。

## 重要接口与模块

| 模块 | 关键接口/职责 | 注意事项 |
|---|---|---|
| `src/lib/queueManager.ts` | `imageQueue.enqueue()`、`enqueueFromSelection()`、`setEndpointsProvider()`、`setOpenAiConfigProvider()`、`setCharactersProvider()`、`setCharacterUpdatesHandler()` | 所有图片任务最终汇入此处；提示词提炼只在 `enqueueFromSelection` 路径发生。 |
| `src/lib/promptBuilder.ts` | `compilePresetMessages()`、`ensureSelectionInMessages()`、`parseLlmPromptOutput()`、`splitMatchedCharacters()` | 预设模板编译、角色注入、提示词输出解析。角色固定视觉文字已在预设编译层独立注入。 |
| `src/lib/directRawPrompt.ts` | `buildDirectRawPrompt()` | 本地直发提示词组合；不属于 AI 提炼共用路径。 |
| `src/lib/autoIllustrator.ts` | `generateAutoParagraphPayload()`、章节/翻页自动选段 | 仅本地选段与提示词生成，不调用 LLM。 |
| `src/lib/characterExtractor.ts` | `buildCharacterSyncInstruction()`、`parseCharacterUpdatesFromRaw()`、`mergeCharacterDrafts()` | 普通角色资料同步；普通自带 AI 提炼请求附带，主程序自动保存匹配角色资料。当前已包含中文外貌介绍、固定视觉特征和服装档案的字段级补全。 |
| `src/lib/twinTailClientRequest.ts` | `prepareTwinTailClientBody()`、`processTwinTailResponse()` | TwinTail 原版请求准备与响应解码适配。 |
| `src/lib/twinTailIllustrationAdapter.ts` | 柏宝绘任务识别、分镜输出解析与校验 | 仅对识别出的柏宝绘任务使用分镜协议。 |
| `src/lib/twinTailCharacterChanges.ts` | TwinTail 分镜角色变化审核、应用、撤销 | 分镜 changes 需用户审核，不走普通角色自动同步。 |
| `src/lib/db.ts` | IndexedDB 与 KV 持久化 | 角色卡通过 `saveKV('characters', ...)` 保存。 |
| `src/App.tsx` | 页面挂载、状态、角色卡持久化、队列接线 | `handleApplyCharacterUpdates` 当前会自动合并普通角色提取结果。 |

## 角色资料与记忆边界

- 角色卡：稳定外貌、英文生图标签、固定视觉文字/纹身/符文/印记。
- 固定视觉文字字段：`CharacterCard.visualTextDetails`；通过 `compilePresetMessages()` 注入 AI 提炼提示词，并由 `buildDirectRawPrompt()` 注入本地直发。
- 章节记忆：章节级配图选段与视觉事件；每章生图时本地整理，不额外调用 AI。
- 普通角色连续性记忆：`characterMemory`，记录人物动态状态与经历。
- TwinTail 蜀山 NPC Memo：插件原版人物长期记忆，不是破限功能。
- TwinTail 分镜角色变化：保留在插图 recipe 的 `storyboardChanges`，经专门审核面板处理。
- 固定视觉特征的旧版 `visualTextChanges` 待确认机制属于历史实现。当前普通自带 AI 提炼通路改为在正文明确已有纹身/淫纹/胎记/符文等固定特征时，直接补入 `characters[].visualTextDetails` 并随角色卡自动保存；TwinTail 原生分镜 changes 仍维持独立审核，不能混为一条通道。

## TwinTail 适配要点

- 柏宝绘任务识别应尊重原版 `classifyBaiBaiBookRequest` / `isMainGenerationRequest` 等原版逻辑，不要把所有请求强制标记为插件任务。
- `prepareTwinTailClientBody` 的 `prepared` 和 `passthrough-clean` 都要使用原版返回的 body；`bypass` / `lrl-skip` 保留旁路语义。
- 响应若有 request context，使用 `processTwinTailResponse(requestId, content)`；它按原版 `summary.outputArmor` 控制 StreamingUnmasker。
- 手动选区和队列 AI 提炼已接入 TwinTail；角色提取、翻译等辅助请求不能伪装成柏宝绘任务。
- 正文路径的 Jailbreak、额外注入、原生思维引导开关与插件路径开关分离，默认值应遵循 TwinTail 原版。
- TwinTail 多分镜输出必须经过原版协议识别、解析与校验，不可退化成普通单图提示词。

## 近期已确认的项目决策

- 预设导出只导出当前选中的单个预设。
- 翻译支持自动切换免费在线服务、已配置的 LibreTranslate、自定义翻译 API、主 AI 配置后备；自定义翻译 API 的模型列表复用 `/api/proxy/openai-models`。
- 章节记忆只随每章生图创建；普通翻页/手动选区不创建。
- 固定纹身/文字：当前普通自带 AI 提炼通路在正文有明确依据时自动补录/更新；未提及或被衣物遮挡不删除。TwinTail 原生 changes 仍保留插件原有审核机制。
- 通用年龄一致性规则：AI 提炼提示词编译后追加独立 user 指令；本地直发也将同一规则加入提示词。必须遵循小说正文和角色卡明确的年龄/发育阶段，不得擅自成年化或幼龄化；年龄不明时不编造成年年龄或成熟外观；预设风格不得覆盖角色原有年龄和体型设定。
- 本次视觉档案检测范围限定为 AI 提炼提示词的请求；主动本地直发不接入，不额外增加 AI 请求。

## 测试与验证

- `npm run lint`：TypeScript 检查。
- `npm run build`：生产构建（会先组装 TwinTail 内嵌运行时）。
- `npm run test:core`
- `npm run test:reader-adapter`
- `npm run test:twintail-client-request`
- `npm run test:request-pipeline`
- `npm run test:chapter-memory-history`
- `npm run test:auto-selection`
- GitHub Actions 的通过只代表仓库自动化检查通过，不代表用户自己的模型 API 已端到端联调。

## 后续维护规则

1. 新增/修改公共接口、请求链、队列入口、持久化字段、插件适配时，同步更新本文件。
2. 记录接口真实参数、返回值、调用者、覆盖范围和旁路行为；不要只记录函数名。
3. 记录测试脚本和验证结果；区分 mock 测试与真实服务商测试。
4. 不记录密钥、令牌、用户隐私或临时会话信息。
5. 不确定的旧模块是否废弃时先标注“未发现当前调用”，不要擅自删除。


## 自动翻页生图行为调整（待 CI 验证）

- AI 提炼模式（`autoGenUseAiPrompt=true`）下，自动选段不再因视觉评分未达阈值而直接返回空结果；在评分候选未命中时，从当前扫描窗口倒序寻找最近出现女性角色的正文段落作为兜底，再由提示词模型结合紧邻前后文推断她当前合理的动作或状态。
- 该兜底仅用于 AI 提炼模式，不改变本地直发的评分筛选策略；仍尊重词库硬性跳过项、标题/系统注释、纯对白/长对白限制及女性主体判断。
- 自动翻页和自动每章生图的成功、无候选等普通状态不再弹提示；配置错误等实际错误仍提示。手动补图提示保留。
- 翻页自动生图目前只在分页模式工作；只统计向前首次到达的新页，达到设置间隔（默认 5 页，范围 1–20）后触发；目标为当前页数加提前页数，扫描目标页前后页，并可向后续正文/下一章开头扩展。滚动模式不触发此机制。


## AI 自动选段兜底：剧情推断女性当前动作

- `pickBestFemaleScene()` 在 AI 自动提炼模式评分未达标时，按候选窗口从近到远寻找最近出现女性角色的正文段落；目标段落必须能识别出女性线索，角色卡匹配可补充身份，不再要求先命中视觉评分词。
- 兜底选择返回 `requiresContextualInference` 标记，经 `AutoEnqueuePayload` 传到阅读器。阅读器只在 AI 提炼模式下把 `【自动选段剧情推断模式】` 及专用要求追加到 `userWish`；`ensureSelectionInMessages()` 会切换前后文说明，`STRICT_SCENE_BOUNDARY_INSTRUCTION` 也只在该标记出现时允许模型结合紧邻前后文推断女性角色当前合理动作/状态。
- 明确成年角色可优先采用性感、妩媚、有吸引力的审美表达；年龄不明或可能未成年角色不得性感化或擅自成年化。不得凭空添加脱衣、性行为或改变剧情结果。
- 这项推断不作用于本地直发生图；没有 AI 提炼时仍按原本地策略。词库硬拦截、标题/系统注释、纯对白等排除仍保留。

- 自动生图 AI 兜底模式通过 `【自动选段剧情推断模式】` 标记，允许模型利用紧邻前后文推断最近女性角色当前合理动作；`STRICT_SCENE_BOUNDARY_INSTRUCTION` 仅对这个显式模式开放剧情连续性推断，仍禁止凭空创造新事件或改写地点/结果。明确成年女性可按剧情采用性感审美；年龄不明或未成年角色保留原作年龄与体型，不得推定成年或性感化。


## 画风方案与生图接口绑定

- 每个 `ImageScheme.endpointId` 是该画风方案的接口绑定；`resolveSchemeEndpoint()` 在 `src/lib/schemeEndpoint.ts` 统一解析。
- 画风预览：有绑定时必须使用绑定的已启用接口；绑定接口不存在、禁用或 URL 为空时直接提示，不得回退到全局当前接口。未绑定时才跟随全局当前接口/首个可用接口。
- 队列再次校验方案绑定，防止调用方传入的全局接口覆盖方案接口。
- `previewOnly` 任务严格固定到指定 endpointId，不参与轮换/故障转移；若该接口不支持当前模型或在排队期间失效，任务报错，不会悄悄发往其他服务商。普通生图任务仍遵循现有接口轮换策略。
- 核心测试覆盖两个画风绑定不同接口、绑定接口禁用不回退、未绑定时跟随默认接口。


## 画风预览结果隔离修复

- 画风预览图和预览任务 ID 必须按 `ImageScheme.id` 分别保存，不能使用全局单一图片/任务状态；否则每个画风卡片都会渲染最后一次生成的同一张图。
- `QueueTask.previewSchemeId` 在 `enqueueFromSelection()` 的 `previewOnly` 任务中记录归属方案；队列完成后，`App.tsx` 按该 ID 写入对应预览图。TwinTail 分镜预览拆分成帧任务时也必须保留该归属 ID。
- `ConfigView` 每张方案卡只读取 `schemePreviewImages[scheme.id]` 和 `schemePreviewTaskIds[scheme.id]`。重新生成某方案只清空该方案旧图，不影响其他方案。


## 默认画风方案收敛为两套

- 内置画风只保留「半写实动漫厚涂」与「日系漫画彩页」，其余旧内置风格全部从默认列表移除；用户自建的其他画风方案继续保留。
- 两套均使用 NovelAI 4.5 Full、Latent 默认接口绑定、竖版 832×1216 与 Tag 模式；风格提示词分别强化半写实厚涂的笔触/皮肤/材质/电影光影，以及漫画彩页的墨线粗细/网点阴影/色块/封面构图。
- 两套均补充高质量与插画完成度标签（如 masterpiece、best quality、very aesthetic、absurdres、anime coloring、official art/cover art），并加入 `nsfw`、`detailed anatomy` 等可用于成人向画面的通用标签。成人向/性感或露骨场景仅允许明确成年角色；年龄不明或未成年角色不得被提示词改成年或性化。负面词不全局排斥 child/underage，避免普通剧情中儿童角色也被误删。
- IndexedDB 通过新的 `builtInSchemesV3Seeded` 一次性迁移：移除此前七套内置方案中不再保留的五套，刷新保留的两套提示词；保留用户自建画风方案。当前选择若是保留的两套之一则继续选中，否则切换到「日系漫画彩页」。
- 迁移不修改接口密钥、模型端点、角色卡或用户自建画风内容。

## 两套画风替换提示词

- 「半写实动漫厚涂」和「日系漫画彩页」的内置前后置提示词已直接整合画师方向、质量词和成人向视觉标签，不再另设成人标签字段或设置框。
- 半写实方案强调 painterly digital painting、layered brushwork、luminous skin shading、subsurface scattering、rich tonal rendering；漫画彩页强调 Japanese manga color illustration、expressive ink contours、screentone-inspired shadows、vivid color blocking、polished manga cover。
- 两套 suffix 均包含 NSFW/mature/adult、sensual/erotic atmosphere、表情、身体细节、服装、姿态和光影标签。使用成人剧情时应确保画面角色明确成年；项目通用年龄一致性规则仍然生效。
- 不把 child/underage 加入通用负面词，以免正常故事角色被一概排除；不使用具体在世画师姓名作为风格标签。
- IndexedDB 通过 `builtInSchemesV5Seeded` 一次性刷新两套内置方案，保留用户自建方案和当前选中项。

## 全局生图个人喜好与正文插画显示尺寸

- 阅读器「个人喜好」字段为 `ReaderSettings.manualGenPreference`。主程序 `src/App.tsx` 的统一阅读器生图接线通过 `mergeGenerationPreference()` 将其与入口自带的 `userWish` 合并、去重，再传给 `imageQueue.enqueueFromSelection()` 或 `imageQueue.enqueue()`。
- 覆盖阅读器手动选区、自动章节/翻页 AI 提炼、本地直发、手动补图、画风预览，以及灯箱智能重绘/原词重绘。个人喜好作为附加偏好，不替代正文、角色卡或现有入口指令；队列提示词层继续按原有 userWish 通路处理。
- `ReaderSettings.inlineIllustrationWidth`（百分比）和 `inlineIllustrationMaxHeight`（vh）控制正文内 AI 插画预览宽度与最大高度。两个字段均为可选；未设置时完全沿用原来的宽度/高度限制。设置只作用于正文内联插画，不影响原图数据、生成分辨率、灯箱大图或画廊缩略图。
- 阅读器设置抽屉提供宽度与最大高度滑块，以及「恢复原始显示尺寸」按钮。默认不写入新字段，保持升级前排版。


## 自动选段性别规则（历史规则已更新）

- 本节原先记录的“强制女性主体”规则已被文末的“三档性别偏好与角色性别/服装适配”取代，不再作为当前行为依据。
- 当前以 `autoGenAudience` 的偏向女性、偏向男性、中性三档为准；中性不强制女性主体，也不按性别加权。


## 正文插画区域的翻页手势

- 分页阅读时，正文插画的点击按钮通过 `data-reader-swipe-image` 标记为可横向滑动区域；触摸开始与结束不再将该按钮当作普通交互控件拦截。
- 图片轻触仍由按钮点击打开灯箱；横向拖动交由阅读器原有翻页手势处理。其他按钮、链接和输入控件仍不触发翻页。


## 自动选段性别偏好（历史记录已更新）

- 本节早期两档方案已扩展为三档，旧值继续兼容；当前实现和约束以文末“自动选段性别偏好与角色性别/服装适配”统一记录为准。


## 正文插画横向翻页手势补强（2026-12-31）
- 分页模式下，插画按钮明确识别为可滑动目标；触摸结束时即使事件目标仍是图片按钮，也允许阅读器执行横向翻页判定。
- 横向滑动结束后抑制浏览器合成的图片按钮点击，避免滑动被误判为轻触并打开灯箱；普通轻触仍打开灯箱。
- 该修改仅针对分页阅读中的正文插画，其他按钮和交互控件仍保持原有拦截逻辑。

- 补充排查确认：此前触摸开始阶段仍把图片按钮视为普通交互控件，导致根本没有建立滑动状态；现已在触摸开始时也为 `data-reader-swipe-image` 开放手势初始化。这是图片区域无法滑动的直接拦截点。


## 角色卡提取质量约束（2026-12-31）
- 正文角色同步提示词要求逐个角色独立提取，覆盖正文明确提供的发型、发色、瞳色、肤色、体型、脸部特征、服装、配饰等可辨识信息；不能将多名角色压成单一 girl/1girl 标签。
- 明确禁止只含 girl/1girl、boy/1boy、woman、male/female、beautiful 等泛化类别词的外貌结果；解析器 parseCharacterUpdatesFromRaw() 另行执行 hasSpecificAppearance() 校验，低信息结果不会新增或覆盖角色卡。
- 已有角色没有新视觉信息时不应重复输出，更不能用短标签覆盖详细档案。纹身、固定文字、符文等继续走 visualTextChanges 待审核流程，不自动写入普通外貌字段。
- 当前角色卡同步仍以正文文本提取为主；已生成图片保存在 Illustration.imageDataUrl，但还没有接入自动视觉分析并回写角色卡。后续图片视觉分析应使用支持图片输入的 AI 模型，先做身份匹配和特征草稿，再经审核更新；不能确定身份时不猜。视觉分析应避免每张图片无提示地额外消耗 AI 额度，并在 429/不支持视觉输入时保留原角色卡。

- 2026-12-31 补充核对：此前 `hasSpecificAppearance()` 只被旧的 `parseExtractedCharacters()` 使用，而真正的正文同步入口 `parseCharacterUpdatesFromRaw()` 仍只检查非空字符串；已在提交 `40f598c` 将同一低信息标签拦截应用到实际同步入口。需要后续为该解析器增加单元测试，防止回归。

## 生图思考阶段的角色标签更新模块（2026-12-31）

- 角色标签更新不新增独立 AI 请求，也不新增图片视觉分析；它复用 `queueManager.runExtraction()` 已有的 AI 生图提炼请求。
- 接入点位于 `buildCharacterSyncInstruction()`，由 `characterExtractor.ts` 内部独立的 `buildCharacterTagUpdateInstruction()` 生成角色标签规则。这样角色标签规则与队列编排、预设编译、画风/分镜逻辑分离，避免把规则散落到多个模块。
- 模型在同一次正文/画面分析中核对角色卡，并在响应根对象可选输出 `characters[]`；已有角色变化时必须返回合并后的完整 `appearanceTags`，不是增量标签。图片提示词同时采用本次分析得到的最新外貌。
- 明确要求模型不输出思维链或分析过程，只返回最终角色标签结构；无变化时省略 `characters` 或返回空数组。
- 长期固有外貌与当前画面状态分开：姿势、表情、普通临时服装/妆容/伤口/湿发默认只影响当前画面，不写入长期角色卡；正文明确长期变化才更新。纹身、胎记、文字、符文、印记仍只进入 `visualTextChanges` 待审核链，不混入普通自动更新。
- 响应继续由 `parseCharacterUpdatesFromRaw()` 校验，再通过既有 `setCharacterUpdatesHandler()` / `mergeCharacterDrafts()` 写回角色卡；不增加新的持久化结构。
- 该模块仅适用于普通 AI 提炼提示词路径；本地直发不调用 LLM，TwinTail 柏宝绘分镜继续保留原生 `changes` 协议并走原有审核流程，预览任务不自动同步角色卡。
- 本次代码提交：`8ee1916e031b3b33e1bedff8a12e4c6fd8e018fc`。GitHub Actions 验证启动时为 queued，需后续确认最终结果；尚未进行用户真实模型 API 端到端测试。

## 角色卡同步分阶段诊断日志（2026-12-31）

- 普通 AI 提炼任务使用队列任务 ID 作为 requestId，在浏览器控制台以 `[yuedu:character-sync]` 前缀串联各阶段；不记录小说正文、完整提示词、模型思维链或完整角色标签。
- `queueManager.runExtraction()` 记录解析阶段：是否检测到根字段 `characters[]`、有效候选数量、任务来源，以及预览/TwinTail 分镜是否跳过普通同步。
- 固定视觉文字候选单独记录数量及是否进入待审核队列；不把待审核误报为角色卡已保存。
- `setCharacterUpdatesHandler()` 增加可选 requestId 参数，队列将任务 ID 传给主程序；主程序记录候选数、锁定过滤数、新增/更新数及合并结果。
- IndexedDB 的 `saveKV('characters', ...)` 现在记录异步保存成功或失败；没有实际变化时记录 `not-needed`。只有 `persist: saved` 才代表角色卡持久化成功。
- 诊断只使用 console.info / console.error，不改变同步开关、过滤策略、角色匹配或持久化数据结构。保存失败会记录错误摘要，但不输出角色正文和密钥。
- 当前日志覆盖候选解析、合并、保存三阶段；章节角色记忆另行保存，不应与角色卡持久化状态混为一谈。



## 章节记忆画面排序回归修复（2026-12-31）

- `generateAutoChapterPayloadsWithMemory()` 对章节记忆画面先按用户的男女向偏好进行优先级排序；当多个画面优先级相同时，保留章节记忆模型原本给出的视觉顺序，不再按正文段落索引重新排序。
- 这样既能让目标性别画面优先，又不会覆盖模型对章节关键画面的原始判断；自动翻页窗口仍按其局部窗口规则选择，不受本次章节级排序修改影响。
- 回归由 `scripts/test-auto-selection.ts` 覆盖：章节记忆顺序为 2、0 且两段均命中同一性别线索时，仍应优先选择记忆顺序中的第一个画面；排除第一个画面后选择下一个。
- 修复提交：`e4b544cc56e65cb8502bc29fade4de254e9840b8`。
- GitHub Actions run 916（`52898889609`）全部通过：TypeScript、核心测试、章节记忆测试、自动选段、阅读器适配、TwinTail 请求/分镜测试及生产构建。

## 章节记忆诊断与幻想要素（2026-12-31）

- 阅读器章节记忆读取、构建、持久化开始、持久化成功/失败均输出 `[yuedu:chapter-memory]` 分阶段日志；日志携带书籍/章节标识与本次 requestId，不输出小说全文或完整提示词。只有 `persist-success` 代表章节记忆已写入 IndexedDB。
- 章节记忆新增可选 `fantasyElements`，用于保存本章魔法、法术、符文、阵法、结界、幻术/幻境、召唤、幻想生物、异能、能量效果等；旧数据自动规范化为空数组，不需要数据库迁移。
- 当前自动章节记忆仍由每章生图选段本地整理，不额外发起 AI 请求；从已选正文中提取相关幻想片段，合并保留旧记忆，并在后续记忆上下文中注入。角色永久外貌字段不会接收这些场景要素。
- 独立的 `chapterMemoryAI.ts` 记忆提示词与解析器同步支持 `fantasyElements`，但当前阅读器自动记忆写入链仍使用本地选段构建器；不得误认为该 AI 函数已经接入自动触发流程。
- 测试覆盖 AI 记忆格式解析及本地魔法/幻术/幻想生物记忆提取。


## TwinTail 柏宝绘角色外貌同步适配（2026-12-31）

- TwinTail 原生 `changes.characters` 继续保持待审核，不接入普通自动合并；新增独立解析器只读取 `images[].characters[].name/tag`。
- 仅匹配当前书籍已有角色卡的姓名/别名，不根据分镜标签自动新建角色，避免身份误匹配。
- 仅从 tag 中接受高置信稳定外貌维度（发色/发型、瞳色、肤色、少量稳定体貌特征）；服装、姿势、表情、裸露状态、临时伤口、湿发、动作、场景特效等不进入长期角色卡。
- 新标签与现有标签合并去重，不自动覆盖互斥旧特征；冲突留待正文同步或人工处理。固定纹身、文字、符文和印记仍不走此通道。
- 队列复用原有 `characterUpdatesHandler`、角色锁定过滤、合并和 IndexedDB 保存；日志 source 标记为 `twintail-image-characters`。TwinTail 分镜的 `changes` 原生协议不变。


## 手动选区补充章节记忆与应用内诊断日志（2026-12-31）

- 阅读器手动选区（包括自由划选文字）提交生图时，会把本次选中文字及锚点段落写入对应章节记忆；无需开启“每章自动生图”，但仍尊重独立的“章节记忆”总开关。
- 手动选区与自动章节生图共用本地章节记忆构建器，不新增 AI 请求、不增加模型费用。新选段按段落索引合并进现有 visualMoments/keyEvents；同段落的新选段更新该段记忆，其他段落、已有摘要、人物、场景及 fantasyElements 均保留。
- 新增 `src/lib/clientDiagnostics.ts`，将章节记忆和角色卡同步的关键阶段通过既有 `/api/proxy/logs/client` 写入应用内 API 日志，归入“插件”分类的“功能诊断”动作；浏览器控制台原有日志继续保留。
- 章节记忆日志覆盖读取成功/失败、构建开始、跳过原因、持久化开始/成功/失败；角色同步日志覆盖候选解析、合并结果、保存成功/失败及无变化。任务 ID、书籍/章节标识用于串联阶段，不传小说正文、完整提示词或思维链。
- 诊断日志提交失败不会中断阅读、生图或保存；应用内日志接口仍遵循既有同源和日志授权校验。

## 手动选区前后文长度调整（2026-12-31）

- 手动选区生成提示词时，选段前后文各自最多提供约 300 个字符，替代原先每侧最多 700 字符的长度上限。
- 按距离选区最近的段落优先收集；若最外侧段落超过剩余额度，前文保留段落末尾、后文保留段落开头，避免上下文总量明显超出目标。
- 仍尊重现有前后段落数量设置及其上限（前最多 4 段、后最多 3 段）；选区正文仍是画面主体，邻近正文仅辅助理解。
- 仅调整手动选区这条上下文组装路径，不改变自动章节、自动翻页等其他生图模式。
- 代码提交：`e8b486e276717f974d648023e761185f5a5a9457`。


## 画风方案尺寸强制规则与前次角色记忆修复（2026-12-31）

- 画风方案的固定画幅现在具有最高优先级：`portrait` 永远解析为 832×1216，`landscape` 永远解析为 1216×832，`square` 永远解析为 1024×1024；提示词模型返回的 `aspect/size` 不得覆盖固定方案。
- 只有画幅设为 `auto` 时，才采用提示词模型返回的 `aspect/size` 建议；没有建议时继续使用原有竖屏默认值。自定义宽高仍按原有自动画幅逻辑处理。
- TwinTail 柏宝绘分镜逐帧也遵循画风方案的固定方向；只有方案本身为自动时，才读取每帧的 `aspect`。修复此前分镜代码强制把画风改为自动、导致固定竖屏/横屏失效的问题。
- 阅读器手动选区写入章节记忆时，现按选中文字匹配当前书籍角色卡姓名及非泛称别名，并保存匹配到的角色 ID；没有明确命中时不添加角色，其他章节记忆合并逻辑不变。
- TwinTail `changes.characters[]` 除原有完整角色资料结构外，新增兼容 `{name, field, value, effective}` 形式。仅接受 `traits/appearance/appearanceTags/visualTraits` 等长期外观字段，精确匹配当前书籍已有角色；同一角色多条特征会合并去重，并保留 `effective`（如 P1/P2）供审核查看。
- TwinTail 的姿势、服装、表情、状态等瞬态字段，以及无法精确匹配的未知角色，仍会忽略；所有候选仍只进入图片详情的手动审核，不会自动写入角色卡。应用仍沿用原子保存、连续性记忆锁定检查和撤销机制。
- 新增 `test:scheme-aspect-character-sync`，覆盖固定/自动画幅、角色姓名/别名命中、泛称排除、TwinTail traits/value 合并、未知角色与瞬态字段过滤，以及旧版 changes 结构兼容。

## 下几页跨章节预生成改为整章流程（2026-12-31）

- 下几页自动生成的目标仍在当前章节时，继续沿用原有三页窗口、向前扩展和局部选段策略。
- 当下几页目标越过当前章节边界，或当前章节向前扩展已无可用段落而需要跨章时，不再对下一章开头构造局部窗口；直接调用整章自动生成入口，按章节级选段模式、章节记忆和整章目标数量生成。
- 整章补图会把已存在插画段落、未完成队列任务，以及 autoTriggeredKeysRef 中被页面/章节自动流程领取的段落合并为排除集合；提交前同步登记段落 claim，避免两条自动流程重复提交同一段落。
- 整章补图按“目标张数 - 已完成图片及已占用段落数”计算剩余数量；剩余为零时不调用至少生成一张的底层选择器。保留原有整章数量、选段模式、最小图片间距、AI 提炼和章节记忆策略。
- 代码提交：47cd8ee、90ab5ee、cf21c35。仍需 CI 与真实阅读器翻页场景验证；此修改不代表已在用户设备部署。


## 固定纹身与印记的动态可见性提示词（2026-12-31）

- `CharacterCard.visualTextDetails` 继续保存纹身、疤痕、胎记、文字、符文等角色固定印记，不将其视为每张图片都必须展示的动作指令。
- `compilePresetMessages()` 将固定印记规则作为独立提示词注入 AI。模型必须在内部逐项判断当前可见性，综合身体部位、角色自身左右侧、服装实际覆盖、姿势遮挡、镜头取景及前景遮挡，再决定最终提示词是否包含印记。
- 可见性处理：完全可见才描述完整印记；部分可见只描述露出部分；被遮挡或部位不入镜则不输出。位置/可见程度不确定时优先不显示，不得猜测、移动或镜像。
- 明确禁止仅因正文提到印记就掀衣服、拉衣领、撩裙子、解开衣物、改变姿势、转身或改变镜头；只有目标正文明确描写相应动作时才执行。
- 普通提示词必须将实际可见印记转为清晰英文 Danbooru tags/简短英文自然语言；NovelAI V4/V5 必须将印记绑定到对应角色自己的 `charCaptions`，不得放入 Base 或其他角色槽位。印记原有文字逐字保留，不翻译或改写。
- 本次仅修改 AI 提示词约束，不改变角色印记存储结构、自动提取/审核机制、服装默认策略或生图接口。尚需 CI 与真实模型端到端验证。


## 自动生图一段一图与整章精彩段落选择（2026-12-31）

- 自动整章生成、整章补图及自动翻页的 AI/TwinTail 生图入口统一传入 `storyboardFramePolicy: 'single'`；每个被选中的正文段落最多创建一张图片，不再允许同一段落拆成多帧。
- 整章目标数量对应最终图片/入选段落数量。章节选段仍由原有章节记忆、视觉价值、用户偏好、最小间距和排重策略决定；AI 章节记忆模式按模型给出的优先顺序取前 N 个候选，不再为覆盖整章而均匀抽样，允许精彩情节集中在相邻段落，连续段落分别生成图片，不为了凑数量选取低价值段落。
- 自动翻页每次只选择一个合适段落并生成一张图片；跨章节补图继续复用整章选段流程，并遵循一段一图。
- 手动选区本来默认单帧，保持不变。TwinTail 的原生 `images/pages` JSON schema、破限、提示词增强、角色槽位及 `changes` 审核链均保留；这里只限制这些自动阅读器入口每个段落的帧数。其他明确使用 `preset` 策略的入口不受影响。


## TwinTail 分镜协议与单帧策略优先级修正（2026-12-31）

- TwinTail 柏宝绘仍使用原生 `images/pages` 与 `changes` JSON schema，以及 `submit_story_output` 工具传输；保留协议不代表允许模型自行增加帧数。
- 当 yuedu 任务明确传入 `storyboardFramePolicy: 'single'` 时，`images/pages` 必须且只能包含 1 项。TwinTail 兼容层和工具传输层不得再使用“必须保留多分镜/不得压缩多帧”的通用指令覆盖单帧策略。
- queueManager 在解析后仍执行硬校验：单帧策略收到非 1 帧结果时直接报错，不创建多张生图任务。
- 新增 reader-adapter 回归断言，防止插件兼容提示和工具传输提示再次与单帧策略冲突。


## 单帧分镜归一化（2026-12-31）

- TwinTail 柏宝绘仍使用原生 `images/pages` JSON、角色槽位、`changes` 和未知扩展字段。
- `src/lib/twintailIllustrationAdapter.ts` 新增 `applyTwinTailStoryboardFramePolicy()`：解析后、进入队列前按入口策略归一化；`single` 仅保留第一个有效分镜，`preset` 保留原始帧数。
- 单帧归一化保留分镜对象的原始 `raw` 数据、顶层 `changes` 与 `thinking`，避免丢失角色变化审核所需信息；空结果或无法解析仍失败，不降级成普通提示词。
- `src/lib/queueManager.ts` 在创建任务前执行归一化，后续仍通过 `validateTwinTailStoryboard()` 校验；因此一个段落最多创建一个生图任务，整章多个段落仍各自单帧。
- 新增测试覆盖多帧→单帧、顶层元数据保留、空结果、preset 多帧保留及 preset 超帧校验。
- 最近的 GitHub Actions run 964–966 均失败于既有的 `scripts/test-scheme-aspect-character-sync.ts:47`：断言“temporary clothing-only changes must be ignored”期望 false、实际 true；不是本次分镜适配测试报错。该测试问题仍需单独修复/核查。


## CI 测试修正（2026-12-31）

- Actions run 964–966 的实际失败均来自 `scripts/test-scheme-aspect-character-sync.ts:47`，不是分镜适配代码：测试数据同时给林月提供了临时服装变化（`clothing`）和永久外观变化（`traits: 白色翅膀`），却断言林月整个人物不应出现在审核中，和“永久 traits 应进入人工审核”的实现规则矛盾。
- 修正断言为：林月的“白色翅膀”永久特征应进入审核；“白色连衣裙”临时服装变化不得进入审核。生产逻辑不变。

## 角色服装与固定印记连续性（2026-12-31）

- 角色长期外貌、当前服装、固定印记分开保存：appearance/角色卡 appearanceTags 保存稳定外貌；角色连续性记忆新增 currentOutfit 保存最近确认的穿着状态；角色卡 visualTextDetails 保存永久纹身、胎记、文字、符文及固定印记。
- currentOutfit 已加入角色记忆规范化、写入、版本快照、撤销和提示词上下文。旧版记录没有该字段时自动补为空字符串，无需数据库迁移；锁定角色仍拒绝变更。
- TwinTail 原生 changes.characters[] 的 field=clothing/outfit/currentOutfit 进入独立服装审核项，精确匹配当前书籍角色；同一角色多条服装记录按返回顺序以最后一条作为当前服装，不并入永久外貌标签。与同角色 traits/固定印记候选合并成一条审核项，避免同一角色重复选择冲突。
- TwinTail 的 tattoo/mark/inscription/rune/visualTextDetails/visualMark 字段进入固定印记审核，并写入角色卡 visualTextDetails；不混入普通 appearanceTags。未匹配角色仍不自动创建。
- 生图提示词明确优先沿用最近确认的当前服装；只有正文明确换装、脱下、损坏或替换时才更新，角色卡初始服装不能覆盖较新的当前服装。固定纹身等被衣物遮挡或镜头未拍到，不代表印记消失。
- 章节记忆当前仍是“生图选段记忆”：保存选中的视觉片段、事件和幻想要素，不是逐章全文视觉审读器；没有被选中的换装/纹身段落不会自动进入章节记忆。固定纹身由角色卡待审核链保存，当前服装由角色连续性记忆保存。后续如需完整章节级服装/印记事件时间线，需要接入章节记忆 AI 分析或复用已有分析请求，不能把当前本地选段构建器误认为已扫描整章。
- 测试新增覆盖旧数据兼容、当前服装上下文注入、服装撤销、TwinTail 服装/纹身审核及事务写入。代码提交：e0faeb3、4f12c8f、b6cce5e、b31c7ed、951001a、e688ade、ce3cd7d、71e039a、61bfc28、6c3df91、175f795、2c01463、693c199、d283c31。TwinTail 提示词兼容层也要求将当前服装写入 clothing、固定印记写入 tattoo；同一角色多个固定印记会合并保留。仍需 CI 与真实 TwinTail 返回样本验证。

## 角色外观细节与连续性提示词（2026-12-31）

- AI 提炼提示词在编译预设时统一追加 `CHARACTER_VISUAL_DETAIL_INSTRUCTION`，不需要用户逐张重复填写，也不新增角色卡设置项。
- 要求模型把角色卡已知外貌、服装、材质、纹理、装饰、首饰和固定印记具体转成绘图描述；首次出场尽量细致，后续优先沿用角色卡与最近确认的连续性记忆。
- 正文未明确换装/改变外观时保持款式、主色、发型、体型、固定配饰和永久印记一致；正文明确变化时只更新对应部分。
- 允许为完成画面作克制且与设定相容的补足，但模型自行补充的临时细节不能成为角色既定事实，也不能覆盖角色卡明确设定；重要信息不确定时不编造。
- 规则同时加入 AI 提炼失败后的简化重试提示词，避免重试时丢失细节要求。
- 覆盖范围为 AI 提炼路径（包括预设编译与简化重试）；不改变本地直发策略、TwinTail 原版分镜 schema、角色卡数据结构或用户自定义预设内容。


## 多套服装档案自动归档与四套上限（2026-12-31）

- 普通 AI 提炼提示词的角色同步 JSON 中，每个角色可附带 `outfits[]`，仅返回正文明确出现、与已有款式/结构明显不同的新服装；沿用现有角色同步请求，不增加 AI 请求。
- `parseCharacterUpdatesFromRaw()` 校验服装名称与完整描述，`mergeCharacterDrafts()` 自动去重并写入 `CharacterCard.outfits`；同名或描述相同的款式不重复添加。
- 每个角色最多四套。已有四套时拒绝新增，不覆盖、不删除旧档案；新角色一次返回也最多接收四套。
- 同款颜色变化、污渍、破损、湿透、敞开/扣上、脱下外套及局部配件变化只属于当前穿着状态，不创建档案。款式/结构不明确时不自动归档。
- 角色卡管理页仍允许手动整理档案，但同样限制最多四套；服装模板与 `characterMemory.currentOutfit` 当前穿着状态分开保存。
- 自动归档仅覆盖普通 AI 提炼提示词角色同步路径；本地直发不增加 AI 请求，TwinTail 原生分镜 changes 协议不修改。


- `CharacterCard.outfits` 保存用户确认的多套服装模板；旧角色卡没有该字段时按空列表处理，不需要迁移。
- 角色卡管理页提供每行一套的轻量编辑方式，格式为“名称：完整描述”；同名条目沿用原 ID，重复名称会合并，不会反复新增。
- `characterMemory.currentOutfit` 继续作为当前穿着状态，和服装模板分开保存；模板不会覆盖当前穿着，旧记忆继续兼容。
- AI 提炼时只向目标正文直接匹配到的角色注入服装档案。正文明确换装时优先匹配已有模板；污渍、破损、湿透、敞开/扣上、脱下外套和局部配件变化只作为临时状态，不创建新档案。
- 未匹配到模板的新款只允许作为当前画面候选，不自动写入角色卡；用户确认后再手动归档。约 8–12 套时建议归并相似款式，这是整理提醒而非硬性数量限制。
- 不修改 TwinTail 原生 changes schema；本次服装模板仅作用于 yuedu AI 提炼提示词路径，不改变本地直发。


## 自动选段性别偏好与角色性别/服装适配（2026-12-31，当前统一记录）

### 设置与选段规则
- 阅读设置 `autoGenAudience` 提供三档：`male` = 偏向女性（兼容旧“男性向”值）、`female` = 偏向男性（兼容旧“女性向”值）、`neutral` = 中性。新默认值为 `neutral`。
- 偏向只影响自动候选段落及角色排序，不是硬性过滤条件；场景中匹配到的异性角色不能被删除或改写性别。中性模式不按性别加权，保留原始顺序。
- 旧逻辑中女性角色额外评分、以及本地直发强制添加 `1girl` 并过滤男性角色的行为已移除。手动选区不受自动选段偏好影响。

### 提示词与服装保护
- 本地直发根据匹配角色生成对应的 `1girl`、`1boy` 或混合主体标签；保留匹配角色卡，不因偏向过滤异性角色。
- 有男性角色时，本地直发会从画风方案后缀过滤一组女性专属身体/服装标签（如 `bare thighs`、`thighhighs`、`lingerie`、`garter straps`、`cleavage`），并加强男性外观、男性服装及腿部覆盖要求。
- AI 提炼提示词要求逐个角色遵循正文、角色卡与 `appearanceTags` 的性别、体型、面部和气质；服装优先沿用当前服装记忆/角色卡服装档案。男性露腿或穿女性化服装必须由正文或已确认服装明确要求，不能由性感画风后缀自行推断。
- TwinTail 分镜逐帧及普通提炼结果在最终合并画风后缀时，也会依据角色槽位过滤女性专属后缀；不修改 TwinTail 原生分镜 schema 或 changes 协议。

### 边界与验证
- 目前自动判断依赖角色卡及提示词中的明确性别信息；若角色卡没有可靠性别信息，不能仅凭长发、服装等特征可靠判断。
- 后缀过滤针对当前明确列出的标签，不等于能识别所有自定义预设中的隐含女性化词汇；后续可按真实生成问题扩充规则。
- GitHub Actions run 1027（commit `04783f77`）已通过仓库自动化检查；仍需用实际模型生成样本验证男女角色外观、服装和混合场景效果。

## 阅读设置中的章节记忆界面与角色外貌关联（2026-12-31）

- 章节记忆设置区改为整体可折叠，默认收起；展开后先列出本书所有章节作为选项，点击章节才显示该章具体记忆，避免把所有章节内容纵向铺开。
- 章节详情展示摘要、人物与角色卡外貌、场景、视觉片段；无记忆的章节也显示在章节列表中，选中后明确提示尚无记录。
- `ChapterMemory.characters[]` 新增可选 `appearanceTags` 和 `appearanceDescriptionZh`，旧数据读取时兼容缺失字段。
- 每章生图记忆仍只从实际选中正文片段和本地角色卡构建，不额外调用 AI。优先使用选段 payload 的 `characterIds`；若缺少 ID，则仅在选段正文明确出现角色姓名/别名时做本地匹配，再保存角色卡固定外貌标签及中文外貌描述。
- 角色卡外貌作为稳定信息快照写入章节人物条目；章节状态/关系仍独立保存，不把当前服装或临时状态混入永久外貌。编辑章节人物时第四列为固定外貌标签，已有中文外貌描述保留。
- 旧章节记忆不会在打开界面时自动重建或补写；再次执行该章生图并匹配角色后才会补入。若需要立即补全历史章节，后续可增加不调用 AI 的本地重关联操作。

## 自带角色卡自动维护与章节记忆去重（2026-12-31，当前规则）

### 自带角色卡自动检查
- 普通 AI 生图/提炼请求通过同一次分析附带 `buildCharacterSyncInstruction()`，逐字段检查本次正文实际关联到的已有角色卡；不额外调用一次 AI。只有姓名、性别标签或章节人物名单不算资料完整。
- 完整性必须分别判断：英文生图标签 `appearanceTags`、中文自然语言外貌介绍 `appearanceDescriptionZh`、固定视觉特征 `visualTextDetails`、服装档案 `outfits`。一个字段有内容不代表其他字段完整。
- 已有角色卡即使本次没有发生外貌变化，只要本次正文/上下文明确提供了可靠依据，也应返回缺失字段补全。无依据字段保持空白，不得编造。
- `parseCharacterUpdatesFromRaw()` 接受仅包含中文外貌介绍、固定视觉特征或服装更新的角色结果，不再要求必须有非空英文标签才能保存；匹配现有角色后由 `mergeCharacterDrafts()` 持久化。
- 角色卡英文标签按模型返回的完整最新集合更新：内容足够完整时允许替换旧标签，避免旧发色/瞳色与新设定冲突；输出明显过短时保留旧标签并合并新信息。中文介绍也避免短结果覆盖明显更完整的旧描述。
- 固定纹身、淫纹、胎记、符文、身体印记、永久文字等，只要正文明确说明角色已经拥有，就写入 `CharacterCard.visualTextDetails`；不能只因本章未提及或被衣物遮挡而删除。足够完整的新描述可更新旧描述，否则合并去重。该规则适用于关闭 TwinTail 后的普通自带提炼链。
- 服装档案更宽松：同名服装直接更新描述；有明确另一套服装时新增；最多四套，但达到上限仍可更新已有服装。临时穿脱、污渍、破损、湿透等不必创建新档案。解析和合并流程都必须传递 `outfits`，不能解析后丢失。
- 自动维护由普通自带 AI 提炼结果驱动；本地直发不额外调用 AI，因此不能宣称本地直发单独完成了角色卡补全。预览任务不写入角色卡。TwinTail 插件关闭时不依赖插件路径。

### 章节记忆与角色卡去重
- 角色卡是稳定外貌、固定印记和可复用服装的唯一主档；章节记忆只保存本章人物姓名/关联、状态、关系、场景、选中视觉片段和事件。
- 新章节记忆不再复制 `appearanceTags` / `appearanceDescriptionZh` 全文。章节记忆详情通过角色姓名/别名实时关联当前角色卡，展示角色卡外貌、固定视觉特征和服装档案；旧章节已有的外貌快照仅作兼容回退。
- 章节里只有角色姓名/人物名单，不算角色外貌资料，也不能据此判定角色卡完整；章节状态不能覆盖角色卡固定外貌。
- 当前章节记忆仍只由已选生图正文片段本地整理，不扫描未选的整章，也不额外调用 AI。正文未选中、未进入本次提炼上下文的旧章节描述不能保证被自动发现。
- 相关实现文件：`src/lib/characterExtractor.ts`、`src/lib/chapterMemory.ts`、`src/components/ReaderView.tsx`。仍需等待 GitHub Actions，并用实际模型输出验证模型是否按字段返回完整数据。

## TwinTail 柏宝绘结果同步自带角色卡（2026-12-31）

- 无需启用蜀山。角色卡同步直接在 yuedu 的 TwinTail 分镜结果解析后执行，适用于当前柏宝绘 submit_story_output 解包后的原始 JSON。
- parseTwinTailCharacterAppearanceUpdates() 现在同时读取 images[].characters[].tag 与 TwinTail 原生 changes[]。
- 只处理明确、可持久化字段：field="clothing" 转成可复用服装档案（过滤明显的临时掀起/敞开等穿着状态）；field="tattoo" 转成固定视觉特征；field="appearance_description" 等中文描述字段补入中文外貌介绍；appearance/traits 仅保留白名单内稳定外貌标签。
- 所有变更必须精确匹配已有角色姓名或别名；不自动创建身份不明的新角色。临时动作、表情、裸露、湿发、魔力发光等不写入固定外貌。
- TwinTail 原始 changes 仍原样保存在分镜/章节记录中；新增同步只构建角色卡草稿，不改写插件原始 JSON，也不把临时状态强行写成永久设定。
- 队列提示词已要求柏宝绘对明确存在的永久纹身/淫纹等输出 tattoo，服装主体输出 clothing，稳定外貌补充输出 appearance 或中文外貌描述字段。
- 已增加核心测试覆盖：服装档案、永久淫纹、中文外貌介绍，以及从服装描述中剔除临时掀起状态。


## TwinTail 分镜角色卡同步修复（2026-12-31）

- 修复 `parseTwinTailCharacterAppearanceUpdates()` 对分镜人物标签的处理：角色名按 Unicode NFKC、零宽字符及常见标点/空白归一后与现有角色卡姓名/别名匹配，避免格式差异导致漏匹配。
- `images[].characters[].tag` 不再只提取少量稳定外貌标签；除发色、发型、瞳色、肤色、体貌外，同时从角色标签提取可复用服装主体/结构（如铠甲、胸甲、披风、围裙、制服等）并写入 `CharacterCard.outfits`，动作、表情、临时裸露和穿着状态不进入服装档案。
- 分镜标签中明确标记为 tattoo、birthmark、inscription、rune tattoo 或 permanent mark 的固定印记可同步到 `visualTextDetails`；TwinTail `changes[]` 的 tattoo/mark、clothing、appearance_description 等字段继续兼容。
- 新增回归测试：空外貌卡的既有角色应能从玛丽娜分镜标签补入金发、金瞳和铠甲/披风服装，并将明确固定印记保存到独立字段；姿势和表情不得进入服装档案。
- 增强 TwinTail 兼容提示，要求模型在原生 schema 内明确输出可见固定印记和可复用服装信息，不改变原版 `images/pages`、角色槽位或 `changes[]` schema。
- 代码提交：`07884390`、`bab08d2a`、`6e72ab7d`、`423a3362`。尚未完成本次提交的 CI 和真实端到端验证；历史生成日志中的固定印记若未进入 JSON 的 characters tag 或 changes 字段，代码无法从不存在的结构化信息中可靠恢复，需靠后续输出约束补齐。

- 追加修正：首次同步实现中新增正则的反斜杠被写成双重转义，已在提交 `fe96d5f9` 修正为正常正则表达式；以该提交后的 CI 为准。

- 回归测试发现 TwinTail 的临时标签 `clothes lift`（而非 `clothes lifted`）曾被误识别为服装，已在 `d03077a0` 扩充临时状态过滤；既有测试要求该标签不创建服装档案。

## 角色匹配与提示词隔离补充（2026-12-31）
- `matchCharactersInText()` 过去对姓名/别名使用简单 `text.includes()`，可能因短简称重叠或同别名冲突把错误角色带入。现改为 Unicode 规范化、共享别名不猜测、重叠命中优先完整较长名称；增加回归测试。
- `compilePresetMessages()` 将匹配结果明确标记为候选，不等于当前画面入镜名单；提示模型逐角色核对目标正文当前是否实际在场，并禁止将一个角色的外貌/性别/服装复制到其他角色或合并成全局人物特征。
- 仍需注意：纯姓名匹配无法单靠程序理解引号、回忆和转述的语义；AI 提炼模式由严格场景边界指令进一步判断。后续如出现具体错配日志，应按原文、候选角色卡和最终 JSON 逐例增加规则/测试。

- 追加修正：服装回归测试进一步发现临时状态嵌在完整服装句子中（如 `lower hem partially lifted`）时，原先整串锚定过滤无法识别。现在会先剥离该临时状态短语，再保留稳定服装描述，避免整套服装漏存。


## TwinTail 服装同步误归档修正（2026-12-31）

- 根因：`parseTwinTailCharacterAppearanceUpdates()` 曾从每张分镜 `images[].characters[].tag` 自动提取铠甲、披风、制服等服装并写入 `CharacterCard.outfits`；`changes[].field="clothing"` 也被转换为永久服装模板。模型对当前画面的服装描述稍有变化，就可能不断污染角色卡服装档案。
- 修正后：TwinTail 分镜角色同步只自动更新稳定外貌与固定印记；分镜 tag 中的服装仅用于当前画面提示词，不自动写入角色卡；`changes[].field="clothing"` 不再进入永久服装档案，继续由现有当前服装审核/连续性记忆链处理。用户手动编辑的服装档案及普通 AI 提炼路径的服装归档规则不变。
- 新增回归断言：分镜角色标签包含铠甲/披风时不自动新建服装模板；仅有服装变化时不会产生角色卡同步候选；稳定发色、瞳色与固定印记同步仍保留。
