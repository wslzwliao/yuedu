import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Image as ImageIcon,
  List,
  Loader2,
  Replace,
  RotateCcw,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { CONVERSION_LABELS, transformNovelText } from '../lib/textEngine';
import type {
  Book,
  Chapter,
  ConversionMode,
  Illustration,
  ImageScheme,
  PromptPreset,
  QueueTask,
  ReaderSettings,
  ReaderTheme,
  ReplaceRule,
} from '../types';

interface ReaderViewProps {
  book: Book | null;
  chapters: Chapter[];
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

export function ReaderView({
  book,
  chapters,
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
  onQuickAddReplaceRule,
  onOpenBookGallery,
  onRetryTask,
  onGoToShelf,
}: ReaderViewProps) {
  const [selectedParagraph, setSelectedParagraph] = useState<number | null>(null);
  const [drawer, setDrawer] = useState<'none' | 'toc' | 'settings'>('none');
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);
  const paragraphRefs = useRef<Map<number, HTMLDivElement>>(new Map());

  const chapterIndex = book
    ? Math.min(Math.max(0, book.progress.chapterIndex), Math.max(0, chapters.length - 1))
    : 0;
  const chapter = chapters[chapterIndex];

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

  useEffect(() => {
    setSelectedParagraph(null);
  }, [book?.id, chapter?.id]);

  useEffect(() => {
    if (focusParagraphIndex === null || !chapter) return;
    const node = paragraphRefs.current.get(focusParagraphIndex);
    if (node) {
      node.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setSelectedParagraph(focusParagraphIndex);
    }
    onFocusHandled();
  }, [focusParagraphIndex, chapter, onFocusHandled]);

