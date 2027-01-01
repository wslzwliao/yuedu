import assert from 'node:assert/strict';
import { parseTwinTailCharacterAppearanceUpdates } from '../src/lib/characterExtractor';
import {
  buildCharacterConsistencyAuditMessages,
  buildCharacterConsistencyReference,
  mergeCharacterConsistencyCorrection,
} from '../src/lib/characterConsistency';

const character = {
  id: 'c1',
  name: '阿澄',
  aliases: ['澄澄'],
  appearanceTags: '1girl, petite, slender build, silver hair',
  appearanceDescriptionZh: '十六岁少女，身材娇小纤细。',
  note: '明确设定为十六岁。',
};

const reference = buildCharacterConsistencyReference(
  '阿澄望向窗外。她今年十六岁，身材娇小纤细。',
  [character],
);
assert.equal(reference.hasExplicitAgeOrBodyFacts, true);
assert.match(reference.text, /十六岁/);
assert.match(reference.text, /娇小纤细/);

const adjacentEvidence = buildCharacterConsistencyReference(
  '阿澄望向窗外。她今年十六岁，身材娇小纤细。',
  [{ ...character, appearanceTags: '1girl, silver hair', appearanceDescriptionZh: '', note: '' }],
);
assert.equal(adjacentEvidence.hasExplicitAgeOrBodyFacts, true);
assert.match(adjacentEvidence.text, /十六岁/);


const unknown = buildCharacterConsistencyReference('阿澄望向窗外。', [{
  ...character,
  appearanceTags: '1girl, silver hair',
  appearanceDescriptionZh: '',
  note: '',
}]);
assert.equal(unknown.hasExplicitAgeOrBodyFacts, false);
assert.match(unknown.text, /保持未知/);

const originalStoryboard = JSON.stringify({
  images: [{
    position: 'P1',
    positive_prompt: '1girl, adult woman, tall, silver hair',
    negative_prompt: 'low quality',
    characters: [{ name: '阿澄', tag: 'adult woman, tall' }],
    customMetadata: { keep: true },
  }],
  changes: [
    { name: '阿澄', field: 'appearance', value: 'adult woman, tall, silver hair' },
    { name: '阿澄', field: 'clothing', value: 'blue coat' },
  ],
  extra: 'preserve me',
});
const correctedStoryboard = JSON.stringify({
  images: [{
    position: 'P1',
    positive_prompt: '1girl, teenage girl, petite, silver hair',
    negative_prompt: 'changed negative',
    characters: [{ name: '阿澄', tag: 'teenage girl, petite' }],
    customMetadata: { keep: false },
  }],
  changes: [
    { name: '阿澄', field: 'appearance', value: 'teenage girl, petite, silver hair' },
    { name: '阿澄', field: 'clothing', value: 'blue coat' },
  ],
  extra: 'must not overwrite original',
});
const mergedStoryboard = mergeCharacterConsistencyCorrection(originalStoryboard, correctedStoryboard, true);
assert.ok(mergedStoryboard);
const merged = JSON.parse(mergedStoryboard!);
assert.equal(merged.images[0].positive_prompt, '1girl, teenage girl, petite, silver hair');
assert.equal(merged.images[0].negative_prompt, 'low quality');
assert.deepEqual(merged.images[0].customMetadata, { keep: true });
assert.equal(merged.extra, 'preserve me');
assert.deepEqual(merged.changes, [
  { name: '阿澄', field: 'appearance', value: 'teenage girl, petite, silver hair' },
  { name: '阿澄', field: 'clothing', value: 'blue coat' },
]);

const unsafeChanges = JSON.stringify({
  images: [{ position: 'P1', positive_prompt: '1girl, teenage girl, petite' }],
  changes: [
    { name: '阿澄', field: 'appearance', value: 'teenage girl, petite, silver hair' },
    { name: '阿澄', field: 'clothing', value: 'red dress' },
  ],
});
assert.equal(mergeCharacterConsistencyCorrection(originalStoryboard, unsafeChanges, true), null);


const changedFrameCount = JSON.stringify({ images: [{ positive_prompt: 'x' }, { positive_prompt: 'y' }], changes: [] });
assert.equal(mergeCharacterConsistencyCorrection(originalStoryboard, changedFrameCount, true), null);

const originalSingle = JSON.stringify({
  positive: '1girl, adult woman, tall',
  negative: 'bad anatomy',
  aspect: 'portrait',
  charCaptions: [{ name: '阿澄', caption: 'adult woman, tall' }],
  metadata: { untouched: true },
});
const correctedSingle = JSON.stringify({
  positive: '1girl, teenage girl, petite',
  negative: 'different negative',
  aspect: 'square',
  charCaptions: [{ name: '阿澄', caption: 'teenage girl, petite' }],
  metadata: { untouched: false },
});
const mergedSingle = mergeCharacterConsistencyCorrection(originalSingle, correctedSingle, false);
assert.ok(mergedSingle);
const single = JSON.parse(mergedSingle!);
assert.equal(single.positive, '1girl, teenage girl, petite');
assert.equal(single.negative, 'bad anatomy');
assert.equal(single.aspect, 'portrait');
assert.equal(single.charCaptions[0].caption, 'teenage girl, petite');
assert.deepEqual(single.metadata, { untouched: true });

const adultCard = {
  ...character,
  appearanceTags: 'adult woman, tall, silver hair',
  appearanceDescriptionZh: '成年女性，高挑身材，银色长发。',
};
const syncedAgeCorrection = parseTwinTailCharacterAppearanceUpdates(JSON.stringify({
  images: [{ characters: [{ name: '阿澄', tag: 'teenage girl, petite, silver hair' }] }],
  changes: [{ name: '阿澄', field: 'appearance', value: 'teenage girl, petite, silver hair' }],
}), [adultCard]);
assert.equal(syncedAgeCorrection[0]?.appearanceTags, 'teenage girl, petite, silver hair');

const auditMessages = buildCharacterConsistencyAuditMessages(reference.text, originalStoryboard);
assert.equal(auditMessages.length, 2);
assert.match(auditMessages[0].content, /不得为了通过审核改变年龄/);
console.log('Character consistency checks passed.');
