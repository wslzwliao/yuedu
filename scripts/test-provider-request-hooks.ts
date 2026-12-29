import assert from 'node:assert/strict';
import {
  prepareProviderRequestBody,
  registerProviderRequestHook,
  type ProviderRequestContext,
} from '../src/lib/readerRequestAdapter.ts';

const context: ProviderRequestContext = {
  protocol: 'openai',
  model: 'fixture-model',
  targetUrl: 'https://example.invalid/v1/chat/completions',
  attempt: 1,
  taskKind: 'chapter-generation',
  stream: false,
  caller: 'yuedu-reader-proxy',
};

const original = {
  model: 'fixture-model',
  messages: [{ role: 'user', content: 'hello' }],
  temperature: 0.4,
  max_tokens: 1024,
  vendor_extension: { keep: true },
};

let observedContext: typeof context | undefined;
const stop = registerProviderRequestHook({
  beforeProviderRequest(body, receivedContext) {
    observedContext = receivedContext;
    return { ...body, temperature: 0.2, custom_extension: 'preserved' };
  },
});

try {
  const result = prepareProviderRequestBody(original, context);
  assert.equal(result.appliedHooks, 1);
  assert.equal(result.body.temperature, 0.2);
  assert.equal(result.body.model, original.model);
  assert.equal(result.body.vendor_extension, original.vendor_extension);
  assert.equal(result.body.custom_extension, 'preserved');
  assert.equal(original.temperature, 0.4);
  assert.equal(observedContext?.targetUrl, context.targetUrl);
  assert.equal(observedContext?.attempt, 1);
} finally {
  stop();
}

const stopThrowing = registerProviderRequestHook({
  beforeProviderRequest() {
    throw new Error('fixture hook failure');
  },
});
try {
  const result = prepareProviderRequestBody(original, context);
  assert.equal(result.appliedHooks, 0);
  assert.equal(result.body.model, original.model);
} finally {
  stopThrowing();
}

console.log('Provider request hook fixtures passed.');
