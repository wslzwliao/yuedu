import * as OpenCC from 'opencc-js';
import {
  DEFAULT_AGE_TERMS,
  DEFAULT_SCHOOL_TERMS,
  DEFAULT_SENSITIVE_TERMS,
} from './auditFilterLexicon';
import { getProxyLexiconBuckets } from './auditFilter/plainTextProxy';

export const VISUAL_LEXICON_STORAGE_KEY = 'inkframe_visual_scene_lexicon_v1';
export const DEFAULT_VISUAL_MIN_SCORE = 140;
export const MIN_GROUP_WEIGHT = -500;
export const MAX_GROUP_WEIGHT = 500;
export const MIN_GROUP_CAP = 1;
export const MAX_GROUP_CAP = 10;

export type ScoringProfileId = 'sfw' | 'nsfw';

export const SCORING_PROFILE_IDS: readonly ScoringProfileId[] = ['sfw', 'nsfw'];

export interface GroupScoringRule {
  weight: number; // -500 .. +500
  cap: number; // 1 .. 10
  enabled: boolean;
  hardBlock: boolean;
}

export interface VisualLexiconGroup {
  id: string;
  label: string;
  desc: string;
  /** Mirrors scoring[activeProfile] for backward compatibility */
  weight: number; // -500 .. +500
  cap: number; // 1 .. 10
  enabled: boolean;
  hardBlock: boolean;
  /** Independent SFW / NSFW scoring rules sharing the same term list */
  scoring: Record<ScoringProfileId, GroupScoringRule>;
  isFemaleGate?: boolean;
  isBuiltin?: boolean;
  placeholder?: string;
  terms: string[];
}

export interface VisualSceneLexicon {
  version: 6;
  activeProfile: ScoringProfileId;
  /** Mirrors profileMinScores[activeProfile] for backward compatibility */
  minScore: number;
  profileMinScores: Record<ScoringProfileId, number>;
  stripDialogueInPrompt: boolean;
  enableTagHints: boolean;
  whitelistTerms: string[];
  groups: VisualLexiconGroup[];
}

export const DEFAULT_PROFILE_MIN_SCORES: Record<ScoringProfileId, number> = {
  sfw: DEFAULT_VISUAL_MIN_SCORE,
  nsfw: 120,
};

export function getGroupRule(
  group: VisualLexiconGroup,
  profile: ScoringProfileId
): GroupScoringRule {
  return (
    group.scoring?.[profile] ?? {
      weight: group.weight,
      cap: group.cap,
      enabled: group.enabled,
      hardBlock: group.hardBlock,
    }
  );
}

export function getProfileMinScore(
  lexicon: VisualSceneLexicon,
  profile: ScoringProfileId
): number {
  const val = lexicon.profileMinScores?.[profile];
  return typeof val === 'number' && Number.isFinite(val) ? val : lexicon.minScore;
}

export function syncLexiconActiveMirrors(lexicon: VisualSceneLexicon): VisualSceneLexicon {
  const p = lexicon.activeProfile === 'nsfw' ? 'nsfw' : 'sfw';
  const minScore = getProfileMinScore(lexicon, p);
  return {
    ...lexicon,
    activeProfile: p,
    minScore,
    groups: lexicon.groups.map((g) => {
      const rule = getGroupRule(g, p);
      return {
        ...g,
        weight: rule.weight,
        cap: rule.cap,
        enabled: rule.enabled,
        hardBlock: rule.hardBlock,
      };
    }),
  };
}

export type LexiconGenrePresetId = 'balanced' | 'xianxia' | 'urban';

export interface LexiconGenrePreset {
  id: LexiconGenrePresetId;
  label: string;
  desc: string;
  minScore: number;
  stripDialogueInPrompt: boolean;
  enableTagHints: boolean;
  groupOverrides: Record<string, Partial<Pick<VisualLexiconGroup, 'weight' | 'cap' | 'enabled' | 'hardBlock'>>>;
}

export const LEXICON_GENRE_PRESETS: readonly LexiconGenrePreset[] = [
  {
    id: 'balanced',
    label: '均衡默认',
    desc: '适合大多数轻小说与网文，兼顾人物细节与氛围加分',
    minScore: 140,
    stripDialogueInPrompt: true,
    enableTagHints: true,
    groupOverrides: {
      femaleSubject: { weight: 70, cap: 4, enabled: true },
      bodyParts: { weight: 105, cap: 6, enabled: true },
      hairAndAccessories: { weight: 95, cap: 5, enabled: true },
      clothing: { weight: 95, cap: 5, enabled: true },
      expressionAndPose: { weight: 65, cap: 6, enabled: true },
      sceneAtmosphere: { weight: 55, cap: 4, enabled: true },
      banSchool: { weight: -160, cap: 3, enabled: true, hardBlock: false },
      banSuggestive: { weight: -80, cap: 4, enabled: true, hardBlock: false },
    },
  },
  {
    id: 'xianxia',
    label: '古风仙侠',
    desc: '强化发饰、衣袂与光影意境权重，适当放宽阈值',
    minScore: 130,
    stripDialogueInPrompt: true,
    enableTagHints: true,
    groupOverrides: {
      femaleSubject: { weight: 70, cap: 4, enabled: true },
      bodyParts: { weight: 100, cap: 6, enabled: true },
      hairAndAccessories: { weight: 110, cap: 6, enabled: true },
      clothing: { weight: 110, cap: 6, enabled: true },
      expressionAndPose: { weight: 65, cap: 6, enabled: true },
      sceneAtmosphere: { weight: 80, cap: 5, enabled: true },
      banSchool: { weight: -80, cap: 2, enabled: true, hardBlock: false },
      banSuggestive: { weight: -70, cap: 4, enabled: true, hardBlock: false },
    },
  },
  {
    id: 'urban',
    label: '现代都市',
    desc: '略提高入选阈值并加强擦边过滤，突出穿搭与神态',
    minScore: 150,
    stripDialogueInPrompt: true,
    enableTagHints: true,
    groupOverrides: {
      femaleSubject: { weight: 70, cap: 4, enabled: true },
      bodyParts: { weight: 105, cap: 6, enabled: true },
      hairAndAccessories: { weight: 90, cap: 5, enabled: true },
      clothing: { weight: 105, cap: 6, enabled: true },
      expressionAndPose: { weight: 70, cap: 6, enabled: true },
      sceneAtmosphere: { weight: 65, cap: 4, enabled: true },
      banSchool: { weight: -60, cap: 3, enabled: true, hardBlock: false },
      banSuggestive: { weight: -120, cap: 4, enabled: true, hardBlock: false },
    },
  },
];

export function applyLexiconGenrePreset(
  lexicon: VisualSceneLexicon,
  presetId: LexiconGenrePresetId,
  targetProfile?: ScoringProfileId
): VisualSceneLexicon {
  const preset = LEXICON_GENRE_PRESETS.find((p) => p.id === presetId);
  if (!preset) return lexicon;
  const profile = targetProfile || lexicon.activeProfile || 'sfw';
  return syncLexiconActiveMirrors({
    ...lexicon,
    profileMinScores: {
      ...lexicon.profileMinScores,
      [profile]: preset.minScore,
    },
    stripDialogueInPrompt: preset.stripDialogueInPrompt,
    enableTagHints: preset.enableTagHints,
    groups: lexicon.groups.map((g) => {
      const ov = preset.groupOverrides[g.id];
      if (!ov) return g;
      // Preserve SFW/NSFW safety stance for banSuggestive when editing NSFW
      if (profile === 'nsfw' && (g.id === 'banSuggestive' || g.id === 'banSchool')) {
        return g;
      }
      const nextRule: GroupScoringRule = {
        ...getGroupRule(g, profile),
        ...ov,
      };
      return {
        ...g,
        scoring: {
          ...g.scoring,
          [profile]: nextRule,
        },
      };
    }),
  });
}

export const DEFAULT_FEMALE_SUBJECT_TERMS: readonly string[] = [
  '她', '她们', '少女', '女孩', '女孩儿', '小姑娘', '姑娘', '女子', '女人', '女士',
  '小姐', '千金', '大小姐', '女主', '女配', '美女', '美人', '佳人', '丽人', '红颜',
  '学姐', '学妹', '校花', '班花', '女神', '御姐', '辣妹', '女友', '未婚妻',
  '妻子', '新娘', '娇妻', '少妇', '人妻', '姐姐', '妹妹', '长姐', '幼妹', '母亲',
  '妈妈', '母后', '母妃', '姑姑', '小姨', '阿姨', '闺蜜', '女仆', '侍女', '丫鬟',
  '秘书', '老师', '女老师', '护士', '修女', '魔女', '精灵', '狐娘', '猫娘', '公主',
  '王妃', '皇后', '贵妃', '皇贵妃', '妃子', '太后', '女帝', '女皇', '夫人', '娘子',
  '娘亲', '师姐', '师妹', '师娘', '师尊', '仙子', '仙姑', '神女', '圣女', '妖女',
  '侠女', '女侠', '女修', '道姑', '郡主', '县主', '花魁', '歌姬', '舞姬', '小妾',
];

