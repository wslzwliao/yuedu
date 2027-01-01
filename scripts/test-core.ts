import assert from 'node:assert/strict';
import {
  applyConversion,
  stripCustomXmlTags,
} from '../src/lib/textEngine.ts';
import {
  AGE_CONSISTENCY_INSTRUCTION,
  STRICT_SCENE_BOUNDARY_INSTRUCTION,
  detectInvalidPrompt,
  ensureSelectionInMessages,
  extractCharCaptionsFromRaw,
  isV4PlusModel,
  matchCharactersInText,
  parseLlmPromptOutput,
  resolveDimensions,
} from '../src/lib/promptBuilder.ts';
import { parsePastedText } from '../src/lib/parsers.ts';
import { buildCharacterSyncInstruction, parseCharacterUpdatesFromRaw, mergeCharacterDrafts, parseVisualTextChangesFromRaw, parseTwinTailCharacterAppearanceUpdates } from '../src/lib/characterExtractor.ts';
import type { CharacterCard, ImageEndpoint, ImageScheme } from '../src/types.ts';
import { resolveSchemeEndpoint } from '../src/lib/schemeEndpoint.ts';

// --- textEngine tests ---
assert.equal(applyConversion('閱讀與繪圖', 't2s'), '阅读与绘图');
assert.equal(applyConversion('阅读与绘图', 's2t'), '閱讀與繪圖');
assert.equal(applyConversion('原文不变', 'none'), '原文不变');

assert.equal(stripCustomXmlTags('<thinking>draft</thinking>\n正文内容', 'thinking'), '正文内容');
assert.equal(
  stripCustomXmlTags('结果<thinking>未闭合', 'thinking', { stripUnclosed: true }),
  '结果'
);

