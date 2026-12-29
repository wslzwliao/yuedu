import assert from 'node:assert/strict';
import {
  prepareProviderRequestBody,
} from '../src/lib/readerRequestAdapter';
import { registerTwinTailProviderHook } from '../src/lib/twintailProviderHook';
import {
  getTwinTailApi,
  installTwinTailEmbeddedHost,
} from '../src/lib/twintailEmbeddedHost';

const memory = new Map<string, string>();
const host = {
  mode: 'embedded' as const,
  storage: {
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => { memory.set(key, value); },
  },
  getChatMessages: () => [{ role: 'user', content: 'chapter text' }],
};
Object.defineProperty(globalThis, 'window', {
  configurable: true,
  value: {},
});
const restoreHost = installTwinTailEmbeddedHost(host);
let seenRaw = '';
let seenUrl = '';
let seenMeta: Record<string, unknown> | null = null;
let lastResult: Record<string, unknown> | null = null;
(window as unknown as { __twintailPlugin__: unknown }).__twintailPlugin__ = {
  prepareRequest(raw: string, url = '', meta: Record<string, unknown> | null = null) {
    seenRaw = raw;
    seenUrl = url;
    seenMeta = meta;
    return lastResult;
  },
};
assert.equal(typeof getTwinTailApi().prepareRequest, 'function');

const unregister = registerTwinTailProviderHook({
  getChatMessages: () => [{ role: 'user', content: 'current chapter' }],
  onResult: (result) => { lastResult = result; },
});

const context = {
  protocol: 'openai-chat',
  model: 'test-model',
  targetUrl: 'https://provider.invalid/v1/chat/completions',
  attempt: 1,
  taskKind: 'chapter-generation' as const,
  stream: false,
  caller: 'reader',
  requestMeta: { traceId: 'fixture' },
};
const input = { model: 'test-model', messages: [{ role: 'user', content: 'original' }] };

lastResult = { kind: 'prepared', body: JSON.stringify({ model: 'test-model', messages: [{ role: 'user', content: 'prepared' }] }) };
const prepared = prepareProviderRequestBody(input, context);
assert.equal((prepared.body.messages as Array<{ content: string }>)[0].content, 'prepared');
assert.equal(seenUrl, context.targetUrl);
assert.equal(JSON.parse(seenRaw).model, 'test-model');
assert.equal((seenMeta?.yuedu as Record<string, unknown>).taskKind, 'chapter-generation');

lastResult = { kind: 'bypass', reason: 'dry-run-request' };
const bypass = prepareProviderRequestBody(input, context);
assert.deepEqual(bypass.body, input);

lastResult = { kind: 'lrl-skip' };
const skipped = prepareProviderRequestBody(input, context);
assert.deepEqual(skipped.body, input);

lastResult = { kind: 'prepared', body: '{invalid' };
const invalid = prepareProviderRequestBody(input, context);
assert.deepEqual(invalid.body, input);

unregister();
restoreHost();
console.log('TwinTail provider hook fixtures passed');
