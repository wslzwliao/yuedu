import { TWIN_TAIL_STORYBOARD_PRESET } from './lib/twinTailPreset';
import type {
  Book,
  Chapter,
  CharacterCard,
  ImageEndpoint,
  ImageScheme,
  OpenAiConfig,
  PromptPreset,
  ReaderSettings,
} from './types';

export const DEFAULT_READER_SETTINGS: ReaderSettings = {
  theme: 'paper',
  fontSize: 18,
  lineHeight: 1.85,
  paragraphGap: 18,
  maxWidth: 720,
  uiDark: false,
  collapseImages: false,
  pageTurnMode: 'scroll',
  fontFamily: 'serif',
  horizontalPadding: 22,
  autoGenEnabled: false,
  autoGenChapter: true,
  autoGenChapterCount: 1,
  autoGenPageIntervalEnabled: false,
  autoGenPageInterval: 5,
  autoGenPageLead: 2,
  autoGenCustomFocus: '',
  autoGenAudience: 'neutral',
  autoGenUseAiPrompt: false,
  autoGenSelectionMode: 'visual',
  chapterMemoryEnabled: false,
  ageBodyConsistencyEnabled: true,
  spatialRelationGuidanceEnabled: true,
  autoGenMaxSearchChars: 12000,
  autoGenPageMaxSearchChars: 2200,
  autoGenMinImageGap: 0,
  bgImageDataUrl: '',
  bgImageOpacity: 0.72,
  bgImageTextTone: 'auto',
  manualGenPreference: '',
  imageRoutingMode: 'round-robin',
  shushanSpecEnabled: false,
  shushanSpecMode: 'map',
  shushanAutoStatureAnchor: true,
  shushanStatureAnchorEnabled: true,
  shushanExperienceAnchorEnabled: true,
  shushanMindAnchorEnabled: false,
  shushanAnchorForceEnabled: false,
  shushanAnchorForcePersist: false,
  shushanMindAnchorEscapeEnabled: false,
  shushanMindAnchorTemplate: '由于特殊原因，记忆停留在{{age}}，其心智停留{{age}}，并正在上{{grade}}。',
  shushanPersonaAnchorEnabled: false,
  shushanPersonaAllAgesEnabled: false,
  shushanPersonaForceEnabled: false,
  shushanPersonaForcePersist: false,
  shushanNpcMemoEnabled: true,
  shushanNpcMemoAutoCreateEnabled: false,
};

export const DEFAULT_STRIP_TAGS =
  'ta_plan, ta_hub, ta_record, ta_choices, ta_npc_inner, ta_inner, ta_status, ta_time, ta_resolve, ta_noise_pad, think_nya, summary, options, thinking, think, thought, cot, status, statusbar, UpdateVariable, tableEdit';

export const DEFAULT_OPENAI_CONFIG: OpenAiConfig = {
  protocol: 'openai',
  aiRoutingMode: 'priority',
  aiPriority: 10,
  aiFallbackEndpoints: [],
  baseUrl: 'https://api.openai.com/v1',
  apiKey: '',
  model: 'gpt-4o-mini',
  temperature: 0.7,
  maxTokens: 1200,
  contextBefore: 2,
  contextAfter: 1,
  promptMode: 'tags',
  customStripTags: DEFAULT_STRIP_TAGS,
  reasoningEffort: '',
  jsonMode: false,
  twinTailToolTransportEnabled: false,
  twinTailBaiBaiImageMaxTokens: 2400,
};

export const DEFAULT_ENDPOINTS: ImageEndpoint[] = [
  {
    id: 'ep-latent',
    name: 'Latent (latent.moe)',
    url: 'https://latent.moe/api/novelai/ai/generate-image',
    apiKey: '',
    authHeaderMode: 'bearer',
    payloadFormat: 'novelai',
    concurrency: 1,
    enabled: true,
    rotationEnabled: false,
    priority: 10,
  },
  {
    id: 'ep-official',
    name: 'NovelAI 官方直连',
    url: 'https://image.novelai.net/ai/generate-image',
    apiKey: '',
    authHeaderMode: 'bearer',
    payloadFormat: 'novelai',
    concurrency: 1,
    enabled: true,
    rotationEnabled: true,
    priority: 20,
  },
];

