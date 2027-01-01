import assert from 'node:assert/strict';
import { prepareTwinTailClientBody, processTwinTailResponse } from '../src/lib/twintailClientRequest';
import { classifyTwinTailBaiBaiTask, extractTwinTailStoryboardToolOutput, isTwinTailBaiBaiImageRequest, parseTwinTailStoryboardOutput, twinTailIllustrationRequestHook } from '../src/lib/twintailIllustrationAdapter';
import { extractProviderResponse } from '../src/lib/requestPipeline';
import { anthropicMessagesFromPipeline } from '../src/lib/providerProtocols';
import { parseLlmPromptOutput } from '../src/lib/promptBuilder';

const previousWindow = (globalThis as { window?: unknown }).window;
const runtimeSettings: Record<string, unknown> = { externalPluginEnabled: true };
let prepareRequestCalls = 0;
let modelProfileOverride = 'auto';
let nextPrepareKind: 'prepared' | 'passthrough-clean' | 'bypass' | 'lrl-skip' = 'prepared';
let decoderOptions: Record<string, unknown> = {};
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
    localStorage: {
      getItem(key: string) { return key === 'yuedu:twintail:modelProfileOverride' ? modelProfileOverride : null; },
      setItem(key: string, value: string) { if (key === 'yuedu:twintail:modelProfileOverride') modelProfileOverride = value; },
    },
    __twintailPlugin__: {
      getSettings() { return { ...runtimeSettings }; },
      _internals: {
        StreamingUnmasker: class {
          private enabled: boolean;
          constructor(enabled = true, options?: Record<string, unknown>) {
            this.enabled = enabled;
            decoderOptions = options || {};
          }
          feed(value: string) {
            return this.enabled ? value.replace('MASKED_TOKEN', 'decoded-token') : value;
          }
          flush() {
            return this.enabled ? '[decoder-tail]' : '';
          }
        },
      },
      setExternalPluginEnabled(enabled: boolean) { runtimeSettings.externalPluginEnabled = enabled; },
      prepareRequest(raw: string, url: string) {
        prepareRequestCalls += 1;
        capturedUrl = url;
        capturedBody = JSON.parse(raw);
        capturedChat = host.getChatMessages();
        const preparedBody: Record<string, unknown> = { ...capturedBody, twinTailFixture: true };
        // Model the audited TwinTail Gemini 4 policy: remove conflicting native
        // thinking/temperature fields while retaining the OpenAI-compatible envelope.
        if (preparedBody.model === 'gemini-4-hydrogen') {
          delete preparedBody.reasoning_effort;
          delete preparedBody.temperature;
          // Match TwinTail v5.6.31: the 65536 floor applies to story-tier
          // requests, while BaiBai-Image plugin tiers retain their supplied cap.
          if (classifyTwinTailBaiBaiTask((preparedBody.messages || []) as Array<{ role: string; content: unknown }>) !== 'baibai_image_tag') {
            preparedBody.max_tokens = 65536;
          }
        }
        if (['anthropic-tool-restore-fixture', 'responses-tool-restore-fixture', 'responses-bridge-fixture', 'gemini-tool-restore-fixture'].includes(String(preparedBody.model))) {
          // Simulate the plugin dropping the carrier definition for each native protocol.
          preparedBody.tools = [];
        }
        if (preparedBody.model === 'responses-bridge-fixture' && Array.isArray(preparedBody.messages)) {
          const bridgeMessages = preparedBody.messages as Array<Record<string, unknown>>;
          const last = bridgeMessages.at(-1);
          if (last && typeof last.content === 'string') last.content += ' [TwinTail transformed]';
        }
        if (preparedBody.model === 'anthropic-system-bridge-fixture' && Array.isArray(preparedBody.messages)) {
          const bridge = (preparedBody.messages as Array<Record<string, unknown>>)
            .find((message) => message.name === '__yuedu_twintail_system_bridge__');
          if (bridge && typeof bridge.content === 'string') bridge.content += ' [TwinTail transformed]';
        }
        if (preparedBody.model === 'responses-mixed-tools-fixture' || capturedUrl.includes('gemini-mixed-tools-fixture')) {
          preparedBody.tools = [{
            type: 'function',
            function: {
              name: 'twintail_helper',
              description: 'TwinTail helper tool',
              parameters: { type: 'object', properties: { value: { type: 'string' } } },
            },
          }];
        }
        if (nextPrepareKind === 'bypass' || nextPrepareKind === 'lrl-skip') {
          const kind = nextPrepareKind;
          nextPrepareKind = 'prepared';
          return { kind, reason: 'fixture-explicit-bypass' };
        }
        const kind = nextPrepareKind;
        nextPrepareKind = 'prepared';
        if (kind === 'passthrough-clean') {
          preparedBody.fixtureCleaned = true;
          return {
            kind,
            body: JSON.stringify(preparedBody),
            changed: true,
            reason: 'fixture-cleaned-payload',
          };
        }
        return {
          kind,
          body: JSON.stringify(preparedBody),
          ...(preparedBody.model === 'response-unmask-fixture'
            ? { npcMemoCtx: { sessionId: 'fixture-book' }, summary: { outputArmor: true } }
            : {}),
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
    expectedShape: 'messages',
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


const tierCases = [
  {
    tier: 'baibai_image_tag',
    messages: [{ role: 'system', content: '[COMPANION ILLUSTRATION METADATA MODE v1]' }],
  },
  {
    tier: 'baibai_image_tag',
    messages: [{ role: 'system', content: '你是严谨的剧情画面规划与生图提示词编写员。' }],
  },
  {
    tier: 'baibai_image_tag',
    messages: [{ role: 'user', content: '<readonly_story_source>\n【角色固定外貌库】\n--- 目标正文｜本轮选段\n</readonly_story_source>\n输出配套的视觉分镜与生图 JSON' }],
  },
  {
    tier: 'baibai_image_tag',
    messages: [
      { role: 'system', content: '[COMPANION ILLUSTRATION METADATA MODE]' },
      { role: 'user', content: '<readonly_story_source>\n--- 目标正文｜本轮选段' },
    ],
  },
  {
    tier: 'baibai_image_char',
    messages: [
      { role: 'system', content: '你是外貌 tag 转换器。把给出的角色中文外貌描述拆成固定字段的 danbooru 短 tag。' },
      { role: 'user', content: '- 小雪：银色长发，红色眼睛' },
    ],
  },
  {
    tier: 'baibai_image_workflow',
    messages: [
      { role: 'system', content: '你是 ComfyUI API 格式工作流的动态参数定位器。' },
      { role: 'user', content: '请定位以下 ComfyUI API 工作流的动态输入。' },
    ],
  },
  {
    tier: null,
    messages: [{ role: 'user', content: '请总结这段普通小说正文。' }],
  },
  {
    tier: null,
    messages: [{ role: 'user', content: '正文提到 positive_prompt 和 char_captions 字段，请解释字段含义。' }],
  },
] as const;
const tagHookMessages = [{ role: 'system', content: '你是严谨的剧情画面规划与生图提示词编写员。' }];
const tagHookResult = twinTailIllustrationRequestHook.beforeRequest!(
  tagHookMessages as unknown as import('../src/lib/requestPipeline').PipelineMessage[],
  { protocol: 'openai', model: 'gemini-4-hydrogen', taskKind: 'illustration-prompt', attempt: 0 },
);
assert.notEqual(tagHookResult, tagHookMessages, 'Tag request receives illustration compatibility guidance');
assert.ok(String(tagHookResult[0]?.content).includes('[Yuedu × TwinTail illustration compatibility]'));

const charHookMessages = [{ role: 'system', content: '你是外貌 tag 转换器。把给出的角色中文外貌描述拆成固定字段的 danbooru 短 tag。' }];
const charHookResult = twinTailIllustrationRequestHook.beforeRequest!(
  charHookMessages as unknown as import('../src/lib/requestPipeline').PipelineMessage[],
  { protocol: 'openai', model: 'gemini-4-hydrogen', taskKind: 'character-extraction', attempt: 0 },
);
assert.equal(charHookResult, charHookMessages, 'Char task does not receive Tag-specific guidance');

const workflowHookMessages = [{ role: 'system', content: '你是 ComfyUI API 格式工作流的动态参数定位器。' }];
const workflowHookResult = twinTailIllustrationRequestHook.beforeRequest!(
  workflowHookMessages as unknown as import('../src/lib/requestPipeline').PipelineMessage[],
  { protocol: 'openai', model: 'gemini-4-hydrogen', taskKind: 'text-analysis', attempt: 0 },
);
assert.equal(workflowHookResult, workflowHookMessages, 'Workflow passthrough does not receive Tag-specific guidance');

const tagFixture = tierCases.find((item) => item.tier === 'baibai_image_tag');
assert.ok(tagFixture, 'Tag fixture exists');
const tagMessages = tagFixture.messages as unknown as import('../src/lib/requestPipeline').PipelineMessage[];
assert.equal(isTwinTailBaiBaiImageRequest(tagMessages, 'gemini-4-hydrogen'), true);
assert.equal(isTwinTailBaiBaiImageRequest(tagMessages, 'qwen-max'), true);
assert.equal(isTwinTailBaiBaiImageRequest(tagMessages, 'qwen-plus'), false);
assert.equal(isTwinTailBaiBaiImageRequest(tagMessages, 'text-embedding-3-large'), false);

for (const item of tierCases) {
  assert.equal(
    classifyTwinTailBaiBaiTask(item.messages as unknown as import('../src/lib/requestPipeline').PipelineMessage[]),
    item.tier,
    `TwinTail tier classification: ${item.tier ?? 'none'}`,
  );
  assert.equal(
    isTwinTailBaiBaiImageRequest(item.messages as unknown as import('../src/lib/requestPipeline').PipelineMessage[]),
    item.tier === 'baibai_image_tag',
    `storyboard tool transport eligibility: ${item.tier ?? 'none'}`,
  );
}

const storyboardPayload = JSON.stringify({
  images: [{
    position: 'P1',
    tag: 'night, ruined military tent, wide shot',
    negative: 'blurry',
    size: 'landscape',
    characters: [{ name: '小雪', tag: '1girl, long silver hair, red eyes, white dress' }],
    extensionField: { source: 'bai-bai-image' },
  }],
  changes: [{ name: '小雪', field: 'new', fields: { hair: 'long silver hair', eyes: 'red eyes' }, position: 'P1' }],
});
const parsedStoryboard = parseTwinTailStoryboardOutput(storyboardPayload, false);
assert.ok(parsedStoryboard, 'BaiBai images envelope parses');
assert.equal(parsedStoryboard.frames.length, 1);
assert.equal(parsedStoryboard.frames[0].positive, 'night, ruined military tent, wide shot');
assert.equal(parsedStoryboard.frames[0].raw.extensionField && typeof parsedStoryboard.frames[0].raw.extensionField, 'object');
assert.deepEqual(parsedStoryboard.changes, [{ name: '小雪', field: 'new', fields: { hair: 'long silver hair', eyes: 'red eyes' }, position: 'P1' }]);
const framePrompt = parseLlmPromptOutput(JSON.stringify(parsedStoryboard.frames[0].raw), undefined, false);
assert.equal(framePrompt.charCaptions?.[0]?.name, '小雪', 'NAI character prompt name survives frame mapping');
assert.equal(framePrompt.charCaptions?.[0]?.caption, '1girl, long silver hair, red eyes, white dress', 'NAI character prompt tags survive frame mapping');

const openAiToolCall = [{
  id: 'call-1',
  type: 'function',
  function: { name: 'submit_story_output', arguments: JSON.stringify({ response: storyboardPayload }) },
}];
assert.equal(extractTwinTailStoryboardToolOutput(openAiToolCall), storyboardPayload, 'OpenAI tool carrier unwraps complete storyboard JSON');

const geminiResponse = extractProviderResponse({
  candidates: [{
    finishReason: 'STOP',
    content: { parts: [{ functionCall: { name: 'submit_story_output', args: { response: storyboardPayload } } }] },
  }],
});
assert.equal(geminiResponse.outcome, 'tool-call', 'Gemini functionCall is normalized as a tool call');
assert.equal(extractTwinTailStoryboardToolOutput(geminiResponse.toolCalls), storyboardPayload, 'Gemini tool arguments preserve the storyboard response');

const responsesResponse = extractProviderResponse({
  output: [{
    type: 'function_call',
    name: 'submit_story_output',
    call_id: 'call-responses-1',
    arguments: JSON.stringify({ response: storyboardPayload }),
  }],
});
assert.equal(responsesResponse.outcome, 'tool-call', 'Responses function_call is normalized as a tool call');
assert.equal(extractTwinTailStoryboardToolOutput(responsesResponse.toolCalls), storyboardPayload, 'Responses tool arguments preserve the storyboard response');

const anthropicResponse = extractProviderResponse({
  content: [{ type: 'tool_use', id: 'toolu-1', name: 'submit_story_output', input: { response: storyboardPayload } }],
  stop_reason: 'tool_use',
});
assert.equal(anthropicResponse.outcome, 'tool-call', 'Anthropic tool_use is normalized as a tool call');
assert.equal(extractTwinTailStoryboardToolOutput(anthropicResponse.toolCalls), storyboardPayload, 'Anthropic tool input preserves the storyboard response');

try {
  runtimeSettings.externalPluginEnabled = false;
  const disabledHookResult = twinTailIllustrationRequestHook.beforeRequest!(
    tagHookMessages as unknown as import('../src/lib/requestPipeline').PipelineMessage[],
    { protocol: 'openai', model: 'gemini-4-hydrogen', taskKind: 'illustration-prompt', attempt: 0 },
  );
  assert.equal(disabledHookResult, tagHookMessages, 'master switch disables yuedu TwinTail compatibility injection');
  const callsBeforeDisabledRequest = prepareRequestCalls;
  const disabledRequest = prepareTwinTailClientBody({
    protocol: 'openai',
    baseUrl: 'https://provider.example/v1',
    apiKey: 'test-key',
    model: 'test-model',
    messages,
    temperature: 0.4,
    maxTokens: 800,
  });
  assert.ok(disabledRequest.body, 'provider request body remains available with TwinTail disabled');
  assert.equal(disabledRequest.body?.twinTailFixture, undefined, 'disabled master switch bypasses original prepareRequest');
  assert.equal(prepareRequestCalls, callsBeforeDisabledRequest, 'disabled master switch does not call TwinTail prepareRequest');
  assert.equal(diagnostics.at(-1)?.reason, 'external-plugin-disabled', 'disabled external-plugin switch is diagnosed');

  runtimeSettings.externalPluginEnabled = true;
  runtimeSettings.pluginEnabled = false;
  const callsBeforeCoreMasterDisabled = prepareRequestCalls;
  const coreMasterDisabledRequest = prepareTwinTailClientBody({
    protocol: 'openai',
    baseUrl: 'https://provider.example/v1',
    apiKey: 'test-key',
    model: 'test-model',
    messages,
    temperature: 0.4,
    maxTokens: 800,
  });
  assert.ok(coreMasterDisabledRequest.body, 'provider body remains available when TwinTail core master is disabled');
  assert.equal(prepareRequestCalls, callsBeforeCoreMasterDisabled, 'core master switch also bypasses original prepareRequest');
  runtimeSettings.pluginEnabled = true;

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

  // Manual profile selection changes only TwinTail's classifier view; the
  // real provider model ID is restored in the outbound request body.
  modelProfileOverride = '4h';
  const manuallyProfiled = prepareTwinTailClientBody({
    protocol: 'openai',
    baseUrl: 'https://openai-compatible.example/v1',
    apiKey: 'test-key',
    model: 'provider-alias-2026',
    messages,
    temperature: 0.25,
    maxTokens: 4096,
  }).body;
  assert.equal(capturedBody.model, 'gemini-4-hydrogen', 'manual profile alias is visible only to TwinTail classification');
  assert.equal(manuallyProfiled?.model, 'provider-alias-2026', 'actual provider model ID is restored after TwinTail processing');
  assert.equal(manuallyProfiled?.temperature, undefined, 'original Hydrogen policy still transforms request parameters');
  assert.equal(manuallyProfiled?.max_tokens, 65536, 'original Hydrogen policy remains active under manual selection');
  const manualProfileDiagnostic = diagnostics.at(-1);
  assert.equal(manualProfileDiagnostic?.providerModel, 'provider-alias-2026', 'diagnostic preserves the actual provider model ID');
  assert.equal(manualProfileDiagnostic?.classifierModel, 'gemini-4-hydrogen', 'diagnostic exposes the classifier-only model alias');
  assert.equal(manualProfileDiagnostic?.manualProfileOverride, '4h', 'diagnostic records the selected manual profile');
  assert.equal(manualProfileDiagnostic?.outputLimitBefore, 4096, 'diagnostic records the original output-token limit');
  assert.equal(manualProfileDiagnostic?.outputLimitAfter, 65536, 'diagnostic records TwinTail-adjusted output-token limit');
  assert.equal(manualProfileDiagnostic?.outputLimitChanged, true, 'diagnostic flags an output-token limit adjustment');
  assert.ok(String(manualProfileDiagnostic?.detail).includes('maxTokens=4096->65536'), 'diagnostic detail compares pre/post output limits');
  assert.ok(String(manualProfileDiagnostic?.detail).includes('providerModel=provider-alias-2026'));
  assert.ok(String(manualProfileDiagnostic?.detail).includes('manualProfileOverride=4h'));
  modelProfileOverride = 'auto';

  const openAiGeminiTagMessages = [
    { role: 'system', content: '[COMPANION ILLUSTRATION METADATA MODE v1]' },
    { role: 'user', content: '【目标正文】夜幕降临。' },
  ];
  const openAiGeminiBody = prepareTwinTailClientBody({
    protocol: 'openai',
    baseUrl: 'https://openai-compatible.example/v1',
    apiKey: 'test-key',
    model: 'gemini-4-hydrogen',
    messages: openAiGeminiTagMessages,
    temperature: 0.25,
    maxTokens: 4096,
    reasoningEffort: 'low',
    jsonMode: true,
    twinTailToolTransport: true,
  }).body;
  assert.ok(openAiGeminiBody, 'OpenAI-compatible Gemini body is prepared');
  assert.equal(openAiGeminiBody.model, 'gemini-4-hydrogen');
  assert.equal(capturedBody.temperature, 0.25, 'original provider temperature reaches TwinTail before transformation');
  assert.equal(capturedBody.reasoning_effort, 'low', 'original reasoning effort reaches TwinTail before transformation');
  assert.equal(openAiGeminiBody.temperature, undefined, 'Gemini 4 TwinTail policy removes unsupported temperature');
  assert.equal(openAiGeminiBody.max_tokens, 4096, 'BaiBai-Image plugin tier preserves its supplied output-token budget by default');
  assert.equal(openAiGeminiBody.reasoning_effort, undefined, 'TwinTail native-thinking policy is not undone by yuedu adapter');
  assert.equal(openAiGeminiBody.stream, false);
  assert.equal(openAiGeminiBody.response_format, undefined, 'JSON mode is disabled when function transport is active');
  assert.equal(openAiGeminiBody.tool_choice, 'auto');
  assert.ok(Array.isArray(openAiGeminiBody.tools));
  assert.ok((openAiGeminiBody.tools as Array<Record<string, unknown>>).some((tool) =>
    (tool.function as Record<string, unknown> | undefined)?.name === 'submit_story_output'
  ), 'TwinTail-prepared OpenAI-compatible Gemini body retains the storyboard carrier tool');

  const openAiGeminiBudgetBody = prepareTwinTailClientBody({
    protocol: 'openai',
    baseUrl: 'https://openai-compatible.example/v1',
    apiKey: 'test-key',
    model: 'gemini-4-hydrogen',
    messages: openAiGeminiTagMessages,
    temperature: 0.25,
    maxTokens: 4096,
    twinTailBaiBaiImageMaxTokens: 8192,
  }).body;
  assert.ok(openAiGeminiBudgetBody, 'BaiBai-Image budget override still prepares a provider request');
  assert.equal(capturedBody.max_tokens, 8192, 'configured BaiBai-Image budget is applied before TwinTail preparation');
  assert.equal(openAiGeminiBudgetBody.max_tokens, 8192, 'TwinTail plugin tier preserves the configured BaiBai-Image budget');
  assert.equal(diagnostics.at(-1)?.baiBaiImageOutputLimitConfigured, 8192, 'diagnostic records the configured BaiBai-Image output budget');
  assert.equal(diagnostics.at(-1)?.baiBaiImageOutputLimitApplied, 8192, 'diagnostic records the applied BaiBai-Image output budget');

  const qwenPlusStoryboardBody = prepareTwinTailClientBody({
    protocol: 'openai',
    baseUrl: 'https://openai-compatible.example/v1',
    apiKey: 'test-key',
    model: 'qwen-plus',
    messages: openAiGeminiTagMessages,
    temperature: 0.25,
    maxTokens: 4096,
    twinTailToolTransport: true,
    twinTailBaiBaiImageMaxTokens: 8192,
  }).body;
  assert.ok(qwenPlusStoryboardBody, 'Qwen Plus request still builds a provider body');
  assert.equal(qwenPlusStoryboardBody.tools, undefined, 'non-Max Qwen is not given the storyboard carrier tool');
  assert.equal(qwenPlusStoryboardBody.max_tokens, 4096, 'BaiBai-Image Gemini 4 budget does not affect non-Gemini models');

  const anthropicRestoredBody = prepareTwinTailClientBody({
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    apiKey: 'test-key',
    model: 'anthropic-tool-restore-fixture',
    messages: openAiGeminiTagMessages,
    temperature: 0.25,
    maxTokens: 4096,
    twinTailToolTransport: true,
  }).body;
  assert.ok(Array.isArray(anthropicRestoredBody?.tools), 'Anthropic storyboard tool is restored after TwinTail removes it');
  const restoredAnthropicTool = (anthropicRestoredBody?.tools as Array<Record<string, unknown>>)
    .find((tool) => tool.name === 'submit_story_output');
  assert.ok(restoredAnthropicTool, 'Anthropic restored tool is present');
  assert.equal(restoredAnthropicTool.type, undefined, 'Anthropic tool does not retain OpenAI type wrapper');
  assert.equal(restoredAnthropicTool.function, undefined, 'Anthropic tool does not retain OpenAI function wrapper');
  assert.ok(restoredAnthropicTool.input_schema && typeof restoredAnthropicTool.input_schema === 'object', 'Anthropic tool uses input_schema');

  const anthropicSystemBridgeBody = prepareTwinTailClientBody({
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    apiKey: 'test-key',
    model: 'anthropic-system-bridge-fixture',
    messages: openAiGeminiTagMessages,
    temperature: 0.25,
    maxTokens: 4096,
    twinTailToolTransport: true,
  }).body;
  assert.equal(capturedBody.system, undefined, 'Anthropic system prompt is moved into the temporary TwinTail message view');
  assert.equal((capturedBody.messages as Array<Record<string, unknown>>)[0]?.name, '__yuedu_twintail_system_bridge__', 'Anthropic bridge marks the temporary system message');
  assert.ok(typeof anthropicSystemBridgeBody?.system === 'string', 'Anthropic system prompt is restored');
  assert.ok((anthropicSystemBridgeBody?.system as string).startsWith('[COMPANION ILLUSTRATION METADATA MODE v1]'), 'Anthropic companion header remains in the restored system prompt');
  assert.ok((anthropicSystemBridgeBody?.system as string).includes('画面内容以本轮明确标记的目标正文为唯一来源'), 'reader compatibility instructions remain in the restored system prompt');
  assert.ok((anthropicSystemBridgeBody?.system as string).endsWith('[TwinTail transformed]'), 'TwinTail system transformations survive restoration');
  assert.ok(!(anthropicSystemBridgeBody?.messages as Array<Record<string, unknown>>).some((message) => message.name === '__yuedu_twintail_system_bridge__'), 'temporary Anthropic system message is removed before provider delivery');
  const restoredAnthropicMessages = anthropicSystemBridgeBody?.messages as Array<Record<string, unknown>>;
  assert.equal(restoredAnthropicMessages[0]?.role, 'user', 'Anthropic bridge restores only provider-supported conversation roles');
  assert.deepEqual(restoredAnthropicMessages[0]?.content, [{ type: 'text', text: '【目标正文】夜幕降临。' }], 'Anthropic bridge serializes transformed user text into native content blocks');
  const anthropicNativeMessages = anthropicMessagesFromPipeline([
    { role: 'user', content: [{ type: 'text', text: 'image input' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } }] },
    { role: 'assistant', content: '', tool_calls: [{ id: 'call-1', type: 'function', function: { name: 'submit_story_output', arguments: '{"ok":true}' } }] },
    { role: 'tool', name: 'submit_story_output', tool_call_id: 'call-1', content: 'tool result' },
  ]);
  assert.deepEqual((anthropicNativeMessages[0]?.content as Array<Record<string, unknown>>)[1], { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }, 'Anthropic image content is restored to native base64 blocks');
  assert.deepEqual((anthropicNativeMessages[1]?.content as Array<Record<string, unknown>>)[0], { type: 'tool_use', id: 'call-1', name: 'submit_story_output', input: { ok: true } }, 'Anthropic assistant tool calls are restored to tool_use blocks');
  assert.deepEqual((anthropicNativeMessages[2]?.content as Array<Record<string, unknown>>)[0], { type: 'tool_result', tool_use_id: 'call-1', content: 'tool result' }, 'Anthropic tool results are restored to tool_result blocks');

  const responsesRestoredBody = prepareTwinTailClientBody({
    protocol: 'responses',
    baseUrl: 'https://provider.example/v1',
    apiKey: 'test-key',
    model: 'responses-tool-restore-fixture',
    messages: openAiGeminiTagMessages,
    temperature: 0.25,
    maxTokens: 4096,
    twinTailToolTransport: true,
  }).body;
  const restoredResponsesTools = responsesRestoredBody?.tools as Array<Record<string, unknown>>;
  const restoredResponsesTool = restoredResponsesTools?.find((tool) => tool.name === 'submit_story_output');
  assert.ok(restoredResponsesTool, 'Responses carrier tool is restored after TwinTail removes it');
  assert.equal(restoredResponsesTool.type, 'function');
  assert.equal(restoredResponsesTool.function, undefined, 'Responses tool does not use Chat Completions function wrapper');
  assert.ok(restoredResponsesTool.parameters && typeof restoredResponsesTool.parameters === 'object', 'Responses tool uses parameters');

  const responsesBridgeBody = prepareTwinTailClientBody({
    protocol: 'responses',
    baseUrl: 'https://provider.example/v1',
    apiKey: 'test-key',
    model: 'responses-bridge-fixture',
    messages: openAiGeminiTagMessages,
    temperature: 0.25,
    maxTokens: 4096,
    twinTailToolTransport: true,
  }).body;
  assert.ok(Array.isArray(capturedBody.messages), 'Responses request exposes a temporary messages view to TwinTail');
  assert.equal(capturedBody.input, undefined, 'original Responses input is not duplicated during TwinTail token estimation');
  assert.equal(responsesBridgeBody?.messages, undefined, 'temporary TwinTail messages are removed from the outgoing Responses body');
  const bridgedResponsesInput = responsesBridgeBody?.input as Array<Record<string, unknown>>;
  assert.ok(Array.isArray(bridgedResponsesInput), 'transformed messages are serialized back to Responses input');
  assert.equal(bridgedResponsesInput.at(-1)?.content, '【目标正文】夜幕降临。 [TwinTail transformed]', 'TwinTail message edits survive the Responses round trip');
  const bridgedResponsesTools = responsesBridgeBody?.tools as Array<Record<string, unknown>>;
  assert.ok(bridgedResponsesTools.some((tool) => tool.name === 'submit_story_output'), 'Responses storyboard carrier survives the native protocol bridge');

  const responsesGeminiTokenBody = prepareTwinTailClientBody({
    protocol: 'responses',
    baseUrl: 'https://provider.example/v1',
    apiKey: 'test-key',
    model: 'gemini-4-hydrogen',
    messages: openAiGeminiTagMessages,
    temperature: 0.25,
    maxTokens: 4096,
    twinTailToolTransport: true,
  }).body;
  assert.equal(responsesGeminiTokenBody?.max_output_tokens, 4096, 'BaiBai-Image plugin tier preserves its supplied budget through the Responses bridge');
  assert.equal(responsesGeminiTokenBody?.max_tokens, undefined, 'OpenAI-only max_tokens is not leaked to Responses');

  const responsesMixedToolsBody = prepareTwinTailClientBody({
    protocol: 'responses',
    baseUrl: 'https://provider.example/v1',
    apiKey: 'test-key',
    model: 'responses-mixed-tools-fixture',
    messages: openAiGeminiTagMessages,
    temperature: 0.25,
    maxTokens: 4096,
    twinTailToolTransport: true,
  }).body;
  const responsesMixedTools = responsesMixedToolsBody?.tools as Array<Record<string, unknown>>;
  const responsesHelper = responsesMixedTools.find((tool) => tool.name === 'twintail_helper');
  assert.ok(responsesHelper, 'TwinTail helper tool is retained for Responses');
  assert.equal(responsesHelper.type, 'function');
  assert.equal(responsesHelper.function, undefined, 'Responses helper is normalized away from OpenAI wrapper');
  assert.ok(responsesMixedTools.some((tool) => tool.name === 'submit_story_output'), 'Responses carrier is merged with TwinTail helper tools');

  const geminiRestoredBody = prepareTwinTailClientBody({
    protocol: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com',
    apiKey: 'test-key',
    model: 'gemini-tool-restore-fixture',
    messages: openAiGeminiTagMessages,
    temperature: 0.25,
    maxTokens: 4096,
    twinTailToolTransport: true,
  }).body;
  assert.ok(Array.isArray(capturedBody.contents), 'Gemini native contents remain present while TwinTail classifies the request');
  assert.equal((capturedBody.generationConfig as Record<string, unknown>)?.maxOutputTokens, 4096, 'Gemini native generationConfig is present alongside the classifier marker');
  assert.equal((capturedBody.generationConfig as Record<string, unknown>)?.temperature, 0.25, 'Gemini native generation temperature is preserved before TwinTail processing');
  assert.deepEqual(capturedBody.messages, [{ role: 'system', content: '[COMPANION ILLUSTRATION METADATA MODE v1]' }], 'Gemini native bridge supplies only a classifier marker');
  assert.equal(capturedBody.__yueduGoogleNativeBridge, true, 'Gemini native branch marker is passed to TwinTail');
  assert.equal(geminiRestoredBody?.messages, undefined, 'classifier-only messages are not sent to Gemini');
  assert.equal(geminiRestoredBody?.__yueduGoogleNativeBridge, undefined, 'internal Gemini bridge marker is not sent to provider');
  assert.equal((geminiRestoredBody?.generationConfig as Record<string, unknown>)?.maxOutputTokens, 4096, 'native Gemini generationConfig remains intact');
  const geminiMixedToolsBody = prepareTwinTailClientBody({
    protocol: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com',
    apiKey: 'test-key',
    model: 'gemini-mixed-tools-fixture',
    messages: openAiGeminiTagMessages,
    temperature: 0.25,
    maxTokens: 4096,
    twinTailToolTransport: true,
  }).body;
  const geminiMixedToolGroups = geminiMixedToolsBody?.tools as Array<Record<string, unknown>>;
  const geminiMixedDeclarations = geminiMixedToolGroups.flatMap((tool) =>
    Array.isArray(tool.functionDeclarations) ? tool.functionDeclarations as Array<Record<string, unknown>> : []
  );
  assert.ok(geminiMixedDeclarations.some((tool) => tool.name === 'twintail_helper'), 'TwinTail helper tool is normalized for Gemini native');
  assert.ok(geminiMixedDeclarations.some((tool) => tool.name === 'submit_story_output'), 'Gemini native carrier is merged with TwinTail helper tools');

  const restoredGeminiTools = geminiRestoredBody?.tools as Array<Record<string, unknown>>;
  assert.ok(restoredGeminiTools?.length, 'Gemini native carrier tool is restored after TwinTail removes it');
  assert.equal(restoredGeminiTools.some((tool) => tool.type === 'function' || tool.function), false, 'Gemini tools contain no OpenAI tool wrappers');
  const restoredGeminiDeclarations = restoredGeminiTools.flatMap((tool) =>
    Array.isArray(tool.functionDeclarations) ? tool.functionDeclarations as Array<Record<string, unknown>> : []
  );
  assert.ok(restoredGeminiDeclarations.some((tool) => tool.name === 'submit_story_output'), 'Gemini native functionDeclarations include storyboard carrier');
  assert.ok(geminiRestoredBody?.toolConfig && typeof geminiRestoredBody.toolConfig === 'object', 'Gemini toolConfig remains configured');
  const responseFixture = prepareTwinTailClientBody({
    protocol: 'openai',
    baseUrl: 'https://openai-compatible.example/v1',
    apiKey: 'test-key',
    model: 'response-unmask-fixture',
    messages: openAiGeminiTagMessages,
    temperature: 0.4,
    maxTokens: 800,
  });
  assert.equal(
    processTwinTailResponse(responseFixture.requestId, 'prefix MASKED_TOKEN'),
    'prefix decoded-token[decoder-tail]',
    'TwinTail original response unmasker output and flush tail are returned to the prompt pipeline',
  );
  assert.equal(decoderOptions.captureNpcMemo, true, 'NPC memo capture remains enabled when original context is present');
  assert.deepEqual(decoderOptions.npcMemoCtx, { sessionId: 'fixture-book', userFloorIndex: -1, replyFloorIndex: -1 }, 'NPC memo context remains book-scoped');

  const prepareCallsBeforeAuditBypass = prepareRequestCalls;
  const auditBypass = prepareTwinTailClientBody({
    protocol: 'openai',
    baseUrl: 'https://openai-compatible.example/v1',
    apiKey: 'test-key',
    model: 'consistency-audit-fixture',
    messages: [{ role: 'user', content: 'Review age and body consistency only.' }],
    temperature: 0.4,
    maxTokens: 1200,
    bypassTwinTail: true,
  });
  assert.equal(prepareRequestCalls, prepareCallsBeforeAuditBypass, 'consistency audit bypasses TwinTail native prepareRequest');
  assert.ok(auditBypass.body, 'consistency audit still builds a normal provider request');
  assert.equal(diagnostics.at(-1)?.reason, 'consistency-audit-bypass', 'audit bypass has a distinct diagnostic reason');

  // passthrough-clean carries a valid, intentionally cleaned body and must
  // be forwarded; only true bypass/lrl-skip results should fall back untouched.
  nextPrepareKind = 'passthrough-clean';
  const passthroughClean = prepareTwinTailClientBody({
    protocol: 'openai',
    baseUrl: 'https://openai-compatible.example/v1',
    apiKey: 'test-key',
    model: 'passthrough-clean-fixture',
    messages: openAiGeminiTagMessages,
    temperature: 0.4,
    maxTokens: 800,
  });
  assert.equal(passthroughClean.body?.fixtureCleaned, true, 'passthrough-clean body is forwarded to the provider');
  assert.equal(diagnostics.at(-1)?.outcome, 'passthrough-clean', 'passthrough-clean is diagnosed distinctly');

  for (const bypassKind of ['bypass', 'lrl-skip'] as const) {
    nextPrepareKind = bypassKind;
    const bypassed = prepareTwinTailClientBody({
      protocol: 'openai',
      baseUrl: 'https://openai-compatible.example/v1',
      apiKey: 'test-key',
      model: `\u0024{bypassKind}-fixture`,
      messages: openAiGeminiTagMessages,
      temperature: 0.4,
      maxTokens: 800,
    });
    assert.equal(bypassed.body, undefined, `\u0024{bypassKind} does not forward a TwinTail-mutated body`);
    assert.equal(diagnostics.at(-1)?.outcome, bypassKind, `\u0024{bypassKind} remains a true bypass`);
  }

  console.log('TwinTail browser request protocol fixtures passed');
} finally {
  if (previousWindow === undefined) delete (globalThis as { window?: unknown }).window;
  else Object.defineProperty(globalThis, 'window', { configurable: true, value: previousWindow });
}
