import assert from 'node:assert/strict';
import {
  MAX_DIRECT_PROMPT_CHARS,
  buildDirectRawPrompt,
  computeTextSimilarity,
  extractPassingExcerptNearPronoun,
  pickBestFemaleScene,
  scoreFemaleSceneParagraph,
  selectBestExcerptByVisualDensity,
  stripDialogueQuotes,
  stripNonVisualClausesForScoring,
} from '../src/lib/directRawPrompt';
import {
  PROHIBITED_TYPE_IDS,
  applyLexiconGenrePreset,
  createDefaultVisualSceneLexicon,
  extractTagHintsFromText,
  normalizeVisualSceneLexicon,
} from '../src/lib/visualSceneLexicon';
import {
  compilePresetMessages,
  isGenericCharacterAlias,
  parseLlmPromptOutput,
  splitMatchedCharacters,
  STRICT_SCENE_BOUNDARY_INSTRUCTION,
} from '../src/lib/promptBuilder';
import { rankCharactersForSync } from '../src/lib/characterExtractor';
import { formatChapterCastHint, type CharacterMemoryRecord } from '../src/lib/characterMemory';
import type { CharacterCard, ImageScheme } from '../src/types';

const characters: CharacterCard[] = [
  {
    id: 'c-girl',
    name: '林晚晴',
    aliases: ['晚晴'],
    appearanceTags: '1girl, long silver hair, amber eyes, white hanfu dress',
    note: '女主，少女',
  },
  {
    id: 'c-boy',
    name: '陈轩',
    aliases: ['阿轩'],
    appearanceTags: '1boy, short black hair, dark robe',
    note: '男主，少年',
  },
];

const scheme: ImageScheme = {
  id: 's1',
  name: '轻小说竖屏插画',
  model: 'nai-diffusion-4-5-full',
  sampler: 'k_euler_ancestral',
  steps: 28,
  scale: 5.5,
  noiseSchedule: 'karras',
  aspect: 'portrait',
  width: 832,
  height: 1216,
  prefixPrompt: 'best quality, anime illustration',
  suffixPrompt: 'very aesthetic, absurdres',
  negativePrompt: 'lowres, bad anatomy',
};

const lex = createDefaultVisualSceneLexicon();
const getGroup = (l: typeof lex, id: string) => {
  const g = l.groups.find((x) => x.id === id);
  assert.ok(g, `missing group: ${id}`);
  return g;
};
const findHit = (res: ReturnType<typeof scoreFemaleSceneParagraph>, id: string) =>
  res.groupHits.find((h) => h.id === id);

// 1. Pure scenery & male-only & system panel must be skipped
assert.equal(
  scoreFemaleSceneParagraph('远处山脉连绵起伏，云雾缭绕在苍翠的峰峦之间，一阵秋风吹过林梢。', [], [], lex)
    .eligible,
  false
);
assert.equal(
  scoreFemaleSceneParagraph('陈轩握紧长剑，冷笑一声，他转身迈步走进黑暗的巷口。', [characters[1]], [], lex)
    .eligible,
  false
);
assert.equal(
  scoreFemaleSceneParagraph('【系统提示：获得经验值 500，当前等级 12】', [], [], lex).eligible,
  false
);
assert.equal(scoreFemaleSceneParagraph('“真的吗？”', [], [], lex).eligible, false);

// 2. Female scene with body parts + hair + clothing + pose earns comboBonus
const richScore = scoreFemaleSceneParagraph(
  '林晚晴站在廊下，天鹅颈与精致锁骨在月光下泛着莹白光泽，银发用玉簪挽起，素白襦裙广袖随风轻扬，她微微回眸浅笑。',
  [characters[0]],
  [],
  lex
);
assert.equal(richScore.eligible, true);
assert.equal(richScore.comboBonus, 160);
assert.ok(findHit(richScore, 'bodyParts')?.hits.includes('锁骨'));
assert.ok(findHit(richScore, 'clothing')?.hits.includes('襦裙'));
assert.ok(findHit(richScore, 'hairAndAccessories')?.hits.includes('玉簪'));

// 3. Tightened male pronoun regex must NOT false-match 其他 / 吉他 / 他们 / 他乡
const guitarScene = scoreFemaleSceneParagraph(
  '她抱着吉他坐在窗边，长发垂落肩头，与其他人相比显得格外安静温柔，嘴角泛起浅笑。',
  [],
  [],
  lex
);
assert.equal(guitarScene.eligible, true);
assert.ok(!guitarScene.reason.includes('偏向男性'));

const contextFemaleWithOther = scoreFemaleSceneParagraph(
  '窗边的白色长裙随晚风轻扬，锁骨在月光下泛着光泽，与其他人拉开了距离。',
  [],
  [characters[0]],
  lex
);
assert.equal(contextFemaleWithOther.eligible, true);