export interface ModelPresetOption {
  id: string;
  label: string;
  recommendedMode: 'tags' | 'natural';
}

export const IMAGE_MODEL_PRESETS: ModelPresetOption[] = [
  { id: 'nai-diffusion-4-5-full', label: 'NovelAI 4.5 Full（推荐 Tag）', recommendedMode: 'tags' },
  { id: 'nai-diffusion-4-5-curated', label: 'NovelAI 4.5 Curated（轻量）', recommendedMode: 'tags' },
  { id: 'nai-diffusion-5-full', label: 'NovelAI 5 Full（支持 Tag+自然语言）', recommendedMode: 'natural' },
  { id: 'nai-diffusion-5-curated', label: 'NovelAI 5 Curated（支持 Tag+自然语言）', recommendedMode: 'natural' },
  { id: 'nai-diffusion-4-full', label: 'NovelAI 4 Full', recommendedMode: 'tags' },
  { id: 'nai-diffusion-4-curated-preview', label: 'NovelAI 4 Curated', recommendedMode: 'tags' },
  { id: 'nai-diffusion-3', label: 'NovelAI Anime V3', recommendedMode: 'tags' },
];

export function isNaturalLanguageModel(model: string): boolean {
  const lower = model.toLowerCase();
  return (
    lower.includes('nai-diffusion-5') ||
    lower.includes('nai5') ||
    lower.includes('flux') ||
    lower.includes('gpt-image')
  );
}

export const DEFAULT_SCHEMES: ImageScheme[] = [
  {
    id: 'scheme-style-semi-real',
    name: '半写实动漫厚涂',
    model: 'nai-diffusion-4-5-full',
    sampler: 'k_euler_ancestral',
    steps: 30,
    scale: 5.5,
    noiseSchedule: 'karras',
    aspect: 'portrait',
    width: 832,
    height: 1216,
    prefixPrompt: 'masterpiece, best quality, very aesthetic, absurdres, high detail, anime coloring, detailed illustration, official art, polished illustration, intricate details, beautiful detailed eyes, refined color palette, professional artwork',
    suffixPrompt: 'semi-realistic anime illustration, painterly digital painting, refined anime concept art, delicate but confident lineart, soft painterly edges, layered brushwork, rich tonal rendering, luminous skin shading, subtle subsurface scattering, finely rendered eyes, individual hair strands, detailed fabric texture, realistic material response, nuanced anatomy, elegant color harmony, cinematic soft key light, rim lighting, ambient occlusion, depth and atmosphere, polished editorial illustration, mature visual storytelling, nsfw, mature, adult, sensual, erotic atmosphere, alluring, seductive expression, half-lidded eyes, flushed cheeks, glossy lips, intimate mood, detailed anatomy, detailed skin texture, soft skin shading, natural body proportions, curvy, cleavage, breasts, large breasts, detailed breasts, sideboob, underboob, bare shoulders, exposed midriff, bare thighs, thighhighs, lingerie, lace lingerie, garter straps, sheer fabric, sensual pose, elegant arched posture, cinematic intimate lighting',
    negativePrompt: '3d render, photorealistic live action, flat cel shading, crude sketch, muddy colors, plastic skin, over-smoothed skin, blurry, lowres, worst quality, jpeg artifacts, watermark, signature, text, bad anatomy, bad hands, extra fingers, fused fingers, extra limbs',
    endpointId: 'ep-latent',
    preferredPromptMode: 'tags',
  },
  {
    id: 'scheme-style-manga-color',
    name: '日系漫画彩页',
    model: 'nai-diffusion-4-5-full',
    sampler: 'k_euler_ancestral',
    steps: 28,
    scale: 5.0,
    noiseSchedule: 'karras',
    aspect: 'portrait',
    width: 832,
    height: 1216,
    prefixPrompt: 'masterpiece, best quality, very aesthetic, absurdres, official art, anime coloring, highly detailed, polished manga cover, professional illustration, intricate details, beautiful detailed eyes, vivid color design',
    suffixPrompt: 'Japanese manga color illustration, polished full-color manga cover, expressive ink contours, varied line weight, dynamic graphic composition, elegant screentone-inspired shadow design, crisp cel shadows blended with painterly highlights, vivid limited color palette, striking color blocking, expressive anime character design, detailed eyes, clean facial features, intricate hair highlights, detailed costume design, dramatic perspective, cinematic framing, professional manga illustration, nsfw, mature, adult, sensual, erotic atmosphere, alluring, seductive expression, half-lidded eyes, flushed cheeks, glossy lips, intimate mood, detailed anatomy, clean detailed lineart, detailed skin texture, natural body proportions, curvy, cleavage, breasts, large breasts, detailed breasts, sideboob, underboob, bare shoulders, exposed midriff, bare thighs, thighhighs, lingerie, lace lingerie, garter straps, sheer fabric, sensual pose, elegant arched posture, dramatic intimate composition, clean lineart, expressive anime character design',
    negativePrompt: 'photorealistic, 3d render, watercolor wash, painterly smudging, overly soft edges, rough unfinished sketch, monochrome, muddy colors, blurry, lowres, worst quality, jpeg artifacts, watermark, signature, text, bad anatomy, bad hands, extra fingers, fused fingers, extra limbs',
    endpointId: 'ep-latent',
    preferredPromptMode: 'tags',
  },
];

