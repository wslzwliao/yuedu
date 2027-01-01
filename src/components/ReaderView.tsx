import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Image as ImageIcon,
  List,
  Loader2,
  Minus,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
  X,
} from 'lucide-react';
import { ApiLogsPanel } from './ApiLogsPanel';
import {
  filterAutoPayloadsByMinGap,
  generateAutoChapterPayloadsWithMemory,
  generateAutoParagraphPayloadWithMemory,
  renderOutfitTimelineAt,
  type AutoEnqueuePayload,
} from '../lib/autoIllustrator';
import { compressBackgroundImageFile } from '../lib/imageCompress';
import { deleteChapterMemory, getChapterMemoriesByBook, hasChapterGeneratedImage, saveChapterMemory } from '../lib/db';
import { buildChapterMemoryFromIllustrationSelections } from '../lib/chapterMemory';
import { recordClientDiagnostic } from '../lib/clientDiagnostics';
import { matchCharactersInText } from '../lib/promptBuilder';
import { applyConversion, CONVERSION_LABELS } from '../lib/textEngine';
import type {
  Book,
  BookAsset,
  Chapter,
  CharacterCard,
  ConversionMode,
  Illustration,
  ImageEndpoint,
  ImageScheme,
  OpenAiConfig,
  PageTurnMode,
  PromptPreset,
  QueueTask,
  ReaderFontFamily,
  ReaderSettings,
  ReaderTheme,
  ChapterMemory,
} from '../types';

function compareIllustrationOrder(a: Illustration, b: Illustration): number {
  if (a.recipe.storyboardBatchId && a.recipe.storyboardBatchId === b.recipe.storyboardBatchId) {
    return (a.recipe.storyboardFrameIndex ?? 0) - (b.recipe.storyboardFrameIndex ?? 0);
  }
  return a.createdAt - b.createdAt;
}

interface ReaderViewProps {
  book: Book | null;
  chapters: Chapter[];
  bookAssets: BookAsset[];
  illustrations: Illustration[];
  readerSettings: ReaderSettings;
  endpoints: ImageEndpoint[];
  openaiConfig: OpenAiConfig;
  characters: CharacterCard[];
  schemes: ImageScheme[];
  presets: PromptPreset[];
  activePresetId: string;
  activeSchemeId: string;
  activeEndpointId: string;
  queueTasks: QueueTask[];
  focusParagraphIndex: number | null;
  onFocusHandled: () => void;
  onUpdateProgress: (chapterIndex: number, paragraphIndex: number) => void;
  onUpdateBook: (patch: Partial<Book>) => void;
  onUpdateReaderSettings: (patch: Partial<ReaderSettings>) => void;
  onEnqueueFromSelection: (
    chapter: Chapter,
    paragraphIndex: number,
    selectedText: string,
    userWish?: string,
    storyboardFramePolicy?: 'single' | 'preset'
  ) => void;
  onEnqueueImage: (payload: AutoEnqueuePayload) => void;
  onOpenLightbox: (ill: Illustration) => void;
  onDeleteIllustration: (id: string) => void;
  onOpenBookGallery: (bookId: string) => void;
  onRetryTask: (taskId: string) => void;
  onGoToShelf: () => void;
}

const READER_THEMES: Array<{
  id: ReaderTheme;
  label: string;
  swatch: string;
  rgb: string;
  isDark: boolean;
}> = [
  { id: 'paper', label: '纸白', swatch: '#faf9f6', rgb: '250, 249, 246', isDark: false },
  { id: 'parchment', label: '护眼', swatch: '#f3ecdc', rgb: '243, 236, 220', isDark: false },
  { id: 'linen', label: '暖杏', swatch: '#f5ebe0', rgb: '245, 235, 224', isDark: false },
  { id: 'sage', label: '青瓷', swatch: '#eaf0e8', rgb: '234, 240, 232', isDark: false },
  { id: 'sky', label: '晴蓝', swatch: '#e7f0f7', rgb: '231, 240, 247', isDark: false },
  { id: 'blush', label: '樱雾', swatch: '#f6eaee', rgb: '246, 234, 238', isDark: false },
  { id: 'charcoal', label: '淡黑', swatch: '#26282c', rgb: '38, 40, 44', isDark: true },
  { id: 'night', label: '夜间', swatch: '#16181c', rgb: '22, 24, 28', isDark: true },
  { id: 'oled', label: '纯黑', swatch: '#000000', rgb: '0, 0, 0', isDark: true },
];

const PAGE_TURN_MODES: Array<{ id: PageTurnMode; label: string; desc: string }> = [
  { id: 'scroll', label: '上下滚动', desc: '连续长页' },
  { id: 'slide', label: '左右平移', desc: '平滑翻页' },
];

const FONT_FAMILIES: Array<{ id: ReaderFontFamily; label: string; className: string }> = [
  { id: 'serif', label: '宋体 / 衬线', className: 'font-serif-editorial' },
  { id: 'sans', label: '黑体 / 无衬线', className: 'font-reader-sans' },
  { id: 'kai', label: '楷体', className: 'font-reader-kai' },
];

const PAGE_GAP = 0;
const SLIDE_DURATION_MS = 400;

interface CrossTurnState {
  direction: 'next' | 'prev';
  offsetX: number;
  animate: boolean;
}

interface SelectionUnit {
  paragraphIndex: number;
  text: string;
  isParaStart: boolean;
}

function isInteractiveTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(target.closest('button:not([data-reader-swipe-image]), a, input, select, textarea, [data-no-reader-tap]'));
}

function measureColumnPageCount(colEl: HTMLElement, stride: number): number {
  if (stride <= 0) return 1;
  const scrollBasedCount = Math.max(1, Math.ceil((colEl.scrollWidth - 2) / stride));
  const colLeft = colEl.getBoundingClientRect().left;
  let maxPaintedPage = 0;

  // Measure real visible content fragments (never scrolled-off horizontal carousel items)
  const targets = colEl.querySelectorAll('header, [data-para-content], [data-page-leaf]');
  targets.forEach((node) => {
    if (!(node instanceof HTMLElement)) return;
    const rects = node.getClientRects();
    for (let i = 0; i < rects.length; i += 1) {
      const rect = rects[i];
      if (rect.width <= 0.5 || rect.height <= 0.5) continue;
      const relLeft = rect.left - colLeft;
      const relRight = rect.right - colLeft;
      if (relRight <= 2) continue;
      const startPage = Math.max(1, Math.floor((relLeft + 2) / stride) + 1);
      const endPage = Math.max(startPage, Math.ceil((relRight - 2) / stride));
      if (endPage > maxPaintedPage) maxPaintedPage = endPage;
    }
  });

  if (maxPaintedPage <= 0) {
    return scrollBasedCount;
  }
  return Math.max(1, maxPaintedPage);
}

function getElementStartX(el: HTMLElement, colEl: HTMLElement | null): number {
  if (!colEl) return el.offsetLeft;
  const colLeft = colEl.getBoundingClientRect().left;
  const rects = el.getClientRects();
  let minLeft = Number.POSITIVE_INFINITY;
  for (let i = 0; i < rects.length; i += 1) {
    const r = rects[i];
    if (r.width <= 0.5 && r.height <= 0.5) continue;
    const rel = r.left - colLeft;
    if (rel < minLeft) minLeft = rel;
  }
  if (Number.isFinite(minLeft)) return minLeft;
  return el.getBoundingClientRect().left - colLeft;
}

function splitIntoSentences(text: string): string[] {
  const parts = text.match(/[^。！？；，、：…\n]*[。！？；，、：…]+[”’」』）)]*|[^。！？；，、：…\n]+/g);
  if (!parts) return text.trim() ? [text.trim()] : [];
  return parts.map((s) => s.trim()).filter(Boolean);
}

function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function NumericStepper({
  label,
  value,
  min,
  max,
  step,
  decimals = 0,
  unit = '',
  disabled = false,
  compact = false,
  onChange,
}: {
  label?: string;
  value: number;
  min: number;
  max: number;
  step: number;
  decimals?: number;
  unit?: string;
  disabled?: boolean;
  compact?: boolean;
  onChange: (next: number) => void;
}) {
  const formatVal = (v: number) => (decimals > 0 ? v.toFixed(decimals) : String(Math.round(v)));
  const [draft, setDraft] = useState(formatVal(value));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) {
      setDraft(formatVal(value));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, decimals, focused]);

  const commit = (raw: string) => {
    const cleaned = raw.trim().replace(/[^\d.-]/g, '');
    const parsed = Number(cleaned);
    if (!cleaned || !Number.isFinite(parsed)) {
      setDraft(formatVal(value));
      return;
    }
    const clamped = clampNumber(parsed, min, max);
    const rounded = decimals > 0 ? Number(clamped.toFixed(decimals)) : Math.round(clamped);
    onChange(rounded);
    setDraft(formatVal(rounded));
  };

  const dec = () => {
    const next = clampNumber(value - step, min, max);
    onChange(decimals > 0 ? Number(next.toFixed(decimals)) : Math.round(next));
  };

  const inc = () => {
    const next = clampNumber(value + step, min, max);
    onChange(decimals > 0 ? Number(next.toFixed(decimals)) : Math.round(next));
  };

  const btnCls = compact ? 'min-w-[34px] min-h-[36px]' : 'min-w-[42px] min-h-[40px]';
  const inputWidth = compact ? 'w-[42px]' : 'w-[54px]';

  return (
    <div className="inline-flex items-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] overflow-hidden shrink-0">
      <button
        type="button"
        disabled={disabled || value <= min + 0.0001}
        onClick={dec}
        aria-label={label ? `减小${label}` : '减小'}
        className={`${btnCls} flex items-center justify-center hover:bg-[var(--bg-subtle)] disabled:opacity-30 transition-colors`}
      >
        <Minus className={compact ? 'w-3.5 h-3.5' : 'w-4 h-4'} />
      </button>
      <div className="inline-flex items-center justify-center px-1 border-x border-[var(--border-hairline)]/60">
        <input
          type="text"
          inputMode={decimals > 0 ? 'decimal' : 'numeric'}
          disabled={disabled}
          value={draft}
          aria-label={label || '数值'}
          onFocus={(e) => {
            setFocused(true);
            e.target.select();
          }}
          onChange={(e) => {
            const val = e.target.value;
            if (/^[\d.]*$/.test(val)) setDraft(val);
          }}
          onBlur={() => {
            setFocused(false);
            commit(draft);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.currentTarget.blur();
            } else if (e.key === 'Escape') {
              setDraft(formatVal(value));
              setFocused(false);
              e.currentTarget.blur();
            }
          }}
          className={`${inputWidth} h-8 bg-transparent text-center text-xs font-medium tabular-nums focus:outline-none disabled:opacity-45`}
        />
        {unit && (
          <span className="text-[11px] text-[var(--text-muted)] pr-0.5 select-none">{unit}</span>
        )}
      </div>
      <button
        type="button"
        disabled={disabled || value >= max - 0.0001}
        onClick={inc}
        aria-label={label ? `增大${label}` : '增大'}
        className={`${btnCls} flex items-center justify-center hover:bg-[var(--bg-subtle)] disabled:opacity-30 transition-colors`}
      >
        <Plus className={compact ? 'w-3.5 h-3.5' : 'w-4 h-4'} />
      </button>
    </div>
  );
}