  if (!book || !chapter) {
    return (
      <div className="max-w-lg mx-auto px-6 py-24 text-center">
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

  const goToChapter = (nextIdx: number) => {
    if (nextIdx < 0 || nextIdx >= chapters.length) return;
    onUpdateProgress(nextIdx, 0);
    setDrawer('none');
    window.scrollTo({ top: 0, behavior: 'smooth' });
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

  const activeJobsCount = queueTasks.filter((t) => t.status === 'queued' || t.status === 'running').length;

  return (
    <div
      data-reader-theme={readerSettings.theme}
      className="min-h-[calc(100vh-56px)] bg-[var(--reader-bg)] text-[var(--reader-text)] transition-colors"
    >
      {/* Compact reading utility strip (not sticky so mobile sticky cap stays <=15%) */}
      <div className="max-w-[920px] mx-auto px-4 sm:px-6 pt-4 pb-2 flex items-center justify-between gap-2 border-b border-[var(--border-hairline)]">
        <div className="min-w-0">
          <p className="text-xs opacity-65 truncate">
            {book.title} · {chapterIndex + 1}/{chapters.length}
            {book.conversionMode !== 'none' ? ` · ${CONVERSION_LABELS[book.conversionMode]}` : ''}
            {activeJobsCount > 0 ? ` · 队列 ${activeJobsCount}` : ''}
          </p>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => onOpenBookGallery(book.id)}
            className="min-h-[40px] px-2.5 rounded-lg text-xs opacity-80 hover:opacity-100 hover:bg-black/5 dark:hover:bg-white/5 flex items-center gap-1 whitespace-nowrap"
          >
            <ImageIcon className="w-4 h-4" />
            <span className="tabular-nums">{bookIllustrations.length}</span>
          </button>
          <button
            type="button"
            onClick={() => setDrawer(drawer === 'toc' ? 'none' : 'toc')}
            className="min-h-[40px] px-2.5 rounded-lg text-xs opacity-80 hover:opacity-100 hover:bg-black/5 dark:hover:bg-white/5 flex items-center gap-1 whitespace-nowrap"
          >
            <List className="w-4 h-4" />
            <span>目录</span>
          </button>
          <button
            type="button"
            onClick={() => setDrawer(drawer === 'settings' ? 'none' : 'settings')}
            className="min-h-[40px] px-2.5 rounded-lg text-xs opacity-80 hover:opacity-100 hover:bg-black/5 dark:hover:bg-white/5 flex items-center gap-1 whitespace-nowrap"
          >
            <SlidersHorizontal className="w-4 h-4" />
            <span>排版</span>
          </button>
        </div>
      </div>

      {/* Main reading manuscript column */}
      <article
        className="mx-auto px-5 sm:px-8 pt-8 pb-32 lg:pb-20"
        style={{ maxWidth: `${readerSettings.maxWidth}px` }}
      >
        <header className="mb-8">
          <h1 className="font-serif-editorial text-2xl sm:text-3xl font-semibold leading-snug text-balance">
            {displayTitle}
          </h1>
          <p className="text-xs opacity-55 mt-3">
            轻点任意段落可生成配图、改词或加入替换净化规则
          </p>
        </header>

        <div
          className="font-serif-editorial"
          style={{
            fontSize: `${readerSettings.fontSize}px`,
            lineHeight: readerSettings.lineHeight,
          }}
        >
          {chapter.paragraphs.map((rawPara, idx) => {
            const text = transformNovelText(
              rawPara,
              replaceRules,
              book.conversionMode,
              book.id,
              false
            );
            const isSelected = selectedParagraph === idx;
            const paraImages = chapterImagesByPara.get(idx) || [];
            const paraTasks = chapterTasksByPara.get(idx) || [];

            return (
              <div
                key={idx}
                ref={(el) => {
                  if (el) paragraphRefs.current.set(idx, el);
                  else paragraphRefs.current.delete(idx);
                }}
                style={{ marginBottom: `${readerSettings.paragraphGap}px` }}
              >
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => {
                    // Don't hijack intentional drag text-selection on desktop
                    const sel = window.getSelection()?.toString() || '';
                    if (sel.trim().length > 0) return;
                    setSelectedParagraph(isSelected ? null : idx);
                    onUpdateProgress(chapterIndex, idx);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelectedParagraph(isSelected ? null : idx);
                    }
                  }}
                  className={`-mx-3 px-3 py-2 rounded-xl transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-[var(--accent-soft)]'
                      : 'hover:bg-black/[0.025] dark:hover:bg-white/[0.03]'
                  }`}
                >
                  <p className="break-words">{text}</p>
                </div>

                {/* Inline action bar for tapped paragraph */}
                {isSelected && (
                  <div className="mt-1.5 -mx-1 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenParagraphSheet(chapter, idx)}
                      className="min-h-[40px] px-4 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-xs font-medium flex items-center gap-1.5 transition-colors"
                    >
                      <ImageIcon className="w-3.5 h-3.5" />
                      <span>生成配图</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onQuickAddReplaceRule(text, book.id)}
                      className="min-h-[40px] px-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] text-xs font-medium flex items-center gap-1.5 hover:bg-[var(--bg-subtle)] transition-colors"
                    >
                      <Replace className="w-3.5 h-3.5" />
                      <span>加入替换净化</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCopyParagraph(idx, text)}
                      className="min-h-[40px] px-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] text-xs font-medium flex items-center gap-1.5 hover:bg-[var(--bg-subtle)] transition-colors"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>{copiedIdx === idx ? '已复制' : '复制'}</span>
                    </button>
                  </div>
                )}

                {/* Pending / running / failed queue indicators for this paragraph */}
                {paraTasks.length > 0 && (
                  <div className="mt-2 space-y-1.5">
                    {paraTasks.map((task) => (
                      <div
                        key={task.id}
                        className="flex items-center justify-between gap-3 px-3 py-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] text-xs"
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          {task.status === 'running' || task.status === 'queued' ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent)] shrink-0" />
                          ) : null}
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
                            className="shrink-0 text-[var(--accent)] font-medium flex items-center gap-1 min-h-[32px]"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>重试</span>
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {/* Inline generated illustrations */}
                {paraImages.length > 0 && (
                  <div className="mt-3">
                    {readerSettings.collapseImages ? (
                      <button
                        type="button"
                        onClick={() => onOpenLightbox(paraImages[paraImages.length - 1])}
                        className="min-h-[40px] px-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] text-xs flex items-center gap-1.5"
                      >
                        <ImageIcon className="w-3.5 h-3.5 text-[var(--accent)]" />
                        <span>查看本段插画（{paraImages.length} 张）</span>
                      </button>
                    ) : (
                      <div className="flex gap-3 overflow-x-auto pb-1 snap-x snap-mandatory">
                        {paraImages.map((ill) => (
                          <button
                            key={ill.id}
                            type="button"
                            onClick={() => onOpenLightbox(ill)}
                            className={`snap-start shrink-0 rounded-xl overflow-hidden border border-[var(--border-hairline)] bg-black/5 focus-visible:outline-2 focus-visible:outline-[var(--accent)] ${
                              paraImages.length === 1
                                ? 'w-full max-w-[440px]'
                                : 'w-[76%] sm:w-[280px]'
                            }`}
                          >
                            <img
                              src={ill.imageDataUrl}
                              alt={ill.recipe.rawSelection.slice(0, 40) || '插画'}
                              referrerPolicy="no-referrer"
                              className="w-full h-auto max-h-[520px] object-cover block"
                            />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Bottom chapter switcher */}
        <nav className="mt-14 pt-6 border-t border-[var(--border-hairline)] flex items-center justify-between gap-4">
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
      </article>

      {/* Drawer overlay for TOC / Reading Settings */}
      {drawer !== 'none' && (
        <div
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-end lg:items-center lg:justify-end"
          onClick={() => setDrawer('none')}
        >
          <div
            className="animate-sheet-up w-full lg:w-[380px] lg:h-full max-h-[82vh] lg:max-h-full rounded-t-3xl lg:rounded-none bg-[var(--bg-surface)] text-[var(--text-primary)] border-t lg:border-t-0 lg:border-l border-[var(--border-hairline)] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="lg:hidden w-10 h-1 bg-[var(--text-muted)]/30 rounded-full mx-auto mt-3 shrink-0" />
            <div className="flex items-center justify-between px-5 pt-3 pb-3 border-b border-[var(--border-hairline)] shrink-0">
              <h2 className="text-base font-semibold">
                {drawer === 'toc' ? '章节目录' : '阅读排版与本书偏好'}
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
            ) : (
              <div className="flex-1 overflow-y-auto p-5 space-y-6 pb-safe">
                <div>
                  <span className="text-xs text-[var(--text-muted)] block mb-2">阅读主题</span>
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
    </div>
  );
}
