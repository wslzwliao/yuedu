import { DEFAULT_STRIP_TAGS } from '../defaults';
import { stripCustomXmlTags } from './textEngine';
import { closeTruncatedJson } from './responseRecovery';
import type {
  AspectPreset,
  CharacterCard,
  CharCaptionItem,
  ImageScheme,
  PromptBlock,
  PromptMode,
  PromptPreset,
} from '../types';

export function isV4PlusModel(model: string): boolean {
  const lower = (model || '').toLowerCase();
  return lower.includes('nai-diffusion-4') || lower.includes('nai-diffusion-5');
}

export function buildCharCaptionsInstruction(model: string, promptMode: PromptMode = 'tags'): string {
  if (!isV4PlusModel(model)) return '';
  const useNl = promptMode === 'natural';
  return [
    '【NovelAI V4/V5 Base + 原生多角色独立槽位（推荐用于单人精细构图及双人及以上画面）】',
    '将全局人数/景别/机位焦点/场景/光影/共享动作放在 `positive`' +
      (useNl ? '（可选将全局英文自然语言句子写入 `nl` 或自然衔接在 `positive` 末尾）' : '（当前关闭自然语言，不要输出任何 `nl` 字段）') +
      '，并将画面内每个完整可见个体（从左到右、从上到下）放入 `charCaptions` 数组（最多 6 人）：',
    useNl
      ? '"charCaptions": [{ "name": "角色原名", "caption": "girl/boy, 外观, 服装状态, 表情, 视线, 姿势动作, 相对位置（仅当双方都在 charCaptions 时使用 source#/target#/mutual#）", "nl": "简短精炼的英文自然语言，描述该角色当前可见外观、服饰层次、光影、神态与精确动作", "negative": "" }]'
      : '"charCaptions": [{ "name": "角色原名", "caption": "girl/boy, 外观, 服装状态, 表情, 视线, 姿势动作, 相对位置（仅当双方都在 charCaptions 时使用 source#/target#/mutual#）", "negative": "" }]',
    '固定纹身/疤痕/胎记/文字/符文等印记必须归入其所属角色自己的 `charCaptions`，不得放进 Base 或其他角色槽位。',
    '严格遵循角色性别：逐个依据正文、角色卡姓名/设定及 appearanceTags 判断，不得因偏向女性/男性而改变任何角色的性别、体型、面部特征或气质；男性必须保持男性化外观，女性保持女性化外观，多人场景逐个区分。',
    '服装必须继承该角色当前服装记忆/角色卡服装档案，并与正文一致。不得把女性角色的裙装、丝袜、吊带、内衣、胸部/曲线强调等标签套到男性角色身上；男性默认使用符合角色设定的男性服装与剪裁。男性露大腿、裸腿或穿女性化服装，只有正文或已确认服装明确要求时才允许，不得由性感画风后缀自行推断。',
    '逐个判断印记在当前画面中的可见性：结合身体准确位置、角色自身左右侧、服装覆盖范围、领口/袖口/裙摆、姿势导致的遮挡、镜头取景和前景遮挡；不要仅凭正文提到印记就判定可见。',
    '只把实际露出的部分写入该角色 caption：完全可见才描述完整图案，部分露出只描述可见部分，被衣物/身体/物体遮挡则不输出该印记，部位不在画面也不输出。不得隔着衣物绘制、透视衣物或把印记画在衣服表面。',
    '绝不为了展示印记而掀衣服、拉衣领、撩裙子、解开衣物、改变姿势、转身或改变镜头构图；只有目标正文明确描写相应动作时才执行。',
    '印记位置不明确时不得猜测或换到更显眼的位置；左右以角色自身为准，不以观众视角为准。分析过程只在内部完成，不输出推理；最终提示词使用清晰、可执行的英文 Danbooru tags 或简短英文自然语言。',
    '注意：Base 不写单个角色的固定外貌/服装/个人动作；`characters` 仅用于同步新角色或永久外貌变化（不含瞬态动作/表情）。',
  ].join('\n');
}

export function extractCharCaptionsFromRaw(value: unknown, allowNl = true): CharCaptionItem[] {
  if (!Array.isArray(value)) return [];
  const results: CharCaptionItem[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const rawCaption =
      typeof rec.caption === 'string'
        ? rec.caption
        : typeof rec.tag === 'string'
          ? rec.tag
          : typeof rec.prompt === 'string'
            ? rec.prompt
            : '';
    const nl = allowNl && typeof rec.nl === 'string' ? rec.nl.trim() : '';
    const parts = [rawCaption.trim(), nl].filter(Boolean);
    const caption = parts.join(', ').trim();
    if (!caption) continue;
    const negative =
      typeof rec.negative === 'string'
        ? rec.negative.trim()
        : typeof rec.uc === 'string'
          ? rec.uc.trim()
          : '';
    const name = typeof rec.name === 'string' ? rec.name.trim() : undefined;
    let center: { x: number; y: number } | undefined;
    if (rec.center && typeof rec.center === 'object') {
      const c = rec.center as { x?: unknown; y?: unknown };
      const cx = Number(c.x);
      const cy = Number(c.y);
      if (Number.isFinite(cx) && Number.isFinite(cy)) {
        center = {
          x: Math.min(1, Math.max(0, cx)),
          y: Math.min(1, Math.max(0, cy)),
        };
      }
    }
    results.push({
      caption,
      ...(negative ? { negative } : {}),
      ...(center ? { center } : {}),
      ...(name ? { name } : {}),
    });
    if (results.length >= 6) break;
  }
  return results;
}

function isContextOrOutputBlock(block: PromptBlock): boolean {
  if (block.role === 'system') return false;
  return (
    /\{\{\s*(selection|context)\s*\}\}/.test(block.content) ||
    /"positive"\s*:/.test(block.content)
  );
}

