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
  Replace,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import { ApiLogsPanel } from './ApiLogsPanel';
import { CONVERSION_LABELS, transformNovelText } from '../lib/textEngine';
import type {
  Book,
  BookAsset,
  Chapter,
  ConversionMode,
  Illustration,
  ImageScheme,
  PageTurnMode,
  PromptPreset,
  QueueTask,
  ReaderFontFamily,
  ReaderSettings,
  ReaderTheme,
  ReplaceRule,
} from '../types';

interface ReaderViewProps {
  book: Book | null;
  chapters: Chapter[];
  bookAssets: BookAsset[];
  illustrations: Illustration[];
  replaceRules: ReplaceRule[];
  readerSettings: ReaderSettings;
  schemes: ImageScheme[];
  presets: PromptPreset[];
  queueTasks: QueueTask[];
  focusParagraphIndex: number | null;
  onFocusHandled: () => void;
  onUpdateProgress: (chapterIndex: number, paragraphIndex: number) => void;
  onUpdateBook: (patch: Partial<Book>) => void;
  onUpdateReaderSettings: (patch: Partial<ReaderSettings>) => void;
  onOpenParagraphSheet: (chapter: Chapter, paragraphIndex: number) => void;
  onOpenLightbox: (ill: Illustration) => void;
  onDeleteIllustration: (id: string) => void;
  onQuickAddReplaceRule: (pattern: string, bookId: string) => void;
  onOpenBookGallery: (bookId: string) => void;
  onRetryTask: (taskId: string) => void;
  onGoToShelf: () => void;
}

const READER_THEMES: Array<{ id: ReaderTheme; label: string; swatch: string }> = [
  { id: 'paper', label: '纸白', swatch: '#faf9f6' },
  { id: 'parchment', label: '护眼', swatch: '#f3ecdc' },
  { id: 'sage', label: '青瓷', swatch: '#eaf0e8' },
  { id: 'night', label: '夜间', swatch: '#111214' },
];

const PAGE_TURN_MODES: Array<{ id: PageTurnMode; label: string; desc: string }> = [
  { id: 'scroll', label: '上下滚动', desc: '连续长页' },
  { id: 'slide', label: '左右平移', desc: '平滑翻页' },
  { id: 'cover', label: '仿真覆盖', desc: '书页切换' },
];

const FONT_FAMILIES: Array<{ id: ReaderFontFamily; label: string; className: string }> = [
  { id: 'serif', label: '宋体 / 衬线', className: 'font-serif-editorial' },
  { id: 'sans', label: '黑体 / 无衬线', className: 'font-reader-sans' },
  { id: 'kai', label: '楷体', className: 'font-reader-kai' },
];

const PAGE_GAP = 40;

function isInteractiveTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(target.closest('button, a, input, select, textarea, [data-no-reader-tap]'));
}