// 4. Unified custom groups support -500 to +500 weights and custom hardBlock
const customLex = createDefaultVisualSceneLexicon();
customLex.groups.push({
  id: 'custom_fav',
  label: '古风偏好',
  desc: '自定义加分组',
  weight: 500,
  cap: 2,
  enabled: true,
  hardBlock: false,
  scoring: {
    sfw: { weight: 500, cap: 2, enabled: true, hardBlock: false },
    nsfw: { weight: 300, cap: 2, enabled: true, hardBlock: false },
  },
  terms: ['月下抚琴'],
});
customLex.groups.push({
  id: 'custom_ban',
  label: '剧情跳过',
  desc: '自定义硬跳过',
  weight: -500,
  cap: 1,
  enabled: true,
  hardBlock: true,
  scoring: {
    sfw: { weight: -500, cap: 1, enabled: true, hardBlock: true },
    nsfw: { weight: -500, cap: 1, enabled: true, hardBlock: true },
  },
  terms: ['回忆杀'],
});
getGroup(customLex, 'femaleSubject').terms.push('女武神');

const boosted = scoreFemaleSceneParagraph(
  '女武神在廊下月下抚琴，她冷冷凝视远方。',
  [],
  [],
  customLex
);
assert.equal(boosted.eligible, true);
assert.equal(findHit(boosted, 'custom_fav')?.delta, 500);

const blocked = scoreFemaleSceneParagraph(
  '这是一段回忆杀：女武神在廊下月下抚琴，她冷冷凝视远方。',
  [],
  [],
  customLex
);
assert.equal(blocked.eligible, false);
assert.ok(blocked.reason.includes('剧情跳过'));

// 5. Weight clamping enforced to [-500, +500]
const clamped = normalizeVisualSceneLexicon({
  version: 2,
  minScore: 140,
  groups: [
    { id: 'too_high', label: '过高', weight: 999, cap: 99, enabled: true, hardBlock: false, terms: ['测试'] },
    { id: 'too_low', label: '过低', weight: -999, cap: 0, enabled: true, hardBlock: false, terms: ['测试2'] },
  ],
});
assert.equal(clamped.groups[0].weight, 500);
assert.equal(clamped.groups[0].cap, 10);
assert.equal(clamped.groups[1].weight, -500);
assert.equal(clamped.groups[1].cap, 1);

// 6. ±1 context resolves pronoun "她" to female character card
const allParas = [
  '林晚晴推开木门走了出来。',
  '她轻抚耳边的发丝，嘴角泛起温柔浅笑，长裙在微风中轻轻摇曳。',
  '院子里开满了白色的山茶花。',
];
const picked = pickBestFemaleScene({
  audience: 'male',
  candidates: [{ index: 1, text: allParas[1] }],
  allParagraphs: allParas,
  characters,
  bookId: 'b1',
  conversionMode: 'none',
  lexicon: lex,
});
assert.ok(picked, 'expected female scene to be picked');
assert.equal(picked.index, 1);
assert.ok(picked.matchedChars.some((c) => c.id === 'c-girl'), 'expected neighbor female card attached');

// 7. Strictly returns null when no female scene exists in candidates
const skipped = pickBestFemaleScene({
  candidates: [{ index: 2, text: allParas[2] }],
  allParagraphs: allParas,
  characters,
  bookId: 'b1',
  conversionMode: 'none',
  lexicon: lex,
});
assert.equal(skipped, null);

// 8. buildDirectRawPrompt combines prefix + lead + chars + excerpt + suffix within 1900 chars
const veryLong = '她身着白裙站在灯火阑珊的街角，回眸微笑，长发随风飘舞。'.repeat(120);
const built = buildDirectRawPrompt({
  rawText: veryLong,
  matchedChars: [characters[0], characters[1]],
  scheme,
  promptMode: 'natural',
  audience: 'male',
  lexicon: lex,
});
assert.ok(built.positivePrompt.includes('best quality'), 'prefix missing');
assert.ok(built.positivePrompt.includes('very aesthetic'), 'suffix missing');
assert.ok(built.positivePrompt.includes('detailed character illustration'), 'Danbooru tag lead missing in Tag+NL mode');
assert.ok(!built.positivePrompt.includes('轻小说插画风格'), 'old pure natural prose lead should be gone');
assert.ok(built.positivePrompt.includes('long silver hair'), 'female char tags missing');
assert.ok(built.positivePrompt.includes('short black hair'), 'male character must remain in mixed scene even when preferring women');
assert.ok(built.positivePrompt.length <= MAX_DIRECT_PROMPT_CHARS, `prompt too long: ${built.positivePrompt.length}`);

