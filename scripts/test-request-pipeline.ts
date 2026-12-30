import assert from 'node:assert/strict';
import { extractProviderResponse } from '../src/lib/requestPipeline.ts';

const gemini = extractProviderResponse({
  candidates: [{ finishReason: 'STOP', content: { parts: [
    { text: '已完成。' },
    { functionCall: { id: 'gem-call-1', name: 'submit_story_output', args: { frames: [1] }, thoughtSignature: 'sig-x' } },
    { functionCall: { id: 'gem-call-2', name: 'fetch_latest_draft_input', args: { draft: true } } },
  ] } }],
});
assert.equal(gemini.outcome, 'tool-call');
assert.equal(gemini.rawFinishReason, 'STOP');
assert.equal(gemini.text, '已完成。');
assert.equal(gemini.toolCalls.length, 2);
assert.equal((gemini.toolCalls[0] as Record<string, unknown>).id, 'gem-call-1');
assert.equal((gemini.toolCalls[0] as Record<string, unknown>).thoughtSignature, 'sig-x');
assert.equal(((gemini.toolCalls[1] as any).function.arguments), '{"draft":true}');

const anthropic = extractProviderResponse({
  stop_reason: 'tool_use',
  content: [
    { type: 'text', text: '分镜数据如下。' },
    { type: 'tool_use', id: 'ant-tool-7', name: 'submit_story_output', input: { response: '{}' }, cache_control: { type: 'ephemeral' } },
  ],
});
assert.equal(anthropic.outcome, 'tool-call');
assert.equal(anthropic.rawFinishReason, 'tool_use');
assert.equal(anthropic.text, '分镜数据如下。');
assert.equal((anthropic.toolCalls[0] as Record<string, unknown>).id, 'ant-tool-7');
assert.deepEqual((anthropic.toolCalls[0] as Record<string, unknown>).cache_control, { type: 'ephemeral' });

const responses = extractProviderResponse({
  status: 'completed',
  output: [
    { type: 'message', content: [{ type: 'output_text', text: '完成。' }] },
    { type: 'function_call', id: 'fc-item-1', call_id: 'call-resp-1', name: 'submit_story_output', arguments: '{"ok":true}', status: 'completed' },
  ],
});
assert.equal(responses.outcome, 'tool-call');
assert.equal(responses.rawFinishReason, 'completed');
assert.equal(responses.text, '完成。');
assert.equal((responses.toolCalls[0] as Record<string, unknown>).call_id, 'call-resp-1');
assert.equal((responses.toolCalls[0] as Record<string, unknown>).id, 'call-resp-1');
assert.equal((responses.toolCalls[0] as Record<string, unknown>).status, 'completed');

console.log('Provider response round-trip metadata fixtures passed');