// --- promptBuilder tests ---
assert.equal(isV4PlusModel('nai-diffusion-4-5-full'), true);
assert.equal(isV4PlusModel('nai-diffusion-3'), false);
assert.match(AGE_CONSISTENCY_INSTRUCTION, /Never age up a child/);
assert.match(AGE_CONSISTENCY_INSTRUCTION, /Preserve each character's canonical age/);
assert.doesNotMatch(AGE_CONSISTENCY_INSTRUCTION, /non-sexualized/);
assert.match(STRICT_SCENE_BOUNDARY_INSTRUCTION, /自动选段剧情推断模式/);

// Character matching: shared aliases and shorter names must not attach the wrong card.
const matchCards: CharacterCard[] = [
  { id: 'char-ashley', name: '艾希莉', aliases: ['艾希', 'Ashleigh'], appearanceTags: 'platinum blonde hair', bookId: 'book-match' },
  { id: 'char-yuli', name: '尤利', aliases: ['尤利先生'], appearanceTags: 'short brown hair', bookId: 'book-match' },
  { id: 'char-other', name: '艾希', aliases: ['同名简称'], appearanceTags: 'black hair', bookId: 'book-match' },
];
assert.deepEqual(
  matchCharactersInText('艾希莉走进房间，尤利跟在后面。', matchCards, 'book-match').map((card) => card.id),
  ['char-ashley', 'char-yuli'],
  'longer full names should shadow overlapping short aliases and ambiguous aliases must not guess'
);
assert.deepEqual(
  matchCharactersInText('艾希在门口。', matchCards, 'book-match').map((card) => card.id),
  [],
  'an alias shared by multiple cards must not resolve to an arbitrary character'
);

// --- style scheme endpoint routing tests ---
const previewEndpoints: ImageEndpoint[] = [
  {
    id: 'ep-style-a', name: 'Style A API', url: 'https://a.example/generate',
    apiKey: '', authHeaderMode: 'bearer', payloadFormat: 'novelai',
    concurrency: 1, enabled: true,
  },
  {
    id: 'ep-style-b', name: 'Style B API', url: 'https://b.example/generate',
    apiKey: '', authHeaderMode: 'bearer', payloadFormat: 'novelai',
    concurrency: 1, enabled: true,
  },
  {
    id: 'ep-disabled', name: 'Disabled API', url: 'https://disabled.example/generate',
    apiKey: '', authHeaderMode: 'bearer', payloadFormat: 'novelai',
    concurrency: 1, enabled: false,
  },
];
assert.equal(
  resolveSchemeEndpoint({ endpointId: 'ep-style-b' }, previewEndpoints, 'ep-style-a')?.id,
  'ep-style-b',
  'a scheme must use its own bound endpoint instead of the global active endpoint'
);
assert.equal(
  resolveSchemeEndpoint({ endpointId: 'ep-disabled' }, previewEndpoints, 'ep-style-a')?.id,
  'ep-style-a',
  'a disabled bound endpoint should fall back to the selected usable API without changing the saved binding'
);
assert.equal(
  resolveSchemeEndpoint({ endpointId: 'ep-removed' }, previewEndpoints)?.id,
  'ep-style-a',
  'a removed bound endpoint should fall back to the first usable API'
);
assert.equal(
  resolveSchemeEndpoint({ endpointId: 'ep-disabled' }, previewEndpoints.filter((endpoint) => !endpoint.enabled)),
  undefined,
  'a missing usable fallback must remain unresolved'
);
assert.equal(
  resolveSchemeEndpoint({}, previewEndpoints, 'ep-style-b')?.id,
  'ep-style-b',
  'schemes without an explicit binding should follow the selected default endpoint'
);
const inferredMessages = ensureSelectionInMessages(
  [{ role: 'system', content: 'test' }],
  '她走进房间，停在窗边。',
  {
    contextSnippet: '她刚刚收起信件，转身走向房间。',
    userWish: '【自动选段剧情推断模式】推断当前动作。',
  }
);
assert.match(inferredMessages[inferredMessages.length - 1].content, /用于识别角色并推断目标角色当前动作的合理延续/);
const ordinaryMessages = ensureSelectionInMessages(
  [{ role: 'system', content: 'test' }],
  '她走进房间，停在窗边。',
  { contextSnippet: '她刚刚收起信件。' }
);
assert.match(ordinaryMessages[ordinaryMessages.length - 1].content, /仅用于确认人称指代与角色延续状态/);

const captions = extractCharCaptionsFromRaw([
  { name: '艾琳', caption: '1girl, silver hair', negative: 'bad hands', center: { x: 1.5, y: -0.2 } },
  { caption: '' },
]);
assert.equal(captions.length, 1);
assert.deepEqual(captions[0].center, { x: 1, y: 0 });

const parsed = parseLlmPromptOutput(
  '<thinking>构图分析</thinking>\n```json\n{"positive":"1girl, rain, tram station","negative":"blurry","aspect":"landscape"}\n```'
);
assert.equal(parsed.positive, '1girl, rain, tram station');
assert.equal(parsed.negative, 'blurry');
assert.equal(parsed.aspect, 'landscape');
assert.equal(parsed.thinking, '构图分析');

assert.ok(detectInvalidPrompt('I cannot generate this prompt for you.'));
assert.equal(detectInvalidPrompt('1girl, holding umbrella, night city'), null);

const baseScheme: ImageScheme = {
  id: 's1',
  name: '默认',
  model: 'nai-diffusion-4-5-full',
  sampler: 'k_euler_ancestral',
  noiseSchedule: 'karras',
  steps: 28,
  scale: 5.5,
  aspect: 'auto',
  width: 832,
  height: 1216,
  prefixPrompt: '',
  suffixPrompt: '',
  negativePrompt: '',
};
assert.deepEqual(resolveDimensions(baseScheme, 'landscape'), { width: 1216, height: 832 });
assert.deepEqual(resolveDimensions({ ...baseScheme, aspect: 'square' }, 'landscape'), {
  width: 1024,
  height: 1024,
});

// --- parsers tests ---
const parsedBook = parsePastedText(
  '测试小说',
  '作者甲',
  '第一章 初遇\n雨停了。\n她走进了电车站。\n\n第二章 重逢\n灯光亮起。'
);
assert.equal(parsedBook.book.title, '测试小说');
assert.equal(parsedBook.chapters.length, 2);
assert.equal(parsedBook.chapters[0].title, '第一章 初遇');
assert.equal(parsedBook.chapters[0].paragraphs.length, 2);
assert.equal(parsedBook.chapters[1].title, '第二章 重逢');


// --- fixed visual text review tests ---
const visualCharacter: CharacterCard = {
  id: 'char-ling',
  name: '铃',
  aliases: ['小铃'],
  appearanceTags: '1girl, black hair',
  visualTextDetails: '',
  bookId: 'book-1',
};
const visualAdd = parseVisualTextChangesFromRaw(JSON.stringify({
  visualTextChanges: [{
    name: '小铃',
    action: 'add',
    details: '左侧锁骨下方；黑色「勿忘」二字；细线纹身。',
    reason: '正文明确写到她锁骨下出现「勿忘」纹身。',
  }],
}), [visualCharacter], 'book-1');
assert.equal(visualAdd.length, 1);
assert.equal(visualAdd[0].matchedExistingId, 'char-ling');
assert.equal(visualAdd[0].action, 'add');
assert.equal(visualAdd[0].details, '左侧锁骨下方；黑色「勿忘」二字；细线纹身。');

const visualRemove = parseVisualTextChangesFromRaw(JSON.stringify({
  visualTextChanges: [{
    name: '铃',
    action: 'remove',
    reason: '正文明确说明她锁骨上的纹身已被永久抹去。',
  }],
}), [{ ...visualCharacter, visualTextDetails: '左锁骨：勿忘纹身' }], 'book-1');
assert.equal(visualRemove.length, 1);
assert.equal(visualRemove[0].action, 'remove');

assert.equal(parseVisualTextChangesFromRaw(JSON.stringify({
  visualTextChanges: [{
    name: '铃',
    action: 'remove',
    reason: '这一段没有提到纹身。',
  }],
}), [{ ...visualCharacter, visualTextDetails: '左锁骨：勿忘纹身' }], 'book-1').length, 0);
assert.equal(parseVisualTextChangesFromRaw(JSON.stringify({
  visualTextChanges: [{
    name: '铃',
    action: 'remove',
    reason: '她穿上衣服遮住了纹身。',
  }],
}), [{ ...visualCharacter, visualTextDetails: '左锁骨：勿忘纹身' }], 'book-1').length, 0);
assert.equal(parseVisualTextChangesFromRaw(JSON.stringify({
  visualTextChanges: [{
    name: '铃',
    action: 'add',
    details: '新的纹身',
    reason: '正文提到。',
  }],
}), [{ ...visualCharacter, visualTextDetails: '旧纹身' }], 'book-1').length, 0);
assert.equal(parseVisualTextChangesFromRaw(JSON.stringify({
  visualTextChanges: [{
    name: '陌生人',
    action: 'add',
    details: '新纹身',
    reason: '正文提到。',
  }],
}), [visualCharacter], 'book-1')[0].matchStatus, 'unmatched');
const characterSyncPrompt = buildCharacterSyncInstruction([visualCharacter], 'tags');
assert.match(characterSyncPrompt, /characters\.visualTextDetails/);
assert.match(characterSyncPrompt, /逐项补全/);
assert.match(characterSyncPrompt, /同名服装直接更新/);
assert.doesNotMatch(characterSyncPrompt, /visualTextChanges 待审核/);

const existingIncomplete: CharacterCard = {
  id: 'char-incomplete', name: '艾希莉', aliases: ['Ashly'], appearanceTags: '1girl, platinum blonde hair',
  appearanceDescriptionZh: '', visualTextDetails: '', outfits: [], bookId: 'book-1',
};
const extractedComplete = parseCharacterUpdatesFromRaw(JSON.stringify({
  characters: [{
    name: 'Ashly',
    appearanceDescriptionZh: '白金色长发，翡翠色眼睛，白皙肌肤。',
    visualTextDetails: '下腹部：永久存在的黑色淫纹，呈复杂花纹。',
    outfits: [{ name: '女仆工作服', description: '黑白配色，厚围裙覆盖躯干，胸前有装甲胸片，裙摆及膝。' }],
  }],
}), [existingIncomplete]);
assert.equal(extractedComplete.length, 1, 'Chinese appearance/mark/outfit fields should be accepted even without new English tags');
assert.equal(extractedComplete[0].outfits?.length, 1);
const mergedComplete = mergeCharacterDrafts([existingIncomplete], extractedComplete, 'book-1');
assert.equal(mergedComplete.updated, 1);
assert.match(mergedComplete.next[0].appearanceDescriptionZh || '', /翡翠色眼睛/);
assert.match(mergedComplete.next[0].visualTextDetails || '', /淫纹/);
assert.equal(mergedComplete.next[0].outfits?.[0].name, '女仆工作服');

const outfitRefinement = mergeCharacterDrafts(
  [{ ...mergedComplete.next[0], outfits: [{ id: 'outfit-1', name: '女仆工作服', description: '黑白女仆服。' }] }],
  [{ ...extractedComplete[0], outfits: [{ id: 'incoming', name: '女仆工作服', description: '黑白配色，厚围裙覆盖躯干，胸前有装甲胸片，裙摆及膝。' }] }],
  'book-1'
);
assert.match(outfitRefinement.next[0].outfits?.[0].description || '', /装甲胸片/);

console.log('核心模块测试（textEngine / promptBuilder / parsers）通过。');

// --- TwinTail storyboard appearance-only sync tests ---
const twinTailCharacter: CharacterCard = {
  id: 'tt-char-1', name: '艾希莉', aliases: ['Ashly'], appearanceTags: '1girl, platinum blonde hair, emerald eyes, long hair',
};
const twinTailUpdates = parseTwinTailCharacterAppearanceUpdates(JSON.stringify({
  images: [{ characters: [{ name: '艾希莉', tag: 'platinum blonde hair, long hair, emerald eyes, wet hair, nude, standing, magical glow, blue dress, slim' }] }],
  changes: [],
}), [twinTailCharacter]);
assert.equal(twinTailUpdates.length, 1);
assert.match(twinTailUpdates[0].appearanceTags, /slim/);
assert.doesNotMatch(twinTailUpdates[0].appearanceTags, /wet hair|nude|standing|magical glow|blue dress/);
assert.equal(twinTailUpdates[0].matchedExistingId, 'tt-char-1');
assert.equal(parseTwinTailCharacterAppearanceUpdates(JSON.stringify({
  images: [{ characters: [{ name: '未知角色', tag: 'silver hair, blue eyes' }] }],
  changes: [],
}), [twinTailCharacter]).length, 0, 'unknown storyboard identities must not create character cards');
assert.equal(parseTwinTailCharacterAppearanceUpdates(JSON.stringify({
  images: [{ characters: [{ name: '艾希莉', tag: 'nude, standing, wet hair, smiling' }] }],
  changes: [{ characters: [{ name: '艾希莉', appearance: 'review only' }] }],
}), [twinTailCharacter]).length, 0, 'temporary image states and native changes must not enter persistent appearance tags');

const twinTailNativeChanges = parseTwinTailCharacterAppearanceUpdates(JSON.stringify({
  images: [{ characters: [{ name: '艾希莉', tag: 'platinum blonde hair, long hair, emerald eyes, glowing tattoo, ahegao, clothes lift' }] }],
  changes: [
    { name: '艾希莉', field: 'clothing', value: 'thick combat maid apron with armored chest, lower hem partially lifted to reveal the lower abdomen' },
    { name: '艾希莉', field: 'tattoo', value: '下腹部永久存在黑色淫纹，呈复杂花纹。' },
    { name: '艾希莉', field: 'appearance_description', value: '白金色长发束在脑后，翡翠色眼睛，白皙肌肤。' },
  ],
}), [twinTailCharacter]);
assert.equal(twinTailNativeChanges.length, 1, 'explicit TwinTail native changes should create one card draft');
assert.match(twinTailNativeChanges[0].visualTextDetails || '', /淫纹/);
assert.match(twinTailNativeChanges[0].appearanceDescriptionZh || '', /翡翠色眼睛/);
assert.equal(twinTailNativeChanges[0].outfits?.length, 1);
assert.match(twinTailNativeChanges[0].outfits?.[0].description || '', /armored chest/);
assert.doesNotMatch(twinTailNativeChanges[0].outfits?.[0].description || '', /partially lifted/);