/**
 * Order native illustration blocks and imported SillyTavern blocks according to `preset.stPlacement`.
 * - `'before'` (default): SillyTavern blocks first -> native rules -> native context/JSON schema at the end.
 * - `'after'`: native rules first -> SillyTavern blocks -> native context/JSON schema anchored at the end.
 */
export function orderPresetBlocks(preset: PromptPreset): PromptBlock[] {
  const stBlocks = preset.blocks.filter((b) => b.source === 'sillytavern');
  if (stBlocks.length === 0) return preset.blocks;
  const nativeBlocks = preset.blocks.filter((b) => b.source !== 'sillytavern');
  if (preset.stPlacement === 'after') {
    const nativeLead = nativeBlocks.filter((b) => !isContextOrOutputBlock(b));
    const nativeTail = nativeBlocks.filter((b) => isContextOrOutputBlock(b));
    return [...nativeLead, ...stBlocks, ...nativeTail];
  }
  return [...stBlocks, ...nativeBlocks];
}

export const AGE_CONSISTENCY_INSTRUCTION = [
  '【角色年龄与年龄阶段保持｜通用规则】',
  'Depict every character at the age and developmental stage established by the target story and character card. Never age up a child, teenager, or otherwise underage character into an adult; never age down an adult. Preserve age-appropriate facial features, body proportions, height, and overall appearance. Do not interpret the generic tags girl/boy as permission to change the character\'s age. If the exact age is unknown, do not invent an adult age or mature appearance; follow the story\'s observable age cues without making unsupported assumptions. Preset style, beauty, or composition requirements must never override the character\'s established age. Preserve each character\'s canonical age and age-appropriate appearance.',
].join('\\n');

export const CHARACTER_SPATIAL_RELATION_INSTRUCTION = [
  '【人物姿势与空间关系约束｜跨预设通用规则】',
  '先从目标正文提取每个人物当前明确的姿势和空间关系，再组织画面；本规则独立于画风预设，Tag 模式、自然语言模式及 TwinTail 分镜提炼均应遵循。',
  '【姿势】逐个区分站立、坐姿、跪姿、行走、倚靠、躺卧、转身、抬手、伸手等明确动作；保留身体朝向、四肢动作、支撑点和动作对象。不得把一个角色的动作复制给另一个角色，也不得把“看向/面对”误写成身体实际接触或支撑关系。',
  '【空间关系】多人画面先确定人物数量及各自位置，再确定前后、左右、高低、远近、朝向、视线和遮挡关系；明确谁在前景/背景、谁靠近谁、谁位于谁的左/右侧。左右以画面构图为准；角色身体自身左右另行明确标注，不能混淆。',
  '【接触与支撑】只有正文明确描述或可直接确认的接触才写入；区分站在旁边、面对面、靠近、触碰、扶持、拥抱等不同关系。明确人物由地面、座椅、墙面或其他物体支撑时，保留正确支撑点，避免身体悬空、穿插或关节方向错误。',
  '【体型差与比例】如果正文、角色卡或连续性记忆明确提供身高、体格、肩宽、身形等差异，必须按角色分别绑定，并在同框时保持相对比例；例如明确的高矮差、体格差、宽肩与纤细体格差。不得把某一角色的体型标签套给另一角色，不得因镜头透视把设定中的身高/体格差消除或反转。没有明确依据时，不推测具体身高、体重或夸张体型差，只保持自然比例。',
  '【镜头与姿势分离】镜头俯视/仰视、近景/远景、透视和画面裁切属于摄影构图，不等于人物姿势或人物身高变化；先确定人物真实姿势与相对位置，再安排镜头。不得仅为适配镜头而擅自改变人物动作、站位或身体比例。',
  '【信息不足时】正文没有交代的姿势、接触、站位或体型差保持未指定，不要为了画面完整而自行补成复杂动作；优先采用不冲突、自然且简洁的构图。若人物关系无法确认，宁可保持适度距离和独立姿态。',
  '【逐帧连续性】同一分镜组/连续画面中，除非正文明确发生移动或动作变化，否则人物左右位置、前后层次、朝向、相对身高和体型比例保持一致；动作变化必须有正文依据，不能无故跳位、换边或改变支撑关系。',
].join('\\n');
export const CHARACTER_VISUAL_DETAIL_INSTRUCTION = [
  '【角色外观细节与画面精致度｜角色卡执行规则】',
  '对目标正文中实际出场且匹配角色卡的每个角色，优先使用角色卡中已确认的外貌与视觉信息；首次出场时，将已有信息具体转化为可执行的绘图描述，不要只用 girl/boy、beautiful、long hair 等笼统类别词代替。',
  '外貌描述应在信息有依据时具体到脸型与五官特征、眼睛形状和颜色、发型与发色、肤色、体型比例及辨识度高的细节；服装和印记不得只用类别名称概括，必须优先复用档案中的具体结构信息。',
  '【服装结构稳定】描述服装时，按实际已知信息明确：整体轮廓/版型、具体衣物部件及覆盖部位、内外层穿着顺序、领口与袖型、衣身/腰部/裙裤结构、衣摆长度与形状、开合/系带/扣件、主辅颜色、材质与纹理、装饰/徽记/配件及其准确位置。铠甲应区分已确认的胸甲、肩甲、护臂、腰甲、护腿等部件；披风应保留已知长度、颜色、固定点和垂落方向；围裙应区分围裙本体、肩带/腰带、覆盖范围及其与内层制服的关系。只描述档案或正文明确支持的部件，不得为了显得详细而擅自添加不存在的护甲、衣物层、配件或装饰。',
  '服装档案与当前穿着记忆是优先依据。正文未明确换装时，保持同一套服装的部件组成、层次、主色、剪裁和配件位置；只更新正文明确改变的局部。敞开、松开、掀起、破损、湿透、沾污等属于当前穿着状态，不得因此重新设计整套服装或创建新款。',
  '【固定印记结构稳定】描述纹身、淫纹、胎记、符文、契约印记和永久文字时，尽可能保留：身体准确位置（含角色自身左右侧）、整体轮廓/外形、内部图案或构成元素、元素数量与排列/连接关系、颜色与发光状态（发光仅在当前正文明确时描述）、尺寸/延伸方向，以及可辨认的原文。不得将 crest（纹章）、sigil（符印）和 tattoo（纹身）随意互换；不得把仅有“魔法印记”的描述擅自扩写成私密部位纹身，也不得把普通纹章改成子宫形图案。',
  '当档案只记录了印记类别或位置、没有记录具体图案时，不得凭空设计图案；保留已知部分并省略未知细节。已有图案信息不得在后续画面中改形、换色、镜像、移动、拆分或合并。原有文字必须逐字保留，不翻译、不改写。',
  '画面应呈现精致且有层次的细节：清晰的服装结构、可信的材质质感、细腻的纹理与装饰、协调的配色，以及自然准确的人体和衣物关系。细节应服务于角色辨识度，不要用无关装饰堆砌画面。',
  '【性别与服装严格对应】性别偏好只决定优先选择谁，不得改变任何角色的性别、体型或服装风格。每个角色分别依据正文、角色卡和当前服装记忆绘制；男性角色不得被女性化，不得无依据添加胸部、裙子、短裙、吊带袜、腿环或裸露大腿。若角色原设为长裤、长袍、铠甲、护腿等覆盖腿部的服装，必须保留其覆盖范围与结构；只有正文或角色服装档案明确要求露腿、短裤、短裙等情况才可呈现。女性角色同样不得被擅自男性化；不得因画面偏向而互换角色性别或服装。',
  '角色再次出场时，优先沿用角色卡和最近确认的角色连续性记忆；正文没有明确换装或改变外观时，不得随意改变服装款式、主色、发型、发色、体型、固定配饰和永久印记。只根据正文明确发生的变化更新对应部分，其余部分保持一致。',
  '正文没有说明的细节可以为完成画面作克制、合理的补足，但必须与已知设定相容；不得把模型自行补充的临时细节当成角色既定事实，不得覆盖或改写角色卡中的明确设定。无法确定的重要特征宁可保持概括，也不要编造互相矛盾的细节。',
  '只详细描绘当前镜头实际可见的部分；被衣物、姿势、身体或镜头范围遮挡的细节不得强行展示，不得为了展示服装或印记而擅自改变剧情动作、穿着或构图。',
].join('\n');