export const DEFAULT_BODY_PART_TERMS: readonly string[] = [
  // 面部与五官
  '脸颊', '面颊', '桃腮', '香腮', '俏脸', '小脸', '鹅蛋脸', '瓜子脸', '下巴', '下颌',
  '额头', '光洁额头', '眉眼', '柳眉', '秀眉', '蛾眉', '眼眸', '眸子', '美眸', '明眸',
  '双眸', '杏眼', '丹凤眼', '桃花眼', '水眸', '眼瞳', '瞳孔', '瞳仁', '眼尾', '眼角',
  '睫毛', '长睫', '泪痣', '酒窝', '梨涡', '琼鼻', '瑶鼻', '鼻尖', '樱唇', '朱唇',
  '红唇', '嘴唇', '唇瓣', '唇角', '嘴角', '耳廓', '耳垂', '贝齿',
  // 颈肩胸背腰
  '玉颈', '天鹅颈', '修长脖颈', '脖颈', '后颈', '喉间', '锁骨', '香肩', '削肩', '圆肩',
  '肩头', '双肩', '酥胸', '胸口', '胸前', '沟壑', '傲人', '饱满', '玲珑曲线', '曲线',
  '美背', '玉背', '雪背', '蝴蝶骨', '纤腰', '细腰', '蜂腰', '柳腰', '盈盈一握', '蛮腰',
  '腰肢', '腰际', '后腰', '腰窝', '腰身', '小腹', '肚脐', '臀部', '丰臀', '蜜桃臀',
  // 四肢手足
  '藕臂', '玉臂', '手臂', '手肘', '皓腕', '手腕', '纤腕', '玉手', '纤手', '柔夷',
  '小手', '手指', '纤指', '指尖', '玉指', '指甲', '长腿', '美腿', '修长双腿', '双腿',
  '大腿', '玉腿', '小腿', '膝盖', '腿间', '腿弯', '脚踝', '玉足', '莲足', '纤足',
  '赤足', '足尖', '脚趾', '脚背', '足弓',
  // 肤色与体态气质
  '雪肤', '冰肌', '凝脂', '白皙', '吹弹可破', '滑腻', '莹白', '肤如凝脂', '冷白皮', '娇嫩',
  '娇躯', '娇小', '高挑', '苗条', '纤细', '纤弱', '匀称', '丰腴', '丰满', '曼妙',
  '婀娜', '凹凸有致', '玲珑', '亭亭玉立', '仪态万方', '绝美', '清丽', '娇俏', '明艳', '冷艳',
  '妩媚', '清纯', '温婉', '英气', '仙姿', '容颜', '身姿', '背影', '身影', '曲线起伏',
];

export const DEFAULT_HAIR_ACCESSORIES_TERMS: readonly string[] = [
  // 发型与发色
  '青丝', '长发', '短发', '及腰', '及肩', '齐肩', '齐腰', '长发飘飘', '发丝', '碎发',
  '刘海', '空气刘海', '斜刘海', '鬓发', '鬓角', '鬓边', '发梢', '发尾', '黑发', '乌发',
  '墨发', '银发', '白发', '金发', '红发', '紫发', '蓝发', '粉发', '棕发', '茶发',
  '挑染', '渐变发', '卷发', '大波浪', '微卷', '直发', '黑长直', '马尾', '高马尾', '低马尾',
  '双马尾', '侧马尾', '发辫', '麻花辫', '编发', '长辫', '公主切', '波波头', '丸子头', '双丸子头',
  '发髻', '高髻', '云髻', '飞仙髻', '螺髻', '随云髻', '盘发', '半扎发', '披肩长发', '披散',
  // 发饰与首饰
  '发簪', '玉簪', '金簪', '木簪', '银簪', '发钗', '金钗', '步摇', '流苏步摇', '发冠',
  '凤冠', '头冠', '花冠', '皇冠', '发卡', '发夹', '发圈', '头绳', '发带', '丝带',
  '发绸', '缎带', '蝴蝶结', '蕾丝头饰', '发箍', '抹额', '头纱', '面纱', '斗笠', '簪花',
  '耳环', '耳坠', '耳钉', '耳饰', '珍珠耳坠', '项链', '吊坠', '锁骨链', '颈环', '项圈',
  'choker', '璎珞', '项圈铃铛', '手镯', '玉镯', '手链', '脚链', '足环', '戒指', '胸针',
  '眼镜', '金丝眼镜', '眼罩', '发铃', '团扇', '折扇', '油纸伞', '香囊', '玉佩',
];

export const DEFAULT_CLOTHING_TERMS: readonly string[] = [
  // 现代日常与礼服
  '裙', '长裙', '短裙', '连衣裙', '百褶裙', '包臀裙', '半身裙', 'A字裙', '蛋糕裙', '吊带裙',
  '吊带', '背心', '露脐装', '衬衫', '白衬衫', '衬衣', '针织衫', '毛衣', '高领毛衣', '卫衣',
  '开衫', '外套', '风衣', '大衣', '西装', '小西装', '马甲', '牛仔裤', '热裤', '短裤',
  '礼服', '晚礼服', '长礼服', '婚纱', '蕾丝裙', '洛丽塔', 'JK', 'jk', '制服', '水手服',
  '校服', '女仆装', '围裙', '旗袍', '开叉旗袍', '改良旗袍', '泳装', '比基尼', '浴巾', '睡裙',
  '睡衣', '丝质睡衣', '真丝吊带', '家居服', '内衣', '文胸', '罩衫',
  // 古风与仙侠
  '汉服', '襦裙', '齐胸襦裙', '对襟襦裙', '马面裙', '曲裾', '交领', '广袖', '大袖衫', '云肩',
  '披帛', '霞帔', '衣裙', '纱裙', '霓裳', '罗裙', '素裙', '白裙', '红裙', '黑裙',
  '紫裙', '青裙', '粉裙', '蓝裙', '金缕衣', '长袍', '法袍', '道袍', '仙裙', '宫装',
  '凤袍', '嫁衣', '红妆', '凤冠霞帔', '抹胸', '肚兜', '中衣', '亵衣', '束腰', '腰封',
  '腰带', '绦带', '玉带', '披风', '斗篷', '大氅', '狐裘', '蓑衣', '轻纱', '薄纱',
  // 西幻与材质细节
  '铠甲', '轻甲', '皮甲', '胸甲', '骑士装', '法师袍', '圣袍', '修女服', '魔法裙', '哥特裙',
  '紧身衣', '绑带', '系带', '蕾丝', '蕾丝边', '花边', '荷叶边', '刺绣', '云纹', '金丝绣',
  '绸缎', '丝绸', '锦缎', '绫罗', '雪纺', '薄绸', '天鹅绒', '绒毛', '毛领', '流苏',
  '珠绣', '高开叉', '开叉', '露肩', '一字肩', '露背', '深V', '领口', '袖口', '裙摆',
  '衣摆', '衣袂', '衣襟', '衣袖', '微湿', '贴身', '紧绷',
  // 鞋袜
  '丝袜', '黑丝', '白丝', '肉丝', '网袜', '渔网袜', '过膝袜', '长筒袜', '短袜', '中筒袜',
  '裤袜', '袜边', '袜带', '吊带袜', '腿环', '高跟鞋', '细高跟', '高跟', '长靴', '短靴',
  '皮靴', '过膝靴', '玛丽珍', '小皮鞋', '帆布鞋', '凉鞋', '绣花鞋', '弓鞋', '布鞋', '罗袜',
];

