import assert from 'node:assert/strict';
import { extractProviderResponse, sanitizeProviderToolCalls } from '../src/lib/requestPipeline.ts';
import { anthropicMessagesFromPipeline, buildProviderRequest, responsesInputFromMessages } from '../src/lib/providerProtocols.ts';

const gemini = extractProviderResponse({
  candidates: [{ finishReason: 'STOP', content: { parts: [
    { text: '已完成。' },
    { functionCall: { id: 'gem-call-1', name: 'submit_story_output', args: { frames: [1] } }, thoughtSignature: 'sig-x' },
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
assert.equal((gemini.toolCalls[0] as Record<string, unknown>).thoughtSignature, 'sig-x');

const multiToolMessages = [
  { role: 'assistant', content: '', tool_calls: [
    { id: 'gem-call-1', thoughtSignature: 'sig-x', cache_control: { type: 'ephemeral' }, function: { name: 'lookup_a', arguments: '{"q":"a"}' } },
    { id: 'gem-call-2', function: { name: 'lookup_b', arguments: '{"q":"b"}' } },
  ] },
  { role: 'tool', name: 'lookup_a', tool_call_id: 'gem-call-1', content: '{"value":"A"}' },
  { role: 'tool', name: 'lookup_b', tool_call_id: 'gem-call-2', content: '{"value":"B"}' },
] as any;
const geminiRoundTrip = buildProviderRequest({
  protocol: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com', apiKey: 'test',
  model: 'gemini-test', messages: multiToolMessages, temperature: 0.2, maxTokens: 2048,
}).body;
const geminiContents = geminiRoundTrip.contents as Array<Record<string, any>>;
assert.equal(geminiContents.length, 2, 'Gemini tool results are grouped into one user turn');
assert.equal(geminiContents[1].parts.length, 2, 'Gemini preserves multiple function responses in one turn');
assert.equal(geminiContents[1].parts[0].functionResponse.name, 'lookup_a');
assert.equal(geminiContents[1].parts[1].functionResponse.name, 'lookup_b');
assert.equal(geminiContents[0].parts[0].thoughtSignature, 'sig-x', 'Gemini thoughtSignature is restored at the native Part level');

const responseInput = responsesInputFromMessages(multiToolMessages);
assert.deepEqual(responseInput.slice(2).map(item => item.call_id), ['gem-call-1', 'gem-call-2'], 'Responses function_call_output IDs match their originating calls');
assert.deepEqual(responseInput.slice(2).map(item => item.type), ['function_call_output', 'function_call_output']);

const anthropicRoundTrip = anthropicMessagesFromPipeline(multiToolMessages);
assert.deepEqual((anthropicRoundTrip[1].content as any[]).map(item => item.tool_use_id), ['gem-call-1', 'gem-call-2'], 'Anthropic groups multiple tool results and preserves each originating call ID');
assert.deepEqual((anthropicRoundTrip[0].content as any[])[0].cache_control, { type: 'ephemeral' }, 'Anthropic tool-use cache metadata survives the round trip');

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

const sanitizedCalls = sanitizeProviderToolCalls([
  {
    id: 'gemini-call-1',
    type: 'function',
    thoughtSignature: 'gemini-signature',
    extra_content: { google: { thought_signature: 'google-signature', ignored: 'not forwarded' } },
    provider: 'gemini',
    function: { name: 'lookup', arguments: '{"q":"test"}' },
  },
  {
    id: 'anthropic-call-1',
    cache_control: { type: 'ephemeral', ignored: true },
    provider: 'anthropic',
    function: { name: 'lookup', arguments: '{}' },
  },
]);
assert.equal((sanitizedCalls[0] as any).thoughtSignature, 'gemini-signature', 'Gemini thought signature survives server request sanitation');
assert.deepEqual((sanitizedCalls[0] as any).extra_content, { google: { thought_signature: 'google-signature' } });
assert.deepEqual((sanitizedCalls[1] as any).cache_control, { type: 'ephemeral' }, 'Anthropic cache metadata survives server request sanitation');
assert.equal((sanitizedCalls[0] as any).extra_content.google.ignored, undefined, 'Unknown provider metadata is not forwarded');
