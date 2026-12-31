import assert from 'node:assert/strict';
import type { CharacterCard, ImageScheme } from '../src/types';
import { resolveDimensions, matchCharactersInText } from '../src/lib/promptBuilder';
import { buildTwinTailCharacterChangeReview } from '../src/lib/twinTailCharacterChanges';
import { parseTwinTailCharacterAppearanceUpdates } from '../src/lib/characterExtractor';

const base: ImageScheme = {
  id: 'scheme', name: '测试画风', model: 'nai-diffusion-5-full',
  sampler: 'k_euler_ancestral', steps: 28, scale: 5, noiseSchedule: 'karras',
  aspect: 'portrait', width: 832, height: 1216,
  prefixPrompt: '', suffixPrompt: '', negativePrompt: '',
};
assert.deepEqual(resolveDimensions(base, 'landscape'), { width: 832, height: 1216 }, 'fixed portrait must ignore prompt aspect');
assert.deepEqual(resolveDimensions({ ...base, aspect: 'landscape' }, 'portrait'), { width: 1216, height: 832 }, 'fixed landscape must ignore prompt aspect');
assert.deepEqual(resolveDimensions({ ...base, aspect: 'square' }, 'landscape'), { width: 1024, height: 1024 }, 'fixed square must ignore prompt aspect');
assert.deepEqual(resolveDimensions({ ...base, aspect: 'auto' }, 'landscape'), { width: 1216, height: 832 }, 'auto must honor prompt aspect');
assert.deepEqual(resolveDimensions({ ...base, aspect: 'auto' }, 'square'), { width: 1024, height: 1024 }, 'auto must honor square suggestion');
assert.deepEqual(resolveDimensions({ ...base, aspect: 'auto' }), { width: 832, height: 1216 }, 'auto without a suggestion keeps portrait fallback');

const characters: CharacterCard[] = [
  { id: 'c1', name: '艾希莉', aliases: ['小艾'], appearanceTags: '1girl, silver hair, blue eyes', bookId: 'b1' },
  { id: 'c2', name: '林月', aliases: ['月儿'], appearanceTags: '1girl, black hair', bookId: 'b1' },
  { id: 'c3', name: '其他书角色', aliases: [], appearanceTags: '1girl', bookId: 'b2' },
];
assert.deepEqual(matchCharactersInText('小艾走进房间。', characters, 'b1').map((item) => item.id), ['c1'], 'manual selection should match explicit aliases');
assert.deepEqual(matchCharactersInText('一位少女走进房间。', characters, 'b1'), [], 'generic descriptions must not create false character matches');

const review = buildTwinTailCharacterChangeReview({
  characters: [
    { name: '艾希莉', field: 'traits', value: '下腹部新增粉紫色对称符文纹样', effective: 'P1' },
    { name: '艾希莉', field: 'traits', value: '羽翼与符文圆环细节', effective: 'P2' },
    { name: '艾希莉', field: 'pose', value: '坐在椅子上', effective: 'P1' },
    { name: '未知角色', field: 'traits', value: '银色长发' },
    { name: '林月', field: 'clothing', value: '白色连衣裙' },
    { name: '艾希莉', field: 'tattoo', value: '左肩永久银色月桂纹身' },
    { name: '林月', field: 'traits', value: '白色翅膀' },
    { name: '艾希莉', appearanceTags: '1girl, silver hair, blue eyes, long hair', note: '原生结构兼容' },
  ],
}, characters, 'b1');
const traitReview = review.find((item) => item.name === '艾希莉' && item.changeValue);
assert.ok(traitReview, 'native TwinTail field/value traits should enter manual review');
assert.equal(traitReview?.matchStatus, 'matched');
assert.equal(traitReview?.matchedExistingId, 'c1');
assert.match(traitReview?.appearanceTags || '', /silver hair/);
assert.match(traitReview?.appearanceTags || '', /粉紫色对称符文纹样/);
assert.match(traitReview?.appearanceTags || '', /羽翼与符文圆环细节/);
assert.equal(traitReview?.effective, 'P1、P2');
assert.equal(review.some((item) => item.name === '未知角色'), false, 'unknown field/value character must be ignored');
assert.equal(review.some((item) => item.name === '林月' && item.changeValue?.includes('白色翅膀')), true, 'permanent traits must be reviewed even when the same character also has a temporary clothing change');
assert.equal(review.some((item) => item.name === '林月' && item.currentOutfit === '白色连衣裙'), true, 'clothing must be reviewed as current outfit state, not permanent appearance');
assert.equal(review.some((item) => item.name === '艾希莉' && item.visualTextDetails?.includes('左肩永久银色月桂纹身')), true, 'tattoos and fixed marks must be reviewed separately from ordinary appearance tags');
assert.equal(review.some((item) => item.changeValue?.includes('坐在椅子上')), false, 'temporary pose must be ignored');
assert.equal(review.some((item) => item.note === '原生结构兼容'), true, 'existing TwinTail changes schema remains supported');

const syncCharacters: CharacterCard[] = [
  { id: 'marina', name: '玛丽娜', aliases: ['公主殿下'], appearanceTags: '', bookId: 'b1', outfits: [] },
];
const twinTailResult = parseTwinTailCharacterAppearanceUpdates(JSON.stringify({
  images: [{
    position: 'P1',
    characters: [{
      name: '玛丽娜',
      tag: 'girl, petite, blonde hair, hair bun, golden hair ornament, golden eyes, golden armor, ornate breastplate, pauldrons, royal cloak, high collar, confident smile, standing'
    }]
  }],
  changes: [{ name: '玛丽娜', field: 'tattoo', value: 'lower abdomen, permanent magical tattoo crest' }]
}), syncCharacters);
assert.equal(twinTailResult.length, 1, 'existing character with empty appearance card must produce a sync candidate');
assert.match(twinTailResult[0].appearanceTags, /blonde hair/, 'stable hair details must be synchronized');
assert.match(twinTailResult[0].appearanceTags, /golden eyes/, 'stable eye details must be synchronized');
assert.equal(twinTailResult[0].outfits?.length, 1, 'reusable clothing from storyboard tags must create an outfit template');
assert.match(twinTailResult[0].outfits?.[0].description || '', /golden armor/, 'outfit template must retain armor details');
assert.match(twinTailResult[0].visualTextDetails || '', /permanent magical tattoo crest/, 'explicit fixed marks must be synchronized');
assert.doesNotMatch(twinTailResult[0].outfits?.[0].description || '', /standing|confident smile/, 'pose and expression must not enter outfit archive');

console.log('Scheme aspect and character sync tests passed.');