const maleOnlyPrompt = buildDirectRawPrompt({
  rawText: '他穿着深色长裤和长靴，站在窗边望向远处。',
  matchedChars: [characters[1]],
  scheme: { ...scheme, suffixPrompt: 'curvy, cleavage, breasts, bare thighs, thighhighs, lingerie, lace lingerie, garter straps, cinematic lighting' },
  promptMode: 'tags',
  audience: 'neutral',
  lexicon: lex,
});
assert.ok(maleOnlyPrompt.positivePrompt.includes('1boy'), 'male-only scene should use male subject count');
assert.ok(!maleOnlyPrompt.positivePrompt.includes('bare thighs'), 'female-coded bare-thigh suffix must not affect male-only scene');
assert.ok(!maleOnlyPrompt.positivePrompt.includes('thighhighs'), 'female-coded stockings suffix must not affect male-only scene');
assert.ok(maleOnlyPrompt.negativePrompt.includes('thighhighs'), 'female-coded clothing must be blocked for male-only scene');
assert.equal(built.truncated, true);

// 9. Every prohibited group is sexual/safety-related, pure Simplified Chinese, zero duplicates, non-sexual groups removed
assert.equal(lex.version, 6);
assert.ok(!lex.groups.some((g) => g.id === 'banViolence'), 'banViolence should be removed');
assert.ok(!lex.groups.some((g) => g.id === 'banSelfHarm'), 'banSelfHarm should be removed');

const seenProhibited = new Set<string>();
const counts: Record<string, number> = {};
for (const id of PROHIBITED_TYPE_IDS) {
  const grp = getGroup(lex, id);
  assert.ok(grp.terms.length > 0, `expected non-empty group: ${id}`);
  counts[id] = grp.terms.length;
  for (const w of grp.terms) {
    assert.ok(/^[\u4e00-\u9fff]+$/.test(w), `foreign/symbol term leaked into ${id}: ${w}`);
    assert.ok(!seenProhibited.has(w), `duplicate prohibited term across groups: ${w}`);
    seenProhibited.add(w);
  }
}

// Verify non-sexual terms are removed
for (const nonSexual of ['凌迟', '分尸', '自杀', '自残', '人体实验', '警察', '史莱姆', '哥布林', '克隆']) {
  assert.ok(!seenProhibited.has(nonSexual), `non-sexual term should be removed: ${nonSexual}`);
}
// Verify traditional / English / shinjitai removed
for (const foreign of ['托兒所', '偷拍視頻', 'elementary school', '処女']) {
  assert.ok(!seenProhibited.has(foreign), `foreign/traditional term should be removed: ${foreign}`);
}
// Verify supplemented sexual terms are present
for (const addedSexual of ['手交', '潮喷', '约炮', '性交易', '衣衫不整', '性胁迫', '千人骑']) {
  assert.ok(seenProhibited.has(addedSexual), `expected supplemented sexual term: ${addedSexual}`);
}

// 10. Whitelist masking bypasses false negative hits cleanly
const wlLex = createDefaultVisualSceneLexicon();
wlLex.whitelistTerms = ['校园'];
const schoolBlocked = scoreFemaleSceneParagraph(
  '高中校园里，她长发披散，身着素白长裙微微回眸浅笑。',
  [],
  [],
  lex
);
const schoolWhitelisted = scoreFemaleSceneParagraph(
  '她走在微风吹拂的校园廊下，长发披散，素白长裙微微摇曳回眸浅笑。',
  [],
  [],
  wlLex
);
assert.ok((findHit(schoolBlocked, 'banSchool')?.delta ?? 0) <= -160);
assert.equal(schoolWhitelisted.negativeScore, 0);

// 11. Dialogue stripping removes speech quotes when narration remains rich
const withQuote = '“明天见吧，记得带伞。”她站在月光洒满的窗边，素白长裙随晚风轻轻摇曳，微微回眸浅笑。';
assert.ok(!stripDialogueQuotes(withQuote).includes('明天见'));
const builtNoDialogue = buildDirectRawPrompt({
  rawText: withQuote,
  matchedChars: [characters[0]],
  scheme,
  promptMode: 'tags',
  audience: 'male',
  lexicon: lex,
});
assert.ok(!builtNoDialogue.positivePrompt.includes('明天见'));
// Tag hints injected in tags mode
assert.ok(extractTagHintsFromText('她站在月光下的窗边回眸微笑。').includes('moonlight'));
assert.ok(builtNoDialogue.positivePrompt.includes('moonlight'));
assert.ok(builtNoDialogue.positivePrompt.includes('by window'));

