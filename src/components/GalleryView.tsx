import { useMemo, useState } from 'react';
import JSZip from 'jszip';
import { Download, Image as ImageIcon } from 'lucide-react';
import type { Book, CharacterCard, Illustration } from '../types';

interface GalleryViewProps {
  books: Book[];
  characters: CharacterCard[];
  illustrations: Illustration[];
  selectedBookId: string;
  onSelectBookId: (bookId: string) => void;
  onOpenLightbox: (ill: Illustration) => void;
}

export function GalleryView({
  books,
  characters,
  illustrations,
  selectedBookId,
  onSelectBookId,
  onOpenLightbox,
}: GalleryViewProps) {
  const [chapterFilter, setChapterFilter] = useState('all');
  const [characterFilter, setCharacterFilter] = useState('all');
  const [groupByChapter, setGroupByChapter] = useState(true);
  const [exporting, setExporting] = useState(false);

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

  const availableCharacters = useMemo(() => {
    const ids = new Set<string>();
    for (const ill of scopedByBook) {
      for (const cid of ill.characterIds) ids.add(cid);
    }
    return Array.from(ids)
      .map((id) => charMap.get(id))
      .filter((c): c is CharacterCard => Boolean(c));
  }, [scopedByBook, charMap]);

  const filtered = useMemo(() => {
    return scopedByBook.filter((ill) => {
      if (chapterFilter !== 'all' && ill.chapterId !== chapterFilter) return false;
      if (characterFilter !== 'all' && !ill.characterIds.includes(characterFilter)) return false;
      return true;
    });
  }, [scopedByBook, chapterFilter, characterFilter]);

  const grouped = useMemo(() => {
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

  const handleExportZip = async () => {
    if (filtered.length === 0) return;
    setExporting(true);
    try {
      const zip = new JSZip();
      filtered.forEach((ill, i) => {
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
          ? '墨绘阅读-全部插画'
          : bookMap.get(selectedBookId)?.title || '插画图库';
      a.download = `${label}.zip`;
      a.click();
      URL.revokeObjectURL(url);
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 pb-28 lg:pb-14">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-[var(--border-hairline)]">
        <div>
          <h1 className="font-serif-editorial text-2xl sm:text-3xl font-semibold tracking-tight">
            图库
          </h1>
          <p className="text-sm text-[var(--text-secondary)] mt-1.5 tabular-nums">
            共 {filtered.length} 张插画 · 按小说、章节或角色归档检索
          </p>
        </div>

        <button
          type="button"
          onClick={handleExportZip}
          disabled={filtered.length === 0 || exporting}
          className="h-11 px-4 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-sm font-medium flex items-center justify-center gap-1.5 hover:bg-[var(--bg-subtle)] disabled:opacity-40 whitespace-nowrap shrink-0"
        >
          <Download className="w-4 h-4" />
          <span>{exporting ? '正在打包...' : '导出 ZIP'}</span>
        </button>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3 py-5">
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
            onClick={() => setGroupByChapter(true)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              groupByChapter
                ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                : 'text-[var(--text-secondary)]'
            }`}
          >
            按章节分组
          </button>
          <button
            type="button"
            onClick={() => setGroupByChapter(false)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              !groupByChapter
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
      ) : groupByChapter ? (
        <div className="space-y-10 pt-2">
          {grouped.map((group) => (
            <section key={group.key}>
              <h2 className="font-serif-editorial text-lg font-semibold pb-3 border-b border-[var(--border-hairline)] mb-4">
                {group.title}
                <span className="text-xs font-sans font-normal text-[var(--text-muted)] ml-2 tabular-nums">
                  {group.items.length} 张
                </span>
              </h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
                {group.items.map((ill) => {
                  const charNames = ill.characterIds
                    .map((id) => charMap.get(id)?.name)
                    .filter(Boolean)
                    .join(' / ');
                  return (
                    <button
                      key={ill.id}
                      type="button"
                      onClick={() => onOpenLightbox(ill)}
                      className="group text-left flex flex-col"
                    >
                      <div className="aspect-[3/4] w-full rounded-xl overflow-hidden bg-[var(--bg-subtle)] border border-[var(--border-hairline)]">
                        <img
                          src={ill.imageDataUrl}
                          alt={ill.recipe.rawSelection.slice(0, 40) || '插画'}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                        />
                      </div>
                      <p className="text-xs text-[var(--text-secondary)] mt-2 line-clamp-1">
                        第 {ill.paragraphIndex + 1} 段
                        {charNames ? ` · ${charNames}` : ''}
                      </p>
                    </button>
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
            const charNames = ill.characterIds
              .map((id) => charMap.get(id)?.name)
              .filter(Boolean)
              .join(' / ');
            return (
              <button
                key={ill.id}
                type="button"
                onClick={() => onOpenLightbox(ill)}
                className="group text-left flex flex-col"
              >
                <div className="aspect-[3/4] w-full rounded-xl overflow-hidden bg-[var(--bg-subtle)] border border-[var(--border-hairline)]">
                  <img
                    src={ill.imageDataUrl}
                    alt={ill.recipe.rawSelection.slice(0, 40) || '插画'}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                  />
                </div>
                <p className="text-xs text-[var(--text-secondary)] mt-2 truncate">
                  {bookTitle} · 第 {ill.chapterIndex + 1} 章 P{ill.paragraphIndex + 1}
                  {charNames ? ` · ${charNames}` : ''}
                </p>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
