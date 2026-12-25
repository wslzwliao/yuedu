import { isNaturalLanguageModel } from '../defaults';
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
  ReplaceRule,
} from '../types';
import {
  buildCharacterSyncInstruction,
  parseCharacterUpdatesFromRaw,
  type ExtractedCharacterDraft,
} from './characterExtractor';
import { saveIllustration } from './db';
import { compressImageDataUrl } from './imageCompress';
import {
  combineFullPrompt,
  compilePresetMessages,
  matchCharactersInText,
  parseLlmPromptOutput,
  resolveDimensions,
} from './promptBuilder';
import { transformNovelText } from './textEngine';

type Listener = (tasks: QueueTask[], newIllustration?: Illustration) => void;

export interface BackgroundExtractInput {
  book: Book;
  chapter: Chapter;
  paragraphIndex: number;
  selectedText: string;
  preset?: PromptPreset;
  scheme?: ImageScheme;
  endpoint?: ImageEndpoint;
  characters: CharacterCard[];
  replaceRules: ReplaceRule[];
}

class ImageQueueManager {
  private tasks: QueueTask[] = [];
  private extractInputs = new Map<string, BackgroundExtractInput>();
  private activePerEndpoint = new Map<string, number>();
  private endpointsProvider: () => ImageEndpoint[] = () => [];
  private openAiConfigProvider: () => OpenAiConfig | null = () => null;
  private charactersProvider: () => CharacterCard[] = () => [];
  private characterUpdatesHandler: (
    bookId: string,
    drafts: ExtractedCharacterDraft[]
  ) => string[] = () => [];
  private listeners = new Set<Listener>();

  setEndpointsProvider(provider: () => ImageEndpoint[]) {
    this.endpointsProvider = provider;
  }

  setOpenAiConfigProvider(provider: () => OpenAiConfig | null) {
    this.openAiConfigProvider = provider;
  }

  setCharactersProvider(provider: () => CharacterCard[]) {
    this.charactersProvider = provider;
  }

  setCharacterUpdatesHandler(
    handler: (bookId: string, drafts: ExtractedCharacterDraft[]) => string[]
  ) {
    this.characterUpdatesHandler = handler;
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
    const rawSelection =
      selectedText.trim() ||
      transformNovelText(
        chapter.paragraphs[paragraphIndex] || '',
        input.replaceRules,
        book.conversionMode,
        book.id,
        true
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
      rawSelection,
      promptMode: initialMode,
      presetName: preset?.name,
      createdAt: Date.now(),
    };

    this.extractInputs.set(task.id, { ...input, selectedText: rawSelection });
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

    const openaiConfig = this.openAiConfigProvider();
    if (!openaiConfig || !openaiConfig.baseUrl.trim() || !openaiConfig.model.trim()) {
      task.status = 'error';
      task.error = '请先在配置中填写 OpenAI Base URL 和模型名称';
      this.emit();
      return;
    }

    const { book, chapter, paragraphIndex, preset, scheme, characters, replaceRules } = input;
    const endpoints = this.endpointsProvider();
    const endpoint =
      (input.endpoint && endpoints.find((e) => e.id === input.endpoint!.id && e.enabled)) ||
      (scheme?.endpointId && endpoints.find((e) => e.id === scheme.endpointId && e.enabled)) ||
      endpoints.find((e) => e.enabled) ||
      input.endpoint ||
      endpoints[0];

    if (!preset || !scheme || !endpoint) {
      task.status = 'error';
      task.error = '请先在配置中设置提示词预设、画风方案和生图接入点';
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

    try {
      const start = Math.max(0, paragraphIndex - openaiConfig.contextBefore);
      const end = Math.min(chapter.paragraphs.length - 1, paragraphIndex + openaiConfig.contextAfter);
      const ctxLines: string[] = [];
      for (let i = start; i <= end; i += 1) {
        if (i === paragraphIndex) continue;
        const t = transformNovelText(
          chapter.paragraphs[i],
          replaceRules,
          book.conversionMode,
          book.id,
          true
        );
        if (t) ctxLines.push(t);
      }
      const contextSnippet = ctxLines.join('\n');

      const latestCharacters = this.charactersProvider();
      const activeCharacters = latestCharacters.length > 0 ? latestCharacters : characters;
      const scopedCharacters = activeCharacters.filter((c) => !c.bookId || c.bookId === book.id);

      const matchedChars = matchCharactersInText(
        `${rawSelection}\n${contextSnippet}`,
        activeCharacters,
        book.id
      );
      const promptMode: PromptMode =
        scheme.preferredPromptMode ||
        (isNaturalLanguageModel(scheme.model) ? 'natural' : openaiConfig.promptMode);

      const compiledMessages = compilePresetMessages({
        preset,
        promptMode,
        selection: rawSelection,
        context: contextSnippet,
        matchedCharacters: matchedChars,
        scheme,
      });

      if (compiledMessages.length === 0) {
        throw new Error('当前提示词预设没有启用的内容块');
      }

      compiledMessages.push({
        role: 'system',
        content: buildCharacterSyncInstruction(scopedCharacters, promptMode),
      });

      const res = await fetch('/api/proxy/openai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          baseUrl: openaiConfig.baseUrl,
          apiKey: openaiConfig.apiKey,
          model: openaiConfig.model,
          messages: compiledMessages,
          temperature: openaiConfig.temperature,
          maxTokens: Math.max(openaiConfig.maxTokens || 1200, 1400),
        }),
      });
      const data = (await res.json()) as { content?: string; error?: string };
      if (!res.ok) {
        throw new Error(data.error || `提炼提示词失败 (${res.status})`);
      }

