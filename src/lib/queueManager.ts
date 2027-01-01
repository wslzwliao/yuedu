import { DEFAULT_OPENAI_CONFIG, DEFAULT_STRIP_TAGS, isNaturalLanguageModel } from '../defaults';
import type {
  Book,
  Chapter,
  CharacterCard,
  Illustration,
  ImageEndpoint,
  ImageScheme,
  OpenAiConfig,
  PromptMode,
  PromptPreset,
  QueueTask,
  ReaderSettings,
} from '../types';
import {
  buildCharacterSyncInstruction,
  parseCharacterUpdatesFromRaw,
  parseTwinTailCharacterAppearanceUpdates,
  type ExtractedCharacterDraft,
  parseVisualTextChangesFromRaw,
  type VisualTextChangeDraft,
} from './characterExtractor';
import { saveIllustration, appendSavedIllustrationToChapterMemory, loadCharacterMemory, saveCharacterMemory } from './db';
import {
  formatChapterCastHint,
  recallCharacterMemories,
  renderCharacterMemoryContext,
  upsertCharacterMemory,
} from './characterMemory';
import { createRunRecord, finishRunRecord, loadRunHistory, saveRunHistory } from './runHistory';
import { compressImageDataUrl } from './imageCompress';
import { resolveSchemeEndpoint } from './schemeEndpoint';
import {
  buildCharCaptionsInstruction,
  CHARACTER_VISUAL_DETAIL_INSTRUCTION,
  combineFullPrompt,
  compilePresetMessages,
  ensureSelectionInMessages,
  parseLlmPromptOutput,
  resolveDimensions,
  splitMatchedCharacters,
  STRICT_SCENE_BOUNDARY_INSTRUCTION,
} from './promptBuilder';
import { applyConversion, stripCustomXmlTags } from './textEngine';
import { buildDirectRawPrompt, isProbablyMaleOnlyCharacter, removeFemaleSpecificSchemeTagsForMaleCharacters } from './directRawPrompt';
import { translateRawTextForPrompt } from './translator';
import { fetchAiWithRotation } from './aiEndpointRouter';
import { applyTwinTailStoryboardFramePolicy, isTwinTailBaiBaiImageRequest, parseTwinTailStoryboardOutput, prepareTwinTailIllustrationMessages, validateTwinTailStoryboard } from './twintailIllustrationAdapter';
import { processTwinTailResponse, prepareTwinTailClientBody } from './twintailClientRequest';
import { isTwinTailExternalPluginEnabled } from './twintailEmbeddedHost';
import { recordClientDiagnostic } from './clientDiagnostics';
import { buildCharacterConsistencyAuditMessages, buildCharacterConsistencyReference, mergeCharacterConsistencyCorrection } from './characterConsistency';

type Listener = (tasks: QueueTask[], newIllustration?: Illustration) => void;

export interface BackgroundExtractInput {
  book: Book;
  chapter: Chapter;
  paragraphIndex: number;
  selectedText: string;
  userWish?: string;
  preset?: PromptPreset;
  scheme?: ImageScheme;
  endpoint?: ImageEndpoint;
  characters: CharacterCard[];
  readerSettings?: ReaderSettings;

  fallbackContextSnippet?: string;
  previewOnly?: boolean;
  /** Controls TwinTail frame count for this extraction entry point. */
  storyboardFramePolicy?: 'single' | 'preset';
}

function reportClientLog(payload: {
  category: 'openai' | 'image';
  action: 'chat' | 'models' | 'generate' | 'test';
  outcome: 'pending' | 'success' | 'refusal' | 'empty' | 'error' | 'timeout';
  source: string;
  target?: string;
  model?: string;
  summary: string;
  detail?: string;
  preview?: string;
}) {
  void fetch('/api/proxy/logs/client', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  }).catch(() => {
    // Logging must never break the queue
  });
}

class ImageQueueManager {
  private tasks: QueueTask[] = [];
  private extractInputs = new Map<string, BackgroundExtractInput>();
  private activePerEndpoint = new Map<string, number>();
  private endpointCooldownUntil = new Map<string, number>();
  private endpointCooldownTimers = new Map<string, number>();
  private roundRobinCursor = new Map<string, number>();
  private routingModeProvider: () => 'single' | 'round-robin' | 'random' | 'priority' = () => 'round-robin';
  private endpointsProvider: () => ImageEndpoint[] = () => [];
  private openAiConfigProvider: () => OpenAiConfig | null = () => null;
  private charactersProvider: () => CharacterCard[] = () => [];
  private characterUpdatesHandler: (
    bookId: string,
    drafts: ExtractedCharacterDraft[],
    lockedCharacterIds?: string[],
    requestId?: string
  ) => string[] = () => [];
  private visualTextChangesHandler: (
    bookId: string,
    drafts: VisualTextChangeDraft[]
  ) => void = () => {};
  private listeners = new Set<Listener>();

  setEndpointsProvider(provider: () => ImageEndpoint[]) {
    this.endpointsProvider = provider;
  }

  setRoutingModeProvider(provider: () => 'single' | 'round-robin' | 'random' | 'priority') {
    this.routingModeProvider = provider;
  }

  setOpenAiConfigProvider(provider: () => OpenAiConfig | null) {
    this.openAiConfigProvider = provider;
  }

  setCharactersProvider(provider: () => CharacterCard[]) {
    this.charactersProvider = provider;
  }

  setCharacterUpdatesHandler(
    handler: (bookId: string, drafts: ExtractedCharacterDraft[], lockedCharacterIds?: string[], requestId?: string) => string[]
  ) {
    this.characterUpdatesHandler = handler;
  }

  setVisualTextChangesHandler(
    handler: (bookId: string, drafts: VisualTextChangeDraft[]) => void
  ) {
    this.visualTextChangesHandler = handler;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    listener([...this.tasks]);
    return () => this.listeners.delete(listener);
  }

  private emit(newIllustration?: Illustration) {
    const snapshot = [...this.tasks];
    this.listeners.forEach((fn) => fn(snapshot, newIllustration));
  }

  getTasks(): QueueTask[] {
    return [...this.tasks];
  }

  enqueue(taskInput: Omit<QueueTask, 'id' | 'status' | 'createdAt'>): QueueTask {
    const task: QueueTask = {
      ...taskInput,
      id: `job-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      status: 'queued',
      createdAt: Date.now(),
    };
    this.tasks = [task, ...this.tasks];
    this.emit();
    this.pump();
    return task;
  }

  enqueueFromSelection(input: BackgroundExtractInput): QueueTask {
    const { book, chapter, paragraphIndex, selectedText, preset, scheme, endpoint } = input;
    const stripTags = this.openAiConfigProvider()?.customStripTags ?? DEFAULT_STRIP_TAGS;
    const rawSelection = stripCustomXmlTags(
      selectedText.trim() ||
        applyConversion(chapter.paragraphs[paragraphIndex] || '', book.conversionMode),
      stripTags
    ).trim();

    const defaultDims = scheme
      ? resolveDimensions(scheme)
      : { width: 832, height: 1216 };
    const initialMode: PromptMode =
      scheme?.preferredPromptMode ||
      (scheme && isNaturalLanguageModel(scheme.model) ? 'natural' : 'tags');

    const task: QueueTask = {
      id: `job-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      status: 'preparing',
      bookId: book.id,
      chapterId: chapter.id,
      chapterIndex: chapter.index,
      chapterTitle: chapter.title,
      paragraphIndex,
      endpointId: endpoint?.id || '',
      endpointName: endpoint?.name || '',
      characterIds: [],
      positivePrompt: '',
      negativePrompt: scheme?.negativePrompt || '',
      schemeName: scheme?.name || '',
      model: scheme?.model || '',
      sampler: scheme?.sampler || 'k_euler_ancestral',
      steps: scheme?.steps || 28,
      scale: scheme?.scale || 5.5,
      width: defaultDims.width,
      height: defaultDims.height,
      noiseSchedule: scheme?.noiseSchedule || 'karras',
      seed: scheme?.seed,
      ...(input.previewOnly ? { previewOnly: true, previewSchemeId: scheme?.id } : {}),
      rawSelection,
      ...(input.fallbackContextSnippet?.trim()
        ? { contextSnippet: input.fallbackContextSnippet.trim() }
        : {}),
      promptMode: initialMode,
      presetName: preset?.name,
      ...(input.userWish?.trim() ? { userWish: input.userWish.trim() } : {}),
      createdAt: Date.now(),
    };

    this.extractInputs.set(task.id, {
      ...input,
      selectedText: rawSelection,
      userWish: input.userWish?.trim() || undefined,
    });
    this.tasks = [task, ...this.tasks];
    this.emit();
    void this.runExtraction(task);
    return task;
  }

