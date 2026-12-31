import { DEFAULT_PRESETS, DEFAULT_SCHEMES } from '../src/defaults';
import { validateNativeCharacterSlotCompatibility } from '../src/lib/imageEndpointCompatibility';
import assert from 'node:assert/strict';
import {
  finalizeReaderResponse,
  prepareReaderRequest,
  registerReaderRequestHook,
} from '../src/lib/readerRequestAdapter';
import { twinTailIllustrationRequestHook, parseTwinTailStoryboardOutput, extractTwinTailStoryboardToolOutput, prepareTwinTailIllustrationMessages, validateTwinTailStoryboard, isTwinTailBaiBaiImageRequest } from '../src/lib/twintailIllustrationAdapter';
import { parseLlmPromptOutput, resolveDimensions } from '../src/lib/promptBuilder';
import { extractProviderResponse } from '../src/lib/requestPipeline';
import { buildProviderRequest } from '../src/lib/providerProtocols';
import { buildTwinTailStoryboardTool, prepareTwinTailToolTransportMessages, applyTwinTailStoryboardFramePolicy } from '../src/lib/twintailIllustrationAdapter';
import { applyTwinTailCharacterChanges, buildTwinTailCharacterChangeReview, undoTwinTailCharacterChanges } from '../src/lib/twinTailCharacterChanges';
import { EMPTY_CHARACTER_MEMORY, upsertCharacterMemory, undoLatestCharacterMemoryRevision, setCharacterMemoryLocked, renderCharacterMemoryContext, normalizeCharacterMemoryStore } from '../src/lib/characterMemory';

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

// Native per-character slots must never be silently discarded by incompatible image endpoints.
const sampleCharacterSlots = [{ caption: '1girl, long hair', center: { x: 0.4, y: 0.6 } }];
assert.equal(validateNativeCharacterSlotCompatibility('novelai', 'nai-diffusion-4-5-full', sampleCharacterSlots), null);
assert.match(validateNativeCharacterSlotCompatibility('latent', 'nai-diffusion-5-full', sampleCharacterSlots) || '', /端点格式不支持/);
assert.match(validateNativeCharacterSlotCompatibility('simple', 'nai-diffusion-4-5-full', sampleCharacterSlots) || '', /端点格式不支持/);
assert.match(validateNativeCharacterSlotCompatibility('novelai', 'nai-diffusion-3', sampleCharacterSlots) || '', /模型不支持/);
assert.equal(validateNativeCharacterSlotCompatibility('simple', 'some-model', []), null);

// The exact TwinTail preset from the supplied inkframe-presets bundle is built in.
const bundledTwinTailPreset = DEFAULT_PRESETS.find((preset) => preset.id === 'preset-twintail-storyboard');
assert.ok(bundledTwinTailPreset);
assert.equal(bundledTwinTailPreset?.blocks.length, 5);
assert.ok(bundledTwinTailPreset?.blocks.some((item) => item.content.includes('[COMPANION ILLUSTRATION METADATA MODE]')));
assert.ok(bundledTwinTailPreset?.blocks.some((item) => item.content.includes('<readonly_story_source>')));
assert.ok(bundledTwinTailPreset?.blocks.some((item) => item.content.includes('"images"') && item.content.includes('"changes"')));
assert.equal(isTwinTailBaiBaiImageRequest((bundledTwinTailPreset?.blocks || []).map((item) => ({ role: item.role, content: item.content }))), true);

