import assert from 'node:assert/strict';
import {
  applyConversion,
  stripCustomXmlTags,
} from '../src/lib/textEngine.ts';
import {
  detectInvalidPrompt,
  extractCharCaptionsFromRaw,
  isV4PlusModel,
  parseLlmPromptOutput,
  resolveDimensions,
} from '../src/lib/promptBuilder.ts';
import { parsePastedText } from '../src/lib/parsers.ts';
import type { ImageScheme } from '../src/types.ts'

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

console.log('核心模块测试（textEngine / promptBuilder / parsers）通过。');
