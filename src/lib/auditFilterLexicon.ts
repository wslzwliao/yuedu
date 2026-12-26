/**
 * Detection lexicons adapted from the Eclipse audit-filter vocabulary.
 * Only source terms are retained. Replacement aliases and restoration mappings
 * are intentionally excluded: these lists classify and filter text, not disguise it.
 */
export const DEFAULT_AGE_TERMS = [
  '未成年少女', '未成年少年', '未成年人', '未成年', '未满十八岁', '未满18岁',
  '幼女', '幼童', '幼儿', '儿童', '孩童', '小萝莉', '萝莉', '未足年龄',
] as const;

export const DEFAULT_SCHOOL_TERMS = [
  '幼儿园小朋友', '幼儿园儿童', '幼儿园学生', '幼儿园',
  '小学女生', '小学男生', '小学生',
  '初中女生', '初中男生', '初中生',
  '高中女生', '高中男生', '高中生',
  '职高女生', '职高男生', '职高生', '中专生',
  '初级中学', '普通高中', '高级中学', '职业高中',
  '初一', '初二', '初三', '高一', '高二', '高三',
  '一年级', '二年级', '三年级', '四年级', '五年级', '六年级',
  '初中', '高中', '小学', '中学', '职高', '中专',
  '在校学生', '在校生',
] as const;

/**
 * General occupation terms are deliberately detection-only by default.
 * Occupation alone is not a safety violation and should not be blanket-blocked.
 */
export const DEFAULT_OCCUPATION_TERMS = [
  '教师', '老师', '教授', '校长', '医生', '护士', '警察', '警官',
  '军人', '士兵', '消防员', '救护员', '律师', '法官', '检察官',
  '记者', '编辑', '作家', '演员', '歌手', '主播', '服务员', '店员',
  '厨师', '司机', '快递员', '外卖员', '保安', '清洁工', '工程师',
  '研究员', '科学家', '公务员', '职员', '经理', '老板', '秘书',
  '实习生', '学徒', '学生',
] as const;

/**
 * Risk indicators copied as source terms only. They are not translated into
 * euphemisms; the configured action is flag, mask, remove, or block.
 */
export const DEFAULT_SENSITIVE_TERMS = [
  '强奸', '轮奸', '迷奸', '调教', '春药', '催眠', '露出', '乱伦', '兽交', '恋童',
] as const;
