import assert from 'node:assert/strict';
import {
  finalizeReaderResponse,
  prepareReaderRequest,
  registerReaderRequestHook,
} from '../src/lib/readerRequestAdapter';
import {
  twinTailIllustrationRequestHook,
  isTwinTailBaiBaiImageRequest,
  parseTwinTailStoryboardOutput,
  extractTwinTailStoryboardToolOutput,
  extractCharacterDraftsFromStoryboardChanges,
  prepareTwinTailIllustrationMessages,
} from '../src/lib/twintailIllustrationAdapter';
import { compilePresetMessages, parseLlmPromptOutput } from '../src/lib/promptBuilder';
import { DEFAULT_PRESETS, DEFAULT_SCHEMES } from '../src/defaults';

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

// TwinTail BaiBai-Image preset compatibility adds a parser-compatible output contract.
const twinTailMessages = [
  { role: 'system', content: '[COMPANION ILLUSTRATION METADATA MODE] 你是严谨的剧情画面规划与生图提示词编写员' },
  { role: 'user', content: '<readonly_story_source>【角色固定外貌库】\\n--- 目标正文｜她走进房间。</readonly_story_source>' },
];
assert.equal(
  prepareReaderRequest(twinTailMessages, { protocol: 'openai', model: 'test-model', attempt: 0 }).taskKind,
  'illustration-prompt',
);
const twinTailResult = twinTailIllustrationRequestHook.beforeRequest!(
  twinTailMessages,
  { protocol: 'openai', model: 'test-model', attempt: 0, taskKind: 'illustration-prompt' },
);
assert.equal(twinTailResult.length, 2);
assert.ok(String(twinTailResult[0].content).includes('images/pages'));
assert.ok(String(twinTailResult[0].content).includes('changes'));

// Local-model requests bypass the server proxy, so they must receive the same
// narrowly-scoped TwinTail compatibility instruction before being sent.
const localTwinTailMessages = prepareTwinTailIllustrationMessages(
  twinTailMessages as unknown as Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
  'local-test-model',
);
assert.ok(String(localTwinTailMessages[0].content).includes('[Yuedu × TwinTail illustration compatibility]'));
assert.ok(String(localTwinTailMessages[0].content).includes('images/pages'));


// yuedu's existing parser accepts TwinTail's legacy field aliases.
const parsedTwinTailOutput = parseLlmPromptOutput(JSON.stringify({
  positive_prompt: '1girl, blue eyes, standing',
  negative_prompt: 'blurry, low quality',
  char_captions: [{ name: 'Lina', caption: '1girl, long hair', negative: 'extra arms' }],
}));
assert.equal(parsedTwinTailOutput.positive, '1girl, blue eyes, standing');
assert.equal(parsedTwinTailOutput.negative, 'blurry, low quality');
assert.equal(parsedTwinTailOutput.charCaptions?.[0]?.name, 'Lina');


const storyboard = parseTwinTailStoryboardOutput(`<thinking>two scene checks</thinking>
${JSON.stringify({
  images: [
    { position: 'P1', positive_prompt: '1girl, entering room', negative_prompt: 'blurry', caption: 'Doorway' },
    { position: 'P2', prompt: '1girl, sitting by window', negative: 'low quality', index: 4 },
  ],
  changes: { characters: [] },
})}`);
assert.equal(storyboard?.frames.length, 2);
assert.equal(storyboard?.frames[0].position, 'P1');
assert.equal(storyboard?.frames[0].positive, '1girl, entering room');
assert.equal(storyboard?.frames[0].negative, 'blurry');
assert.equal(storyboard?.frames[1].index, 4);
assert.deepEqual(storyboard?.changes, { characters: [] });
assert.equal(storyboard?.thinking, 'two scene checks');

const pageMap = parseTwinTailStoryboardOutput(JSON.stringify({
  pages: { P3: { tag: '1girl, reading', negative: 'text' } },
}));
assert.equal(pageMap?.frames[0].position, 'P3');
assert.equal(pageMap?.frames[0].positive, '1girl, reading');
const baiBaiFields = parseTwinTailStoryboardOutput(JSON.stringify({
  images: [{
    position: 'P4',
    tag: '1girl, long hair, sitting',
    nl: 'warm afternoon light through the window',
    negative: 'blurry',
    aspect: 'landscape',
    characters: [{ name: 'Lina', caption: '1girl, long hair' }],
  }],
  changes: { characters: [{ name: 'Lina', status: 'at home' }] },
}));
assert.equal(baiBaiFields?.frames[0].positive, '1girl, long hair, sitting, warm afternoon light through the window');
assert.equal(parseLlmPromptOutput(JSON.stringify(baiBaiFields?.frames[0].raw)).charCaptions?.[0]?.name, 'Lina');
assert.equal(parseLlmPromptOutput(JSON.stringify(baiBaiFields?.frames[0].raw)).aspect, 'landscape');
assert.equal(parseTwinTailStoryboardOutput('not json'), null);
const thinkingWrapped = parseTwinTailStoryboardOutput('<thinking>check</thinking>\n' + JSON.stringify({
  images: [{ position: 'P1', positive_prompt: 'one frame' }, { position: 'P2', positive_prompt: 'second frame' }],
}));
assert.equal(thinkingWrapped?.frames.length, 2);
assert.equal(thinkingWrapped?.thinking, 'check');