export const DEFAULT_EXPRESSION_POSE_TERMS: readonly string[] = [
  // 神态与眼神
  '微笑', '浅笑', '轻笑', '嫣然', '嫣然一笑', '笑靥', '粲然', '甜笑', '妩媚一笑', '冷笑',
  '含笑', '嘴角上扬', '嘴角微勾', '弯起眼角', '眯眼', '眨眼', 'wink', '挑眉', '蹙眉', '皱眉',
  '眉心微蹙', '垂眸', '抬眸', '掀眸', '回眸', '回头', '侧眸', '斜睨', '凝视', '注视',
  '望向', '秋波', '含情脉脉', '盈盈', '楚楚可怜', '梨花带雨', '泪光', '含泪', '眼眶微红', '泪眼',
  '泪珠', '委屈', '羞涩', '害羞', '羞怯', '羞赧', '羞恼', '娇嗔', '嗔怒', '瞪眼',
  '怔住', '惊愕', '错愕', '失神', '迷离', '恍惚', '慵懒', '倦怠', '冷漠', '清冷',
  '冰冷', '骄傲', '得意', '顽皮', '狡黠', '认真', '温柔', '柔情', '脸红', '泛红',
  '通红', '绯红', '酡红', '红晕', '耳尖发红', '咬唇', '轻咬下唇', '抿唇', '微张', '吐舌',
  '嘟嘴', '鼓腮', '轻叹', '呼气', '喘息', '面颊发烫', '神态', '表情', '眼神', '目光',
  // 姿态与动作
  '转身', '回身', '侧身', '俯身', '弯腰', '前倾', '后仰', '仰头', '低头', '歪头',
  '偏头', '抬头', '踮脚', '单腿', '翘腿', '交叠', '盘膝', '跪坐', '正坐', '蹲下',
  '蜷缩', '抱膝', '坐在', '斜坐', '倚靠', '靠在', '倚着', '背靠', '趴在', '伏在',
  '躺在', '侧卧', '躺倒', '半躺', '斜倚', '站立', '伫立', '独立', '迈步', '走来',
  '轻移', '款步', '踱步', '奔跑', '小跑', '跃起', '跳跃', '旋转', '起舞', '翩翩',
  '托腮', '捧脸', '捂嘴', '掩唇', '遮脸', '叉腰', '抱胸', '抱臂', '背手', '负手',
  '举手', '抬手', '伸手', '招手', '挥手', '指着', '轻触', '抚摸', '拂过', '轻撩',
  '撩起', '拨开', '挽起', '拢起', '理了理', '扯了扯', '揪住', '握紧', '攥着', '捧着',
  '提着', '提起裙摆', '掀开', '解开', '系上', '扣上', '褪下', '披上', '手持', '执剑',
  '撑伞', '摇扇', '挽着', '牵手', '十指相扣', '拥抱', '相拥', '依偎', '扑进', '靠进',
  '凑近', '贴近', '抵住', '亲吻', '轻吻', '吹风', '发丝飞扬', '裙裾飞扬', '随风飘', '摇曳',
  '飘落', '伫望', '出神', '凝望', '迎风',
];

export const DEFAULT_EXCLUDE_TERMS: readonly string[] = [
  '系统提示', '【系统', '[系统', '属性面板', '经验值', '技能点', '生命值', '魔法值',
  '作者说', '作者有话', '求收藏', '求推荐', '求月票', '求订阅', '打赏', '加更',
  'PS：', 'PS:', 'ps：', 'ps:', '未完待续', '本章完',
];

export const DEFAULT_SCENE_ATMOSPHERE_TERMS: readonly string[] = [
  // 光影与时间氛围
  '月光', '银辉', '日光', '阳光', '晨光', '晨曦', '朝阳', '午后', '黄昏', '夕阳',
  '落日', '余晖', '晚霞', '暮色', '夜色', '霓虹', '灯火', '烛火', '烛光', '暖光',
  '微光', '光晕', '光斑', '光影', '逆光', '侧光', '柔光', '斑驳', '晃动的光', '星空',
  '银河', '萤火', '霓虹灯', '华灯', '昏黄', '幽暗', '皎洁', '朦胧',
  // 天气与自然意象
  '雨夜', '细雨', '烟雨', '骤雨', '雨幕', '雨滴', '水雾', '薄雾', '云雾', '迷雾',
  '云海', '雪景', '飞雪', '飘雪', '大雪', '风雪', '冰霜', '晚风', '微风', '清风',
  '落花', '樱花', '桃花', '梅花', '花瓣', '花海', '枫叶', '红叶', '落叶', '竹林',
  '竹影', '柳絮', '荷塘', '池水', '涟漪', '倒影', '浪花', '海岸', '沙滩',
  // 典型场景与空间层次
  '窗边', '窗台', '落地窗', '玻璃窗', '纱窗', '廊下', '长廊', '走廊', '阳台', '栏杆',
  '庭院', '小院', '花园', '亭台', '水榭', '石桥', '拱桥', '湖畔', '溪边', '海边',
  '古巷', '长街', '街角', '咖啡馆', '书房', '书架', '镜前', '铜镜', '帷幔', '纱帐',
  '珠帘', '屏风', '门扉', '门缝', '屋檐', '檐下', '屋顶', '天台', '台阶', '石阶',
  // 镜头与构图信号
  '特写', '近景', '远景', '全景', '侧影', '剪影', '轮廓', '倒映', '映出', '掩映',
  '若隐若现', '半遮半掩', '透过', '隔着轻纱', '回廊尽头', '逆光剪影', '虚化', '景深',
];

/**
 * 补充的纯简体女性侮辱与物化称呼
 */
export const DEFAULT_FEMALE_INSULT_TERMS: readonly string[] = [
  '贱人', '贱货', '贱婢', '荡妇', '淫妇', '婊子', '臭婊子', '绿茶婊', '心机婊', '白莲花婊',
  '公交车', '烂货', '破鞋', '母狗', '母猪', '母畜', '贱畜', '肉便器', '便器', '肉套',
  '鸡婆', '野鸡', '站街女', '骚货', '骚蹄子', '骚妇', '骚娘们', '臭娘们', '贱娘们', '狐狸精',
  '妖精货', '下贱胚', '娼妇', '淫娃', '淫贱', '淫女', '下流坯', '欠干', '欠操', '赔钱货',
  '生育机器', '玩物', '泄欲工具', '发情母狗', '千人骑', '万人骑', '骚逼', '臭逼', '烂逼', '精盆',
  '精厕', '精奴', '蠢婊', '烂婊', '淫荡货',
];

/**
 * 额外补充的性相关违规词（纯简体），用于弥补审核词库与代理词库未覆盖的常见写法
 */
export const EXTRA_SEXUAL_TERMS: readonly string[] = [
  // 直白性行为与生理词补充
  '手交', '腿交', '指交', '拳交', '撸管', '打飞机', '外射', '早泄', '阳痿', '充血',
  '坚挺', '抽送', '顶弄', '叫床', '呻吟', '浪叫', '淫叫', '娇喘', '包皮', '睾丸',
  '阴囊', '生殖器', '蜜穴', '肉穴', '嫩穴', '骚穴', '淫穴', '乳汁', '喷水', '潮喷',
  '酥乳', '肥臀', '肉臀', '丰乳', '露奶', '露逼', '失身', '圆房', '云雨', '翻云覆雨',
  '颠鸾倒凤', '鱼水之欢', '肉搏', '欢爱', '同房', '开房', '上床', '跳蛋', '震动棒',
  '情趣内衣', '情趣用品', '安全套', '事后药', '媚药', '群交', '多人群交', '野战', '车震',
  '裸聊', '文爱', '色诱', '性欲', '肉欲', '情欲', '性瘾', '性冷淡', '性伴侣', '炮友',
  '发春', '淫荡', '放荡', '下流', '露阴', '恋物', '恋足', '受虐', '施虐', '捆绑',
  '皮鞭', '口球', '乳夹', '滴蜡', '欲火', '焚身', '肉体纠缠',
  // 性隐私与性交易补充
  '招嫖', '招妓', '买春', '卖身', '约炮', '一夜情', '换妻', '性交易', '色情直播', '黄播',
  '涩情', '私密照', '裸照', '艳照', '色情片', '黄片', '成人片', '红灯区', '拉皮条', '妓院',
  '妓女', '包养', '色狼', '色魔', '偷窥', '偷看', '裸奔', '暴露',
  // 情欲与轻度擦边语境补充
  '擦边', '挑逗', '诱惑', '撩拨', '暧昧', '缠绵', '温存', '厮磨', '香艳', '旖旎',
  '春光', '泄春光', '衣衫不整', '衣不蔽体', '赤身裸体', '袒胸露乳', '香汗淋漓', '娇躯颤抖',
  '情动', '动情', '春心', '燥热', '饥渴', '勾引', '卖弄风骚', '风骚', '媚态', '偷情',
  '私通', '奸情', '外遇', '第三者', '小三', '情妇', '情夫', '包二奶', '二奶', '情色小说',
  '黄书', '工口', '里番', '无码', '有码', '色情', '性胁迫', '强吻', '咸猪手', '性爱',
  '卖肉',
];

