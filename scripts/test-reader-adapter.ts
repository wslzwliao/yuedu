import assert from 'node:assert/strict';
import {
  finalizeReaderResponse,
  prepareReaderRequest,
  registerReaderRequestHook,
} from '../src/lib/readerRequestAdapter';

const messages = [
  { role: 'user', content: '请根据角色档案提取角色' },
];
const first = prepareReaderRequest(messages, { protocol: 'openai', model: 'test-model', attempt: 0 });
assert.equal(first.taskKind, 'character-extraction');
assert.equal(first.messages.length, 1);
assert.notEqual(first.messages[0], messages[0]);

let beforeCalls = 0;
let afterCalls = 0;
const unregister = registerReaderRequestHook({
  beforeRequest(input, context) {
    beforeCalls += 1;
    assert.equal(context.taskKind, 'character-extraction');
    return [...input, { role: 'system', content: 'adapter marker' }];
  },
  afterResponse(content, context) {
    afterCalls += 1;
    assert.equal(context.protocol, 'openai');
    return content + '\n[adapter marker]';
  },
});
try {
  const prepared = prepareReaderRequest(messages, { protocol: 'openai', model: 'test-model', attempt: 0 });
  assert.equal(prepared.messages.length, 2);
  assert.equal(beforeCalls, 1);
  const output = finalizeReaderResponse('正文\n<tw-postscript>internal</tw-postscript>', {
    protocol: 'openai',
    model: 'test-model',
    taskKind: prepared.taskKind,
    attempt: 0,
    finishReason: 'stop',
  });
  assert.equal(output, '正文\n[adapter marker]');
  assert.equal(afterCalls, 1);
} finally {
  unregister();
}
// Recognize the structured illustration-prompt presets used by reader workflows.
assert.equal(
  prepareReaderRequest([
    { role: 'system', content: '[COMPANION ILLUSTRATION METADATA MODE] 你是严谨的剧情画面规划与生图提示词编写员' },
  ], { protocol: 'openai', model: 'test-model', attempt: 0 }).taskKind,
  'illustration-prompt',
);
assert.equal(
  prepareReaderRequest([
    { role: 'user', content: [
      { type: 'text', text: '请按 <images> 输出模板，并使用 regex: xxx 定位剧情原文' },
    ] },
  ], { protocol: 'openai', model: 'test-model', attempt: 0 }).taskKind,
  'illustration-prompt',
);
// Tool descriptions and arguments are also part of the task signal.
assert.equal(
  prepareReaderRequest([
    { role: 'assistant', content: '', tool_calls: [
      { id: 'call-1', type: 'function', function: {
        name: 'build_illustration_prompt',
        arguments: '{"positive_prompt":"danbooru tags","char_captions":[]}',
      } },
    ] },
  ], { protocol: 'openai', model: 'test-model', attempt: 0 }).taskKind,
  'illustration-prompt',
);
assert.equal(
  prepareReaderRequest([
    { role: 'user', content: '请继续写章节正文' },
  ], { protocol: 'openai', model: 'test-model', attempt: 0 }).taskKind,
  'chapter-generation',
);

console.log('reader request adapter tests passed');