export function ReaderView({
  book,
  chapters,
  bookAssets,
  illustrations,
  replaceRules,
  readerSettings,
  schemes,
  presets,
  queueTasks,
  focusParagraphIndex,
  onFocusHandled,
  onUpdateProgress,
  onUpdateBook,
  onUpdateReaderSettings,
  onOpenParagraphSheet,
  onOpenLightbox,
  onDeleteIllustration,
  onQuickAddReplaceRule,
  onOpenBookGallery,
  onRetryTask,
  onGoToShelf,
}: ReaderViewProps) {
  const [menuVisible, setMenuVisible] = useState(false);
  const [selectedParagraph, setSelectedParagraph] = useState<number | null>(null);
  const [drawer, setDrawer] = useState<'none' | 'toc' | 'settings' | 'logs'>('none');
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);
  const [paraCollapseOverrides, setParaCollapseOverrides] = useState<Record<string, boolean>>({});
  const [confirmDeleteIllId, setConfirmDeleteIllId] = useState<string | null>(null);
  const [previewAsset, setPreviewAsset] = useState<{ src: string; alt: string } | null>(null);
  const [highlightedParagraph, setHighlightedParagraph] = useState<number | null>(null);
  const [returnBookmark, setReturnBookmark] = useState<{
    chapterIndex: number;
    paragraphIndex: number;
    label: string;
  } | null>(null);

  // Pagination state (used in 'slide' and 'cover' modes)
  const [pageIndex, setPageIndex] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [pageSize, setPageSize] = useState<{ width: number; height: number }>({ width: 0, height: 0 });
  const [dragOffsetX, setDragOffsetX] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [coverAnimClass, setCoverAnimClass] = useState('');
  const pendingLastPageRef = useRef(false);
  const pendingFocusParaRef = useRef<{ idx: number; highlight: boolean } | null>(null);
  const restoredKeyRef = useRef<string | null>(null);
  const restoringRef = useRef(false);
  const saveTimerRef = useRef<number | null>(null);
  const onUpdateProgressRef = useRef(onUpdateProgress);
  onUpdateProgressRef.current = onUpdateProgress;

  const viewportRef = useRef<HTMLDivElement>(null);
  const columnsRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const paragraphRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const singleTapTimerRef = useRef<number | null>(null);
  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null);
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
  const highlightTimerRef = useRef<number | null>(null);

  const isPaginated = readerSettings.pageTurnMode === 'slide' || readerSettings.pageTurnMode === 'cover';
  const fontClassName =
    FONT_FAMILIES.find((f) => f.id === readerSettings.fontFamily)?.className || 'font-serif-editorial';

  const chapterIndex = book
    ? Math.min(Math.max(0, book.progress.chapterIndex), Math.max(0, chapters.length - 1))
    : 0;
  const chapter = chapters[chapterIndex];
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

  const chapterImagesByPara = useMemo(() => {
    const map = new Map<number, Illustration[]>();
    if (!chapter) return map;
    for (const ill of bookIllustrations) {
      if (ill.chapterId !== chapter.id) continue;
      const list = map.get(ill.paragraphIndex) || [];
      list.push(ill);
      map.set(ill.paragraphIndex, list);
    }
    map.forEach((list) => list.sort((a, b) => a.createdAt - b.createdAt));
    return map;
  }, [bookIllustrations, chapter]);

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
      flushProgressSave();
    };
  }, [flushProgressSave]);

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

  const getFirstVisibleParagraphInPage = useCallback(
    (targetPage: number): number => {
      if (targetPage <= 0 || pageSize.width <= 0) return 0;
      const stride = pageSize.width + PAGE_GAP;
      const pageStartX = targetPage * stride - 24;
      let bestIdx = Number.POSITIVE_INFINITY;
      let lastBeforeIdx = 0;
      paragraphRefs.current.forEach((el, idx) => {
        if (el.offsetLeft >= pageStartX) {
          if (idx < bestIdx) bestIdx = idx;
        } else if (idx > lastBeforeIdx) {
          lastBeforeIdx = idx;
        }
      });
      return Number.isFinite(bestIdx) ? bestIdx : lastBeforeIdx;
    },
    [pageSize.width]
  );

  const handleScrollProgress = useCallback(() => {
    if (isPaginated || restoringRef.current) return;
    const idx = getFirstVisibleParagraphInScroll();
    scheduleProgressSave(chapterIndex, idx);
  }, [isPaginated, chapterIndex, getFirstVisibleParagraphInScroll, scheduleProgressSave]);

  // Reset per-chapter state on chapter change
  useEffect(() => {
    setSelectedParagraph(null);
    setConfirmDeleteIllId(null);
    setParaCollapseOverrides({});
    setCoverAnimClass('');
  }, [book?.id, chapter?.id]);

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
        setPageSize({
          width: Math.floor(rect.width),
          height: Math.floor(rect.height),
        });
      }
    };
    update();

    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [isPaginated, chapter?.id]);

  // Compute totalPages whenever layout, typography, or images change
  const recomputePages = useCallback(() => {
    if (!isPaginated || pageSize.width <= 0) return;
    const colEl = columnsRef.current;
    if (!colEl) return;
    const stride = pageSize.width + PAGE_GAP;
    const rawCount = Math.ceil((colEl.scrollWidth + 2) / stride);
    const nextTotal = Math.max(1, rawCount);
    setTotalPages(nextTotal);

    if (pendingLastPageRef.current) {
      pendingLastPageRef.current = false;
      const lastPage = nextTotal - 1;
      setPageIndex(lastPage);
      restoringRef.current = false;
      const lastPara = getFirstVisibleParagraphInPage(lastPage);
      scheduleProgressSave(chapterIndex, lastPara);
      return;
    }

    if (pendingFocusParaRef.current !== null) {
      const { idx: targetPara, highlight } = pendingFocusParaRef.current;
      pendingFocusParaRef.current = null;
      const paraNode = paragraphRefs.current.get(targetPara);
      if (paraNode && viewportRef.current) {
        const offset = paraNode.offsetLeft;
        const targetPage = Math.min(nextTotal - 1, Math.max(0, Math.floor(offset / stride)));
        setPageIndex(targetPage);
        latestProgressRef.current = { chapterIndex, paragraphIndex: targetPara };
        if (highlight) triggerHighlight(targetPara);
      }
      window.setTimeout(() => {
        restoringRef.current = false;
      }, 150);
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

  // Save current paragraph whenever pageIndex changes in paginated mode
  useEffect(() => {
    if (!isPaginated || restoringRef.current || pageSize.width <= 0) return;
    const visiblePara = getFirstVisibleParagraphInPage(pageIndex);
    scheduleProgressSave(chapterIndex, visiblePara);
  }, [isPaginated, pageIndex, pageSize.width, chapterIndex, getFirstVisibleParagraphInPage, scheduleProgressSave]);

  useLayoutEffect(() => {
    if (!isPaginated) return;
    const raf = window.requestAnimationFrame(() => {
      recomputePages();
      // Second pass catches late font/layout settling
      window.setTimeout(recomputePages, 120);
    });
    return () => window.cancelAnimationFrame(raf);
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
    selectedParagraph,
    paraCollapseOverrides,
    bookIllustrations.length,
    recomputePages,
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
    (nextIdx: number, targetPara = 0, goToEnd = false) => {
      if (nextIdx < 0 || nextIdx >= chapters.length) return;
      clearSaveTimer();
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
    [chapters.length, isPaginated]
  );

  const flipPage = useCallback(
    (delta: -1 | 1) => {
      if (!isPaginated) return;
      setMenuVisible(false);
      setSelectedParagraph(null);
      if (delta === 1) {
        if (pageIndex < totalPages - 1) {
          if (readerSettings.pageTurnMode === 'cover') {
            setCoverAnimClass('');
            window.requestAnimationFrame(() => setCoverAnimClass('animate-page-cover-next'));
          }
          setPageIndex((p) => Math.min(totalPages - 1, p + 1));
        } else if (chapterIndex < chapters.length - 1) {
          goToChapter(chapterIndex + 1, 0, false);
        }
      } else {
        if (pageIndex > 0) {
          if (readerSettings.pageTurnMode === 'cover') {
            setCoverAnimClass('');
            window.requestAnimationFrame(() => setCoverAnimClass('animate-page-cover-prev'));
          }
          setPageIndex((p) => Math.max(0, p - 1));
        } else if (chapterIndex > 0) {
          goToChapter(chapterIndex - 1, 0, true);
        }
      }
    },
    [isPaginated, pageIndex, totalPages, chapterIndex, chapters.length, goToChapter, readerSettings.pageTurnMode]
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

  const displayTitle = transformNovelText(
    chapter.title,
    replaceRules,
    book.conversionMode,
    book.id,
    false
  );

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
    if (e.touches.length !== 1 || isInteractiveTarget(e.target)) {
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
      state.lastDx = dx;
      const atStart = chapterIndex === 0 && pageIndex === 0 && dx > 0;
      const atEnd = chapterIndex >= chapters.length - 1 && pageIndex >= totalPages - 1 && dx < 0;
      const damped = atStart || atEnd ? dx * 0.25 : dx;
      setDragOffsetX(damped);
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

    resetTouchDrag();

    if (isInteractiveTarget(e.target)) return;

    const selText = window.getSelection()?.toString().trim() || '';
    if (selText.length > 0) return;

    if (isPaginated && wasHorizontalDrag) {
      const velocity = Math.abs(dx) / dt; // px/ms
      const threshold = Math.min(72, Math.max(36, window.innerWidth * 0.12));
      if (Math.abs(dx) >= threshold || (Math.abs(dx) >= 24 && velocity > 0.35)) {
        flipPage(dx < 0 ? 1 : -1);
      }
      return;
    }

    // Ignore drags (e.g. scrolling in scroll mode)
    if (Math.hypot(dx, dy) > 10) return;

    // Mobile double-tap opens paragraph action bar cleanly (NO long-press)
    const now = Date.now();
    const prev = lastTapRef.current;
    if (prev && now - prev.time < 280 && Math.hypot(touch.clientX - prev.x, touch.clientY - prev.y) < 32) {
      clearSingleTapTimer();
      lastTapRef.current = null;
      if (paraIdx !== null) {
        setMenuVisible(false);
        setSelectedParagraph((cur) => (cur === paraIdx ? null : paraIdx));
        onUpdateProgress(chapterIndex, paraIdx);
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
    setMenuVisible(false);
    setSelectedParagraph((cur) => (cur === idx ? null : idx));
    onUpdateProgress(chapterIndex, idx);
  };

  const activeJobsCount = queueTasks.filter((t) => t.status === 'queued' || t.status === 'running').length;
  const pageStride = pageSize.width + PAGE_GAP;
  const contentHorizontalPad = Math.max(12, Math.min(48, readerSettings.horizontalPadding || 22));

  const renderChapterContent = () => (
    <>
      <header className="mb-7 break-inside-avoid">
        <h1 className="font-serif-editorial text-2xl sm:text-3xl font-semibold leading-snug text-balance">
          {displayTitle}
        </h1>
        <p className="text-[11px] opacity-45 mt-2">
          {isPaginated
            ? '左右滑动或点两侧翻页 · 单击呼出菜单 · 双击段落操作'
            : '单击呼出菜单（可切换翻页样式） · 双击段落操作'}
        </p>
      </header>

      <div
        className={fontClassName}
        style={{
          fontSize: `${readerSettings.fontSize}px`,
          lineHeight: readerSettings.lineHeight,
        }}
      >
        {chapter.paragraphs.map((rawPara, idx) => {
          const block = chapter.blocks?.[idx];
          const text = transformNovelText(
            rawPara,
            replaceRules,
            book.conversionMode,
            book.id,
            false
          );
          const isSelected = selectedParagraph === idx;
          const isHighlighted = highlightedParagraph === idx;
          const paraImages = chapterImagesByPara.get(idx) || [];
          const paraTasks = chapterTasksByPara.get(idx) || [];
          const epubImages = (block?.images || [])
            .map((img) => {
              const asset = assetMap.get(img.assetId);
              return asset ? { ...img, dataUrl: asset.dataUrl } : null;
            })
            .filter((item): item is { assetId: string; alt?: string; dataUrl: string } => Boolean(item));

          const foldKey = `${chapter.id}:${idx}`;
          const isParaCollapsed =
            foldKey in paraCollapseOverrides
              ? paraCollapseOverrides[foldKey]
              : readerSettings.collapseImages;
          const toggleParaFold = () =>
            setParaCollapseOverrides((prev) => ({ ...prev, [foldKey]: !isParaCollapsed }));

          return (
            <div
              key={idx}
              data-para-index={idx}
              ref={(el) => {
                if (el) paragraphRefs.current.set(idx, el);
                else paragraphRefs.current.delete(idx);
              }}
              style={{ marginBottom: `${readerSettings.paragraphGap}px` }}
              className="break-inside-avoid"
            >
              {/* Text paragraph (supports rich EPUB inline hyperlinks safely via React nodes) */}
              {text.length > 0 && (
                <div
                  onDoubleClick={(e) => handleParagraphDoubleClick(idx, e)}
                  className={`-mx-2 px-2 py-1 rounded-lg transition-colors select-text ${
                    isSelected
                      ? 'bg-[var(--accent-soft)]'
                      : isHighlighted
                        ? 'bg-[var(--accent)]/15'
                        : ''
                  }`}
                >
                  <p
                    className={`break-words select-text ${
                      block?.isHeading ? 'font-semibold text-[1.15em] leading-snug mt-2' : ''
                    }`}
                  >
                    {block?.segments && block.segments.length > 0
                      ? block.segments.map((seg, sIdx) => {
                          const segText = transformNovelText(
                            seg.text,
                            replaceRules,
                            book.conversionMode,
                            book.id,
                            false
                          );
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
                      onClick={toggleParaFold}
                      className="min-h-[36px] px-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] text-xs flex items-center gap-1.5"
                    >
                      <ChevronDown className="w-3.5 h-3.5 text-[var(--accent)]" />
                      <span>展开原书插图（{epubImages.length} 张）</span>
                    </button>
                  ) : (
                    <div className="space-y-2">
                      {epubImages.map((img) => (
                        <figure key={img.assetId} className="my-1">
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewAsset({ src: img.dataUrl, alt: img.alt || '原书插图' })
                            }
                            className="block max-w-full mx-auto rounded-lg overflow-hidden border border-[var(--border-hairline)]"
                          >
                            <img
                              src={img.dataUrl}
                              alt={img.alt || '原书插图'}
                              loading="lazy"
                              onLoad={isPaginated ? recomputePages : undefined}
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

              {/* Inline action bar for double-clicked / double-tapped paragraph */}
              {isSelected && text.length > 0 && (
                <div className="mt-1.5 flex flex-wrap items-center gap-2" data-no-reader-tap>
                  <button
                    type="button"
                    onClick={() => onOpenParagraphSheet(chapter, idx)}
                    className="min-h-[38px] px-4 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-xs font-medium flex items-center gap-1.5 transition-colors"
                  >
                    <ImageIcon className="w-3.5 h-3.5" />
                    <span>生成配图</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onQuickAddReplaceRule(text, book.id)}
                    className="min-h-[38px] px-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] text-xs font-medium flex items-center gap-1.5 hover:bg-[var(--bg-subtle)] transition-colors"
                  >
                    <Replace className="w-3.5 h-3.5" />
                    <span>加入替换净化</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const selText = window.getSelection()?.toString().trim();
                      void handleCopyParagraph(idx, selText || text);
                    }}
                    className="min-h-[38px] px-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] text-xs font-medium flex items-center gap-1.5 hover:bg-[var(--bg-subtle)] transition-colors"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>{copiedIdx === idx ? '已复制' : '复制'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedParagraph(null)}
                    aria-label="收起操作栏"
                    className="min-w-[38px] min-h-[38px] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] flex items-center justify-center hover:bg-[var(--bg-subtle)] transition-colors"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}

              {/* Pending / running / failed queue indicators */}
              {paraTasks.length > 0 && (
                <div className="mt-2 space-y-1.5" data-no-reader-tap>
                  {paraTasks.map((task) => (
                    <div
                      key={task.id}
                      className="flex items-center justify-between gap-3 px-3 py-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] text-xs"
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        {(task.status === 'running' || task.status === 'queued') && (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent)] shrink-0" />
                        )}
                        <span className="truncate">
                          {task.status === 'queued'
                            ? `排队等待中 · ${task.endpointName}`
                            : task.status === 'running'
                              ? `正在生图 · ${task.endpointName}`
                              : `生图失败：${task.error || '未知错误'}`}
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
              {paraImages.length > 0 && (
                <div className="mt-3 space-y-2" data-no-reader-tap>
                  {isParaCollapsed ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={toggleParaFold}
                        className="min-h-[36px] px-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] text-xs flex items-center gap-1.5 hover:bg-[var(--bg-subtle)]"
                      >
                        <ChevronDown className="w-3.5 h-3.5 text-[var(--accent)]" />
                        <span>展开本段插画（{paraImages.length} 张）</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenLightbox(paraImages[paraImages.length - 1])}
                        className="min-h-[36px] px-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] text-xs hover:text-[var(--text-primary)]"
                      >
                        查看大图
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="flex items-center gap-2 text-xs">
                        <button
                          type="button"
                          onClick={toggleParaFold}
                          className="min-h-[28px] px-2.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center gap-1"
                        >
                          <ChevronUp className="w-3.5 h-3.5" />
                          <span>收起插画（{paraImages.length}）</span>
                        </button>
                      </div>
                      <div className="flex gap-3 overflow-x-auto pb-1 snap-x snap-mandatory">
                        {paraImages.map((ill) => (
                          <div
                            key={ill.id}
                            className={`snap-start shrink-0 rounded-xl overflow-hidden border border-[var(--border-hairline)] bg-[var(--bg-surface)] ${
                              paraImages.length === 1
                                ? 'w-full max-w-[420px]'
                                : 'w-[76%] sm:w-[260px]'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => onOpenLightbox(ill)}
                              className="w-full block"
                            >
                              <img
                                src={ill.imageDataUrl}
                                alt={ill.recipe.rawSelection.slice(0, 40) || '插画'}
                                referrerPolicy="no-referrer"
                                onLoad={isPaginated ? recomputePages : undefined}
                                className="w-full h-auto max-h-[48vh] object-cover block"
                              />
                            </button>
                            <div className="px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)] border-t border-[var(--border-hairline)]">
                              <span className="truncate font-mono-tabular">
                                {ill.recipe.width}×{ill.recipe.height} · seed {ill.recipe.seed}
                              </span>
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
                                    确认删除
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
                        ))}
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>
          );
        })}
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

  return (
    <div
      data-reader-theme={readerSettings.theme}
      className="fixed inset-0 z-20 bg-[var(--reader-bg)] text-[var(--reader-text)] transition-colors flex flex-col overflow-hidden"
    >
      {/* Reading Canvas */}
      {isPaginated ? (
        <div
          className="relative flex-1 overflow-hidden select-text pt-safe pb-safe touch-pan-y overscroll-x-none"
          style={{
            paddingLeft: `${contentHorizontalPad}px`,
            paddingRight: `${contentHorizontalPad}px`,
          }}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          onTouchCancel={resetTouchDrag}
          onMouseDown={handleMouseDown}
          onMouseUp={handleMouseUp}
        >
          <div className="h-full w-full max-w-[920px] mx-auto pt-8 pb-10 flex flex-col">
            <div ref={viewportRef} className="relative flex-1 overflow-hidden">
              <div
                ref={columnsRef}
                className={`h-full will-change-transform ${
                  !isDragging && readerSettings.pageTurnMode === 'cover' ? coverAnimClass : ''
                }`}
                style={
                  pageSize.width > 0 && pageSize.height > 0
                    ? {
                        columnWidth: `${pageSize.width}px`,
                        columnGap: `${PAGE_GAP}px`,
                        columnFill: 'auto',
                        height: `${pageSize.height}px`,
                        transform: `translate3d(${-pageIndex * pageStride + dragOffsetX}px, 0, 0)`,
                        transition: isDragging
                          ? 'none'
                          : readerSettings.pageTurnMode === 'slide'
                            ? 'transform 260ms cubic-bezier(0.22, 1, 0.36, 1)'
                            : dragOffsetX === 0
                              ? 'transform 180ms cubic-bezier(0.22, 1, 0.36, 1)'
                              : 'none',
                      }
                    : undefined
                }
              >
                {renderChapterContent()}
              </div>
            </div>
          </div>

          {/* Subtle minimal bottom status when menu is hidden */}
          <div className="pointer-events-none fixed bottom-2.5 left-0 right-0 flex items-center justify-between px-5 text-[11px] opacity-40 pb-safe">
            <span className="truncate max-w-[60%]">{displayTitle}</span>
            <span className="tabular-nums shrink-0">
              {pageIndex + 1}/{totalPages} · {chapterIndex + 1}/{chapters.length}章
            </span>
          </div>
        </div>
      ) : (
        <div
          ref={scrollContainerRef}
          className="flex-1 overflow-y-auto pt-safe pb-safe"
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
              className={`min-h-[40px] px-2 rounded-lg text-xs hover:bg-[var(--bg-subtle)] flex items-center gap-1 whitespace-nowrap ${
                drawer === 'logs' ? 'text-[var(--accent)]' : 'text-[var(--text-secondary)]'
              }`}
            >
              <FileText className="w-4 h-4" />
              <span className="hidden sm:inline">日志</span>
            </button>
          </div>
        </div>
      </header>

      {/* Floating Bottom Overlay Menu (toggled by single tap) */}
      <footer
        className={`fixed bottom-0 left-0 right-0 z-40 pb-safe bg-[var(--bg-surface)]/95 text-[var(--text-primary)] backdrop-blur-md border-t border-[var(--border-hairline)] transition-all duration-200 ${
          menuVisible ? 'translate-y-0 opacity-100' : 'translate-y-full opacity-0 pointer-events-none'
        }`}
      >
        <div className="max-w-4xl mx-auto px-4 pt-3 pb-2 space-y-2.5">
          {/* Chapter slider row */}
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
              max={Math.max(0, chapters.length - 1)}
              step={1}
              value={chapterIndex}
              onChange={(e) => goToChapter(Number(e.target.value))}
              className="flex-1 accent-[var(--accent)]"
              aria-label="切换章节"
            />
            <button
              type="button"
              disabled={chapterIndex >= chapters.length - 1}
              onClick={() => goToChapter(chapterIndex + 1)}
              className="px-2 py-1 rounded hover:bg-[var(--bg-subtle)] disabled:opacity-35 shrink-0"
            >
              下一章
            </button>
          </div>

          {/* 3-action reader menu row */}
          <div className="grid grid-cols-3 h-12 items-center">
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
              onClick={() => setDrawer(drawer === 'settings' ? 'none' : 'settings')}
              className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 transition-colors ${
                drawer === 'settings' ? 'text-[var(--accent)]' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <SlidersHorizontal className="w-[18px] h-[18px]" />
              <span className="text-[11px] font-medium">阅读设置</span>
            </button>

            <button
              type="button"
              onClick={() => onOpenBookGallery(book.id)}
              className="min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
            >
              <ImageIcon className="w-[18px] h-[18px]" />
              <span className="text-[11px] font-medium tabular-nums">图库 ({bookIllustrations.length})</span>
            </button>
          </div>
        </div>
      </footer>

      {/* Drawer overlay for TOC / Reading Settings / API Logs */}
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
            <div className="flex items-center justify-between px-5 pt-3 pb-3 border-b border-[var(--border-hairline)] shrink-0">
              <h2 className="text-base font-semibold">
                {drawer === 'toc' ? '章节目录' : drawer === 'logs' ? '接口日志（生图 & OpenAI）' : '阅读设置'}
              </h2>
              <button
                type="button"
                onClick={() => setDrawer('none')}
                aria-label="关闭"
                className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg hover:bg-[var(--bg-subtle)]"
              >
                <X className="w-5 h-5" />
              </button>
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
                        {transformNovelText(ch.title, replaceRules, book.conversionMode, book.id)}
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

                {/* Background Theme */}
                <div>
                  <span className="text-xs text-[var(--text-muted)] block mb-2">背景与主题</span>
                  <div className="grid grid-cols-4 gap-2">
                    {READER_THEMES.map((t) => {
                      const active = readerSettings.theme === t.id;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => {
                            onUpdateReaderSettings({
                              theme: t.id,
                              uiDark: t.id === 'night',
                            });
                          }}
                          className={`h-11 rounded-lg border text-xs font-medium flex items-center justify-center gap-1.5 transition-colors ${
                            active
                              ? 'border-[var(--accent)] text-[var(--accent)]'
                              : 'border-[var(--border-hairline)] text-[var(--text-secondary)]'
                          }`}
                        >
                          <span
                            className="w-3 h-3 rounded-full border border-black/15"
                            style={{ backgroundColor: t.swatch }}
                          />
                          <span>{t.label}</span>
                        </button>
                      );
                    })}
                  </div>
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

                <label className="block">
                  <div className="flex justify-between text-xs mb-1.5">
                    <span className="text-[var(--text-muted)]">字号</span>
                    <span className="tabular-nums">{readerSettings.fontSize}px</span>
                  </div>
                  <input
                    type="range"
                    min={14}
                    max={26}
                    step={1}
                    value={readerSettings.fontSize}
                    onChange={(e) => onUpdateReaderSettings({ fontSize: Number(e.target.value) })}
                    className="w-full accent-[var(--accent)]"
                  />
                </label>

                <label className="block">
                  <div className="flex justify-between text-xs mb-1.5">
                    <span className="text-[var(--text-muted)]">行距</span>
                    <span className="tabular-nums">{readerSettings.lineHeight.toFixed(2)}</span>
                  </div>
                  <input
                    type="range"
                    min={1.45}
                    max={2.4}
                    step={0.05}
                    value={readerSettings.lineHeight}
                    onChange={(e) => onUpdateReaderSettings({ lineHeight: Number(e.target.value) })}
                    className="w-full accent-[var(--accent)]"
                  />
                </label>

                <label className="block">
                  <div className="flex justify-between text-xs mb-1.5">
                    <span className="text-[var(--text-muted)]">段间距</span>
                    <span className="tabular-nums">{readerSettings.paragraphGap}px</span>
                  </div>
                  <input
                    type="range"
                    min={8}
                    max={36}
                    step={2}
                    value={readerSettings.paragraphGap}
                    onChange={(e) => onUpdateReaderSettings({ paragraphGap: Number(e.target.value) })}
                    className="w-full accent-[var(--accent)]"
                  />
                </label>

                <label className="block">
                  <div className="flex justify-between text-xs mb-1.5">
                    <span className="text-[var(--text-muted)]">页边距</span>
                    <span className="tabular-nums">{contentHorizontalPad}px</span>
                  </div>
                  <input
                    type="range"
                    min={12}
                    max={48}
                    step={2}
                    value={contentHorizontalPad}
                    onChange={(e) => onUpdateReaderSettings({ horizontalPadding: Number(e.target.value) })}
                    className="w-full accent-[var(--accent)]"
                  />
                </label>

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