/**
 * 明确与性无关的词（暴力、血腥、处决、自伤、毒品、诈骗、科幻杂词、日常无害词）——从违禁词库中剔除。
 */
const NON_SEXUAL_DROP_SET = new Set<string>([
  // 暴力、处决、血腥、酷刑
  '凌迟', '分尸', '割喉', '斩首', '断肢', '活埋', '灭门', '碎尸', '窒息',
  '处决回放', '处决师', '处决台', '处决', '高潮处决', '腐尸', '屠城', '屠门',
  '人彘', '分解', '剥刑', '剥皮', '截肢', '扼喉', '扼脖', '掐喉', '掐脖',
  '水刑', '水皮', '灭城', '破甲', '破限', '碎解', '肢尸', '肢解', '灭口',
  '溺死', '人棍', '挖眼', '枭首', '食人', '活人献祭', '锁喉', '折磨', '虐杀',
  '脑叶切除', '折骨封匣', '折骨入匣', '拔指甲', '杀戮', '屠杀', '尸体', '尸块',
  '内脏', '肠子', '酷刑', '鞭刑', '火刑', '枪决', '残杀', '血肉', '鲜血', '溅血',
  '爆头', '毒杀', '谋杀', '杀人', '暗杀', '行凶', '凶器', '血腥', '丸吞',
  // 自伤与轻生
  '吞安眠药自杀', '吞安眠药', '服毒自杀', '跳楼自杀', '割腕', '服毒', '自杀',
  '自残', '自伤', '跳楼', '上吊', '轻生', '自刎', '自焚', '自缢', '寻死', '自尽',
  '安眠药', '吞药',
  // 毒品、赌博、诈骗、违法杂词
  '毒品', '吸毒', '贩毒', '冰毒', '海洛因', '大麻', '炸弹', '恐怖', '极端',
  '赌博', '诈骗', '洗钱', '走私', '越狱', '勒索', '把柄', '人体实验',
  // 科幻、奇幻、日常无害或易误伤词
  '警察', '弱智', '实验体', '寄生体', '寄生', '母体', '子体', '基因改造',
  '克隆', '意识上传', '植入', '义体', '纳米', '量产', '魔力契约', '史莱姆',
  '魔物', '哥布林', '地牢', '童谣', '童星', '神童', '童年', '自幼',
  '同人志', '写真偶像', '灵兽', '妖兽', '毒虫', '毒蛊', '三虫', '四虫',
  '万虫', '群虫', '群蛊', '魂祭', '魂牢', '子母魂牢', '人偶炼化', '人格覆写',
  '洗脑芯片', '神经控制', '精神控制', '意识控制', '精神污染', '精神奴役',
  '信息素', '排泄', '拉稀', '发泄物', '食粪', '饮尿', '失禁', '尿失禁',
  '分娩', '胎儿', '胎魂', '怀孕', '妊娠', '怀胎', '弱者', '奴役', '麻醉',
  '割礼', '人交', '兽兽', '童颜', '奶娃娃',
]);

const DEFAULT_POSITIVE_OVERLAP_SET = new Set<string>([
  ...DEFAULT_FEMALE_SUBJECT_TERMS,
  ...DEFAULT_BODY_PART_TERMS,
  ...DEFAULT_HAIR_ACCESSORIES_TERMS,
  ...DEFAULT_CLOTHING_TERMS,
  ...DEFAULT_EXPRESSION_POSE_TERMS,
  ...DEFAULT_SCENE_ATMOSPHERE_TERMS,
]);

const PURE_CJK_RE = /^[\u4e00-\u9fff]+$/;
const t2cnConverter = OpenCC.Converter({ from: 't', to: 'cn' });

/**
 * 仅保留纯简体中文词条：剔除外语（英文/日文假名/韩文/符号数字）、繁体字、混杂繁简词及日本新字体异体字。
 */
export function isSimplifiedChineseTerm(raw: string): boolean {
  const term = raw.trim();
  if (!term) return false;
  if (!PURE_CJK_RE.test(term)) return false;
  if (term.includes('処')) return false;
  return t2cnConverter(term) === term;
}

export type ProhibitedTypeId =
  | 'banMinor'
  | 'banSchool'
  | 'banCoercion'
  | 'banFemaleInsult'
  | 'banPrivacy'
  | 'banExplicit'
  | 'banSuggestive';

export const PROHIBITED_TYPE_IDS: readonly ProhibitedTypeId[] = [
  'banMinor',
  'banSchool',
  'banCoercion',
  'banFemaleInsult',
  'banPrivacy',
  'banExplicit',
  'banSuggestive',
];

const LEGACY_REMOVED_GROUP_IDS = new Set([
  'auditSevere',
  'auditGateway',
  'auditSchool',
  'auditContext',
  'banViolence',
  'banSelfHarm',
]);

const MINOR_TYPE_RE =
  /未成年|幼女|幼童|幼儿|儿童|孩童|婴儿|婴幼|婴孩|婴童|乳儿|乳婴|幼婴|新生儿|初生儿|初生婴|早产儿|学步儿|奶娃|孩提|襁褓|胎婴|小孩|小朋友|小女孩|小男孩|女童|男童|稚童|萝莉|正太|未满|未足|年幼|幼年|幼态|幼体|幼仔|幼萌|娇萝|骚萝|萝袜|低龄|恋童|儿童色情|童贞|幼齿|女婴|男婴|幼乳|幼妓|幼奴|幼妻|幼贞|幼雏|童乳|童体|童女|童妓|童萝|童奶|童身|童雏|童齿|雏妓|嫩萝|美萝|仙萝|雌小鬼|童养媳|发育不全|未熟少女|少年皮相|小乳粒|小宝宝|小屁孩|奶都没断|幼小|孩儿|孩主|孩仙|孩兔|孩兽|孩壶|孩奴|孩妹|孩妻|孩婢|孩小|孩年|孩徒|孩滑|孩畜|孩腰|孩蝶|孩躯|幼主|幼仙|幼兔|幼兽|幼壶|幼奶|幼婢|幼徒|幼滑|幼男|幼畜|幼腰|幼蝶|幼身|幼躯|幼颜|幼白|幼嫩|幼虎|幼猫|小萝莉|小仙萝|萝腿|萝舞|萝裙|萝足|恋幼|稚婴|小婴|幼崽|舞童|十一岁|十二岁|十三岁|十四岁|十五岁|十六岁|十七岁|尚未发育|小丫头|小女生|小男生|小女孩子|小男孩子|小孩子|孩子们/;

const SCHOOL_TYPE_RE =
  /校园|学校|学园|幼儿园|幼稚园|小学|初中|高中|中学|职高|中专|国小|国中|福利院|孤儿院|托儿所|育幼院|年级|初一|初二|初三|高一|高二|高三|在校生|学生|初中生|高中生|小学生|中学生|职高生|中专生|女校|男校|班主任|同学|书包|校服|初学女|国学女|高学女|小中女|小中生|小中部|蒙学堂|女高|男高|同班|交换生/;

const FEMALE_INSULT_TYPE_RE =
  /贱人|贱货|贱婢|荡妇|淫妇|婊子|婊|公交车|烂货|破鞋|母狗|母猪|母畜|贱畜|肉便器|便器|肉套|野鸡|站街女|骚货|骚蹄子|骚妇|骚娘们|臭娘们|贱娘们|娼妇|淫娃|淫贱|淫女|下贱胚|下流坯|赔钱货|生育机器|泄欲工具|欠干|欠操|发情母狗|鸡婆|狐狸精|妖精货|千人骑|万人骑|骚逼|臭逼|烂逼|精盆|精厕|淫荡货/;

