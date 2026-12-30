import assert from 'node:assert/strict';
import type { Book, Chapter, ChapterMemory, ImageEndpoint, ImageScheme } from '../src/types';
import { generateAutoChapterPayloadsWithMemory } from '../src/lib/autoIllustrator';

const book = {
  id: 'book-memory-test',
  conversionMode: 'none',
} as unknown as Book;
const chapter = {
  id: 'chapter-memory-test',
  bookId: book.id,
  index: 0,
  title: '测试章节',
  paragraphs: [
    '她推开教室的门，午后的阳光落在她的肩头。',
    '少女站在窗边，回过头来露出惊讶的神情。',
    '她轻轻拿起桌上的信封，眼神逐渐变得坚定。',
  ],
} as Chapter;
const scheme = {
  id: 'scheme',
  name: 'test',
  model: 'test-model',
  sampler: 'Euler',
  steps: 6,
  scale: 1,
  aspect: 'square',
  prefixPrompt: '',
  suffixPrompt: '',
  negativePrompt: '',
  noiseSchedule: 'native',
} as unknown as ImageScheme;
const endpoint = { id: 'endpoint', name: 'test endpoint' } as ImageEndpoint;
const memory: ChapterMemory = {
  id: chapter.id,
  bookId: book.id,
  chapterId: chapter.id,
  chapterIndex: 0,
  chapterTitle: chapter.title,
  version: 1,
  status: 'ready',
  summary: '少女在教室收到一封信。',
  keyEvents: [],
  characters: [],
  scenes: [],
  // The model's preferred visual order is deliberately not paragraph order.
  visualMoments: [
    { paragraphIndex: 2, summary: '少女拿起信封，神情坚定。' },
    { paragraphIndex: 0, summary: '少女推开教室门。' },
  ],
  illustrationHistory: [],
  updatedAt: Date.now(),
};

const base = {
  book,
  chapter,
  count: 1,
  excludedIndices: new Set<number>(),
  scheme,
  endpoint,
  characters: [],
  replaceRules: [],
  defaultPromptMode: 'tags' as const,
  maxSearchChars: 12000,
};

const ai = generateAutoChapterPayloadsWithMemory({
  ...base,
  mode: 'ai',
  memory,
});
assert.equal(ai.length, 1);
assert.equal(ai[0].paragraphIndex, 2, 'AI mode should use the chapter-memory visual selection');

const excluded = generateAutoChapterPayloadsWithMemory({
  ...base,
  mode: 'ai',
  memory,
  excludedIndices: new Set([2]),
});
assert.equal(excluded.length, 1);
assert.equal(excluded[0].paragraphIndex, 0, 'AI mode must skip excluded image/task paragraphs');

const noMemory = generateAutoChapterPayloadsWithMemory({
  ...base,
  mode: 'ai',
  memory: undefined,
});
assert.ok(Array.isArray(noMemory), 'missing memory should safely fall back to local visual selection');
const staleMemory = { ...memory, status: 'stale' as const };
const staleFallback = generateAutoChapterPayloadsWithMemory({
  ...base,
  mode: 'ai',
  memory: staleMemory,
});
assert.deepEqual(
  staleFallback.map((item) => item.paragraphIndex),
  noMemory.map((item) => item.paragraphIndex),
  'stale chapter memories must fall back to local visual selection'
);

console.log('Automatic selection tests passed.');
