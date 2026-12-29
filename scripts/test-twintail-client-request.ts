import assert from 'node:assert/strict';
import { prepareTwinTailClientBody } from '../src/lib/twintailClientRequest';

const previousWindow = (globalThis as { window?: unknown }).window;
const messages = [{ role: 'user', content: 'chapter excerpt' }];
let capturedChat: Record<string, unknown>[] = [];
let capturedUrl = '';
let capturedBody: Record<string, unknown> = {};
const host = {
  mode: 'embedded' as const,
  storage: { getItem: () => null, setItem: () => undefined },
  getChatMessages: () => [{ role: 'user', mes: 'old context' }],
};
Object.defineProperty(globalThis, 'window', {
  configurable: true,
  value: {
    __TWINTAIL_EMBEDDED_HOST__: host,
    __twintailPlugin__: {
      prepareRequest(raw: string, url: string) {
        capturedUrl = url;
        capturedBody = JSON.parse(raw);
        capturedChat = host.getChatMessages();
        return {
          kind: 'prepared',
          body: JSON.stringify({ ...capturedBody, twinTailFixture: true }),
        };
      },
    },
  },
});

const originalGetter = host.getChatMessages;
const result = prepareTwinTailClientBody({
  protocol: 'openai',
  baseUrl: 'https://provider.example/v1',
  apiKey: 'test-key',
  model: 'test-model',
  messages,
  temperature: 0.4,
  maxTokens: 800,
  bookId: 'book-1',
  chapterId: 'chapter-1',
  chapterIndex: 2,
  presetId: 'preset-1',
});

assert.equal(result.endpoint, 'https://provider.example/v1/chat/completions');
assert.equal(result.body?.twinTailFixture, true);
assert.equal(capturedBody.model, 'test-model');
assert.equal(capturedUrl, result.endpoint);
assert.equal(capturedChat.at(-1)?.mes, 'chapter excerpt');
assert.equal(host.getChatMessages, originalGetter);

if (previousWindow === undefined) delete (globalThis as { window?: unknown }).window;
else Object.defineProperty(globalThis, 'window', { configurable: true, value: previousWindow });
console.log('TwinTail browser request fixtures passed');