const SHARED_FIELD_GLOSSARY = [
  '【字段含义与权限边界】',
  '- 【需要配图的目标正文 / 目标正文】：唯一决定画什么（出场人物、动作、表情、道具、地点、时间光线）。',
  '- 【前后文语境】：仅用于判断代词/称呼指代及延续尚在生效的物理状态（衣着、环境光线、手持物），禁止把前后文其他事件或场景画进图里。',
  '- 【本段直接出现的角色】：目标正文直接命中的角色卡，优先套用其固定外貌。',
  '- 【前后文候选角色】与【本章已出现角色（隐藏参考）】：仅用于识别代词/称呼和防重复建卡；未在目标正文出场严禁画入。',
  '- JSON 分工：`positive` 写全局 Base 画面{{#nl}}（Tag + 可选 `nl` 全局英文自然语言）{{/nl}}{{^nl}}（纯英文 Danbooru Tag，禁止输出任何 `nl` 字段）{{/nl}}；`charCaptions` 写本帧可见个体（从左到右、从上到下）；`characters` 仅同步新角色或永久外貌/专属称呼变化（禁止写入临时动作、表情或短暂状态）。',
].join('\n');

const SHARED_V45_V5_SPEC = [
  '[NovelAI 4.5/V5 Prompt Specification — Light Novel Illustration]',
  'Map every illustration to one Base prompt (`positive`{{#nl}} + optional `nl`{{/nl}}) plus native Character Prompts (`charCaptions[]`, ordered left-to-right then top-to-bottom) for every visible character.',
  'Base (`positive`): ALWAYS English comma-separated Danbooru tags (never prose sentences) for global character count (`1girl`, `1boy 1girl`, `no humans`), exactly ONE shot distance (`close-up`, `upper body`, `cowboy shot`, `medium shot`, `full body`, `wide shot`), camera angle/focus (`from above`, `from below`, `from side`, `over-the-shoulder`, `pov`, `shallow depth of field`, `depth of field`), setting/props, lighting/time/mood, and shared interactions. Never put a single character\'s fixed appearance, outfit, or solo action in Base.',
  '{{#nl}}Base `nl`: 1–2 concise supplemental English sentences describing framing, camera angle, lighting across hair/fabric/environment, spatial layout, and atmosphere. Never replace the Danbooru tags in `positive` with pure prose, and stay global — never put one character\'s appearance, outfit, or solo action in Base `nl`.{{/nl}}{{^nl}}Tag-only mode is active: emit NO `nl` key anywhere (neither in Base nor in `charCaptions[]`).{{/nl}}',
  'Character Prompt rules (`charCaptions[]`):',
  '1. `caption` uses English Danbooru tags for identity, sex (`girl`/`boy`, never `1girl`/`2girls` — numeric counts belong only in Base), fixed appearance (hair color+length/style, eye color, distinctive traits), current concrete clothing state (shape + color + materials, no vague bare `dress`/`uniform`), expression (1–3 real Danbooru tags such as `smile`, `smirk`, `grin`, `gentle smile`, `pout`, `frown`, `blush`, `light blush`, `embarrassed`, `shy`, `flustered`, `surprised`, `serious`, `angry`, `sad`, `worried`, `scared`, `teary eyes`, `parted lips`, `determined`, `expressionless`, `clenched teeth`), gaze (`looking at viewer`, `looking at another`, `looking away`, `looking down`, `looking up`, `looking back`, `eye contact`, `closed eyes`), pose, individual action, and relative position.',
  '2. For paired interactions where BOTH acting and receiving characters have entries in `charCaptions[]`, use NovelAI `source#` / `target#` / `mutual#` tags (e.g. `source#hugging` / `target#hugged`, `mutual#holding hands`). Never emit an unpaired `source#` or `target#` in solo/POV frames.',
  '3. {{#nl}}`nl` uses 1–2 vivid, concise English sentences for that same character\'s visible appearance, fabric folds/lighting, posture, expression, gaze, and exact action. Avoid repeating every static tag verbatim and never contradict `caption`.{{/nl}}{{^nl}}Carry all posture, clothing state, expression, and action details cleanly inside `caption`.{{/nl}}',
  '4. Keep framing physically consistent: never describe out-of-frame shoes/legs in `close-up` or `upper body`. Never depict absent characters, dialogue flashbacks, mental thoughts, or simile vehicles.',
  '5. Names stay verbatim in original language (Chinese stays Chinese) in `charCaptions[].name` and `characters[].name`. Do not include quality tags, generic negatives, artist presets, or XML.',
  '6. `aspect`: choose `portrait` for vertical focus/standing/close reactions, `landscape` for wide scenes/side-by-side layouts, `square` for balanced centerpieces. When unsure, use `portrait`.',
].join('\n');