// 12. Genre presets tune weights/thresholds without dropping user terms
const xianxiaLex = applyLexiconGenrePreset(customLex, 'xianxia', 'sfw');
assert.equal(xianxiaLex.profileMinScores.sfw, 130);
assert.equal(xianxiaLex.profileMinScores.nsfw, 120);
assert.equal(getGroup(xianxiaLex, 'sceneAtmosphere').scoring.sfw.weight, 80);
assert.equal(getGroup(xianxiaLex, 'sceneAtmosphere').scoring.nsfw.weight, 60);
assert.ok(getGroup(xianxiaLex, 'custom_fav').terms.includes('月下抚琴'));

// 13. Adjacent prev/next sentences must NOT be stitched into picked text,
//     while neighbor character cards still attach for pronoun "她"
const ctxParas = [
  '窗外月光皎洁，林晚晴推开木门走了出来。',
  '她轻轻理了理耳边发丝，素白长裙随晚风摇曳，回眸浅笑。',
  '樱花花瓣顺着屋檐飘落在石阶上。',
];
const focusedPick = pickBestFemaleScene({
  audience: 'male',
  candidates: [{ index: 1, text: ctxParas[1] }],
  allParagraphs: ctxParas,
  characters,
  bookId: 'b1',
  conversionMode: 'none',
  lexicon: lex,
});
assert.ok(focusedPick, 'expected eligible pick');
assert.ok(!focusedPick?.text.includes('月光皎洁'), `prev sentence should not be stitched: ${focusedPick?.text}`);
assert.ok(!focusedPick?.text.includes('樱花花瓣'), `next sentence should not be stitched: ${focusedPick?.text}`);
assert.ok(focusedPick?.matchedChars.some((c) => c.id === 'c-girl'), 'neighbor female card should still attach');

// Suggestive neighbor paragraph must NOT leak into picked text either
const negNeighborParas = [
  '气氛暧昧而挑逗，带着几分情欲的燥热。',
  '她轻轻理了理耳边发丝，素白长裙随晚风摇曳，回眸浅笑。',
  '樱花花瓣顺着屋檐飘落在她的肩头。',
];
const cleanNeighborPick = pickBestFemaleScene({
  audience: 'male',
  candidates: [{ index: 1, text: negNeighborParas[1] }],
  allParagraphs: negNeighborParas,
  characters,
  bookId: 'b1',
  conversionMode: 'none',
  lexicon: lex,
});
assert.ok(!cleanNeighborPick?.text.includes('暧昧'), `negative prev sentence leaked: ${cleanNeighborPick?.text}`);

// 14. dedupe via recentTexts & density-centered excerpt
assert.ok(computeTextSimilarity(ctxParas[1], ctxParas[1]) === 1);
const dedupedPick = pickBestFemaleScene({
  audience: 'male',
  candidates: [{ index: 1, text: ctxParas[1] }],
  allParagraphs: ctxParas,
  characters,
  bookId: 'b1',
  conversionMode: 'none',
  lexicon: lex,
  recentTexts: [ctxParas[1]],
});
assert.equal(dedupedPick, null);

const denseLong =
  '今天会议讨论了明年春季的粮草调配与渠道布局，众人各执己见争执了很久。' +
  '财政账目也反复核对了几遍，依然有几处零散的差额需要明日再行查证。' +
  '林晚晴倚在月光洒满的窗边，天鹅颈与精致锁骨泛着莹白光泽，素白襦裙广袖随晚风轻扬，她微微回眸浅笑。' +
  '随后众人散去，院外渐渐恢复了安静。';
const focused = selectBestExcerptByVisualDensity(denseLong, 90, lex);
assert.ok(focused.includes('锁骨') && focused.includes('襦裙'));

// 15. Empty scheme negativePrompt falls back to clean anti-clutter defaults
const fallbackNeg = buildDirectRawPrompt({
  rawText: '她站在窗边回眸微笑，长发随风轻扬。',
  matchedChars: [characters[0]],
  scheme: { ...scheme, negativePrompt: '' },
  promptMode: 'tags',
  audience: 'male',
  lexicon: lex,
});
assert.ok(fallbackNeg.negativePrompt.includes('watermark') && fallbackNeg.negativePrompt.includes('speech bubble'));

// 16. SFW vs NSFW scoring profiles evaluate independently while keeping safety red lines hard-blocked in both
const suggestiveText = '窗边微光下，她长发披散，气氛暧昧而挑逗，带着几分情欲的温存。';
const sfwRes = scoreFemaleSceneParagraph(suggestiveText, [], [], lex, 'sfw');
const nsfwRes = scoreFemaleSceneParagraph(suggestiveText, [], [], lex, 'nsfw');
assert.ok(sfwRes.negativeScore < 0, 'SFW should penalize suggestive terms');
assert.ok(nsfwRes.score > sfwRes.score, 'NSFW should score suggestive scene higher than SFW');
assert.equal(nsfwRes.eligible, true);
assert.equal(nsfwRes.negativeScore, 0);