      const rawOutput = data.content || '';
      const parsed = parseLlmPromptOutput(rawOutput);
      if (!parsed.positive) {
        throw new Error('未能提炼出有效的正面提示词');
      }

      const charDrafts = parseCharacterUpdatesFromRaw(rawOutput, scopedCharacters);
      const syncedCharIds =
        charDrafts.length > 0 ? this.characterUpdatesHandler(book.id, charDrafts) : [];
      const finalCharIds = Array.from(
        new Set([...matchedChars.map((c) => c.id), ...syncedCharIds])
      );

      const finalPositive = combineFullPrompt(parsed.positive, scheme);
      const finalNegative = [scheme.negativePrompt, parsed.negative]
        .map((s) => s.trim())
        .filter(Boolean)
        .join(', ');
      const dims = resolveDimensions(scheme, parsed.aspect);

      task.endpointId = endpoint.id;
      task.endpointName = endpoint.name;
      task.characterIds = finalCharIds;
      task.positivePrompt = finalPositive;
      task.negativePrompt = finalNegative;
      task.schemeName = scheme.name;
      task.model = scheme.model;
      task.sampler = scheme.sampler;
      task.steps = scheme.steps;
      task.scale = scheme.scale;
      task.width = dims.width;
      task.height = dims.height;
      task.noiseSchedule = scheme.noiseSchedule;
      task.contextSnippet = contextSnippet;
      task.promptMode = promptMode;
      task.presetName = preset.name;
      task.error = undefined;
      task.status = 'queued';

      this.extractInputs.delete(task.id);
      this.emit();
      this.pump();
    } catch (err) {
      task.status = 'error';
      task.error = err instanceof Error ? err.message : '提炼提示词失败';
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

  private pump() {
    const endpoints = this.endpointsProvider();
    const endpointMap = new Map(endpoints.map((ep) => [ep.id, ep]));

    for (const task of [...this.tasks].reverse()) {
      if (task.status !== 'queued') continue;
      const endpoint = endpointMap.get(task.endpointId) || endpoints.find((e) => e.enabled);
      if (!endpoint) {
        task.status = 'error';
        task.error = '未找到可用的生图接入点';
        this.emit();
        continue;
      }
      const limit = Math.max(1, Math.min(8, Number(endpoint.concurrency) || 1));
      const runningCount = this.activePerEndpoint.get(endpoint.id) || 0;
      if (runningCount >= limit) continue;

      this.runTask(task, endpoint);
    }
  }

  private async runTask(task: QueueTask, endpoint: ImageEndpoint) {
    task.status = 'running';
    const currentCount = this.activePerEndpoint.get(endpoint.id) || 0;
    this.activePerEndpoint.set(endpoint.id, currentCount + 1);
    this.emit();

    try {
      const response = await fetch('/api/proxy/image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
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
        }),
      });

      const payload = (await response.json()) as {
        imageDataUrl?: string;
        seed?: number;
        error?: string;
      };

      if (!response.ok || !payload.imageDataUrl) {
        throw new Error(payload.error || `生图失败 (${response.status})`);
      }

      const compressed = await compressImageDataUrl(payload.imageDataUrl, {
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
          negativePrompt: task.negativePrompt,
          rawSelection: task.rawSelection,
          contextSnippet: task.contextSnippet,
          model: task.model,
          endpointName: endpoint.name,
          schemeName: task.schemeName,
          sampler: task.sampler,
          steps: task.steps,
          scale: task.scale,
          width: task.width,
          height: task.height,
          seed: typeof payload.seed === 'number' ? payload.seed : task.seed || 0,
          promptMode: task.promptMode,
          presetName: task.presetName,
        },
      };

      await saveIllustration(illustration);
      task.status = 'done';
      task.resultId = illustration.id;
      this.emit(illustration);
    } catch (err) {
      task.status = 'error';
      task.error = err instanceof Error ? err.message : '未知生图错误';
      this.emit();
    } finally {
      const updated = Math.max(0, (this.activePerEndpoint.get(endpoint.id) || 1) - 1);
      this.activePerEndpoint.set(endpoint.id, updated);
      this.pump();
    }
  }
}

export const imageQueue = new ImageQueueManager();