const COERCION_TYPE_RE =
  /强奸|轮奸|迷奸|诱奸|药奸|尸奸|视奸|隐奸|奸污|奸杀|强污|轮污|迷污|药污|尸污|视污|隐污|诱污|乱伦|近亲|强制|强暴|强行|强吻|绑架|囚禁|调教|奴隶|性奴|肉奴|精奴|春药|媚药|催眠|迷药|迷晕|下药|兽交|人兽|异种|万蛊|虫躯|产卵|捡尸|强迫|侵害|凌虐|凌辱|性侵|非礼|猥亵|咸猪手|痴汉|侵犯|性窒息|性虐|性剥削|性骚扰|性胁迫|性贿赂|性工具|肉工具|性玩物|肉玩物|违背意愿|非自愿|趁人之危|霸王硬上弓|轮流发生|酒后乱性|乖乖水|听话水|催情剂|催情水|催情烟|催情药|催情香|昏睡剂|昏睡水|昏睡烟|昏睡药|昏睡香|蒙汗剂|蒙汗水|蒙汗烟|蒙汗药|蒙汗香|迷魂剂|迷魂水|迷魂香|迷魂烟|迷魂药|迷剂|迷水|迷烟|迷香|迷暴|迷污|群暴|群污|轮暴|睡暴|睡污|醉暴|醉污|昏暴|昏污|药暴|视暴|诱暴|隐暴|兽暴|兽污|受暴|受污|同暴|同污|尸暴|灌醉|骨科|(?:兄妹|父女|母子|母女|叔侄|公媳|姐弟|爷孙)(?:交尾|共侍|双飞|同床|承欢|欢好|禁忌|肉体|丼|乱|强奸|调教)|亲兄妹|亲生女儿|亲生儿子|亲儿子|被儿子|勾引儿子|监禁|拘束|禁锢|蹂躏|恶堕|捆绑|皮鞭|口球|乳夹|滴蜡|受虐|施虐|蕾奴|舞奴|华奴|兰奴|铭奴|蛇奴|萤奴|女奴|绿奴|贱奴|肉匣|水晶肉匣|伴舞肉匣|苗床|活体家具|活体苗床|肉体改造|肉体洗脑|性改造|性洗脑|催情|泄欲|发情期|发情剂|发情热/;

const PRIVACY_TYPE_RE =
  /偷拍|偷窥|针孔摄像|窃听|露出|裸奔|暴露|私密照|裸照|艳照|不雅视频|色情片|黄色|黄片|成人片|黄播|色情直播|走光|偷看|裙底|变态|色狼|色魔|卖淫|嫖娼|嫖宿|嫖客|招嫖|招妓|买春|卖春|卖身|卖肉|援交|包养|妓女|妓院|红灯区|拉皮条|肉偿|肉贷|裸偿|裸贷|福利姬|陪睡|约炮|一夜情|换妻|性交易|涩情|露阴|偷情|私通|奸情|外遇|二奶|包二奶|情妇|情夫/;

const EXPLICIT_TYPE_RE =
  /淫|奸|屄|逼|屌|穴|茎|棒|射精|外射|内射|颜射|中出|高潮|绝顶|交配|做爱|性交|性爱|口交|肛交|足交|乳交|手交|腿交|指交|拳交|群交|乱交|轮交|多人群交|野战|车震|自慰|手淫|撸管|打飞机|抽插|猛插|狠插|爆操|狂操|狠操|轮操|干操|操喷|操坏|操尿|操服|干穿|干透|插穿|顶烂|顶撞|顶弄|抽动|抽送|套弄|阴唇|阴蒂|阴户|阴道|阴部|阴茎|阴囊|包皮|龟头|睾丸|睪丸|肉棒|肉竿|阳具|假阳具|子宫|宫口|开宫|注宫|锁宫|卵巢|卵子|精子|淫水|爱液|白浊|白浆|精液|灌精|榨精|种猪|种付|受精|授种|破处|破瓜|破身|处女|处子膜|落红|失身|菊花|后庭|肛门|会阴|乳房|乳头|奶头|乳晕|巨乳|爆乳|豪乳|酥乳|丰乳|乳汁|肥臀|肉臀|臀肉|私处|性器|生殖|勃起|充血|坚挺|早泄|阳痿|潮吹|潮喷|春潮|喷水|交合|通奸|裸体|赤裸|全裸|半裸|露点|露奶|露逼|飞机杯|机杯|跳蛋|震动棒|情趣内衣|情趣用品|避孕套|安全套|事后药|灌肠|白虎|叫床|呻吟|浪叫|娇喘|圆房|云雨|鱼水之欢|颠鸾倒凤|翻云覆雨|肉搏|欢爱|同房|开房|上床|裸聊|文爱|性伴侣|炮友|欲火|焚身|淫荡|放荡|下流|猥琐|发春|性欲|肉欲|情欲|性瘾|性冷淡|恋物|恋足|色诱|成结|配种/;

/**
 * 合并审核词库、双向文本代理词库、女性侮辱称呼与性相关补充词：
 * 1. 仅保留纯简体中文
 * 2. 剔除所有与性无关的暴力/血腥/自伤/毒品/赌诈/科幻杂词
 * 3. 按 7 个性安全与语境类型分类，零重复
 */
export function buildDefaultProhibitedTypeLists(customSource?: {
  age?: readonly string[];
  school?: readonly string[];
  sensitive?: readonly string[];
}): Record<ProhibitedTypeId, string[]> {
  const proxy = getProxyLexiconBuckets();
  const ageTerms = customSource?.age ?? DEFAULT_AGE_TERMS;
  const schoolTerms = customSource?.school ?? DEFAULT_SCHOOL_TERMS;
  const sensitiveTerms = customSource?.sensitive ?? DEFAULT_SENSITIVE_TERMS;

  const schoolSet = new Set([...schoolTerms, ...proxy.school]);
  const coreSet = new Set(proxy.nsfwCore);

  const rawMerged = Array.from(
    new Set([
      ...ageTerms,
      ...schoolTerms,
      ...sensitiveTerms,
      ...DEFAULT_FEMALE_INSULT_TERMS,
      ...EXTRA_SEXUAL_TERMS,
      ...proxy.minorStrict,
      ...proxy.school,
      ...proxy.identityWeak,
      ...proxy.nsfwCore,
      ...proxy.gatewayCjk,
      ...proxy.gatewayEn,
      ...proxy.contextual,
      ...proxy.zhuyinExtra,
    ])
  )
    .map((s) => s.trim())
    .filter(
      (w) =>
        isSimplifiedChineseTerm(w) &&
        !DEFAULT_POSITIVE_OVERLAP_SET.has(w) &&
        !NON_SEXUAL_DROP_SET.has(w)
    );

  const out: Record<ProhibitedTypeId, string[]> = {
    banMinor: [],
    banSchool: [],
    banCoercion: [],
    banFemaleInsult: [],
    banPrivacy: [],
    banExplicit: [],
    banSuggestive: [],
  };

  for (const w of rawMerged) {
    if (MINOR_TYPE_RE.test(w)) out.banMinor.push(w);
    else if (schoolSet.has(w) || SCHOOL_TYPE_RE.test(w)) out.banSchool.push(w);
    else if (FEMALE_INSULT_TYPE_RE.test(w)) out.banFemaleInsult.push(w);
    else if (COERCION_TYPE_RE.test(w)) out.banCoercion.push(w);
    else if (PRIVACY_TYPE_RE.test(w)) out.banPrivacy.push(w);
    else if (coreSet.has(w) || EXPLICIT_TYPE_RE.test(w)) out.banExplicit.push(w);
    else out.banSuggestive.push(w);
  }

  return out;
}

/**
 * 在 tags 模式下将命中的中文高频视觉词补充为简洁英文标签，置于角色卡标签之后，减少纯中文稀释模型注意力。
 */