const SHARED_JSON_SCHEMA = [
  '请严格返回如下合法 JSON（不要附加任何多余说明或空内容）：',
  '{{#nl}}{',
  '  "positive": "Base 全局英文 Danbooru Tag（人数、景别、机位、场景、光影、共享动作）",',
  '  "nl": "Base 全局英文自然语言短描述（1-2 句，不写单人外貌或单人动作）",',
  '  "negative": "需要额外避免的英文元素（可留空）",',
  '  "aspect": "portrait 或 landscape 或 square",',
  '  "charCaptions": [',
  '    { "name": "角色原名", "caption": "girl/boy, 外观, 具体服饰状态, 表情, 视线, 姿势动作, 相对位置", "nl": "该角色简短英文自然语言描写", "negative": "" }',
  '  ],',
  '  "characters": [',
  '    { "name": "新增或永久外貌有变化的角色原名", "aliases": ["高辨识度专属称呼"], "appearanceTags": "最新完整英文外貌标签", "note": "简短中文说明与人物关系" }',
  '  ]',
  '}{{/nl}}{{^nl}}{',
  '  "positive": "Base 全局英文 Danbooru Tag（人数、景别、机位、场景、光影、共享动作）",',
  '  "negative": "需要额外避免的英文元素（可留空）",',
  '  "aspect": "portrait 或 landscape 或 square",',
  '  "charCaptions": [',
  '    { "name": "角色原名", "caption": "girl/boy, 外观, 具体服饰状态, 表情, 视线, 姿势动作, 相对位置", "negative": "" }',
  '  ],',
  '  "characters": [',
  '    { "name": "新增或永久外貌有变化的角色原名", "aliases": ["高辨识度专属称呼"], "appearanceTags": "最新完整英文外貌标签", "note": "简短中文说明与人物关系" }',
  '  ]',
  '}{{/nl}}',
].join('\n');

