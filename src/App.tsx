import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { FileText, Image as ImageIcon, Library, Plus, SlidersHorizontal, X } from 'lucide-react';
import { BookshelfView } from './components/BookshelfView';
import type { LightboxRegeneratePayload } from './components/ImageLightbox';

const ConfigView = lazy(() =>
  import('./components/ConfigView').then((m) => ({ default: m.ConfigView }))
);
const GalleryView = lazy(() =>
  import('./components/GalleryView').then((m) => ({ default: m.GalleryView }))
);
const ImportModal = lazy(() =>
  import('./components/ImportModal').then((m) => ({ default: m.ImportModal }))
);
const ImageLightbox = lazy(() =>
  import('./components/ImageLightbox').then((m) => ({ default: m.ImageLightbox }))
);
const LogsView = lazy(() =>
  import('./components/LogsView').then((m) => ({ default: m.LogsView }))
);
const ReaderView = lazy(() =>
  import('./components/ReaderView').then((m) => ({ default: m.ReaderView }))
);
import {
  DEFAULT_CHARACTERS,
  DEFAULT_ENDPOINTS,
  DEFAULT_OPENAI_CONFIG,
  DEFAULT_PRESETS,
  DEFAULT_READER_SETTINGS,
  DEFAULT_RULES,
  DEFAULT_SCHEMES,
} from './defaults';
import {
  mergeCharacterDrafts,
  type ExtractedCharacterDraft,
} from './lib/characterExtractor';
import {
  deleteBookAndData,
  deleteIllustration,
  deleteIllustrations,
  getBookAssets,
  getChaptersByBook,
  getChapterMemory,
  saveChapterMemory,
  hydrateDatabase,
  saveBookWithChapters,
  saveKV,
  loadCharacterMemory,
  saveTwinTailCharacterTransaction,
  updateBook,
} from './lib/db';
import { imageQueue } from './lib/queueManager';
import { generateChapterMemory, hashChapterContent } from './lib/chapterMemoryAI';
import { applyTwinTailCharacterChanges, buildTwinTailCharacterChangeReview, undoTwinTailCharacterChanges, type TwinTailCharacterChangeSelection, type TwinTailCharacterChangeUndoToken } from './lib/twinTailCharacterChanges';
import { loadRunHistory, saveRunHistory } from './lib/runHistory';
import type {
  AppTab,
  Book,
  BookAsset,
  Chapter,
  CharacterCard,
  ConfigSection,
  Illustration,
  ImageEndpoint,
  ImageScheme,
  OpenAiConfig,
  PromptPreset,
  QueueTask,
  ReaderSettings,
  ReplaceRule,
} from './types';