// TwinTail BaiBai-Image preset compatibility adds a parser-compatible output contract.
const twinTailMessages = [
  { role: 'system', content: '[COMPANION ILLUSTRATION METADATA MODE] 你是严谨的剧情画面规划与生图提示词编写员' },
  { role: 'user', content: '<readonly_story_source>【角色固定外貌库】\\n--- 目标正文｜她走进房间。</readonly_story_source>' },
];
assert.equal(
  prepareReaderRequest(twinTailMessages, { protocol: 'openai', model: 'test-model', attempt: 0 }).taskKind,
  'illustration-prompt',
);
assert.equal(
  prepareReaderRequest([
    { role: 'system', content: '[COMPANION ILLUSTRATION METADATA MODE] 你是严谨的剧情画面规划与生图提示词编写员。请参考角色档案，输出 images 分镜 JSON。' },
    { role: 'user', content: '<readonly_story_source>【角色固定外貌库】--- 目标正文｜她走进房间。</readonly_story_source>' },
  ], { protocol: 'openai', model: 'test-model', attempt: 0 }).taskKind,
  'illustration-prompt',
);
assert.equal(
  prepareReaderRequest([
    { role: 'system', content: '你是严谨的剧情画面规划与生图提示词编写员' },
    { role: 'user', content: '请输出分镜 JSON' },
  ], { protocol: 'openai', model: 'test-model', attempt: 0 }).taskKind,
  'illustration-prompt',
);
const twinTailResult = twinTailIllustrationRequestHook.beforeRequest!(
  twinTailMessages,
  { protocol: 'openai', model: 'test-model', attempt: 0, taskKind: 'illustration-prompt' },
);
assert.equal(twinTailResult.length, 2);
assert.ok(String(twinTailResult[0].content).includes('images/pages'));
assert.ok(String(twinTailResult[0].content).includes('changes'));
assert.ok(String(twinTailResult[0].content).includes('单帧时 images/pages 必须且只能包含 1 项'), 'TwinTail adapter must respect the explicit single-frame policy');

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
// The queue layer rejects batches above four frames instead of silently creating a partial batch.
const fiveFrameStoryboard = parseTwinTailStoryboardOutput(JSON.stringify({ images: Array.from({ length: 5 }, (_, index) => ({ position: `P${index + 1}`, positive_prompt: `frame ${index + 1}` })) }));
assert.equal(fiveFrameStoryboard?.frames.length, 5);
assert.match(validateTwinTailStoryboard(fiveFrameStoryboard) || '', /最多生成 4 帧/);
assert.match(validateTwinTailStoryboard(null) || '', /无法解析/);
assert.equal(validateTwinTailStoryboard(storyboard), null);

// A single-entry request must collapse multi-frame TwinTail output to one
// image task without discarding native character/changes metadata.
const singleFrameStoryboard = applyTwinTailStoryboardFramePolicy(storyboard, 'single');
assert.equal(singleFrameStoryboard?.frames.length, 1);
assert.equal(singleFrameStoryboard?.frames[0].position, 'P1');
assert.deepEqual(singleFrameStoryboard?.changes, { characters: [] });
assert.equal(singleFrameStoryboard?.thinking, 'two scene checks');
assert.equal(applyTwinTailStoryboardFramePolicy(null, 'single'), null);
assert.equal(applyTwinTailStoryboardFramePolicy(storyboard, 'preset')?.frames.length, 2);
assert.equal(applyTwinTailStoryboardFramePolicy(fiveFrameStoryboard, 'single')?.frames.length, 1);
assert.match(validateTwinTailStoryboard(applyTwinTailStoryboardFramePolicy(fiveFrameStoryboard, 'preset')) || '', /最多生成 4 帧/);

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
    char_captions: [{ name: 'Lina', caption: '1girl, long hair', nl: 'soft window light', center: { x: 0.28, y: 0.62 } }],
  }],
  changes: { characters: [{ name: 'Lina', status: 'at home' }] },
}));
assert.equal(baiBaiFields?.frames[0].positive, '1girl, long hair, sitting, warm afternoon light through the window');
const parsedBaiBaiFrame = parseLlmPromptOutput(JSON.stringify(baiBaiFields?.frames[0].raw));
assert.equal(parsedBaiBaiFrame.charCaptions?.[0]?.name, 'Lina');
assert.deepEqual(parsedBaiBaiFrame.charCaptions?.[0]?.center, { x: 0.28, y: 0.62 });
assert.equal(parsedBaiBaiFrame.aspect, 'landscape');
const twinTailFrameDims = resolveDimensions({ ...DEFAULT_SCHEMES[0], aspect: 'auto' }, parsedBaiBaiFrame.aspect);
assert.deepEqual(twinTailFrameDims, { width: 1216, height: 832 });
const tagsOnlyStoryboard = parseTwinTailStoryboardOutput(JSON.stringify({ images: [{
  position: 'P5', positive_prompt: '1girl, sitting', nl: 'warm light', aspect: 'portrait',
  negative_prompt: 'blurry', char_captions: [{ name: 'Lina', caption: 'long hair', nl: 'gentle expression', center: { x: 0.4, y: 0.7 } }],
}] }), false);
assert.equal(tagsOnlyStoryboard?.frames[0].positive, '1girl, sitting');
const tagsOnlyFrame = parseLlmPromptOutput(JSON.stringify(tagsOnlyStoryboard?.frames[0].raw), undefined, false);
assert.equal(tagsOnlyFrame.charCaptions?.[0]?.caption, 'long hair');
assert.deepEqual(tagsOnlyFrame.charCaptions?.[0]?.center, { x: 0.4, y: 0.7 });
assert.equal(tagsOnlyFrame.aspect, 'portrait');