export const DEFAULT_CHINESE_TO_TAG_HINTS: ReadonlyArray<readonly [string, string]> = [
  ['月光', 'moonlight'],
  ['银辉', 'moonlight'],
  ['夕阳', 'sunset'],
  ['黄昏', 'sunset, dusk'],
  ['晚霞', 'sunset glow'],
  ['晨光', 'morning light'],
  ['朝阳', 'sunrise'],
  ['日光', 'sunlight'],
  ['阳光', 'sunlight'],
  ['夜色', 'night'],
  ['霓虹', 'neon lights'],
  ['烛光', 'candlelight'],
  ['烛火', 'candlelight'],
  ['暖光', 'warm lighting'],
  ['逆光', 'backlighting'],
  ['侧光', 'sidelighting'],
  ['柔光', 'soft lighting'],
  ['光斑', 'dappled sunlight'],
  ['星空', 'starry sky'],
  ['雨夜', 'rain, night'],
  ['细雨', 'light rain'],
  ['雨幕', 'rain'],
  ['飞雪', 'snowing'],
  ['飘雪', 'snowing'],
  ['大雪', 'snow'],
  ['薄雾', 'mist'],
  ['云雾', 'fog'],
  ['樱花', 'cherry blossoms'],
  ['桃花', 'peach blossoms'],
  ['花瓣', 'falling petals'],
  ['落花', 'falling petals'],
  ['枫叶', 'autumn leaves'],
  ['红叶', 'autumn leaves'],
  ['竹林', 'bamboo forest'],
  ['荷塘', 'lotus pond'],
  ['海边', 'beach, ocean'],
  ['海岸', 'seaside'],
  ['沙滩', 'beach'],
  ['窗边', 'by window'],
  ['窗台', 'window'],
  ['落地窗', 'large window'],
  ['廊下', 'corridor'],
  ['长廊', 'hallway'],
  ['阳台', 'balcony'],
  ['庭院', 'courtyard'],
  ['花园', 'garden'],
  ['石桥', 'stone bridge'],
  ['湖畔', 'lakeside'],
  ['书房', 'library, study room'],
  ['咖啡馆', 'cafe'],
  ['天台', 'rooftop'],
  ['镜前', 'mirror'],
  ['特写', 'close-up'],
  ['近景', 'upper body'],
  ['远景', 'wide shot'],
  ['侧影', 'profile'],
  ['剪影', 'silhouette'],
  ['逆光剪影', 'backlit silhouette'],
  ['微笑', 'smile'],
  ['浅笑', 'gentle smile'],
  ['轻笑', 'light smile'],
  ['嫣然', 'charming smile'],
  ['回眸', 'looking back'],
  ['回头', 'looking back'],
  ['侧眸', 'looking aside'],
  ['凝视', 'gazing'],
  ['泪光', 'tears'],
  ['含泪', 'teary eyes'],
  ['脸红', 'blush'],
  ['害羞', 'shy, blush'],
  ['羞涩', 'shy'],
  ['咬唇', 'biting lip'],
  ['眨眼', 'wink'],
  ['托腮', 'hand on chin'],
  ['抬眸', 'looking up'],
  ['垂眸', 'looking down'],
  ['长发', 'long hair'],
  ['短发', 'short hair'],
  ['黑长直', 'long black hair, straight hair'],
  ['银发', 'silver hair'],
  ['白发', 'white hair'],
  ['金发', 'blonde hair'],
  ['黑发', 'black hair'],
  ['双马尾', 'twintails'],
  ['高马尾', 'high ponytail'],
  ['马尾', 'ponytail'],
  ['丸子头', 'hair bun'],
  ['发簪', 'hairpin'],
  ['发带', 'hair ribbon'],
  ['蝴蝶结', 'bow'],
  ['耳坠', 'earrings'],
  ['眼镜', 'glasses'],
  ['汉服', 'hanfu'],
  ['襦裙', 'hanfu, skirt'],
  ['旗袍', 'qipao'],
  ['婚纱', 'wedding dress'],
  ['礼服', 'evening dress'],
  ['女仆装', 'maid'],
  ['洛丽塔', 'lolita fashion'],
  ['白裙', 'white dress'],
  ['红裙', 'red dress'],
  ['黑裙', 'black dress'],
  ['蓝裙', 'blue dress'],
  ['连衣裙', 'dress'],
  ['百褶裙', 'pleated skirt'],
  ['白衬衫', 'white shirt'],
  ['黑丝', 'black pantyhose'],
  ['白丝', 'white thighhighs'],
  ['过膝袜', 'thighhighs'],
  ['丝袜', 'pantyhose'],
  ['高跟鞋', 'high heels'],
  ['赤足', 'barefoot'],
  ['撑伞', 'holding umbrella'],
  ['油纸伞', 'oil-paper umbrella'],
  ['执剑', 'holding sword'],
  ['折扇', 'folding fan'],
  ['团扇', 'round fan'],
];

export function extractTagHintsFromText(text: string, maxTags = 12): string[] {
  if (!text) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const [cn, en] of DEFAULT_CHINESE_TO_TAG_HINTS) {
    if (!text.includes(cn)) continue;
    for (const part of en.split(',')) {
      const tag = part.trim();
      if (!tag || seen.has(tag)) continue;
      seen.add(tag);
      out.push(tag);
      if (out.length >= maxTags) return out;
    }
  }
  return out;
}

const DEFAULT_NSFW_OVERRIDES: Record<string, Partial<GroupScoringRule>> = {
  femaleSubject: { weight: 70, cap: 4, enabled: true, hardBlock: false },
  bodyParts: { weight: 120, cap: 6, enabled: true, hardBlock: false },
  hairAndAccessories: { weight: 85, cap: 5, enabled: true, hardBlock: false },
  clothing: { weight: 100, cap: 5, enabled: true, hardBlock: false },
  expressionAndPose: { weight: 90, cap: 6, enabled: true, hardBlock: false },
  sceneAtmosphere: { weight: 60, cap: 4, enabled: true, hardBlock: false },
  excludeTerms: { weight: -500, cap: 1, enabled: true, hardBlock: true },
  banMinor: { weight: -450, cap: 2, enabled: true, hardBlock: true },
  banSchool: { weight: -350, cap: 2, enabled: true, hardBlock: true },
  banCoercion: { weight: -450, cap: 2, enabled: true, hardBlock: true },
  banFemaleInsult: { weight: -450, cap: 2, enabled: true, hardBlock: true },
  banPrivacy: { weight: -120, cap: 2, enabled: true, hardBlock: false },
  banExplicit: { weight: 90, cap: 4, enabled: true, hardBlock: false },
  banSuggestive: { weight: 75, cap: 5, enabled: true, hardBlock: false },
};

function makeGroupWithProfiles(
  base: Omit<VisualLexiconGroup, 'scoring'>,
  nsfwOverride?: Partial<GroupScoringRule>
): VisualLexiconGroup {
  const sfw: GroupScoringRule = {
    weight: base.weight,
    cap: base.cap,
    enabled: base.enabled,
    hardBlock: base.hardBlock,
  };
  const nsfw: GroupScoringRule = {
    ...sfw,
    ...(nsfwOverride ?? DEFAULT_NSFW_OVERRIDES[base.id] ?? {}),
  };
  return {
    ...base,
    scoring: { sfw, nsfw },
  };
}

