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
  /\b(?:1girl|girls|woman|female|lady|maiden|princess)\b|女|少女|小姐|姑娘|夫人|姐姐|妹妹|公主|仙子|学姐|学妹|师姐|师妹|妻|母/i;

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
  profileOverride?: ScoringProfileId,
  audience: 'male' | 'female' | 'neutral' = 'neutral'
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
  let positiveNonGateCategoriesHit = 0;
  let positiveNonGateTotalHits = 0;
  let hardBlockHit: GroupHitResult | null = null;

  const maskedForNegative = maskWhitelistTerms(clean, activeLexicon.whitelistTerms);
  const dialogueFree = stripDialogueQuotes(clean);
  const scoringText = stripNonVisualClausesForScoring(dialogueFree);

  for (const group of activeLexicon.groups) {
    const rule = getGroupRule(group, profile);
    if (!rule.enabled || group.terms.length === 0) continue;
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

    if (!group.isFemaleGate && rule.weight > 0) {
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

  // Scene eligibility is gender-neutral; audience preference is applied only when ordering candidates.

  // Compute dialogue coverage accurately including unclosed/orphan/nested quotes
  const dialogueFreeCompactLen = dialogueFree.replace(/[，。！？；：、…\s]/g, '').length;
  const cleanCompactLen = clean.replace(/[“”"「」『』‘’，。！？；：、…\s]/g, '').length;
  const dialogueChars = Math.max(0, cleanCompactLen - dialogueFreeCompactLen);
  const dialogueRatio = cleanCompactLen > 0 ? dialogueChars / cleanCompactLen : 0;
  const isBareDialogue = dialogueFreeCompactLen < 8;
  if (isBareDialogue && positiveNonGateTotalHits === 0) {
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
        ? `命中可用画面（含扣分 ${negativeFromGroups}）`
        : profile === 'nsfw'
          ? '命中 NSFW 画面'
          : '命中可用画面',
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
  profileOverride?: ScoringProfileId,
  audience: 'male' | 'female' | 'neutral' = 'neutral'
): { text: string; score: number } {
  const clean = cleanExcerptForImage(text);
  const activeLexicon = lexicon || loadVisualSceneLexicon();
  const profile: ScoringProfileId = profileOverride || activeLexicon.activeProfile || 'sfw';
  const fullScore = scoreFemaleSceneParagraph(clean, directChars, contextChars, activeLexicon, profile, audience);
  const sentences = splitSentences(clean);
  if (sentences.length <= 1 || !fullScore.eligible) {
    return { text: clean, score: fullScore.score };
  }

  const targetCardNames = directChars
    .filter((card) => audience === 'neutral' ? false : audience === 'male' ? isProbablyFemaleCharacter(card) : isProbablyMaleOnlyCharacter(card))
    .flatMap((c) => [c.name, ...c.aliases])
    .map((n) => n.trim())
    .filter(Boolean);
  const targetGateGroups = activeLexicon.groups.filter((g) => {
    const rule = getGroupRule(g, profile);
    return (audience === 'neutral' || (audience === 'male' ? g.isFemaleGate : !g.isFemaleGate)) && rule.enabled && g.terms.length > 0;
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
  if (targetCardNames.length > 0) {
    sentences.forEach((sent, idx) => {
      if (targetCardNames.some((n) => sent.includes(n))) pushAnchor(idx);
    });
  }
  // Priority 2: sentence containing the preferred character pronoun or matching scene terms.
  const targetPronoun = audience === 'male' ? /她|女孩|少女|女人|女子|姑娘/ : audience === 'female' ? /他|男孩|少年|男人|男子|青年/ : /她|他|女孩|男孩|少年|少女|男人|女人/;
  sentences.forEach((sent, idx) => {
    const scoringSent = stripNonVisualClausesForScoring(sent);
    if (targetPronoun.test(scoringSent) || targetGateGroups.some((g) => matchLexiconTerms(scoringSent, g.terms).length > 0)) {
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
      const spanScore = scoreFemaleSceneParagraph(span, directChars, contextPool, activeLexicon, profile, audience);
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
  audience?: 'male' | 'female' | 'neutral';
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
    audience = 'neutral',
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
  const targetCue = audience === 'neutral' ? null : audience === 'male' ? /她|女孩|少女|女人|女子|姑娘|女修|女弟子|女仆|妻子|母亲|姐姐|妹妹|夫人|公主|仙子|学姐|学妹|师姐|师妹/ : /他|男孩|少年|男人|男子|男修|男弟子|丈夫|父亲|哥哥|弟弟|师兄|师弟/;
  const targetCard = (card: CharacterCard) => audience === 'neutral' ? false : audience === 'male' ? isProbablyFemaleCharacter(card) : isProbablyMaleOnlyCharacter(card);
  const orderedCandidates = [...candidates].sort((a, b) => {
    const rank = (item: {index:number;text:string}) => {
      const matched = matchCharactersInText(cleanExcerptForImage(item.text), characters, bookId);
      return (matched.some(targetCard) ? 4 : 0) + (targetCue?.test(item.text) ? 2 : 0);
    };
    return rank(b) - rank(a) || a.index - b.index;
  });

  for (const item of orderedCandidates) {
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
      activeProfile,
      audience
    );
    if (!scored.eligible) continue;

    // Trim around female pronoun/name and stop immediately once score meets the threshold
    // (never stitch extra sentences from previous/next paragraphs)
    const extracted = extractPassingExcerptNearPronoun(
      text,
      directChars,
      neighborChars,
      activeLexicon,
      activeProfile,
      audience
    );
    if (recentTexts.some((prev) => computeTextSimilarity(prev, extracted.text) >= 0.45)) continue;

    // Keep the preferred-gender character cards first when a pronoun refers back.
    const preferredPronoun = audience === 'male' ? /她/ : audience === 'female' ? /他/ : null;
    const hasPreferredPronoun = Boolean(preferredPronoun?.test(extracted.text) || preferredPronoun?.test(text));
    const preferredDirect = directChars.filter(targetCard);
    const preferredNeighbors = hasPreferredPronoun ? neighborChars.filter(targetCard) : [];
    const attached = [...preferredDirect, ...preferredNeighbors, ...directChars.filter((c) => !targetCard(c))];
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
    // AI mode may infer the target-gender character from the current or preceding context.
    for (const item of [...candidates].sort((a,b)=>b.index-a.index)) {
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
      const scored = scoreFemaleSceneParagraph(text, directChars, neighborChars, activeLexicon, activeProfile, audience);
      if (scored.groupHits.some((hit) => hit.hardBlocked)) continue;
      if (
        scored.reason === '标题/系统/作者注' ||
        scored.reason === '纯对白无画面描写' ||
        scored.reason === '长对白无实质画面描写'
      ) continue;

      const directTarget = audience === 'neutral' ? directChars : directChars.filter(targetCard);
      const neighborTarget = audience === 'neutral' ? neighborChars : neighborChars.filter(targetCard);
      const priorTarget = (audience === 'neutral' ? characters : characters.filter(targetCard)).filter((card) =>
        allParagraphs.slice(Math.max(0, item.index - 12), item.index).some((paragraph) =>
          matchCharactersInText(cleanExcerptForImage(paragraph), [card], bookId).length > 0
        )
      );
      const attached = audience === 'neutral' ? [...directChars, ...neighborChars] : [...directTarget, ...neighborTarget, ...priorTarget];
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

export function removeFemaleSpecificSchemeTagsForMaleCharacters<T extends { suffixPrompt: string }>(
  scheme: T,
  malePresent: boolean
): T {
  if (!malePresent) return scheme;
  const femaleSpecific = /^(?:curvy|cleavage|breasts|large breasts|detailed breasts|sideboob|underboob|bare thighs|thighhighs|lingerie|lace lingerie|garter straps)$/i;
  const suffixPrompt = scheme.suffixPrompt
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part && !femaleSpecific.test(part))
    .join(', ');
  return suffixPrompt === scheme.suffixPrompt ? scheme : { ...scheme, suffixPrompt };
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
  audience?: 'male' | 'female' | 'neutral';
  /** @deprecated Legacy callers are accepted; audience now controls preference. */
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
    audience = 'neutral',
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

  // Audience preference only changes candidate ordering; never discard a character of another sex.
  const orderedChars = [...matchedChars].sort((a, b) => {
    if (audience === 'neutral') return 0;
    const preferred = audience === 'male' ? isProbablyFemaleCharacter : isProbablyMaleOnlyCharacter;
    return Number(preferred(b)) - Number(preferred(a));
  });
  const selectedChars = orderedChars.slice(0, 3);
  const hasFemaleCharacter = selectedChars.some(isProbablyFemaleCharacter);
  const hasMaleCharacter = selectedChars.some(isProbablyMaleOnlyCharacter);
  const maleOnlyScene = hasMaleCharacter && !hasFemaleCharacter;
  const hasMaleInScene = hasMaleCharacter;
  const sexCountLead = hasFemaleCharacter && hasMaleCharacter
    ? '1boy, 1girl'
    : hasMaleCharacter
      ? '1boy'
      : hasFemaleCharacter
        ? '1girl'
        : '';
  const effectiveScheme = removeFemaleSpecificSchemeTagsForMaleCharacters(scheme, hasMaleInScene);

  const charPart = selectedChars
    .map((c) => {
      const appearance = c.appearanceTags.trim();
      const visualText = c.visualTextDetails?.trim();
      const visualTextPrompt = visualText
        ? `one unified fixed tattoo/mark design (keep all described parts connected as a single design; do not split its central shape, extensions, inner structure or decorative elements into separate tattoos/crests), preserve exact wording, shape and placement, render only when the body area is actually visible (never through clothing): ${visualText}`
        : '';
      return [appearance, visualTextPrompt].filter(Boolean).join(', ');
    })
    .filter(Boolean)
    .join(', ');

  const leadPart = [sexCountLead, 'detailed character illustration', 'expressive eyes', 'cinematic lighting', 'depth of field', 'clear composition'].filter(Boolean).join(', ');
  const genderClothingRule = hasMaleInScene
    ? 'male characters retain clearly masculine anatomy, face, build and styling; use masculine clothing appropriate to the story, preserve the character card outfit; do not feminize male characters or apply female lingerie, thigh-high stockings, garters, cleavage or breast-focused styling; expose thighs or legs only when the text or established outfit explicitly requires it'
    : '';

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
    ...(genderClothingRule ? [genderClothingRule] : []),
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
    ...(genderClothingRule ? [genderClothingRule] : []),
    ...(wish ? [wish] : []),
    ...(charPart ? [charPart] : []),
    ...(tagHintPart ? [tagHintPart] : []),
    ...(excerpt ? [excerpt] : []),
  ];
  const bodyPrompt = bodyParts.join(', ');
  let positivePrompt = combineFullPrompt(bodyPrompt, effectiveScheme);
  if (positivePrompt.length > maxChars) {
    positivePrompt = positivePrompt.slice(0, maxChars).trim();
  }

  return {
    bodyPrompt,
    positivePrompt,
    negativePrompt: [scheme.negativePrompt.trim() || DEFAULT_FALLBACK_NEGATIVE, ...(maleOnlyScene ? ['thighhighs, lingerie, lace lingerie, garter straps, breasts, cleavage, sideboob, underboob, feminine clothing'] : [])].filter(Boolean).join(', '),
    matchedChars: selectedChars,
    truncated,
  };
}