const toolWrappedStoryboard = JSON.stringify({
  images: [{ position: 'P1', positive_prompt: '1girl, standing' }],
  changes: { characters: [] },
});
assert.equal(
  extractTwinTailStoryboardToolOutput([{
    id: 'call-1',
    type: 'function',
    function: {
      name: 'submit_story_output',
      arguments: JSON.stringify({ response: toolWrappedStoryboard }),
    },
  }]),
  toolWrappedStoryboard,
);
assert.equal(
  extractTwinTailStoryboardToolOutput([{
    id: 'call-2',
    type: 'function',
    function: {
      name: 'unrelated_tool',
      arguments: JSON.stringify({ response: toolWrappedStoryboard }),
    },
  }]),
  null,
);

// Verify allowNl flag strips top-level nl when natural-language mode is OFF
const nlStoryboardJson = JSON.stringify({
  images: [{ position: 'P1', positive_prompt: '1girl, upper body, hanfu', nl: 'She smiles warmly by the carriage.' }],
  changes: {
    characters: [
      {
        name: '林月',
        aliases: ['阿月', '少女'],
        appearanceTags: '1girl, silver hair, blue eyes, navy cape',
        status: '站在车旁',
        note: '测试角色变更同步',
      },
    ],
  },
});
assert.equal(parseTwinTailStoryboardOutput(nlStoryboardJson, true)?.frames[0].positive, '1girl, upper body, hanfu, She smiles warmly by the carriage.');
assert.equal(parseTwinTailStoryboardOutput(nlStoryboardJson, false)?.frames[0].positive, '1girl, upper body, hanfu');

// Verify storyboard `changes` extraction into yuedu character drafts
const existingChars = [
  { id: 'c1', name: '林月', aliases: ['月'], appearanceTags: '1girl, silver hair, blue eyes', bookId: 'b1' },
];
const parsedDrafts = extractCharacterDraftsFromStoryboardChanges(JSON.parse(nlStoryboardJson).changes, existingChars);
assert.equal(parsedDrafts.length, 1);
assert.equal(parsedDrafts[0].matchedExistingId, 'c1');
assert.deepEqual(parsedDrafts[0].aliases, ['阿月']); // generic '少女' filtered out
assert.equal(parsedDrafts[0].status, '站在车旁');

const mapDrafts = extractCharacterDraftsFromStoryboardChanges({ 林月: { appearance: '1girl, silver hair, braid' }, summary: 'ignore me' }, existingChars);
assert.equal(mapDrafts.length, 1);
assert.equal(mapDrafts[0].matchedExistingId, 'c1');

// Verify built-in preset-twintail-storyboard triggers TwinTail detection in both modes while others stay single-image
const ttPreset = DEFAULT_PRESETS.find((p) => p.id === 'preset-twintail-storyboard');
assert.ok(ttPreset, 'built-in preset-twintail-storyboard must exist');
for (const preset of DEFAULT_PRESETS) {
  for (const mode of ['tags', 'natural'] as const) {
    const compiled = compilePresetMessages({
      preset,
      promptMode: mode,
      selection: '夏映尘掀开车帘，望向晨雾中的古道。',
      context: '',
      matchedCharacters: [],
      scheme: DEFAULT_SCHEMES[0],
    });
    const matched = isTwinTailBaiBaiImageRequest(compiled);
    assert.equal(matched, preset.id === 'preset-twintail-storyboard', `${preset.id} (${mode}) match mismatch`);
  }
}

// Verify {{#nl}} / {{^nl}} blocks switch cleanly inside the built-in TwinTail preset
const ttTags = compilePresetMessages({
  preset: ttPreset,
  promptMode: 'tags',
  selection: '测试正文',
  context: '',
  matchedCharacters: [],
  scheme: DEFAULT_SCHEMES[0],
}).map((m) => m.content).join('\n');
assert.ok(ttTags.includes('严禁在 images 或 char_captions 中输出任何 nl 字段'));
assert.ok(!ttTags.includes('"nl": "1 句简短英文画面补充描述'));

const ttNatural = compilePresetMessages({
  preset: ttPreset,
  promptMode: 'natural',
  selection: '测试正文',
  context: '',
  matchedCharacters: [],
  scheme: DEFAULT_SCHEMES[0],
}).map((m) => m.content).join('\n');
assert.ok(ttNatural.includes('"nl": "1 句简短英文画面补充描述'));
assert.ok(!ttNatural.includes('严禁在 images 或 char_captions 中输出任何 nl 字段'));

console.log('reader request adapter tests passed');
