import assert from 'node:assert/strict';
import { classifyReaderRequest, interceptReaderRequest } from '../src/lib/requestInterceptor.ts';

const msg = (content: string) => [{ role: 'user', content }];
assert.equal(classifyReaderRequest({ messages: msg('请继续写章节正文') }), 'chapter-generation');
assert.equal(classifyReaderRequest({ messages: msg('请生成绘图提示词 positive_prompt') }), 'illustration-prompt');
assert.equal(classifyReaderRequest({ messages: msg('auto_rewrite_aux critic 独立审稿') }), 'prompt-review');
assert.equal(classifyReaderRequest({ messages: msg('auto_rewrite_aux compare 多版本盲审评析') }), 'prompt-comparison');
assert.equal(classifyReaderRequest({ messages: msg('auto_rewrite_aux prompt_opt 提示词优化') }), 'prompt-optimization');
assert.equal(classifyReaderRequest({ taskKind: 'prompt-review', messages: msg('普通文本') }), 'prompt-review');

const original = msg('继续写小说');
const intercepted = interceptReaderRequest({ messages: original });
assert.equal(intercepted.taskKind, 'chapter-generation');
assert.equal(intercepted.auxiliary, false);
assert.deepEqual(intercepted.messages, original);
assert.notEqual(intercepted.messages, original);
console.log('request interceptor tests passed');