const characterReview = buildTwinTailCharacterChangeReview({
  characters: [
    { name: 'Lina', aliases: ['Lin'], appearanceTags: '1girl, silver hair', gender: 'female', personality: 'calm', history: 'traveler', status: 'present', note: 'permanent design update' },
    { name: 'Mira', aliases: ['MiraTwin'], appearanceTags: 'blue eyes' },
    { name: 'New Person', aliases: ['New'], appearanceTags: '1girl, brown hair', note: 'new named character' },
    { name: 'Other Book Character', appearanceTags: '1boy' },
  ],
}, [
  { id: 'lina-id', name: 'Lina', aliases: ['Lin'], appearanceTags: '1girl, black hair', bookId: 'book-a' },
  { id: 'mira-a', name: 'Mira', aliases: ['MiraTwin'], appearanceTags: 'blue eyes', bookId: 'book-a' },
  { id: 'mira-b', name: 'Mira Alt', aliases: ['MiraTwin'], appearanceTags: 'green eyes', bookId: 'book-a' },
  { id: 'foreign', name: 'Other Book Character', aliases: [], appearanceTags: '1boy', bookId: 'book-b' },
], 'book-a');
assert.equal(characterReview.length, 4);
assert.equal(characterReview[0].matchStatus, 'matched');
assert.equal(characterReview[0].matchedExistingId, 'lina-id');
assert.equal(characterReview[0].personality, 'calm');
assert.equal(characterReview[1].matchStatus, 'ambiguous');
assert.equal(characterReview[1].matchCandidates.length, 2);
assert.equal(characterReview[2].matchStatus, 'new');
assert.equal(characterReview[3].matchStatus, 'new');
assert.equal(characterReview[0].aliases.includes('Lin'), true);
assert.equal(buildTwinTailCharacterChangeReview({ characters: [{ name: 'bad', aliases: 'not-array' }] }, [], 'book-a').length, 1);
assert.equal(buildTwinTailCharacterChangeReview({ characters: [{ name: '', appearanceTags: 'x' }] }, [], 'book-a').length, 0);

const memoryCharacter = { id: 'memory-test-char', name: 'Memory Test', aliases: [], appearanceTags: 'old appearance', bookId: 'book-memory' };
const memoryBefore = upsertCharacterMemory(EMPTY_CHARACTER_MEMORY, {
  bookId: 'book-memory', character: memoryCharacter, source: 'manual', changes: {
    appearance: 'old appearance', personality: 'quiet', history: 'old history', status: 'safe', gender: 'female', currentOutfit: '白色连衣裙', currentOutfit: '白色连衣裙',
  },
});
const memoryAfter = upsertCharacterMemory(memoryBefore, {
  bookId: 'book-memory', character: memoryCharacter, source: 'reader', changes: {
    appearance: 'new appearance', personality: 'brave', currentOutfit: '黑色战斗服',
  },
});
assert.equal(memoryAfter.records[0].appearance, 'new appearance');
assert.equal(memoryAfter.records[0].currentOutfit, '黑色战斗服');
assert.match(renderCharacterMemoryContext(memoryAfter.records), /当前服装（正文未明确换装时沿用）：黑色战斗服/);
assert.equal(normalizeCharacterMemoryStore({ version: 1, records: [{ ...memoryAfter.records[0], currentOutfit: undefined }] }).records[0].currentOutfit, '', 'legacy memory records must default current outfit to empty');
assert.deepEqual(memoryAfter.records[0].revisions.at(-1)?.before, {
  appearance: 'old appearance', personality: 'quiet', history: 'old history', status: 'safe', gender: 'female',
});
const undoneMemory = undoLatestCharacterMemoryRevision(memoryAfter, 'book-memory', memoryCharacter.id);
assert.equal(undoneMemory.undone, true);
assert.equal(undoneMemory.store.records[0].appearance, 'old appearance');
assert.equal(undoneMemory.store.records[0].currentOutfit, '白色连衣裙', 'undo must restore the previous outfit');
assert.equal(undoneMemory.store.records[0].personality, 'quiet');
assert.equal(undoneMemory.store.records[0].revisions.length, 1);
const lockedMemory = setCharacterMemoryLocked(memoryAfter, 'book-memory', memoryCharacter.id, true);
const blockedUndoWithoutSnapshot = undoLatestCharacterMemoryRevision({
  version: 1,
  records: [{ ...lockedMemory.records[0], revisions: [{ ...lockedMemory.records[0].revisions[0], before: undefined }] }],
}, 'book-memory', memoryCharacter.id);
assert.equal(blockedUndoWithoutSnapshot.undone, false);