// Minor / coercion / female insult / school stay hard-blocked in NSFW by default
for (const unsafeText of [
  '未成年少女站在窗边，长发披散，她微笑回眸。',
  '她被强迫按在床边，衣衫不整。',
  '他骂她是贱人，她站在窗边皱眉。',
  '高中校园里，她穿着校服站在窗边。',
]) {
  const nsfwUnsafe = scoreFemaleSceneParagraph(unsafeText, [], [], lex, 'nsfw');
  assert.equal(nsfwUnsafe.eligible, false, `NSFW must block: ${unsafeText}`);
}

// 17. v4/v5 -> v6 migration keeps custom groups, custom terms, SFW scores, and creates NSFW defaults
const migratedFromV4 = normalizeVisualSceneLexicon({
  version: 4,
  minScore: 150,
  groups: [
    { id: 'excludeTerms', label: '常规排除词', weight: -500, cap: 1, enabled: true, hardBlock: true, terms: ['自定义排除'] },
    { id: 'banViolence', label: '暴力与违禁品', weight: -350, cap: 2, enabled: true, hardBlock: true, terms: ['凌迟'] },
    { id: 'banSelfHarm', label: '自伤与轻生', weight: -400, cap: 2, enabled: true, hardBlock: true, terms: ['自残'] },
    { id: 'banCoercion', label: '强迫与侵害', weight: -450, cap: 2, enabled: true, hardBlock: true, terms: ['自定义侵害词', '强奸'] },
    { id: 'custom_user', label: '我的偏好', weight: 200, cap: 2, enabled: true, hardBlock: false, terms: ['古风长廊'] },
  ],
});
assert.equal(migratedFromV4.version, 6);
assert.equal(migratedFromV4.activeProfile, 'sfw');
assert.equal(migratedFromV4.profileMinScores.sfw, 150);
assert.equal(migratedFromV4.profileMinScores.nsfw, 120);
assert.ok(!migratedFromV4.groups.some((g) => g.id === 'banViolence'));
assert.ok(!migratedFromV4.groups.some((g) => g.id === 'banSelfHarm'));
assert.ok(migratedFromV4.groups.some((g) => g.id === 'custom_user'));
assert.equal(getGroup(migratedFromV4, 'custom_user').scoring.sfw.weight, 200);
assert.ok(getGroup(migratedFromV4, 'banCoercion').terms.includes('自定义侵害词'));
assert.deepEqual(getGroup(migratedFromV4, 'excludeTerms').terms, ['自定义排除']);

// 18. Similes, negations, and counterfactuals must not pollute positive/gender scoring,
//     while fixed words stay intact and safety hard-blocks still scan the original unstripped text.
const simileClean = stripNonVisualClausesForScoring(
  '他长得像女孩，笑得像狐狸一样，声音宛如银铃般清脆，手里拿着玉扇，没有穿裙子，好像有点紧张。'
);
assert.ok(!simileClean.includes('女孩'));
assert.ok(!simileClean.includes('狐狸'));
assert.ok(!simileClean.includes('银铃'));
assert.ok(!simileClean.includes('裙子'));
assert.ok(simileClean.includes('玉扇'));
assert.ok(simileClean.includes('好像有点紧张'));

