import { combineFullPrompt, matchCharactersInText } from './promptBuilder';
import { AGE_CONSISTENCY_INSTRUCTION } from './promptBuilder';
import { DEFAULT_STRIP_TAGS } from '../defaults';
import { applyConversion, stripCustomXmlTags } from './textEngine';
import {
  extractTagHintsFromText,
  getGroupRule,
  getProfileMinScore,
  loadVisualSceneLexicon,
  maskWhitelistTerms,
  matchLexiconTerms,
  type ScoringProfileId,
  type VisualSceneLexicon,
} from './visualSceneLexicon';
import type { CharacterCard, ConversionMode, ImageScheme, PromptMode } from '../types';

export const MAX_DIRECT_PROMPT_CHARS = 1900;

const NON_VISUAL_SCORING_RULES: readonly RegExp[] = [
  // 多字明确比喻词 + 短喻体（遇到标点/引号/换行即停，上限 16 字；排除心理动词/固定词）
  /(?:长得像|看上去像|看起来像|听起来像|感觉像|简直像|活像|酷似|宛如|宛若|如同|犹如|恰似|好似|好比|正似|胜似|形如|仿佛)(?![的了着过]?[想知忘记得以为已经并没不要会能在被把让给]|样|素)[^，。！？；：、…\n“”"「」『』]{1,16}(?:一般|一样|似的|般)?/g,
  // “好像”仅当带明确比喻尾词或量词喻体时剔除，避免误伤“好像有点紧张”等普通叙述
  /好像(?:[^，。！？；：、…\n“”"「」『』]{1,14}(?:一般|一样|似的|般)|(?:个|一个|一只|一条|一朵|一尊|一位|一名|块|张|把|根|道|团|阵)[^，。！？；：、…\n“”"「」『』]{1,12})/g,
  // 补语比喻（白得像雪、笑得像狐狸一样、冷得跟冰似的）
  /得[像如似跟][^，。！？；：、…\n“”"「」『』]{1,14}(?:一般|一样|似的|般)?/g,
  // 跟……一样/似的/一般/般
  /跟[^，。！？；：、…\n“”"「」『』]{1,14}(?:一样|一般|似的|般)/g,
  // 单字“像”（排除肖像/画像/雕像/偶像/好像/不像/像样/像素等）
  /(?<![肖画塑石铜铁佛神头影图录摄偶好不雕蜡泥])像(?![样素片册])(?:[^，。！？；：、…\n“”"「」『』]{1,14}(?:一般|一样|似的|般)|(?:个|一个|一只|一条|一朵|一尊|一位|一名|块|张|把|根|道|团|阵)[^，。！？；：、…\n“”"「」『』]{1,12})/g,
  // 单字“如/似”（仅限带一般/一样/似的/般收尾的明确比喻结构，避免误删如果/似乎/肤如凝脂）
  /(?<![例假比正恰宛犹真相好])[如似](?![果此乎今意何同若])[^，。！？；：、…\n“”"「」『』]{1,12}(?:一般|一样|似的|般)/g,
  // 明确否定短语（避免“不像女孩/没有穿裙子/并非少女”误计入正分或性别）
  /(?:不像|并非|不是|绝非|算不上|谈不上|没穿|没有穿|没戴|没有戴|没扎|没有扎|没留|没有留|并无|毫无)[^，。！？；：、…\n“”"「」『』却但而]{1,8}/g,
  // 假设/反事实/误认短语
  /(?:误以为|假装(?:是|成|在)?|差一点(?:就)?(?:变成|成为|以为))[^，。！？；：、…\n“”"「」『』]{1,10}/g,
  /(?:如果|要是|哪怕|就算)(?:她|他|我|你)?(?:是|穿|变成)[^，。！？；：、…\n“”"「」『』]{1,10}/g,
];

/**
 * 剔除比喻喻体、否定短语和反事实假设，同时用于本地正向视觉打分、性别倾向判断以及
 * 发给生图模型的正文摘录与英文标签提示提取；严禁作用于任何负分/硬拦截违禁词检测。
 */
export function stripNonVisualClausesForScoring(text: string): string {
  if (!text) return '';
  let out = text;
  for (const re of NON_VISUAL_SCORING_RULES) {
    re.lastIndex = 0;
    out = out.replace(re, ' ');
  }
  return out
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*([，。！？；、：])\s*/g, '$1')
    .replace(/[，、]{2,}/g, '，')
    .replace(/；{2,}/g, '；')
    .replace(/([。！？；])[，、]+/g, '$1')
    .replace(/[，、]+([。！？；])/g, '$1')
    .replace(/^[，、；。\s]+/, '')
    .trim();
}

const MALE_ONLY_PRONOUN_RE =
  /(?<![其吉排利维无非])他(?!人|们|乡|处|日|年|时|方|国|物|事|者|的|山)|少年|男人|男子|男孩|大叔|老者|老头|师兄|师弟|哥哥|弟弟|少爷|公子|皇上|皇帝|王爷|父亲|爸爸|爷爷|男主|丈夫|男友/;

const NON_SCENE_META_RE =
  /^(?:第[一二三四五六七八九十百千万零\d]+[章节卷回]|作者说|作者有话|ps[：:]|PS[：:]|求收藏|求推荐|求月票|感谢.*打赏|【系统|\[系统|叮[！!，,]|经验值|生命值|魔法值|等级\s*[:：]|技能点|属性面板|HP\s*[:：]|MP\s*[:：])/i;

const FEMALE_CARD_HINT_RE =
  /\b(?:1girl|girls|woman|female|lady|maiden|princess|dress|skirt|ponytail|twintails|braid|long hair|breasts|thighhighs)\b|女|少女|小姐|姑娘|夫人|姐姐|妹妹|公主|仙子|学姐|学妹|师姐|师妹|妻|母/i;

const MALE_ONLY_CARD_HINT_RE =
  /\b(?:1boy|man|male|gentleman|beard|mustache|adam's apple|muscular male)\b|男主|男性|少年|大叔|老者|壮汉|师兄|师弟|公子|少爷|王爷|父亲/i;

export function cleanExcerptForImage(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t\u3000]+/g, ' ')
    .replace(/\n+/g, ' ')
    .replace(/[“”]{2,}/g, '“')
    .replace(/\.{4,}|…{2,}/g, '…')
    .replace(/^\s*[-—=*#•·]+\s*/g, '')
    .trim();
}

export function truncateAtSentenceBoundary(text: string, maxLen: number): string {
  const clean = text.trim();
  if (maxLen <= 0) return '';
  if (clean.length <= maxLen) return clean;
  const slice = clean.slice(0, maxLen);
  const minCut = Math.max(24, Math.floor(maxLen * 0.5));
  let best = -1;
  for (let i = slice.length - 1; i >= minCut; i -= 1) {
    const ch = slice[i];
    if (ch === '。' || ch === '！' || ch === '？' || ch === '；' || ch === '!' || ch === '?') {
      best = i + 1;
      break;
    }
  }
  if (best === -1) {
    for (let i = slice.length - 1; i >= minCut; i -= 1) {
      const ch = slice[i];
      if (ch === '，' || ch === ',' || ch === '、' || ch === '…') {
        best = i;
        break;
      }
    }
  }
  const cut = best !== -1 ? slice.slice(0, best).trim() : slice.trim();
  return cut || slice.trim();
}

export function isProbablyFemaleCharacter(card: CharacterCard): boolean {
  const meta = `${card.name} ${card.note || ''} ${card.appearanceTags || ''}`;
  const hasFemale = FEMALE_CARD_HINT_RE.test(meta);
  const hasMaleOnly = MALE_ONLY_CARD_HINT_RE.test(meta);
  if (hasFemale) return true;
  if (hasMaleOnly) return false;
  return false;
}

export function isProbablyMaleOnlyCharacter(card: CharacterCard): boolean {
  const meta = `${card.name} ${card.note || ''} ${card.appearanceTags || ''}`;
  return MALE_ONLY_CARD_HINT_RE.test(meta) && !FEMALE_CARD_HINT_RE.test(meta);
}

export interface GroupHitResult {
  id: string;
  label: string;
  hits: string[];
  delta: number;
  hardBlocked: boolean;
}

export interface FemaleSceneScore {
  eligible: boolean;
  profile: ScoringProfileId;
  score: number;
  positiveScore: number;
  negativeScore: number;
  comboBonus: number;
  reason: string;
  groupHits: GroupHitResult[];
}

export function scoreFemaleSceneParagraph(
  text: string,
  directChars: CharacterCard[],
  contextChars: CharacterCard[] = [],
  lexicon?: VisualSceneLexicon,
  profileOverride?: ScoringProfileId
): FemaleSceneScore {
  const activeLexicon = lexicon || loadVisualSceneLexicon();
  const profile: ScoringProfileId = profileOverride || activeLexicon.activeProfile || 'sfw';
  const minScore = getProfileMinScore(activeLexicon, profile);
  const groupHits: GroupHitResult[] = [];
  const clean = cleanExcerptForImage(text);
  const fail = (
    reason: string,
    score = 0,
    positiveScore = 0,
    negativeScore = 0
  ): FemaleSceneScore => ({
    eligible: false,
    profile,
    score,
    positiveScore,
    negativeScore,
    comboBonus: 0,
    reason,
    groupHits,
  });

  if (clean.length < 16) return fail('段落过短');
  if (NON_SCENE_META_RE.test(clean)) return fail('标题/系统/作者注');

  let positiveFromGroups = 0;
  let negativeFromGroups = 0; // <= 0
  let femaleGateHitCount = 0;
  let hasEnabledFemaleGate = false;
  let positiveNonGateCategoriesHit = 0;
  let positiveNonGateTotalHits = 0;
  let hardBlockHit: GroupHitResult | null = null;

  const maskedForNegative = maskWhitelistTerms(clean, activeLexicon.whitelistTerms);
  const dialogueFree = stripDialogueQuotes(clean);
  const scoringText = stripNonVisualClausesForScoring(dialogueFree);

  for (const group of activeLexicon.groups) {
    const rule = getGroupRule(group, profile);
    if (!rule.enabled || group.terms.length === 0) continue;
    if (group.isFemaleGate) hasEnabledFemaleGate = true;
    const isNegGroup = rule.weight < 0 || Boolean(rule.hardBlock);
    const targetText = isNegGroup ? maskedForNegative : scoringText;
    const hits = matchLexiconTerms(targetText, group.terms);
    if (hits.length === 0) continue;

    const delta = Math.min(hits.length, rule.cap) * rule.weight;
    const entry: GroupHitResult = {
      id: group.id,
      label: group.label,
      hits,
      delta,
      hardBlocked: Boolean(rule.hardBlock),
    };
    groupHits.push(entry);

    if (rule.hardBlock && !hardBlockHit) {
      hardBlockHit = entry;
    }

    if (delta >= 0) {
      positiveFromGroups += delta;
    } else {
      negativeFromGroups += delta;
    }

    if (group.isFemaleGate) {
      femaleGateHitCount += hits.length;
    } else if (rule.weight > 0) {
      positiveNonGateCategoriesHit += 1;
      positiveNonGateTotalHits += hits.length;
    }
  }

  if (hardBlockHit) {
    return fail(
      `命中跳过项「${hardBlockHit.label}」：${hardBlockHit.hits.slice(0, 3).join('、')}`,
      negativeFromGroups,
      positiveFromGroups,
      negativeFromGroups
    );
  }

  // Strip pure bracketed status lines
  const withoutStats = clean.replace(/【[^】]{0,60}】/g, '').trim();
  if (withoutStats.length < 14) {
    return fail('纯状态说明', negativeFromGroups, 0, negativeFromGroups);
  }

  const directFemaleCards = directChars.filter(isProbablyFemaleCharacter);
  const contextFemaleCards = contextChars.filter(isProbablyFemaleCharacter);
  const directMaleOnlyCards = directChars.filter(isProbablyMaleOnlyCharacter);
  const maleMatches = scoringText.match(new RegExp(MALE_ONLY_PRONOUN_RE.source, 'g')) || [];

  // 目标片段本身必须出现女性线索，不能只依赖前后文中的女性角色卡。
  const femaleSubjectCueMatches = scoringText.match(/她|女孩|少女|女人|女子|姑娘|女修|女弟子|女仆|妻子|母亲|姐姐|妹妹|夫人|公主|仙子|学姐|学妹|师姐|师妹/g) || [];
  const hasFemaleSignal = femaleGateHitCount > 0 || directFemaleCards.length > 0 || femaleSubjectCueMatches.length > 0;
  if (!hasFemaleSignal) return fail('片段中没有明确女性出场线索', negativeFromGroups, 0, negativeFromGroups);
  if (directFemaleCards.length === 0 &&
      (directMaleOnlyCards.length > 0 || maleMatches.length > femaleSubjectCueMatches.length + femaleGateHitCount + 1)) {
    return fail('男性角色占主体，未达到女性主体要求', negativeFromGroups, 0, negativeFromGroups);
  }

  // Compute dialogue coverage accurately including unclosed/orphan/nested quotes
  const dialogueFreeCompactLen = dialogueFree.replace(/[，。！？；：、…\s]/g, '').length;
  const cleanCompactLen = clean.replace(/[“”"「」『』‘’，。！？；：、…\s]/g, '').length;
  const dialogueChars = Math.max(0, cleanCompactLen - dialogueFreeCompactLen);
  const dialogueRatio = cleanCompactLen > 0 ? dialogueChars / cleanCompactLen : 0;
  const isBareDialogue = dialogueFreeCompactLen < 8;
  if (isBareDialogue && positiveNonGateTotalHits === 0 && directFemaleCards.length === 0) {
    return fail('纯对白无画面描写', negativeFromGroups, 0, negativeFromGroups);
  }
  // Long monologue/dialogue with minimal visual narration must be skipped even with a female card or 1 weak cue (e.g. "微笑")
  if (
    dialogueRatio > 0.72 &&
    (dialogueFreeCompactLen < 12 || (positiveNonGateTotalHits <= 1 && dialogueFreeCompactLen < 24))
  ) {
    return fail('长对白无实质画面描写', negativeFromGroups, 0, negativeFromGroups);
  }

  // Score length strictly on narration outside dialogue quotes (never reward long spoken monologues)
  let positiveRaw = Math.min(dialogueFree.length, 200) * 0.45 + positiveFromGroups;

  // Reward rich multi-aspect descriptions (e.g. body + clothing + pose + atmosphere + custom positive groups)
  const comboBonus =
    positiveNonGateCategoriesHit >= 3 ? 160 : positiveNonGateCategoriesHit === 2 ? 90 : 0;
  positiveRaw += comboBonus;

  positiveRaw += directFemaleCards.length * 160;
  positiveRaw += contextFemaleCards.length * 45;
  if (maleMatches.length > femaleGateHitCount + 1 && directFemaleCards.length === 0) {
    positiveRaw -= 90;
  }
  if (isBareDialogue) {
    positiveRaw -= 100;
  } else if (dialogueRatio > 0.85 && positiveNonGateTotalHits <= 1) {
    positiveRaw -= 120;
  } else if (dialogueRatio > 0.72 && positiveNonGateTotalHits <= 1) {
    positiveRaw -= 80;
  }

  const positiveScore = Math.round(positiveRaw);
  const finalScore = positiveScore + negativeFromGroups;
  if (finalScore < minScore) {
    const reason =
      negativeFromGroups < 0
        ? `扣分后不足（${positiveScore} ${negativeFromGroups} = ${finalScore} < 阈值 ${minScore}）`
        : `画面分不足（${finalScore} < 阈值 ${minScore}）`;
    return {
      eligible: false,
      profile,
      score: finalScore,
      positiveScore,
      negativeScore: negativeFromGroups,
      comboBonus,
      reason,
      groupHits,
    };
  }

  return {
    eligible: true,
    profile,
    score: finalScore,
    positiveScore,
    negativeScore: negativeFromGroups,
    comboBonus,
    reason:
      negativeFromGroups < 0
        ? `命中女性画面（含扣分 ${negativeFromGroups}）`
        : profile === 'nsfw'
          ? '命中 NSFW 画面'
          : '命中女性人物画面',
    groupHits,
  };
}

/**
 * 计算两段中文文本的二元字集合相似度（Jaccard），用于防止同章连续选到高度重复的画面。
 */
export function computeTextSimilarity(a: string, b: string): number {
  const norm = (s: string) => s.replace(/[^\u4e00-\u9fffa-z0-9]/gi, '').toLowerCase();
  const na = norm(a);
  const nb = norm(b);
  if (na.length < 4 || nb.length < 4) return 0;
  const bigrams = (s: string) => {
    const set = new Set<string>();
    for (let i = 0; i < s.length - 1; i += 1) {
      set.add(s.slice(i, i + 2));
    }
    return set;
  };
  const sa = bigrams(na);
  const sb = bigrams(nb);
  let inter = 0;
  for (const bg of sa) {
    if (sb.has(bg)) inter += 1;
  }
  const union = sa.size + sb.size - inter;
  return union > 0 ? inter / union : 0;
}

function splitSentences(text: string): string[] {
  const parts = text.match(/[^。！？；!?;\n]+[。！？；!?;]?/g) || [text];
  return parts.map((s) => s.trim()).filter(Boolean);
}

/**
 * 从人称/女性主体词附近起截取片段，一旦分数达到阈值即刻停止，不再向前后多加无关句子。
 */
export function extractPassingExcerptNearPronoun(
  text: string,
  directChars: CharacterCard[],
  contextChars: CharacterCard[] = [],
  lexicon?: VisualSceneLexicon,
  profileOverride?: ScoringProfileId
): { text: string; score: number } {
  const clean = cleanExcerptForImage(text);
  const activeLexicon = lexicon || loadVisualSceneLexicon();
  const profile: ScoringProfileId = profileOverride || activeLexicon.activeProfile || 'sfw';
  const fullScore = scoreFemaleSceneParagraph(clean, directChars, contextChars, activeLexicon, profile);
  const sentences = splitSentences(clean);
  if (sentences.length <= 1 || !fullScore.eligible) {
    return { text: clean, score: fullScore.score };
  }

  const femaleCardNames = directChars
    .filter(isProbablyFemaleCharacter)
    .flatMap((c) => [c.name, ...c.aliases])
    .map((n) => n.trim())
    .filter(Boolean);
  const femaleGateGroups = activeLexicon.groups.filter((g) => {
    const rule = getGroupRule(g, profile);
    return g.isFemaleGate && rule.enabled && g.terms.length > 0;
  });
  const posGroups = activeLexicon.groups.filter((g) => {
    const rule = getGroupRule(g, profile);
    return rule.enabled && rule.weight > 0 && g.terms.length > 0;
  });

  const anchorIndices: number[] = [];
  const added = new Set<number>();
  const pushAnchor = (idx: number) => {
    if (!added.has(idx)) {
      added.add(idx);
      anchorIndices.push(idx);
    }
  };

  // Priority 1: sentence containing matched female character name/alias
  if (femaleCardNames.length > 0) {
    sentences.forEach((sent, idx) => {
      if (femaleCardNames.some((n) => sent.includes(n))) pushAnchor(idx);
    });
  }
  // Priority 2: sentence containing female pronoun ("她") or female gate term (non-simile)
  sentences.forEach((sent, idx) => {
    const scoringSent = stripNonVisualClausesForScoring(sent);
    if (/她/.test(scoringSent) || femaleGateGroups.some((g) => matchLexiconTerms(scoringSent, g.terms).length > 0)) {
      pushAnchor(idx);
    }
  });
  // Priority 3: first sentence carrying positive visual cues
  if (anchorIndices.length === 0) {
    sentences.forEach((sent, idx) => {
      const scoringSent = stripNonVisualClausesForScoring(sent);
      if (posGroups.some((g) => matchLexiconTerms(scoringSent, g.terms).length > 0)) {
        pushAnchor(idx);
      }
    });
  }
  if (anchorIndices.length === 0) pushAnchor(0);

  const scoreSentBonus = (sent: string): number => {
    const scoringSent = stripNonVisualClausesForScoring(sent);
    let total = 0;
    for (const g of posGroups) {
      const rule = getGroupRule(g, profile);
      const hits = matchLexiconTerms(scoringSent, g.terms);
      if (hits.length > 0) total += Math.min(hits.length, rule.cap) * rule.weight;
    }
    return total;
  };

  const contextPool = [...contextChars, ...directChars];
  let bestPassing: { text: string; score: number } | null = null;

  for (const anchor of anchorIndices) {
    let left = anchor;
    let right = anchor;
    while (true) {
      const span = sentences.slice(left, right + 1).join('').trim();
      const spanScore = scoreFemaleSceneParagraph(span, directChars, contextPool, activeLexicon, profile);
      if (spanScore.eligible) {
        if (!bestPassing || span.length < bestPassing.text.length) {
          bestPassing = { text: span, score: spanScore.score };
        }
        // Stop immediately once this anchor window passes the threshold
        break;
      }
      const canLeft = left > 0;
      const canRight = right < sentences.length - 1;
      if (!canLeft && !canRight) break;
      if (canLeft && !canRight) {
        left -= 1;
      } else if (!canLeft && canRight) {
        right += 1;
      } else {
        // Expand toward the adjacent sentence with stronger visual cue (tie-break: forward)
        const rightBonus = scoreSentBonus(sentences[right + 1]);
        const leftBonus = scoreSentBonus(sentences[left - 1]);
        if (leftBonus > rightBonus) {
          left -= 1;
        } else {
          right += 1;
        }
      }
    }
    // First anchor that passes cleanly with a compact span wins right away
    if (bestPassing && bestPassing.text.length <= 140) {
      return bestPassing;
    }
  }

  return bestPassing || { text: clean, score: fullScore.score };
}

/**
 * 精简提示词片段与本地正向评分中的对白噪音：
 * - 成对引号（含中文弯引号、直引号、角引号、单引号与嵌套引号）
 * - 段落末尾未闭合的左引号（如 `胡翠儿看着太阳，“我们再不回去……`）
 * - 段落开头孤立的右引号（如 `……回去吧。”胡翠儿微笑。`）
 * - 中文圆括号旁注与【传音/心声/旁白/系统】标签
 * 绝不把长对话原封不动退回；严禁用于负分/硬拦截违禁词检测。
 */
export function stripDialogueQuotes(text: string): string {
  if (!text) return '';
  let out = text;
  // 1) Remove paired quotes (loop a few times to peel nested quotes cleanly)
  for (let pass = 0; pass < 3; pass += 1) {
    const next = out
      .replace(/“[^“”]*”/g, ' ')
      .replace(/「[^「」]*」/g, ' ')
      .replace(/『[^『』]*』/g, ' ')
      .replace(/‘[^‘’]*’/g, ' ')
      .replace(/"[^"]*"/g, ' ');
    if (next === out) break;
    out = next;
  }
  // 2) Remove orphan closing quote prefix (truncated from middle of previous dialogue)
  out = out.replace(/^[^“”"「」『』‘’]{0,160}[”」』’]/g, ' ');
  // 3) Remove unclosed opening quote tail (missing closing quote at end of paragraph/selection)
  out = out.replace(/[“「『‘"][^“”"「」『』‘’]*$/g, ' ');
  // 4) Remove short parenthetical inner notes / tagged voiceover blocks
  out = out
    .replace(/（[^（）]{1,40}）/g, ' ')
    .replace(/【(?:传音|心声|内心|系统|旁白|提示|注)[^】]{0,60}】/g, ' ');
  // 5) Clean dangling spaces and punctuation
  const cleaned = out
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*([，。！？；、：])\s*/g, '$1')
    .replace(/[，、]{2,}/g, '，')
    .replace(/；{2,}/g, '；')
    .replace(/([。！？；])[，、]+/g, '$1')
    .replace(/[，、]+([。！？；])/g, '$1')
    .replace(/^[，、；：。\s]+/, '')
    .replace(/[，、；：]+$/, '')
    .trim();
  const substantiveLen = cleaned.replace(/[，。！？；：、…\s]/g, '').length;
  return substantiveLen >= 2 ? cleaned : '';
}

/**
 * 截断长段原文时优先围绕「正向视觉词最密集」的句子窗口向两侧扩展，而非机械从头截断。
 */
export function selectBestExcerptByVisualDensity(
  text: string,
  maxLen: number,
  lexicon?: VisualSceneLexicon,
  profileOverride?: ScoringProfileId
): string {
  const clean = text.trim();
  if (maxLen <= 0) return '';
  if (clean.length <= maxLen) return clean;

  const sentences = splitSentences(clean);
  if (sentences.length <= 1) return truncateAtSentenceBoundary(clean, maxLen);

  const activeLexicon = lexicon || loadVisualSceneLexicon();
  const profile: ScoringProfileId = profileOverride || activeLexicon.activeProfile || 'sfw';
  const posGroups = activeLexicon.groups
    .map((g) => ({ group: g, rule: getGroupRule(g, profile) }))
    .filter(({ group, rule }) => rule.enabled && rule.weight > 0 && group.terms.length > 0);

  let bestIdx = 0;
  let bestScore = -1;
  for (let i = 0; i < sentences.length; i += 1) {
    const scoringSentence = stripNonVisualClausesForScoring(sentences[i]);
    let sc = 0;
    for (const { group, rule } of posGroups) {
      const hits = matchLexiconTerms(scoringSentence, group.terms);
      if (hits.length > 0) sc += Math.min(hits.length, rule.cap) * rule.weight;
    }
    if (sc > bestScore) {
      bestScore = sc;
      bestIdx = i;
    }
  }

  if (bestScore <= 0) return truncateAtSentenceBoundary(clean, maxLen);

  let left = bestIdx;
  let right = bestIdx;
  let currLen = sentences[bestIdx].length;
  if (currLen > maxLen) {
    return truncateAtSentenceBoundary(sentences[bestIdx], maxLen);
  }

  while (true) {
    const canLeft = left > 0 && currLen + sentences[left - 1].length <= maxLen;
    const canRight = right < sentences.length - 1 && currLen + sentences[right + 1].length <= maxLen;
    if (!canLeft && !canRight) break;
    if (canLeft && (!canRight || sentences[left - 1].length <= sentences[right + 1].length)) {
      left -= 1;
      currLen += sentences[left].length;
    } else if (canRight) {
      right += 1;
      currLen += sentences[right].length;
    }
  }

  return sentences.slice(left, right + 1).join('').trim();
}

export interface PickedFemaleScene {
  index: number;
  text: string;
  matchedChars: CharacterCard[];
  score: number;
  requiresContextualInference?: boolean;
}

export function pickBestFemaleScene(params: {
  candidates: Array<{ index: number; text: string }>;
  allParagraphs: string[];
  characters: CharacterCard[];
  bookId: string;
  conversionMode: ConversionMode;
  stripTags?: string;
  lexicon?: VisualSceneLexicon;
  recentTexts?: string[];
  fallbackToLatestFemaleScene?: boolean;
}): PickedFemaleScene | null {
  const {
    candidates,
    allParagraphs,
    characters,
    bookId,
    conversionMode,

    stripTags = DEFAULT_STRIP_TAGS,
    lexicon,
    recentTexts = [],
    fallbackToLatestFemaleScene = false,
  } = params;

  const cleanAt = (idx: number): string => {
    if (idx < 0 || idx >= allParagraphs.length) return '';
    return stripCustomXmlTags(
      applyConversion(allParagraphs[idx] || '', conversionMode),
      stripTags
    ).trim();
  };

  const activeLexicon = lexicon || loadVisualSceneLexicon();
  const activeProfile: ScoringProfileId = activeLexicon.activeProfile || 'sfw';

  for (const item of candidates) {
    const text = cleanExcerptForImage(item.text);
    if (!text) continue;
    if (recentTexts.some((prev) => computeTextSimilarity(prev, text) >= 0.45)) continue;

    const directChars = matchCharactersInText(text, characters, bookId);
    const prevClean = cleanExcerptForImage(cleanAt(item.index - 1));
    const nextClean = cleanExcerptForImage(cleanAt(item.index + 1));
    const neighborText = [prevClean, nextClean].filter(Boolean).join('\n');
    const neighborChars = neighborText
      ? matchCharactersInText(neighborText, characters, bookId).filter(
          (nc) => !directChars.some((dc) => dc.id === nc.id)
        )
      : [];

    const scored = scoreFemaleSceneParagraph(
      text,
      directChars,
      neighborChars,
      activeLexicon,
      activeProfile
    );
    if (!scored.eligible) continue;

    // Trim around female pronoun/name and stop immediately once score meets the threshold
    // (never stitch extra sentences from previous/next paragraphs)
    const extracted = extractPassingExcerptNearPronoun(
      text,
      directChars,
      neighborChars,
      activeLexicon,
      activeProfile
    );
    if (recentTexts.some((prev) => computeTextSimilarity(prev, extracted.text) >= 0.45)) continue;

    // Attach direct characters plus female neighbor characters when pronoun ("她") refers back
    const hasPronoun = /她/.test(extracted.text) || /她/.test(text);
    const attached = [
      ...directChars,
      ...(hasPronoun ? neighborChars.filter((c) => !isProbablyMaleOnlyCharacter(c)) : []),
    ];
    const dedupedChars: CharacterCard[] = [];
    const seen = new Set<string>();
    for (const c of attached) {
      if (seen.has(c.id)) continue;
      seen.add(c.id);
      dedupedChars.push(c);
    }

    // Stop at the first eligible candidate in reading order
    return {
      index: item.index,
      text: extracted.text,
      matchedChars: dedupedChars,
      score: extracted.score,
    };
  }

  if (fallbackToLatestFemaleScene) {
    // AI prompt mode: choose the most recently mentioned female character,
    // then let the LLM infer her plausible current action from surrounding plot.
    for (const item of [...candidates].reverse()) {
      const text = cleanExcerptForImage(item.text);
      if (text.length < 16 || NON_SCENE_META_RE.test(text)) continue;
      if (recentTexts.some((prev) => computeTextSimilarity(prev, text) >= 0.45)) continue;
      const directChars = matchCharactersInText(text, characters, bookId);
      const prevClean = cleanExcerptForImage(cleanAt(item.index - 1));
      const nextClean = cleanExcerptForImage(cleanAt(item.index + 1));
      const neighborText = [prevClean, nextClean].filter(Boolean).join('\n');
      const neighborChars = neighborText
        ? matchCharactersInText(neighborText, characters, bookId).filter(
            (nc) => !directChars.some((dc) => dc.id === nc.id)
          )
        : [];
      const scored = scoreFemaleSceneParagraph(text, directChars, neighborChars, activeLexicon, activeProfile);
      if (scored.groupHits.some((hit) => hit.hardBlocked)) continue;
      if (
        scored.reason === '标题/系统/作者注' ||
        scored.reason === '纯对白无画面描写' ||
        scored.reason === '长对白无实质画面描写' ||
        scored.reason === '偏向男性角色'
      ) continue;

      const femaleDirect = directChars.filter(isProbablyFemaleCharacter);
      const femaleNeighbors = neighborChars.filter(isProbablyFemaleCharacter);
      const hasFemaleCue = /她|女孩|少女|女人|女子|姑娘|女修|女弟子|女仆|妻子|母亲|姐姐|妹妹|夫人|公主|仙子|学姐|学妹|师姐|师妹/.test(text);
      const hasFemaleGate = activeLexicon.groups.some((group) => {
        const rule = getGroupRule(group, activeProfile);
        return group.isFemaleGate && rule.enabled && matchLexiconTerms(text, group.terms).length > 0;
      });
      if (femaleDirect.length === 0 && !hasFemaleCue && !hasFemaleGate) continue;
      const maleCueCount = (text.match(new RegExp(MALE_ONLY_PRONOUN_RE.source, 'g')) || []).length;
      const femaleCueCount = (text.match(/她|女孩|少女|女人|女子|姑娘|女修|女弟子|女仆|妻子|母亲|姐姐|妹妹|夫人|公主|仙子|学姐|学妹|师姐|师妹/g) || []).length;
      if (femaleDirect.length === 0 && maleCueCount > 2 && maleCueCount > femaleCueCount + 1) continue;

      const attached = [...femaleDirect, ...(/她/.test(text) ? femaleNeighbors : [])];
      const deduped = Array.from(new Map(attached.map((c) => [c.id, c])).values());
      return {
        index: item.index,
        text,
        matchedChars: deduped,
        score: scored.score,
        requiresContextualInference: true,
      };
    }
  }

  return null;
}

export interface DirectRawPromptResult {
  bodyPrompt: string;
  positivePrompt: string;
  negativePrompt: string;
  matchedChars: CharacterCard[];
  truncated: boolean;
}

const DEFAULT_FALLBACK_NEGATIVE =
  'text, speech bubble, watermark, logo, lowres, bad anatomy, extra limbs, distorted face, blurry';

export function buildDirectRawPrompt(params: {
  rawText: string;
  matchedChars: CharacterCard[];
  scheme: ImageScheme;
  promptMode: PromptMode;
  femaleFocus?: boolean;
  userWish?: string;
  maxChars?: number;
  lexicon?: VisualSceneLexicon;
  profile?: ScoringProfileId;
  stripDialogue?: boolean;
  enableTagHints?: boolean;
}): DirectRawPromptResult {
  const {
    rawText,
    matchedChars,
    scheme,
    promptMode,
    femaleFocus = true,
    userWish = '',
    maxChars = MAX_DIRECT_PROMPT_CHARS,
    lexicon,
    profile,
    stripDialogue,
    enableTagHints,
  } = params;

  const activeLexicon = lexicon || loadVisualSceneLexicon();
  const activeProfile: ScoringProfileId = profile || activeLexicon.activeProfile || 'sfw';
  const shouldStripDialogue = stripDialogue ?? activeLexicon.stripDialogueInPrompt;
  const shouldAddTagHints = enableTagHints ?? activeLexicon.enableTagHints;

  const rawCleaned = cleanExcerptForImage(rawText);
  const cleanedExcerpt = shouldStripDialogue ? stripDialogueQuotes(rawCleaned) : rawCleaned;
  const nonVisualStripped = stripNonVisualClausesForScoring(cleanedExcerpt);
  const substantiveLen = nonVisualStripped.replace(/[，。！？；、：…“”"「」『』\s]/g, '').length;
  const promptExcerpt = substantiveLen >= 2 ? nonVisualStripped : '';
  const wish = userWish.trim();

  // Prioritize female character cards when femaleFocus is enabled, cap at 3 cards
  const orderedChars = [...matchedChars].sort((a, b) => {
    if (!femaleFocus) return 0;
    const af = isProbablyFemaleCharacter(a) ? 1 : 0;
    const bf = isProbablyFemaleCharacter(b) ? 1 : 0;
    return bf - af;
  });
  const selectedChars = (
    femaleFocus
      ? orderedChars.filter((c) => !isProbablyMaleOnlyCharacter(c) || orderedChars.length === 1)
      : orderedChars
  ).slice(0, 3);

  const charPart = selectedChars
    .map((c) => {
      const appearance = c.appearanceTags.trim();
      const visualText = c.visualTextDetails?.trim();
      const visualTextPrompt = visualText
        ? `fixed visible tattoo/mark lettering, preserve exact wording and placement, render only when the body area is actually visible (never through clothing): ${visualText}`
        : '';
      return [appearance, visualTextPrompt].filter(Boolean).join(', ');
    })
    .filter(Boolean)
    .join(', ');

  const leadPart = femaleFocus
    ? '1girl, female focus, detailed character illustration, expressive eyes, cinematic lighting, depth of field, clear composition'
    : 'detailed character illustration, expressive eyes, cinematic lighting, depth of field, clear composition';

  let tagHintPart = '';
  if (shouldAddTagHints) {
    const existingLower = `${leadPart} ${charPart}`.toLowerCase();
    const hints = extractTagHintsFromText(promptExcerpt, 12).filter(
      (tag) => !existingLower.includes(tag.toLowerCase())
    );
    tagHintPart = hints.join(', ');
  }

  const prefixLen = scheme.prefixPrompt.trim().length;
  const suffixLen = scheme.suffixPrompt.trim().length;
  const sepOverhead = 28;
  const fixedParts = [
    leadPart,
    ...(wish ? [wish] : []),
    ...(charPart ? [charPart] : []),
    ...(tagHintPart ? [tagHintPart] : []),
  ];
  const fixedText = fixedParts.join(', ');
  const availableForExcerpt = Math.max(
    80,
    maxChars - prefixLen - suffixLen - fixedText.length - sepOverhead
  );
  const excerpt = selectBestExcerptByVisualDensity(
    promptExcerpt,
    availableForExcerpt,
    activeLexicon,
    activeProfile
  );
  const truncated = excerpt.length < promptExcerpt.length;

  const bodyParts = [
    AGE_CONSISTENCY_INSTRUCTION,
    leadPart,
    ...(wish ? [wish] : []),
    ...(charPart ? [charPart] : []),
    ...(tagHintPart ? [tagHintPart] : []),
    ...(excerpt ? [excerpt] : []),
  ];
  const bodyPrompt = bodyParts.join(', ');
  let positivePrompt = combineFullPrompt(bodyPrompt, scheme);
  if (positivePrompt.length > maxChars) {
    positivePrompt = positivePrompt.slice(0, maxChars).trim();
  }

  return {
    bodyPrompt,
    positivePrompt,
    negativePrompt: scheme.negativePrompt.trim() || DEFAULT_FALLBACK_NEGATIVE,
    matchedChars: selectedChars,
    truncated,
  };
}