// TwinTail character changes are a single confirmed transaction across cards + continuity memory.
const transactionCards = [
  { id: 'tx-lina', name: 'Lina', aliases: ['Lin'], appearanceTags: 'old hair', bookId: 'tx-book', note: 'old note' },
  { id: 'tx-amb-a', name: 'Mira A', aliases: ['Mira'], appearanceTags: 'blue eyes', bookId: 'tx-book' },
  { id: 'tx-amb-b', name: 'Mira B', aliases: ['Mira'], appearanceTags: 'green eyes', bookId: 'tx-book' },
  { id: 'tx-foreign', name: 'Foreign', aliases: [], appearanceTags: '1boy', bookId: 'other-book' },
];
const transactionItems = buildTwinTailCharacterChangeReview({ characters: [
  { name: 'Lina', aliases: ['Lin'], appearanceTags: 'silver hair', currentOutfit: 'black battle suit', visualTextDetails: 'silver laurel tattoo on left shoulder', gender: 'female', personality: 'calm', history: 'new journey', status: 'present', note: 'new note' },
  { name: 'Mira', appearanceTags: 'long hair' },
  { name: 'Newcomer', aliases: ['New'], appearanceTags: 'brown hair', gender: 'female' },
] }, transactionCards, 'tx-book');
const transactionApplied = applyTwinTailCharacterChanges({
  items: transactionItems,
  selections: [
    { itemIndex: 0, confirmed: true },
    { itemIndex: 1, confirmed: true, targetCharacterId: 'tx-amb-b' },
    { itemIndex: 2, confirmed: true, createNew: true, newCharacterId: 'tx-new' },
  ],
  existingCharacters: transactionCards,
  memoryStore: EMPTY_CHARACTER_MEMORY,
  bookId: 'tx-book',
  illustrationId: 'tx-illustration',
  storyboardBatchId: 'tx-batch',
});
assert.equal(transactionApplied.ok, true);
if (transactionApplied.ok) {
  assert.equal(transactionApplied.appliedCount, 3);
  assert.equal(transactionApplied.undoToken.storyboardBatchId, 'tx-batch');
  assert.equal(transactionApplied.characters.find((c) => c.id === 'tx-lina')?.appearanceTags, 'silver hair');
  assert.equal(transactionApplied.characters.find((c) => c.id === 'tx-lina')?.note, 'new note');
  assert.equal(transactionApplied.characters.find((c) => c.id === 'tx-lina')?.visualTextDetails, 'silver laurel tattoo on left shoulder');
  assert.equal(transactionApplied.memoryStore.records.find((m) => m.characterId === 'tx-lina')?.currentOutfit, 'black battle suit');
  assert.equal(transactionApplied.characters.find((c) => c.id === 'tx-amb-b')?.appearanceTags, 'long hair');
  assert.equal(transactionApplied.characters.find((c) => c.id === 'tx-new')?.bookId, 'tx-book');
  assert.equal(transactionApplied.memoryStore.records.length, 3);
  assert.equal(transactionApplied.memoryStore.records.find((m) => m.characterId === 'tx-lina')?.personality, 'calm');
  const transactionUndone = undoTwinTailCharacterChanges({
    token: transactionApplied.undoToken,
    characters: transactionApplied.characters,
    memoryStore: transactionApplied.memoryStore,
  });
  assert.equal(transactionUndone.ok, true);
  if (transactionUndone.ok) {
    assert.deepEqual(transactionUndone.characters, transactionCards);
    assert.equal(transactionUndone.memoryStore.records.length, 0);
  }
}

