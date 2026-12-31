import assert from 'node:assert/strict';
import type { Book, Chapter, ChapterMemory, ImageEndpoint, ImageScheme } from '../src/types';
import { filterAutoPayloadsByMinGap, generateAutoChapterPayloadsWithMemory, generateAutoParagraphPayloadWithMemory } from '../src/lib/autoIllustrator';
import { pickBestFemaleScene, scoreFemaleSceneParagraph } from '../src/lib/directRawPrompt';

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

const clusteredMemory: ChapterMemory = {
  ...memory,
  visualMoments: [
    { paragraphIndex: 2, summary: '连续精彩情节后段' },
    { paragraphIndex: 1, summary: '连续精彩情节中段' },
    { paragraphIndex: 0, summary: '较早的候选画面' },
  ],
};
const clustered = generateAutoChapterPayloadsWithMemory({
  ...base,
  count: 2,
  mode: 'ai',
  memory: clusteredMemory,
});
assert.deepEqual(clustered.map((item) => item.paragraphIndex), [1, 2],
  'AI chapter selection should keep adjacent high-ranked visual moments instead of evenly spreading picks');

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

const pageChapter = {
  ...chapter,
  paragraphs: [
    '章节开头背景。'.repeat(100),
    '翻页窗口内的少女站在窗边，回头看向门口。'.repeat(60),
    '翻页窗口更后面的少女拿起信封，神情坚定。'.repeat(40),
  ],
} as Chapter;
const pageMemory: ChapterMemory = {
  ...memory,
  chapterId: pageChapter.id,
  chapterTitle: pageChapter.title,
  visualMoments: [
    { paragraphIndex: 2, summary: '更后面的画面' },
    { paragraphIndex: 1, summary: '当前翻页窗口画面' },
  ],
};
const pageSelection = generateAutoParagraphPayloadWithMemory({
  mode: 'ai',
  memory: pageMemory,
  book,
  chapter: pageChapter,
  paragraphIndex: 1,
  windowIndices: [1, 2],
  scheme,
  endpoint,
  characters: [],
  defaultPromptMode: 'tags',
  maxSearchChars: 1000,
});
assert.ok(pageSelection, 'page-turn AI selection should use the active page window, not chapter start');
assert.equal(pageSelection?.paragraphIndex, 1, 'page-turn selection must respect its smaller local character budget and return one image');

const inferredFallback = pickBestFemaleScene({
  candidates: [
    { index: 0, text: '她站在窗边，望着远处的灯火，思索接下来该如何行动。' },
    { index: 1, text: '她收起信件，转身走向院门，神情逐渐坚定。' },
  ],
  allParagraphs: [
    '她站在窗边，望着远处的灯火，思索接下来该如何行动。',
    '她收起信件，转身走向院门，神情逐渐坚定。',
  ],
  characters: [],
  bookId: book.id,
  conversionMode: 'none',
  fallbackToLatestFemaleScene: true,
  lexicon: {
    version: 6,
    activeProfile: 'sfw',
    minScore: 999,
    profileMinScores: { sfw: 999, nsfw: 999 },
    stripDialogueInPrompt: true,
    enableTagHints: true,
    whitelistTerms: [],
    groups: [],
  },
});
assert.equal(inferredFallback?.index, 1, 'AI fallback should choose the most recent female character mention');
assert.equal(inferredFallback?.requiresContextualInference, true, 'AI fallback should request plot-based action inference');

const strictLexicon = { version: 6 as const, activeProfile: 'sfw' as const, minScore: 0, profileMinScores: { sfw: 0, nsfw: 0 }, stripDialogueInPrompt: true, enableTagHints: true, whitelistTerms: [], groups: [] };
assert.equal(scoreFemaleSceneParagraph('他走进大厅，抬起头观察四周，随后与同伴讨论接下来的行动。', [], [], strictLexicon).eligible, true,
  'gender preference must not hard-reject a visually useful passage');
assert.equal(scoreFemaleSceneParagraph('他走在队伍最前面，连续发出命令。她跟在后面，安静地看着他的背影。', [], [], strictLexicon).eligible, true,
  'male-led scenes remain eligible; audience is a preference rather than a hard gate');

const spaced = filterAutoPayloadsByMinGap(
  [{ paragraphIndex: 2 }, { paragraphIndex: 8 }, { paragraphIndex: 14 }, { paragraphIndex: 20 }],
  new Set([8]), 5
);
assert.deepEqual(spaced.map((item) => item.paragraphIndex), [2, 14, 20],
  'minimum paragraph gap must exclude candidates too close to existing images and each other');
const disabledGap = filterAutoPayloadsByMinGap(
  [{ paragraphIndex: 2 }, { paragraphIndex: 3 }], new Set([2]), 0
);
assert.deepEqual(disabledGap.map((item) => item.paragraphIndex), [2, 3],
  'zero gap must preserve legacy behavior');

console.log('Automatic selection tests passed.');