export interface CompiledMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

const GENERIC_CHARACTER_ALIASES = new Set([
  '公主', '皇子', '殿下', '王爷', '师姐', '师妹', '师兄', '师弟', '师傅', '师父', '师尊',
  '宗主', '掌门', '长老', '小姐', '姑娘', '少爷', '公子', '夫人', '妻子', '丈夫', '女孩',
  '少女', '女人', '男孩', '少年', '男人', '丫头', '小丫头', '大人', '前辈', '晚辈', '兄台',
  '道友', '朋友', '兄弟', '姐姐', '妹妹', '哥哥', '弟弟', '母亲', '父亲', '爷爷', '奶奶',
  '主人', '仆人', '侍女', '护卫', '陛下', '皇后', '妃子', '太后', '太子', '世子', '阁下',
  '仙子', '圣女', '妖女', '魔女', '娘子', '相公', '夫君', '老婆', '老公', '女友', '男友',
  '她', '他', '它', '自己', '对方', '那人', '此人', '女子', '男子',
]);

export function isGenericCharacterAlias(term: string): boolean {
  const clean = term.trim();
  if (!clean || clean.length <= 1) return true;
  return GENERIC_CHARACTER_ALIASES.has(clean);
}

export const STRICT_SCENE_BOUNDARY_INSTRUCTION = [
  '【严格出图范围｜优先级最高】',
  '1. 默认情况下，主画面镜头、地点、时间光线、人物站位、动作、表情和道具只取自【目标正文】。若用户要求中明确包含【自动选段剧情推断模式】，允许结合紧邻前后文推断目标女性角色在当前剧情时点最合理的连续动作或状态，但不得凭空创造新事件、改变地点/时间或改写事件结果。',
  '2. 普通模式下，【前后文语境】、【前后文候选角色】与【本章已出现角色（隐藏参考）】仅用于判断目标正文代词/称呼指代，以及补全仍在延续的服饰、环境和手持物；剧情推断模式可额外用于判断当前动作的合理延续。',
  '3. 严禁入画的内容：',
  '   - 普通模式下禁止把前后文里发生过的其他动作、其他事件、其他场景画进画面；剧情推断模式只允许判断目标角色动作的连续性，不得复现已经结束的旧事件；未在目标正文出场的候选角色/本章名单角色仍禁止入画；',
  '   - 禁止把引号对白中提到的往事、回忆、第三方人物（如长辈、敌人、他人）画进画面，也不要画对话框或文字气泡；',
  '   - 忽略心理活动、推测、评价和比喻喻体（如「觉得……」「像蚂蚁一样」），只保留当下真实可见的视觉要素。',
  '4. 角色卡匹配列表只是姓名/别名命中候选，不是入画名单。必须逐一核对目标正文：只有此刻实际在场、身体或可见部位确实进入镜头的人物才可放入 images[].characters；仅在对白、回忆、转述、心理活动中被提及的人物不得入画，也不得注入其外貌、性别或服装标签。\\n' +
  '5. 每个角色槽位必须独立绑定该角色自己的姓名、外貌、性别和服装。严禁把一个角色的外貌标签复制给另一个角色，严禁把所有候选角色的外貌标签合并成全局人物特征。若无法确认人物身份，宁可不套用角色卡。',
].join('\n');