const conflictingUndoApply = applyTwinTailCharacterChanges({
  items: transactionItems,
  selections: [{ itemIndex: 0, confirmed: true }],
  existingCharacters: transactionCards,
  memoryStore: EMPTY_CHARACTER_MEMORY,
  bookId: 'tx-book',
  illustrationId: 'tx-illustration',
});
assert.equal(conflictingUndoApply.ok, true);
if (conflictingUndoApply.ok) {
  const externallyEdited = conflictingUndoApply.characters.map((character) =>
    character.id === 'tx-lina' ? { ...character, note: 'manual edit after apply' } : character
  );
  const blockedUndo = undoTwinTailCharacterChanges({
    token: conflictingUndoApply.undoToken,
    characters: externallyEdited,
    memoryStore: conflictingUndoApply.memoryStore,
  });
  assert.equal(blockedUndo.ok, false);
  if (!blockedUndo.ok) assert.match(blockedUndo.error, /又被修改/);
}
const missingAmbiguousChoice = applyTwinTailCharacterChanges({
  items: transactionItems,
  selections: [{ itemIndex: 1, confirmed: true }],
  existingCharacters: transactionCards,
  memoryStore: EMPTY_CHARACTER_MEMORY,
  bookId: 'tx-book',
  illustrationId: 'tx-illustration',
});
assert.equal(missingAmbiguousChoice.ok, false);
const noExplicitNew = applyTwinTailCharacterChanges({
  items: transactionItems,
  selections: [{ itemIndex: 2, confirmed: true, newCharacterId: 'tx-new' }],
  existingCharacters: transactionCards,
  memoryStore: EMPTY_CHARACTER_MEMORY,
  bookId: 'tx-book',
  illustrationId: 'tx-illustration',
});
assert.equal(noExplicitNew.ok, false);
const foreignTarget = applyTwinTailCharacterChanges({
  items: transactionItems,
  selections: [{ itemIndex: 0, confirmed: true, targetCharacterId: 'tx-foreign' }],
  existingCharacters: transactionCards,
  memoryStore: EMPTY_CHARACTER_MEMORY,
  bookId: 'tx-book',
  illustrationId: 'tx-illustration',
});
assert.equal(foreignTarget.ok, false);

const forgedCrossBookItem = [{
  ...transactionItems[0],
  matchStatus: 'matched' as const,
  matchedExistingId: 'tx-foreign',
  matchCandidates: [{ id: 'tx-foreign', name: 'Foreign' }],
}];
const crossBookApply = applyTwinTailCharacterChanges({
  items: forgedCrossBookItem,
  selections: [{ itemIndex: 0, confirmed: true }],
  existingCharacters: transactionCards,
  memoryStore: EMPTY_CHARACTER_MEMORY,
  bookId: 'tx-book',
  illustrationId: 'tx-illustration',
});
assert.equal(crossBookApply.ok, false);
if (!crossBookApply.ok) assert.match(crossBookApply.error, /不属于当前小说/);
const lockedTransactionMemory = {
  version: 1 as const,
  records: [{
    id: 'locked-tx-memory', bookId: 'tx-book', characterId: 'tx-lina', name: 'Lina', aliases: ['Lin'],
    gender: 'female', appearance: 'protected hair', personality: 'protected', history: 'protected',
    status: 'protected', locked: true, lastSeenAt: 1, revisions: [],
  }],
};
const lockedApply = applyTwinTailCharacterChanges({
  items: transactionItems,
  selections: [{ itemIndex: 0, confirmed: true }],
  existingCharacters: transactionCards,
  memoryStore: lockedTransactionMemory,
  bookId: 'tx-book',
  illustrationId: 'tx-illustration',
});
assert.equal(lockedApply.ok, false);
if (!lockedApply.ok) assert.match(lockedApply.error, /已锁定/);
assert.deepEqual(lockedApply.characters, transactionCards);


assert.equal(parseTwinTailStoryboardOutput('not json'), null);
assert.equal(parseTwinTailStoryboardOutput(JSON.stringify({ images: [{ position: 'P1', positive_prompt: 'valid frame' }, null] })), null);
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