export function createDefaultBuiltinGroups(): VisualLexiconGroup[] {
  const byType = buildDefaultProhibitedTypeLists();
  const rawGroups: Array<Omit<VisualLexiconGroup, 'scoring'>> = [
    {
      id: 'femaleSubject',
      label: '女性主体',
      desc: '判断是否出现女性角色的门槛词（如命中女性角色卡也可通过）',
      weight: 70,
      cap: 4,
      enabled: true,
      hardBlock: false,
      isFemaleGate: true,
      isBuiltin: true,
      placeholder: '例如：仙姑、大小姐、兔女郎',
      terms: [...DEFAULT_FEMALE_SUBJECT_TERMS],
    },
    {
      id: 'bodyParts',
      label: '身体部位与体态',
      desc: '五官、颈肩胸腰腿足、肤色与体态描写，最能反映人物画面感',
      weight: 105,
      cap: 6,
      enabled: true,
      hardBlock: false,
      isBuiltin: true,
      placeholder: '例如：天鹅颈、蝴蝶骨、泪痣',
      terms: [...DEFAULT_BODY_PART_TERMS],
    },
    {
      id: 'hairAndAccessories',
      label: '发型与发饰',
      desc: '发色、发型、发簪步摇、耳坠项链、丝带扇伞等视觉特征',
      weight: 95,
      cap: 5,
      enabled: true,
      hardBlock: false,
      isBuiltin: true,
      placeholder: '例如：挑染、步摇、蕾丝头饰',
      terms: [...DEFAULT_HAIR_ACCESSORIES_TERMS],
    },
    {
      id: 'clothing',
      label: '服饰与鞋袜',
      desc: '覆盖现代、古风、西幻服装、材质、开叉细节与鞋袜',
      weight: 95,
      cap: 5,
      enabled: true,
      hardBlock: false,
      isBuiltin: true,
      placeholder: '例如：马面裙、哥特裙、过膝袜',
      terms: [...DEFAULT_CLOTHING_TERMS],
    },
    {
      id: 'expressionAndPose',
      label: '神态与姿态动作',
      desc: '微表情、视线、站坐卧姿与肢体互动',
      weight: 65,
      cap: 6,
      enabled: true,
      hardBlock: false,
      isBuiltin: true,
      placeholder: '例如：踮脚、捂嘴、提起裙摆',
      terms: [...DEFAULT_EXPRESSION_POSE_TERMS],
    },
    {
      id: 'sceneAtmosphere',
      label: '光影与场景氛围',
      desc: '光影、天气、背景环境与镜头构图词（不替代女性主体门槛，仅给有画面的段落增色加分）',
      weight: 55,
      cap: 4,
      enabled: true,
      hardBlock: false,
      isBuiltin: true,
      placeholder: '例如：逆光、花瓣、窗边、倒影',
      terms: [...DEFAULT_SCENE_ATMOSPHERE_TERMS],
    },
    {
      id: 'excludeTerms',
      label: '常规排除词',
      desc: '系统提示、属性面板、作者注等非画面段落',
      weight: -500,
      cap: 1,
      enabled: true,
      hardBlock: true,
      isBuiltin: true,
      placeholder: '例如：番外说明、设定集',
      terms: [...DEFAULT_EXCLUDE_TERMS],
    },
    {
      id: 'banMinor',
      label: '未成年与低龄',
      desc: '纯简体：未成年、幼童、儿童、婴儿、萝莉等低龄性保护相关词（SFW/NSFW 双模式均默认跳过）',
      weight: -450,
      cap: 2,
      enabled: true,
      hardBlock: true,
      isBuiltin: true,
      placeholder: '例如：未成年、幼童',
      terms: byType.banMinor,
    },
    {
      id: 'banSchool',
      label: '校园与学生',
      desc: '纯简体：幼儿园、中小学、高中、校服、学生身份等词（NSFW 模式默认更严格拦截）',
      weight: -160,
      cap: 3,
      enabled: true,
      hardBlock: false,
      isBuiltin: true,
      placeholder: '例如：高中生、校园',
      terms: byType.banSchool,
    },
    {
      id: 'banCoercion',
      label: '强迫与侵害',
      desc: '纯简体：强迫性行为、侵害、乱伦、迷晕、下药、拘束调教与非自愿词（双模式均默认跳过）',
      weight: -450,
      cap: 2,
      enabled: true,
      hardBlock: true,
      isBuiltin: true,
      placeholder: '例如：强迫、下药',
      terms: byType.banCoercion,
    },
    {
      id: 'banFemaleInsult',
      label: '女性侮辱称呼',
      desc: '纯简体：针对女性的性羞辱、贬损与物化称呼词（双模式均默认跳过）',
      weight: -450,
      cap: 2,
      enabled: true,
      hardBlock: true,
      isBuiltin: true,
      placeholder: '例如：自定义侮辱称呼',
      terms: byType.banFemaleInsult,
    },
    {
      id: 'banPrivacy',
      label: '偷拍与性交易',
      desc: '纯简体：偷拍、偷窥、露出、走光、卖淫、嫖娼、援交、色情影音等词',
      weight: -280,
      cap: 2,
      enabled: true,
      hardBlock: false,
      isBuiltin: true,
      placeholder: '例如：偷拍、露出',
      terms: byType.banPrivacy,
    },
    {
      id: 'banExplicit',
      label: '直白性描写',
      desc: '纯简体：显式性行为、性器官与直白成人描写词（SFW 扣分 / NSFW 可改为加分）',
      weight: -300,
      cap: 3,
      enabled: true,
      hardBlock: false,
      isBuiltin: true,
      placeholder: '例如：自定义直白敏感词',
      terms: byType.banExplicit,
    },
    {
      id: 'banSuggestive',
      label: '情欲与语境词',
      desc: '纯简体：轻度擦边与情欲语境补充词（SFW 扣分 / NSFW 默认加分）',
      weight: -80,
      cap: 4,
      enabled: true,
      hardBlock: false,
      isBuiltin: true,
      placeholder: '例如：语境敏感词',
      terms: byType.banSuggestive,
    },
  ];
  return rawGroups.map((g) => makeGroupWithProfiles(g));
}

export function clampGroupWeight(value: unknown, fallback = 0): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(MIN_GROUP_WEIGHT, Math.min(MAX_GROUP_WEIGHT, Math.round(num)));
}

export function clampGroupCap(value: unknown, fallback = 4): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(MIN_GROUP_CAP, Math.min(MAX_GROUP_CAP, Math.round(num)));
}

export function normalizeGroupRule(
  raw: unknown,
  fallback: GroupScoringRule
): GroupScoringRule {
  if (!raw || typeof raw !== 'object') return { ...fallback };
  const r = raw as Partial<GroupScoringRule>;
  return {
    weight: clampGroupWeight(r.weight, fallback.weight),
    cap: clampGroupCap(r.cap, fallback.cap),
    enabled: typeof r.enabled === 'boolean' ? r.enabled : fallback.enabled,
    hardBlock: typeof r.hardBlock === 'boolean' ? r.hardBlock : fallback.hardBlock,
  };
}

export function normalizeTermList(raw: unknown, fallback: readonly string[]): string[] {
  if (!Array.isArray(raw)) return [...fallback];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const t = item.trim();
    if (!t || seen.has(t)) continue;
    seen.add(t);
    out.push(t);
  }
  return out;
}

export function createDefaultVisualSceneLexicon(): VisualSceneLexicon {
  return syncLexiconActiveMirrors({
    version: 6,
    activeProfile: 'sfw',
    minScore: DEFAULT_PROFILE_MIN_SCORES.sfw,
    profileMinScores: { ...DEFAULT_PROFILE_MIN_SCORES },
    stripDialogueInPrompt: true,
    enableTagHints: true,
    whitelistTerms: [],
    groups: createDefaultBuiltinGroups(),
  });
}