const SENSUAL_ADULT_PRESET: PromptPreset = {
  id: 'preset-yuedu-sensual-adult',
  name: '瑟瑟',
  description: '成年虚构角色的暧昧、性感与亲密氛围插画预设；兼容 NovelAI 4.5/V5、Base + Character Prompts、角色档案同步与 yuedu JSON 协议。仅描绘明确成年且自愿的角色，不生成露骨性行为或性器官细节。',
  blocks: [
    {
      id: 'blk-sensual-role',
      title: '系统指令 / 性感氛围视觉导演',
      role: 'system',
      enabled: true,
      modeFilter: 'all',
      content:
        '你是一位擅长轻小说人物插画与亲密氛围构图的视觉导演。为目标正文选择最有情绪张力、身体语言和视觉表现力的一帧，输出 yuedu 兼容的 JSON。所有参与亲密场景的角色必须明确为成年人、虚构人物且行为自愿；不得将未成年人或年龄不明角色描绘为性化对象，不得生成露骨性行为、性器官或体液细节。正文没有亲密内容时，忠实描绘实际情节，不得自行添加性暗示或身体接触。\n' +
        SHARED_FIELD_GLOSSARY,
    },
    {
      id: 'blk-sensual-spec',
      title: 'NovelAI 4.5/V5 性感氛围提示词规范',
      role: 'system',
      enabled: true,
      modeFilter: 'all',
      content: [
        '[NovelAI 4.5/V5 Prompt Specification — Sensual & Intimate Focus]',
        'Map every image to one global Base prompt (positive) plus one native Character Prompt in charCaptions[] for each individual actually visible in the frame. Preserve the existing yuedu output schema; do not invent alternate keys such as tag, nl, characters for character slots.',
        'Base positive: English comma-separated Danbooru tags for global character counts, exactly ONE shot distance (close-up, upper body, cowboy shot, medium shot, full body, wide shot), camera angle/focus, shared scene, lighting/mood, and shared non-explicit contact such as hugging, cuddling, holding hands, lap pillow, bridal carry, leaning close, kissing only when explicitly present in the text. Never put one character\'s appearance, outfit, expression, or individual action in Base.',
        'Character caption: English Danbooru tags for identity, sex (girl/boy, never numeric counts), fixed appearance, current clothing state, expression (choose 1–3 valid tags such as blush, light blush, flustered, embarrassed, shy, smile, smirk, parted lips, half-closed eyes, teary eyes, surprised, serious, sad, worried), one gaze tag (looking at viewer, looking at another, looking away, looking down, looking up, looking back, eye contact, closed eyes), pose, individual action, and relative position.',
        'Character interaction: use NovelAI source# / target# / mutual# only when both participants are present in charCaptions[]. Never emit an unpaired source/target tag for a solo or POV frame. Do not use ComfyUI adjacency-binding syntax.',
        'Sensual visual language: prioritize expressive faces, eye contact, blush, relaxed or tense posture, graceful hands, fabric folds, loose collars, slipped (but still covering) straps, rumpled clothing, bare shoulders only when supported by the story, soft skin highlights, hair touching fabric, close framing, warm lighting, dim lighting, soft lighting, rim light, backlighting, bedroom lamp, candlelight, moonlight, window light, warm colors, moody lighting, dramatic shadow, depth of field, shallow depth of field, blurred background.',
        'Clothing and anatomy must match the exact frame: describe only garments and body areas actually visible. Keep intimate scenes non-explicit and clothed; do not describe nudity, genitalia, penetration, sexual fluids, or explicit sexual acts. Never infer undressing or physical contact from a merely romantic mood.',
        'Framing: choose exactly ONE shot distance. Prefer close-up, upper body, cowboy shot, or medium shot for expressions and gentle contact; widen only when the pose requires it. Choose 1–2 camera/focus tags such as from above, from below, from side, over-the-shoulder, pov, face focus, mouth focus, breast focus only for clothed, non-explicit composition, depth of field, shallow depth of field, blurred background.',
        'Lighting is mandatory: select concrete light sources and mood tags that fit the text. Describe warm light on hair, skin, and fabric without inventing a location, time, prop, or weather.',
        'Character membership is decided by the frame, not by the character library. Every visible individual gets one charCaptions[] entry; off-screen POV participants do not count as visible characters. Anonymous crowds may remain in Base only when they are background atmosphere.',
        'Fandom identity: treat a character as fandom only when the card/lorebook/story reliably identifies an existing work. Do not guess. Preserve the exact original-language name in charCaptions[].name and characters[].name. Copy library appearance tags faithfully; convert 1girl/1boy to girl/boy in character captions.',
        'One-off visible individuals use the exact story term as charCaptions[].name; do not invent personal names or register them as persistent characters.',
        'Persistent character changes are limited to permanent appearance changes or stable aliases. Never write temporary clothing, pose, expression, blush, or scene state into the character library.',
        '{{#nl}}Base nl: one concise English sentence describing camera distance/angle, composition, warm or soft lighting, and the emotional atmosphere. Keep it global; do not put one character\'s appearance or solo action here. Character nl: one concise English sentence describing that visible character\'s appearance, clothing folds, expression, posture, and gentle contact.{{/nl}}{{^nl}}Tag-only mode: do not output any nl key.{{/nl}}',
        'No quality tags, generic negative tags, artist presets, XML, or extra prose.',
      ].join('\n'),
    },
    {
      id: 'blk-sensual-check',
      title: '输出前核对',
      role: 'system',
      enabled: true,
      modeFilter: 'all',
      content:
        '输出前在单个 <thinking>...</thinking> 块中只核对结论，不展示推演：1) 目标正文实际发生的事件与连续服装状态；2) 角色是否明确成年、是否自愿，年龄不明或未成年角色不得性化；3) 本帧可见角色清点及原名；4) Base 与每个角色槽位分工；5) 景别、机位、光影、aspect 是否一致；6) 表情与视线是否使用标准 Danbooru 标签；7) JSON 是否符合 yuedu 当前协议。核对后只输出合法 JSON。',
    },
    {
      id: 'blk-sensual-context',
      title: '小说上下文与角色变量',
      role: 'user',
      enabled: true,
      modeFilter: 'all',
      content: [
        '【提示词模式】{{mode}}',
        '【当前画风参考】{{style}}',
        '',
        '【出场角色外观档案】',
        '{{characters}}',
        '',
        '{{chapter_cast}}',
        '',
        '【前后文语境】',
        '{{context}}',
        '',
        '【需要配图的目标正文】',
        '{{selection}}',
      ].join('\n'),
    },
    {
      id: 'blk-sensual-output',
      title: 'yuedu JSON 输出格式',
      role: 'user',
      enabled: true,
      modeFilter: 'all',
      content: [
        '严格返回合法 JSON，不要附加说明。字段必须符合当前 yuedu 协议：',
        '{{#nl}}{',
        '  "positive": "Base 全局英文 Danbooru tags",',
        '  "nl": "Base 全局英文自然语言描述",',
        '  "negative": "",',
        '  "aspect": "portrait 或 landscape 或 square",',
        '  "charCaptions": [',
        '    { "name": "角色原名", "caption": "该角色英文 Danbooru tags", "nl": "该角色英文自然语言描述", "negative": "" }',
        '  ],',
        '  "characters": [',
        '    { "name": "新增或永久外貌变化的角色原名", "aliases": [], "appearanceTags": "完整固定外貌标签", "note": "简短中文说明" }',
        '  ]',
        '}{{/nl}}{{^nl}}{',
        '  "positive": "Base 全局英文 Danbooru tags",',
        '  "negative": "",',
        '  "aspect": "portrait 或 landscape 或 square",',
        '  "charCaptions": [',
        '    { "name": "角色原名", "caption": "该角色英文 Danbooru tags", "negative": "" }',
        '  ],',
        '  "characters": [',
        '    { "name": "新增或永久外貌变化的角色原名", "aliases": [], "appearanceTags": "完整固定外貌标签", "note": "简短中文说明" }',
        '  ]',
        '}{{/nl}}',
      ].join('\n'),
    },
  ],
};