assert.equal(
  scoreFemaleSceneParagraph('他长得像女孩一样清秀，冷笑一声转身走进了昏暗的长廊。', [], [], lex).eligible,
  false
);
const negDressScore = scoreFemaleSceneParagraph(
  '她并非少女，也没有穿裙子，只披着银色披风站在月光下的窗边回眸。',
  [],
  [],
  lex
);
assert.ok(!(findHit(negDressScore, 'clothing')?.hits || []).includes('裙子'));
// Fixed idioms / words stay preserved
assert.ok(stripNonVisualClausesForScoring('她肤如凝脂，站在雕像旁边微笑。').includes('肤如凝脂'));
assert.ok(stripNonVisualClausesForScoring('她肤如凝脂，站在雕像旁边微笑。').includes('雕像'));
// Safety hard-block MUST still match inside simile/negation phrases
assert.equal(
  scoreFemaleSceneParagraph('她看起来像未成年一样站在窗边，长发披散。', [], [], lex).eligible,
  false
);
assert.equal(
  scoreFemaleSceneParagraph('她并非被强迫，而是按在床边。', [], [], lex).eligible,
  false
);
// Punctuation cleanup after clause removal
assert.ok(!/ ，|，，|。，|，。/.test(simileClean), `broken punctuation: ${simileClean}`);
// buildDirectRawPrompt MUST strip similes, negations, and counterfactuals from prompt text and tag hints
const strippedPrompt = buildDirectRawPrompt({
  rawText: '林晚晴笑得像狐狸一样，声音宛如银铃般清脆，没有穿裙子，假装在窗边看书，手里拿着玉扇站在月光下的窗边。',
  matchedChars: [],
  scheme,
  promptMode: 'tags',
  audience: 'male',
  lexicon: lex,
});
assert.ok(!strippedPrompt.bodyPrompt.includes('狐狸'), `simile vehicle leaked: ${strippedPrompt.bodyPrompt}`);
assert.ok(!strippedPrompt.bodyPrompt.includes('银铃'), `simile vehicle leaked: ${strippedPrompt.bodyPrompt}`);
assert.ok(!strippedPrompt.bodyPrompt.includes('裙子'), `negated clothing leaked: ${strippedPrompt.bodyPrompt}`);
assert.ok(!strippedPrompt.bodyPrompt.includes('dress'), `negated clothing tag hint leaked: ${strippedPrompt.bodyPrompt}`);
assert.ok(!strippedPrompt.bodyPrompt.includes('看书'), `counterfactual leaked: ${strippedPrompt.bodyPrompt}`);
assert.ok(strippedPrompt.positivePrompt.includes('玉扇'), `valid visual detail lost: ${strippedPrompt.positivePrompt}`);
assert.ok(strippedPrompt.positivePrompt.includes('月光'), `valid visual detail lost: ${strippedPrompt.positivePrompt}`);
assert.ok(strippedPrompt.positivePrompt.includes('moonlight'), `valid tag hint lost: ${strippedPrompt.positivePrompt}`);
assert.ok(!/ ，|，，|。，|，。/.test(strippedPrompt.bodyPrompt), `broken punctuation: ${strippedPrompt.bodyPrompt}`);
// Ultra-short clause that becomes empty after stripping must not fall back to the negated/simile text
const onlyNegPrompt = buildDirectRawPrompt({
  rawText: '她没有穿裙子。',
  matchedChars: [],
  scheme,
  promptMode: 'natural',
  audience: 'male',
  lexicon: lex,
});
assert.ok(!onlyNegPrompt.bodyPrompt.includes('裙子'));

// 19. extractPassingExcerptNearPronoun starts near the pronoun/name and stops as soon as score passes
const longParaWithFiller =
  '院外的树叶沙沙作响，远处传来几声钟鸣。' +
  '她站在月光洒满的窗边，精致锁骨在微光下泛着莹白光泽，素白襦裙广袖随晚风轻扬，微微回眸浅笑。' +
  '众人散去之后，廊下重新恢复了寂静。';
const trimmedSpan = extractPassingExcerptNearPronoun(longParaWithFiller, [characters[0]], [], lex);
assert.ok(trimmedSpan.text.includes('锁骨'), `missing anchor visual detail: ${trimmedSpan.text}`);
assert.ok(!trimmedSpan.text.includes('钟鸣'), `leading filler should be dropped: ${trimmedSpan.text}`);
assert.ok(!trimmedSpan.text.includes('寂静'), `trailing filler should be dropped: ${trimmedSpan.text}`);

// pickBestFemaleScene stops at the first eligible candidate in reading order
const orderedPick = pickBestFemaleScene({
  candidates: [
    { index: 0, text: '林晚晴站在廊下，天鹅颈与精致锁骨在月光下泛着莹白光泽，素白襦裙轻扬。' },
    { index: 1, text: '林晚晴坐在窗前，银发用玉簪挽起，长裙垂落地面，精致锁骨与修长双手映着烛光微笑。' },
  ],
  allParagraphs: [
    '林晚晴站在廊下，天鹅颈与精致锁骨在月光下泛着莹白光泽，素白襦裙轻扬。',
    '林晚晴坐在窗前，银发用玉簪挽起，长裙垂落地面，精致锁骨与修长双手映着烛光微笑。',
  ],
  characters,
  bookId: 'b1',
  conversionMode: 'none',
  lexicon: lex,
});
assert.equal(orderedPick?.index, 0, 'should stop at first passing candidate in reading order');