export default function App() {
  const [hydrated, setHydrated] = useState(false);
  const [tab, setTab] = useState<AppTab>('shelf');
  const [readerOpen, setReaderOpen] = useState(false);
  const [configSection, setConfigSection] = useState<ConfigSection>('endpoints');

  const [books, setBooks] = useState<Book[]>([]);
  const [activeBookId, setActiveBookId] = useState<string | null>(null);
  const [activeChapters, setActiveChapters] = useState<Chapter[]>([]);
  const [activeBookAssets, setActiveBookAssets] = useState<BookAsset[]>([]);
  const [illustrations, setIllustrations] = useState<Illustration[]>([]);
  const [galleryBookId, setGalleryBookId] = useState<string>('all');

  const [endpoints, setEndpoints] = useState<ImageEndpoint[]>(DEFAULT_ENDPOINTS);
  const [openaiConfig, setOpenaiConfig] = useState<OpenAiConfig>(DEFAULT_OPENAI_CONFIG);
  const [presets, setPresets] = useState<PromptPreset[]>(DEFAULT_PRESETS);
  const [schemes, setSchemes] = useState<ImageScheme[]>(DEFAULT_SCHEMES);
  const [characters, setCharacters] = useState<CharacterCard[]>(DEFAULT_CHARACTERS);
  const [replaceRules, setReplaceRules] = useState<ReplaceRule[]>(DEFAULT_RULES);
  const [readerSettings, setReaderSettings] = useState<ReaderSettings>(DEFAULT_READER_SETTINGS);

  const [activePresetId, setActivePresetId] = useState<string>(DEFAULT_PRESETS[0].id);
  const [activeSchemeId, setActiveSchemeId] = useState<string>(DEFAULT_SCHEMES[0].id);
  const [activeEndpointId, setActiveEndpointId] = useState<string>(DEFAULT_ENDPOINTS[0].id);

  const [queueTasks, setQueueTasks] = useState<QueueTask[]>([]);
  const [importOpen, setImportOpen] = useState(false);
  const [lightboxIll, setLightboxIll] = useState<Illustration | null>(null);
  const [schemePreviewImage, setSchemePreviewImage] = useState<Illustration | null>(null);
  const [schemePreviewTaskId, setSchemePreviewTaskId] = useState<string | null>(null);
  const [lockedCharacterIds, setLockedCharacterIds] = useState<string[]>([]);
  const [characterLocksReady, setCharacterLocksReady] = useState(false);
  const [characterLocksLoadFailed, setCharacterLocksLoadFailed] = useState(false);
  const [focusParagraphIndex, setFocusParagraphIndex] = useState<number | null>(null);
  const chapterMemoryInFlightRef = useRef(new Set<string>());
  const [chapterMemoryPendingId, setChapterMemoryPendingId] = useState<string | null>(null);

  // Quick replace rule dialog from reading view
  const [quickRuleModal, setQuickRuleModal] = useState<{
    pattern: string;
    replacement: string;
    bookId: string;
  } | null>(null);
  const [notice, setNotice] = useState('');
  const noticeTimerRef = useRef<number | null>(null);
  useEffect(() => {
    let active = true;
    if (!lightboxIll) {
      setLockedCharacterIds([]);
      setCharacterLocksReady(true);
      setCharacterLocksLoadFailed(false);
      return () => { active = false; };
    }
    setCharacterLocksReady(false);
    setCharacterLocksLoadFailed(false);
    void loadCharacterMemory().then((store) => {
      if (active) {
        setLockedCharacterIds(store.records
          .filter((record) => record.bookId === lightboxIll.bookId && record.locked)
          .map((record) => record.characterId));
        setCharacterLocksReady(true);
      }
    }).catch(() => {
      if (active) {
        setLockedCharacterIds([]);
        setCharacterLocksReady(false);
        setCharacterLocksLoadFailed(true);
      }
    });
    return () => { active = false; };
  }, [lightboxIll?.id, lightboxIll?.bookId]);


  const showNotice = useCallback((message: string) => {
    setNotice(message);
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      setNotice('');
      noticeTimerRef.current = null;
    }, 2800);
  }, []);

  const endpointsRef = useRef(endpoints);
  endpointsRef.current = endpoints;
  const openaiConfigRef = useRef(openaiConfig);
  openaiConfigRef.current = openaiConfig;
  const charactersRef = useRef(characters);
  charactersRef.current = characters;
  const readerSettingsRef = useRef(readerSettings);
  readerSettingsRef.current = readerSettings;

  // Sync Tailwind v4 dark variant class with readerSettings.uiDark
  useEffect(() => {
    const root = document.documentElement;
    if (readerSettings.uiDark) root.classList.add('dark');
    else root.classList.remove('dark');
  }, [readerSettings.uiDark]);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  // Recover only runs left active by a previous app session.
  useEffect(() => {
    const recovered = loadRunHistory(true);
    saveRunHistory(recovered);
  }, []);

  // Initial IndexedDB hydration
  useEffect(() => {
    let alive = true;
    hydrateDatabase().then(async (state) => {
      if (!alive) return;
      setBooks(state.books);
      setIllustrations(state.illustrations);
      const normalizedEndpoints = state.endpoints.map((endpoint, index) => ({
        ...endpoint,
        priority: Number.isFinite(endpoint.priority) ? endpoint.priority : (index + 1) * 10,
        rotationEnabled: endpoint.rotationEnabled ?? endpoint.id !== state.activeEndpointId,
      }));
      setEndpoints(normalizedEndpoints);
      if (normalizedEndpoints.some((endpoint, index) =>
        endpoint.priority !== state.endpoints[index]?.priority ||
        endpoint.rotationEnabled !== state.endpoints[index]?.rotationEnabled
      )) {
        void saveKV('endpoints', normalizedEndpoints);
      }
      setOpenaiConfig(state.openaiConfig);
      setPresets(state.presets);
      setSchemes(state.schemes);
      setCharacters(state.characters);
      setReplaceRules(state.replaceRules);
      setReaderSettings(state.readerSettings);
      setActivePresetId(state.activePresetId);
      setActiveSchemeId(state.activeSchemeId);
      setActiveEndpointId(state.activeEndpointId);
      if (state.books.length > 0) {
        const latest = state.books[0];
        setActiveBookId(latest.id);
        const [chs, assets] = await Promise.all([
          getChaptersByBook(latest.id),
          getBookAssets(latest.id),
        ]);
        if (alive) {
          setActiveChapters(chs);
          setActiveBookAssets(assets);
        }
      }
      setHydrated(true);
    });
    return () => {
      alive = false;
    };
  }, []);

  // Persistent character card updater shared by background manual & auto-illustration flows
  const handleApplyCharacterUpdates = useCallback(
    (bookId: string, drafts: ExtractedCharacterDraft[], lockedCharacterIds: string[] = []): string[] => {
      const current = charactersRef.current;
      const locked = new Set(lockedCharacterIds);
      const safeDrafts = drafts.filter((draft) => {
        const name = draft.name.trim().toLowerCase();
        const aliases = draft.aliases.map((alias) => alias.trim().toLowerCase());
        const matched = current.find((character) => {
          if (character.bookId && character.bookId !== bookId) return false;
          const currentName = character.name.trim().toLowerCase();
          const currentAliases = character.aliases.map((alias) => alias.trim().toLowerCase());
          return currentName === name || currentAliases.includes(name) ||
            aliases.some((alias) => alias === currentName || currentAliases.includes(alias));
        });
        return !matched || !locked.has(matched.id);
      });
      const merged = mergeCharacterDrafts(current, safeDrafts, bookId);
      if (merged.added > 0 || merged.updated > 0) {
        charactersRef.current = merged.next;
        setCharacters(merged.next);
        void saveKV('characters', merged.next);
      }
      return merged.matchedIds;
    },
    []
  );

  // Wire image queue manager
  useEffect(() => {
    imageQueue.setEndpointsProvider(() => endpointsRef.current);
    imageQueue.setRoutingModeProvider(() => readerSettingsRef.current.imageRoutingMode || 'round-robin');
    imageQueue.setOpenAiConfigProvider(() => openaiConfigRef.current);
    imageQueue.setCharactersProvider(() => charactersRef.current);
    imageQueue.setCharacterUpdatesHandler(handleApplyCharacterUpdates);
    const unsub = imageQueue.subscribe((tasks, newIll) => {
      setQueueTasks(tasks);
      if (newIll) {
        const previewTask = tasks.find((task) => task.resultId === newIll.id && task.previewOnly);
        if (previewTask) setSchemePreviewImage(newIll);
        else setIllustrations((prev) => [newIll, ...prev.filter((i) => i.id !== newIll.id)]);
      }
    });
    return unsub;
  }, [handleApplyCharacterUpdates]);

  const activeBook = books.find((b) => b.id === activeBookId) || null;

  // Build compact chapter memory in the background. Any AI failure is intentionally
  // non-blocking: the reader and local visual selector continue unchanged.
  useEffect(() => {
    if (!hydrated || !readerSettings.chapterMemoryEnabled || !activeBook || !activeChapters.length) {
      setChapterMemoryPendingId(null);
      return;
    }
    const chapterIndex = Math.max(0, Math.min(activeChapters.length - 1, activeBook.progress?.chapterIndex || 0));
    const chapter = activeChapters[chapterIndex];
    if (!chapter || chapterMemoryInFlightRef.current.has(chapter.id)) return;
    const fingerprint = hashChapterContent(chapter);
    chapterMemoryInFlightRef.current.add(chapter.id);
    setChapterMemoryPendingId(chapter.id);
    void (async () => {
      try {
        const existing = await getChapterMemory(chapter.id);
        if (existing?.status === 'ready' && existing.sourceContentHash === fingerprint) return;
        // Never let an outdated ready memory drive AI/hybrid selection while a
        // refresh is pending or when the AI endpoint is unavailable.
        if (existing?.status === 'ready' && existing.sourceContentHash !== fingerprint) {
          await saveChapterMemory({ ...existing, status: 'stale', updatedAt: Date.now() });
        }
        const previousChapter = chapterIndex > 0 ? activeChapters[chapterIndex - 1] : undefined;
        const previousMemory = previousChapter ? await getChapterMemory(previousChapter.id) : undefined;
        const result = await generateChapterMemory(openaiConfig, chapter, previousMemory);
        // Do not write a result if the user switched books/settings while the request ran.
        if (!readerSettingsRef.current.chapterMemoryEnabled) return;
        if (activeBookId !== chapter.bookId) return;
        const currentChapter = activeChapters.find((item) => item.id === chapter.id);
        if (!currentChapter || hashChapterContent(currentChapter) !== fingerprint) return;
        await saveChapterMemory(result.memory);
      } catch {
        // No quota, auth, network, or malformed-response errors should interrupt reading.
      } finally {
        chapterMemoryInFlightRef.current.delete(chapter.id);
        setChapterMemoryPendingId((current) => current === chapter.id ? null : current);
      }
    })();
  }, [hydrated, activeBookId, activeBook?.progress?.chapterIndex, activeChapters, openaiConfig, readerSettings.chapterMemoryEnabled]);

  const openBook = useCallback(async (book: Book, jumpChapterIndex?: number, jumpParagraphIndex?: number) => {
    const now = Date.now();
    const updated: Book = {
      ...book,
      lastReadAt: now,
      progress:
        typeof jumpChapterIndex === 'number'
          ? {
              chapterIndex: jumpChapterIndex,
              paragraphIndex: typeof jumpParagraphIndex === 'number' ? jumpParagraphIndex : 0,
            }
          : book.progress,
    };
    const [chs, assets] = await Promise.all([
      getChaptersByBook(book.id),
      getBookAssets(book.id),
    ]);
    setActiveBookId(updated.id);
    setActiveChapters(chs);
    setActiveBookAssets(assets);
    setBooks((prev) =>
      prev
        .map((b) => (b.id === updated.id ? updated : b))
        .sort((a, b) => b.lastReadAt - a.lastReadAt)
    );
    await updateBook(updated);
    if (typeof jumpParagraphIndex === 'number') {
      setFocusParagraphIndex(jumpParagraphIndex);
    }
    setReaderOpen(true);
  }, []);

  const handleImported = async (book: Book, chapters: Chapter[], assets: BookAsset[] = []) => {
    await saveBookWithChapters(book, chapters, assets);
    setBooks((prev) => [book, ...prev]);
    setActiveBookId(book.id);
    setActiveChapters(chapters);
    setActiveBookAssets(assets);
    setReaderOpen(true);
  };

  const handleDeleteBook = async (bookId: string) => {
    await deleteBookAndData(bookId);
    setBooks((prev) => prev.filter((b) => b.id !== bookId));
    setIllustrations((prev) => prev.filter((i) => i.bookId !== bookId));
    if (activeBookId === bookId) {
      setActiveBookId(null);
      setActiveChapters([]);
      setActiveBookAssets([]);
      setReaderOpen(false);
    }
    if (galleryBookId === bookId) {
      setGalleryBookId('all');
    }
  };

  const handleUpdateBook = (bookId: string, patch: Partial<Book>) => {
    setBooks((prev) =>
      prev.map((b) => {
        if (b.id !== bookId) return b;
        const next = { ...b, ...patch };
        void updateBook(next);
        return next;
      })
    );
  };

  const handleUpdateProgress = (chapterIndex: number, paragraphIndex: number) => {
    if (!activeBookId) return;
    handleUpdateBook(activeBookId, {
      lastReadAt: Date.now(),
      progress: { chapterIndex, paragraphIndex },
    });
  };

  // Persistent config setters
  const persistEndpoints = (next: ImageEndpoint[]) => {
    setEndpoints(next);
    void saveKV('endpoints', next);
  };
  const persistOpenaiConfig = (next: OpenAiConfig) => {
    setOpenaiConfig(next);
    void saveKV('openaiConfig', next);
  };
  const persistPresets = (next: PromptPreset[]) => {
    setPresets(next);
    void saveKV('presets', next);
  };
  const persistSchemes = (next: ImageScheme[]) => {
    setSchemes(next);
    void saveKV('schemes', next);
  };
  const persistCharacters = (next: CharacterCard[]) => {
    setCharacters(next);
    void saveKV('characters', next);
  };
  const persistReplaceRules = (next: ReplaceRule[]) => {
    setReplaceRules(next);
    void saveKV('replaceRules', next);
  };
  const persistReaderSettings = (patch: Partial<ReaderSettings>) => {
    setReaderSettings((prev) => {
      const next = { ...prev, ...patch };
      void saveKV('readerSettings', next);
      return next;
    });
  };
  const persistActivePresetId = (id: string) => {
    setActivePresetId(id);
    void saveKV('activePresetId', id);
  };
  const persistActiveSchemeId = (id: string) => {
    setActiveSchemeId(id);
    void saveKV('activeSchemeId', id);
  };
  const persistActiveEndpointId = (id: string) => {
    setActiveEndpointId(id);
    void saveKV('activeEndpointId', id);
  };

  const handlePreviewScheme = (scheme: ImageScheme, previewText: string) => {
    const endpoint =
      endpoints.find((item) => item.id === scheme.endpointId && item.enabled) ||
      endpoints.find((item) => item.id === activeEndpointId && item.enabled) ||
      endpoints.find((item) => item.enabled);
    if (!endpoint) { showNotice('没有可用的生图接入点，请先启用一个接入点'); return; }
    const now = Date.now();
    const book: Book = activeBook || {
      id: 'scheme-preview-book', title: '画风方案预览', author: '', format: 'txt',
      chapterCount: 1, totalChars: previewText.length, createdAt: now, lastReadAt: now,
      progress: { chapterIndex: 0, paragraphIndex: 0 }, conversionMode: 'none',
    };
    const chapter: Chapter = {
      id: 'scheme-preview-chapter', bookId: book.id, index: 0,
      title: '画风预览正文', paragraphs: [previewText],
    };
    const effectivePreset =
      presets.find((item) => item.id === (activeBook?.defaultPresetId || activePresetId)) ||
      presets.find((item) => item.id === activePresetId) || presets[0];
    setSchemePreviewImage(null);
    const task = imageQueue.enqueueFromSelection({
      book, chapter, paragraphIndex: 0, selectedText: previewText,
      preset: effectivePreset, scheme, endpoint,
      characters: activeBook ? characters.filter((item) => !item.bookId || item.bookId === activeBook.id) : [],
      replaceRules, previewOnly: true,
    });
    setSchemePreviewTaskId(task.id);
  };

  const handleRegenerateFromLightbox = async (ill: Illustration, edits: LightboxRegeneratePayload) => {
    const scheme =
      schemes.find((s) => s.name === ill.recipe.schemeName) ||
      schemes.find((s) => s.id === activeSchemeId) ||
      schemes[0];
    const ep =
      endpoints.find((e) => e.id === ill.recipe.endpointId && e.enabled) ||
      endpoints.find((e) => e.name === ill.recipe.endpointName && e.enabled) ||
      endpoints.find((e) => e.id === activeEndpointId && e.enabled) ||
      endpoints.find((e) => e.enabled) ||
      endpoints[0];
    if (!ep) {
      showNotice('未找到可用的生图接入点，请先在配置中添加');
      return;
    }

    if (edits.mode === 'thinking') {
      const book = books.find((b) => b.id === ill.bookId);
      let chapter: Chapter | undefined;
      if (book) {
        if (activeBookId === book.id) {
          chapter =
            activeChapters.find((c) => c.id === ill.chapterId) ||
            activeChapters.find((c) => c.index === ill.chapterIndex);
        } else {
          const chs = await getChaptersByBook(book.id);
          chapter =
            chs.find((c) => c.id === ill.chapterId) ||
            chs.find((c) => c.index === ill.chapterIndex);
        }
      }
      const fallbackText =
        edits.rawSelection || ill.recipe.rawSelection || edits.bodyPrompt || edits.positivePrompt;
      const now = Date.now();
      const effectiveBook: Book = book || {
        id: ill.bookId,
        title: '未知书籍',
        author: '',
        format: 'txt',
        chapterCount: 1,
        totalChars: fallbackText.length,
        createdAt: now,
        lastReadAt: now,
        progress: { chapterIndex: ill.chapterIndex, paragraphIndex: ill.paragraphIndex },
        conversionMode: 'none',
      };
      const effectiveChapter: Chapter = chapter || {
        id: ill.chapterId,
        bookId: ill.bookId,
        index: ill.chapterIndex,
        title: ill.chapterTitle,
        paragraphs: [fallbackText],
      };
      const preset =
        presets.find((p) => p.name === ill.recipe.presetName) ||
        presets.find((p) => p.id === (book?.defaultPresetId || activePresetId)) ||
        presets[0];
      imageQueue.enqueueFromSelection({
        book: effectiveBook,
        chapter: effectiveChapter,
        paragraphIndex: Math.min(
          Math.max(0, ill.paragraphIndex),
          Math.max(0, effectiveChapter.paragraphs.length - 1)
        ),
        selectedText: fallbackText,
        userWish: edits.userWish,
        preset,
        scheme,
        endpoint: ep,
        characters,
        replaceRules,
        fallbackContextSnippet: ill.recipe.contextSnippet,
      });
      showNotice('已提交智能重绘（重写提示词后自动出图）');
      return;
    }

    imageQueue.enqueue({
      bookId: ill.bookId,
      chapterId: ill.chapterId,
      chapterIndex: ill.chapterIndex,
      chapterTitle: ill.chapterTitle,
      paragraphIndex: ill.paragraphIndex,
      endpointId: ep.id,
      endpointName: ep.name,
      characterIds: ill.characterIds,
      positivePrompt: edits.positivePrompt,
      ...(edits.prefixPrompt !== undefined ? { prefixPrompt: edits.prefixPrompt } : {}),
      ...(edits.bodyPrompt !== undefined ? { bodyPrompt: edits.bodyPrompt } : {}),
      ...(edits.suffixPrompt !== undefined ? { suffixPrompt: edits.suffixPrompt } : {}),
      negativePrompt: edits.negativePrompt,
      ...(edits.charCaptions && edits.charCaptions.length > 0
        ? { charCaptions: edits.charCaptions }
        : {}),
      schemeName: ill.recipe.schemeName,
      model: ill.recipe.model,
      sampler: ill.recipe.sampler,
      steps: ill.recipe.steps,
      scale: ill.recipe.scale,
      width: ill.recipe.width,
      height: ill.recipe.height,
      noiseSchedule: scheme?.noiseSchedule || 'karras',
      rawSelection: edits.rawSelection,
      contextSnippet: ill.recipe.contextSnippet,
      promptMode: ill.recipe.promptMode,
      presetName: ill.recipe.presetName,
      ...(edits.userWish ? { userWish: edits.userWish } : {}),
    });
    showNotice('已加入队列原词重绘');
  };

  const handleJumpFromLightbox = async (ill: Illustration) => {
    const book = books.find((b) => b.id === ill.bookId);
    if (!book) return;
    await openBook(book, ill.chapterIndex, ill.paragraphIndex);
  };


  const handleApplyTwinTailCharacterChanges = async (
    ill: Illustration,
    selections: TwinTailCharacterChangeSelection[]
  ) => {
    try {
      const memoryStore = await loadCharacterMemory();
      const result = applyTwinTailCharacterChanges({
        items: buildTwinTailCharacterChangeReview(
          ill.recipe.storyboardChanges,
          charactersRef.current,
          ill.bookId
        ),
        selections,
        existingCharacters: charactersRef.current,
        memoryStore,
        bookId: ill.bookId,
        illustrationId: ill.id,
        storyboardBatchId: ill.recipe.storyboardBatchId,
      });
      if (!result.ok) {
        showNotice(result.error);
        return;
      }
      const batchIllustrations = ill.recipe.storyboardBatchId
        ? illustrations.filter((item) => item.bookId === ill.bookId && item.recipe.storyboardBatchId === ill.recipe.storyboardBatchId)
        : [ill];
      if (!batchIllustrations.some((item) => item.id === ill.id)) batchIllustrations.push(ill);
      const updatedIllustrations = batchIllustrations.map((item) => ({
        ...item,
        recipe: { ...item.recipe, twinTailCharacterChangeUndo: result.undoToken },
      }));
      const updatedIllustration = updatedIllustrations.find((item) => item.id === ill.id) || {
        ...ill, recipe: { ...ill.recipe, twinTailCharacterChangeUndo: result.undoToken },
      };
      await saveTwinTailCharacterTransaction(result.characters, result.memoryStore, updatedIllustrations, {
        characters: charactersRef.current,
        memory: memoryStore,
        characterIds: result.undoToken.entries.map((entry) => entry.characterId),
        bookId: ill.bookId,
      });
      charactersRef.current = result.characters;
      setCharacters(result.characters);
      const updatedById = new Map(updatedIllustrations.map((item) => [item.id, item]));
      setIllustrations((previous) => previous.map((item) => updatedById.get(item.id) || item));
      setLightboxIll(updatedIllustration);
      setLockedCharacterIds(result.memoryStore.records
        .filter((record) => record.bookId === ill.bookId && record.locked)
        .map((record) => record.characterId));
      showNotice(`已应用 ${result.appliedCount} 条角色变更，可在图片详情中撤销`);
    } catch (error) {
      showNotice(`角色变更保存失败：${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const handleUndoTwinTailCharacterChanges = async (ill: Illustration) => {
    try {
      const token = ill.recipe.twinTailCharacterChangeUndo as TwinTailCharacterChangeUndoToken | undefined;
      if (!token || token.version !== 1 || token.bookId !== ill.bookId ||
        (token.storyboardBatchId
          ? token.storyboardBatchId !== ill.recipe.storyboardBatchId
          : token.illustrationId !== ill.id)) {
        showNotice('没有找到有效的角色变更撤销记录');
        return;
      }
      const memoryStore = await loadCharacterMemory();
      const result = undoTwinTailCharacterChanges({
        token,
        characters: charactersRef.current,
        memoryStore,
      });
      if (!result.ok) {
        showNotice(result.error);
        return;
      }
      const batchIllustrations = token.storyboardBatchId
        ? illustrations.filter((item) => item.bookId === ill.bookId && item.recipe.storyboardBatchId === token.storyboardBatchId)
        : [ill];
      if (!batchIllustrations.some((item) => item.id === ill.id)) batchIllustrations.push(ill);
      const updatedIllustrations = batchIllustrations.map((item) => ({
        ...item,
        recipe: { ...item.recipe, twinTailCharacterChangeUndo: undefined },
      }));
      const updatedIllustration = updatedIllustrations.find((item) => item.id === ill.id) || {
        ...ill, recipe: { ...ill.recipe, twinTailCharacterChangeUndo: undefined },
      };
      await saveTwinTailCharacterTransaction(result.characters, result.memoryStore, updatedIllustrations, {
        characters: charactersRef.current,
        memory: memoryStore,
        characterIds: token.entries.map((entry) => entry.characterId),
        bookId: ill.bookId,
      });
      charactersRef.current = result.characters;
      setCharacters(result.characters);
      const updatedById = new Map(updatedIllustrations.map((item) => [item.id, item]));
      setIllustrations((previous) => previous.map((item) => updatedById.get(item.id) || item));
      setLightboxIll(updatedIllustration);
      setLockedCharacterIds(result.memoryStore.records
        .filter((record) => record.bookId === ill.bookId && record.locked)
        .map((record) => record.characterId));
      showNotice('已完整撤销角色卡与连续性记忆变更');
    } catch (error) {
      showNotice(`撤销失败：${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const handleDeleteIllustration = async (id: string) => {
    const target = illustrations.find((item) => item.id === id);
    if (!target) return;
    const batch = target.recipe.storyboardBatchId
      ? illustrations.filter((item) => item.bookId === target.bookId && item.recipe.storyboardBatchId === target.recipe.storyboardBatchId)
      : [target];
    if (target.recipe.twinTailCharacterChangeUndo && batch.every((item) => item.id === id) &&
        !window.confirm('删除这张图片会同时移除本组角色资料变更的撤销入口，但不会自动恢复已应用的角色资料。仍要删除吗？')) {
      return;
    }
    await deleteIllustration(id);
    setIllustrations((prev) => prev.filter((i) => i.id !== id));
  };

  const handleDeleteIllustrations = async (ids: string[]) => {
    if (ids.length === 0) return;
    const idSet = new Set(ids);
    const batches = new Map<string, Illustration[]>();
    for (const item of illustrations) {
      const key = item.recipe.storyboardBatchId
        ? `${item.bookId}:${item.recipe.storyboardBatchId}`
        : `${item.bookId}:illustration:${item.id}`;
      const list = batches.get(key) || [];
      list.push(item);
      batches.set(key, list);
    }
    const removesUndoEntry = [...batches.values()].some((batch) =>
      batch.some((item) => item.recipe.twinTailCharacterChangeUndo) &&
      batch.every((item) => idSet.has(item.id))
    );
    if (removesUndoEntry && !window.confirm('本次会删除至少一组已应用角色资料变更的全部分镜图片，相关撤销入口也会消失；已应用的角色资料不会自动恢复。仍要删除吗？')) {
      return;
    }
    await deleteIllustrations(ids);
    setIllustrations((prev) => prev.filter((i) => !idSet.has(i.id)));
  };

  const handleSaveQuickRule = () => {
    if (!quickRuleModal || !quickRuleModal.pattern.trim()) return;
    const newRule: ReplaceRule = {
      id: `rule-${Date.now().toString(36)}`,
      name: `快捷替换：${quickRuleModal.pattern.slice(0, 12)}`,
      pattern: quickRuleModal.pattern,
      replacement: quickRuleModal.replacement,
      isRegex: false,
      enabled: true,
      bookId: quickRuleModal.bookId || undefined,
      applyToPrompt: true,
    };
    persistReplaceRules([newRule, ...replaceRules]);
    setQuickRuleModal(null);
  };

  const runningCount = queueTasks.filter(
    (t) => t.status === 'preparing' || t.status === 'running' || t.status === 'queued'
  ).length;

  const navItems: Array<{ id: AppTab; label: string; icon: typeof Library }> = [
    { id: 'shelf', label: '书架', icon: Library },
    { id: 'gallery', label: '图库', icon: ImageIcon },
    { id: 'logs', label: '日志', icon: FileText },
    { id: 'config', label: '配置', icon: SlidersHorizontal },
  ];

  const lightboxBookTitle = lightboxIll
    ? books.find((b) => b.id === lightboxIll.bookId)?.title
    : undefined;

  const inImmersiveReader = readerOpen && hydrated && Boolean(activeBook) && activeChapters.length > 0;

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] flex flex-col">
      {/* Main app shell chrome: completely hidden while reading */}
      {!inImmersiveReader && (
        <header className="sticky top-0 z-30 h-[52px] lg:h-[60px] bg-[var(--bg-canvas)]/90 backdrop-blur-md border-b border-[var(--border-hairline)]">
          <div className="h-full max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-8">
            <button
              type="button"
              onClick={() => setTab('shelf')}
              className="font-serif-editorial text-lg font-semibold tracking-tight whitespace-nowrap shrink-0"
            >
              墨绘阅读
            </button>

            <nav className="hidden lg:flex items-center gap-7 text-sm">
              {navItems.map((item) => {
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTab(item.id)}
                    className={`py-1 whitespace-nowrap shrink-0 transition-colors border-b-2 ${
                      active
                        ? 'border-[var(--accent)] text-[var(--text-primary)] font-medium'
                        : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {item.label}
                    {item.id === 'config' && runningCount > 0 ? ` (${runningCount})` : ''}
                  </button>
                );
              })}
            </nav>

            <button
              type="button"
              onClick={() => setImportOpen(true)}
              className="h-9 lg:h-10 px-3.5 lg:px-4 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-xs lg:text-sm font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>导入小说</span>
            </button>
          </div>
        </header>
      )}

      {inImmersiveReader ? (
        <Suspense fallback={<div className="py-24 text-center text-sm text-[var(--text-muted)]">正在打开阅读器...</div>}>
        <ReaderView
          chapterMemoryPending={chapterMemoryPendingId === activeChapters[Math.max(0, Math.min(activeChapters.length - 1, activeBook?.progress?.chapterIndex || 0))]?.id}
          book={activeBook}
          chapters={activeChapters}
          bookAssets={activeBookAssets}
          illustrations={illustrations}
          replaceRules={replaceRules}
          readerSettings={readerSettings}
          endpoints={endpoints}
          openaiConfig={openaiConfig}
          characters={characters}
          schemes={schemes}
          presets={presets}
          activePresetId={activePresetId}
          activeSchemeId={activeSchemeId}
          activeEndpointId={activeEndpointId}
          queueTasks={queueTasks}
          focusParagraphIndex={focusParagraphIndex}
          onFocusHandled={() => setFocusParagraphIndex(null)}
          onUpdateProgress={handleUpdateProgress}
          onUpdateBook={(patch) => activeBookId && handleUpdateBook(activeBookId, patch)}
          onUpdateReaderSettings={persistReaderSettings}
          onEnqueueFromSelection={(chapter, paragraphIndex, selectedText, userWish, storyboardFramePolicy = 'single') => {
            if (!activeBook) return;
            const preset =
              presets.find((p) => p.id === (activeBook.defaultPresetId || activePresetId)) ||
              presets[0];
            const scheme =
              schemes.find((s) => s.id === (activeBook.defaultSchemeId || activeSchemeId)) ||
              schemes[0];
            const endpoint =
              endpoints.find(
                (e) => e.id === (scheme?.endpointId || activeEndpointId) && e.enabled
              ) ||
              endpoints.find((e) => e.enabled) ||
              endpoints[0];
            imageQueue.enqueueFromSelection({
              book: activeBook,
              chapter,
              paragraphIndex,
              selectedText,
              userWish,
              storyboardFramePolicy,
              preset,
              scheme,
              endpoint,
              characters,
              replaceRules,
            });
          }}
          onEnqueueImage={(payload) => {
            imageQueue.enqueue(payload);
          }}
          onOpenLightbox={(ill) => setLightboxIll(ill)}
          onDeleteIllustration={(id) => void handleDeleteIllustration(id)}
          onQuickAddReplaceRule={(pattern, bookId) =>
            setQuickRuleModal({ pattern: pattern.slice(0, 60), replacement: '', bookId })
          }
          onOpenBookGallery={(bookId) => {
            setGalleryBookId(bookId);
            setReaderOpen(false);
            setTab('gallery');
          }}
          onRetryTask={(taskId) => imageQueue.retryTask(taskId)}
          onGoToShelf={() => setReaderOpen(false)}
        />
        </Suspense>
      ) : (
        <main className="flex-1">
          {!hydrated ? (
            <div className="py-24 text-center text-sm text-[var(--text-muted)]">正在加载本地书库...</div>
          ) : tab === 'shelf' ? (
            <BookshelfView
              books={books}
              illustrations={illustrations}
              onOpenBook={(book) => void openBook(book)}
              onOpenGallery={(bookId) => {
                setGalleryBookId(bookId);
                setTab('gallery');
              }}
              onDeleteBook={(id) => void handleDeleteBook(id)}
              onOpenImport={() => setImportOpen(true)}
            />
          ) : (
            <Suspense fallback={<div className="py-24 text-center text-sm text-[var(--text-muted)]">正在加载页面...</div>}>
              {tab === 'gallery' ? (
                <GalleryView
                  books={books}
                  characters={characters}
                  illustrations={illustrations}
                  selectedBookId={galleryBookId}
                  onSelectBookId={setGalleryBookId}
                  onOpenLightbox={(ill) => setLightboxIll(ill)}
                  onDeleteIllustrations={(ids) => void handleDeleteIllustrations(ids)}
                  onSetAsCover={(ill) => handleUpdateBook(ill.bookId, { coverDataUrl: ill.imageDataUrl })}
                  onJumpToParagraph={(ill) => void handleJumpFromLightbox(ill)}
                />
              ) : tab === 'logs' ? (
                <LogsView activeQueueCount={runningCount} />
              ) : (
                <ConfigView
                  section={configSection}
                  onChangeSection={setConfigSection}
                  books={books}
                  activeBookId={activeBookId}
                  endpoints={endpoints}
                  openaiConfig={openaiConfig}
                  presets={presets}
                  schemes={schemes}
                  characters={characters}
                  replaceRules={replaceRules}
                  queueTasks={queueTasks}
                  readerSettings={readerSettings}
                  activePresetId={activePresetId}
                  activeSchemeId={activeSchemeId}
                  activeEndpointId={activeEndpointId}
                  schemePreviewImage={schemePreviewImage}
                  schemePreviewTaskId={schemePreviewTaskId}
                  onPreviewScheme={handlePreviewScheme}
                  onSetEndpoints={persistEndpoints}
                  onSetReaderSettings={persistReaderSettings}
                  onSetOpenaiConfig={persistOpenaiConfig}
                  onSetPresets={persistPresets}
                  onSetSchemes={persistSchemes}
                  onSetCharacters={persistCharacters}
                  onSetReplaceRules={persistReplaceRules}
                  onSetActivePresetId={persistActivePresetId}
                  onSetActiveSchemeId={persistActiveSchemeId}
                  onSetActiveEndpointId={persistActiveEndpointId}
                  onClearFinishedTasks={() => imageQueue.clearFinished()}
                  onRetryTask={(taskId) => imageQueue.retryTask(taskId)}
                  onOpenLogs={() => setTab('logs')}
                />
              )}
            </Suspense>
          )}
        </main>
      )}

      {/* Mobile Bottom Tab Bar: completely hidden while reading */}
      {!inImmersiveReader && (
        <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-[var(--bg-canvas)]/95 backdrop-blur-md border-t border-[var(--border-hairline)] pb-safe">
          <div className="grid grid-cols-4 h-14 items-center">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`min-h-[48px] flex flex-col items-center justify-center gap-0.5 transition-colors ${
                    active ? 'text-[var(--accent)]' : 'text-[var(--text-secondary)]'
                  }`}
                >
                  <Icon className="w-[20px] h-[20px]" />
                  <span className="text-[11px] font-medium leading-none">
                    {item.label}
                    {item.id === 'config' && runningCount > 0 ? `·${runningCount}` : ''}
                  </span>
                </button>
              );
            })}
          </div>
        </nav>
      )}

      {/* Modals & Sheets */}
      <Suspense fallback={null}>
        {importOpen && (
          <ImportModal
            open={importOpen}
            onClose={() => setImportOpen(false)}
            onImported={(book, chs, assets) => void handleImported(book, chs, assets)}
          />
        )}

        {lightboxIll && (
          <ImageLightbox
            illustration={lightboxIll}
            characters={characters}
            schemes={schemes}
            bookTitle={lightboxBookTitle}
            openaiConfig={openaiConfig}
            hasCloudAi={Boolean(openaiConfig.baseUrl.trim() && openaiConfig.model.trim())}
            onClose={() => setLightboxIll(null)}
            onRegenerate={(ill, edits) => void handleRegenerateFromLightbox(ill, edits)}
            onJumpToParagraph={(ill) => void handleJumpFromLightbox(ill)}
            onSetAsCover={(ill) => handleUpdateBook(ill.bookId, { coverDataUrl: ill.imageDataUrl })}
            onDelete={(id) => void handleDeleteIllustration(id)}
            lockedCharacterIds={lockedCharacterIds}
            characterLocksReady={characterLocksReady}
            characterLocksLoadFailed={characterLocksLoadFailed}
            onApplyTwinTailChanges={handleApplyTwinTailCharacterChanges}
            onUndoTwinTailChanges={handleUndoTwinTailCharacterChanges}
          />
        )}
      </Suspense>

      {/* Quick Replace Rule Modal */}
      {quickRuleModal && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-xs p-0 sm:p-4"
          onClick={() => setQuickRuleModal(null)}
        >
          <div
            className="animate-sheet-up w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-[var(--bg-surface)] text-[var(--text-primary)] border border-[var(--border-hairline)] overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--border-hairline)]">
              <h2 className="text-base font-semibold">快捷加入替换净化规则</h2>
              <button
                type="button"
                onClick={() => setQuickRuleModal(null)}
                aria-label="关闭"
                className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg hover:bg-[var(--bg-subtle)]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 pb-safe space-y-3">
              <label className="block">
                <span className="text-xs text-[var(--text-muted)] block mb-1">
                  查找内容（可精简为需要替换的错字或广告词）
                </span>
                <input
                  type="text"
                  value={quickRuleModal.pattern}
                  onChange={(e) =>
                    setQuickRuleModal({ ...quickRuleModal, pattern: e.target.value })
                  }
                  className="w-full h-11 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm"
                />
              </label>
              <label className="block">
                <span className="text-xs text-[var(--text-muted)] block mb-1">
                  替换为（留空则删除该文本）
                </span>
                <input
                  type="text"
                  value={quickRuleModal.replacement}
                  onChange={(e) =>
                    setQuickRuleModal({ ...quickRuleModal, replacement: e.target.value })
                  }
                  className="w-full h-11 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm"
                />
              </label>
              <label className="block">
                <span className="text-xs text-[var(--text-muted)] block mb-1">生效范围</span>
                <select
                  value={quickRuleModal.bookId}
                  onChange={(e) =>
                    setQuickRuleModal({ ...quickRuleModal, bookId: e.target.value })
                  }
                  className="w-full h-11 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm"
                >
                  {activeBook && <option value={activeBook.id}>仅当前小说《{activeBook.title}》</option>}
                  <option value="">全局全部小说</option>
                </select>
              </label>
              <button
                type="button"
                onClick={handleSaveQuickRule}
                className="w-full h-11 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-sm font-medium mt-1"
              >
                保存并立即生效
              </button>
            </div>
          </div>
        </div>
      )}

      {notice && (
        <div className="fixed left-1/2 -translate-x-1/2 bottom-20 lg:bottom-8 z-50 px-4 py-2 rounded-full bg-[var(--text-primary)] text-[var(--bg-canvas)] text-xs font-medium shadow-lg pointer-events-none whitespace-nowrap">
          {notice}
        </div>
      )}
    </div>
  );
}