export const DEFAULT_PRESETS: PromptPreset[] = [
  {
    id: 'preset-yuedu-independent',
    name: '独立生图通用预设（无需 TwinTail）',
    description: 'yuedu 原生单图提示词预设，不依赖 TwinTail；适配 NovelAI 4.5/V5 Base + 多角色槽位协议，保留角色档案同步与自然语言补充。',
    blocks: [
      {
        id: 'blk-sys-role',
        title: '系统指令 / 视觉导演定位',
        role: 'system',
        enabled: true,
        modeFilter: 'all',
        content:
          '你是一位擅长为轻小说绘制分镜插画的视觉导演。你的任务是从【目标正文】中提炼最具画面感的一帧，输出符合本应用 JSON 协议的英文绘图提示词，并按需同步新角色或永久外貌变更。\n' +
          SHARED_FIELD_GLOSSARY,
      },
      {
        id: 'blk-spec-v45',
        title: 'NovelAI 4.5/V5 生图规范（Base + 角色槽位）',
        role: 'system',
        enabled: true,
        modeFilter: 'all',
        content: SHARED_V45_V5_SPEC,
      },
      {
        id: 'blk-cot',
        title: '输出前简短核对（可选）',
        role: 'system',
        enabled: false,
        modeFilter: 'all',
        content:
          '在输出最终 JSON 前，先在单个 <thinking>...</thinking> 块内简短写下结论（不写推演、不预写最终提示词）：\n1) 目标事实与延续状态（服饰、湿身、饰品、手持物、场景光线）；\n2) 本帧实际在场角色清点、原名核对与需同步的永久外貌变化；\n3) 景别、机位焦点、aspect 与光源色调；\n4) 每个可见角色的标准表情词、视线词与左右站位。\n核对完立即闭合 </thinking> 并输出最终 JSON。',
      },
      {
        id: 'blk-context',
        title: '小说上下文与角色变量',
        role: 'user',
        enabled: true,
        modeFilter: 'all',
        content: [
          '【提示词模式】{{mode}}',
          '【当前画风参考】{{style}}',
          '',
          '【出场角色外观档案】',
          '{{characters}}',
          '',
          '{{chapter_cast}}',
          '',
          '【前后文语境】',
          '{{context}}',
          '',
          '【需要配图的目标正文】',
          '{{selection}}',
        ].join('\n'),
      },
      {
        id: 'blk-output',
        title: '输出格式约束 / 尾注',
        role: 'user',
        enabled: true,
        modeFilter: 'all',
        content: SHARED_JSON_SCHEMA,
      },
    ],
  },
  TWIN_TAIL_STORYBOARD_PRESET,
  SENSUAL_ADULT_PRESET,
];

