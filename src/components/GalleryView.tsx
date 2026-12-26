import { useMemo, useState } from 'react';
import JSZip from 'jszip';
import {
  BookMarked,
  Check,
  CheckSquare,
  Download,
  Image as ImageIcon,
  LocateFixed,
  Search,
  Square,
  Trash2,
} from 'lucide-react';
import type { Book, CharacterCard, Illustration } from '../types';

interface GalleryViewProps {
  books: Book[];
  characters: CharacterCard[];
  illustrations: Illustration[];
  selectedBookId: string;
  onSelectBookId: (bookId: string) => void;
  onOpenLightbox: (ill: Illustration) => void;
  onDeleteIllustrations: (ids: string[]) => void;
  onSetAsCover: (ill: Illustration) => void;
  onJumpToParagraph: (ill: Illustration) => void;
}

export function GalleryView({
  books,
  characters,
  illustrations,
  selectedBookId,
  onSelectBookId,
  onOpenLightbox,
  onDeleteIllustrations,
  onSetAsCover,
  onJumpToParagraph,
}: GalleryViewProps) {
  const [chapterFilter, setChapterFilter] = useState('all');
  const [characterFilter, setCharacterFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [groupMode, setGroupMode] = useState<'character' | 'chapter' | 'flat'>('character');
  const [exporting, setExporting] = useState(false);

  // Batch management state
  const [managing, setManaging] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [confirmBatchDelete, setConfirmBatchDelete] = useState(false);
  const [confirmSingleDeleteId, setConfirmSingleDeleteId] = useState<string | null>(null);
  const [notice, setNotice] = useState('');

  const flash = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice(''), 2400);
  };

  const bookMap = useMemo(() => new Map(books.map((b) => [b.id, b])), [books]);
  const charMap = useMemo(() => new Map(characters.map((c) => [c.id, c])), [characters]);

  const scopedByBook = useMemo(() => {
    return selectedBookId === 'all'
      ? illustrations
      : illustrations.filter((ill) => ill.bookId === selectedBookId);
  }, [illustrations, selectedBookId]);

  const availableChapters = useMemo(() => {
    const map = new Map<string, { id: string; title: string; index: number }>();
    for (const ill of scopedByBook) {
      if (!map.has(ill.chapterId)) {
        map.set(ill.chapterId, {
          id: ill.chapterId,
          title: ill.chapterTitle,
          index: ill.chapterIndex,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.index - b.index);
  }, [scopedByBook]);

  const resolveCharIds = useMemo(() => {
    return (ill: Illustration): string[] => {
      const validIds = ill.characterIds.filter((id) => charMap.has(id));
      if (validIds.length > 0) return Array.from(new Set(validIds));
      const text = ill.recipe.rawSelection || '';
      if (!text) return [];
      const inferred: string[] = [];
      for (const c of characters) {
        if (c.bookId && c.bookId !== ill.bookId) continue;
        const keys = [c.name, ...c.aliases].map((k) => k.trim()).filter(Boolean);
        if (keys.some((k) => text.includes(k))) inferred.push(c.id);
      }
      return Array.from(new Set(inferred));
    };
  }, [charMap, characters]);

  const availableCharacters = useMemo(() => {
    const ids = new Set<string>();
    for (const ill of scopedByBook) {
      for (const cid of resolveCharIds(ill)) ids.add(cid);
    }
    return Array.from(ids)
      .map((id) => charMap.get(id))
      .filter((c): c is CharacterCard => Boolean(c));
  }, [scopedByBook, resolveCharIds, charMap]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return scopedByBook.filter((ill) => {
      if (chapterFilter !== 'all' && ill.chapterId !== chapterFilter) return false;
      const charIds = resolveCharIds(ill);
      if (characterFilter !== 'all' && !charIds.includes(characterFilter)) return false;
      if (q) {
        const bookTitle = (bookMap.get(ill.bookId)?.title || '').toLowerCase();
        const charNames = charIds
          .map((id) => charMap.get(id)?.name || '')
          .join(' ')
          .toLowerCase();
        const haystack = [
          bookTitle,
          ill.chapterTitle.toLowerCase(),
          charNames,
          ill.recipe.positivePrompt.toLowerCase(),
          ill.recipe.rawSelection.toLowerCase(),
          ill.recipe.model.toLowerCase(),
          String(ill.recipe.seed),
        ].join(' ');
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [scopedByBook, chapterFilter, characterFilter, searchQuery, bookMap, charMap, resolveCharIds]);

  const groupedByChapter = useMemo(() => {
    const groups = new Map<string, { key: string; title: string; index: number; items: Illustration[] }>();
    for (const ill of filtered) {
      const key = `${ill.bookId}::${ill.chapterId}`;
      const existing = groups.get(key);
      const bookTitle = bookMap.get(ill.bookId)?.title || '';
      const heading =
        selectedBookId === 'all' && bookTitle
          ? `${bookTitle} · ${ill.chapterTitle}`
          : ill.chapterTitle;
      if (existing) {
        existing.items.push(ill);
      } else {
        groups.set(key, {
          key,
          title: heading,
          index: ill.chapterIndex,
          items: [ill],
        });
      }
    }
    return Array.from(groups.values()).sort((a, b) => a.index - b.index);
  }, [filtered, bookMap, selectedBookId]);

  const groupedByCharacter = useMemo(() => {
    const groups = new Map<string, { key: string; title: string; subtitle?: string; items: Illustration[] }>();
    const unassigned: Illustration[] = [];
    for (const ill of filtered) {
      const ids = resolveCharIds(ill);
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
          const bookTitle =
            selectedBookId === 'all' && c.bookId ? bookMap.get(c.bookId)?.title : undefined;
          groups.set(id, {
            key: id,
            title: c.name,
            subtitle: bookTitle || (c.bookId ? undefined : '全局通用'),
            items: [ill],
          });
        }
      }
    }
    const list = Array.from(groups.values()).sort(
      (a, b) => b.items.length - a.items.length || a.title.localeCompare(b.title, 'zh-CN')
    );
    if (unassigned.length > 0) {
      list.push({
        key: '__unassigned__',
        title: '未关联角色 / 场景与群像',
        items: unassigned,
      });
    }
    return list;
  }, [filtered, resolveCharIds, charMap, bookMap, selectedBookId]);

  const toggleSelect = (id: string) => {
    setConfirmBatchDelete(false);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const allFilteredSelected = filtered.length > 0 && filtered.every((ill) => selectedIds.has(ill.id));

  const toggleSelectAllFiltered = () => {
    setConfirmBatchDelete(false);
    if (allFilteredSelected) {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const ill of filtered) next.delete(ill.id);
        return next;
      });
    } else {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const ill of filtered) next.add(ill.id);
        return next;
      });
    }
  };

  const handleExportZip = async (items: Illustration[]) => {
    if (items.length === 0) return;
    setExporting(true);
    try {
      const zip = new JSZip();
      items.forEach((ill, i) => {
        const parts = ill.imageDataUrl.split(',');
        if (parts.length < 2) return;
        const mimeMatch = parts[0].match(/image\/([a-zA-Z0-9.+-]+)/);
        const ext = mimeMatch?.[1] === 'jpeg' ? 'jpg' : mimeMatch?.[1] || 'png';
        const safeBook = (bookMap.get(ill.bookId)?.title || 'book').replace(/[\\/:*?"<>|]/g, '_');
        zip.file(
          `${safeBook}/ch${ill.chapterIndex + 1}_p${ill.paragraphIndex + 1}_${i + 1}.${ext}`,
          parts[1],
          { base64: true }
        );
      });
      const blob = await zip.generateAsync({ type: 'blob' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const label =
        selectedBookId === 'all'
          ? '墨绘阅读-插画导出'
          : bookMap.get(selectedBookId)?.title || '插画图库';
      a.download = `${label}-${items.length}张.zip`;
      a.click();
      URL.revokeObjectURL(url);
      flash(`已导出 ${items.length} 张插画`);
    } finally {
      setExporting(false);
    }
  };

  const handleBatchDelete = () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    if (!confirmBatchDelete) {
      setConfirmBatchDelete(true);
      return;
    }
    onDeleteIllustrations(ids);
    setSelectedIds(new Set());
    setConfirmBatchDelete(false);
    setManaging(false);
    flash(`已删除 ${ids.length} 张插画`);
  };

  const selectedItems = useMemo(
    () => filtered.filter((ill) => selectedIds.has(ill.id)),
    [filtered, selectedIds]
  );

  const renderCard = (ill: Illustration, caption: string) => {
    const isSelected = selectedIds.has(ill.id);
    const confirmingDelete = confirmSingleDeleteId === ill.id;

    return (
      <div key={ill.id} className="group flex flex-col">
        <div
          className={`relative aspect-[3/4] w-full rounded-xl overflow-hidden bg-[var(--bg-subtle)] border transition-colors ${
            managing && isSelected
              ? 'border-[var(--accent)] ring-2 ring-[var(--accent)]/40'
              : 'border-[var(--border-hairline)]'
          }`}
        >
          <button
            type="button"
            onClick={() => (managing ? toggleSelect(ill.id) : onOpenLightbox(ill))}
            className="w-full h-full block"
          >
            <img
              src={ill.imageDataUrl}
              alt={ill.recipe.rawSelection.slice(0, 40) || '插画'}
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
            />
          </button>

          {managing && (
            <button
              type="button"
              onClick={() => toggleSelect(ill.id)}
              aria-label={isSelected ? '取消选择' : '选择插画'}
              className={`absolute top-2.5 right-2.5 w-7 h-7 rounded-lg flex items-center justify-center border transition-colors ${
                isSelected
                  ? 'bg-[var(--accent)] border-[var(--accent)] text-white'
                  : 'bg-black/45 border-white/60 text-white'
              }`}
            >
              {isSelected ? <Check className="w-4 h-4" /> : null}
            </button>
          )}
        </div>

        <p className="text-xs text-[var(--text-secondary)] mt-2 line-clamp-1">{caption}</p>

        {!managing && (
          <div className="flex items-center justify-between gap-2 mt-1 text-[11px] text-[var(--text-muted)]">
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={() => onJumpToParagraph(ill)}
                className="flex items-center gap-0.5 hover:text-[var(--accent)] whitespace-nowrap"
              >
                <LocateFixed className="w-3 h-3" />
                <span>原文</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onSetAsCover(ill);
                  flash('已设为小说封面');
                }}
                className="flex items-center gap-0.5 hover:text-[var(--accent)] whitespace-nowrap"
              >
                <BookMarked className="w-3 h-3" />
                <span>封面</span>
              </button>
            </div>
            {confirmingDelete ? (
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    onDeleteIllustrations([ill.id]);
                    setConfirmSingleDeleteId(null);
                    flash('已删除 1 张插画');
                  }}
                  className="text-[var(--danger)] font-medium"
                >
                  确认
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmSingleDeleteId(null)}
                  className="text-[var(--text-secondary)]"
                >
                  取消
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmSingleDeleteId(ill.id)}
                className="flex items-center gap-0.5 hover:text-[var(--danger)] shrink-0"
                aria-label="删除插画"
              >
                <Trash2 className="w-3 h-3" />
                <span>删除</span>
              </button>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 pb-28 lg:pb-14">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-[var(--border-hairline)]">
        <div>
          <h1 className="font-serif-editorial text-2xl sm:text-3xl font-semibold tracking-tight">
            图库
          </h1>
          <p className="text-sm text-[var(--text-secondary)] mt-1.5 tabular-nums">
            共 {filtered.length} 张插画 · 支持搜索、批量导出与删除管理
            {notice ? <span className="text-[var(--accent)] ml-2">{notice}</span> : null}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={filtered.length === 0}
            onClick={() => {
              setManaging((prev) => !prev);
              setSelectedIds(new Set());
              setConfirmBatchDelete(false);
              setConfirmSingleDeleteId(null);
            }}
            className={`h-11 px-4 rounded-lg border text-sm font-medium flex items-center justify-center gap-1.5 disabled:opacity-40 whitespace-nowrap ${
              managing
                ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)]'
            }`}
          >
            <CheckSquare className="w-4 h-4" />
            <span>{managing ? '完成管理' : '批量管理'}</span>
          </button>

          <button
            type="button"
            onClick={() => void handleExportZip(managing && selectedItems.length > 0 ? selectedItems : filtered)}
            disabled={filtered.length === 0 || exporting}
            className="h-11 px-4 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-sm font-medium flex items-center justify-center gap-1.5 hover:bg-[var(--bg-subtle)] disabled:opacity-40 whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            <span>
              {exporting
                ? '正在打包...'
                : managing && selectedItems.length > 0
                  ? `导出 (${selectedItems.length})`
                  : '导出 ZIP'}
            </span>
          </button>
        </div>
      </div>

      {/* Batch action toolbar */}
      {managing && (
        <div className="mt-4 px-4 py-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={toggleSelectAllFiltered}
              className="flex items-center gap-1.5 font-medium text-[var(--text-primary)] min-h-[32px]"
            >
              {allFilteredSelected ? (
                <CheckSquare className="w-4 h-4 text-[var(--accent)]" />
              ) : (
                <Square className="w-4 h-4 text-[var(--text-muted)]" />
              )}
              <span>{allFilteredSelected ? '取消全选' : `全选当前 (${filtered.length})`}</span>
            </button>
            <span className="text-[var(--text-muted)] tabular-nums">已选 {selectedIds.size} 张</span>
          </div>

          <div className="flex items-center gap-2">
            {confirmBatchDelete && (
              <button
                type="button"
                onClick={() => setConfirmBatchDelete(false)}
                className="h-9 px-3 rounded-lg border border-[var(--border-hairline)] text-[var(--text-secondary)]"
              >
                取消
              </button>
            )}
            <button
              type="button"
              disabled={selectedIds.size === 0}
              onClick={handleBatchDelete}
              className={`h-9 px-3.5 rounded-lg font-medium flex items-center gap-1.5 disabled:opacity-40 ${
                confirmBatchDelete
                  ? 'bg-[var(--danger)] text-white'
                  : 'border border-[var(--danger)]/40 text-[var(--danger)] hover:bg-[var(--danger)]/10'
              }`}
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>
                {confirmBatchDelete ? `确认删除 ${selectedIds.size} 张` : `删除所选 (${selectedIds.size})`}
              </span>
            </button>
          </div>
        </div>
      )}

      {/* Filters & Search */}
      <div className="flex flex-wrap items-center gap-3 py-5">
        <div className="relative flex-1 min-w-[180px] max-w-xs">
          <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="搜索提示词、章节、角色或种子..."
            className="w-full h-11 pl-9 pr-3 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-sm focus:outline-none focus:border-[var(--accent)]"
          />
        </div>

        <select
          value={selectedBookId}
          onChange={(e) => {
            onSelectBookId(e.target.value);
            setChapterFilter('all');
            setCharacterFilter('all');
          }}
          className="h-11 px-3 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-sm"
        >
          <option value="all">全部小说</option>
          {books.map((b) => (
            <option key={b.id} value={b.id}>
              {b.title}
            </option>
          ))}
        </select>

        <select
          value={chapterFilter}
          onChange={(e) => setChapterFilter(e.target.value)}
          className="h-11 px-3 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-sm"
        >
          <option value="all">全部章节</option>
          {availableChapters.map((ch) => (
            <option key={ch.id} value={ch.id}>
              {ch.title}
            </option>
          ))}
        </select>

        <select
          value={characterFilter}
          onChange={(e) => setCharacterFilter(e.target.value)}
          className="h-11 px-3 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-sm"
        >
          <option value="all">全部角色</option>
          {availableCharacters.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>

        <div className="inline-flex p-1 rounded-lg bg-[var(--bg-subtle)] ml-auto">
          <button
            type="button"
            onClick={() => setGroupMode('character')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              groupMode === 'character'
                ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                : 'text-[var(--text-secondary)]'
            }`}
          >
            按角色分组
          </button>
          <button
            type="button"
            onClick={() => setGroupMode('chapter')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              groupMode === 'chapter'
                ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                : 'text-[var(--text-secondary)]'
            }`}
          >
            按章节分组
          </button>
          <button
            type="button"
            onClick={() => setGroupMode('flat')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              groupMode === 'flat'
                ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                : 'text-[var(--text-secondary)]'
            }`}
          >
            平铺浏览
          </button>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="py-20 text-center">
          <ImageIcon className="w-10 h-10 mx-auto text-[var(--text-muted)] mb-3" />
          <p className="text-sm text-[var(--text-secondary)]">
            还没有符合条件的插画，在阅读页轻点任意段落即可生成并自动归档到这里
          </p>
        </div>
      ) : groupMode === 'character' ? (
        <div className="space-y-10 pt-2">
          {groupedByCharacter.map((group) => (
            <section key={group.key}>
              <h2 className="font-serif-editorial text-lg font-semibold pb-3 border-b border-[var(--border-hairline)] mb-4">
                {group.title}
                {group.subtitle && (
                  <span className="text-xs font-sans font-normal text-[var(--text-muted)] ml-2">
                    {group.subtitle}
                  </span>
                )}
                <span className="text-xs font-sans font-normal text-[var(--text-muted)] ml-2 tabular-nums">
                  {group.items.length} 张
                </span>
              </h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
                {group.items.map((ill) => {
                  const bookTitle = selectedBookId === 'all' ? bookMap.get(ill.bookId)?.title : '';
                  return renderCard(
                    ill,
                    `${bookTitle ? `${bookTitle} · ` : ''}第 ${ill.chapterIndex + 1} 章 P${ill.paragraphIndex + 1}`
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      ) : groupMode === 'chapter' ? (
        <div className="space-y-10 pt-2">
          {groupedByChapter.map((group) => (
            <section key={group.key}>
              <h2 className="font-serif-editorial text-lg font-semibold pb-3 border-b border-[var(--border-hairline)] mb-4">
                {group.title}
                <span className="text-xs font-sans font-normal text-[var(--text-muted)] ml-2 tabular-nums">
                  {group.items.length} 张
                </span>
              </h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
                {group.items.map((ill) => {
                  const charNames = resolveCharIds(ill)
                    .map((id) => charMap.get(id)?.name)
                    .filter(Boolean)
                    .join(' / ');
                  return renderCard(
                    ill,
                    `第 ${ill.paragraphIndex + 1} 段${charNames ? ` · ${charNames}` : ''}`
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4 pt-2">
          {filtered.map((ill) => {
            const bookTitle = bookMap.get(ill.bookId)?.title || '';
            const charNames = resolveCharIds(ill)
              .map((id) => charMap.get(id)?.name)
              .filter(Boolean)
              .join(' / ');
            return renderCard(
              ill,
              `${bookTitle} · 第 ${ill.chapterIndex + 1} 章 P${ill.paragraphIndex + 1}${charNames ? ` · ${charNames}` : ''}`
            );
          })}
        </div>
      )}
    </div>
  );
}