// Verify all four provider response shapes normalize into the same TwinTail tool payload.
const providerToolResponses = [
  extractProviderResponse({ choices: [{ message: { tool_calls: [{
    id: 'openai-call', type: 'function',
    function: { name: 'submit_story_output', arguments: JSON.stringify({ response: toolWrappedStoryboard }) },
  }] } }] }),
  extractProviderResponse({ output: [{
    type: 'function_call', call_id: 'responses-call', name: 'submit_story_output',
    arguments: JSON.stringify({ response: toolWrappedStoryboard }),
  }] }),
  extractProviderResponse({ content: [{
    type: 'tool_use', id: 'anthropic-call', name: 'submit_story_output',
    input: { response: toolWrappedStoryboard },
  }] }),
  extractProviderResponse({ candidates: [{ content: { parts: [{
    functionCall: { id: 'gemini-call', name: 'submit_story_output', args: { response: toolWrappedStoryboard } },
  }] } }] }),
];
for (const providerResponse of providerToolResponses) {
  assert.equal(extractTwinTailStoryboardToolOutput(providerResponse.toolCalls), toolWrappedStoryboard);
}


const carrierTool = buildTwinTailStoryboardTool();
assert.equal((carrierTool.function as Record<string, unknown>).name, 'submit_story_output');
const toolPreparedMessages = prepareTwinTailToolTransportMessages(
  twinTailMessages as unknown as import('../src/lib/requestPipeline').PipelineMessage[],
);
assert.ok(String(toolPreparedMessages[0].content).includes('submit_story_output'));
assert.ok(String(toolPreparedMessages[0].content).includes('若本次任务明确要求单帧，images/pages 必须且只能包含 1 项'), 'tool transport must not override the single-frame policy');
assert.equal(
  prepareTwinTailToolTransportMessages(toolPreparedMessages).length,
  toolPreparedMessages.length,
);

const protocolToolRequests = [
  buildProviderRequest({
    protocol: 'openai', baseUrl: 'https://example.test/v1', apiKey: 'key', model: 'm',
    messages: [], temperature: 0.2, maxTokens: 1000, tools: [carrierTool], toolChoice: 'auto',
  }),
  buildProviderRequest({
    protocol: 'responses', baseUrl: 'https://example.test/v1', apiKey: 'key', model: 'm',
    messages: [], temperature: 0.2, maxTokens: 1000, tools: [carrierTool], toolChoice: 'auto',
  }),
  buildProviderRequest({
    protocol: 'anthropic', baseUrl: 'https://example.test', apiKey: 'key', model: 'm',
    messages: [], temperature: 0.2, maxTokens: 1000, tools: [carrierTool], toolChoice: 'auto',
  }),
  buildProviderRequest({
    protocol: 'gemini', baseUrl: 'https://example.test', apiKey: 'key', model: 'm',
    messages: [], temperature: 0.2, maxTokens: 1000, tools: [carrierTool], toolChoice: 'auto',
  }),
];
assert.equal((protocolToolRequests[0].body.tools as unknown[]).length, 1);
assert.equal(protocolToolRequests[0].body.tool_choice, 'auto');
assert.equal((protocolToolRequests[1].body.tools as Array<Record<string, unknown>>)[0].name, 'submit_story_output');
assert.deepEqual(protocolToolRequests[1].body.tool_choice, 'auto');
assert.equal((protocolToolRequests[2].body.tools as Array<Record<string, unknown>>)[0].name, 'submit_story_output');
assert.deepEqual(protocolToolRequests[2].body.tool_choice, { type: 'auto' });
const geminiTool = (protocolToolRequests[3].body.tools as Array<Record<string, unknown>>)[0];
const geminiDeclaration = (geminiTool.functionDeclarations as Array<Record<string, unknown>>)[0];
assert.equal(geminiDeclaration.name, 'submit_story_output');
assert.deepEqual(protocolToolRequests[3].body.toolConfig, { functionCallingConfig: { mode: 'AUTO' } });
assert.equal(
  (((geminiDeclaration.parameters as Record<string, unknown>).properties as Record<string, Record<string, unknown>>).response).type,
  'STRING',
);

console.log('reader request adapter tests passed');