export const DEFAULT_CHARACTERS: CharacterCard[] = [
  {
    id: 'char-linyue',
    name: '林月',
    aliases: ['月', '见习抄书人'],
    appearanceTags: '1girl, silver hair, braid, blue eyes, navy cape, white blouse, dark pleated skirt, leather satchel, gentle expression',
    bookId: 'sample-starlight',
    note: '观星塔见习抄书人',
  },
  {
    id: 'char-zhouyan',
    name: '周砚',
    aliases: ['砚'],
    appearanceTags: '1boy, messy dark hair, dark eyes, charcoal jacket, grey hoodie, clear umbrella, calm expression',
    bookId: 'sample-tram',
    note: '雨夜归乡的青年',
  },
];

export const SAMPLE_BOOKS: Book[] = [
  {
    id: 'sample-starlight',
    title: '观星塔的抄书人',
    author: '沈既白',
    format: 'txt',
    coverDataUrl: '/src/assets/images/cover_starlight_library_1798204516060.jpg',
    chapterCount: 2,
    totalChars: 980,
    createdAt: 1735000000000,
    lastReadAt: 1735001000000,
    progress: { chapterIndex: 0, paragraphIndex: 0 },
    conversionMode: 'none',
    defaultSchemeId: 'scheme-ln-portrait',
    defaultPresetId: 'preset-yuedu-independent',
    encoding: 'UTF-8',
  },
  {
    id: 'sample-tram',
    title: '雨夜海岸电车',
    author: '青禾',
    format: 'epub',
    coverDataUrl: '/src/assets/images/cover_rainy_tram_station_1798204516249.jpg',
    chapterCount: 1,
    totalChars: 520,
    createdAt: 1734990000000,
    lastReadAt: 1734995000000,
    progress: { chapterIndex: 0, paragraphIndex: 0 },
    conversionMode: 'none',
    defaultSchemeId: 'scheme-cinema-wide',
    defaultPresetId: 'preset-yuedu-independent',
    encoding: 'EPUB',
  },
];