// 20. Unclosed/orphan/nested quote stripping, strict dialogue scoring, safety-in-quotes, and alias splitting
assert.equal(
  stripDialogueQuotes('胡翠儿看着渐渐西沉的太阳，“我们再不回去，只怕你的那位美丽妻子会以为你与我私奔去了，干着急呢。'),
  '胡翠儿看着渐渐西沉的太阳'
);
assert.equal(
  stripDialogueQuotes('我们再不回去吧。”胡翠儿微笑看着远方。'),
  '胡翠儿微笑看着远方。'
);
assert.equal(
  stripDialogueQuotes('“他说‘别动’，然后笑了。”她轻轻放下茶盏（心里一紧）。'),
  '她轻轻放下茶盏。'
);
// Long monologue with matched female card + single weak cue ("微笑") MUST be rejected
const foxCard: CharacterCard = {
  id: 'c-fox',
  name: '胡翠儿',
  aliases: ['狐族公主', '公主', '妻子'],
  appearanceTags: '1girl, fox ears, red hair, amber eyes',
  note: '狐族公主',
};
const monologue =
  '胡翠儿微笑，“那个时候，爷爷也还是一个小伙子，天晦星噩普萨乃是我族强敌，当年的几位长老察知他在云梦泽下祭炼禹鼎，又深知他丹成之后，我族多半会有灭族之祸，于是悄悄将消息放出，让一直在替秦皇嬴政寻找第九只禹鼎的洞真剑派前去找他麻烦。”';
const monologueScore = scoreFemaleSceneParagraph(monologue, [foxCard], [], lex, 'sfw');
assert.equal(monologueScore.eligible, false, `long dialogue should be skipped: ${JSON.stringify(monologueScore)}`);
// Prohibited term inside quotes MUST still hard-block
assert.equal(
  scoreFemaleSceneParagraph('她站在月光洒满的窗边微笑，“你就是个未成年，别乱跑。”长发随晚风轻轻摇曳，精致锁骨泛着微光。', [foxCard], [], lex, 'sfw').eligible,
  false
);
// Generic aliases must be ignored while distinctive aliases match; direct vs context split cleanly
assert.equal(isGenericCharacterAlias('公主'), true);
assert.equal(isGenericCharacterAlias('妻子'), true);
assert.equal(isGenericCharacterAlias('狐族公主'), false);
const splitRes = splitMatchedCharacters(
  '这位狐族公主看着渐渐西沉的太阳。',
  '林晚晴还在屋内等候。另一位公主也走了进来。',
  [foxCard, characters[0]],
  'b1'
);
assert.deepEqual(splitRes.direct.map((c) => c.id), ['c-fox']);
assert.deepEqual(splitRes.contextCandidates.map((c) => c.id), ['c-girl']);
// A text containing only generic "公主" must NOT match foxCard
assert.equal(
  splitMatchedCharacters('那位公主转身离开了。', '', [foxCard], 'b1').direct.length,
  0
);
assert.ok(STRICT_SCENE_BOUNDARY_INSTRUCTION.includes('严禁入画'));

// 21. rankCharactersForSync follows memory recall priority: priorityIds -> locked -> closest chapterIndex -> newest lastSeenAt -> cap
{
  const makeCard = (id: string, name = id): CharacterCard => ({
    id,
    name,
    aliases: [],
    appearanceTags: '1girl',
    note: '',
  });
  const makeMem = (
    characterId: string,
    lastSeenChapter: number,
    lastSeenAt: number,
    locked = false
  ): CharacterMemoryRecord => ({
    id: `m-${characterId}`,
    bookId: 'b1',
    characterId,
    name: characterId,
    aliases: [],
    appearance: '1girl',
    personality: '',
    history: '',
    status: '',
    locked,
    lastSeenChapter,
    lastSeenAt,
    revisions: [],
  });
  const pool = Array.from({ length: 35 }, (_, i) => makeCard(`c${i}`));
  const mems: CharacterMemoryRecord[] = [
    makeMem('c34', 1, 100, false), // priorityId
    makeMem('c33', 1, 100, true), // locked
    makeMem('c32', 11, 100, false), // dist 1 from ch 10 (older)
    makeMem('c31', 9, 200, false), // dist 1 from ch 10 (newer)
    makeMem('c30', 15, 500, false), // dist 5 from ch 10
  ];
  const rankedTop5 = rankCharactersForSync(pool, {
    priorityIds: ['c34'],
    memoryRecords: mems,
    chapterIndex: 10,
    limit: 5,
  });
  assert.deepEqual(
    rankedTop5.map((c) => c.id),
    ['c34', 'c33', 'c31', 'c32', 'c30']
  );
  const rankedDefault = rankCharactersForSync(pool, {
    priorityIds: ['c34'],
    memoryRecords: mems,
    chapterIndex: 10,
  });
  assert.equal(rankedDefault.length, 30);
  assert.equal(rankedDefault[0].id, 'c34');
  assert.equal(rankedDefault[1].id, 'c33');
  assert.equal(rankedDefault[2].id, 'c31');
  assert.equal(rankedDefault[3].id, 'c32');
  assert.equal(rankedDefault[4].id, 'c30');
}

