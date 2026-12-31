import assert from 'node:assert/strict';
import type { Chapter, ChapterMemory } from '../src/types';
import {
  appendChapterIllustrationMemory,
  buildChapterMemoryFromIllustrationSelections,
  createEmptyChapterMemory,
  normalizeChapterMemory,
  removeChapterIllustrationMemory,
} from '../src/lib/chapterMemory';

const chapter: Chapter = {
  id: 'chapter-1',
  bookId: 'book-1',
  index: 2,
  title: '夜晚的约定',
  paragraphs: [],
};
const character = {
  id: 'char-1', name: '小夏', aliases: [], appearanceTags: '',
};
const derived = buildChapterMemoryFromIllustrationSelections(
  { ...chapter, paragraphs: ['开场。', '小夏站在窗边，望向远处。'] },
  [{ paragraphIndex: 1, rawSelection: '小夏站在窗边，望向远处。', characterIds: ['char-1'] }],
  [character]
);
assert.equal(derived.status, 'ready', 'chapter illustration selection should create a ready local memory');
assert.equal(derived.visualMoments[0].paragraphIndex, 1);
assert.equal(derived.characters[0].name, '小夏');
assert.match(derived.summary, /小夏站在窗边/);
const fantasyDerived = buildChapterMemoryFromIllustrationSelections(
  { ...chapter, paragraphs: ['夜色降临。', '小夏施展幻术，蓝色魔法阵在空中展开，召唤出一条银龙。'] },
  [{ paragraphIndex: 1, rawSelection: '小夏施展幻术，蓝色魔法阵在空中展开，召唤出一条银龙。', characterIds: ['char-1'] }],
  [character]
);
assert.ok(fantasyDerived.fantasyElements?.some((item) => item.includes('幻术')));
assert.ok(fantasyDerived.fantasyElements?.some((item) => item.includes('银龙')));
assert.ok(derived.sourceContentHash, 'derived memory should carry a source fingerprint');

const empty = createEmptyChapterMemory(chapter);
const first = appendChapterIllustrationMemory(empty, chapter, {
  id: 'ill-1', paragraphIndex: 4, summary: '  她站在窗边，望向远处。  ', createdAt: 100,
});
assert.equal(first.status, 'empty', 'recording an image must not mark an unanalyzed chapter ready');
assert.equal(first.illustrationHistory.length, 1);
assert.equal(first.illustrationHistory[0].summary, '她站在窗边，望向远处。');

const ready: ChapterMemory = {
  ...empty,
  illustrationHistory: first.illustrationHistory,
  status: 'ready',
  summary: '本章摘要',
  visualMoments: [{ paragraphIndex: 4, summary: '窗边回望', sceneKey: 'window' }],
  sourceContentHash: 'hash',
};
const second = appendChapterIllustrationMemory(ready, chapter, {
  id: 'ill-2', paragraphIndex: 4, summary: '她回头微笑。', sceneKey: 'window', createdAt: 200,
});
assert.equal(second.status, 'ready');
assert.equal(second.summary, '本章摘要');
assert.equal(second.visualMoments.length, 1);
assert.equal(second.illustrationHistory.length, 2);

const afterDelete = removeChapterIllustrationMemory(second, ['ill-1']);
assert.deepEqual(afterDelete.illustrationHistory.map((item) => item.illustrationId), ['ill-2']);
assert.equal(afterDelete.summary, second.summary, 'deleting a gallery image must preserve narrative memory');
const deleteUnknown = removeChapterIllustrationMemory(afterDelete, ['not-present']);
assert.equal(deleteUnknown, afterDelete, 'deleting an unknown image must be a no-op');

// Re-recording the same illustration is idempotent.
const duplicate = appendChapterIllustrationMemory(second, chapter, {
  id: 'ill-2', paragraphIndex: 4, summary: '更新后的插图描述', createdAt: 300,
});
assert.equal(duplicate.illustrationHistory.length, 2);
assert.equal(duplicate.illustrationHistory[1].summary, '更新后的插图描述');

// Stale memories remain stale and therefore cannot become eligible for AI selection.
const stale = appendChapterIllustrationMemory({ ...ready, status: 'stale' }, chapter, {
  id: 'ill-3', paragraphIndex: 1, summary: '过期章节中的已保存插图', createdAt: 400,
});
assert.equal(stale.status, 'stale');

// Persisted history is bounded and normalized.
let bounded = empty;
for (let index = 0; index < 45; index += 1) {
  bounded = appendChapterIllustrationMemory(bounded, chapter, {
    id: `ill-${index}`, paragraphIndex: index, summary: '插图记录 ' + index, createdAt: index,
  });
}
assert.equal(bounded.illustrationHistory.length, 40);
assert.equal(bounded.illustrationHistory[0].illustrationId, 'ill-5');
assert.equal(normalizeChapterMemory(bounded)?.illustrationHistory.length, 40);

console.log('Chapter illustration history tests passed.');