export const SAMPLE_CHAPTERS: Chapter[] = [
  {
    id: 'sample-starlight-ch-0',
    bookId: 'sample-starlight',
    index: 0,
    title: '第一章 铜色星仪与薄暮',
    paragraphs: [
      '黄昏的风穿过观星塔高挑的拱窗时，悬浮在半空中的黄铜星仪发出了一声极轻的颤响。成千上万粒微尘在斜照进来的琥珀色光柱里缓缓浮沉，像是被时间遗忘的碎金。',
      '林月扶着雕花木栏站在二层回廊上，银色的发辫在晚风里轻轻晃动。她披着那件洗得微旧的藏蓝色羊毛披风，怀里抱着一本边角磨损的皮面笔记本，低头记录着窗外新月升起的倾角。',
      '“又差了三分。”她小声嘀咕了一句，蘸水笔尖悬在泛黄的纸页上方，迟迟没有落下。蓝灰色的眼眸映着远处渐次亮起的灯火，整座图书馆寂静得只剩下书页翻动般的风声。',
      '穹顶之上的主望远镜正缓缓转向北方，玻璃穹窿外的天空由暖金褪作深沉的靛蓝。高处书架的阴影被拉得很长，每一排古籍都像在屏息等待入夜后的第一颗星。',
    ],
  },
  {
    id: 'sample-starlight-ch-1',
    bookId: 'sample-starlight',
    index: 1,
    title: '第二章 遗落的墨迹',
    paragraphs: [
      '夜幕彻底降临后，塔顶只点起了三盏玻璃煤油灯。林月提着灯沿着螺旋木梯一步步走下档案室，靴跟敲在旧木板上，传出空旷而克制的回音。',
      '最里侧的书柜前，一卷未曾登记的羊皮星图正半垂出桌面，边缘沾着新鲜的靛青色墨迹。她伸手轻轻拂去浮尘，发现图上的星座排列与当代天象截然不同。',
      '就在这时，走廊尽头的钟楼敲响了十一点，窗外忽然飘起了细密的冷雨。林月合上笔记本，将那张泛黄的星图小心翼翼地收入斜挎皮包里。',
    ],
  },
  {
    id: 'sample-tram-ch-0',
    bookId: 'sample-tram',
    index: 0,
    title: '第一章 末班电车进站时',
    paragraphs: [
      '傍晚六点半，海岸线上的细雨仍没有停下来的意思。站台上的石板被雨水打湿，倒映着屋檐下暖黄色的玻璃风灯，微光随风轻轻摇晃。',
      '周砚撑着一把透明塑料伞，安静地站在黄线后方。深色的碎发被海风吹得微微凌乱，炭灰色外套的领口还带着一点潮湿的咸味，目光落在蜿蜒伸向海雾深处的铁轨上。',
      '远处传来一声低沉而悠长的电车鸣笛。奶白色与青蓝色相间的老式通勤电车切开薄暮和雨帘，两盏昏黄的车灯在湿漉漉的钢轨上拖出细长的光带，缓缓驶入站台。',
      '海浪在防波堤下拍出节奏分明的白沫，整座小站仿佛被按下了静音键，只剩下雨水滴落伞面的轻响。',
    ],
  },
];
