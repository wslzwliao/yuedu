import assert from 'node:assert/strict';
import { prepareTwinTailClientBody } from '../src/lib/twintailClientRequest';

const previousWindow = (globalThis as { window?: unknown }).window;
const host = {
  mode: 'embedded' as const,
  storage: { getItem: () => null, setItem: () => undefined },
  getChatMessages: () => [{ role: 'user', mes: 'old context' }],
  onDiagnostic: (event: Record<string, unknown>) => diagnostics.push(event),
};
let capturedChat: Record<string, unknown>[] = [];
let capturedUrl = '';
let capturedBody: Record<string, unknown> = {};
const diagnostics: Record<string, unknown>[] = [];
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
const messages = [{ role: 'user', content: 'chapter excerpt' }];
const cases = [
  {
    protocol: 'openai' as const,
    baseUrl: 'https://provider.example/v1',
    endpoint: 'https://provider.example/v1/chat/completions',
    expectedShape: 'messages',
  },
  {
    protocol: 'responses' as const,
    baseUrl: 'https://provider.example/v1',
    endpoint: 'https://provider.example/v1/responses',
    expectedShape: 'input',
  },
  {
    protocol: 'anthropic' as const,
    baseUrl: 'https://api.anthropic.com',
    endpoint: 'https://api.anthropic.com/v1/messages',
    expectedShape: 'messages',
  },
  {
    protocol: 'gemini' as const,
    baseUrl: 'https://generativelanguage.googleapis.com',
    endpoint: 'https://generativelanguage.googleapis.com/v1beta/models/test-model:generateContent',
    expectedShape: 'contents',
  },
];

try {
  for (const item of cases) {
    const result = prepareTwinTailClientBody({
      protocol: item.protocol,
      baseUrl: item.baseUrl,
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

    assert.equal(result.endpoint, item.endpoint, `${item.protocol} endpoint`);
    assert.equal(result.body?.twinTailFixture, true, `${item.protocol} prepared body`);
    assert.equal(capturedUrl, item.endpoint, `${item.protocol} prepareRequest URL`);
    assert.ok(item.expectedShape in capturedBody, `${item.protocol} provider body shape`);
    assert.equal(capturedChat.at(-1)?.mes, 'chapter excerpt');
    assert.equal(host.getChatMessages, originalGetter);
    assert.equal(diagnostics.at(-1)?.outcome, 'prepared');
    if (item.protocol !== 'gemini') assert.equal(capturedBody.model, 'test-model');
  }
  console.log('TwinTail browser request protocol fixtures passed');
} finally {
  if (previousWindow === undefined) delete (globalThis as { window?: unknown }).window;
  else Object.defineProperty(globalThis, 'window', { configurable: true, value: previousWindow });
}
