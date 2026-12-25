import type {
  Book,
  Chapter,
  CharacterCard,
  ImageEndpoint,
  ImageScheme,
  OpenAiConfig,
  PromptPreset,
  ReaderSettings,
  ReplaceRule,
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
  autoGenFocus: 'female',
  autoGenCustomFocus: '',
  bgImageDataUrl: '',
  bgImageOpacity: 0.72,
  bgImageTextTone: 'auto',
};

export const DEFAULT_OPENAI_CONFIG: OpenAiConfig = {
  baseUrl: 'https://api.openai.com/v1',
  apiKey: '',
  model: 'gpt-4o-mini',
  temperature: 0.7,
  maxTokens: 1200,
  contextBefore: 2,
  contextAfter: 1,
  promptMode: 'tags',
  autoGenerateAfterPrompt: false,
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
  { id: 'nai-diffusion-5-full', label: 'NovelAI 5 Full（支持自然语言）', recommendedMode: 'natural' },
  { id: 'nai-diffusion-5-curated', label: 'NovelAI 5 Curated（支持自然语言）', recommendedMode: 'natural' },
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
    id: 'scheme-ln-portrait',
    name: '轻小说竖屏插画',
    model: 'nai-diffusion-4-5-full',
    sampler: 'k_euler_ancestral',
    steps: 28,
    scale: 5.5,
    noiseSchedule: 'karras',
    aspect: 'portrait',
    width: 832,
    height: 1216,
    prefixPrompt: '',
    suffixPrompt: 'best quality, amazing quality, very aesthetic, absurdres, intricate details, atmospheric lighting',
    negativePrompt: 'lowres, {bad}, error, fewer, extra, missing, worst quality, jpeg artifacts, bad quality, watermark, signature, text, username, bad hands, mutated hands',
    endpointId: 'ep-latent',
    preferredPromptMode: 'tags',
  },
  {
    id: 'scheme-nai5-natural',
    name: 'NAI 5 自然语言插画',
    model: 'nai-diffusion-5-full',
    sampler: 'k_euler_ancestral',
    steps: 28,
    scale: 5.0,
    noiseSchedule: 'karras',
    aspect: 'portrait',
    width: 832,
    height: 1216,
    prefixPrompt: '',
    suffixPrompt: 'Masterpiece anime light novel illustration, crisp expressive lineart, atmospheric cinematic lighting, rich layered background.',
    negativePrompt: 'lowres, worst quality, bad quality, jpeg artifacts, watermark, signature, text, bad hands, extra fingers',
    endpointId: 'ep-latent',
    preferredPromptMode: 'natural',
  },
  {
    id: 'scheme-cinema-wide',
    name: '电影感横屏分镜',
    model: 'nai-diffusion-4-5-full',
    sampler: 'k_euler_ancestral',
    steps: 28,
    scale: 5.2,
    noiseSchedule: 'karras',
    aspect: 'landscape',
    width: 1216,
    height: 832,
    prefixPrompt: '',
    suffixPrompt: 'masterpiece, best quality, cinematic lighting, depth of field, wide shot, detailed background, film grain',
    negativePrompt: 'lowres, worst quality, bad quality, jpeg artifacts, watermark, signature, text, cropped, blurry, bad anatomy',
    endpointId: 'ep-latent',
    preferredPromptMode: 'tags',
  },
  {
    id: 'scheme-nai5-fast',
    name: '轻快草稿预览',
    model: 'nai-diffusion-4-5-curated',
    sampler: 'k_euler',
    steps: 20,
    scale: 5.0,
    noiseSchedule: 'karras',
    aspect: 'square',
    width: 1024,
    height: 1024,
    prefixPrompt: '',
    suffixPrompt: 'good quality, clean lineart, soft lighting, anime illustration',
    negativePrompt: 'lowres, worst quality, text, watermark, signature, deformed',
    endpointId: 'ep-latent',
    preferredPromptMode: 'tags',
  },
];

export const DEFAULT_PRESETS: PromptPreset[] = [
  {
    id: 'preset-balanced',
    name: '标准插画分镜预设',
    description: '支持 Tag 与自然语言双模式切换，带可选思维链与角色外观注入。',
    blocks: [
      {
        id: 'blk-sys-role',
        title: '系统指令 / 前置引导',
        role: 'system',
        enabled: true,
        modeFilter: 'all',
        content:
          '你是一位擅长为轻小说绘制分镜插画的视觉总监。你的任务是根据选中的小说段落与上下文，提炼出最具画面感的一帧，转化为可直接用于 AI 绘图的提示词。你可以在此处自由修改前置指令。',
      },
      {
        id: 'blk-spec-tags',
        title: '生图规范（Tag 模式）',
        role: 'system',
        enabled: true,
        modeFilter: 'tags',
        content:
          '请输出英文 Danbooru 标签串（逗号分隔），涵盖：人数与主体、角色外观特征、动作与表情、服装细节、场景环境、时间与光影、镜头景别与构图。避免出现抽象心理描写或人名本身。',
      },
      {
        id: 'blk-spec-natural',
        title: '生图规范（自然语言模式）',
        role: 'system',
        enabled: true,
        modeFilter: 'natural',
        content:
          '请使用精炼的英文自然语言段落描写画面，按“主体与动作 → 外貌与服饰 → 环境与光线 → 镜头与氛围”的顺序组织，避免空泛词，只写视觉可见的元素。',
      },
      {
        id: 'blk-cot',
        title: '思维链分析（可选）',
        role: 'system',
        enabled: false,
        modeFilter: 'all',
        content:
          '在输出最终 JSON 前，先在简短的 <thinking> 标签内理清：1) 这一刻的核心事件是什么；2) 有哪些角色出场、各自的站位和表情；3) 最合适的景别（特写/半身/远景）和光影氛围。',
      },
      {
        id: 'blk-context',
        title: '小说上下文与角色变量',
        role: 'user',
        enabled: true,
        modeFilter: 'all',
        content: [
          '【当前画风参考】{{style}}',
          '',
          '【出场角色外观档案】',
          '{{characters}}',
          '',
          '【前后文语境】',
          '{{context}}',
          '',
          '【需要配图的目标段落】',
          '{{selection}}',
        ].join('\n'),
      },
      {
        id: 'blk-output',
        title: '输出格式约束 / 尾注',
        role: 'user',
        enabled: true,
        modeFilter: 'all',
        content:
          '请严格返回如下 JSON 格式，不要附加额外解释：\n{\n  "positive": "最终正面提示词",\n  "negative": "需要额外避免的元素（可留空）",\n  "aspect": "portrait 或 landscape 或 square"\n}',
      },
    ],
  },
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

export const DEFAULT_RULES: ReplaceRule[] = [
  {
    id: 'rule-sample-bracket',
    name: '清理括号内校对注记（示例）',
    pattern: '【(?:校对|广告|推荐)[^】]*】',
    replacement: '',
    isRegex: true,
    enabled: true,
    applyToPrompt: true,
  },
  {
    id: 'rule-sample-typo',
    name: '修正示例错字（地/的）',
    pattern: '静静地站著',
    replacement: '静静地站着',
    isRegex: false,
    enabled: false,
    applyToPrompt: true,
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
    defaultPresetId: 'preset-balanced',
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
    defaultPresetId: 'preset-balanced',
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