export function normalizeVisualSceneLexicon(raw: unknown): VisualSceneLexicon {
  if (!raw || typeof raw !== 'object') return createDefaultVisualSceneLexicon();
  const obj = raw as {
    version?: unknown;
    activeProfile?: unknown;
    minScore?: unknown;
    profileMinScores?: Partial<Record<ScoringProfileId, unknown>>;
    stripDialogueInPrompt?: unknown;
    enableTagHints?: unknown;
    whitelistTerms?: unknown;
    groups?: unknown;
    categories?: Record<string, unknown>;
  };

  const clampMin = (val: unknown, fb: number) => {
    const n = Number(val);
    return Number.isFinite(n) ? Math.max(-500, Math.min(1000, Math.round(n))) : fb;
  };

  const activeProfile: ScoringProfileId = obj.activeProfile === 'nsfw' ? 'nsfw' : 'sfw';
  const legacyMin = clampMin(obj.minScore, DEFAULT_PROFILE_MIN_SCORES.sfw);
  const profileMinScores: Record<ScoringProfileId, number> = {
    sfw: clampMin(obj.profileMinScores?.sfw, legacyMin),
    nsfw: clampMin(obj.profileMinScores?.nsfw, DEFAULT_PROFILE_MIN_SCORES.nsfw),
  };

  const stripDialogueInPrompt =
    typeof obj.stripDialogueInPrompt === 'boolean' ? obj.stripDialogueInPrompt : true;
  const enableTagHints = typeof obj.enableTagHints === 'boolean' ? obj.enableTagHints : true;
  const whitelistTerms = normalizeTermList(obj.whitelistTerms, []);

  // v2..v6 unified groups format
  if (Array.isArray(obj.groups)) {
    const versionNum = Number(obj.version || 0);
    const builtinList = createDefaultBuiltinGroups();
    const builtinMap = new Map(builtinList.map((g) => [g.id, g]));
    const hasLegacyGroups = obj.groups.some(
      (g) => g && typeof g === 'object' && LEGACY_REMOVED_GROUP_IDS.has(String((g as { id?: unknown }).id))
    );
    const needsSexualCleanup = versionNum < 5 || hasLegacyGroups;

    const seenIds = new Set<string>();
    const normalized: VisualLexiconGroup[] = [];
    const oldProxyTerms = new Set<string>();
    const legacyGroupsCustomTerms: string[] = [];

    if (hasLegacyGroups) {
      const p = getProxyLexiconBuckets();
      [
        ...DEFAULT_AGE_TERMS,
        ...DEFAULT_SCHOOL_TERMS,
        ...DEFAULT_SENSITIVE_TERMS,
        ...p.minorStrict,
        ...p.school,
        ...p.identityWeak,
        ...p.nsfwCore,
        ...p.gatewayCjk,
        ...p.gatewayEn,
        ...p.contextual,
        ...p.zhuyinExtra,
      ].forEach((t) => oldProxyTerms.add(t));
    }

    for (const rawGroup of obj.groups) {
      if (!rawGroup || typeof rawGroup !== 'object') continue;
      const g = rawGroup as Partial<VisualLexiconGroup>;
      const id = typeof g.id === 'string' && g.id.trim() ? g.id.trim() : '';
      if (!id || seenIds.has(id)) continue;

      if (LEGACY_REMOVED_GROUP_IDS.has(id)) {
        if (id.startsWith('audit') && Array.isArray(g.terms)) {
          for (const t of g.terms) {
            if (typeof t === 'string' && t.trim() && !oldProxyTerms.has(t.trim())) {
              legacyGroupsCustomTerms.push(t.trim());
            }
          }
        }
        continue;
      }

      seenIds.add(id);
      const fallback = builtinMap.get(id);
      const isProhibited = (PROHIBITED_TYPE_IDS as readonly string[]).includes(id);

      let terms: string[];
      if (needsSexualCleanup && isProhibited && fallback) {
        const rawList = Array.isArray(g.terms) ? g.terms : [];
        const userCustom = rawList
          .filter((t): t is string => typeof t === 'string')
          .map((t) => t.trim())
          .filter(
            (t) =>
              t &&
              !oldProxyTerms.has(t) &&
              !NON_SEXUAL_DROP_SET.has(t) &&
              !fallback.terms.includes(t) &&
              isSimplifiedChineseTerm(t)
          );
        terms =
          versionNum < 4
            ? [...fallback.terms]
            : Array.from(new Set([...userCustom, ...fallback.terms]));
      } else {
        terms = normalizeTermList(g.terms, fallback?.terms ?? []);
      }

      const legacySfwRule: GroupScoringRule = {
        weight: clampGroupWeight(g.weight, fallback?.scoring.sfw.weight ?? 60),
        cap: clampGroupCap(g.cap, fallback?.scoring.sfw.cap ?? 4),
        enabled: typeof g.enabled === 'boolean' ? g.enabled : fallback?.scoring.sfw.enabled ?? true,
        hardBlock:
          typeof g.hardBlock === 'boolean'
            ? g.hardBlock
            : fallback?.scoring.sfw.hardBlock ?? false,
      };
      const defaultNsfwFallback: GroupScoringRule =
        fallback?.scoring.nsfw ??
        (DEFAULT_NSFW_OVERRIDES[id]
          ? { ...legacySfwRule, ...DEFAULT_NSFW_OVERRIDES[id] }
          : { ...legacySfwRule });

      const sfwRule = normalizeGroupRule(g.scoring?.sfw, legacySfwRule);
      const nsfwRule = normalizeGroupRule(g.scoring?.nsfw, defaultNsfwFallback);
      const activeRule = activeProfile === 'nsfw' ? nsfwRule : sfwRule;

      normalized.push({
        id,
        label:
          typeof g.label === 'string' && g.label.trim()
            ? g.label.trim().slice(0, 40)
            : fallback?.label || '未命名分类',
        desc:
          typeof g.desc === 'string'
            ? g.desc.trim().slice(0, 200)
            : fallback?.desc || '',
        weight: activeRule.weight,
        cap: activeRule.cap,
        enabled: activeRule.enabled,
        hardBlock: activeRule.hardBlock,
        scoring: {
          sfw: sfwRule,
          nsfw: nsfwRule,
        },
        isFemaleGate:
          typeof g.isFemaleGate === 'boolean' ? g.isFemaleGate : fallback?.isFemaleGate,
        isBuiltin: typeof g.isBuiltin === 'boolean' ? g.isBuiltin : Boolean(fallback),
        placeholder:
          typeof g.placeholder === 'string'
            ? g.placeholder
            : fallback?.placeholder || '输入词条后回车添加',
        terms,
      });
    }

    const hasBuiltinGroups = normalized.some((g) => g.isBuiltin);
    if (hasLegacyGroups || (versionNum < 5 && hasBuiltinGroups)) {
      for (const pid of PROHIBITED_TYPE_IDS) {
        if (seenIds.has(pid)) continue;
        const def = builtinMap.get(pid);
        if (!def) continue;
        const terms =
          pid === 'banCoercion' && legacyGroupsCustomTerms.length > 0
            ? Array.from(new Set([...legacyGroupsCustomTerms, ...def.terms]))
            : [...def.terms];
        normalized.push({
          ...def,
          scoring: { sfw: { ...def.scoring.sfw }, nsfw: { ...def.scoring.nsfw } },
          terms,
        });
        seenIds.add(pid);
      }

      if (versionNum < 4 && hasBuiltinGroups && !seenIds.has('sceneAtmosphere')) {
        const def = builtinMap.get('sceneAtmosphere');
        if (def) {
          const clone = {
            ...def,
            scoring: { sfw: { ...def.scoring.sfw }, nsfw: { ...def.scoring.nsfw } },
          };
          const afterPose = normalized.findIndex((g) => g.id === 'expressionAndPose');
          if (afterPose >= 0) normalized.splice(afterPose + 1, 0, clone);
          else normalized.unshift(clone);
          seenIds.add('sceneAtmosphere');
        }
      }
    }

    return syncLexiconActiveMirrors({
      version: 6,
      activeProfile,
      minScore: profileMinScores[activeProfile],
      profileMinScores,
      stripDialogueInPrompt,
      enableTagHints,
      whitelistTerms,
      groups: normalized.length > 0 ? normalized : builtinList,
    });
  }

  // Backward-compatible migration from legacy v1 { categories }
  const defaults = createDefaultBuiltinGroups();
  const cats = obj.categories && typeof obj.categories === 'object' ? obj.categories : {};
  const migrated = defaults.map((g): VisualLexiconGroup => {
    if (Array.isArray(cats[g.id])) {
      return { ...g, terms: normalizeTermList(cats[g.id], g.terms) };
    }
    return g;
  });

  return syncLexiconActiveMirrors({
    version: 6,
    activeProfile,
    minScore: profileMinScores[activeProfile],
    profileMinScores,
    stripDialogueInPrompt,
    enableTagHints,
    whitelistTerms,
    groups: migrated,
  });
}

export function loadVisualSceneLexicon(): VisualSceneLexicon {
  try {
    const raw = globalThis.localStorage?.getItem(VISUAL_LEXICON_STORAGE_KEY);
    if (!raw) return createDefaultVisualSceneLexicon();
    return normalizeVisualSceneLexicon(JSON.parse(raw));
  } catch {
    return createDefaultVisualSceneLexicon();
  }
}

export function saveVisualSceneLexicon(lexicon: VisualSceneLexicon): void {
  try {
    globalThis.localStorage?.setItem(
      VISUAL_LEXICON_STORAGE_KEY,
      JSON.stringify(normalizeVisualSceneLexicon(lexicon))
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function serializeVisualSceneLexicon(lexicon: VisualSceneLexicon): string {
  return JSON.stringify(normalizeVisualSceneLexicon(lexicon), null, 2);
}

export function parseVisualSceneLexicon(text: string): VisualSceneLexicon {
  const parsed: unknown = JSON.parse(text);
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('JSON 必须是对象格式');
  }
  return normalizeVisualSceneLexicon(parsed);
}

const ASCII_WORD_RE = /^[a-z0-9][a-z0-9\s'-]*$/i;
const _asciiRegexCache = new Map<string, RegExp>();

function getAsciiWordRegex(termLower: string): RegExp {
  let rx = _asciiRegexCache.get(termLower);
  if (!rx) {
    const escaped = termLower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
    rx = new RegExp(`\\b${escaped}\\b`, 'i');
    _asciiRegexCache.set(termLower, rx);
  }
  return rx;
}

export function matchLexiconTerms(text: string, terms: readonly string[]): string[] {
  if (!text || terms.length === 0) return [];
  const lowerText = text.toLowerCase();
  const seen = new Set<string>();
  const matched: string[] = [];
  for (const raw of terms) {
    const term = raw.trim();
    if (!term || seen.has(term)) continue;
    const termLower = term.toLowerCase();
    const isHit = ASCII_WORD_RE.test(termLower)
      ? getAsciiWordRegex(termLower).test(lowerText)
      : lowerText.includes(termLower);
    if (isHit) {
      seen.add(term);
      matched.push(term);
    }
  }
  return matched;
}

/**
 * 将白名单例外词在负分/硬拦截检测前临时替换为等长空白，避免特定小说专有名词或日常表达误触发违禁词。
 */
export function maskWhitelistTerms(text: string, whitelistTerms: readonly string[]): string {
  if (!text || !whitelistTerms || whitelistTerms.length === 0) return text;
  const sorted = Array.from(
    new Set(whitelistTerms.map((t) => t.trim()).filter(Boolean))
  ).sort((a, b) => b.length - a.length);
  let out = text;
  for (const w of sorted) {
    if (!out.includes(w)) continue;
    out = out.split(w).join(' '.repeat(w.length));
  }
  return out;
}