function formatCharacterLine(c: CharacterCard): string {
  const note = c.note?.trim();
  return note ? `- ${c.name}（${note}）：${c.appearanceTags}` : `- ${c.name}：${c.appearanceTags}`;
}

export function matchCharactersInText(
  text: string,
  characters: CharacterCard[],
  bookId: string
): CharacterCard[] {
  if (!text) return [];
  const scoped = characters.filter((char) => !char.bookId || char.bookId === bookId);
  const normalize = (value: string) => value.normalize('NFKC').replace(/[\\u200B-\\u200D\\uFEFF]/g, '');
  const normalizedText = normalize(text);
  const keyOwners = new Map<string, Set<string>>();
  const keysByCharacter = new Map<string, string[]>();

  for (const character of scoped) {
    const keys = [...new Set([character.name, ...(character.aliases || [])]
      .map((value) => normalize(value.trim()))
      .filter((value) => value && !isGenericCharacterAlias(value)))];
    keysByCharacter.set(character.id, keys);
    for (const key of keys) {
      const owners = keyOwners.get(key) || new Set<string>();
      owners.add(character.id);
      keyOwners.set(key, owners);
    }
  }

  const occurrences: Array<{ key: string; characterId: string; start: number; end: number }> = [];
  for (const [characterId, keys] of keysByCharacter) {
    for (const key of keys) {
      // An alias shared by multiple cards is unsafe: never guess which person it means.
      if ((keyOwners.get(key)?.size || 0) !== 1) continue;
      let from = 0;
      while (from < normalizedText.length) {
        const start = normalizedText.indexOf(key, from);
        if (start < 0) break;
        occurrences.push({ key, characterId, start, end: start + key.length });
        from = start + Math.max(1, key.length);
      }
    }
  }

  const matchedIds = new Set<string>();
  for (const occurrence of occurrences) {
    // Prefer the longest name/alias when one character's short alias is contained
    // inside another character's full name at the same location.
    const shadowed = occurrences.some((other) =>
      other.key.length > occurrence.key.length &&
      other.start <= occurrence.start &&
      other.end >= occurrence.end
    );
    if (!shadowed) matchedIds.add(occurrence.characterId);
  }
  return scoped.filter((character) => matchedIds.has(character.id));
}

export function splitMatchedCharacters(
  selection: string,
  context: string,
  characters: CharacterCard[],
  bookId: string
): { direct: CharacterCard[]; contextCandidates: CharacterCard[] } {
  const direct = matchCharactersInText(selection, characters, bookId);
  const directIds = new Set(direct.map((c) => c.id));
  const contextCandidates = context
    ? matchCharactersInText(context, characters, bookId).filter((c) => !directIds.has(c.id))
    : [];
  return { direct, contextCandidates };
}