// 22. Hidden chapter cast hint, {{#nl}} toggle, and Base/charCaptions nl merging
{
  const chMems: CharacterMemoryRecord[] = [
    {
      id: 'm1',
      bookId: 'b1',
      characterId: 'c-girl',
      name: '林晚晴',
      aliases: ['晚晴'],
      appearance: 'long silver hair',
      personality: '',
      history: '',
      status: '',
      locked: false,
      lastSeenChapter: 5,
      lastSeenAt: 200,
      revisions: [],
    },
    {
      id: 'm2',
      bookId: 'b1',
      characterId: 'c-boy',
      name: '陈轩',
      aliases: [],
      appearance: 'short black hair',
      personality: '',
      history: '',
      status: '',
      locked: false,
      lastSeenChapter: 9,
      lastSeenAt: 300,
      revisions: [
        { id: 'r1', at: 150, chapterIndex: 5, source: 'reader', summary: '', changes: {} },
      ],
    },
    {
      id: 'm3',
      bookId: 'b1',
      characterId: 'c-other',
      name: '路人甲',
      aliases: [],
      appearance: 'brown hair',
      personality: '',
      history: '',
      status: '',
      locked: false,
      lastSeenChapter: 2,
      lastSeenAt: 100,
      revisions: [],
    },
  ];
  const hint = formatChapterCastHint(chMems, 5);
  assert.ok(hint.includes('林晚晴'));
  assert.ok(hint.includes('陈轩'));
  assert.ok(!hint.includes('路人甲'));
  assert.ok(hint.includes('未在目标正文出场严禁画入'));
  assert.equal(formatChapterCastHint(chMems, 99), '');

  const legacyPreset = {
    id: 'p-legacy',
    name: 'legacy',
    description: '',
    blocks: [
      {
        id: 'b1',
        title: 'spec',
        role: 'system' as const,
        enabled: true,
        modeFilter: 'all' as const,
        content: '{{#nl}}NL_ON{{/nl}}{{^nl}}NL_OFF{{/nl}}',
      },
      {
        id: 'b2',
        title: 'ctx',
        role: 'user' as const,
        enabled: true,
        modeFilter: 'all' as const,
        content: '{{characters}}\n{{selection}}',
      },
    ],
  };
  const tagsMsgs = compilePresetMessages({
    preset: legacyPreset,
    promptMode: 'tags',
    selection: '她坐在窗边。',
    context: '',
    matchedCharacters: [],
    chapterCastHint: hint,
    scheme,
  });
  assert.equal(tagsMsgs[0].content, 'NL_OFF');
  assert.ok(tagsMsgs[1].content.includes('林晚晴'));

  const nlMsgs = compilePresetMessages({
    preset: legacyPreset,
    promptMode: 'natural',
    selection: '她坐在窗边。',
    context: '',
    matchedCharacters: [],
    chapterCastHint: hint,
    scheme,
  });
  assert.equal(nlMsgs[0].content, 'NL_ON');

  const parsedHybrid = parseLlmPromptOutput(
    JSON.stringify({
      positive: '1girl, medium shot, sunset',
      nl: 'Warm evening light falls across the window.',
      size: 'landscape',
      charCaptions: [
        {
          name: '林晚晴',
          caption: 'girl, silver hair, amber eyes, smile, looking at viewer',
          nl: 'She rests her chin softly on her hand.',
          negative: '',
        },
      ],
    })
  );
  assert.ok(parsedHybrid.positive.includes('1girl, medium shot, sunset'));
  assert.ok(parsedHybrid.positive.includes('Warm evening light'));
  assert.equal(parsedHybrid.aspect, 'landscape');
  assert.equal(parsedHybrid.charCaptions?.length, 1);
  assert.ok(parsedHybrid.charCaptions?.[0].caption.includes('She rests her chin'));

  const parsedTagsOnly = parseLlmPromptOutput(
    JSON.stringify({
      positive: '1girl, medium shot, sunset',
      nl: 'Warm evening light falls across the window.',
      size: 'landscape',
      charCaptions: [
        {
          name: '林晚晴',
          caption: 'girl, silver hair, amber eyes, smile, looking at viewer',
          nl: 'She rests her chin softly on her hand.',
          negative: '',
        },
      ],
    }),
    undefined,
    false
  );
  assert.equal(parsedTagsOnly.positive, '1girl, medium shot, sunset');
  assert.ok(!parsedTagsOnly.charCaptions?.[0].caption.includes('She rests her chin'));
}

console.log(
  `SFW/NSFW 双分组评分与纯简体性违禁词测试通过（共 ${seenProhibited.size} 个违禁词，${PROHIBITED_TYPE_IDS.length} 类）：`,
  counts
);
