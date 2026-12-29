import assert from 'node:assert/strict';
import {
  applyConversion,
  applyOutputReplaceRules,
  applyReplaceRules,
  stripCustomXmlTags,
  transformNovelText,
} from '../src/lib/textEngine.ts';
import {
  detectInvalidPrompt,
  extractCharCaptionsFromRaw,
  isV4PlusModel,
  parseLlmPromptOutput,
  resolveDimensions,
} from '../src/lib/promptBuilder.ts';
import { parsePastedText } from '../src/lib/parsers.ts';
import type { ImageScheme, ReplaceRule } from '../src/types.ts';

// --- textEngine tests ---
assert.equal(applyConversion('閱讀與繪圖', 't2s'), '阅读与绘图');
assert.equal(applyConversion('阅读与绘图', 's2t'), '閱讀與繪圖');
assert.equal(applyConversion('原文不变', 'none'), '原文不变');

const rules: ReplaceRule[] = [
  {
    id: 'r1',
    name: '删除广告',
    pattern: '【广告】',
    replacement: '',
    isRegex: false,
    enabled: true,
    applyToReader: true,
    applyToPrompt: true,
  },
  {
    id: 'r2',
    name: '移除输出标签',
    pattern: 'bad_tag',
    replacement: '',
    isRegex: false,
    enabled: true,
    applyToReader: false,
    applyToPrompt: false,
    applyToOutput: true,
  },
  {
    id: 'r3',
    name: '正则替换',
    pattern: '/\\d+元/g',
    replacement: '金额',
    isRegex: true,
    enabled: true,
    applyToReader: true,
    applyToPrompt: false,
  },
];

assert.equal(applyReplaceRules('正文【广告】花费100元', rules, 'book-1', 'reader'), '正文花费金额');
assert.equal(applyOutputReplaceRules('1girl, bad_tag, smile', rules, 'book-1'), '1girl, smile');
assert.equal(transformNovelText('繁體【广告】', rules, 't2s', 'book-1', true), '繁体');

// Single-pass guarantee: replacement output must NOT trigger subsequent rules
const singlePassRules: ReplaceRule[] = [
  { id: 'sp1', name: 'A转B', pattern: '旧词A', replacement: '新词B', isRegex: false, enabled: true, applyToReader: true, applyToPrompt: true },
  { id: 'sp2', name: 'B转C', pattern: '新词B', replacement: '异常C', isRegex: false, enabled: true, applyToReader: true, applyToPrompt: true },
  { id: 'sp3', name: '短词', pattern: '青衣', replacement: '蓝衣', isRegex: false, enabled: true, applyToReader: true, applyToPrompt: true },
  { id: 'sp4', name: '长词', pattern: '青衣女侠', replacement: '玄青女侠', isRegex: false, enabled: true, applyToReader: true, applyToPrompt: true },
  { id: 'sp5', name: '捕获组', pattern: '/(\\d+)两银子/g', replacement: '$1两', isRegex: true, enabled: true, applyToReader: true, applyToPrompt: true },
];
assert.equal(
  applyReplaceRules('旧词A与新词B，青衣女侠花10两银子。', singlePassRules, 'book-1', 'reader'),
  '新词B与异常C，玄青女侠花10两。'
);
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
