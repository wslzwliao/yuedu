import assert from 'node:assert/strict';
import type { Chapter } from '../src/types';
import { hashChapterContent, buildChapterMemoryMessages, parseChapterMemoryResponse } from '../src/lib/chapterMemoryAI';

const chapter: Chapter = {
  id: 'chapter-1', bookId: 'book-1', index: 0, title: '初遇',
  paragraphs: ['她推开教室门。', '窗边的少女抬起头。'],
};
const changed = { ...chapter, paragraphs: ['她推开教室门。', '窗边的少女站起身。'] };
assert.notEqual(hashChapterContent(chapter), hashChapterContent(changed));
assert.equal(hashChapterContent(chapter), hashChapterContent({ ...chapter, paragraphs: [...chapter.paragraphs] }));

const messages = buildChapterMemoryMessages(chapter);
assert.equal(messages.length, 2);
assert.match(messages[0].content, /visualMoments/);
assert.match(messages[0].content, /fantasyElements/);
assert.match(messages[0].content, /幻术/);
assert.match(messages[1].content, /初遇/);
assert.ok(messages[1].content.includes('[段落 0]'));
assert.ok(messages[1].content.includes('[段落 1]'));

const parsed = parseChapterMemoryResponse(JSON.stringify({
  summary: '少女在教室与同伴初次相遇。',
  keyEvents: ['初次见面'],
  characters: [{ name: '小夏', state: '坐在窗边' }],
  scenes: [{ location: '教室', mood: '安静' }],
  fantasyElements: ['走廊中浮现蓝色幻境', '魔法阵在地面亮起'],
  visualMoments: [
    { paragraphIndex: 1, summary: '窗边少女抬头', reason: '人物表情清晰', sceneKey: 'classroom-window' },
    { paragraphIndex: 99, summary: 'invalid index' },
  ],
}), chapter);
assert.equal(parsed.status, 'ready');
assert.equal(parsed.characters.length, 1);
assert.equal(parsed.scenes.length, 1);
assert.deepEqual(parsed.fantasyElements, ['走廊中浮现蓝色幻境', '魔法阵在地面亮起']);
assert.equal(parsed.visualMoments.length, 1);
assert.equal(parsed.visualMoments[0].paragraphIndex, 1);
assert.equal(parsed.sourceContentHash, hashChapterContent(chapter));
const previousChapterMemory = {
  id: 'chapter-0', bookId: 'book-1', chapterId: 'chapter-0', chapterIndex: 0,
  chapterTitle: '前一章', version: 1 as const, status: 'ready' as const,
  summary: '前一章摘要', keyEvents: [], characters: [], scenes: [], visualMoments: [],
  illustrationHistory: [{ illustrationId: 'old-illustration', paragraphIndex: 0, summary: '前一章插图', createdAt: 1 }],
  updatedAt: 1,
};
const parsedWithPrevious = parseChapterMemoryResponse(JSON.stringify({
  summary: '新章节摘要', keyEvents: [], characters: [], scenes: [], visualMoments: [],
}), chapter, previousChapterMemory);
assert.equal(parsedWithPrevious.illustrationHistory.length, 0, 'previous chapter illustration history must not leak into this chapter');
assert.throws(() => parseChapterMemoryResponse('not json', chapter));
console.log('Chapter memory AI tests passed.');