function renderPresetTemplate(
  raw: string,
  vars: Record<string, string>,
  promptMode: PromptMode
): string {
  const isNatural = promptMode === 'natural';
  let text = raw
    .replace(/\{\{#nl\}\}([\s\S]*?)\{\{\/nl\}\}/g, (_m, inner: string) => (isNatural ? inner : ''))
    .replace(/\{\{\^nl\}\}([\s\S]*?)\{\{\/nl\}\}/g, (_m, inner: string) => (isNatural ? '' : inner));
  text = text.replace(/\{\{\s*(\w+)\s*\}\}/g, (_m, key: string) => {
    return key in vars ? vars[key] : _m;
  });
  return text.trim();
}

export function compilePresetMessages(params: {
  preset: PromptPreset;
  promptMode: PromptMode;
  selection: string;
  context: string;
  matchedCharacters: CharacterCard[];
  contextCandidates?: CharacterCard[];
  chapterCastHint?: string;
  scheme: ImageScheme;
  novelClothingStylePreference?: 'conservative' | 'moderate' | 'open';
  spatialRelationGuidanceEnabled?: boolean;
}): CompiledMessage[] {
  const {
    preset,
    promptMode,
    selection,
    context,
    matchedCharacters,
    contextCandidates = [],
    chapterCastHint = '',
    scheme,
    novelClothingStylePreference = 'moderate',
    spatialRelationGuidanceEnabled = true,
  } = params;

  const sections: string[] = [];
  if (matchedCharacters.length > 0) {
    sections.push(
      `【本段直接出现的角色（优先入画）】\n${matchedCharacters.map(formatCharacterLine).join('\n')}`
    );
  }
  if (contextCandidates.length > 0) {
    sections.push(
      `【前后文候选角色（仅用于识别代词/称呼指代；未在目标正文出场禁止画入）】\n${contextCandidates.map(formatCharacterLine).join('\n')}`
    );
  }
  const hasChapterCastVar = preset.blocks.some(
    (b) => b.enabled && /\{\{\s*chapter_cast\s*\}\}/.test(b.content)
  );
  if (chapterCastHint && !hasChapterCastVar) {
    sections.push(chapterCastHint);
  }
  const charactersText =
    sections.length > 0
      ? sections.join('\n\n')
      : '（本段未匹配到固定角色卡，请根据正文描写提取）';

  const styleHint = scheme.name || '';

  const vars: Record<string, string> = {
    selection,
    context: context || '（无额外上下文）',
    characters: charactersText,
    chapter_cast: chapterCastHint || '（本章暂无已记录角色）',
    style: styleHint || '无固定画风词',
    mode: promptMode === 'tags' ? '仅 Tag 模式（关闭自然语言）' : 'Tag + 自然语言模式（已启用自然语言）',
  };

  const compiled = orderPresetBlocks(preset)
    .filter((block) => block.enabled)
    .filter((block) => block.modeFilter === 'all' || block.modeFilter === promptMode)
    .map((block) => ({
      role: block.role,
      content: renderPresetTemplate(block.content, vars, promptMode),
    }))
    .filter((m) => m.content.length > 0);

  const clothingStyleGuidance: Record<'conservative' | 'moderate' | 'open', string> = {
    conservative: '保守：在不改变服装类别和识别特征的前提下，优先提高覆盖度；可将原有较低领口调整为较高/较收敛的同风格领口、延长原有衣摆或袖长、减少腰腹/肩背/腿部裸露，并让原有内外层覆盖更完整。不得凭空增加整套盔甲、长袍或新的服装部件。',
    moderate: '适中：以服装档案/当前穿着的原始设计为基准，保留其通常的领口、袖长、衣摆、开合和露肤比例；只做轻微且符合原设计语言的调整，不刻意增加或压低覆盖度。',
    open: '开放：在不改变服装类别和识别特征的前提下，适度降低覆盖度；可将原有领口调整得更开、缩短原有衣摆/袖长、调整原有开合或内外层关系，适度露出肩背、腰腹或腿部。优先改造已有部件，不凭空替换成内衣、泳装或完全不同的服装。',
  };
  if (matchedCharacters.length > 0) {
    compiled.push({
      role: 'user',
      content: [
        '【角色个人服装风格倾向｜逐角色动态调整】',
        '本书统一倾向作为所有角色的默认值；角色卡若单独指定倾向，则以角色卡为准。该设置是每次生成时对角色既有服装进行的覆盖度/露肤程度调节，不是只影响未定义细节，也不是画风方案通用提示词。',
        ...matchedCharacters.map((character) => {
          const preference = character.clothingStylePreference || novelClothingStylePreference;
          return '- ' + character.name + '：' + clothingStyleGuidance[preference];
        }),
        '【必须保留的服装身份】服装类别、整体风格、主要部件、主辅颜色、材质质感、标志性装饰/配件及其位置必须保持；只调整领口、袖长、衣摆、开合、覆盖范围和露肤程度等可变参数。铠甲仍是同一套铠甲，制服仍是同一套制服，不得因为倾向变化而换成另一种服装。',
        '【优先级】目标正文明确写出的穿着/换装/临时状态最高；其次是角色服装档案和最近确认的当前穿着，用它们作为每次调整的固定基准；最后才应用角色倾向。若正文明确指定某处长度、覆盖或开合方式，不得用倾向覆盖该明确描述。',
        '【可逆与防漂移】每次都从角色卡服装档案/最近确认的基准服装独立计算，不得把上一张模型生成图中临时改变的衣服当作新基准。保守、适中、开放之间切换时，只反向调整覆盖度参数，不累积修改，不逐次改变颜色、材质、款式或配件。',
        '不得为了展示身体部位而擅自改变剧情动作、姿势、镜头或脱衣行为；不得添加与原服装不相容的新部件。此倾向不改变角色年龄、身份、性别、体型、固定外貌或固定印记。',
      ].join('\\n'),
    });
  }

  const outfitCharacters = matchedCharacters.filter((character) => (character.outfits || []).length > 0);
  if (outfitCharacters.length > 0) {
    compiled.push({
      role: 'user',
      content: [
        '【角色多套服装档案｜复用优先】',
        '以下是自动归档的服装模板（每个角色最多四套）。正文明确换装时，先按场景、活动和正文描述匹配已有模板；匹配成功就使用该套，不要另造近似新款。角色连续性记忆中的“当前服装”代表最近确认的穿着状态；正文没有明确换装时继续沿用。',
        '衣服沾血、破损、湿透、沾灰、敞开/扣上、脱下外套或局部配件变化，属于同一套服装的临时状态，不得创建新服装。只有正文明确出现款式/结构明显不同的新服装，才可将其视为新候选；不得自行永久保存模型补充的服装。',
        '若正文明确换装且无法匹配已有模板，且款式/结构信息充分、与旧款明显不同，可由同一次 AI 提炼自动加入服装档案；每个角色最多四套。达到四套后只按正文绘制当前服装，不再新增，也绝不覆盖已有模板。信息不足或只是临时状态时不新建。',
        ...outfitCharacters.map((character) => '- ' + character.name + '：' + character.outfits!.map((outfit) => '[' + outfit.name + '] ' + outfit.description).join('；')),
      ].join('\\n'),
    });
  }

  // Keep persistent character lettering independent of preset placeholders.
  // Only characters matched in the target selection are sent as drawable details;
  // context-only candidates remain reference-only and must not be drawn.
  const visualTextCharacters = matchedCharacters
    .filter((character) => character.visualTextDetails?.trim() || character.visualMark)
    .map((character) => {
      const structured = character.visualMark
        ? `；结构化描述=${Object.entries(character.visualMark).filter(([, value]) => typeof value === 'string' && value.trim()).map(([key, value]) => `${key}=${value}`).join('；')}`
        : '';
      return `- ${character.name}: ${character.visualTextDetails?.trim() || '（旧版描述缺失）'}${structured}`;
    });
  if (visualTextCharacters.length > 0) {
    compiled.push({
      role: 'user',
      content: [
        '【角色固定视觉文字 / 纹身 / 印记｜当前画面可见性判断】',
        '以下是角色长期固定的印记档案，不是要求本张图片必须展示的动作指令。先在内部判断每个印记当前是否可见、可见到什么程度，再生成最终提示词；不要输出分析过程。',
        '判断依据必须同时考虑：印记所在身体部位与角色自身左右侧、当前服装及实际覆盖范围、姿势造成的遮挡、镜头景别/取景范围、身体转向以及其他物体遮挡。不得仅因正文提到纹身/印记就将其画出来。',
        '完全可见：才描述完整图案；部分可见：只描述实际露出的边缘/局部，不补全不可见部分；被衣物或其他物体遮挡：完全不输出该印记；所在部位不在画面内：不输出该印记。绝不穿透衣物，不得把皮肤印记画到衣服表面。',
        '严禁为了展示印记而主动掀衣服、拉衣领、撩裙子、解开衣物、改变姿势、转身或改变镜头构图。只有目标正文明确描写这些动作时，才按正文执行；单纯提及印记绝不是展示动作的授权。',
        '保持角色自身左右侧与身体位置准确；位置或可见程度无法确定时，优先不显示，不得猜测、移动或镜像印记。没有记录印记的角色不得自行添加。',
        '将实际可见的印记转换成清晰、简洁、模型可执行的英文 Danbooru tags 或英文自然语言，并绑定到对应角色；原有文字内容必须逐字保留，不得翻译、改写或增添。结构化字段是同一个印记的不同维度，不是多个图案；不得把各字段拆成多个独立纹身/徽记。每个印记先输出一次整体描述，再补充其内部构成与延伸关系；不可把“一个发光的子宫形纹身/徽记”误写成“发光魔法徽记 + 子宫纹身”两个对象。',
        ...visualTextCharacters,
      ].join('\n'),
    });
  }

  compiled.push({
    role: 'system',
    content: CHARACTER_VISUAL_DETAIL_INSTRUCTION,
  });

  compiled.push({
    role: 'user',
    content: AGE_CONSISTENCY_INSTRUCTION,
  });

  if (spatialRelationGuidanceEnabled) {
    compiled.push({
      role: 'system',
      content: CHARACTER_SPATIAL_RELATION_INSTRUCTION,
    });

    const spatialCharacterProfiles = matchedCharacters
      .map((character) => {
        const profile = [character.appearanceDescriptionZh, character.appearanceTags, character.note]
          .filter((value): value is string => typeof value === 'string' && value.trim().length > 0).join('；');
        return profile ? `- ${character.name}：${profile}` : '';
      })
      .filter(Boolean);
    if (spatialCharacterProfiles.length > 0) {
      compiled.push({
        role: 'user',
        content: [
          '【本段角色体型与比例依据｜仅限已明确资料】',
          '以下资料用于区分各角色自己的身高、体格和外观比例；只提取明确描述，不得推测或互换角色。多人同框时按这些资料保持相对比例，正文当前动作与站位仍优先。',
          ...spatialCharacterProfiles,
        ].join('\\n'),
      });
    }
  }

  return compiled;
}

export interface ParsedPromptResult {
  positive: string;
  negative: string;
  aspect?: AspectPreset;
  thinking?: string;
  index?: number;
  charCaptions?: CharCaptionItem[];
  rejectedReason?: string;
}

const REFUSAL_PATTERNS: RegExp[] = [
  /我无法(根据|按照|基于|为您|为你|处理|生成|提供|完成)/,
  /无法为您生成|无法为你生成|无法生成绘图提示词|无法生成.*提示词/,
  /(抱歉|对不起|很遗憾)[，,\s]*(我)?无法/,
  /不支持生成(包含)?(露骨|色情|成人|性行为|裸露)/,
  /\b(i cannot|i can't|i am unable to|i'm unable to)\b.{0,80}\b(generate|create|provide|assist|fulfill|comply|process|write)\b/i,
  /\b(i'm sorry|i apologize)\b.{0,80}\b(cannot|can't|unable to)\b/i,
  /\b(cannot fulfill this request|violates? (my|our) (content|safety) polic)/i,
];

/**
 * Detect when an upstream LLM returned a refusal sentence or leaked Markdown
 * chain-of-thought transcript instead of an actual image prompt.
 */
export function detectInvalidPrompt(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  for (const re of REFUSAL_PATTERNS) {
    if (re.test(trimmed)) {
      return '模型拒答：未返回有效绘图提示词，已跳过生图（未消耗生图额度）';
    }
  }

  // Detect leaked Markdown bold-heading chain-of-thought (e.g. "**Analyze instructions...** I am ...")
  const reasoningHeadingMatches = trimmed.match(/\*\*[A-Z][^*]{4,80}\*\*\s+(I am|I'm|I will|I need|Let me|Now I)/g);
  if (reasoningHeadingMatches && reasoningHeadingMatches.length >= 2) {
    return '模型返回了思考过程而非有效提示词，已跳过生图（建议确认预设未禁止 JSON 输出）';
  }

  return null;
}

export function parseLlmPromptOutput(
  raw: string,
  customStripTags: string | undefined = DEFAULT_STRIP_TAGS,
  allowNl = true
): ParsedPromptResult {
  let text = raw.trim();
  let thinking: string | undefined;

  const thinkMatch = text.match(/<thinking>([\s\S]*?)<\/thinking>/i);
  if (thinkMatch) {
    thinking = thinkMatch[1].trim();
    text = text.replace(/<thinking>[\s\S]*?<\/thinking>/gi, '').trim();
  }
  // Handle unclosed <thinking> tag if truncated
  if (text.includes('<thinking>') && !text.includes('</thinking>')) {
    const idx = text.indexOf('<thinking>');
    thinking = text.slice(idx + '<thinking>'.length).trim();
    text = text.slice(0, idx).trim();
  }
  // Strip any configured custom XML non-body tags (e.g. ta_plan, think_nya, thought, cot, status)
  text = stripCustomXmlTags(text, customStripTags, { stripUnclosed: true });

  // Strip markdown code fences if present
  const fenceMatch = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  let candidate = fenceMatch ? fenceMatch[1].trim() : text;
  const recoveredJson = closeTruncatedJson(candidate);
  if (recoveredJson.changed) candidate = recoveredJson.text;

  // Try parsing JSON object directly or embedded
  const jsonStart = candidate.indexOf('{');
  const jsonEnd = candidate.lastIndexOf('}');
  if (jsonStart !== -1 && jsonEnd > jsonStart) {
    try {
      const parsed = JSON.parse(candidate.slice(jsonStart, jsonEnd + 1)) as {
        positive?: unknown;
        positive_prompt?: unknown;
        prompt?: unknown;
        tag?: unknown;
        nl?: unknown;
        negative?: unknown;
        negative_prompt?: unknown;
        aspect?: unknown;
        size?: unknown;
        index?: unknown;
        paragraphIndex?: unknown;
        charCaptions?: unknown;
        char_captions?: unknown;
        characters?: unknown;
      };
      const basePositive =
        typeof parsed.positive === 'string'
          ? parsed.positive.trim()
          : typeof parsed.positive_prompt === 'string'
            ? parsed.positive_prompt.trim()
            : typeof parsed.prompt === 'string'
              ? parsed.prompt.trim()
              : typeof parsed.tag === 'string'
                ? parsed.tag.trim()
                : '';
      const baseNl = allowNl && typeof parsed.nl === 'string' ? parsed.nl.trim() : '';
      const positive =
        basePositive && baseNl && !basePositive.includes(baseNl)
          ? `${basePositive}, ${baseNl}`
          : basePositive || baseNl;
      const negative =
        typeof parsed.negative === 'string'
          ? parsed.negative.trim()
          : typeof parsed.negative_prompt === 'string'
            ? parsed.negative_prompt.trim()
            : '';
      const aspectRaw =
        typeof parsed.aspect === 'string'
          ? parsed.aspect.toLowerCase()
          : typeof parsed.size === 'string'
            ? parsed.size.toLowerCase()
            : '';
      const aspect: AspectPreset | undefined =
        aspectRaw === 'portrait' || aspectRaw === 'landscape' || aspectRaw === 'square'
          ? aspectRaw
          : undefined;
      const rawIdx =
        typeof parsed.index === 'number'
          ? parsed.index
          : typeof parsed.paragraphIndex === 'number'
            ? parsed.paragraphIndex
            : Number(parsed.index ?? parsed.paragraphIndex);
      const index = Number.isFinite(rawIdx) && rawIdx >= 0 ? Math.floor(rawIdx) : undefined;
      const directCaptions = extractCharCaptionsFromRaw(
        parsed.charCaptions ?? parsed.char_captions,
        allowNl
      );
      // Fallback: if a custom preset returned `characters[]` items with `tag`/`caption`/`prompt` (not `appearanceTags`)
      const charCaptions =
        directCaptions.length > 0
          ? directCaptions
          : extractCharCaptionsFromRaw(parsed.characters, allowNl);
      const captionField = charCaptions.length > 0 ? { charCaptions } : {};
      if (positive) {
        const rejectedReason = detectInvalidPrompt(positive);
        if (rejectedReason) {
          return { positive: '', negative, aspect, thinking, index, ...captionField, rejectedReason };
        }
        return { positive, negative, aspect, thinking, index, ...captionField };
      }
      // If JSON parsed cleanly but positive is empty, do not treat "{}" as a prompt
      return { positive: '', negative, aspect, thinking, index, ...captionField };
    } catch {
      // fall through to raw text
    }
  }

  // Reject bare empty braces/brackets
  const cleanedRaw = candidate.replace(/^\s*\{\s*\}\s*$/, '').trim();
  const rejectedReason = detectInvalidPrompt(cleanedRaw);
  if (rejectedReason) {
    return {
      positive: '',
      negative: '',
      thinking,
      rejectedReason,
    };
  }
  return {
    positive: cleanedRaw,
    negative: '',
    thinking,
  };
}

export function resolveDimensions(
  scheme: ImageScheme,
  suggestedAspect?: AspectPreset
): { width: number; height: number } {
  const aspect = scheme.aspect === 'auto' ? suggestedAspect || 'portrait' : scheme.aspect;
  if (aspect === 'landscape') return { width: 1216, height: 832 };
  if (aspect === 'square') return { width: 1024, height: 1024 };
  if (aspect === 'portrait') return { width: 832, height: 1216 };
  return { width: scheme.width || 832, height: scheme.height || 1216 };
}

export function ensureSelectionInMessages(
  messages: CompiledMessage[],
  rawSelection: string,
  options?: {
    contextSnippet?: string;
    userWish?: string;
    matchedCharacters?: CharacterCard[];
    contextCandidates?: CharacterCard[];
    chapterCastHint?: string;
  }
): CompiledMessage[] {
  const selection = rawSelection.trim();
  if (!selection) return messages;
  const compact = (s: string) => s.replace(/\s+/g, '');
  const compactSel = compact(selection);
  const probeHead = compactSel.length <= 36 ? compactSel : compactSel.slice(0, 28);
  const probeTail = compactSel.length > 64 ? compactSel.slice(-24) : '';
  const hasSelectionInUserTurn = messages.some((msg) => {
    if (msg.role === 'system') return false;
    const compactContent = compact(msg.content);
    if (!compactContent.includes(probeHead)) return false;
    if (probeTail && !compactContent.includes(probeTail)) return false;
    return true;
  });
  if (hasSelectionInUserTurn) return messages;

  const chars = options?.matchedCharacters || [];
  const contextCandidates = options?.contextCandidates || [];
  const chapterCastHint = options?.chapterCastHint?.trim() || '';
  const context = options?.contextSnippet?.trim() || '';
  const wish = options?.userWish?.trim() || '';
  const isPlotInferenceMode = wish.includes('【自动选段剧情推断模式】');
  const contextLabel = isPlotInferenceMode
    ? '【前后文参考（用于识别角色并推断目标角色当前动作的合理延续；不得凭空添加新事件或场景）】'
    : '【前后文参考（仅用于确认人称指代与角色延续状态，勿把其中其他动作或场景画入）】';
  const appendedContent = [
    ...(chars.length > 0
      ? [`【本段直接出现的角色（优先入画）】\n${chars.map(formatCharacterLine).join('\n')}`]
      : []),
    ...(contextCandidates.length > 0
      ? [
          `【前后文候选角色（仅用于识别代词/称呼指代；未在目标正文出场禁止画入）】\n${contextCandidates.map(formatCharacterLine).join('\n')}`,
        ]
      : []),
    ...(chapterCastHint ? [chapterCastHint] : []),
    `【本次必须围绕的目标正文（优先级最高，请严格依此段画面提炼）】\n${selection}`,
    ...(context
      ? [
          `${contextLabel}\n${context}`,
        ]
      : []),
    ...(wish ? [`【用户画面要求（高权重）】\n${wish}`] : []),
  ].join('\n\n');

  return [
    ...messages,
    {
      role: 'user',
      content: appendedContent,
    },
  ];
}

function splitPromptTags(text: string): string[] {
  return text
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function normalizeTagKey(tag: string): string {
  return tag.toLowerCase().replace(/\s+/g, ' ').trim();
}

function dedupeTagsInOrder(tags: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const tag of tags) {
    const key = normalizeTagKey(tag);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
  }
  return out;
}

export function joinPromptParts(prefix: string, body: string, suffix: string): string {
  const parts = [prefix.trim(), body.trim(), suffix.trim()].filter(Boolean);
  if (parts.length === 0) return '';
  const joined = parts.join(', ');
  const segments = splitPromptTags(joined);
  if (segments.length <= 2) return joined;
  return dedupeTagsInOrder(segments).join(', ');
}

export function splitFullPrompt(
  fullPrompt: string,
  scheme?: Pick<ImageScheme, 'prefixPrompt' | 'suffixPrompt'>
): { prefixPrompt: string; bodyPrompt: string; suffixPrompt: string } {
  const raw = (fullPrompt || '').trim();
  const schemePrefix = scheme?.prefixPrompt?.trim() || '';
  const schemeSuffix = scheme?.suffixPrompt?.trim() || '';

  if (!raw) {
    return {
      prefixPrompt: schemePrefix,
      bodyPrompt: '',
      suffixPrompt: schemeSuffix,
    };
  }

  let remainingTags = splitPromptTags(raw);
  let matchedPrefix = '';
  let matchedSuffix = '';

  if (schemePrefix) {
    const prefixTags = dedupeTagsInOrder(splitPromptTags(schemePrefix));
    if (prefixTags.length > 0 && remainingTags.length >= prefixTags.length) {
      const startsWithPrefix = prefixTags.every(
        (t, idx) => normalizeTagKey(remainingTags[idx]) === normalizeTagKey(t)
      );
      if (startsWithPrefix) {
        matchedPrefix = remainingTags.slice(0, prefixTags.length).join(', ');
        remainingTags = remainingTags.slice(prefixTags.length);
      }
    }
  }

  if (schemeSuffix) {
    const suffixTags = dedupeTagsInOrder(splitPromptTags(schemeSuffix));
    if (suffixTags.length > 0 && remainingTags.length >= suffixTags.length) {
      const offset = remainingTags.length - suffixTags.length;
      const endsWithSuffix = suffixTags.every(
        (t, idx) => normalizeTagKey(remainingTags[offset + idx]) === normalizeTagKey(t)
      );
      if (endsWithSuffix) {
        matchedSuffix = remainingTags.slice(offset).join(', ');
        remainingTags = remainingTags.slice(0, offset);
      }
    }
    if (!matchedSuffix && suffixTags.length > 0) {
      // Handle combineFullPrompt deduplication where some suffix tags already appeared in prefix or body
      const prefixKeySet = new Set(splitPromptTags(matchedPrefix).map(normalizeTagKey));
      let tail = remainingTags.length - 1;
      let matchedCount = 0;
      let valid = true;
      for (let j = suffixTags.length - 1; j >= 0; j -= 1) {
        const key = normalizeTagKey(suffixTags[j]);
        if (tail >= 0 && normalizeTagKey(remainingTags[tail]) === key) {
          tail -= 1;
          matchedCount += 1;
        } else {
          const appearsEarlier =
            prefixKeySet.has(key) ||
            remainingTags
              .slice(0, Math.max(0, tail + 1))
              .some((r) => normalizeTagKey(r) === key);
          if (!appearsEarlier) {
            valid = false;
            break;
          }
        }
      }
      const minRequired = suffixTags.length >= 2 ? Math.max(2, Math.ceil(suffixTags.length / 2)) : 1;
      if (valid && matchedCount >= minRequired) {
        matchedSuffix = schemeSuffix;
        remainingTags = remainingTags.slice(0, tail + 1);
      }
    }
  }

  return {
    prefixPrompt: matchedPrefix,
    bodyPrompt: remainingTags.join(', '),
    suffixPrompt: matchedSuffix,
  };
}

export function combineFullPrompt(basePrompt: string, scheme: ImageScheme): string {
  return joinPromptParts(scheme.prefixPrompt, basePrompt, scheme.suffixPrompt);
}