  private async runExtraction(task: QueueTask) {
    const input = this.extractInputs.get(task.id);
    if (!input) {
      task.status = 'error';
      task.error = '缺少提炼上下文，请重新选取正文生成';
      this.emit();
      return;
    }

    const { book, chapter, paragraphIndex, preset, scheme, characters } = input;
    const storyboardFramePolicy = input.storyboardFramePolicy ?? 'single';
    const endpoints = this.endpointsProvider();
    const endpoint = resolveSchemeEndpoint(scheme, endpoints, input.endpoint?.id);

    if (scheme?.endpointId && !endpoint) {
      task.status = 'error';
      task.error = `画风方案“${scheme.name}”绑定的生图接口不可用，请启用该接口或重新绑定方案`;
      this.emit();
      return;
    }

    const openaiConfig = this.openAiConfigProvider();
    const cloudConfig = openaiConfig ?? DEFAULT_OPENAI_CONFIG;
    const missingLlm = !openaiConfig || !openaiConfig.baseUrl.trim() || !openaiConfig.model.trim();
    if (missingLlm || !preset) {
      const fallbackText = (input.selectedText || task.rawSelection || '').trim();
      if (fallbackText && scheme && endpoint) {
        const latestCharacters = this.charactersProvider();
        const activeCharacters = latestCharacters.length > 0 ? latestCharacters : characters;
        const { direct: directFallback, contextCandidates: ctxFallback } = splitMatchedCharacters(
          fallbackText,
          task.contextSnippet || '',
          activeCharacters,
          book.id
        );
        const matchedChars =
          directFallback.length > 0
            ? directFallback
            : /[她他]/.test(fallbackText)
              ? ctxFallback
              : [];
        const promptMode: PromptMode =
          scheme.preferredPromptMode ||
          (isNaturalLanguageModel(scheme.model) ? 'natural' : openaiConfig?.promptMode || 'tags');
        const genderScheme = removeFemaleSpecificSchemeTagsForMaleCharacters(scheme, matchedChars.some(isProbablyMaleOnlyCharacter));
        const direct = buildDirectRawPrompt({
          rawText: fallbackText,
          matchedChars,
          scheme,
          promptMode,
          audience: 'neutral',
          userWish: (input.userWish || task.userWish || '').trim(),
        });
        const translatedBody = await translateRawTextForPrompt(direct.bodyPrompt, cloudConfig);
        const finalPositive = combineFullPrompt(translatedBody.text, genderScheme);
        const dims = resolveDimensions(scheme);
        task.endpointId = endpoint.id;
        task.endpointName = endpoint.name;
        task.characterIds = direct.matchedChars.map((c) => c.id);
        task.prefixPrompt = genderScheme.prefixPrompt.trim();
        task.bodyPrompt = translatedBody.text.trim();
        task.suffixPrompt = genderScheme.suffixPrompt.trim();
        task.positivePrompt = finalPositive;
        task.negativePrompt = direct.negativePrompt;
        task.schemeName = scheme.name;
        task.model = scheme.model;
        task.sampler = scheme.sampler;
        task.steps = scheme.steps;
        task.scale = scheme.scale;
        task.width = dims.width;
        task.height = dims.height;
        task.noiseSchedule = scheme.noiseSchedule;
      task.seed = scheme.seed;
        task.promptMode = promptMode;
        task.presetName = missingLlm
          ? translatedBody.translated ? '原文直发（已自动译英 · 未配LLM）' : '原文直发（未配LLM）'
          : translatedBody.translated ? '原文直发（已自动译英 · 无预设）' : '原文直发（无预设）';
        task.fallbackReason = missingLlm
          ? '未配置 AI 接口或模型名称，已自动改用原文'
          : '未找到可用提示词预设，已自动改用原文';
        task.error = undefined;
        task.status = 'queued';
        this.extractInputs.delete(task.id);
        this.emit();
        this.pump();
        return;
      }
      task.status = 'error';
      task.error = missingLlm
        ? '请先在配置中填写 AI 接口和模型名称（或配置画风方案与生图接入点以直发原文）'
        : '请先在配置中设置提示词预设、画风方案和生图接入点';
      reportClientLog({
        category: 'openai',
        action: 'chat',
        outcome: 'error',
        source: '手动选区',
        summary: task.error,
        detail: `${chapter.title} · P${paragraphIndex + 1}`,
      });
      this.emit();
      return;
    }

    if (!scheme || !endpoint) {
      task.status = 'error';
      task.error = '请先在配置中设置画风方案和生图接入点';
      reportClientLog({
        category: 'openai',
        action: 'chat',
        outcome: 'error',
        source: '手动选区',
        summary: task.error,
        detail: `${chapter.title} · P${paragraphIndex + 1}`,
      });
      this.emit();
      return;
    }

    const rawSelection = input.selectedText.trim();
    if (!rawSelection) {
      task.status = 'error';
      task.error = '选取的正文内容为空';
      this.emit();
      return;
    }

    let extractionRunId: string | undefined;
    const runStart = createRunRecord(loadRunHistory(), {
      kind: 'illustration-prompt', bookId: book.id, chapterId: chapter.id,
      model: openaiConfig?.model || '',
      endpoint: openaiConfig?.baseUrl || '',
      inputPreview: rawSelection,
    });
    extractionRunId = runStart.record.id;
    saveRunHistory(runStart.history);
    let twinTailStoryboardEnabled = false;

    try {
      // Manual selection uses roughly 300 characters of nearby text on each side.
      // Keep the configured paragraph window, but clip the outermost paragraph when needed.
      const beforeLimit = Math.min(Math.max(0, openaiConfig?.contextBefore ?? 2), 4);
      const afterLimit = Math.min(Math.max(0, openaiConfig?.contextAfter ?? 1), 3);
      const MAX_SIDE_CHARS = 300;
      const stripTags = openaiConfig?.customStripTags ?? DEFAULT_STRIP_TAGS;
      const beforeLines: string[] = [];
      let usedBefore = 0;
      for (let i = paragraphIndex - 1; i >= Math.max(0, paragraphIndex - beforeLimit) && usedBefore < MAX_SIDE_CHARS; i -= 1) {
        const t = stripCustomXmlTags(
          applyConversion(chapter.paragraphs[i], book.conversionMode),
          stripTags
        ).trim();
        if (!t || rawSelection.includes(t)) continue;
        const remaining = MAX_SIDE_CHARS - usedBefore;
        beforeLines.unshift(t.length > remaining ? t.slice(-remaining) : t);
        usedBefore += Math.min(t.length, remaining);
      }
      const afterLines: string[] = [];
      let usedAfter = 0;
      for (let i = paragraphIndex + 1; i <= Math.min(chapter.paragraphs.length - 1, paragraphIndex + afterLimit) && usedAfter < MAX_SIDE_CHARS; i += 1) {
        const t = stripCustomXmlTags(
          applyConversion(chapter.paragraphs[i], book.conversionMode),
          stripTags
        ).trim();
        if (!t || rawSelection.includes(t)) continue;
        const remaining = MAX_SIDE_CHARS - usedAfter;
        afterLines.push(t.length > remaining ? t.slice(0, remaining) : t);
        usedAfter += Math.min(t.length, remaining);
      }
      const hasNeighborScope = beforeLimit > 0 || afterLimit > 0;
      const contextSnippet =
        [...beforeLines, ...afterLines].join('\n') ||
        (hasNeighborScope ? (input.fallbackContextSnippet || task.contextSnippet || '').trim() : '');

      const latestCharacters = this.charactersProvider();
      const activeCharacters = latestCharacters.length > 0 ? latestCharacters : characters;
      const scopedCharacters = activeCharacters.filter((c) => !c.bookId || c.bookId === book.id);

      const { direct: matchedChars, contextCandidates } = splitMatchedCharacters(
        rawSelection,
        contextSnippet,
        activeCharacters,
        book.id
      );
      const memoryStore = await loadCharacterMemory();
      const bookMemoryRecords = memoryStore.records.filter((r) => r.bookId === book.id);
      const chapterCastHint = formatChapterCastHint(bookMemoryRecords, chapter.index);
      const characterConsistencyReference = buildCharacterConsistencyReference(rawSelection, matchedChars, bookMemoryRecords);
      // Keep original text/context intact; the retired cleaning layer is no longer applied.
      const cleanedSelection = rawSelection;
      const cleanedContext = contextSnippet;
      const memoryContext = renderCharacterMemoryContext(
        recallCharacterMemories(memoryStore, book.id, chapter.index, 20)
      );
      const promptMode: PromptMode =
        scheme.preferredPromptMode ||
        (isNaturalLanguageModel(scheme.model) ? 'natural' : cloudConfig.promptMode);

      const userWishText = (input.userWish || task.userWish || '').trim();
      let rawOutput = '';
      let parsed = parseLlmPromptOutput('', stripTags);
      let firstErrMessage = '';

      {
        if (!preset) throw new Error('请先在配置中设置提示词预设');
        const compiledBase = compilePresetMessages({
          preset,
          promptMode,
          selection: cleanedSelection,
          context: cleanedContext,
          matchedCharacters: matchedChars,
          contextCandidates,
          chapterCastHint,
          scheme,
          novelClothingStylePreference: input.readerSettings?.bookClothingStylePreferences?.[input.book.id] || 'moderate',
          spatialRelationGuidanceEnabled: input.readerSettings?.spatialRelationGuidanceEnabled !== false,
        });

        if (compiledBase.length === 0) {
          throw new Error('当前提示词预设没有启用的内容块');
        }

        const compiledMessages = ensureSelectionInMessages(compiledBase, cleanedSelection, {
          contextSnippet: cleanedContext,
          userWish: userWishText,
          matchedCharacters: matchedChars,
          contextCandidates,
          chapterCastHint,
        });

        twinTailStoryboardEnabled = isTwinTailExternalPluginEnabled() && isTwinTailBaiBaiImageRequest(compiledMessages, cloudConfig.model);

        if (characterConsistencyReference.text.trim()) {
          compiledMessages.push({ role: 'user', content: characterConsistencyReference.text });
        }


        if (memoryContext.trim()) {
          compiledMessages.push({
            role: 'system',
            content: '【本书角色连续性记忆】\n' + memoryContext + '\n请保持角色固定外貌、当前服装、经历和状态连续。当前服装是最近确认的穿着状态；只有正文明确描写换装、脱下、损坏或替换时才更新，角色卡中的初始服装不得覆盖较新的服装记忆。固定纹身、疤痕、胎记、文字和符文按角色卡长期记录处理；衣物遮挡或镜头未拍到不代表它们消失。如正文明确更新，以正文为准。',
          });
        }

        const charSlotGuide = twinTailStoryboardEnabled
          ? ''
          : buildCharCaptionsInstruction(scheme.model, promptMode);
        compiledMessages.push({
          role: 'system',
          content: [
            STRICT_SCENE_BOUNDARY_INSTRUCTION,
            ...(userWishText
              ? [`用户个人喜好与额外要求（请优先遵循）：${userWishText}`]
              : []),
            twinTailStoryboardEnabled
              ? storyboardFramePolicy === 'single'
                ? '当前入口要求一个正文段落对应一张图片：严格遵循已导入预设的 images/pages 与 changes JSON schema，但 images/pages 只能包含 1 个分镜；保留原 schema，不得改写为单图 positive/negative 格式。changes 中请按原预设结构输出角色资料：field="clothing" 的 value 写可复用服装主体描述；field="tattoo" 写正文明确存在的永久纹身、淫纹、文字或符文（即使本段只是再次确认其存在）；field="appearance" 写正文明确的稳定外貌补充。yuedu 会将这些明确字段同步到自带角色卡，临时姿势、表情、裸露、魔力特效不得当作固定外貌。'
                : '当前入口是自动/批量生图：严格遵循已导入预设对 images/pages 的分镜数量要求（最多 4 帧），完整保留原 JSON schema 与 changes；不得擅自压缩为单帧或改写为单图 positive/negative 格式。changes 中请按原预设结构输出角色资料：field="clothing" 的 value 写可复用服装主体描述；field="tattoo" 写正文明确存在的永久纹身、淫纹、文字或符文（即使本段只是再次确认其存在）；field="appearance" 写正文明确的稳定外貌补充。yuedu 会将这些明确字段同步到自带角色卡，临时姿势、表情、裸露、魔力特效不得当作固定外貌。'
              : '务必直接输出有效英文绘图提示词，不要返回空内容、拒绝语或多余解释。',
            ...(charSlotGuide ? [charSlotGuide] : []),
            ...(!twinTailStoryboardEnabled
              ? [buildCharacterSyncInstruction(scopedCharacters, promptMode, {
                  priorityIds: [...matchedChars, ...contextCandidates].map((c) => c.id),
                  memoryRecords: bookMemoryRecords,
                  chapterIndex: chapter.index,
                })]
              : []),
          ].join('\n'),
        });

        const callProxy = async (
          msgs: typeof compiledMessages,
          tokens: number,
          allowJsonMode = true,
          sourceLabel = '手动选区',
          applyTwinTailStoryboardFlow = true
        ): Promise<string> => {
          let twinTailRequestId = '';
          const filtered = msgs;
          try {
            const requestTokens = Math.max(cloudConfig.maxTokens || 1600, tokens);
            // Build TwinTail's provider-specific prepared body separately for each
            // endpoint so failover across OpenAI-compatible protocols stays valid.
            const twinTailToolTransportActive =
              applyTwinTailStoryboardFlow && twinTailStoryboardEnabled && cloudConfig.twinTailToolTransportEnabled === true;
            const { response: res } = await fetchAiWithRotation(
              cloudConfig,
              (endpoint) => {
                const twinTailPrepared = prepareTwinTailClientBody({
                  protocol: endpoint.protocol,
                  baseUrl: endpoint.baseUrl,
                  apiKey: endpoint.apiKey,
                  model: endpoint.model,
                  messages: filtered as unknown as Record<string, unknown>[],
                  temperature: cloudConfig.temperature,
                  maxTokens: requestTokens,
                  reasoningEffort: cloudConfig.reasoningEffort || '',
                  jsonMode: allowJsonMode && Boolean(cloudConfig.jsonMode),
                  bookId: book.id,
                  bookTitle: book.title,
                  chapterId: chapter.id,
                  chapterIndex: chapter.index,
                  presetId: preset?.id,
                  caller: sourceLabel,
                  twinTailToolTransport: twinTailToolTransportActive,
                  twinTailBaiBaiImageMaxTokens: cloudConfig.twinTailBaiBaiImageMaxTokens,
                  bypassTwinTail: !applyTwinTailStoryboardFlow,
                });
                twinTailRequestId = twinTailPrepared.requestId;
                return {
                  baseUrl: endpoint.baseUrl,
                  protocol: endpoint.protocol,
                  apiKey: endpoint.apiKey,
                  model: endpoint.model,
                  messages: filtered,
                  temperature: cloudConfig.temperature,
                  maxTokens: requestTokens,
                  reasoningEffort: cloudConfig.reasoningEffort || '',
                  jsonMode: allowJsonMode && Boolean(cloudConfig.jsonMode),
                  twinTailPreparedBody: twinTailPrepared?.body,
                  twinTailRequestId: twinTailPrepared.requestId,
                  twinTailToolTransportEnabled: twinTailToolTransportActive,
                  twinTailStoryboardRequest: twinTailStoryboardEnabled && applyTwinTailStoryboardFlow,
                };
              },
              sourceLabel
            );
            const data = (await res.json()) as { content?: string; error?: string };
            if (!res.ok) {
              throw new Error(data.error || `提炼提示词失败 (${res.status})`);
            }
            const providerContent = data.content || '';
            const decodedContent = twinTailRequestId
              ? processTwinTailResponse(twinTailRequestId, providerContent)
              : providerContent;
            return decodedContent.trim();
          } catch (error) {
            throw error;
          }
        };

        try {
          rawOutput = await callProxy(compiledMessages, 2400, true, '手动选区');
          parsed = parseLlmPromptOutput(rawOutput, stripTags, promptMode === 'natural');
        } catch (firstErr) {
          firstErrMessage = firstErr instanceof Error ? firstErr.message : '首次提炼失败';
          // Retry once with simplified direct prompt below
        }

        if (parsed.rejectedReason) {
          throw new Error(parsed.rejectedReason);
        }

        // Never retry a malformed TwinTail storyboard with yuedu's generic single-image prompt.
        // That fallback changes the output contract and can silently turn a multi-frame request
        // into one ordinary illustration.
        if (twinTailStoryboardEnabled) {
          const firstStoryboard = parseTwinTailStoryboardOutput(rawOutput, promptMode === 'natural');
          const storyboardError = validateTwinTailStoryboard(firstStoryboard);
          if (storyboardError) {
            throw new Error(firstErrMessage
              ? `TwinTail 分镜请求失败：${firstErrMessage}；${storyboardError}`
              : storyboardError);
          }
        }

        if (!parsed.positive && !(twinTailStoryboardEnabled && parseTwinTailStoryboardOutput(rawOutput, promptMode === 'natural'))) {
          const modeHint =
            promptMode === 'tags'
              ? '只写英文 Danbooru 标签（逗号分隔，不要写自然语言句子）'
              : '先写英文 Danbooru 标签（逗号分隔），再为画面与每个角色额外写 1 段简短英文自然语言描述';
          const fallbackMessages: typeof compiledMessages = [
            {
              role: 'system',
              content: [
                STRICT_SCENE_BOUNDARY_INSTRUCTION,
                CHARACTER_VISUAL_DETAIL_INSTRUCTION,
                `你是轻小说插画提示词师。请严格依此规则输出，${modeHint}。`,
                ...(userWishText ? [`用户个人喜好：${userWishText}`] : []),
                '严禁返回空内容或解释。',
              ].join('\n'),
            },
            {
              role: 'user',
              content: [
                ...(matchedChars.length > 0
                  ? [`【本段直接出现的角色（优先入画）】\n${matchedChars.map((c) => (c.note?.trim() ? `${c.name}（${c.note.trim()}）: ${c.appearanceTags}` : `${c.name}: ${c.appearanceTags}`)).join('\n')}`]
                  : []),
                ...(contextCandidates.length > 0
                  ? [`【前后文候选角色（仅用于确认代词/称呼，未在本段出场禁止画入）】\n${contextCandidates.map((c) => (c.note?.trim() ? `${c.name}（${c.note.trim()}）: ${c.appearanceTags}` : `${c.name}: ${c.appearanceTags}`)).join('\n')}`]
                  : []),
                `【本次目标正文（优先级最高）】\n${rawSelection}`,
                ...(contextSnippet
                  ? [`【前后文参考（仅用于确认人称与延续状态，勿把其中其他动作或场景画入）】\n${contextSnippet}`]
                  : []),
              ]
                .join('\n\n')
                .slice(0, 3800),
            },
            ...(characterConsistencyReference.text
              ? [{ role: 'user' as const, content: characterConsistencyReference.text }]
              : []),
          ];
          rawOutput = await callProxy(fallbackMessages, 2200, false, '手动重试');
          parsed = parseLlmPromptOutput(rawOutput, stripTags, promptMode === 'natural');
        }

        if (parsed.rejectedReason) {
          throw new Error(parsed.rejectedReason);
        }

        if (input.readerSettings?.ageBodyConsistencyEnabled !== false && characterConsistencyReference.hasExplicitAgeOrBodyFacts && rawOutput.trim()) {
          try {
            const auditMessages = buildCharacterConsistencyAuditMessages(characterConsistencyReference.text, rawOutput);
            const auditedOutput = await callProxy(
              auditMessages as typeof compiledMessages,
              6000,
              true,
              '角色年龄体型一致性复核',
              false
            );
            const correctedOutput = mergeCharacterConsistencyCorrection(rawOutput, auditedOutput, twinTailStoryboardEnabled);
            if (correctedOutput) {
              const previousOutput = rawOutput;
              rawOutput = correctedOutput;
              parsed = parseLlmPromptOutput(rawOutput, stripTags, promptMode === 'natural');
              if (twinTailStoryboardEnabled && !validateTwinTailStoryboard(parseTwinTailStoryboardOutput(rawOutput, promptMode === 'natural'))) {
                console.info('[yuedu:character-consistency]', { requestId: task.id, outcome: 'corrected', mode: 'storyboard' });
              } else if (!twinTailStoryboardEnabled && parsed.positive) {
                console.info('[yuedu:character-consistency]', { requestId: task.id, outcome: rawOutput === previousOutput ? 'unchanged' : 'corrected', mode: 'single' });
              } else {
                rawOutput = previousOutput;
                parsed = parseLlmPromptOutput(rawOutput, stripTags, promptMode === 'natural');
                console.warn('[yuedu:character-consistency]', { requestId: task.id, outcome: 'discarded-invalid-correction' });
              }
            } else {
              console.info('[yuedu:character-consistency]', { requestId: task.id, outcome: 'no-valid-correction', mode: twinTailStoryboardEnabled ? 'storyboard' : 'single' });
            }
          } catch (error) {
            console.warn('[yuedu:character-consistency]', {
              requestId: task.id,
              outcome: 'audit-failed-original-preserved',
              error: error instanceof Error ? error.message : String(error),
            });
          }
        }

        if (!parsed.positive && !(twinTailStoryboardEnabled && parseTwinTailStoryboardOutput(rawOutput, promptMode === 'natural'))) {
          throw new Error(
            firstErrMessage
              ? `模型多次返回空内容（首次原因：${firstErrMessage}）`
              : '模型多次返回空内容（空回），请稍后重试或切换模型'
          );
        }


      }

      // Fixed lettering/tattoos/marks use a separate review-only path. They are never
      // merged by the ordinary character-card auto-sync handler.
      const visualTextDrafts = input.previewOnly || twinTailStoryboardEnabled
        ? []
        : parseVisualTextChangesFromRaw(rawOutput, scopedCharacters, book.id);
      console.info('[yuedu:character-sync]', {
        stage: 'visual-text-review',
        requestId: task.id,
        bookId: book.id,
        candidateCount: visualTextDrafts.length,
        result: visualTextDrafts.length > 0 ? 'queued-for-review' : 'none',
      });
      if (visualTextDrafts.length > 0) {
        this.visualTextChangesHandler(book.id, visualTextDrafts);
      }

      // TwinTail's explicit changes[] entries and images[].characters[].tag are converted
      // into conservative built-in character-card drafts; transient image states are filtered.
      const ordinaryCharDrafts = input.previewOnly || twinTailStoryboardEnabled ? [] : parseCharacterUpdatesFromRaw(rawOutput, scopedCharacters);
      const twinTailCharDrafts = input.previewOnly || !twinTailStoryboardEnabled ? [] : parseTwinTailCharacterAppearanceUpdates(rawOutput, scopedCharacters);
      const charDrafts = [...ordinaryCharDrafts, ...twinTailCharDrafts];
      const hasCharacterUpdateField = (() => {
        try {
          const parsed = JSON.parse(rawOutput.slice(rawOutput.indexOf('{'), rawOutput.lastIndexOf('}') + 1));
          return Array.isArray(parsed?.characters);
        } catch {
          return false;
        }
      })();
      console.info('[yuedu:character-sync]', {
        stage: 'parsed',
        requestId: task.id,
        bookId: book.id,
        source: input.previewOnly ? 'preview' : twinTailStoryboardEnabled ? 'twintail-image-characters' : 'ai-extraction',
        enabled: !input.previewOnly,
        responseHasCharacters: hasCharacterUpdateField,
        twinTailImageCharacterCandidateCount: twinTailCharDrafts.length,
        ordinaryCandidateCount: ordinaryCharDrafts.length,
        candidateCount: charDrafts.length,
        rejectedOrAbsent: charDrafts.length === 0,
      });
      recordClientDiagnostic({ source: '角色卡同步', stage: 'parsed', outcome: charDrafts.length ? 'success' : 'empty', requestId: task.id, bookId: book.id, summary: charDrafts.length ? '角色外貌候选已解析' : '本次没有可写入的角色外貌信息', detail: 'TwinTail 候选 ' + twinTailCharDrafts.length + '；普通提炼候选 ' + ordinaryCharDrafts.length + (input.previewOnly ? '；预览任务不写入角色卡' : '') });
      const nextMemoryBeforeSync = charDrafts.length > 0 ? await loadCharacterMemory() : null;
      const lockedCharacterIds = nextMemoryBeforeSync
        ? nextMemoryBeforeSync.records
            .filter((record) => record.bookId === book.id && record.locked)
            .map((record) => record.characterId)
        : [];
      let syncedCharIds: string[] = [];
      if (charDrafts.length > 0) {
        try {
          syncedCharIds = this.characterUpdatesHandler(book.id, charDrafts, lockedCharacterIds, task.id);
          console.info('[yuedu:character-sync]', {
            stage: 'merge-result',
            requestId: task.id,
            bookId: book.id,
            candidateCount: charDrafts.length,
            matchedOrSavedCount: syncedCharIds.length,
            lockedCount: lockedCharacterIds.length,
            result: syncedCharIds.length > 0 ? 'handler-completed' : 'unchanged-or-filtered',
          });
        } catch (error) {
          console.error('[yuedu:character-sync]', {
            stage: 'merge-failed',
            requestId: task.id,
            bookId: book.id,
            candidateCount: charDrafts.length,
            error: error instanceof Error ? error.message : String(error),
          });
          throw error;
        }
      }
      if (charDrafts.length > 0 && nextMemoryBeforeSync) {
        let nextMemory = nextMemoryBeforeSync;
        const refreshedCharacters = this.charactersProvider();
        charDrafts.forEach((draft, index) => {
          const name = draft.name.trim().toLowerCase();
          const matched = refreshedCharacters.find((c) =>
            c.id === draft.matchedExistingId ||
            c.name.trim().toLowerCase() === name ||
            c.aliases.some((alias) => alias.trim().toLowerCase() === name)
          );
          const character: CharacterCard = matched || {
            id: draft.matchedExistingId || syncedCharIds[index] || 'memory-character-' + book.id + '-' + index,
            name: draft.name, aliases: draft.aliases, appearanceTags: draft.appearanceTags,
            bookId: book.id, note: draft.note,
          };
          nextMemory = upsertCharacterMemory(nextMemory, {
            bookId: book.id, character, chapterId: chapter.id, chapterIndex: chapter.index,
            source: 'extraction',
            changes: {
              appearance: draft.appearanceTags,
              ...(draft.gender ? { gender: draft.gender } : {}),
              ...(draft.personality ? { personality: draft.personality } : {}),
              ...(draft.history ? { history: draft.history } : draft.note ? { history: draft.note } : {}),
              ...(draft.status ? { status: draft.status } : {}),
            },
            summary: '从正文提取或更新角色设定',
          });
        });
        await saveCharacterMemory(nextMemory);
      }
      const finalCharIds = Array.from(
        new Set([...matchedChars.map((c) => c.id), ...syncedCharIds])
      );

      // Only TwinTail BaiBai-Image requests may fan out into multiple image jobs.
      const parsedStoryboard = twinTailStoryboardEnabled ? parseTwinTailStoryboardOutput(rawOutput, promptMode === 'natural') : null;
      const storyboard = twinTailStoryboardEnabled
        ? applyTwinTailStoryboardFramePolicy(parsedStoryboard, storyboardFramePolicy)
        : null;
      const storyboardValidationError = twinTailStoryboardEnabled
        ? validateTwinTailStoryboard(storyboard)
        : null;
      if (storyboardValidationError) throw new Error(storyboardValidationError);
      if (storyboard && storyboard.frames.length > 0) {
        const batchId = `storyboard-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
        const frameTasks: QueueTask[] = storyboard.frames.map((frame, frameIndex) => {
          const cleanedFramePositive = frame.positive;
          const frameParsed = parseLlmPromptOutput(JSON.stringify(frame.raw), stripTags, promptMode === 'natural');
          const rawFrameNegative = frame.negative || frameParsed.negative;
          const cleanedFrameNegative = rawFrameNegative;
          const cleanedFrameCaptions = frameParsed.charCaptions
            ?.map((slot) => ({
              ...slot,
              caption: slot.caption,
              ...(slot.negative
                ? { negative: slot.negative }
                : {}),
            }))
            .filter((slot) => slot.caption.trim().length > 0);
          // A fixed scheme aspect is authoritative for every frame; only auto schemes may use TwinTail's per-frame suggestion.
          const frameDims = resolveDimensions(scheme, frameParsed.aspect);
          const frameBody = cleanedFramePositive.trim();
          const frameHasMale = Boolean(cleanedFrameCaptions?.some((slot) => /\b(?:boy|male|man|gentleman)\b/i.test(slot.caption)));
          const frameScheme = removeFemaleSpecificSchemeTagsForMaleCharacters(scheme, frameHasMale);
          return {
            ...task,
            id: `job-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}-${frameIndex}`,
            status: 'queued',
            paragraphIndex,
            endpointId: endpoint.id,
            endpointName: endpoint.name,
            characterIds: finalCharIds,
            prefixPrompt: frameScheme.prefixPrompt.trim(),
            bodyPrompt: frameBody,
            suffixPrompt: frameScheme.suffixPrompt.trim(),
            positivePrompt: combineFullPrompt(frameBody, frameScheme),
            negativePrompt: [scheme.negativePrompt, cleanedFrameNegative].map((s) => s.trim()).filter(Boolean).join(', '),
            charCaptions: cleanedFrameCaptions && cleanedFrameCaptions.length > 0 ? cleanedFrameCaptions : undefined,
            schemeName: scheme.name,
            model: scheme.model,
            sampler: scheme.sampler,
            steps: scheme.steps,
            scale: scheme.scale,
            width: frameDims.width,
            height: frameDims.height,
            noiseSchedule: scheme.noiseSchedule,
            seed: scheme.seed,
            ...(input.previewOnly ? { previewOnly: true, previewSchemeId: scheme?.id } : {}),
            contextSnippet,
            promptMode,
            presetName: preset?.name || '双马尾柏宝绘分镜',
            fallbackReason: undefined,
            error: undefined,
            createdAt: Date.now() + frameIndex,
            storyboardBatchId: batchId,
            storyboardFrameIndex: frameIndex,
            storyboardFrameCount: storyboard.frames.length,
            storyboardFrameLabel: frame.position || frame.caption || `P${frameIndex + 1}`,
            storyboardChanges: storyboard.changes,
          };
        });
        this.tasks = [...frameTasks, ...this.tasks.filter((item) => item.id !== task.id)];
        this.extractInputs.delete(task.id);
        if (extractionRunId) {
          saveRunHistory(finishRunRecord(loadRunHistory(), extractionRunId, {
            status: 'success',
            outputPreview: `TwinTail storyboard: ${frameTasks.length} frames`,
            attempts: 1,
          }));
        }
        this.emit();
        this.pump();
        return;
      }

      const cleanedPositive = parsed.positive;
      const cleanedNegative = parsed.negative;
      const cleanedCharCaptions = parsed.charCaptions
        ?.map((slot) => ({
          ...slot,
          caption: slot.caption,
          ...(slot.negative
            ? { negative: slot.negative }
            : {}),
        }))
        .filter((slot) => slot.caption.trim().length > 0);
      const hasMaleCaption = Boolean(cleanedCharCaptions?.some((slot) => /\b(?:boy|male|man|gentleman)\b/i.test(slot.caption)));
      const promptScheme = removeFemaleSpecificSchemeTagsForMaleCharacters(scheme, hasMaleCaption);
      const finalPositive = combineFullPrompt(cleanedPositive, promptScheme);
      const finalNegative = [scheme.negativePrompt, cleanedNegative]
        .map((s) => s.trim())
        .filter(Boolean)
        .join(', ');
      const dims = resolveDimensions(scheme, parsed.aspect);

      task.endpointId = endpoint.id;
      task.endpointName = endpoint.name;
      task.characterIds = finalCharIds;
      task.prefixPrompt = promptScheme.prefixPrompt.trim();
      task.bodyPrompt = cleanedPositive.trim();
      task.suffixPrompt = promptScheme.suffixPrompt.trim();
      task.positivePrompt = finalPositive;
      task.negativePrompt = finalNegative;
      task.charCaptions =
        cleanedCharCaptions && cleanedCharCaptions.length > 0 ? cleanedCharCaptions : undefined;
      task.schemeName = scheme.name;
      task.model = scheme.model;
      task.sampler = scheme.sampler;
      task.steps = scheme.steps;
      task.scale = scheme.scale;
      task.width = dims.width;
      task.height = dims.height;
      task.noiseSchedule = scheme.noiseSchedule;
      task.seed = scheme.seed;
      task.contextSnippet = contextSnippet;
      task.promptMode = promptMode;
      task.presetName = preset?.name || '云端提示词生成';
      task.fallbackReason = undefined;
      task.error = undefined;
      task.status = 'queued';

      this.extractInputs.delete(task.id);
      if (extractionRunId) saveRunHistory(finishRunRecord(loadRunHistory(), extractionRunId, { status: 'success', outputPreview: rawOutput, attempts: 1 }));
      this.emit();
      this.pump();
    } catch (err) {
      const reason = err instanceof Error ? err.message : '提炼提示词失败';
      if (twinTailStoryboardEnabled) {
        task.status = 'error';
        task.error = reason;
        if (extractionRunId) saveRunHistory(finishRunRecord(loadRunHistory(), extractionRunId, { status: 'error', error: reason, attempts: 1 }));
        this.emit();
        return;
      }
      const fallbackText = (input.selectedText || task.rawSelection || '').trim();
      if (fallbackText && scheme && endpoint) {
        const latestCharacters = this.charactersProvider();
        const activeCharacters = latestCharacters.length > 0 ? latestCharacters : characters;
        const { direct: directErr, contextCandidates: ctxErr } = splitMatchedCharacters(
          fallbackText,
          task.contextSnippet || '',
          activeCharacters,
          book.id
        );
        const matchedChars =
          directErr.length > 0
            ? directErr
            : /[她他]/.test(fallbackText)
              ? ctxErr
              : [];
        const promptMode: PromptMode =
          scheme.preferredPromptMode ||
          (isNaturalLanguageModel(scheme.model) ? 'natural' : openaiConfig?.promptMode || 'tags');
        const genderScheme = removeFemaleSpecificSchemeTagsForMaleCharacters(scheme, matchedChars.some(isProbablyMaleOnlyCharacter));
        const direct = buildDirectRawPrompt({
          rawText: fallbackText,
          matchedChars,
          scheme,
          promptMode,
          audience: 'neutral',
          userWish: (input.userWish || task.userWish || '').trim(),
        });
        const translatedBody = await translateRawTextForPrompt(direct.bodyPrompt, cloudConfig);
        const finalPositive = combineFullPrompt(translatedBody.text, genderScheme);
        const dims = resolveDimensions(scheme);
        task.endpointId = endpoint.id;
        task.endpointName = endpoint.name;
        task.characterIds = direct.matchedChars.map((c) => c.id);
        task.prefixPrompt = genderScheme.prefixPrompt.trim();
        task.bodyPrompt = translatedBody.text.trim();
        task.suffixPrompt = genderScheme.suffixPrompt.trim();
        task.positivePrompt = finalPositive;
        task.negativePrompt = direct.negativePrompt;
        task.charCaptions = undefined;
        task.schemeName = scheme.name;
        task.model = scheme.model;
        task.sampler = scheme.sampler;
        task.steps = scheme.steps;
        task.scale = scheme.scale;
        task.width = dims.width;
        task.height = dims.height;
        task.noiseSchedule = scheme.noiseSchedule;
      task.seed = scheme.seed;
        task.promptMode = promptMode;
        task.presetName = translatedBody.translated ? '原文直发（已自动译英 · 提炼兜底）' : '原文直发（提炼失败兜底）';
        task.fallbackReason = reason;
        task.error = undefined;
        task.status = 'queued';
        this.extractInputs.delete(task.id);
        if (extractionRunId) {
          saveRunHistory(
            finishRunRecord(loadRunHistory(), extractionRunId, {
              status: 'success',
              outputPreview: `fallback-direct-raw: ${direct.positivePrompt.slice(0, 180)}`,
              error: `已降级为原文直发（原原因：${reason}）`,
              attempts: 1,
            })
          );
        }
        reportClientLog({
          category: 'openai',
          action: 'chat',
          outcome: 'empty',
          source: '后台兜底',
          model: openaiConfig?.model,
          summary: `提炼失败/空回，已自动改用选中段原文生图`,
          detail: reason,
        });
        this.emit();
        this.pump();
        return;
      }
      task.status = 'error';
      task.error = reason;
      if (extractionRunId) saveRunHistory(finishRunRecord(loadRunHistory(), extractionRunId, { status: 'error', error: task.error, attempts: 1 }));
      this.emit();
    }
  }

  removeTask(id: string) {
    const keep = this.tasks.filter((t) => t.id !== id || t.status === 'running' || t.status === 'preparing');
    if (keep.length !== this.tasks.length) {
      this.extractInputs.delete(id);
    }
    this.tasks = keep;
    this.emit();
  }

  clearFinished() {
    const next: QueueTask[] = [];
    for (const t of this.tasks) {
      if (t.status === 'preparing' || t.status === 'queued' || t.status === 'running') {
        next.push(t);
      } else {
        this.extractInputs.delete(t.id);
      }
    }
    this.tasks = next;
    this.emit();
  }

  retryTask(id: string) {
    const found = this.tasks.find((t) => t.id === id);
    if (!found || found.status !== 'error') return;
    found.error = undefined;
    found.attemptedEndpointIds = [];
    if (this.extractInputs.has(id) || !found.positivePrompt.trim()) {
      found.status = 'preparing';
      this.emit();
      void this.runExtraction(found);
      return;
    }
    found.status = 'queued';
    this.emit();
    this.pump();
  }

  private getCompatibleEndpoints(task: QueueTask, endpoints: ImageEndpoint[]): ImageEndpoint[] {
    const enabled = endpoints.filter((ep) => ep.enabled && ep.url.trim());
    const requested = task.previewOnly
      ? enabled.find((ep) => ep.id === task.endpointId)
      : enabled.find((ep) => ep.id === task.endpointId) || enabled[0];
    if (!requested) return [];
    const supportsModel = (ep: ImageEndpoint) => {
      const supported = ep.supportedModels?.map((m) => m.trim()).filter(Boolean) || [];
      return supported.length === 0 || supported.includes(task.model);
    };
    // A style preview is an endpoint diagnostic: never silently route it to
    // another compatible provider, even when rotation/failover is enabled.
    if (task.previewOnly) return supportsModel(requested) ? [requested] : [];
    const preferred = supportsModel(requested)
      ? requested
      : enabled.find((ep) => ep.payloadFormat === requested.payloadFormat && supportsModel(ep));
    if (!preferred) return [];
    const compatible = enabled.filter((ep) =>
      ep.payloadFormat === preferred.payloadFormat &&
      supportsModel(ep) &&
      (ep.id === preferred.id || ep.rotationEnabled === true)
    );
    return [preferred, ...compatible.filter((ep) => ep.id !== preferred.id)];
  }

  private selectEndpoint(
    task: QueueTask,
    endpoints: ImageEndpoint[],
    candidatePool?: ImageEndpoint[]
  ): ImageEndpoint | undefined {
    const mode = this.routingModeProvider();
    const all = this.getCompatibleEndpoints(task, endpoints);
    if (mode === 'single') {
      const primary = all[0];
      if (!primary || (task.attemptedEndpointIds || []).includes(primary.id)) return undefined;
      if (candidatePool && !candidatePool.some((ep) => ep.id === primary.id)) return undefined;
      return primary;
    }
    const compatible = (candidatePool || all)
      .filter((ep) => !(task.attemptedEndpointIds || []).includes(ep.id));
    if (compatible.length === 0) return undefined;
    if (compatible.length === 1) return compatible[0];
    if (mode === 'priority') return [...compatible].sort((a, b) => (a.priority ?? 100) - (b.priority ?? 100))[0];
    if (mode === 'random') return compatible[Math.floor(Math.random() * compatible.length)];
    const key = `${all[0]?.payloadFormat || 'unknown'}:${task.model.toLowerCase()}`;
    const cursor = this.roundRobinCursor.get(key) || 0;
    this.roundRobinCursor.set(key, cursor + 1);
    return compatible[cursor % compatible.length];
  }

  private pump() {
    const endpoints = this.endpointsProvider();
    const now = Date.now();
    for (const task of [...this.tasks].reverse()) {
      if (task.status !== 'queued') continue;
      const allCompatible = this.getCompatibleEndpoints(task, endpoints);
      const routingPool = this.routingModeProvider() === 'single'
        ? allCompatible.slice(0, 1)
        : allCompatible;
      const compatible = routingPool.filter((ep) => !(task.attemptedEndpointIds || []).includes(ep.id));
      if (compatible.length === 0) {
        task.status = 'error';
        task.error = task.attemptedEndpointIds?.length
          ? '所有兼容的生图 API 均已尝试失败，请检查接口配置或手动重试'
          : '未找到可用或兼容当前模型的生图接入点';
        this.emit();
        continue;
      }

      // Prefer endpoints that are both out of cooldown and below their concurrency limit.
      const available = compatible.filter((ep) => {
        const limit = Math.max(1, Math.min(8, Number(ep.concurrency) || 1));
        const running = this.activePerEndpoint.get(ep.id) || 0;
        return running < limit && (this.endpointCooldownUntil.get(ep.id) || 0) <= now;
      });
      if (available.length === 0) {
        const earliestCooldown = compatible
          .map((ep) => ({ id: ep.id, until: this.endpointCooldownUntil.get(ep.id) || 0 }))
          .filter((item) => item.until > now)
          .sort((a, b) => a.until - b.until)[0];
        if (earliestCooldown && !this.endpointCooldownTimers.has(earliestCooldown.id)) {
          const waitMs = Math.max(250, earliestCooldown.until - now);
          const timer = window.setTimeout(() => {
            this.endpointCooldownTimers.delete(earliestCooldown.id);
            this.pump();
          }, waitMs);
          this.endpointCooldownTimers.set(earliestCooldown.id, timer);
        }
        continue;
      }

      const endpoint = this.selectEndpoint(task, endpoints, available);
      if (!endpoint) continue;

      task.endpointId = endpoint.id;
      task.endpointName = endpoint.name;
      this.runTask(task, endpoint);
    }
  }

  private async runTask(task: QueueTask, endpoint: ImageEndpoint) {
    task.status = 'running';
    const currentCount = this.activePerEndpoint.get(endpoint.id) || 0;
    this.activePerEndpoint.set(endpoint.id, currentCount + 1);
    const imageRun = createRunRecord(loadRunHistory(), {
      kind: 'image-generation', bookId: task.bookId, chapterId: task.chapterId,
      model: task.model, endpoint: endpoint.url, inputPreview: task.positivePrompt,
    });
    saveRunHistory(imageRun.history);
    this.emit();

    let lastHttpStatus = 0;
    let attemptsUsed = 0;
    try {
      const maxAttempts = 2;
      let finalPayload: { imageDataUrl?: string; seed?: number; error?: string } | null = null;

      for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        attemptsUsed = attempt + 1;
        const response = await fetch('/api/proxy/image', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-log-source': encodeURIComponent('生图队列'),
          },
          body: JSON.stringify({
            endpointUrl: endpoint.url,
            apiKey: endpoint.apiKey,
            authHeaderMode: endpoint.authHeaderMode,
            payloadFormat: endpoint.payloadFormat,
            prompt: task.positivePrompt,
            negativePrompt: task.negativePrompt,
            model: task.model,
            width: task.width,
            height: task.height,
            steps: task.steps,
            scale: task.scale,
            sampler: task.sampler,
            noiseSchedule: task.noiseSchedule,
            seed: task.seed,
            ...(task.charCaptions && task.charCaptions.length > 0
              ? { charCaptions: task.charCaptions }
              : {}),
          }),
        });

        lastHttpStatus = response.status;
        const payload = (await response.json()) as {
          imageDataUrl?: string;
          seed?: number;
          error?: string;
        };

        if (response.ok && payload.imageDataUrl) {
          finalPayload = payload;
          break;
        }

        const errMsg = payload.error || `生图失败 (${response.status})`;
        const isRateLimited =
          response.status === 429 ||
          response.status === 503 ||
          /\((?:429|503)\)|请求受限|队列已满|too many requests/i.test(errMsg);

        if (isRateLimited) {
          const secMatch = errMsg.match(/(\d+)\s*s/i);
          const waitSec = secMatch ? Math.max(2, Math.min(15, Number(secMatch[1]))) : 4;
          const waitMs = waitSec * 1000;
          this.endpointCooldownUntil.set(endpoint.id, Date.now() + waitMs);
          if (attempt < maxAttempts - 1) {
            await new Promise((resolve) => window.setTimeout(resolve, waitMs));
            continue;
          }
        }
        throw new Error(errMsg);
      }

      if (!finalPayload?.imageDataUrl) {
        throw new Error('生图接口未返回有效图片');
      }

      const compressed = await compressImageDataUrl(finalPayload.imageDataUrl, {
        format: 'webp',
        quality: 0.84,
        keepSmallerOnly: true,
      });

      const illustration: Illustration = {
        id: `ill-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
        bookId: task.bookId,
        chapterId: task.chapterId,
        chapterIndex: task.chapterIndex,
        chapterTitle: task.chapterTitle,
        paragraphIndex: task.paragraphIndex,
        characterIds: task.characterIds,
        imageDataUrl: compressed.dataUrl,
        createdAt: Date.now(),
        recipe: {
          positivePrompt: task.positivePrompt,
          ...(task.prefixPrompt !== undefined ? { prefixPrompt: task.prefixPrompt } : {}),
          ...(task.bodyPrompt !== undefined ? { bodyPrompt: task.bodyPrompt } : {}),
          ...(task.suffixPrompt !== undefined ? { suffixPrompt: task.suffixPrompt } : {}),
          negativePrompt: task.negativePrompt,
          ...(task.charCaptions && task.charCaptions.length > 0
            ? { charCaptions: task.charCaptions }
            : {}),
          rawSelection: task.rawSelection,
          contextSnippet: task.contextSnippet,
          model: task.model,
          endpointName: endpoint.name,
          endpointId: endpoint.id,
          schemeName: task.schemeName,
          sampler: task.sampler,
          steps: task.steps,
          scale: task.scale,
          width: task.width,
          height: task.height,
          seed: typeof finalPayload.seed === 'number' ? finalPayload.seed : task.seed || 0,
          promptMode: task.promptMode,
          presetName: task.presetName,
          ...(task.fallbackReason ? { fallbackReason: task.fallbackReason } : {}),
          ...(task.userWish ? { userWish: task.userWish } : {}),
          ...(task.storyboardChanges !== undefined ? { storyboardChanges: task.storyboardChanges } : {}),
          ...(task.storyboardBatchId ? { storyboardBatchId: task.storyboardBatchId } : {}),
          ...(task.storyboardFrameIndex !== undefined ? { storyboardFrameIndex: task.storyboardFrameIndex } : {}),
          ...(task.storyboardFrameCount !== undefined ? { storyboardFrameCount: task.storyboardFrameCount } : {}),
          ...(task.storyboardFrameLabel ? { storyboardFrameLabel: task.storyboardFrameLabel } : {}),
        },
      };

      if (!task.previewOnly) {
        await saveIllustration(illustration);
        // Illustration history is secondary metadata: only record after the image
        // is durably saved, and never let a memory write failure fail the image task.
        try {
          const chapterRef: Chapter = {
            id: task.chapterId,
            bookId: task.bookId,
            index: task.chapterIndex,
            title: task.chapterTitle,
            paragraphs: [],
          };
          const summary = (task.rawSelection || task.bodyPrompt || task.positivePrompt || '')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 400);
          if (summary) {
            await appendSavedIllustrationToChapterMemory(chapterRef, {
              id: illustration.id,
              paragraphIndex: task.paragraphIndex,
              summary,
              createdAt: illustration.createdAt,
            });
          }
        } catch {
          // The saved image remains successful even if its optional memory update fails.
        }
      }
      task.status = 'done';
      task.resultId = illustration.id;
      saveRunHistory(finishRunRecord(loadRunHistory(), imageRun.record.id, { status: 'success', outputPreview: 'illustration:' + illustration.id, attempts: attemptsUsed }));
      this.emit(illustration);
    } catch (err) {
      const reason = err instanceof Error ? err.message : '未知生图错误';
      const attempted = new Set(task.attemptedEndpointIds || []);
      attempted.add(endpoint.id);
      task.attemptedEndpointIds = Array.from(attempted);
      // Only fail over on explicit auth/rate-limit/unavailable responses. Ambiguous
      // network failures are not retried elsewhere because the provider may have accepted the job.
      const canFailOver = [401, 403, 429, 503].includes(lastHttpStatus) || /请求受限|队列已满|too many requests/i.test(reason);
      const failoverPool = this.getCompatibleEndpoints(task, this.endpointsProvider());
      const routableFailoverPool = this.routingModeProvider() === 'single'
        ? failoverPool.slice(0, 1)
        : failoverPool;
      const hasAnotherEndpoint = routableFailoverPool.some((candidate) => !attempted.has(candidate.id));
      saveRunHistory(finishRunRecord(loadRunHistory(), imageRun.record.id, {
        status: 'error', error: reason, attempts: Math.max(1, attemptsUsed),
      }));
      if (canFailOver && hasAnotherEndpoint) {
        task.status = 'queued';
        task.error = `${endpoint.name} 失败（HTTP ${lastHttpStatus}），正在切换兼容 API：${reason}`;
      } else {
        task.status = 'error';
        task.error = reason;
      }
      this.emit();
    } finally {
      const updated = Math.max(0, (this.activePerEndpoint.get(endpoint.id) || 1) - 1);
      this.activePerEndpoint.set(endpoint.id, updated);
      this.pump();
    }
  }
}

export const imageQueue = new ImageQueueManager();