export function ReaderView({
  book,
  chapters,
  bookAssets,
  illustrations,
  readerSettings,
  endpoints,
  openaiConfig,
  characters,
  schemes,
  presets,
  activePresetId,
  activeSchemeId,
  activeEndpointId,
  queueTasks,
  focusParagraphIndex,
  onFocusHandled,
  onUpdateProgress,
  onUpdateBook,
  onUpdateReaderSettings,
  onEnqueueFromSelection,
  onEnqueueImage,
  onOpenLightbox,
  onDeleteIllustration,
  onOpenBookGallery,
  onRetryTask,
  onGoToShelf,
}: ReaderViewProps) {
  const [menuVisible, setMenuVisible] = useState(false);
  const [ageBodySettingsOpen, setAgeBodySettingsOpen] = useState(false);
  const [selectedParagraph, setSelectedParagraph] = useState<number | null>(null);
  const [selectionUnits, setSelectionUnits] = useState<SelectionUnit[]>([]);
  const [selectionCurrentPageIndices, setSelectionCurrentPageIndices] = useState<number[]>([]);
  const [selStart, setSelStart] = useState(0);
  const [selEnd, setSelEnd] = useState(0);
  const [freeSelText, setFreeSelText] = useState('');
  const [chapterTransitionHidden, setChapterTransitionHidden] = useState(false);
  const [autoToast, setAutoToast] = useState<{ text: string; isError?: boolean } | null>(null);
  const [drawer, setDrawer] = useState<'none' | 'toc' | 'settings' | 'logs' | 'gallery'>('none');
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);
  const [paraCollapseOverrides, setParaCollapseOverrides] = useState<Record<string, boolean>>({});
  const [paraImageIndexMap, setParaImageIndexMap] = useState<Record<string, number>>({});
  const [confirmDeleteIllId, setConfirmDeleteIllId] = useState<string | null>(null);
  const [previewAsset, setPreviewAsset] = useState<{ src: string; alt: string } | null>(null);
  const [chapterMemories, setChapterMemories] = useState<ChapterMemory[]>([]);
  const [chapterMemoryPanelOpen, setChapterMemoryPanelOpen] = useState(false);
  const [selectedChapterMemoryId, setSelectedChapterMemoryId] = useState<string | null>(null);
  const [chapterMemoryLoadedKey, setChapterMemoryLoadedKey] = useState<string | null>(null);
  const [editingMemoryId, setEditingMemoryId] = useState<string | null>(null);
  const [editingMemorySummary, setEditingMemorySummary] = useState('');
  const [editingMemoryCharacters, setEditingMemoryCharacters] = useState('');
  const [editingMemoryScenes, setEditingMemoryScenes] = useState('');
  const [editingMemoryVisualMoments, setEditingMemoryVisualMoments] = useState('');
  const [highlightedParagraph, setHighlightedParagraph] = useState<number | null>(null);
  const [returnBookmark, setReturnBookmark] = useState<{
    chapterIndex: number;
    paragraphIndex: number;
    label: string;
  } | null>(null);

  // Pagination state (used in 'slide' mode)
  const [pageIndex, setPageIndex] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [scrollProgressPct, setScrollProgressPct] = useState(0);
  const [pageSize, setPageSize] = useState<{ width: number; height: number }>({ width: 0, height: 0 });
  const [dragOffsetX, setDragOffsetX] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [crossTurn, setCrossTurn] = useState<CrossTurnState | null>(null);
  const [suppressTransition, setSuppressTransition] = useState(false);
  const [prevLastPageInfo, setPrevLastPageInfo] = useState<{ chapterId: string; lastPage: number } | null>(null);
  const [uploadingBg, setUploadingBg] = useState(false);
  const bgFileInputRef = useRef<HTMLInputElement>(null);
  const crossTimerRef = useRef<number | null>(null);
  const crossRafRef = useRef<number | null>(null);
  const suppressRafRef = useRef<number | null>(null);
  const chapterRevealTimerRef = useRef<number | null>(null);
  const selDragRef = useRef<'start' | 'end' | null>(null);
  const selContentRef = useRef<HTMLDivElement | null>(null);

  // Track native mouse/touch free text selection inside the "选取正文" modal
  useEffect(() => {
    if (selectedParagraph === null) return;
    const handleSelectionChange = () => {
      const container = selContentRef.current;
      if (!container) return;
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return;
      const anchorInside = sel.anchorNode ? container.contains(sel.anchorNode) : false;
      const focusInside = sel.focusNode ? container.contains(sel.focusNode) : false;
      if (!anchorInside && !focusInside) return;
      const text = sel.toString().trim();
      if (text.length > 0) {
        setFreeSelText(text);
      }
    };
    document.addEventListener('selectionchange', handleSelectionChange);
    return () => {
      document.removeEventListener('selectionchange', handleSelectionChange);
    };
  }, [selectedParagraph]);
  const pendingLastPageRef = useRef(false);
  const pendingFocusParaRef = useRef<{ idx: number; highlight: boolean } | null>(null);
  const restoredKeyRef = useRef<string | null>(null);
  const restoringRef = useRef(false);
  const saveTimerRef = useRef<number | null>(null);
  const onUpdateProgressRef = useRef(onUpdateProgress);
  onUpdateProgressRef.current = onUpdateProgress;

  const viewportRef = useRef<HTMLDivElement>(null);
  const columnsRef = useRef<HTMLDivElement>(null);
  const prevMeasureRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const paragraphRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const singleTapTimerRef = useRef<number | null>(null);
  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null);
  const selModalOpenedAtRef = useRef(0);
  const touchSwipeRef = useRef<{
    x: number;
    y: number;
    time: number;
    lockedAxis: 'none' | 'x' | 'y';
    lastDx: number;
    paraIdx: number | null;
  } | null>(null);
  const mouseDownPosRef = useRef<{ x: number; y: number } | null>(null);
  const lastTouchTimeRef = useRef(0);
  const suppressImageClickAfterSwipeRef = useRef(false);
  const highlightTimerRef = useRef<number | null>(null);
  const autoToastTimerRef = useRef<number | null>(null);
  const autoTriggeredKeysRef = useRef<Set<string>>(new Set());
  const manualChapterGenLockRef = useRef<Set<string>>(new Set());
  const recentAutoTextsRef = useRef<Map<string, string[]>>(new Map());
  const forwardPageCountByChapterRef = useRef<Map<string, number>>(new Map());
  const furthestPageByChapterRef = useRef<Map<string, number>>(new Map());
  const pendingPageAutoGenRef = useRef(false);
  const pendingPageTraceByChapterRef = useRef<Map<string, { id: string; currentPage: number; count: number; threshold: number }>>(new Map());
  const autoPageTraceByParagraphRef = useRef<Map<string, { id: string; startedAt: number; taskId?: string; lastStatus?: string }>>(new Map());

  const isPaginated = readerSettings.pageTurnMode === 'slide';
  const fontClassName =
    FONT_FAMILIES.find((f) => f.id === readerSettings.fontFamily)?.className || 'font-serif-editorial';

  const chapterIndex = book
    ? Math.min(Math.max(0, book.progress.chapterIndex), Math.max(0, chapters.length - 1))
    : 0;
  const chapter = chapters[chapterIndex];
  const prevChapter = chapterIndex > 0 ? chapters[chapterIndex - 1] : null;
  const nextChapter = chapterIndex < chapters.length - 1 ? chapters[chapterIndex + 1] : null;
  const initialPara = book ? Math.max(0, book.progress.paragraphIndex || 0) : 0;

  const latestProgressRef = useRef<{ chapterIndex: number; paragraphIndex: number }>({
    chapterIndex,
    paragraphIndex: initialPara,
  });
  const lastSavedProgressRef = useRef<{ chapterIndex: number; paragraphIndex: number }>({
    chapterIndex,
    paragraphIndex: initialPara,
  });

  const assetMap = useMemo(() => {
    const map = new Map<string, BookAsset>();
    for (const asset of bookAssets) {
      map.set(asset.id, asset);
    }
    return map;
  }, [bookAssets]);

  const bookIllustrations = useMemo(
    () => (book ? illustrations.filter((ill) => ill.bookId === book.id) : []),
    [illustrations, book]
  );

  const bookImagesByChapter = useMemo(() => {
    const outer = new Map<string, Map<number, Illustration[]>>();
    for (const ill of bookIllustrations) {
      let inner = outer.get(ill.chapterId);
      if (!inner) {
        inner = new Map<number, Illustration[]>();
        outer.set(ill.chapterId, inner);
      }
      const list = inner.get(ill.paragraphIndex) || [];
      list.push(ill);
      inner.set(ill.paragraphIndex, list);
    }
    outer.forEach((inner) => inner.forEach((list) => list.sort(compareIllustrationOrder)));
    return outer;
  }, [bookIllustrations]);

  const chapterImagesByPara = useMemo(
    () => (chapter ? bookImagesByChapter.get(chapter.id) || new Map<number, Illustration[]>() : new Map<number, Illustration[]>()),
    [bookImagesByChapter, chapter]
  );

  // This marker survives deleting the image itself, so automatic chapter generation
  // will not silently recreate an image the user previously removed.
  const [persistedChapterRecord, setPersistedChapterRecord] = useState<{
    key: string;
    exists: boolean;
  } | null>(null);
  useEffect(() => {
    let cancelled = false;
    if (!book || !chapter) {
      setPersistedChapterRecord(null);
      return;
    }
    const key = `${book.id}:${chapter.id}`;
    setPersistedChapterRecord(null);
    void hasChapterGeneratedImage(book.id, chapter.id)
      .then((exists) => {
        if (!cancelled) setPersistedChapterRecord({ key, exists });
      })
      .catch(() => {
        if (!cancelled) setPersistedChapterRecord({ key, exists: false });
      });
    return () => {
      cancelled = true;
    };
  }, [book?.id, chapter?.id]);

  const charMap = useMemo(() => new Map(characters.map((c) => [c.id, c])), [characters]);

  const bookScopedCharacters = useMemo(
    () => (book ? characters.filter((c) => !c.bookId || c.bookId === book.id) : []),
    [characters, book]
  );

  const resolveIllCharIds = useCallback(
    (ill: Illustration): string[] => {
      const validIds = ill.characterIds.filter((id) => charMap.has(id));
      if (validIds.length > 0) return Array.from(new Set(validIds));
      const text = ill.recipe.rawSelection || '';
      if (!text) return [];
      const inferred: string[] = [];
      for (const c of bookScopedCharacters) {
        const keys = [c.name, ...c.aliases].map((k) => k.trim()).filter(Boolean);
        if (keys.some((k) => text.includes(k))) {
          inferred.push(c.id);
        }
      }
      return Array.from(new Set(inferred));
    },
    [charMap, bookScopedCharacters]
  );

  const currentChapterIllustrations = useMemo(() => {
    if (!chapter) return [];
    return bookIllustrations
      .filter((ill) => ill.chapterId === chapter.id)
      .sort((a, b) => a.paragraphIndex - b.paragraphIndex || compareIllustrationOrder(a, b));
  }, [bookIllustrations, chapter]);

  const bookGalleryByCharacter = useMemo(() => {
    const groups = new Map<string, { key: string; name: string; items: Illustration[]; isUnassigned?: boolean }>();
    const unassigned: Illustration[] = [];
    for (const ill of bookIllustrations) {
      const ids = resolveIllCharIds(ill);
      if (ids.length === 0) {
        unassigned.push(ill);
        continue;
      }
      for (const id of ids) {
        const c = charMap.get(id);
        if (!c) continue;
        const existing = groups.get(id);
        if (existing) {
          existing.items.push(ill);
        } else {
          groups.set(id, { key: id, name: c.name, items: [ill] });
        }
      }
    }
    const list = Array.from(groups.values()).sort(
      (a, b) => b.items.length - a.items.length || a.name.localeCompare(b.name, 'zh-CN')
    );
    const sortGalleryItems = (a: Illustration, b: Illustration) =>
      b.chapterIndex - a.chapterIndex ||
      (a.recipe.storyboardBatchId && a.recipe.storyboardBatchId === b.recipe.storyboardBatchId
        ? (a.recipe.storyboardFrameIndex ?? 0) - (b.recipe.storyboardFrameIndex ?? 0)
        : b.createdAt - a.createdAt);
    list.forEach((g) => g.items.sort(sortGalleryItems));
    if (unassigned.length > 0) {
      unassigned.sort(sortGalleryItems);
      list.push({
        key: '__unassigned__',
        name: '未关联角色 / 场景与群像',
        items: unassigned,
        isUnassigned: true,
      });
    }
    return list;
  }, [bookIllustrations, resolveIllCharIds, charMap]);

  const chapterTasksByPara = useMemo(() => {
    const map = new Map<number, QueueTask[]>();
    if (!chapter) return map;
    for (const task of queueTasks) {
      if (task.chapterId !== chapter.id || task.status === 'done') continue;
      const list = map.get(task.paragraphIndex) || [];
      list.push(task);
      map.set(task.paragraphIndex, list);
    }
    return map;
  }, [queueTasks, chapter]);

  const imageCountByChapter = useMemo(() => {
    const map = new Map<string, number>();
    for (const ill of bookIllustrations) {
      map.set(ill.chapterId, (map.get(ill.chapterId) || 0) + 1);
    }
    return map;
  }, [bookIllustrations]);

  const clearSingleTapTimer = () => {
    if (singleTapTimerRef.current !== null) {
      window.clearTimeout(singleTapTimerRef.current);
      singleTapTimerRef.current = null;
    }
  };

  const clearSaveTimer = () => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
  };

  const flushProgressSave = useCallback(() => {
    clearSaveTimer();
    const latest = latestProgressRef.current;
    const saved = lastSavedProgressRef.current;
    if (latest.chapterIndex !== saved.chapterIndex || latest.paragraphIndex !== saved.paragraphIndex) {
      lastSavedProgressRef.current = { ...latest };
      onUpdateProgressRef.current(latest.chapterIndex, latest.paragraphIndex);
    }
  }, []);

  const scheduleProgressSave = useCallback((chIdx: number, paraIdx: number) => {
    const clampedPara = Math.max(0, paraIdx);
    latestProgressRef.current = { chapterIndex: chIdx, paragraphIndex: clampedPara };
    if (
      lastSavedProgressRef.current.chapterIndex === chIdx &&
      lastSavedProgressRef.current.paragraphIndex === clampedPara
    ) {
      clearSaveTimer();
      return;
    }
    clearSaveTimer();
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      const latest = latestProgressRef.current;
      lastSavedProgressRef.current = { ...latest };
      onUpdateProgressRef.current(latest.chapterIndex, latest.paragraphIndex);
    }, 350);
  }, []);

  // Flush reading progress on hide, page close/refresh, and unmount
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') flushProgressSave();
    };
    const onPageHide = () => flushProgressSave();
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', onPageHide);
      clearSingleTapTimer();
      if (highlightTimerRef.current !== null) window.clearTimeout(highlightTimerRef.current);
      if (autoToastTimerRef.current !== null) window.clearTimeout(autoToastTimerRef.current);
      if (crossTimerRef.current !== null) window.clearTimeout(crossTimerRef.current);
      if (crossRafRef.current !== null) window.cancelAnimationFrame(crossRafRef.current);
      if (suppressRafRef.current !== null) window.cancelAnimationFrame(suppressRafRef.current);
      if (chapterRevealTimerRef.current !== null) window.clearTimeout(chapterRevealTimerRef.current);
      flushProgressSave();
    };
  }, [flushProgressSave]);

  const clearCrossTimers = useCallback(() => {
    if (crossTimerRef.current !== null) {
      window.clearTimeout(crossTimerRef.current);
      crossTimerRef.current = null;
    }
    if (crossRafRef.current !== null) {
      window.cancelAnimationFrame(crossRafRef.current);
      crossRafRef.current = null;
    }
  }, []);

  const snapWithoutTransition = useCallback(() => {
    setSuppressTransition(true);
    if (suppressRafRef.current !== null) window.cancelAnimationFrame(suppressRafRef.current);
    suppressRafRef.current = window.requestAnimationFrame(() => {
      suppressRafRef.current = window.requestAnimationFrame(() => {
        suppressRafRef.current = null;
        setSuppressTransition(false);
      });
    });
  }, []);

  const showAutoToast = useCallback((text: string, isError = false) => {
    setAutoToast({ text, isError });
    if (autoToastTimerRef.current !== null) window.clearTimeout(autoToastTimerRef.current);
    autoToastTimerRef.current = window.setTimeout(() => {
      setAutoToast(null);
      autoToastTimerRef.current = null;
    }, isError ? 4200 : 2800);
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (!book) {
      setChapterMemories([]);
      setChapterMemoryLoadedKey(null);
      return;
    }
    const loadKey = book.id;
    setChapterMemoryLoadedKey(null);
    void getChapterMemoriesByBook(book.id)
      .then((items) => {
        if (!cancelled) {
          setChapterMemories(items.sort((a, b) => a.chapterIndex - b.chapterIndex));
          setChapterMemoryLoadedKey(loadKey);
          console.info('[yuedu:chapter-memory]', { stage: 'load', requestId: 'book:' + loadKey, bookId: loadKey, recordCount: items.length, readyCount: items.filter((item) => item.status === 'ready').length, result: 'loaded' });
          recordClientDiagnostic({ source: '章节记忆', stage: 'load', bookId: loadKey, summary: '章节记忆读取完成', detail: '记录 ' + items.length + ' 条，其中可用 ' + items.filter((item) => item.status === 'ready').length + ' 条' });
        }
      })
      .catch((error) => {
        if (!cancelled) {
          setChapterMemories([]);
          setChapterMemoryLoadedKey(loadKey);
          console.error('[yuedu:chapter-memory]', { stage: 'load-failed', requestId: 'book:' + loadKey, bookId: loadKey, error: error instanceof Error ? error.message : String(error) });
          recordClientDiagnostic({ source: '章节记忆', stage: 'load-failed', outcome: 'error', bookId: loadKey, summary: '章节记忆读取失败', detail: error instanceof Error ? error.message : String(error) });
        }
      });
    return () => { cancelled = true; };
  }, [book?.id, chapter?.id]);

  const persistChapterIllustrationMemory = useCallback(async (target: Chapter, payloads: Array<Pick<AutoEnqueuePayload, 'paragraphIndex' | 'rawSelection' | 'characterIds'>>, source: 'auto' | 'manual-selection' = 'auto') => {
    if (!readerSettings.chapterMemoryEnabled || (source === 'auto' && !readerSettings.autoGenChapter) || !payloads.length) {
      const reason = !readerSettings.chapterMemoryEnabled ? '章节记忆功能未开启' : source === 'auto' && !readerSettings.autoGenChapter ? '自动章节生图未开启' : '没有可保存的选段';
      console.info('[yuedu:chapter-memory]', { stage: 'skipped', bookId: target.bookId, chapterId: target.id, source, reason, payloadCount: payloads.length });
      recordClientDiagnostic({ source: '章节记忆', stage: 'skipped', outcome: 'empty', bookId: target.bookId, chapterId: target.id, summary: '章节记忆未执行', detail: reason });
      return;
    }
    const requestId = 'chapter:' + target.id + ':' + Date.now().toString(36);
    console.info('[yuedu:chapter-memory]', { stage: 'build-start', requestId, bookId: target.bookId, chapterId: target.id, payloadCount: payloads.length, source });
    recordClientDiagnostic({ source: '章节记忆', stage: 'build-start', requestId, bookId: target.bookId, chapterId: target.id, summary: source === 'manual-selection' ? '手动选区已加入章节记忆' : '开始构建章节记忆', detail: '选段 ' + payloads.length + ' 个' });
    try {
      const previous = chapterMemories.find((item) => item.chapterId === target.id);
      const memory = buildChapterMemoryFromIllustrationSelections(
        target,
        payloads.map((item) => ({
          paragraphIndex: item.paragraphIndex,
          rawSelection: item.rawSelection,
          characterIds: item.characterIds,
        })),
        characters,
        previous
      );
      console.info('[yuedu:chapter-memory]', { stage: 'persist-start', requestId, chapterId: target.id, visualMomentCount: memory.visualMoments.length, characterCount: memory.characters.length, fantasyElementCount: memory.fantasyElements?.length || 0 });
      recordClientDiagnostic({ source: '章节记忆', stage: 'persist-start', requestId, bookId: target.bookId, chapterId: target.id, summary: '正在保存章节记忆', detail: '画面 ' + memory.visualMoments.length + ' 个；角色 ' + memory.characters.length + ' 个；幻想要素 ' + (memory.fantasyElements?.length || 0) + ' 个' });
      await saveChapterMemory(memory);
      console.info('[yuedu:chapter-memory]', { stage: 'persist-success', requestId, chapterId: target.id, status: memory.status, result: 'saved' });
      recordClientDiagnostic({ source: '章节记忆', stage: 'persist-success', requestId, bookId: target.bookId, chapterId: target.id, summary: '章节记忆已保存', detail: '本次选段已并入本章记忆' });
      setChapterMemories((items) => [
        ...items.filter((item) => item.chapterId !== target.id),
        memory,
      ].sort((a, b) => a.chapterIndex - b.chapterIndex));
    } catch (error) {
      console.error('[yuedu:chapter-memory]', { stage: 'persist-failed', requestId, chapterId: target.id, result: 'failed', error: error instanceof Error ? error.message : String(error) });
      recordClientDiagnostic({ source: '章节记忆', stage: 'persist-failed', outcome: 'error', requestId, bookId: target.bookId, chapterId: target.id, summary: '章节记忆保存失败', detail: error instanceof Error ? error.message : String(error) });
      showAutoToast('章节生图记忆保存失败，但不会影响图片生成', true);
    }
  }, [readerSettings.chapterMemoryEnabled, readerSettings.autoGenChapter, chapterMemories, characters, showAutoToast]);

  const handleSaveMemorySummary = useCallback(async (memory: ChapterMemory) => {
    const target = chapters.find((item) => item.id === memory.chapterId);
    const parseLines = (value: string) => value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    const existingCharacters = new Map(memory.characters.map((item) => [item.name, item]));
    const characters = parseLines(editingMemoryCharacters).flatMap((line) => {
      const [name = '', state = '', relationship = ''] = line.split('｜').map((part) => part.trim());
      if (!name) return [];
      return [{ name, aliases: existingCharacters.get(name)?.aliases || [], state, relationship }];
    }).slice(0, 40);
    const scenes = parseLines(editingMemoryScenes).flatMap((line) => {
      const [location = '', description = '', mood = ''] = line.split('｜').map((part) => part.trim());
      return location ? [{ location, description, mood }] : [];
    }).slice(0, 40);
    const visualMoments = parseLines(editingMemoryVisualMoments).flatMap((line) => {
      const [rawIndex = '', summary = '', reason = '', sceneKey = ''] = line.split('｜').map((part) => part.trim());
      const paragraphIndex = Number(rawIndex);
      if (!Number.isInteger(paragraphIndex) || paragraphIndex < 0 ||
          (target && paragraphIndex >= target.paragraphs.length) || !summary) return [];
      return [{ paragraphIndex, summary, reason, sceneKey }];
    }).slice(0, 40);
    const updated: ChapterMemory = {
      ...memory,
      summary: editingMemorySummary.trim(),
      characters,
      scenes,
      visualMoments,
      updatedAt: Date.now(),
    };
    try {
      await saveChapterMemory(updated);
      setChapterMemories((items) => items.map((item) => item.chapterId === memory.chapterId ? updated : item));
      setEditingMemoryId(null);
      setEditingMemorySummary('');
      setEditingMemoryCharacters('');
      setEditingMemoryScenes('');
      setEditingMemoryVisualMoments('');
      showAutoToast('章节记忆已保存');
    } catch {
      showAutoToast('章节记忆保存失败，请重试', true);
    }
  }, [chapters, editingMemorySummary, editingMemoryCharacters, editingMemoryScenes, editingMemoryVisualMoments, showAutoToast]);

  const handleDeleteChapterMemory = useCallback(async (chapterId: string) => {
    await deleteChapterMemory(chapterId);
    setChapterMemories((items) => items.filter((item) => item.chapterId !== chapterId));
  }, []);

  const resolveAutoConfig = useCallback(() => {
    if (!book || !chapter) return null;
    const scheme =
      schemes.find((s) => s.id === (book.defaultSchemeId || activeSchemeId)) || schemes[0];
    const endpoint =
      endpoints.find((e) => e.id === (scheme?.endpointId || activeEndpointId) && e.enabled) ||
      endpoints.find((e) => e.enabled) ||
      endpoints[0];
    if (!scheme || !endpoint) {
      return { error: '自动生图需先配置生图接入点和画风方案' } as const;
    }
    return { scheme, endpoint } as const;
  }, [book, chapter, schemes, endpoints, activeSchemeId, activeEndpointId]);

  const enqueueManualChapterIllustrations = useCallback((targetChapter: Chapter | null) => {
    if (!book || !targetChapter) return;
    if (manualChapterGenLockRef.current.has(targetChapter.id)) return;
    const usesChapterMemory = readerSettings.chapterMemoryEnabled &&
      (readerSettings.autoGenSelectionMode === 'ai' || readerSettings.autoGenSelectionMode === 'hybrid');
    if (usesChapterMemory && chapterMemoryLoadedKey !== book.id) {
      showAutoToast('章节记忆仍在加载，请稍后再补图');
      return;
    }
    const resolved = resolveAutoConfig();
    if (!resolved) return;
    if ('error' in resolved) {
      showAutoToast(resolved.error || '自动生图配置不完整', true);
      return;
    }

    const excludedIndices = new Set<number>();
    for (const [paragraphIndex] of bookImagesByChapter.get(targetChapter.id) || []) {
      excludedIndices.add(paragraphIndex);
    }
    for (const task of queueTasks) {
      if (
        task.bookId === book.id &&
        task.chapterId === targetChapter.id &&
        task.status !== 'done' &&
        task.status !== 'error'
      ) {
        excludedIndices.add(task.paragraphIndex);
      }
    }
    // Page-turn and chapter generation share paragraph claims. Never enqueue a
    // paragraph already claimed by either automatic path.
    autoTriggeredKeysRef.current.forEach((key) => {
      const prefix = `p:${targetChapter.id}:`;
      if (!key.startsWith(prefix)) return;
      const index = Number(key.slice(prefix.length));
      if (Number.isInteger(index) && index >= 0) excludedIndices.add(index);
    });

    const remainingCount = Math.max(
      0,
      clampNumber(Math.round(readerSettings.autoGenChapterCount || 1), 1, 6) -
        new Set([
          ...(bookImagesByChapter.get(targetChapter.id)?.keys() || []),
          ...excludedIndices,
        ]).size
    );
    if (remainingCount <= 0) return;

    manualChapterGenLockRef.current.add(targetChapter.id);
    window.setTimeout(() => manualChapterGenLockRef.current.delete(targetChapter.id), 700);
    const payloads = filterAutoPayloadsByMinGap(generateAutoChapterPayloadsWithMemory({
      mode: readerSettings.autoGenSelectionMode || 'visual',
      memory: readerSettings.chapterMemoryEnabled ? chapterMemories.find((item) => item.chapterId === targetChapter.id) : undefined,
      previousMemories: readerSettings.chapterMemoryEnabled ? chapterMemories : undefined,
      book,
      chapter: targetChapter,
      count: remainingCount,
      excludedIndices,
      scheme: resolved.scheme,
      endpoint: resolved.endpoint,
      characters,

      defaultPromptMode: openaiConfig.promptMode,
      stripTags: openaiConfig.customStripTags,
      customFocus: readerSettings.autoGenCustomFocus,
      maxSearchChars: readerSettings.autoGenMaxSearchChars ?? 12000,
      audience: readerSettings.autoGenAudience || 'neutral',
    }), excludedIndices, readerSettings.autoGenMinImageGap ?? 0);

    if (payloads.length === 0) {
      showAutoToast(
        excludedIndices.size > 0
          ? '本章没有新的可用段落（已有图片和进行中的任务均已跳过）'
          : '本章未检测到符合当前偏好的可用画面，已跳过'
      );
      return;
    }

    void persistChapterIllustrationMemory(targetChapter, payloads);
    const useAi = Boolean(readerSettings.autoGenUseAiPrompt);
    const focusWish = readerSettings.autoGenCustomFocus.trim() || undefined;
    for (const payload of payloads) {
      autoTriggeredKeysRef.current.add(`p:${targetChapter.id}:${payload.paragraphIndex}`);
      const recent = recentAutoTextsRef.current.get(targetChapter.id) || [];
      recentAutoTextsRef.current.set(targetChapter.id, [...recent.slice(-9), payload.rawSelection]);
      if (useAi) {
        onEnqueueFromSelection(targetChapter, payload.paragraphIndex, payload.rawSelection, [focusWish, payload.contextSnippet].filter(Boolean).join('\n\n') || undefined, 'single');
      } else {
        onEnqueueImage(payload);
      }
    }
    showAutoToast(
      `手动补充《${targetChapter.title}》：已提交 ${payloads.length} 张${useAi ? '（AI 提炼提示词）' : ''}`
    );
  }, [
    book,
    resolveAutoConfig,
    showAutoToast,
    bookImagesByChapter,
    queueTasks,
    readerSettings.autoGenChapterCount,
    readerSettings.autoGenMinImageGap,
    readerSettings.autoGenMaxSearchChars,
    readerSettings.autoGenSelectionMode,
    readerSettings.autoGenAudience,
    readerSettings.chapterMemoryEnabled,
    chapterMemoryLoadedKey,
    persistChapterIllustrationMemory,
    chapterMemories,
    readerSettings.autoGenCustomFocus,
    readerSettings.autoGenUseAiPrompt,
    characters,

    openaiConfig.promptMode,
    openaiConfig.customStripTags,
    onEnqueueFromSelection,
    onEnqueueImage,
  ]);

  // Restore independent reading watermarks and unfinished interval counts per book/chapter.
  useEffect(() => {
    forwardPageCountByChapterRef.current.clear();
    furthestPageByChapterRef.current.clear();
    const prefix = book ? `${book.id}:` : '';
    for (const [key, value] of Object.entries(readerSettings.autoGenPageProgress || {})) {
      if (!prefix || !key.startsWith(prefix) || !value || typeof value !== 'object') continue;
      const furthest = Number(value.furthestPage);
      const count = Number(value.forwardCount);
      const chapterId = key.slice(prefix.length);
      if (Number.isFinite(furthest) && furthest >= 0) furthestPageByChapterRef.current.set(chapterId, Math.floor(furthest));
      if (Number.isFinite(count) && count >= 0) forwardPageCountByChapterRef.current.set(chapterId, Math.floor(count));
    }
    // Do not clear a pending trigger while restoring updated progress: this effect
    // also runs after every forward-page counter persistence.
  }, [book?.id, readerSettings.autoGenPageProgress]);

  // A book switch invalidates pending page-turn work from the previous book.
  // Progress persistence within the same book must never clear an active trigger.
  useEffect(() => {
    pendingPageAutoGenRef.current = false;
    pendingPageTraceByChapterRef.current.clear();
    autoPageTraceByParagraphRef.current.clear();
  }, [book?.id]);

  // Trigger chapter auto-illustration once per chapter when enabled
  useEffect(() => {
    if (!book || !chapter) return;
    if (!readerSettings.autoGenEnabled || !readerSettings.autoGenChapter) return;
    const chKey = `ch:${chapter.id}`;
    if (autoTriggeredKeysRef.current.has(chKey)) return;
    const usesChapterMemory = readerSettings.chapterMemoryEnabled && (readerSettings.autoGenSelectionMode === 'ai' || readerSettings.autoGenSelectionMode === 'hybrid');
    if (usesChapterMemory && chapterMemoryLoadedKey !== book.id) return;

    // Wait for the persistent record lookup for this exact chapter; never use
    // the previous chapter's result during a chapter transition.
    const chapterRecordKey = `${book.id}:${chapter.id}`;
    if (!persistedChapterRecord || persistedChapterRecord.key !== chapterRecordKey) return;
    // A chapter is auto-illustrated only once, even if its image was later deleted.
    if (persistedChapterRecord.exists || chapterImagesByPara.size > 0 || chapterTasksByPara.size > 0) {
      autoTriggeredKeysRef.current.add(chKey);
      return;
    }
    const targetCount = clampNumber(Math.round(readerSettings.autoGenChapterCount || 1), 1, 6);

    const resolved = resolveAutoConfig();
    if (!resolved) return;
    if ('error' in resolved) {
      autoTriggeredKeysRef.current.add(chKey);
      showAutoToast(resolved.error || '自动生图配置不完整', true);
      return;
    }

    autoTriggeredKeysRef.current.add(chKey);
    const payloads = filterAutoPayloadsByMinGap(generateAutoChapterPayloadsWithMemory({
      mode: readerSettings.autoGenSelectionMode || 'visual',
      memory: readerSettings.chapterMemoryEnabled ? chapterMemories.find((item) => item.chapterId === chapter.id) : undefined,
      previousMemories: readerSettings.chapterMemoryEnabled ? chapterMemories : undefined,
      book,
      chapter,
      count: targetCount,
      excludedIndices: new Set<number>(),
      scheme: resolved.scheme,
      endpoint: resolved.endpoint,
      characters,

      defaultPromptMode: openaiConfig.promptMode,
      stripTags: openaiConfig.customStripTags,
      customFocus: readerSettings.autoGenCustomFocus,
      maxSearchChars: readerSettings.autoGenMaxSearchChars ?? 12000,
      fallbackToLatestFemaleScene: Boolean(readerSettings.autoGenUseAiPrompt),
      audience: readerSettings.autoGenAudience || 'neutral',
    }), new Set<number>(), readerSettings.autoGenMinImageGap ?? 0);
    if (payloads.length === 0) return;
    void persistChapterIllustrationMemory(chapter, payloads);
    const useAi = Boolean(readerSettings.autoGenUseAiPrompt);
    const focusWish = readerSettings.autoGenCustomFocus.trim() || undefined;
    for (const payload of payloads) {
      autoTriggeredKeysRef.current.add(`p:${chapter.id}:${payload.paragraphIndex}`);
      const prevList = recentAutoTextsRef.current.get(chapter.id) || [];
      recentAutoTextsRef.current.set(chapter.id, [...prevList.slice(-9), payload.rawSelection]);
      if (useAi) {

        const sceneWish = [focusWish, payload.contextSnippet, payload.requiresContextualInference ? "【自动选段剧情推断模式】结合目标正文及紧邻前后文，优先围绕所选偏向对应的角色推断其当前合理状态，但偏向仅决定画面优先级，绝不改变角色身份、性别、年龄、体型或服装风格。若画面实际出现异性角色，必须按正文和角色卡准确绘制其性别特征、体型、发型及服装，不得把男性女性化或把女性男性化；男性角色不得无依据出现裙装、吊带袜、腿环、裸露大腿或女性化服饰，优先完整保留角色原有裤装、长袍、护腿及衣摆结构。不得只复述原文，也不得创造新事件、改变地点或改写事件结果。" : ''].filter(Boolean).join('\n');

        onEnqueueFromSelection(chapter, payload.paragraphIndex, payload.rawSelection, sceneWish || payload.contextSnippet || undefined, 'single');
      } else {
        onEnqueueImage(payload);
      }
    }
    // Automatic chapter generation stays silent unless an actual error occurs.
  }, [
    book,
    chapter,
    readerSettings.autoGenEnabled,
    readerSettings.autoGenChapter,
    readerSettings.autoGenChapterCount,
    readerSettings.autoGenMaxSearchChars,
    readerSettings.autoGenSelectionMode,
    readerSettings.chapterMemoryEnabled,
    chapterMemoryLoadedKey,
    persistChapterIllustrationMemory,
    chapterMemories,
    readerSettings.autoGenCustomFocus,
    readerSettings.autoGenUseAiPrompt,
    chapterImagesByPara,
    chapterTasksByPara,
    persistedChapterRecord,
    resolveAutoConfig,
    openaiConfig.promptMode,
    openaiConfig.customStripTags,
    characters,

    onEnqueueImage,
    onEnqueueFromSelection,
    showAutoToast,
  ]);

  const getFirstVisibleParagraphInScroll = useCallback((): number => {
    const container = scrollContainerRef.current;
    if (!container) return 0;
    if (container.scrollTop <= 24) return 0;
    const topEdge = container.getBoundingClientRect().top + 28;
    let firstIdx = 0;
    let minIdx = Number.POSITIVE_INFINITY;
    paragraphRefs.current.forEach((el, idx) => {
      const rect = el.getBoundingClientRect();
      if (rect.bottom > topEdge && idx < minIdx) {
        minIdx = idx;
      }
    });
    if (Number.isFinite(minIdx)) firstIdx = minIdx;
    return firstIdx;
  }, []);

  const getPageWindowParagraphIndices = useCallback(
    (startPage: number, endPage: number): number[] => {
      const colEl = columnsRef.current;
      if (!colEl || pageSize.width <= 0) return [];
      const stride = pageSize.width + PAGE_GAP;
      const clampedStart = Math.max(0, Math.min(totalPages - 1, startPage));
      const clampedEnd = Math.max(clampedStart, Math.min(totalPages - 1, endPage));
      const winLeft = clampedStart * stride + 8;
      const winRight = clampedEnd * stride + pageSize.width - 8;
      const colLeft = colEl.getBoundingClientRect().left;
      const indices: number[] = [];
      paragraphRefs.current.forEach((el, idx) => {
        const rects = el.getClientRects();
        for (let i = 0; i < rects.length; i += 1) {
          const rect = rects[i];
          if (rect.height <= 0.5 || rect.width <= 0.5) continue;
          const relLeft = rect.left - colLeft;
          const relRight = rect.right - colLeft;
          if (relRight > winLeft && relLeft < winRight) {
            indices.push(idx);
            break;
          }
        }
      });
      indices.sort((a, b) => a - b);
      return indices;
    },
    [pageSize.width, totalPages]
  );

  const getFirstVisibleParagraphInPage = useCallback(
    (targetPage: number): number => {
      if (targetPage <= 0 || pageSize.width <= 0) return 0;
      const colEl = columnsRef.current;
      const stride = pageSize.width + PAGE_GAP;
      const pageStartX = targetPage * stride - 24;
      let bestIdx = Number.POSITIVE_INFINITY;
      let lastBeforeIdx = 0;
      paragraphRefs.current.forEach((el, idx) => {
        if (getElementStartX(el, colEl) >= pageStartX) {
          if (idx < bestIdx) bestIdx = idx;
        } else if (idx > lastBeforeIdx) {
          lastBeforeIdx = idx;
        }
      });
      return Number.isFinite(bestIdx) ? bestIdx : lastBeforeIdx;
    },
    [pageSize.width]
  );

  const syncScrollProgressPct = useCallback(() => {
    const container = scrollContainerRef.current;
    if (!container) {
      setScrollProgressPct(0);
      return;
    }
    const maxScroll = container.scrollHeight - container.clientHeight;
    if (maxScroll <= 1) {
      setScrollProgressPct(100);
      return;
    }
    const pct = Math.round(Math.min(100, Math.max(0, (container.scrollTop / maxScroll) * 100)));
    setScrollProgressPct(pct);
  }, []);

  const handleScrollProgress = useCallback(() => {
    if (isPaginated) return;
    syncScrollProgressPct();
    if (restoringRef.current) return;
    const idx = getFirstVisibleParagraphInScroll();
    scheduleProgressSave(chapterIndex, idx);
  }, [isPaginated, chapterIndex, syncScrollProgressPct, getFirstVisibleParagraphInScroll, scheduleProgressSave]);

  // Reset per-chapter state on chapter change
  useEffect(() => {
    setSelectedParagraph(null);
    setSelectionUnits([]);
    setSelStart(0);
    setSelEnd(0);
    setConfirmDeleteIllId(null);
    setParaCollapseOverrides({});
    setScrollProgressPct(0);
    clearCrossTimers();
    setCrossTurn(null);
  }, [book?.id, chapter?.id, clearCrossTimers]);

  // Keep scroll progress slider accurate when opening the overlay menu in scroll mode
  useEffect(() => {
    if (!isPaginated && menuVisible) {
      syncScrollProgressPct();
    }
  }, [isPaginated, menuVisible, syncScrollProgressPct]);

  // Keep latestProgressRef in sync when opening a different book or chapter
  const currentBookId = book?.id || '';
  const currentChapterId = chapter?.id || '';
  const currentRestoreKey = `${currentBookId}:${currentChapterId}:${readerSettings.pageTurnMode}`;

  const triggerHighlight = useCallback((idx: number) => {
    setHighlightedParagraph(idx);
    if (highlightTimerRef.current !== null) window.clearTimeout(highlightTimerRef.current);
    highlightTimerRef.current = window.setTimeout(() => setHighlightedParagraph(null), 1800);
  }, []);

  // Measure paginated viewport with ResizeObserver
  useLayoutEffect(() => {
    if (!isPaginated) return;
    const el = viewportRef.current;
    if (!el) return;

    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const nextW = Math.floor(rect.width);
        const nextH = Math.floor(rect.height);
        setPageSize((prev) =>
          prev.width === nextW && prev.height === nextH ? prev : { width: nextW, height: nextH }
        );
      }
    };
    update();

    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [isPaginated, chapter?.id]);

  // Compute totalPages whenever layout, typography, fonts, or images change (avoid phantom blank trailing pages)
  const recomputePages = useCallback(() => {
    if (!isPaginated || pageSize.width <= 0) return;
    const colEl = columnsRef.current;
    if (!colEl) return;
    const stride = pageSize.width + PAGE_GAP;
    const nextTotal = measureColumnPageCount(colEl, stride);
    setTotalPages(nextTotal);

    if (pendingLastPageRef.current) {
      pendingLastPageRef.current = false;
      const lastPage = nextTotal - 1;
      setPageIndex(lastPage);
      restoringRef.current = false;
      const lastPara = getFirstVisibleParagraphInPage(lastPage);
      scheduleProgressSave(chapterIndex, lastPara);
      if (chapterRevealTimerRef.current !== null) window.clearTimeout(chapterRevealTimerRef.current);
      chapterRevealTimerRef.current = window.setTimeout(() => {
        setChapterTransitionHidden(false);
        chapterRevealTimerRef.current = null;
      }, 36);
      return;
    }

    if (pendingFocusParaRef.current !== null) {
      const { idx: targetPara, highlight } = pendingFocusParaRef.current;
      pendingFocusParaRef.current = null;
      const paraNode = paragraphRefs.current.get(targetPara);
      if (paraNode && viewportRef.current) {
        const offset = getElementStartX(paraNode, colEl);
        const targetPage = Math.min(nextTotal - 1, Math.max(0, Math.floor(Math.max(0, offset) / stride)));
        setPageIndex(targetPage);
        latestProgressRef.current = { chapterIndex, paragraphIndex: targetPara };
        if (highlight) triggerHighlight(targetPara);
      }
      window.setTimeout(() => {
        restoringRef.current = false;
        setChapterTransitionHidden(false);
      }, 100);
      return;
    }

    setPageIndex((prev) => Math.min(prev, nextTotal - 1));
  }, [isPaginated, pageSize.width, chapterIndex, getFirstVisibleParagraphInPage, scheduleProgressSave, triggerHighlight]);

  // Restore saved paragraph position when opening a book, changing chapters, or switching reading mode
  useEffect(() => {
    if (!book || !chapter) return;
    if (restoredKeyRef.current === currentRestoreKey) return;
    restoredKeyRef.current = currentRestoreKey;

    const targetPara =
      pendingFocusParaRef.current?.idx ??
      (latestProgressRef.current.chapterIndex === chapterIndex
        ? latestProgressRef.current.paragraphIndex
        : Math.max(0, book.progress.paragraphIndex || 0));

    // Sync refs to current chapter/paragraph when opening a brand new book
    if (latestProgressRef.current.chapterIndex !== chapterIndex) {
      latestProgressRef.current = { chapterIndex, paragraphIndex: targetPara };
      lastSavedProgressRef.current = { chapterIndex, paragraphIndex: targetPara };
    }

    if (pendingLastPageRef.current && isPaginated) {
      restoringRef.current = true;
      window.setTimeout(recomputePages, 40);
      return;
    }

    if (isPaginated) {
      restoringRef.current = true;
      if (targetPara > 0) {
        pendingFocusParaRef.current = { idx: targetPara, highlight: false };
      } else {
        setPageIndex(0);
      }
      const t = window.setTimeout(() => {
        recomputePages();
        restoringRef.current = false;
      }, 80);
      return () => window.clearTimeout(t);
    }

    // Scroll mode restore
    restoringRef.current = true;
    const container = scrollContainerRef.current;
    if (targetPara <= 0) {
      if (container) container.scrollTo({ top: 0 });
      const t = window.setTimeout(() => {
        restoringRef.current = false;
      }, 120);
      return () => window.clearTimeout(t);
    }

    const scrollToTarget = () => {
      const node = paragraphRefs.current.get(targetPara);
      const scroller = scrollContainerRef.current;
      if (node && scroller) {
        const scrollerTop = scroller.getBoundingClientRect().top;
        const nodeTop = node.getBoundingClientRect().top;
        const nextTop = Math.max(0, scroller.scrollTop + (nodeTop - scrollerTop) - 28);
        scroller.scrollTo({ top: nextTop });
      }
    };
    const raf = window.requestAnimationFrame(() => {
      scrollToTarget();
      window.setTimeout(() => {
        scrollToTarget();
        restoringRef.current = false;
      }, 140);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [book, chapter, chapterIndex, currentRestoreKey, isPaginated, recomputePages]);

  // Save current paragraph whenever pageIndex changes in paginated mode & handle lookahead pre-generation
  useEffect(() => {
    if (!isPaginated || restoringRef.current || pageSize.width <= 0) return;
    const visiblePara = getFirstVisibleParagraphInPage(pageIndex);
    scheduleProgressSave(chapterIndex, visiblePara);

    if (!pendingPageAutoGenRef.current) return;
    if (!book || !chapter) return;
    const trace = pendingPageTraceByChapterRef.current.get(chapter.id);
    const traceId = trace?.id || `page-auto-recovered-${Date.now().toString(36)}`;
    // Let chapter-level generation and its queued image tasks finish first.
    if (queueTasks.some((task) => task.chapterId === chapter.id && task.status !== 'done' && task.status !== 'error')) {
      recordClientDiagnostic({
        source: '自动翻页生图', stage: '等待队列', outcome: 'pending',
        summary: '当前章节仍有生图任务，自动翻页触发暂缓',
        requestId: traceId, bookId: book.id, chapterId: chapter.id,
      });
      return;
    }
    if (!readerSettings.autoGenEnabled || !readerSettings.autoGenPageIntervalEnabled) {
      pendingPageAutoGenRef.current = false;
      pendingPageTraceByChapterRef.current.delete(chapter.id);
      recordClientDiagnostic({
        source: '自动翻页生图', stage: '触发取消', outcome: 'empty',
        summary: '自动翻页生图已关闭，取消本次待处理触发',
        requestId: traceId, bookId: book.id, chapterId: chapter.id,
      });
      return;
    }

    const leadPages = clampNumber(Math.round(readerSettings.autoGenPageLead ?? 2), 1, 12);
    const rawTargetPage = pageIndex + leadPages;
    recordClientDiagnostic({
      source: '自动翻页生图', stage: '目标定位', outcome: 'success',
      summary: '已计算自动生图目标页',
      requestId: traceId,
      detail: `当前页=${pageIndex + 1}；目标页=${rawTargetPage + 1}；提前页数=${leadPages}`,
      bookId: book.id, chapterId: chapter.id,
    });

    const getExcludedSet = (targetCh: Chapter): Set<number> => {
      const set = new Set<number>();
      const imgs = bookImagesByChapter.get(targetCh.id);
      if (imgs) imgs.forEach((_, idx) => set.add(idx));
      for (const task of queueTasks) {
        if (task.chapterId === targetCh.id && task.status !== 'done') {
          set.add(task.paragraphIndex);
        }
      }
      autoTriggeredKeysRef.current.forEach((key) => {
        const prefix = `p:${targetCh.id}:`;
        if (key.startsWith(prefix)) {
          const parsed = Number(key.slice(prefix.length));
          if (Number.isFinite(parsed)) set.add(parsed);
        }
      });
      // Expand occupied paragraphs by the configured spacing so both visual
      // and AI/hybrid selectors avoid too-close candidates before selection.
      const minGap = Math.max(0, Math.round(readerSettings.autoGenMinImageGap ?? 0));
      if (minGap > 1) {
        const occupied = Array.from(set);
        for (const index of occupied) {
          for (let offset = 1; offset < minGap; offset += 1) {
            set.add(index - offset);
            set.add(index + offset);
          }
        }
      }
      return set;
    };

    const findEligibleWindowInChapter = (
      targetCh: Chapter,
      candidateIndices: number[]
    ): { window: number[]; anchor: number; excluded: Set<number> } | null => {
      const excluded = getExcludedSet(targetCh);
      const validWindow = candidateIndices.filter((i) => i >= 0 && i < targetCh.paragraphs.length);
      const minGap = Math.max(0, Math.round(readerSettings.autoGenMinImageGap ?? 0));
      for (const i of validWindow) {
        if (excluded.has(i)) continue;
        if (minGap > 0 && Array.from({ length: minGap * 2 - 1 }, (_, offset) => i - minGap + 1 + offset).some((near) => excluded.has(near))) continue;
        const cleaned = applyConversion(targetCh.paragraphs[i], book.conversionMode).trim();
        if (cleaned.length >= 18) return { window: validWindow, anchor: i, excluded };
      }
      return null;
    };

    let targetChapter: Chapter | null = null;
    let targetWindow: number[] = [];
    let targetAnchor = 0;
    let targetExcluded = new Set<number>();
    let isNextChapterTarget = false;

    if (rawTargetPage < totalPages) {
      // Build 3-page window centered on rawTargetPage (prev + target + next page)
      const threePageWindow = getPageWindowParagraphIndices(rawTargetPage - 1, rawTargetPage + 1);
      const matched = findEligibleWindowInChapter(chapter, threePageWindow);
      if (matched) {
        targetChapter = chapter;
        targetWindow = matched.window;
        targetAnchor = matched.anchor;
        targetExcluded = matched.excluded;
      } else {
        // Spill forward if the 3-page window is already illustrated
        const startForward = getFirstVisibleParagraphInPage(Math.min(totalPages - 1, rawTargetPage + 1));
        const forwardIndices: number[] = [];
        let fwdLen = 0;
        for (let i = startForward; i < chapter.paragraphs.length && forwardIndices.length < 14 && fwdLen < (readerSettings.autoGenPageMaxSearchChars ?? 2200); i += 1) {
          forwardIndices.push(i);
          fwdLen += chapter.paragraphs[i].length;
        }
        const fwdMatch = findEligibleWindowInChapter(chapter, forwardIndices);
        if (fwdMatch) {
          targetChapter = chapter;
          targetWindow = fwdMatch.window;
          targetAnchor = fwdMatch.anchor;
          targetExcluded = fwdMatch.excluded;
        } else if (nextChapter) {
          targetChapter = nextChapter;
          isNextChapterTarget = true;
        }
      }
    } else if (nextChapter) {
      targetChapter = nextChapter;
      isNextChapterTarget = true;
    }

    if (isNextChapterTarget && targetChapter) {
      // Crossing a chapter boundary still produces one lookahead illustration,
      // not a whole-chapter batch. Search the opening paragraphs of that chapter.
      const nextChapterCandidates = targetChapter.paragraphs.slice(0, 12).map((_, index) => index);
      const nextMatch = findEligibleWindowInChapter(targetChapter, nextChapterCandidates);
      if (nextMatch) {
        targetWindow = nextMatch.window;
        targetAnchor = nextMatch.anchor;
        targetExcluded = nextMatch.excluded;
      } else {
        recordClientDiagnostic({
          source: '自动翻页生图', stage: '正文筛选', outcome: 'empty',
          summary: '下一章开头没有符合条件的候选段落',
          requestId: traceId,
          detail: `扫描段落数=${nextChapterCandidates.length}；排除段落数=${nextChapterCandidates.filter((i) => getExcludedSet(targetChapter as Chapter).has(i)).length}`,
          bookId: book.id, chapterId: targetChapter.id,
        });
        pendingPageAutoGenRef.current = false;
        pendingPageTraceByChapterRef.current.delete(chapter.id);
        return;
      }
    }
    if (!targetChapter || targetWindow.length === 0) {
      recordClientDiagnostic({
        source: '自动翻页生图', stage: '目标定位', outcome: 'empty',
        summary: '没有找到可用的目标章节或正文窗口',
        requestId: traceId, bookId: book.id, chapterId: chapter.id,
      });
      pendingPageAutoGenRef.current = false;
      pendingPageTraceByChapterRef.current.delete(chapter.id);
      return;
    }
    recordClientDiagnostic({
      source: '自动翻页生图', stage: '正文筛选', outcome: 'success',
      summary: '已完成候选正文筛选',
      requestId: traceId,
      detail: `扫描段落数=${targetWindow.length}；排除段落数=${targetWindow.filter((i) => targetExcluded.has(i)).length}；目标段落索引=${targetAnchor}`,
      bookId: book.id, chapterId: targetChapter.id,
    });

    const resolved = resolveAutoConfig();
    if (!resolved) {
      recordClientDiagnostic({
        source: '自动翻页生图', stage: '配置等待', outcome: 'pending',
        summary: '生图配置暂不可用，保留本次触发等待后续重试',
        requestId: traceId, bookId: book.id, chapterId: targetChapter.id,
      });
      return;
    }
    if ('error' in resolved) {
      showAutoToast(resolved.error || '自动生图配置不完整', true);
      recordClientDiagnostic({
        source: '自动翻页生图', stage: '配置错误', outcome: 'error',
        summary: resolved.error || '自动生图配置不完整',
        requestId: traceId, bookId: book.id, chapterId: targetChapter.id,
      });
      return;
    }

    const finalChapter = targetChapter;
    const finalAnchor = targetAnchor;
    const usesChapterMemory = readerSettings.chapterMemoryEnabled && (readerSettings.autoGenSelectionMode === 'ai' || readerSettings.autoGenSelectionMode === 'hybrid');
    if (usesChapterMemory && chapterMemoryLoadedKey !== book.id) {
      recordClientDiagnostic({
        source: '自动翻页生图', stage: '章节记忆等待', outcome: 'pending',
        summary: '章节记忆尚未加载，保留本次触发等待重试',
        requestId: traceId, bookId: book.id, chapterId: finalChapter.id,
      });
      return;
    }
    const recentTexts = recentAutoTextsRef.current.get(finalChapter.id) || [];
    const selectedPayload = generateAutoParagraphPayloadWithMemory({
      mode: readerSettings.autoGenSelectionMode || 'visual',
      memory: readerSettings.chapterMemoryEnabled ? chapterMemories.find((item) => item.chapterId === finalChapter.id) : undefined,
      previousMemories: readerSettings.chapterMemoryEnabled ? chapterMemories : undefined,
      book,
      chapter: finalChapter,
      paragraphIndex: finalAnchor,
      windowIndices: targetWindow,
      excludedIndices: targetExcluded,
      scheme: resolved.scheme,
      endpoint: resolved.endpoint,
      characters,

      defaultPromptMode: openaiConfig.promptMode,
      stripTags: openaiConfig.customStripTags,
      customFocus: readerSettings.autoGenCustomFocus,
      recentTexts,
      maxSearchChars: readerSettings.autoGenPageMaxSearchChars ?? 2200,
      fallbackToLatestFemaleScene: Boolean(readerSettings.autoGenUseAiPrompt),
      audience: readerSettings.autoGenAudience || 'neutral',
    });
    // The candidate selector already checks spacing; do not discard the trigger
    // in a final filter after a suitable nearby paragraph has been selected.
    const payload = selectedPayload || null;
    if (!payload) {
      recordClientDiagnostic({
        source: '自动翻页生图', stage: '场景选择', outcome: 'empty',
        summary: '候选窗口内没有选出符合条件的场景',
        requestId: traceId,
        detail: `候选段落数=${targetWindow.length}；排除段落数=${targetWindow.filter((i) => targetExcluded.has(i)).length}`,
        bookId: book.id, chapterId: finalChapter.id,
      });
      pendingPageAutoGenRef.current = false;
      pendingPageTraceByChapterRef.current.delete(chapter.id);
      return;
    }
    recordClientDiagnostic({
      source: '自动翻页生图', stage: '场景选择', outcome: 'success',
      summary: '已选中自动生图段落',
      requestId: traceId,
      detail: `目标段落索引=${payload.paragraphIndex}；正文长度=${payload.rawSelection.length}`,
      bookId: book.id, chapterId: finalChapter.id,
    });
    const useAi = Boolean(readerSettings.autoGenUseAiPrompt);
    const focusWish = readerSettings.autoGenCustomFocus.trim() || undefined;
    autoTriggeredKeysRef.current.add(`p:${finalChapter.id}:${payload.paragraphIndex}`);
    recentAutoTextsRef.current.set(finalChapter.id, [...recentTexts.slice(-9), payload.rawSelection]);
    const traceKey = `${finalChapter.id}:${payload.paragraphIndex}`;
    autoPageTraceByParagraphRef.current.set(traceKey, { id: traceId, startedAt: Date.now() });
    recordClientDiagnostic({
      source: '自动翻页生图', stage: '队列提交', outcome: 'pending',
      summary: '已将自动翻页生图请求交给队列入口',
      requestId: traceId,
      detail: `目标段落索引=${payload.paragraphIndex}；模式=${useAi ? 'AI 提炼' : '直接提示词'}`,
      bookId: book.id, chapterId: finalChapter.id,
    });
    if (useAi) {

      const sceneWish = [focusWish, payload.requiresContextualInference ? "【自动选段剧情推断模式】结合目标正文及紧邻前后文，优先围绕所选偏向对应的角色推断其当前合理状态，但偏向仅决定画面优先级，绝不改变角色身份、性别、年龄、体型或服装风格。若画面实际出现异性角色，必须按正文和角色卡准确绘制其性别特征、体型、发型及服装，不得把男性女性化或把女性男性化；男性角色不得无依据出现裙装、吊带袜、腿环、裸露大腿或女性化服饰，优先完整保留角色原有裤装、长袍、护腿及衣摆结构。不得只复述原文，也不得创造新事件、改变地点或改写事件结果。" : ''].filter(Boolean).join('\n');

      onEnqueueFromSelection(finalChapter, payload.paragraphIndex, payload.rawSelection, sceneWish || undefined, 'single');
    } else {
      onEnqueueImage(payload);
    }
    pendingPageAutoGenRef.current = false;
    pendingPageTraceByChapterRef.current.delete(chapter.id);
    recordClientDiagnostic({
      source: '自动翻页生图', stage: '队列提交',
      outcome: 'pending',
      summary: '已调用队列提交入口，等待队列任务确认',
      requestId: traceId,
      detail: `章节=${finalChapter.title}；段落索引=${payload.paragraphIndex}`,
      bookId: book.id, chapterId: finalChapter.id,
    });
    // Automatic page-turn generation stays silent unless an actual error occurs.
  }, [
    isPaginated,
    pageIndex,
    totalPages,
    pageSize.width,
    chapterIndex,
    nextChapter,
    getPageWindowParagraphIndices,
    getFirstVisibleParagraphInPage,
    scheduleProgressSave,
    book,
    chapter,
    readerSettings.autoGenEnabled,
    readerSettings.autoGenPageIntervalEnabled,
    readerSettings.autoGenPageLead,
    readerSettings.autoGenPageMaxSearchChars,
    readerSettings.autoGenMinImageGap,
    readerSettings.autoGenCustomFocus,
    readerSettings.autoGenUseAiPrompt,
    bookImagesByChapter,
    queueTasks,

    resolveAutoConfig,
    openaiConfig.promptMode,
    openaiConfig.customStripTags,
    characters,
    onEnqueueImage,
    onEnqueueFromSelection,
    showAutoToast,
    chapterMemoryLoadedKey,
    chapterMemories,
    readerSettings.autoGenSelectionMode,
    readerSettings.autoGenAudience,
  ]);

  // Correlate queued task lifecycle with the originating page-turn trigger.
  useEffect(() => {
    for (const [key, trace] of autoPageTraceByParagraphRef.current) {
      const [chapterId, paragraphRaw] = key.split(':');
      const paragraphIndex = Number(paragraphRaw);
      const task = queueTasks.find((item) =>
        item.chapterId === chapterId &&
        item.paragraphIndex === paragraphIndex &&
        item.createdAt >= trace.startedAt
      );
      if (!task) continue;
      if (trace.taskId !== task.id || trace.lastStatus !== task.status) {
        trace.taskId = task.id;
        trace.lastStatus = task.status;
        recordClientDiagnostic({
          source: '自动翻页生图',
          stage: task.status === 'done' ? '生图结果' : task.status === 'error' ? '生图失败' : '队列状态',
          outcome: task.status === 'done' ? 'success' : task.status === 'error' ? 'error' : 'pending',
          summary: task.status === 'done' ? '自动翻页图片生成成功' : task.status === 'error' ? '自动翻页图片生成失败' : `自动翻页任务状态：${task.status}`,
          requestId: trace.id,
          detail: `队列任务=${task.id}；接口=${task.endpointName || '尚未分配'}；模型=${task.model || '未知'}${task.error ? `；错误=${task.error}` : ''}`,
          bookId: task.bookId,
          chapterId: task.chapterId,
          model: task.model,
        });
      }
      if (task.status === 'done' || task.status === 'error') {
        autoPageTraceByParagraphRef.current.delete(key);
      }
    }
  }, [queueTasks]);

  const measurePrevChapter = useCallback(() => {
    if (!isPaginated || !prevChapter || pageSize.width <= 0) return;
    const colEl = prevMeasureRef.current;
    if (!colEl) return;
    const stride = pageSize.width + PAGE_GAP;
    const lastPage = Math.max(0, measureColumnPageCount(colEl, stride) - 1);
    setPrevLastPageInfo((prev) =>
      prev && prev.chapterId === prevChapter.id && prev.lastPage === lastPage
        ? prev
        : { chapterId: prevChapter.id, lastPage }
    );
  }, [isPaginated, prevChapter, pageSize.width]);

  const prevChapterLastPage =
    prevChapter && prevLastPageInfo && prevLastPageInfo.chapterId === prevChapter.id
      ? prevLastPageInfo.lastPage
      : 0;

  useLayoutEffect(() => {
    if (!isPaginated) return;
    let cancelled = false;
    let timerId: number | null = null;
    const raf = window.requestAnimationFrame(() => {
      if (cancelled) return;
      recomputePages();
      // Second pass catches late layout settling
      timerId = window.setTimeout(() => {
        if (!cancelled) recomputePages();
      }, 120);
    });
    const fonts = typeof document !== 'undefined' ? document.fonts : undefined;
    const handleFontsDone = () => {
      if (!cancelled) recomputePages();
    };
    if (fonts) {
      void fonts.ready.then(handleFontsDone);
      fonts.addEventListener?.('loadingdone', handleFontsDone);
    }
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(raf);
      if (timerId !== null) window.clearTimeout(timerId);
      fonts?.removeEventListener?.('loadingdone', handleFontsDone);
    };
  }, [
    isPaginated,
    pageSize.width,
    pageSize.height,
    chapter?.id,
    readerSettings.fontSize,
    readerSettings.lineHeight,
    readerSettings.paragraphGap,
    readerSettings.horizontalPadding,
    readerSettings.fontFamily,
    readerSettings.collapseImages,
    paraCollapseOverrides,
    bookIllustrations.length,
    recomputePages,
  ]);

  const isAtFirstPage = pageIndex === 0;
  useLayoutEffect(() => {
    if (!isPaginated || !isAtFirstPage || !prevChapter) return;
    let cancelled = false;
    let timerId: number | null = null;
    const raf = window.requestAnimationFrame(() => {
      if (cancelled) return;
      measurePrevChapter();
      timerId = window.setTimeout(() => {
        if (!cancelled) measurePrevChapter();
      }, 120);
    });
    const fonts = typeof document !== 'undefined' ? document.fonts : undefined;
    const handleFontsDone = () => {
      if (!cancelled) measurePrevChapter();
    };
    if (fonts) {
      void fonts.ready.then(handleFontsDone);
      fonts.addEventListener?.('loadingdone', handleFontsDone);
    }
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(raf);
      if (timerId !== null) window.clearTimeout(timerId);
      fonts?.removeEventListener?.('loadingdone', handleFontsDone);
    };
  }, [
    isPaginated,
    isAtFirstPage,
    prevChapter,
    pageSize.width,
    pageSize.height,
    readerSettings.fontSize,
    readerSettings.lineHeight,
    readerSettings.paragraphGap,
    readerSettings.horizontalPadding,
    readerSettings.fontFamily,
    readerSettings.collapseImages,
    paraCollapseOverrides,
    bookIllustrations.length,
    measurePrevChapter,
  ]);

  // Handle jump-to-paragraph requests (from Gallery / Lightbox / internal EPUB links)
  useEffect(() => {
    if (focusParagraphIndex === null || !chapter) return;
    if (isPaginated) {
      pendingFocusParaRef.current = { idx: focusParagraphIndex, highlight: true };
      setSelectedParagraph(null);
      window.setTimeout(recomputePages, 40);
    } else {
      const node = paragraphRefs.current.get(focusParagraphIndex);
      if (node) {
        node.scrollIntoView({ behavior: 'smooth', block: 'center' });
        triggerHighlight(focusParagraphIndex);
        scheduleProgressSave(chapterIndex, focusParagraphIndex);
      }
    }
    onFocusHandled();
  }, [focusParagraphIndex, chapter, chapterIndex, isPaginated, recomputePages, triggerHighlight, scheduleProgressSave, onFocusHandled]);

  const goToChapter = useCallback(
    (nextIdx: number, targetPara = 0, goToEnd = false, seamlessPage?: number) => {
      if (nextIdx < 0 || nextIdx >= chapters.length) return;
      const targetChapter = chapters[nextIdx];
      clearSaveTimer();
      if (chapterRevealTimerRef.current !== null) {
        window.clearTimeout(chapterRevealTimerRef.current);
        chapterRevealTimerRef.current = null;
      }

      if (typeof seamlessPage === 'number' && isPaginated && book && targetChapter) {
        // Seamless cross-chapter transition: adjacent page is already visible on screen, no opacity fade
        snapWithoutTransition();
        restoredKeyRef.current = `${book.id}:${targetChapter.id}:${readerSettings.pageTurnMode}`;
        pendingLastPageRef.current = false;
        pendingFocusParaRef.current = null;
        restoringRef.current = false;
        setChapterTransitionHidden(false);
        setPageIndex(Math.max(0, seamlessPage));
        const approxPara = seamlessPage === 0 ? 0 : Math.max(0, targetPara);
        latestProgressRef.current = { chapterIndex: nextIdx, paragraphIndex: approxPara };
        lastSavedProgressRef.current = { chapterIndex: nextIdx, paragraphIndex: approxPara };
        onUpdateProgressRef.current(nextIdx, approxPara);
        setDrawer('none');
        return;
      }

      if (isPaginated) {
        setChapterTransitionHidden(true);
        chapterRevealTimerRef.current = window.setTimeout(() => {
          setChapterTransitionHidden(false);
          chapterRevealTimerRef.current = null;
        }, goToEnd ? 260 : 60);
      }
      pendingLastPageRef.current = goToEnd;
      pendingFocusParaRef.current = goToEnd ? null : targetPara > 0 ? { idx: targetPara, highlight: false } : null;
      latestProgressRef.current = { chapterIndex: nextIdx, paragraphIndex: targetPara };
      lastSavedProgressRef.current = { chapterIndex: nextIdx, paragraphIndex: targetPara };
      if (!goToEnd) setPageIndex(0);
      onUpdateProgressRef.current(nextIdx, targetPara);
      setDrawer('none');
      if (!isPaginated && scrollContainerRef.current && targetPara === 0) {
        scrollContainerRef.current.scrollTo({ top: 0, behavior: 'smooth' });
      }
    },
    [book, chapters, isPaginated, readerSettings.pageTurnMode, snapWithoutTransition]
  );

  const startCrossTurn = useCallback(
    (direction: 'next' | 'prev', initialOffsetX = 0) => {
      const targetIdx = direction === 'next' ? chapterIndex + 1 : chapterIndex - 1;
      const targetChapter = chapters[targetIdx];
      if (!targetChapter) return;
      const targetPage =
        direction === 'next'
          ? 0
          : prevLastPageInfo && prevLastPageInfo.chapterId === targetChapter.id
            ? prevLastPageInfo.lastPage
            : 0;

      if (pageSize.width <= 0) {
        goToChapter(targetIdx, 0, false, targetPage);
        return;
      }

      clearCrossTimers();

      const startOffset =
        direction === 'next'
          ? clampNumber(initialOffsetX, -pageSize.width, 0)
          : clampNumber(initialOffsetX, 0, pageSize.width);
      const endOffset = direction === 'next' ? -pageSize.width : pageSize.width;

      setCrossTurn({ direction, offsetX: startOffset, animate: false });
      crossRafRef.current = window.requestAnimationFrame(() => {
        crossRafRef.current = window.requestAnimationFrame(() => {
          setCrossTurn({ direction, offsetX: endOffset, animate: true });
        });
      });
      crossTimerRef.current = window.setTimeout(() => {
        crossTimerRef.current = null;
        // Commit new chapter page and clear overlay in the same commit with transition suppressed
        goToChapter(targetIdx, 0, false, targetPage);
        setCrossTurn(null);
      }, SLIDE_DURATION_MS + 24);
    },
    [chapterIndex, chapters, prevLastPageInfo, pageSize.width, goToChapter, clearCrossTimers]
  );

  const flipPage = useCallback(
    (delta: -1 | 1, dragStartOffsetX?: number) => {
      if (!isPaginated) return;
      if (crossTurn?.animate) return;
      setMenuVisible(false);
      setSelectedParagraph(null);
      const recordForwardProgress = (chapterId: string, nextPage: number, isNewAdvance: boolean) => {
        if (!isNewAdvance || !book || !readerSettings.autoGenEnabled || !readerSettings.autoGenPageIntervalEnabled) return;
        const progressKey = `${book.id}:${chapterId}`;
        const nextCount = (forwardPageCountByChapterRef.current.get(chapterId) || 0) + 1;
        const threshold = clampNumber(Math.round(readerSettings.autoGenPageInterval || 5), 1, 20);
        const completed = nextCount >= threshold;
        const forwardCount = completed ? 0 : nextCount;
        forwardPageCountByChapterRef.current.set(chapterId, forwardCount);
        const progress = {
          ...(readerSettings.autoGenPageProgress || {}),
          [progressKey]: {
            furthestPage: Math.max(nextPage, furthestPageByChapterRef.current.get(chapterId) ?? nextPage),
            forwardCount,
          },
        };
        onUpdateReaderSettings({ autoGenPageProgress: progress });
        recordClientDiagnostic({
          source: '自动翻页生图',
          stage: '翻页计数',
          outcome: 'success',
          summary: `章节翻页累计：${forwardCount}/${threshold}`,
          detail: `当前页=${nextPage + 1}；本次推进计数=${nextCount}；触发阈值=${threshold}`,
          bookId: book.id,
          chapterId,
        });
        if (completed) {
          const trace = {
            id: `page-auto-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
            currentPage: nextPage,
            count: nextCount,
            threshold,
          };
          pendingPageTraceByChapterRef.current.set(chapterId, trace);
          pendingPageAutoGenRef.current = true;
          recordClientDiagnostic({
            source: '自动翻页生图',
            stage: '达到触发阈值',
            outcome: 'pending',
            summary: '自动翻页生图已触发，开始定位目标画面',
            requestId: trace.id,
            detail: `当前页=${nextPage + 1}；累计次数=${nextCount}；阈值=${threshold}`,
            bookId: book.id,
            chapterId,
          });
        }
      };

      if (delta === 1) {
        if (pageIndex < totalPages - 1) {
          const nextPage = Math.min(totalPages - 1, pageIndex + 1);
          let isNewAdvance = false;
          if (chapter) {
            const savedProgress = readerSettings.autoGenPageProgress?.[`${book?.id || ''}:${chapter.id}`];
            const curFurthest = furthestPageByChapterRef.current.get(chapter.id) ?? savedProgress?.furthestPage;
            const baseline = curFurthest !== undefined ? curFurthest : pageIndex;
            if (nextPage > baseline) {
              furthestPageByChapterRef.current.set(chapter.id, nextPage);
              isNewAdvance = true;
            } else if (curFurthest === undefined) {
              furthestPageByChapterRef.current.set(chapter.id, baseline);
            }
          }
          if (chapter) recordForwardProgress(chapter.id, nextPage, isNewAdvance);
          setPageIndex(nextPage);
        } else if (chapterIndex < chapters.length - 1) {
          if (chapter && !furthestPageByChapterRef.current.has(chapter.id)) {
            furthestPageByChapterRef.current.set(chapter.id, pageIndex);
          }
          const nextSaved = nextChapter ? readerSettings.autoGenPageProgress?.[`${book?.id || ''}:${nextChapter.id}`] : undefined;
          const isNewChapter = Boolean(nextChapter && !furthestPageByChapterRef.current.has(nextChapter.id) && nextSaved === undefined);
          if (nextChapter && !furthestPageByChapterRef.current.has(nextChapter.id)) {
            furthestPageByChapterRef.current.set(nextChapter.id, nextSaved?.furthestPage ?? 0);
            forwardPageCountByChapterRef.current.set(nextChapter.id, nextSaved?.forwardCount ?? 0);
          }
          if (nextChapter) recordForwardProgress(nextChapter.id, 0, isNewChapter);
          startCrossTurn('next', dragStartOffsetX ?? 0);
        }
      } else if (pageIndex > 0) {
        if (chapter && !furthestPageByChapterRef.current.has(chapter.id)) {
          furthestPageByChapterRef.current.set(chapter.id, pageIndex);
        }
        setPageIndex(Math.max(0, pageIndex - 1));
      } else if (chapterIndex > 0) {
        if (chapter && !furthestPageByChapterRef.current.has(chapter.id)) {
          furthestPageByChapterRef.current.set(chapter.id, pageIndex);
        }
        startCrossTurn('prev', dragStartOffsetX ?? 0);
      }
    },
    [
      isPaginated,
      crossTurn,
      pageIndex,
      totalPages,
      chapter,
      nextChapter,
      chapterIndex,
      chapters.length,
      readerSettings.autoGenEnabled,
      readerSettings.autoGenPageIntervalEnabled,
      readerSettings.autoGenPageInterval,
      readerSettings.autoGenPageProgress,
      onUpdateReaderSettings,
      startCrossTurn,
    ]
  );

  // Keyboard navigation (Escape closes menu/drawer; Left/Right turn pages in paginated modes)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'Escape') {
        if (previewAsset) setPreviewAsset(null);
        else if (drawer !== 'none') setDrawer('none');
        else if (selectedParagraph !== null) setSelectedParagraph(null);
        else if (menuVisible) setMenuVisible(false);
      } else if (isPaginated && !previewAsset && drawer === 'none') {
        if (e.key === 'ArrowRight' || e.key === 'PageDown') {
          e.preventDefault();
          flipPage(1);
        } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
          e.preventDefault();
          flipPage(-1);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [drawer, previewAsset, selectedParagraph, menuVisible, isPaginated, flipPage]);

  if (!book || !chapter) {
    return (
      <div className="fixed inset-0 z-20 flex flex-col items-center justify-center bg-[var(--bg-canvas)] text-[var(--text-primary)] px-6 text-center">
        <p className="font-serif-editorial text-xl font-medium">尚未打开小说</p>
        <p className="text-sm text-[var(--text-secondary)] mt-2">
          请先从书架选择一本作品，或导入 TXT / EPUB 文件
        </p>
        <button
          type="button"
          onClick={onGoToShelf}
          className="mt-6 h-11 px-6 rounded-lg bg-[var(--accent)] text-white text-sm font-medium"
        >
          返回书架
        </button>
      </div>
    );
  }

  const displayTitle = applyConversion(chapter.title, book.conversionMode);

  const getVisibleParagraphIndices = (anchorIdx?: number): number[] => {
    const indices: number[] = [];
    if (isPaginated && viewportRef.current) {
      const vpRect = viewportRef.current.getBoundingClientRect();
      paragraphRefs.current.forEach((el, idx) => {
        const rects = el.getClientRects();
        for (let i = 0; i < rects.length; i += 1) {
          const rect = rects[i];
          if (rect.height <= 0.5 || rect.width <= 0.5) continue;
          const horizOverlap = rect.right > vpRect.left + 8 && rect.left < vpRect.right - 8;
          const vertOverlap = rect.bottom > vpRect.top + 4 && rect.top < vpRect.bottom - 4;
          if (horizOverlap && vertOverlap) {
            indices.push(idx);
            break;
          }
        }
      });
    } else if (scrollContainerRef.current) {
      const scRect = scrollContainerRef.current.getBoundingClientRect();
      paragraphRefs.current.forEach((el, idx) => {
        const rect = el.getBoundingClientRect();
        if (rect.height <= 0) return;
        if (rect.bottom > scRect.top + 12 && rect.top < scRect.bottom - 12) {
          indices.push(idx);
        }
      });
    }
    if (typeof anchorIdx === 'number' && !indices.includes(anchorIdx)) indices.push(anchorIdx);
    indices.sort((a, b) => a - b);
    return indices;
  };

  const handleUploadBgImage = async (file: File | null) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      showAutoToast('请选择图片文件', true);
      return;
    }
    setUploadingBg(true);
    try {
      const compressed = await compressBackgroundImageFile(file);
      onUpdateReaderSettings({ bgImageDataUrl: compressed });
      showAutoToast('已更换阅读背景图片');
    } catch (err) {
      showAutoToast(err instanceof Error ? err.message : '背景图片处理失败', true);
    } finally {
      setUploadingBg(false);
      if (bgFileInputRef.current) bgFileInputRef.current.value = '';
    }
  };

  const getExpandedWindowParagraphIndices = (
    anchorIdx?: number
  ): { expanded: number[]; current: number[] } => {
    const current = getVisibleParagraphIndices(anchorIdx);
    const expandedSet = new Set<number>(current);

    if (isPaginated && pageSize.width > 0) {
      let centerPage = pageIndex;
      if (typeof anchorIdx === 'number' && columnsRef.current) {
        const el = paragraphRefs.current.get(anchorIdx);
        if (el) {
          const stride = pageSize.width + PAGE_GAP;
          const colLeft = columnsRef.current.getBoundingClientRect().left;
          const relLeft = el.getBoundingClientRect().left - colLeft;
          if (relLeft >= -16) {
            centerPage = clampNumber(Math.floor(relLeft / stride), 0, totalPages - 1);
          }
        }
      }
      const win = getPageWindowParagraphIndices(centerPage - 1, centerPage + 1);
      win.forEach((i) => expandedSet.add(i));
    } else if (scrollContainerRef.current) {
      const scRect = scrollContainerRef.current.getBoundingClientRect();
      const topLimit = scRect.top - scRect.height;
      const bottomLimit = scRect.bottom + scRect.height;
      paragraphRefs.current.forEach((el, idx) => {
        const rect = el.getBoundingClientRect();
        if (rect.height <= 0) return;
        if (rect.bottom > topLimit && rect.top < bottomLimit) {
          expandedSet.add(idx);
        }
      });
    }

    // Guarantee generous surrounding paragraphs even on short screens
    const baseMin = current.length > 0 ? current[0] : typeof anchorIdx === 'number' ? anchorIdx : 0;
    const baseMax =
      current.length > 0 ? current[current.length - 1] : typeof anchorIdx === 'number' ? anchorIdx : 0;
    const padStart = Math.max(0, baseMin - 4);
    const padEnd = Math.min(chapter.paragraphs.length - 1, baseMax + 4);
    for (let i = padStart; i <= padEnd; i += 1) {
      expandedSet.add(i);
    }
    if (typeof anchorIdx === 'number') expandedSet.add(anchorIdx);

    const expanded = Array.from(expandedSet).sort((a, b) => a - b);
    return { expanded, current };
  };

  const openParagraphPanel = (idx?: number, _existingSelection = '') => {
    setMenuVisible(false);
    setDrawer('none');
    if (selectedParagraph !== null) {
      setSelectedParagraph(null);
      setSelectionUnits([]);
      setSelectionCurrentPageIndices([]);
      return;
    }

    const { expanded, current } = getExpandedWindowParagraphIndices(idx);
    const units: SelectionUnit[] = [];
    for (const pIdx of expanded) {
      const raw = chapter.paragraphs[pIdx] || '';
      const displayText = applyConversion(raw, book.conversionMode).trim();
      if (!displayText) continue;
      const sentences = splitIntoSentences(displayText);
      sentences.forEach((sent, sIdx) => {
        units.push({
          paragraphIndex: pIdx,
          text: sent,
          isParaStart: sIdx === 0,
        });
      });
    }

    if (units.length === 0) {
      showAutoToast('当前范围暂无可用于生图的正文', true);
      return;
    }
    const anchorIdx = typeof idx === 'number' ? idx : current[0] ?? units[0].paragraphIndex;
    let firstUnit = -1;
    let lastUnit = -1;
    units.forEach((u, i) => {
      if (u.paragraphIndex === anchorIdx) {
        if (firstUnit === -1) firstUnit = i;
        lastUnit = i;
      }
    });
    setSelectionCurrentPageIndices(current);
    setSelectionUnits(units);
    setSelStart(firstUnit !== -1 ? firstUnit : 0);
    setSelEnd(lastUnit !== -1 ? lastUnit : units.length - 1);
    setFreeSelText('');
    selModalOpenedAtRef.current = Date.now();
    setSelectedParagraph(anchorIdx);
    onUpdateProgress(chapterIndex, anchorIdx);
  };

  const handleCopyParagraph = async (idx: number, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedIdx(idx);
      setTimeout(() => setCopiedIdx(null), 1600);
    } catch {
      // ignore
    }
  };

  const handleInternalLink = (targetChapterIdx: number, targetParagraphIdx = 0) => {
    setReturnBookmark({
      chapterIndex,
      paragraphIndex: Math.max(0, selectedParagraph ?? book.progress.paragraphIndex ?? 0),
      label: displayTitle,
    });
    if (targetChapterIdx === chapterIndex) {
      if (isPaginated) {
        pendingFocusParaRef.current = { idx: targetParagraphIdx, highlight: true };
        window.setTimeout(recomputePages, 30);
      } else {
        const node = paragraphRefs.current.get(targetParagraphIdx);
        if (node) {
          node.scrollIntoView({ behavior: 'smooth', block: 'center' });
          triggerHighlight(targetParagraphIdx);
          scheduleProgressSave(chapterIndex, targetParagraphIdx);
        }
      }
      return;
    }
    goToChapter(targetChapterIdx, targetParagraphIdx, false);
  };

  // Unified single-tap / double-tap handler (NO long-press so native OS text selection/copy stays clean)
  const handleCanvasSingleAction = (clientX: number, rectWidth: number) => {
    if (menuVisible) {
      setMenuVisible(false);
      return;
    }
    if (isPaginated && rectWidth > 0) {
      const ratio = clientX / rectWidth;
      if (ratio < 0.25) {
        flipPage(-1);
        return;
      }
      if (ratio > 0.75) {
        flipPage(1);
        return;
      }
    }
    setMenuVisible(true);
  };

  const resetTouchDrag = () => {
    touchSwipeRef.current = null;
    setIsDragging(false);
    setDragOffsetX(0);
  };

  // Dedicated mobile touch handlers: live finger-following swipe in paginated modes + double-tap + single-tap
  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    const startedOnSwipeImage = e.target instanceof Element && Boolean(e.target.closest('[data-reader-swipe-image]'));
    if (e.touches.length !== 1 || (isInteractiveTarget(e.target) && !startedOnSwipeImage)) {
      resetTouchDrag();
      return;
    }
    const touch = e.touches[0];
    const paraEl = (e.target instanceof Element ? e.target.closest('[data-para-index]') : null) as HTMLElement | null;
    const paraIdx = paraEl ? Number(paraEl.dataset.paraIndex) : null;
    touchSwipeRef.current = {
      x: touch.clientX,
      y: touch.clientY,
      time: Date.now(),
      lockedAxis: 'none',
      lastDx: 0,
      paraIdx: paraIdx !== null && Number.isFinite(paraIdx) ? paraIdx : null,
    };
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    const state = touchSwipeRef.current;
    if (!state || e.touches.length !== 1 || !isPaginated) return;

    const selText = window.getSelection()?.toString().trim() || '';
    if (selText.length > 0) {
      resetTouchDrag();
      return;
    }

    const touch = e.touches[0];
    const dx = touch.clientX - state.x;
    const dy = touch.clientY - state.y;

    if (state.lockedAxis === 'none') {
      if (Math.hypot(dx, dy) < 8) return;
      if (Math.abs(dx) > Math.abs(dy) * 1.15) {
        state.lockedAxis = 'x';
        clearSingleTapTimer();
        setIsDragging(true);
      } else {
        state.lockedAxis = 'y';
        return;
      }
    }

    if (state.lockedAxis === 'x') {
      if (crossTurn?.animate) return;
      state.lastDx = dx;
      const atStart = chapterIndex === 0 && pageIndex === 0 && dx > 0;
      const atEnd = chapterIndex >= chapters.length - 1 && pageIndex >= totalPages - 1 && dx < 0;
      const damped = atStart || atEnd ? dx * 0.25 : dx;
      const crossingNext = dx < 0 && pageIndex >= totalPages - 1 && Boolean(nextChapter);
      const crossingPrev = dx > 0 && pageIndex <= 0 && Boolean(prevChapter);

      if (pageSize.width > 0 && (crossingNext || crossingPrev)) {
        clearCrossTimers();
        const clampedDx = crossingNext
          ? clampNumber(dx, -pageSize.width, 0)
          : clampNumber(dx, 0, pageSize.width);
        setCrossTurn({
          direction: crossingNext ? 'next' : 'prev',
          offsetX: clampedDx,
          animate: false,
        });
        setDragOffsetX(clampedDx);
      } else {
        clearCrossTimers();
        setCrossTurn(null);
        setDragOffsetX(damped);
      }
    }
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    lastTouchTimeRef.current = Date.now();
    const state = touchSwipeRef.current;
    const touch = e.changedTouches[0];
    if (!state || !touch) {
      resetTouchDrag();
      return;
    }

    const dx = touch.clientX - state.x;
    const dy = touch.clientY - state.y;
    const dt = Math.max(1, Date.now() - state.time);
    const wasHorizontalDrag = state.lockedAxis === 'x';
    const paraIdx = state.paraIdx;
    const endedOnSwipeImage = e.target instanceof Element && Boolean(e.target.closest('[data-reader-swipe-image]'));
    if (wasHorizontalDrag && endedOnSwipeImage) suppressImageClickAfterSwipeRef.current = true;

    resetTouchDrag();

    if (isInteractiveTarget(e.target) && !endedOnSwipeImage) return;

    const selText = window.getSelection()?.toString().trim() || '';
    if (selText.length > 0) return;

    if (isPaginated && wasHorizontalDrag) {
      const velocity = Math.abs(dx) / dt; // px/ms
      const threshold = Math.min(72, Math.max(36, window.innerWidth * 0.12));
      const shouldFlip = Math.abs(dx) >= threshold || (Math.abs(dx) >= 24 && velocity > 0.35);

      if (shouldFlip) {
        flipPage(dx < 0 ? 1 : -1, dx);
      } else if (crossTurn && !crossTurn.animate) {
        // Smoothly settle cross-chapter peek back to current chapter edge
        clearCrossTimers();
        const settled: CrossTurnState = { ...crossTurn, offsetX: 0, animate: true };
        setCrossTurn(settled);
        crossTimerRef.current = window.setTimeout(() => {
          crossTimerRef.current = null;
          setCrossTurn(null);
        }, SLIDE_DURATION_MS + 20);
      }
      return;
    }

    // Ignore drags (e.g. scrolling in scroll mode)
    if (Math.hypot(dx, dy) > 10) return;

    // Mobile double-tap opens paragraph action bar cleanly (NO long-press)
    const now = Date.now();
    const prev = lastTapRef.current;
    if (prev && now - prev.time < 280 && Math.hypot(touch.clientX - prev.x, touch.clientY - prev.y) < 32) {
      if (e.cancelable) e.preventDefault();
      clearSingleTapTimer();
      lastTapRef.current = null;
      if (paraIdx !== null) {
        openParagraphPanel(paraIdx);
      }
      return;
    }
    lastTapRef.current = { time: now, x: touch.clientX, y: touch.clientY };

    const rectWidth = window.innerWidth;
    clearSingleTapTimer();
    singleTapTimerRef.current = window.setTimeout(() => {
      const activeSel = window.getSelection()?.toString().trim() || '';
      if (activeSel.length > 0) return;
      handleCanvasSingleAction(touch.clientX, rectWidth);
    }, 230);
  };

  // Desktop mouse click handler (leaves drag completely free for text selection)
  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (Date.now() - lastTouchTimeRef.current < 650) return;
    if (e.button !== 0 || isInteractiveTarget(e.target)) {
      mouseDownPosRef.current = null;
      return;
    }
    mouseDownPosRef.current = { x: e.clientX, y: e.clientY };
  };

  const handleMouseUp = (e: React.MouseEvent<HTMLDivElement>) => {
    if (Date.now() - lastTouchTimeRef.current < 650) return;
    if (isInteractiveTarget(e.target)) return;
    const start = mouseDownPosRef.current;
    mouseDownPosRef.current = null;
    if (!start) return;
    if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > 8) return;

    const selText = window.getSelection()?.toString().trim() || '';
    if (selText.length > 0) return;

    const rectWidth = window.innerWidth;
    clearSingleTapTimer();
    singleTapTimerRef.current = window.setTimeout(() => {
      const activeSel = window.getSelection()?.toString().trim() || '';
      if (activeSel.length > 0) return;
      handleCanvasSingleAction(e.clientX, rectWidth);
    }, 230);
  };

  const handleParagraphDoubleClick = (idx: number, e: React.MouseEvent) => {
    if (isInteractiveTarget(e.target)) return;
    clearSingleTapTimer();
    const osSel = window.getSelection()?.toString() || '';
    openParagraphPanel(idx, osSel);
  };

  const activeJobsCount = queueTasks.filter(
    (t) => t.status === 'preparing' || t.status === 'queued' || t.status === 'running'
  ).length;
  const failedJobsCount = queueTasks.filter((t) => t.status === 'error').length;
  const pageStride = pageSize.width + PAGE_GAP;
  const contentHorizontalPad = Math.max(10, Math.min(56, readerSettings.horizontalPadding || 22));

  const renderChapterContent = (attachRefs = true, targetChapter: Chapter = chapter) => {
    const isPrimary = targetChapter.id === chapter.id;
    const targetTitle = isPrimary
      ? displayTitle
      : applyConversion(targetChapter.title, book.conversionMode);
    const targetImagesByPara = isPrimary
      ? chapterImagesByPara
      : bookImagesByChapter.get(targetChapter.id) || new Map<number, Illustration[]>();
    const targetTasksByPara = isPrimary ? chapterTasksByPara : new Map<number, QueueTask[]>();

    return (
    <>
      <header
        className="mb-7 break-inside-avoid"
        style={
          isPaginated
            ? { paddingLeft: `${contentHorizontalPad}px`, paddingRight: `${contentHorizontalPad}px` }
            : undefined
        }
      >
        <h1 className="font-serif-editorial text-2xl sm:text-3xl font-semibold leading-snug text-balance">
          {targetTitle}
        </h1>
        <p className="text-[11px] opacity-45 mt-2">
          {isPaginated
            ? '左右滑动或点两侧翻页 · 单击呼出菜单 · 双击段落选区生图'
            : '单击呼出菜单（可切换翻页样式） · 双击段落选区生图'}
        </p>
      </header>

      <div
        className={fontClassName}
        style={{
          fontSize: `${readerSettings.fontSize}px`,
          lineHeight: readerSettings.lineHeight,
        }}
      >
        {(() => {
          let lastVisibleIdx = -1;
          for (let i = targetChapter.paragraphs.length - 1; i >= 0; i -= 1) {
            const pBlock = targetChapter.blocks?.[i];
            const pText = applyConversion(targetChapter.paragraphs[i], book.conversionMode);
            const hasContent =
              pText.trim().length > 0 ||
              Boolean(pBlock?.images?.length) ||
              targetImagesByPara.has(i) ||
              targetTasksByPara.has(i);
            if (hasContent) {
              lastVisibleIdx = i;
              break;
            }
          }

          return targetChapter.paragraphs.map((rawPara, idx) => {
            const block = targetChapter.blocks?.[idx];
            const text = applyConversion(rawPara, book.conversionMode);
            const isSelected = isPrimary && selectedParagraph === idx;
            const isHighlighted = isPrimary && highlightedParagraph === idx;
            const paraImages = targetImagesByPara.get(idx) || [];
            const paraTasks = targetTasksByPara.get(idx) || [];
            const epubImages = (block?.images || [])
              .map((img) => {
                const asset = assetMap.get(img.assetId);
                return asset ? { ...img, dataUrl: asset.dataUrl } : null;
              })
              .filter((item): item is { assetId: string; alt?: string; dataUrl: string } => Boolean(item));

            if (
              text.trim().length === 0 &&
              epubImages.length === 0 &&
              paraImages.length === 0 &&
              paraTasks.length === 0
            ) {
              return null;
            }

            const foldKey = `${targetChapter.id}:${idx}`;
            const isParaCollapsed =
              foldKey in paraCollapseOverrides
                ? paraCollapseOverrides[foldKey]
                : readerSettings.collapseImages;
            const toggleParaFold = () =>
              setParaCollapseOverrides((prev) => ({ ...prev, [foldKey]: !isParaCollapsed }));

            return (
              <div
                key={idx}
                data-para-index={attachRefs ? idx : undefined}
                data-para-measure={!attachRefs && !isPrimary ? idx : undefined}
                ref={
                  attachRefs
                    ? (el) => {
                        if (el) paragraphRefs.current.set(idx, el);
                        else paragraphRefs.current.delete(idx);
                      }
                    : undefined
                }
                style={{
                  marginBottom: idx === lastVisibleIdx ? '0px' : `${readerSettings.paragraphGap}px`,
                  ...(isPaginated
                    ? {
                        paddingLeft: `${contentHorizontalPad}px`,
                        paddingRight: `${contentHorizontalPad}px`,
                      }
                    : {}),
                }}
                className=""
              >
              {/* Text paragraph (supports rich EPUB inline hyperlinks safely via React nodes) */}
              {text.length > 0 && (
                <div
                  onDoubleClick={attachRefs ? (e) => handleParagraphDoubleClick(idx, e) : undefined}
                  className={`-mx-2 px-2 py-1 rounded-lg transition-colors select-text ${
                    isSelected
                      ? 'bg-[var(--accent-soft)]'
                      : isHighlighted
                        ? 'bg-[var(--accent)]/15'
                        : ''
                  }`}
                >
                  <p
                    data-para-content
                    style={{ orphans: 2, widows: 2 }}
                    className={`break-words select-text ${
                      block?.isHeading ? 'font-semibold text-[1.15em] leading-snug mt-2 break-after-avoid' : ''
                    }`}
                  >
                    {block?.segments && block.segments.length > 0
                      ? block.segments.map((seg, sIdx) => {
                          const segText = applyConversion(seg.text, book.conversionMode);
                          if (seg.type === 'link' && seg.href) {
                            return (
                              <a
                                key={sIdx}
                                href={seg.href}
                                target="_blank"
                                rel="noopener noreferrer"
                                data-no-reader-tap
                                className="underline decoration-[var(--accent)]/60 underline-offset-4 text-[var(--accent)] hover:opacity-80 inline-flex items-baseline gap-0.5 break-all"
                              >
                                <span>{segText}</span>
                                <ExternalLink className="w-3 h-3 shrink-0 self-center" />
                              </a>
                            );
                          }
                          if (seg.type === 'link' && typeof seg.targetChapterIndex === 'number') {
                            return (
                              <button
                                key={sIdx}
                                type="button"
                                data-no-reader-tap
                                onClick={() =>
                                  handleInternalLink(seg.targetChapterIndex!, seg.targetParagraphIndex || 0)
                                }
                                className="underline decoration-dotted decoration-[var(--accent)] underline-offset-4 text-[var(--accent)] hover:opacity-80 cursor-pointer inline font-inherit"
                              >
                                {segText}
                              </button>
                            );
                          }
                          return <span key={sIdx}>{segText}</span>;
                        })
                      : text}
                  </p>
                </div>
              )}

              {/* Original EPUB images */}
              {epubImages.length > 0 && (
                <div className="mt-2 space-y-2" data-no-reader-tap>
                  {isParaCollapsed ? (
                    <button
                      type="button"
                      data-page-leaf
                      onClick={toggleParaFold}
                      className="min-h-[36px] px-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] text-xs flex items-center gap-1.5"
                    >
                      <ChevronDown className="w-3.5 h-3.5 text-[var(--accent)]" />
                      <span>展开原书插图（{epubImages.length} 张）</span>
                    </button>
                  ) : (
                    <div className="space-y-2">
                      {epubImages.map((img) => (
                        <figure key={img.assetId} data-page-leaf className="my-1 break-inside-avoid">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.currentTarget.blur();
                              setPreviewAsset({ src: img.dataUrl, alt: img.alt || '原书插图' });
                            }}
                            className="block max-w-full mx-auto rounded-lg overflow-hidden border border-[var(--border-hairline)]"
                          >
                            <img
                              src={img.dataUrl}
                              alt={img.alt || '原书插图'}
                              loading={isPaginated ? 'eager' : 'lazy'}
                              onLoad={
                                isPaginated
                                  ? isPrimary
                                    ? recomputePages
                                    : measurePrevChapter
                                  : undefined
                              }
                              onError={
                                isPaginated
                                  ? isPrimary
                                    ? recomputePages
                                    : measurePrevChapter
                                  : undefined
                              }
                              className="max-w-full h-auto max-h-[60vh] object-contain block"
                            />
                          </button>
                          {img.alt && (
                            <figcaption className="text-[11px] text-center opacity-55 mt-1">
                              {img.alt}
                            </figcaption>
                          )}
                        </figure>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Inline action panel moved to a fixed modal below to avoid multi-column reflow/hiding */}

              {/* Pending / running / failed queue indicators */}
              {paraTasks.length > 0 && (
                <div data-page-leaf className="mt-2 space-y-1.5 break-inside-avoid" data-no-reader-tap>
                  {paraTasks.map((task) => (
                    <div
                      key={task.id}
                      className="flex items-center justify-between gap-3 px-3 py-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] text-xs"
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        {task.storyboardBatchId && (
                          <span className="shrink-0 rounded px-1.5 py-0.5 bg-[var(--bg-elevated)] text-[10px] text-[var(--text-secondary)]">
                            分镜 {(task.storyboardFrameIndex ?? 0) + 1}/{task.storyboardFrameCount ?? 1}
                            {task.storyboardFrameLabel ? ` · ${task.storyboardFrameLabel}` : ''}
                          </span>
                        )}
                        {(task.status === 'preparing' ||
                          task.status === 'running' ||
                          task.status === 'queued') && (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent)] shrink-0" />
                        )}
                        <span className="truncate">
                          {task.status === 'preparing'
                            ? '后台准备中'
                            : task.status === 'queued'
                              ? '排队中'
                              : task.status === 'running'
                                ? '生成中'
                                : `生成失败：${task.error || '未知错误'}`}
                        </span>
                      </span>
                      {task.status === 'error' && (
                        <button
                          type="button"
                          onClick={() => onRetryTask(task.id)}
                          className="shrink-0 text-[var(--accent)] font-medium flex items-center gap-1 min-h-[30px]"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>重试</span>
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {/* AI-generated inline illustrations */}
              {paraImages.length > 0 && (() => {
                const count = paraImages.length;
                const rawIdx = foldKey in paraImageIndexMap ? paraImageIndexMap[foldKey] : count - 1;
                const activeIdx = Math.min(Math.max(0, rawIdx), count - 1);
                const ill = paraImages[activeIdx];
                const stepImage = (delta: number) => {
                  const nextIdx = (activeIdx + delta + count) % count;
                  setParaImageIndexMap((prev) => ({ ...prev, [foldKey]: nextIdx }));
                  setConfirmDeleteIllId(null);
                };
                return (
                  <div className="mt-2.5 mb-1.5 break-inside-avoid" data-no-reader-tap>
                    {isParaCollapsed ? (
                      <div data-page-leaf className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={toggleParaFold}
                          className="min-h-[32px] px-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] text-xs flex items-center gap-1 hover:bg-[var(--bg-subtle)]"
                        >
                          <ChevronDown className="w-3.5 h-3.5 text-[var(--accent)]" />
                          <span>展开插画（{count}）</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpenLightbox(ill)}
                          className="min-h-[32px] px-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] text-xs hover:text-[var(--text-primary)]"
                        >
                          查看大图
                        </button>
                      </div>
                    ) : (
                      <div data-page-leaf className="flex justify-center">
                        <div
                          className={`${readerSettings.inlineIllustrationWidth ? 'w-full max-w-full' : 'w-fit max-w-[260px] sm:max-w-[320px]'} rounded-xl overflow-hidden border border-[var(--border-hairline)] bg-[var(--bg-surface)] break-inside-avoid`}
                          style={readerSettings.inlineIllustrationWidth ? { width: `${readerSettings.inlineIllustrationWidth}%`, maxWidth: `${readerSettings.inlineIllustrationWidth}%` } : undefined}
                        >
                          <div className="relative flex items-center justify-center bg-[var(--bg-subtle)]/30">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.currentTarget.blur();
                                if (suppressImageClickAfterSwipeRef.current) {
                                  suppressImageClickAfterSwipeRef.current = false;
                                  e.preventDefault();
                                  return;
                                }
                                onOpenLightbox(ill);
                              }}
                              className="w-full flex items-center justify-center"
                              data-reader-swipe-image
                            >
                              <img
                                src={ill.imageDataUrl}
                                alt={ill.recipe.rawSelection.slice(0, 40) || '插画'}
                                referrerPolicy="no-referrer"
                                onLoad={
                                  isPaginated
                                    ? isPrimary
                                      ? recomputePages
                                      : measurePrevChapter
                                    : undefined
                                }
                                onError={
                                  isPaginated
                                    ? isPrimary
                                      ? recomputePages
                                      : measurePrevChapter
                                    : undefined
                                }
                                style={
                                  readerSettings.inlineIllustrationMaxHeight
                                    ? { maxHeight: `${readerSettings.inlineIllustrationMaxHeight}vh` }
                                    : isPaginated && pageSize.height > 0
                                      ? { maxHeight: `${Math.min(280, Math.max(160, Math.floor(pageSize.height * 0.44)))}px` }
                                      : undefined
                                }
                                className={`max-w-full w-auto h-auto object-contain block ${
                                  isPaginated ? 'max-h-[280px]' : 'max-h-[320px] sm:max-h-[360px]'
                                }`}
                              />
                            </button>
                            {count > 1 && (
                              <>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    stepImage(-1);
                                  }}
                                  aria-label="切换上一张"
                                  className="absolute left-1.5 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full bg-black/45 hover:bg-black/65 text-white flex items-center justify-center backdrop-blur-xs transition-colors"
                                >
                                  <ChevronLeft className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    stepImage(1);
                                  }}
                                  aria-label="切换下一张"
                                  className="absolute right-1.5 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full bg-black/45 hover:bg-black/65 text-white flex items-center justify-center backdrop-blur-xs transition-colors"
                                >
                                  <ChevronRight className="w-3.5 h-3.5" />
                                </button>
                              </>
                            )}
                          </div>
                          <div className="px-2 py-1 flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)] border-t border-[var(--border-hairline)]">
                            <button
                              type="button"
                              onClick={toggleParaFold}
                              className="flex items-center gap-0.5 hover:text-[var(--text-primary)] shrink-0"
                            >
                              <ChevronUp className="w-3 h-3" />
                              <span>收起</span>
                            </button>
                            {ill.recipe.storyboardFrameLabel && (
                              <span className="truncate text-[var(--text-secondary)]">
                                {ill.recipe.storyboardFrameLabel}
                              </span>
                            )}
                            {ill.recipe.storyboardFrameIndex !== undefined && (
                              <span className="font-mono-tabular text-[11px] shrink-0">
                                分镜 {(ill.recipe.storyboardFrameIndex + 1)}/{ill.recipe.storyboardFrameCount ?? count}
                              </span>
                            )}
                            {ill.recipe.storyboardFrameIndex === undefined && count > 1 && (
                              <span className="font-mono-tabular text-[11px] shrink-0">
                                {activeIdx + 1}/{count}
                              </span>
                            )}
                            {confirmDeleteIllId === ill.id ? (
                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => {
                                    onDeleteIllustration(ill.id);
                                    setConfirmDeleteIllId(null);
                                  }}
                                  className="text-[var(--danger)] font-medium"
                                >
                                  确认
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteIllId(null)}
                                  className="text-[var(--text-secondary)]"
                                >
                                  取消
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteIllId(ill.id)}
                                className="flex items-center gap-0.5 hover:text-[var(--danger)] shrink-0"
                                aria-label="删除插画"
                              >
                                <Trash2 className="w-3 h-3" />
                                <span>删除</span>
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>
          );
        });
        })()}
      </div>

      {/* Chapter navigation button at the end of scroll mode */}
      {!isPaginated && (
        <nav
          data-no-reader-tap
          className="mt-14 pt-6 border-t border-[var(--border-hairline)] flex items-center justify-between gap-4"
        >
          <button
            type="button"
            disabled={chapterIndex <= 0}
            onClick={() => goToChapter(chapterIndex - 1)}
            className="h-11 px-4 rounded-lg border border-[var(--border-hairline)] text-sm font-medium flex items-center gap-1 disabled:opacity-35 transition-opacity"
          >
            <ChevronLeft className="w-4 h-4" />
            <span>上一章</span>
          </button>
          <span className="text-xs opacity-60 tabular-nums">
            {chapterIndex + 1} / {chapters.length}
          </span>
          <button
            type="button"
            disabled={chapterIndex >= chapters.length - 1}
            onClick={() => goToChapter(chapterIndex + 1)}
            className="h-11 px-4 rounded-lg border border-[var(--border-hairline)] text-sm font-medium flex items-center gap-1 disabled:opacity-35 transition-opacity"
          >
            <span>下一章</span>
            <ChevronRight className="w-4 h-4" />
          </button>
        </nav>
      )}
    </>
    );
  };

  return (
    <div
      data-reader-theme={readerSettings.theme}
      className="fixed inset-0 z-20 bg-[var(--reader-bg)] text-[var(--reader-text)] transition-colors flex flex-col overflow-hidden"
      style={
        readerSettings.bgImageDataUrl
          ? readerSettings.bgImageTextTone === 'light'
            ? ({ '--reader-text': '#f3f1eb' } as React.CSSProperties)
            : readerSettings.bgImageTextTone === 'dark'
              ? ({ '--reader-text': '#1f1d1a' } as React.CSSProperties)
              : undefined
          : undefined
      }
    >
      {/* Custom uploaded background photo + theme-tinted readability veil */}
      {readerSettings.bgImageDataUrl && (
        <>
          <div
            aria-hidden="true"
            className="pointer-events-none fixed inset-0 z-0 bg-cover bg-center bg-no-repeat"
            style={{ backgroundImage: `url(${readerSettings.bgImageDataUrl})` }}
          />
          <div
            aria-hidden="true"
            className="pointer-events-none fixed inset-0 z-0 transition-colors"
            style={{
              backgroundColor: `rgba(${
                (READER_THEMES.find((t) => t.id === readerSettings.theme) || READER_THEMES[0]).rgb
              }, ${clampNumber(readerSettings.bgImageOpacity ?? 0.72, 0.12, 0.94)})`,
            }}
          />
        </>
      )}

      {/* Reading Canvas */}
      {isPaginated ? (
        <div
          className="relative z-10 flex-1 overflow-hidden select-text pt-safe pb-safe touch-pan-y overscroll-x-none"
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          onTouchCancel={resetTouchDrag}
          onMouseDown={handleMouseDown}
          onMouseUp={handleMouseUp}
        >
          <div className="h-full w-full max-w-[920px] min-h-0 mx-auto pt-8 pb-10 flex flex-col">
            <div
              ref={viewportRef}
              onScroll={(e) => {
                if (e.currentTarget.scrollLeft !== 0) e.currentTarget.scrollLeft = 0;
                if (e.currentTarget.scrollTop !== 0) e.currentTarget.scrollTop = 0;
              }}
              className={`relative flex-1 min-h-0 min-w-0 overflow-clip transition-opacity duration-200 ${
                readerSettings.bgImageDataUrl ? 'bg-transparent' : 'bg-[var(--reader-bg)]'
              } ${chapterTransitionHidden ? 'opacity-0' : 'opacity-100'}`}
            >
              {/* Primary multi-column track */}
              <div
                ref={columnsRef}
                className={`h-full will-change-transform ${
                  readerSettings.bgImageDataUrl ? 'bg-transparent' : 'bg-[var(--reader-bg)]'
                }`}
                style={
                  pageSize.width > 0 && pageSize.height > 0
                    ? {
                        width: `${pageSize.width}px`,
                        columnWidth: `${pageSize.width}px`,
                        columnGap: '0px',
                        columnFill: 'auto',
                        height: `${pageSize.height}px`,
                        transform: `translate3d(${
                          -pageIndex * pageStride + (crossTurn ? crossTurn.offsetX : dragOffsetX)
                        }px, 0, 0)`,
                        transition:
                          suppressTransition || isDragging || (crossTurn && !crossTurn.animate)
                            ? 'none'
                            : `transform ${SLIDE_DURATION_MS}ms cubic-bezier(0.22, 1, 0.36, 1)`,
                      }
                    : undefined
                }
              >
                {renderChapterContent(true, chapter)}
              </div>

              {/* Seamless pre-rendered cross-chapter slide layers (next chapter page 0 / prev chapter last page) */}
              {crossTurn && pageSize.width > 0 && pageSize.height > 0 && crossTurn.direction === 'next' && nextChapter && (
                <div
                  aria-hidden="true"
                  className={`pointer-events-none absolute inset-0 overflow-clip will-change-transform z-20 ${
                    readerSettings.bgImageDataUrl ? 'bg-transparent' : 'bg-[var(--reader-bg)]'
                  }`}
                  style={{
                    transform: `translate3d(${pageSize.width + crossTurn.offsetX}px, 0, 0)`,
                    transition: crossTurn.animate
                      ? `transform ${SLIDE_DURATION_MS}ms cubic-bezier(0.22, 1, 0.36, 1)`
                      : 'none',
                  }}
                >
                  <div
                    style={{
                      width: `${pageSize.width}px`,
                      columnWidth: `${pageSize.width}px`,
                      columnGap: '0px',
                      columnFill: 'auto',
                      height: `${pageSize.height}px`,
                      transform: 'translate3d(0px, 0, 0)',
                    }}
                  >
                    {renderChapterContent(false, nextChapter)}
                  </div>
                </div>
              )}

              {crossTurn && pageSize.width > 0 && pageSize.height > 0 && crossTurn.direction === 'prev' && prevChapter && (
                <div
                  aria-hidden="true"
                  className={`pointer-events-none absolute inset-0 overflow-clip will-change-transform z-20 ${
                    readerSettings.bgImageDataUrl ? 'bg-transparent' : 'bg-[var(--reader-bg)]'
                  }`}
                  style={{
                    transform: `translate3d(${-pageSize.width + crossTurn.offsetX}px, 0, 0)`,
                    transition: crossTurn.animate
                      ? `transform ${SLIDE_DURATION_MS}ms cubic-bezier(0.22, 1, 0.36, 1)`
                      : 'none',
                  }}
                >
                  <div
                    style={{
                      width: `${pageSize.width}px`,
                      columnWidth: `${pageSize.width}px`,
                      columnGap: '0px',
                      columnFill: 'auto',
                      height: `${pageSize.height}px`,
                      transform: `translate3d(${-prevChapterLastPage * pageStride}px, 0, 0)`,
                    }}
                  >
                    {renderChapterContent(false, prevChapter)}
                  </div>
                </div>
              )}

              {/* Off-screen pre-measurement for previous chapter's exact last page when sitting at page 0 */}
              {isPaginated && pageIndex === 0 && prevChapter && pageSize.width > 0 && pageSize.height > 0 && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none invisible fixed -left-[99999px] top-0 overflow-hidden"
                  style={{ width: `${pageSize.width}px`, height: `${pageSize.height}px` }}
                >
                  <div
                    ref={prevMeasureRef}
                    style={{
                      width: `${pageSize.width}px`,
                      columnWidth: `${pageSize.width}px`,
                      columnGap: '0px',
                      columnFill: 'auto',
                      height: `${pageSize.height}px`,
                    }}
                  >
                    {renderChapterContent(false, prevChapter)}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Subtle minimal bottom status when menu is hidden */}
          <div className="pointer-events-none fixed bottom-2.5 left-0 right-0 z-10 flex items-center justify-between px-5 text-[11px] opacity-45 pb-safe">
            <span className="truncate max-w-[60%]">{displayTitle}</span>
            <span className="tabular-nums shrink-0">
              {pageIndex + 1}/{totalPages} · {chapterIndex + 1}/{chapters.length}章
            </span>
          </div>
        </div>
      ) : (
        <div
          ref={scrollContainerRef}
          className="relative z-10 flex-1 overflow-y-auto pt-safe pb-safe"
          onScroll={handleScrollProgress}
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
          onTouchCancel={resetTouchDrag}
          onMouseDown={handleMouseDown}
          onMouseUp={handleMouseUp}
        >
          <article
            className="mx-auto pt-10 pb-24 select-text"
            style={{
              maxWidth: `${readerSettings.maxWidth}px`,
              paddingLeft: `${contentHorizontalPad}px`,
              paddingRight: `${contentHorizontalPad}px`,
            }}
          >
            {renderChapterContent()}
          </article>

          {/* Subtle minimal bottom status when menu is hidden */}
          <div className="pointer-events-none fixed bottom-2 right-4 text-[11px] opacity-35 pb-safe tabular-nums">
            {chapterIndex + 1}/{chapters.length}章
          </div>
        </div>
      )}

      {/* Subtle non-intrusive toast for auto-illustration status */}
      {autoToast && (
        <div
          className={`fixed top-16 left-1/2 -translate-x-1/2 z-50 max-w-[90vw] px-3.5 py-2 rounded-full border shadow-md text-xs font-medium flex items-center gap-2 pointer-events-none ${
            autoToast.isError
              ? 'bg-[var(--bg-surface)] border-[var(--danger)]/50 text-[var(--danger)]'
              : 'bg-[var(--bg-surface)] border-[var(--border-hairline)] text-[var(--text-primary)]'
          }`}
        >
          <Sparkles className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
          <span className="truncate">{autoToast.text}</span>
        </div>
      )}

      {/* Floating return chip after jumping via EPUB internal footnote link */}
      {returnBookmark && !menuVisible && (
        <button
          type="button"
          onClick={() => {
            const bm = returnBookmark;
            setReturnBookmark(null);
            goToChapter(bm.chapterIndex, bm.paragraphIndex, false);
          }}
          className="fixed bottom-12 right-4 z-30 h-9 px-3 rounded-full bg-[var(--bg-surface)] text-[var(--text-primary)] border border-[var(--border-hairline)] shadow-md text-xs font-medium flex items-center gap-1.5"
        >
          <Undo2 className="w-3.5 h-3.5 text-[var(--accent)]" />
          <span>返回跳转前位置</span>
        </button>
      )}

      {/* Floating Top Overlay Menu (toggled by single tap) */}
      <header
        className={`fixed top-0 left-0 right-0 z-40 pt-safe bg-[var(--bg-surface)]/95 text-[var(--text-primary)] backdrop-blur-md border-b border-[var(--border-hairline)] transition-all duration-200 ${
          menuVisible ? 'translate-y-0 opacity-100' : '-translate-y-full opacity-0 pointer-events-none'
        }`}
      >
        <div className="h-[54px] max-w-4xl mx-auto px-3 sm:px-5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1 min-w-0">
            <button
              type="button"
              onClick={() => {
                flushProgressSave();
                onGoToShelf();
              }}
              className="min-h-[40px] px-2.5 rounded-lg hover:bg-[var(--bg-subtle)] flex items-center gap-1 text-sm font-medium shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>书架</span>
            </button>
            <div className="min-w-0 pl-1">
              <p className="text-sm font-medium truncate leading-tight">{book.title}</p>
              <p className="text-[11px] text-[var(--text-muted)] truncate">
                {chapterIndex + 1}/{chapters.length}
                {book.conversionMode !== 'none' ? ` · ${CONVERSION_LABELS[book.conversionMode]}` : ''}
                {activeJobsCount > 0 ? ` · 队列 ${activeJobsCount}` : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                setParaCollapseOverrides({});
                onUpdateReaderSettings({ collapseImages: !readerSettings.collapseImages });
              }}
              title={readerSettings.collapseImages ? '展开正文全部插画' : '折叠正文全部插画'}
              className={`min-h-[40px] px-2 rounded-lg text-xs hover:bg-[var(--bg-subtle)] flex items-center gap-1 whitespace-nowrap ${
                readerSettings.collapseImages ? 'text-[var(--accent)]' : 'text-[var(--text-secondary)]'
              }`}
            >
              {readerSettings.collapseImages ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
              <span className="hidden sm:inline">{readerSettings.collapseImages ? '展开图' : '折叠图'}</span>
            </button>
            <button
              type="button"
              onClick={() => setDrawer(drawer === 'logs' ? 'none' : 'logs')}
              className={`relative min-h-[40px] px-2 rounded-lg text-xs hover:bg-[var(--bg-subtle)] flex items-center gap-1 whitespace-nowrap ${
                drawer === 'logs'
                  ? 'text-[var(--accent)]'
                  : failedJobsCount > 0
                    ? 'text-[var(--danger)]'
                    : activeJobsCount > 0
                      ? 'text-[var(--accent)]'
                      : 'text-[var(--text-secondary)]'
              }`}
            >
              <FileText className="w-4 h-4" />
              <span className="hidden sm:inline">日志</span>
              {(failedJobsCount > 0 || activeJobsCount > 0) && (
                <span
                  className={`font-mono-tabular text-[10px] leading-none px-1 py-0.5 rounded ${
                    failedJobsCount > 0
                      ? 'bg-red-500/15 text-[var(--danger)]'
                      : 'bg-[var(--accent-soft)] text-[var(--accent)]'
                  }`}
                >
                  {failedJobsCount > 0 ? failedJobsCount : activeJobsCount}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setAgeBodySettingsOpen(true)}
              title="角色一致性设置"
              aria-label="角色一致性设置"
              className={`min-h-[40px] min-w-[40px] px-2 rounded-lg text-base hover:bg-[var(--bg-subtle)] flex items-center justify-center ${readerSettings.ageBodyConsistencyEnabled !== false || readerSettings.spatialRelationGuidanceEnabled !== false ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'}`}
            >
              <span aria-hidden="true">🔞</span>
            </button>
          </div>
        </div>
      </header>

      {ageBodySettingsOpen && (
        <div
          className="fixed inset-0 z-[70] bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setAgeBodySettingsOpen(false)}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="age-body-settings-title"
            className="w-full max-w-md rounded-2xl bg-[var(--bg-surface)] text-[var(--text-primary)] border border-[var(--border-hairline)] shadow-xl p-5 space-y-4"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="age-body-settings-title" className="text-base font-semibold">角色一致性设置</h2>
                <p className="mt-1 text-xs leading-5 text-[var(--text-secondary)]">分别控制年龄与体型复核，以及人物姿势、站位和比例约束。</p>
              </div>
              <button type="button" onClick={() => setAgeBodySettingsOpen(false)} aria-label="关闭" className="h-8 w-8 shrink-0 rounded-lg hover:bg-[var(--bg-subtle)] flex items-center justify-center">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] p-3 space-y-2 text-xs leading-5 text-[var(--text-secondary)]">
              <p>开启后，首次提示词生成完成时，如果正文或角色资料包含明确年龄、年龄阶段或体型信息，会额外请求模型进行一次复核。</p>
              <p>复核只尝试修正年龄和体型，不主动改动服装、动作、镜头等内容；复核失败或结果不符合原结构时，仍使用第一次生成结果。</p>
              <p>这会增加符合条件任务的模型调用次数和费用；关闭后不再发起这次额外请求。</p>
            </div>
            <label className="flex items-center justify-between gap-4 rounded-xl border border-[var(--border-hairline)] p-3">
              <span className="min-w-0">
                <span className="block text-sm font-medium">启用年龄与体型复核</span>
                <span className="block mt-0.5 text-xs text-[var(--text-muted)]">仅在检测到明确资料时触发</span>
              </span>
              <input
                type="checkbox"
                checked={readerSettings.ageBodyConsistencyEnabled !== false}
                onChange={(event) => onUpdateReaderSettings({ ageBodyConsistencyEnabled: event.target.checked })}
                className="h-5 w-5 shrink-0 accent-[var(--accent)]"
              />
            </label>
            <div className="rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] p-3 space-y-2 text-xs leading-5 text-[var(--text-secondary)]">
              <p>人物姿势与空间关系约束只会在提示词中补充人物动作、朝向、前后左右位置、接触支撑和明确体型差等规则，不会额外调用模型。</p>
              <p>关闭后，这组规则及对应的角色体型比例资料不再注入提示词；年龄与体型复核开关仍独立生效。</p>
            </div>
            <label className="flex items-center justify-between gap-4 rounded-xl border border-[var(--border-hairline)] p-3">
              <span className="min-w-0">
                <span className="block text-sm font-medium">启用人物姿势与空间关系约束</span>
                <span className="block mt-0.5 text-xs text-[var(--text-muted)]">控制姿势、站位、体型差与连续分镜位置规则</span>
              </span>
              <input
                type="checkbox"
                checked={readerSettings.spatialRelationGuidanceEnabled !== false}
                onChange={(event) => onUpdateReaderSettings({ spatialRelationGuidanceEnabled: event.target.checked })}
                className="h-5 w-5 shrink-0 accent-[var(--accent)]"
              />
            </label>
            <div className="flex justify-end">
              <button type="button" onClick={() => setAgeBodySettingsOpen(false)} className="h-9 px-4 rounded-lg bg-[var(--accent)] text-white text-sm font-medium">完成</button>
            </div>
          </section>
        </div>
      )}

      {/* Floating Bottom Overlay Menu (toggled by single tap) */}
      <footer
        className={`fixed bottom-0 left-0 right-0 z-40 pb-safe bg-[var(--bg-surface)]/95 text-[var(--text-primary)] backdrop-blur-md border-t border-[var(--border-hairline)] transition-all duration-200 ${
          menuVisible ? 'translate-y-0 opacity-100' : 'translate-y-full opacity-0 pointer-events-none'
        }`}
      >
        <div className="max-w-4xl mx-auto px-4 pt-3 pb-2 space-y-2.5">
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => enqueueManualChapterIllustrations(chapter)}
              disabled={!chapter}
              title="补充生成本章插图；已有图片和进行中的任务段落会自动跳过"
              className="h-8 px-3 rounded-lg border border-[var(--border-hairline)] text-xs font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)] disabled:opacity-35"
            >
              <Sparkles className="w-3.5 h-3.5 inline mr-1" />
              本章补充生图
            </button>
            <button
              type="button"
              onClick={() => enqueueManualChapterIllustrations(nextChapter)}
              disabled={!nextChapter}
              title="补充生成下一章插图；已有图片和进行中的任务段落会自动跳过"
              className="h-8 px-3 rounded-lg border border-[var(--border-hairline)] text-xs font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)] disabled:opacity-35"
            >
              <Sparkles className="w-3.5 h-3.5 inline mr-1" />
              下一章补充生图
            </button>
          </div>
          {/* Single-chapter progress slider row */}
          <div className="flex items-center gap-3 text-xs">
            <button
              type="button"
              disabled={chapterIndex <= 0}
              onClick={() => goToChapter(chapterIndex - 1)}
              className="px-2 py-1 rounded hover:bg-[var(--bg-subtle)] disabled:opacity-35 shrink-0"
            >
              上一章
            </button>
            <input
              type="range"
              min={0}
              max={isPaginated ? Math.max(0, totalPages - 1) : 100}
              step={1}
              disabled={isPaginated && totalPages <= 1}
              value={isPaginated ? Math.min(pageIndex, Math.max(0, totalPages - 1)) : scrollProgressPct}
              onChange={(e) => {
                const val = Number(e.target.value);
                if (isPaginated) {
                  setPageIndex(Math.max(0, Math.min(Math.max(0, totalPages - 1), val)));
                } else {
                  setScrollProgressPct(val);
                  const container = scrollContainerRef.current;
                  if (container) {
                    const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight);
                    container.scrollTop = (maxScroll * val) / 100;
                    const idx = getFirstVisibleParagraphInScroll();
                    scheduleProgressSave(chapterIndex, idx);
                  }
                }
              }}
              className="flex-1 accent-[var(--accent)] disabled:opacity-40"
              aria-label="本章阅读进度"
            />
            <span className="tabular-nums text-[var(--text-muted)] shrink-0 min-w-[3.2rem] text-center">
              {isPaginated ? `${Math.min(pageIndex + 1, Math.max(1, totalPages))}/${Math.max(1, totalPages)}` : `${scrollProgressPct}%`}
            </span>
            <button
              type="button"
              disabled={chapterIndex >= chapters.length - 1}
              onClick={() => goToChapter(chapterIndex + 1)}
              className="px-2 py-1 rounded hover:bg-[var(--bg-subtle)] disabled:opacity-35 shrink-0"
            >
              下一章
            </button>
          </div>

          {/* 4-action reader menu row */}
          <div className="grid grid-cols-4 h-12 items-center">
            <button
              type="button"
              onClick={() => setDrawer(drawer === 'toc' ? 'none' : 'toc')}
              className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 transition-colors ${
                drawer === 'toc' ? 'text-[var(--accent)]' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <List className="w-[18px] h-[18px]" />
              <span className="text-[11px] font-medium">目录</span>
            </button>

            <button
              type="button"
              onClick={() => openParagraphPanel()}
              className="min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-[var(--accent)] hover:opacity-80 transition-opacity"
            >
              <Sparkles className="w-[18px] h-[18px]" />
              <span className="text-[11px] font-medium">生图</span>
            </button>

            <button
              type="button"
              onClick={() => setDrawer(drawer === 'settings' ? 'none' : 'settings')}
              className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 transition-colors ${
                drawer === 'settings' ? 'text-[var(--accent)]' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <SlidersHorizontal className="w-[18px] h-[18px]" />
              <span className="text-[11px] font-medium">设置</span>
            </button>

            <button
              type="button"
              onClick={() => setDrawer(drawer === 'gallery' ? 'none' : 'gallery')}
              className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 transition-colors ${
                drawer === 'gallery' ? 'text-[var(--accent)]' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <ImageIcon className="w-[18px] h-[18px]" />
              <span className="text-[11px] font-medium tabular-nums">图库 ({bookIllustrations.length})</span>
            </button>
          </div>
        </div>
      </footer>

      {/* Drawer overlay for TOC / Reading Settings / In-Reader Book Gallery / API Logs */}
      {drawer !== 'none' && (
        <div
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-end lg:items-center lg:justify-end"
          onClick={() => setDrawer('none')}
        >
          <div
            className="animate-sheet-up w-full lg:w-[400px] lg:h-full max-h-[82vh] lg:max-h-full rounded-t-3xl lg:rounded-none bg-[var(--bg-surface)] text-[var(--text-primary)] border-t lg:border-t-0 lg:border-l border-[var(--border-hairline)] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="lg:hidden w-10 h-1 bg-[var(--text-muted)]/30 rounded-full mx-auto mt-3 shrink-0" />
            <div className="flex items-center justify-between gap-2 px-5 pt-3 pb-3 border-b border-[var(--border-hairline)] shrink-0">
              <div className="min-w-0 flex items-center gap-2">
                <h2 className="text-base font-semibold truncate">
                  {drawer === 'toc'
                    ? '章节目录'
                    : drawer === 'logs'
                      ? '接口日志（生图 & OpenAI）'
                      : drawer === 'gallery'
                        ? '本书图库'
                        : '阅读设置'}
                </h2>
                {drawer === 'gallery' && (
                  <span className="text-xs text-[var(--text-muted)] tabular-nums shrink-0">
                    共 {bookIllustrations.length} 张
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {drawer === 'gallery' && (
                  <button
                    type="button"
                    onClick={() => onOpenBookGallery(book.id)}
                    className="h-8 px-2.5 rounded-lg border border-[var(--border-hairline)] text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] whitespace-nowrap"
                  >
                    管理 / 导出
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setDrawer('none')}
                  aria-label="关闭"
                  className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg hover:bg-[var(--bg-subtle)]"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {drawer === 'toc' ? (
              <div className="flex-1 overflow-y-auto divide-y divide-[var(--border-hairline)] pb-safe">
                {chapters.map((ch) => {
                  const isCurrent = ch.index === chapterIndex;
                  const count = imageCountByChapter.get(ch.id) || 0;
                  return (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => goToChapter(ch.index)}
                      className={`w-full px-5 py-3.5 text-left flex items-center justify-between gap-3 transition-colors ${
                        isCurrent
                          ? 'bg-[var(--accent-soft)] text-[var(--accent)] font-medium'
                          : 'hover:bg-[var(--bg-subtle)]'
                      }`}
                    >
                      <span className="text-sm truncate">
                        {applyConversion(ch.title, book.conversionMode)}
                      </span>
                      {count > 0 && (
                        <span className="text-xs text-[var(--text-muted)] tabular-nums shrink-0">
                          {count} 图
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            ) : drawer === 'gallery' ? (
              <div className="flex-1 overflow-y-auto p-4 space-y-6 pb-safe">
                {/* Top section: Current chapter illustrations */}
                <section className="space-y-2.5">
                  <div className="flex items-center justify-between pb-2 border-b border-[var(--border-hairline)]">
                    <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                      当前章图片
                    </h3>
                    <span className="text-xs text-[var(--text-muted)] tabular-nums">
                      {currentChapterIllustrations.length} 张
                    </span>
                  </div>
                  {currentChapterIllustrations.length === 0 ? (
                    <p className="text-xs text-[var(--text-muted)] py-3">
                      本章暂无插画，双击正文或点击底部「生图」即可生成
                    </p>
                  ) : (
                    <div className="grid grid-cols-2 gap-3">
                      {currentChapterIllustrations.map((ill) => {
                        const charNames = resolveIllCharIds(ill)
                          .map((id) => charMap.get(id)?.name)
                          .filter(Boolean)
                          .join(' / ');
                        return (
                          <div key={`cur-${ill.id}`} className="group flex flex-col">
                            <button
                              type="button"
                              onClick={() => onOpenLightbox(ill)}
                              className="relative aspect-[3/4] w-full rounded-xl overflow-hidden bg-[var(--bg-subtle)] border border-[var(--border-hairline)]"
                            >
                              <img
                                src={ill.imageDataUrl}
                                alt={ill.recipe.rawSelection.slice(0, 32) || '当前章插画'}
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                              />
                            </button>
                            <div className="flex items-center justify-between gap-1.5 mt-1.5 text-[11px] text-[var(--text-secondary)]">
                              <span className="truncate">
                                P{ill.paragraphIndex + 1}
                                {ill.recipe.storyboardFrameLabel ? ` · ${ill.recipe.storyboardFrameLabel}` : ''}
                                {ill.recipe.storyboardFrameIndex !== undefined ? ` · 分镜 ${ill.recipe.storyboardFrameIndex + 1}/${ill.recipe.storyboardFrameCount ?? 1}` : ''}
                                {charNames ? ` · ${charNames}` : ''}
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  setDrawer('none');
                                  goToChapter(ill.chapterIndex, ill.paragraphIndex);
                                }}
                                className="text-[var(--accent)] hover:underline shrink-0"
                              >
                                定位
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>

                {/* Bottom section: Entire book illustrations grouped by character */}
                <section className="space-y-4">
                  <div className="flex items-center justify-between pb-2 border-b border-[var(--border-hairline)]">
                    <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                      本书全部图片（按角色分类）
                    </h3>
                    <span className="text-xs text-[var(--text-muted)] tabular-nums">
                      {bookGalleryByCharacter.length} 组
                    </span>
                  </div>

                  {bookIllustrations.length === 0 ? (
                    <p className="text-xs text-[var(--text-muted)] py-6 text-center">
                      这本书还没有生成过插画
                    </p>
                  ) : (
                    <div className="space-y-5">
                      {bookGalleryByCharacter.map((group) => (
                        <div key={group.key} className="space-y-2.5">
                          <div className="flex items-center justify-between">
                            <span
                              className={`text-xs font-semibold ${
                                group.isUnassigned ? 'text-[var(--text-secondary)]' : 'text-[var(--accent)]'
                              }`}
                            >
                              {group.name}
                            </span>
                            <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
                              {group.items.length} 张
                            </span>
                          </div>
                          <div className="grid grid-cols-2 gap-3">
                            {group.items.map((ill) => (
                              <div key={`${group.key}-${ill.id}`} className="group flex flex-col">
                                <button
                                  type="button"
                                  onClick={() => onOpenLightbox(ill)}
                                  className="relative aspect-[3/4] w-full rounded-xl overflow-hidden bg-[var(--bg-subtle)] border border-[var(--border-hairline)]"
                                >
                                  <img
                                    src={ill.imageDataUrl}
                                    alt={ill.recipe.rawSelection.slice(0, 32) || '插画'}
                                    referrerPolicy="no-referrer"
                                    className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                                  />
                                </button>
                                <div className="flex items-center justify-between gap-1.5 mt-1.5 text-[11px] text-[var(--text-muted)]">
                                  <span className="truncate">
                                    第 {ill.chapterIndex + 1} 章 · P{ill.paragraphIndex + 1}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setDrawer('none');
                                      goToChapter(ill.chapterIndex, ill.paragraphIndex);
                                    }}
                                    className="text-[var(--accent)] hover:underline shrink-0"
                                  >
                                    定位
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </div>
            ) : drawer === 'logs' ? (
              <div className="flex-1 overflow-y-auto p-4 pb-safe">
                <ApiLogsPanel compact />
              </div>
            ) : (
              <div className="flex-1 overflow-y-auto p-5 space-y-6 pb-safe">
                {/* Page Turn Mode */}
                <div>
                  <span className="text-xs text-[var(--text-muted)] block mb-2">翻页样式</span>
                  <div className="grid grid-cols-3 gap-2">
                    {PAGE_TURN_MODES.map((m) => {
                      const active = readerSettings.pageTurnMode === m.id;
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => onUpdateReaderSettings({ pageTurnMode: m.id })}
                          className={`py-2.5 px-2 rounded-lg border text-center transition-colors ${
                            active
                              ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                              : 'border-[var(--border-hairline)] text-[var(--text-secondary)]'
                          }`}
                        >
                          <div className="text-xs font-medium">{m.label}</div>
                          <div className="text-[10px] opacity-70 mt-0.5">{m.desc}</div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3">
                  <div><span className="text-xs font-medium text-[var(--text-primary)]">正文插画显示尺寸</span><p className="text-[11px] text-[var(--text-muted)] mt-1">只调整正文里的预览大小，不改变原图；点击图片仍可查看大图。</p></div>
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs"><span className="text-[var(--text-secondary)]">显示宽度</span><span className="tabular-nums text-[var(--text-muted)]">{readerSettings.inlineIllustrationWidth ?? 100}%</span></div>
                    <input type="range" min={30} max={100} step={5} value={readerSettings.inlineIllustrationWidth ?? 100} onChange={(e) => onUpdateReaderSettings({ inlineIllustrationWidth: Number(e.target.value) })} className="w-full accent-[var(--accent)]" aria-label="正文插画显示宽度" />
                    <div className="flex justify-between text-[10px] text-[var(--text-muted)]"><span>30%</span><span>100%</span></div>
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs"><span className="text-[var(--text-secondary)]">最大显示高度</span><span className="tabular-nums text-[var(--text-muted)]">{readerSettings.inlineIllustrationMaxHeight ? `${readerSettings.inlineIllustrationMaxHeight}vh` : '跟随原设置'}</span></div>
                    <input type="range" min={30} max={100} step={5} value={readerSettings.inlineIllustrationMaxHeight ?? 100} onChange={(e) => onUpdateReaderSettings({ inlineIllustrationMaxHeight: Number(e.target.value) })} className="w-full accent-[var(--accent)]" aria-label="正文插画最大显示高度" />
                    <div className="flex justify-between text-[10px] text-[var(--text-muted)]"><span>30vh</span><span>100vh</span></div>
                    <button type="button" onClick={() => onUpdateReaderSettings({ inlineIllustrationWidth: undefined, inlineIllustrationMaxHeight: undefined })} className="text-[11px] text-[var(--accent)] hover:underline">恢复原始显示尺寸</button>
                  </div>
                </div>

                {/* Background Theme Colors */}
                <div>
                  <span className="text-xs text-[var(--text-muted)] block mb-2">背景颜色</span>
                  <div className="grid grid-cols-3 gap-2">
                    {READER_THEMES.map((t) => {
                      const active = readerSettings.theme === t.id;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => {
                            onUpdateReaderSettings({
                              theme: t.id,
                              uiDark: t.isDark,
                            });
                          }}
                          className={`h-11 rounded-lg border text-xs font-medium flex items-center justify-center gap-1.5 transition-colors ${
                            active
                              ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                              : 'border-[var(--border-hairline)] text-[var(--text-secondary)]'
                          }`}
                        >
                          <span
                            className="w-3.5 h-3.5 rounded-full border border-black/15 shrink-0"
                            style={{ backgroundColor: t.swatch }}
                          />
                          <span>{t.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Custom Background Photo */}
                <div className="space-y-3 pt-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs text-[var(--text-muted)]">自定义背景图片</span>
                    <div className="flex items-center gap-1.5">
                      <input
                        ref={bgFileInputRef}
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => void handleUploadBgImage(e.target.files?.[0] || null)}
                      />
                      <button
                        type="button"
                        disabled={uploadingBg}
                        onClick={() => bgFileInputRef.current?.click()}
                        className="min-h-[34px] px-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs font-medium flex items-center gap-1.5 hover:bg-[var(--bg-subtle)] disabled:opacity-50"
                      >
                        {uploadingBg ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Upload className="w-3.5 h-3.5" />
                        )}
                        <span>{readerSettings.bgImageDataUrl ? '更换图片' : '上传图片'}</span>
                      </button>
                      {readerSettings.bgImageDataUrl && (
                        <button
                          type="button"
                          onClick={() => onUpdateReaderSettings({ bgImageDataUrl: '' })}
                          className="min-h-[34px] px-2.5 rounded-lg border border-[var(--border-hairline)] text-xs text-[var(--danger)] hover:bg-[var(--bg-subtle)]"
                        >
                          清除
                        </button>
                      )}
                    </div>
                  </div>

                  {readerSettings.bgImageDataUrl && (
                    <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3 space-y-3">
                      <div className="flex items-center gap-3">
                        <img
                          src={readerSettings.bgImageDataUrl}
                          alt="背景预览"
                          className="w-12 h-16 rounded-lg object-cover border border-[var(--border-hairline)] shrink-0"
                        />
                        <div className="flex-1 min-w-0 space-y-1.5">
                          <div className="flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
                            <span>遮罩浓度（提升清晰度）</span>
                            <span className="tabular-nums">
                              {Math.round((readerSettings.bgImageOpacity ?? 0.72) * 100)}%
                            </span>
                          </div>
                          <input
                            type="range"
                            min={12}
                            max={94}
                            step={2}
                            value={Math.round((readerSettings.bgImageOpacity ?? 0.72) * 100)}
                            onChange={(e) =>
                              onUpdateReaderSettings({
                                bgImageOpacity: Number(e.target.value) / 100,
                              })
                            }
                            className="w-full accent-[var(--accent)]"
                            aria-label="背景遮罩浓度"
                          />
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] text-[var(--text-muted)]">文字颜色</span>
                        <div className="grid grid-cols-3 gap-1.5">
                          {(
                            [
                              { id: 'auto', label: '跟随主题' },
                              { id: 'dark', label: '深色字' },
                              { id: 'light', label: '浅色字' },
                            ] as const
                          ).map((opt) => {
                            const active = (readerSettings.bgImageTextTone || 'auto') === opt.id;
                            return (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={() => onUpdateReaderSettings({ bgImageTextTone: opt.id })}
                                className={`min-h-[30px] px-2.5 rounded-md border text-[11px] transition-colors ${
                                  active
                                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)] font-medium'
                                    : 'border-[var(--border-hairline)] text-[var(--text-secondary)]'
                                }`}
                              >
                                {opt.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* Font Family */}
                <div>
                  <span className="text-xs text-[var(--text-muted)] block mb-2">正文字体</span>
                  <div className="grid grid-cols-3 gap-2">
                    {FONT_FAMILIES.map((f) => {
                      const active = readerSettings.fontFamily === f.id;
                      return (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => onUpdateReaderSettings({ fontFamily: f.id })}
                          className={`h-10 rounded-lg border text-xs transition-colors ${f.className} ${
                            active
                              ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)] font-medium'
                              : 'border-[var(--border-hairline)] text-[var(--text-secondary)]'
                          }`}
                        >
                          {f.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Mistap-proof typography steppers with direct numeric input */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-xs text-[var(--text-muted)]">字号</span>
                    <NumericStepper
                      label="字号"
                      value={readerSettings.fontSize}
                      min={14}
                      max={32}
                      step={1}
                      unit="px"
                      onChange={(next) => onUpdateReaderSettings({ fontSize: next })}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-xs text-[var(--text-muted)]">行距</span>
                    <NumericStepper
                      label="行距"
                      value={readerSettings.lineHeight}
                      min={1.3}
                      max={2.6}
                      step={0.05}
                      decimals={2}
                      onChange={(next) => onUpdateReaderSettings({ lineHeight: next })}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-xs text-[var(--text-muted)]">段间距</span>
                    <NumericStepper
                      label="段间距"
                      value={readerSettings.paragraphGap}
                      min={4}
                      max={48}
                      step={2}
                      unit="px"
                      onChange={(next) => onUpdateReaderSettings({ paragraphGap: next })}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-xs text-[var(--text-muted)]">页边距</span>
                    <NumericStepper
                      label="页边距"
                      value={contentHorizontalPad}
                      min={10}
                      max={56}
                      step={2}
                      unit="px"
                      onChange={(next) => onUpdateReaderSettings({ horizontalPadding: next })}
                    />
                  </div>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    可点“− / +”微调，或直接点击中间数字输入修改
                  </p>
                </div>

                <div className="rounded-xl border border-[var(--border-hairline)] overflow-hidden">
                  <div className="flex items-center gap-2 px-3 py-3">
                    <button type="button" onClick={() => setChapterMemoryPanelOpen((open) => !open)} className="flex-1 min-w-0 flex items-center justify-between text-left">
                      <span className="text-sm font-medium">章节记忆</span>
                      <span className="text-xs text-[var(--text-muted)]">{chapterMemoryPanelOpen ? '收起' : '展开'} · {chapterMemories.length}/{chapters.length} 章有记录</span>
                    </button>
                    <input
                      type="checkbox"
                      aria-label="启用章节记忆"
                      checked={readerSettings.chapterMemoryEnabled === true}
                      onChange={(e) => onUpdateReaderSettings({ chapterMemoryEnabled: e.target.checked })}
                      className="w-5 h-5 shrink-0 accent-[var(--accent)]"
                    />
                  </div>
                  {chapterMemoryPanelOpen && (
                    <div className="border-t border-[var(--border-hairline)] p-3 space-y-3">
                      <p className="text-[11px] text-[var(--text-muted)]">仅在执行每章生图时，从已选中的正文片段和角色卡本地整理记忆；不额外调用 AI。关闭每章生图则不会新建记忆。</p>
                      <div className="space-y-1.5">
                        <div className="text-xs font-semibold">本书章节（{chapters.length}）</div>
                        <div className="max-h-64 overflow-y-auto space-y-1">
                          {chapters.map((chapter) => {
                            const memory = chapterMemories.find((item) => item.chapterId === chapter.id);
                            const active = selectedChapterMemoryId === chapter.id;
                            return (
                              <button key={chapter.id} type="button" onClick={() => { setSelectedChapterMemoryId(active ? null : chapter.id); setEditingMemoryId(null); }} className={`w-full rounded-lg px-2.5 py-2 flex items-center justify-between gap-2 text-left ${active ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'bg-[var(--bg-canvas)]/70'}`}>
                                <span className="min-w-0 truncate text-xs">{chapter.index + 1}. {chapter.title}</span>
                                <span className="shrink-0 text-[10px] text-[var(--text-muted)]">{memory ? `${memory.characters.length} 人物 · ${memory.visualMoments.length} 片段` : '暂无记忆'}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                      {selectedChapterMemoryId && (() => {
                        const memory = chapterMemories.find((item) => item.chapterId === selectedChapterMemoryId);
                        const chapter = chapters.find((item) => item.id === selectedChapterMemoryId);
                        if (!chapter) return null;
                        if (!memory) return <div className="rounded-lg bg-[var(--bg-canvas)] p-3 text-xs text-[var(--text-muted)]">第 {chapter.index + 1} 章「{chapter.title}」暂无章节记忆。执行本章生图后，会从实际选段和匹配角色卡生成记忆。</div>;
                        return (
                          <div className="rounded-lg bg-[var(--bg-canvas)]/70 p-3 space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-semibold truncate">{memory.chapterIndex + 1}. {memory.chapterTitle}</span>
                              <span className="text-[10px] text-[var(--text-muted)]">{memory.characters.length} 人物 · {memory.visualMoments.length} 片段</span>
                            </div>
                            {editingMemoryId === memory.chapterId ? (
                              <div className="space-y-2">
                                <label className="block text-[11px] text-[var(--text-muted)]">章节摘要</label>
                                <textarea value={editingMemorySummary} onChange={(event) => setEditingMemorySummary(event.target.value)} rows={3} className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-panel)] p-2 text-xs" />
                                <label className="block text-[11px] text-[var(--text-muted)]">人物（每行：姓名｜本章状态｜本章关系）</label>
                                <textarea value={editingMemoryCharacters} onChange={(event) => setEditingMemoryCharacters(event.target.value)} rows={4} placeholder="艾希莉｜女仆｜与尤利相识｜platinum blonde hair, long hair, green eyes" className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-panel)] p-2 text-xs" />
                                <label className="block text-[11px] text-[var(--text-muted)]">场景（每行：地点｜描述｜氛围）</label>
                                <textarea value={editingMemoryScenes} onChange={(event) => setEditingMemoryScenes(event.target.value)} rows={3} placeholder="教室｜靠窗座位与课桌｜安静" className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-panel)] p-2 text-xs" />
                                <label className="block text-[11px] text-[var(--text-muted)]">视觉片段（每行：段落序号｜画面摘要｜理由｜场景标识）</label>
                                <textarea value={editingMemoryVisualMoments} onChange={(event) => setEditingMemoryVisualMoments(event.target.value)} rows={4} placeholder="12｜少女回头露出惊讶神情｜表情清晰｜classroom-window" className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-panel)] p-2 text-xs" />
                                <p className="text-[10px] text-[var(--text-muted)]">段落序号从 0 开始；无效序号或空摘要会自动跳过。每类最多保存 40 条。</p>
                              </div>
                            ) : (
                              <div className="space-y-3">
                                <div><div className="text-[11px] font-semibold mb-1">章节摘要</div><p className="text-xs text-[var(--text-secondary)] whitespace-pre-wrap">{memory.summary || '暂无摘要'}</p></div>
                                <div>
                                  <div className="text-[11px] font-semibold mb-1">人物与角色卡外貌</div>
                                  {memory.characters.length ? memory.characters.map((person) => (
                                    <div key={person.name} className="rounded-md bg-[var(--bg-panel)] p-2 mb-1">
                                      <div className="text-xs font-medium">{person.name}{person.state ? ` · ${person.state}` : ''}</div>
                                      {(() => { const card = characters.find((item) => item.name === person.name || item.aliases.includes(person.name)); const description = card?.appearanceDescriptionZh || person.appearanceDescriptionZh; const tags = card?.appearanceTags || person.appearanceTags; return <>{description ? <p className="text-[11px] text-[var(--text-secondary)] mt-1">{description}</p> : null}{tags ? <p className="text-[11px] text-[var(--text-secondary)] mt-1">{tags}</p> : <p className="text-[11px] text-[var(--text-muted)] mt-1">尚未关联角色卡外貌；可在角色卡中补充。</p>}{card?.visualTextDetails ? <p className="text-[11px] text-[var(--text-secondary)] mt-1">固定视觉特征：{card.visualTextDetails}</p> : null}{card?.outfits?.length ? <p className="text-[11px] text-[var(--text-secondary)] mt-1">服装档案：{card.outfits.map((outfit) => outfit.name).join("、")}</p> : null}</>; })()}
                                      {person.relationship ? <p className="text-[10px] text-[var(--text-muted)] mt-1">关系：{person.relationship}</p> : null}
                                    </div>
                                  )) : <p className="text-xs text-[var(--text-muted)]">暂无匹配角色。请检查本章生图选段是否关联角色卡。</p>}
                                </div>
                                <div><div className="text-[11px] font-semibold mb-1">场景</div><p className="text-xs whitespace-pre-wrap text-[var(--text-secondary)]">{memory.scenes.map((item) => [item.location, item.description, item.mood].filter(Boolean).join('｜')).join('\n') || '暂无场景记录'}</p></div>
                                <div><div className="text-[11px] font-semibold mb-1">视觉片段</div><p className="text-xs whitespace-pre-wrap text-[var(--text-secondary)]">{memory.visualMoments.map((item) => `${item.paragraphIndex}｜${item.summary}`).join('\n') || '暂无视觉片段'}</p></div>
                              </div>
                            )}
                            <div className="flex flex-wrap gap-2">
                              {editingMemoryId === memory.chapterId ? (
                                <>
                                  <button type="button" onClick={() => void handleSaveMemorySummary(memory)} className="text-xs px-2.5 py-1.5 rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]">保存记忆</button>
                                  <button type="button" onClick={() => { setEditingMemoryId(null); setEditingMemorySummary(''); setEditingMemoryCharacters(''); setEditingMemoryScenes(''); setEditingMemoryVisualMoments(''); }} className="text-xs px-2.5 py-1.5 rounded-lg border border-[var(--border-hairline)]">取消</button>
                                </>
                              ) : (
                                <button type="button" onClick={() => {
                                  setEditingMemoryId(memory.chapterId);
                                  setEditingMemorySummary(memory.summary);
                                  setEditingMemoryCharacters(memory.characters.map((item) => [item.name, item.state || '', item.relationship || ''].join('｜')).join('\n'));
                                  setEditingMemoryScenes(memory.scenes.map((item) => [item.location, item.description || '', item.mood || ''].join('｜')).join('\n'));
                                  setEditingMemoryVisualMoments(memory.visualMoments.map((item) => [item.paragraphIndex, item.summary, item.reason || '', item.sceneKey || ''].join('｜')).join('\n'));
                                }} className="text-xs px-2.5 py-1.5 rounded-lg border border-[var(--border-hairline)]">编辑记忆</button>
                              )}
                              <button type="button" onClick={() => void handleDeleteChapterMemory(memory.chapterId)} className="text-xs px-2.5 py-1.5 rounded-lg border border-red-500/30 text-red-500">删除记忆</button>
                            </div>
                          </div>
                        );
                      })()}
                    </div>
                  )}
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-medium block">自动选段策略</label>
                  <select
                    value={readerSettings.autoGenSelectionMode || 'visual'}
                    onChange={(event) => onUpdateReaderSettings({ autoGenSelectionMode: event.target.value as 'visual' | 'ai' | 'hybrid' })}
                    className="w-full h-10 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-sm"
                  >
                    <option value="visual">视觉词库评分（原有模式）</option>
                    <option value="ai">章节记忆优先选段</option>
                    <option value="hybrid">混合模式（词库预筛 + 章节记忆排序）</option>
                  </select>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    记忆与混合模式使用每章生图时整理的视觉记忆；尚无记忆时自动回退视觉词库，不额外调用 AI。
                  </p>
                </div>

                {/* Auto-illustration settings */}
                <div className="pt-4 border-t border-[var(--border-hairline)] space-y-3.5">
                  <label className="flex items-center justify-between min-h-[44px] cursor-pointer">
                    <div>
                      <span className="text-sm font-medium block">开启自动生图</span>
                      <span className="text-[11px] text-[var(--text-muted)]">
                        可同时开启按章节与按翻页触发
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      checked={readerSettings.autoGenEnabled}
                      onChange={(e) => onUpdateReaderSettings({ autoGenEnabled: e.target.checked })}
                      className="w-5 h-5 accent-[var(--accent)]"
                    />
                  </label>

                  {readerSettings.autoGenEnabled && (
                    <div className="space-y-3.5 pl-3 border-l-2 border-[var(--accent)]/35">
                      <div className="space-y-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)]/70 p-2.5">
                        <span className="text-xs font-medium block">自动选段偏好</span>
                        <div className="grid grid-cols-3 gap-2">
                          <button type="button" onClick={() => onUpdateReaderSettings({ autoGenAudience: 'male' })} className={`rounded-lg border px-2 py-2 text-xs ${(readerSettings.autoGenAudience || 'neutral') === 'male' ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]' : 'border-[var(--border-hairline)] text-[var(--text-secondary)]'}`}>偏向女性</button>
                          <button type="button" onClick={() => onUpdateReaderSettings({ autoGenAudience: 'female' })} className={`rounded-lg border px-2 py-2 text-xs ${readerSettings.autoGenAudience === 'female' ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]' : 'border-[var(--border-hairline)] text-[var(--text-secondary)]'}`}>偏向男性</button>
                          <button type="button" onClick={() => onUpdateReaderSettings({ autoGenAudience: 'neutral' })} className={`rounded-lg border px-2 py-2 text-xs ${(readerSettings.autoGenAudience || 'neutral') === 'neutral' ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]' : 'border-[var(--border-hairline)] text-[var(--text-secondary)]'}`}>中性</button>

                        </div>
                        <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">偏向只影响候选画面的优先顺序，不会过滤或改变角色性别；中性不按性别加权。最终外貌和服装始终以正文、角色卡及当前服装记忆为准。</p>
                      </div>
                      <label className="flex items-start justify-between gap-3 p-2.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)]/70 cursor-pointer">
                        <div className="min-w-0">
                          <span className="text-xs font-medium block">使用 AI 提取提示词</span>
                          <span className="text-[11px] text-[var(--text-muted)] leading-relaxed block mt-0.5">
                            先由本地规则从人称附近挑出达标片段，再交由当前提示词模型（云端或本地）提炼英文提示词；关闭则直接用原文生成
                          </span>
                        </div>
                        <input
                          type="checkbox"
                          checked={Boolean(readerSettings.autoGenUseAiPrompt)}
                          onChange={(e) =>
                            onUpdateReaderSettings({ autoGenUseAiPrompt: e.target.checked })
                          }
                          className="w-4 h-4 mt-0.5 shrink-0 accent-[var(--accent)]"
                        />
                      </label>

                      <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed p-2.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)]/70">
                        {readerSettings.autoGenUseAiPrompt
                          ? '筛选阶段仅用本地规则（达标即停、不再多拼邻段），命中片段后只让当前提示词模型提取该段提示词；未配置或失败时自动兜底直发原文。'
                          : '全部使用本地规则筛选女性人物画面（不调用 AI、零等待、达标即停），命中后按角色卡外貌与画风前后缀直发原文，找不到则跳过。'}
                      </p>

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <label className="flex items-center gap-2 text-xs cursor-pointer min-h-[40px]">
                            <input
                              type="checkbox"
                              checked={readerSettings.autoGenChapter}
                              onChange={(e) =>
                                onUpdateReaderSettings({ autoGenChapter: e.target.checked })
                              }
                              className="w-4 h-4 accent-[var(--accent)]"
                            />
                            <span>每章自动生成</span>
                          </label>
                          <NumericStepper
                            label="每章张数"
                            value={readerSettings.autoGenChapterCount}
                            min={1}
                            max={6}
                            step={1}
                            unit="张"
                            compact
                            disabled={!readerSettings.autoGenChapter}
                            onChange={(next) => onUpdateReaderSettings({ autoGenChapterCount: next })}
                          />
                        </div>
                        <p className="text-[11px] text-[var(--text-muted)]">
                          可选 1–6 张，自动按区间均匀分布于搜索范围内
                        </p>
                        <div className="flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <span className="text-xs font-medium block">最小插图间距</span>
                            <span className="text-[11px] text-[var(--text-muted)]">按正文段落计算；0 表示不限制</span>
                          </div>
                          <NumericStepper
                            label="最小间距"
                            value={readerSettings.autoGenMinImageGap ?? 0}
                            min={0}
                            max={200}
                            step={1}
                            unit="段"
                            compact
                            onChange={(next) => onUpdateReaderSettings({ autoGenMinImageGap: next })}
                          />
                        </div>
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <span className="text-xs font-medium block">每章最大搜索字数</span>
                          <span className="text-[11px] text-[var(--text-muted)]">长章节只扫描开头范围，避免整章反复分析</span>
                        </div>
                        <NumericStepper
                          label="最大搜索字数"
                          value={readerSettings.autoGenMaxSearchChars ?? 12000}
                          min={1000}
                          max={100000}
                          step={1000}
                          unit="字"
                          compact
                          onChange={(next) => onUpdateReaderSettings({ autoGenMaxSearchChars: next })}
                        />
                      </div>
                      </div>

                      <div className="space-y-2.5 p-2.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)]/70">
                        <div className="flex items-center justify-between gap-2">
                          <label className="flex items-center gap-2 text-xs font-medium cursor-pointer min-h-[38px]">
                            <input
                              type="checkbox"
                              checked={readerSettings.autoGenPageIntervalEnabled}
                              onChange={(e) =>
                                onUpdateReaderSettings({
                                  autoGenPageIntervalEnabled: e.target.checked,
                                })
                              }
                              className="w-4 h-4 accent-[var(--accent)]"
                            />
                            <span>每翻页自动生成</span>
                          </label>
                          <NumericStepper
                            label="翻页间隔"
                            value={readerSettings.autoGenPageInterval}
                            min={1}
                            max={20}
                            step={1}
                            unit="页"
                            compact
                            disabled={!readerSettings.autoGenPageIntervalEnabled}
                            onChange={(next) =>
                              onUpdateReaderSettings({ autoGenPageInterval: next })
                            }
                          />
                        </div>
                        <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--border-hairline)]">
                          <div className="min-w-0">
                            <span
                              className={`text-xs font-medium block ${
                                readerSettings.autoGenPageIntervalEnabled
                                  ? 'text-[var(--text-primary)]'
                                  : 'text-[var(--text-muted)]'
                              }`}
                            >
                              提前多少页生成
                            </span>
                            <span className="text-[11px] text-[var(--text-muted)]">
                              1–12 页，生图慢时可调大
                            </span>
                          </div>
                          <NumericStepper
                            label="提前页数"
                            value={readerSettings.autoGenPageLead ?? 2}
                            min={1}
                            max={12}
                            step={1}
                            unit="页"
                            compact
                            disabled={!readerSettings.autoGenPageIntervalEnabled}
                            onChange={(next) =>
                              onUpdateReaderSettings({ autoGenPageLead: next })
                            }
                          />
                        </div>
                        <p className="text-[11px] text-[var(--text-muted)]">
                          在“左右平移”模式下，仅累计向前推进的新页（往回翻再重翻、或在最后一页继续点击都不计数），满间隔页数后从前方目标页预生成
                        </p>
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <span className="text-xs font-medium block">翻页单张搜索字数</span>
                          <span className="text-[11px] text-[var(--text-muted)]">每次翻页只选一段，限制当前翻页窗口的正文范围</span>
                        </div>
                        <NumericStepper
                          label="翻页搜索字数"
                          value={readerSettings.autoGenPageMaxSearchChars ?? 2200}
                          min={1000}
                          max={20000}
                          step={500}
                          unit="字"
                          compact
                          onChange={(next) => onUpdateReaderSettings({ autoGenPageMaxSearchChars: next })}
                        />
                      </div>
                      </div>

                      <label className="block">
                        <span className="text-xs text-[var(--text-muted)] block mb-1">
                          附加画面引导词（可选，拼入直发提示词）
                        </span>
                        <input
                          type="text"
                          value={readerSettings.autoGenCustomFocus}
                          onChange={(e) =>
                            onUpdateReaderSettings({ autoGenCustomFocus: e.target.value })
                          }
                          placeholder="例如：傍晚逆光，半身特写，轻小说封面感"
                          className="w-full h-10 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs focus:outline-none focus:border-[var(--accent)]"
                        />
                      </label>
                    </div>
                  )}
                </div>

                <label className="flex items-center justify-between min-h-[44px] cursor-pointer">
                  <span className="text-sm">默认收起正文插画（点击按钮展开）</span>
                  <input
                    type="checkbox"
                    checked={readerSettings.collapseImages}
                    onChange={(e) => onUpdateReaderSettings({ collapseImages: e.target.checked })}
                    className="w-5 h-5 accent-[var(--accent)]"
                  />
                </label>

                <div className="pt-4 border-t border-[var(--border-hairline)] space-y-4">
                  <label className="block">
                    <span className="text-xs text-[var(--text-muted)] block mb-1.5">
                      本书繁简转换（仅影响显示与提炼，不改动原文）
                    </span>
                    <select
                      value={book.conversionMode}
                      onChange={(e) =>
                        onUpdateBook({ conversionMode: e.target.value as ConversionMode })
                      }
                      className="w-full h-11 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm"
                    >
                      {(Object.keys(CONVERSION_LABELS) as ConversionMode[]).map((mode) => (
                        <option key={mode} value={mode}>
                          {CONVERSION_LABELS[mode]}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block">
                    <span className="text-xs text-[var(--text-muted)] block mb-1.5">
                      本书默认画风方案
                    </span>
                    <select
                      value={book.defaultSchemeId || ''}
                      onChange={(e) => onUpdateBook({ defaultSchemeId: e.target.value || undefined })}
                      className="w-full h-11 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm"
                    >
                      <option value="">跟随全局默认</option>
                      {schemes.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block">
                    <span className="text-xs text-[var(--text-muted)] block mb-1.5">
                      本书默认 LLM 预设
                    </span>
                    <select
                      value={book.defaultPresetId || ''}
                      onChange={(e) => onUpdateBook({ defaultPresetId: e.target.value || undefined })}
                      className="w-full h-11 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm"
                    >
                      <option value="">跟随全局默认</option>
                      {presets.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Modal Whole-Page Drag-Selection Sheet (default = entire visible page, no separate box below) */}
      {selectedParagraph !== null && selectionUnits.length > 0 && (() => {
        const rangeMin = Math.min(selStart, selEnd);
        const rangeMax = Math.max(selStart, selEnd);
        const selectedUnits = selectionUnits.slice(rangeMin, rangeMax + 1);
        const chosenText = (() => {
          const chunks: string[] = [];
          let lastPara = -1;
          for (const unit of selectedUnits) {
            if (lastPara !== -1 && unit.paragraphIndex !== lastPara) {
              chunks.push('\n');
            }
            chunks.push(unit.text);
            lastPara = unit.paragraphIndex;
          }
          return chunks.join('').trim();
        })();
        const currentSet = new Set<number>(selectionCurrentPageIndices);
        const anchorParaIdx = selectedUnits.some((u) => u.paragraphIndex === selectedParagraph)
          ? selectedParagraph
          : selectedUnits.find((u) => currentSet.has(u.paragraphIndex))?.paragraphIndex ??
            selectedUnits[0]?.paragraphIndex ??
            selectedParagraph;

        const trimmedFreeSel = freeSelText.trim();
        const usingFreeSel = trimmedFreeSel.length > 0;
        const effectiveText = usingFreeSel ? trimmedFreeSel : chosenText;
        const clearFreeSel = () => {
          setFreeSelText('');
          try {
            window.getSelection()?.removeAllRanges();
          } catch {
            // ignore
          }
        };

        const closeSelectionModal = () => {
          selDragRef.current = null;
          clearFreeSel();
          setSelectedParagraph(null);
          setSelectionUnits([]);
          setSelectionCurrentPageIndices([]);
        };

        const updateRangeAtPoint = (clientX: number, clientY: number) => {
          const role = selDragRef.current;
          if (!role) return;
          const el = document.elementFromPoint(clientX, clientY);
          const unitEl = el instanceof Element ? el.closest('[data-sel-unit]') : null;
          if (!unitEl) return;
          const rawIdx = Number((unitEl as HTMLElement).dataset.selUnit);
          if (!Number.isFinite(rawIdx)) return;
          const clamped = clampNumber(rawIdx, 0, selectionUnits.length - 1);
          if (role === 'start') {
            setSelStart(clamped);
          } else {
            setSelEnd(clamped);
          }
        };

        const startHandleDrag = (role: 'start' | 'end', e: React.TouchEvent | React.MouseEvent) => {
          e.stopPropagation();
          selDragRef.current = role;
          if ('touches' in e) return;
          e.preventDefault();
          const onMove = (ev: MouseEvent) => updateRangeAtPoint(ev.clientX, ev.clientY);
          const onUp = () => {
            selDragRef.current = null;
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
          };
          window.addEventListener('mousemove', onMove);
          window.addEventListener('mouseup', onUp);
        };

        const handleUnitTap = (uIdx: number) => {
          if (Date.now() - selModalOpenedAtRef.current < 450) return;
          const activeSel = window.getSelection()?.toString().trim() || '';
          if (activeSel.length > 0) return;
          if (uIdx < rangeMin) {
            setSelStart(uIdx);
            setSelEnd(rangeMax);
          } else if (uIdx > rangeMax) {
            setSelStart(rangeMin);
            setSelEnd(uIdx);
          } else if (rangeMin === rangeMax) {
            return;
          } else {
            // Adjust closer endpoint so single tap smoothly narrows selection
            if (uIdx - rangeMin <= rangeMax - uIdx) {
              setSelStart(uIdx);
              setSelEnd(rangeMax);
            } else {
              setSelStart(rangeMin);
              setSelEnd(uIdx);
            }
          }
        };

        return (
          <div
            className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
            onClick={() => {
              if (Date.now() - selModalOpenedAtRef.current < 450) return;
              closeSelectionModal();
            }}
          >
            <div
              className="animate-sheet-up w-full sm:max-w-xl max-h-[92vh] rounded-t-3xl sm:rounded-2xl bg-[var(--bg-surface)] text-[var(--text-primary)] border border-[var(--border-hairline)] flex flex-col overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="sm:hidden w-10 h-1 bg-[var(--text-muted)]/30 rounded-full mx-auto mt-2.5 shrink-0" />
              <div className="flex items-center justify-between px-5 pt-2.5 pb-2.5 border-b border-[var(--border-hairline)] shrink-0">
                <div className="min-w-0">
                  <h2 className="text-base font-semibold leading-tight">选取正文</h2>
                  <p className="text-[11px] text-[var(--text-muted)] mt-0.5 truncate">
                    {usingFreeSel
                      ? `已自由划选 ${effectiveText.length} 字 · 将按划选原文精准生成`
                      : `已选 ${effectiveText.length} 字 · 可直接鼠标/长按自由划选任意文字`}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={closeSelectionModal}
                  aria-label="关闭选区弹窗"
                  className="min-w-[40px] min-h-[40px] rounded-lg flex items-center justify-center hover:bg-[var(--bg-subtle)] shrink-0"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="px-5 pt-2.5 pb-2 flex items-center justify-between gap-2 border-b border-[var(--border-hairline)]/60 shrink-0">
                <span className="text-[11px] text-[var(--text-muted)]">
                  {usingFreeSel ? '按自由划选生效' : '默认当前段落 · 点击句子、拖动起止标或自由划选可调整'}
                </span>
                {usingFreeSel && (
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={clearFreeSel}
                    className="min-h-[30px] px-2.5 rounded-lg border border-[var(--accent)] bg-[var(--accent-soft)] text-xs font-medium text-[var(--accent)] shrink-0"
                  >
                    清除划选
                  </button>
                )}
              </div>

              {/* Clean whole-page reading surface with native free selection + optional handles */}
              <div
                ref={selContentRef}
                className="flex-1 overflow-y-auto px-5 py-4 bg-[var(--reader-bg)] text-[var(--reader-text)] font-serif-editorial text-[14px] leading-[1.8] select-text"
                onTouchMove={(e) => {
                  if (!selDragRef.current) return;
                  const t = e.touches[0];
                  if (t) updateRangeAtPoint(t.clientX, t.clientY);
                }}
                onTouchEnd={() => {
                  selDragRef.current = null;
                }}
                onTouchCancel={() => {
                  selDragRef.current = null;
                }}
              >
                <div className="space-y-3">
                  {(() => {
                    const groups: Array<{ paragraphIndex: number; items: Array<{ unit: SelectionUnit; uIdx: number }> }> = [];
                    selectionUnits.forEach((unit, uIdx) => {
                      const last = groups[groups.length - 1];
                      if (!last || last.paragraphIndex !== unit.paragraphIndex) {
                        groups.push({ paragraphIndex: unit.paragraphIndex, items: [{ unit, uIdx }] });
                      } else {
                        last.items.push({ unit, uIdx });
                      }
                    });
                    return groups.map((group) => (
                      <p key={group.paragraphIndex} className="leading-[1.85] break-words">
                        {group.items.map(({ unit, uIdx }) => {
                          const isInRange = uIdx >= rangeMin && uIdx <= rangeMax;
                          const isStart = uIdx === rangeMin;
                          const isEnd = uIdx === rangeMax;
                          return (
                            <span key={uIdx} data-sel-unit={uIdx} className="inline">
                              {isStart && (
                                <span
                                  data-sel-handle="start"
                                  onTouchStart={(e) => startHandleDrag('start', e)}
                                  onMouseDown={(e) => startHandleDrag('start', e)}
                                  className="inline-flex items-center align-middle mr-1 px-1.5 py-0.5 rounded-full bg-[var(--accent)] text-white text-[10px] font-sans font-semibold leading-none select-none touch-none cursor-grab active:cursor-grabbing shadow-xs"
                                >
                                  起
                                </span>
                              )}
                              <span
                                data-sel-unit={uIdx}
                                onClick={() => handleUnitTap(uIdx)}
                                className={`rounded px-0.5 transition-colors cursor-pointer ${
                                  isInRange
                                    ? 'bg-[var(--accent-soft)] text-[var(--reader-text)]'
                                    : 'opacity-40 hover:opacity-70'
                                }`}
                              >
                                {unit.text}
                              </span>
                              {isEnd && (
                                <span
                                  data-sel-handle="end"
                                  onTouchStart={(e) => startHandleDrag('end', e)}
                                  onMouseDown={(e) => startHandleDrag('end', e)}
                                  className="inline-flex items-center align-middle ml-1 px-1.5 py-0.5 rounded-full bg-[var(--accent)] text-white text-[10px] font-sans font-semibold leading-none select-none touch-none cursor-grab active:cursor-grabbing shadow-xs"
                                >
                                  止
                                </span>
                              )}
                            </span>
                          );
                        })}
                      </p>
                    ));
                  })()}
                </div>
              </div>

              {/* Persistent personal preference box */}
              <div className="px-4 pt-3 pb-2 border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] shrink-0 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="manual-gen-preference"
                    className="text-[11px] font-medium text-[var(--text-secondary)]"
                  >
                    个人喜好（自动记住，下次沿用）
                  </label>
                  {(readerSettings.manualGenPreference || '').trim().length > 0 && (
                    <button
                      type="button"
                      onClick={() => onUpdateReaderSettings({ manualGenPreference: '' })}
                      className="text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    >
                      清空
                    </button>
                  )}
                </div>
                <textarea
                  id="manual-gen-preference"
                  rows={2}
                  value={readerSettings.manualGenPreference || ''}
                  onChange={(e) =>
                    onUpdateReaderSettings({ manualGenPreference: e.target.value })
                  }
                  placeholder="例如：偏爱近景特写、清冷光影、不要路人、突出眼神和服饰细节..."
                  className="w-full px-3 py-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-primary)] text-xs leading-relaxed resize-none focus:outline-none focus:border-[var(--accent)]"
                />
              </div>

              <div className="px-4 pb-4 pt-2 pb-safe bg-[var(--bg-surface)] flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={!effectiveText}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    const pref = (readerSettings.manualGenPreference || '').trim();
                    const pickedText = effectiveText;
                    const matchedCharacters = matchCharactersInText(pickedText, characters, book.id);
                    const matchedCharacterIds = matchedCharacters.map((character) => character.id);
                    const outfitContext = readerSettings.chapterMemoryEnabled
                      ? renderOutfitTimelineAt(chapterMemories.find((item) => item.chapterId === chapter.id), anchorParaIdx, matchedCharacters, chapterMemories, { bookId: book.id, chapterIndex: chapter.index, chapterTitle: chapter.title })
                      : '';
                    closeSelectionModal();
                    void persistChapterIllustrationMemory(chapter, [{ paragraphIndex: anchorParaIdx, rawSelection: pickedText, characterIds: matchedCharacterIds }], 'manual-selection');
                    onEnqueueFromSelection(chapter, anchorParaIdx, pickedText, [pref, outfitContext].filter(Boolean).join('\n\n') || undefined);
                    showAutoToast(usingFreeSel ? '已按划选文字转入后台生成' : '已转入后台自动生成');
                  }}
                  className="flex-1 min-w-[140px] h-11 px-4 rounded-xl bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-sm font-medium flex items-center justify-center gap-1.5 transition-colors disabled:opacity-40"
                >
                  <Sparkles className="w-4 h-4" />
                  <span>{usingFreeSel ? '按划选生成' : '生成配图'}</span>
                </button>
                
                <button
                  type="button"
                  disabled={!effectiveText}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => void handleCopyParagraph(anchorParaIdx, effectiveText)}
                  className="h-11 px-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-primary)] text-xs font-medium flex items-center gap-1.5 hover:bg-[var(--bg-subtle)] transition-colors disabled:opacity-40"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>{copiedIdx === anchorParaIdx ? '已复制' : '复制'}</span>
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Fullscreen preview for original EPUB images */}
      {previewAsset && (
        <div
          className="fixed inset-0 z-50 bg-black/90 flex items-center justify-center p-4"
          onClick={() => setPreviewAsset(null)}
        >
          <button
            type="button"
            onClick={() => setPreviewAsset(null)}
            aria-label="关闭大图预览"
            className="absolute top-4 right-4 min-w-[44px] min-h-[44px] rounded-full bg-white/15 text-white flex items-center justify-center"
          >
            <X className="w-5 h-5" />
          </button>
          <img
            src={previewAsset.src}
            alt={previewAsset.alt}
            onClick={(e) => e.stopPropagation()}
            className="max-w-full max-h-[90vh] object-contain rounded"
          />
        </div>
      )}
    </div>
  );
}
