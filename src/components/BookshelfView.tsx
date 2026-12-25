import { useState } from 'react';
import { BookOpen, Image as ImageIcon, Plus, Search, Trash2 } from 'lucide-react';
import type { Book, Illustration } from '../types';

interface BookshelfViewProps {
  books: Book[];
  illustrations: Illustration[];
  onOpenBook: (book: Book) => void;
  onOpenGallery: (bookId: string) => void;
  onDeleteBook: (bookId: string) => void;
  onOpenImport: () => void;
}

function formatCharCount(count: number): string {
  if (count >= 10000) return `${(count / 10000).toFixed(1)} 万字`;
  return `${count} 字`;
}

export function BookshelfView({
  books,
  illustrations,
  onOpenBook,
  onOpenGallery,
  onDeleteBook,
  onOpenImport,
}: BookshelfViewProps) {
  const [query, setQuery] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const imageCountByBook = new Map<string, number>();
  for (const ill of illustrations) {
    imageCountByBook.set(ill.bookId, (imageCountByBook.get(ill.bookId) || 0) + 1);
  }

  const trimmed = query.trim().toLowerCase();
  const filteredBooks = trimmed
    ? books.filter(
        (b) =>
          b.title.toLowerCase().includes(trimmed) ||
          b.author.toLowerCase().includes(trimmed)
      )
    : books;

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 pb-28 lg:pb-14">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-[var(--border-hairline)]">
        <div>
          <h1 className="font-serif-editorial text-2xl sm:text-3xl font-semibold tracking-tight text-balance">
            书架
          </h1>
          <p className="text-sm text-[var(--text-secondary)] mt-1.5 tabular-nums">
            共 {books.length} 本作品 · {illustrations.length} 张插画 · 数据全部保存在本地浏览器
          </p>
        </div>

        <div className="flex items-center gap-3 w-full sm:w-auto">
          <div className="relative flex-1 sm:w-64">
            <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索书名或作者"
              className="w-full h-11 pl-9 pr-3 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-sm focus:outline-none focus:border-[var(--accent)]"
            />
          </div>
          <button
            type="button"
            onClick={onOpenImport}
            className="h-11 px-4 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-sm font-medium transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>导入</span>
          </button>
        </div>
      </div>

      {filteredBooks.length === 0 ? (
        <div className="py-20 text-center">
          <BookOpen className="w-10 h-10 mx-auto text-[var(--text-muted)] mb-3" />
          <p className="text-sm text-[var(--text-secondary)]">
            {books.length === 0 ? '书架还是空的，导入一本 TXT 或 EPUB 开始阅读' : '没有匹配的小说'}
          </p>
          {books.length === 0 && (
            <button
              type="button"
              onClick={onOpenImport}
              className="mt-4 h-11 px-5 rounded-lg bg-[var(--accent)] text-white text-sm font-medium"
            >
              导入小说
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-x-4 gap-y-8 sm:gap-x-6 sm:gap-y-10 pt-8">
          {filteredBooks.map((book) => {
            const imgCount = imageCountByBook.get(book.id) || 0;
            const pct =
              book.chapterCount > 0
                ? Math.min(100, Math.round(((book.progress.chapterIndex + 1) / book.chapterCount) * 100))
                : 0;
            const isDeleting = confirmDeleteId === book.id;

            return (
              <article key={book.id} className="group flex flex-col">
                <button
                  type="button"
                  onClick={() => onOpenBook(book)}
                  className="relative aspect-[3/4] w-full rounded-xl overflow-hidden bg-[var(--bg-subtle)] border border-[var(--border-hairline)] text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
                >
                  {book.coverDataUrl ? (
                    <img
                      src={book.coverDataUrl}
                      alt={book.title}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                    />
                  ) : (
                    <div className="w-full h-full p-4 flex flex-col justify-between bg-gradient-to-br from-[#e9e4da] to-[#d9d2c4] dark:from-[#26262d] dark:to-[#1a1a20]">
                      <span className="text-xs text-[var(--text-secondary)] uppercase tracking-wider">
                        {book.format}
                      </span>
                      <h3 className="font-serif-editorial text-base font-semibold leading-snug line-clamp-3 text-[var(--text-primary)]">
                        {book.title}
                      </h3>
                      <span className="text-xs text-[var(--text-secondary)] truncate">
                        {book.author}
                      </span>
                    </div>
                  )}
                </button>

                <div className="pt-3 flex-1 flex flex-col">
                  <button
                    type="button"
                    onClick={() => onOpenBook(book)}
                    className="text-left"
                  >
                    <h2 className="font-serif-editorial text-[15px] font-semibold leading-snug line-clamp-1 group-hover:text-[var(--accent)] transition-colors">
                      {book.title}
                    </h2>
                  </button>
                  <p className="text-xs text-[var(--text-secondary)] mt-1 truncate">
                    {book.author}
                    <span className="mx-1.5" aria-hidden="true">·</span>
                    {book.format.toUpperCase()}
                    <span className="mx-1.5" aria-hidden="true">·</span>
                    {formatCharCount(book.totalChars)}
                  </p>
                  <p className="text-xs text-[var(--text-muted)] mt-0.5 tabular-nums">
                    第 {book.progress.chapterIndex + 1}/{book.chapterCount} 章 ({pct}%)
                  </p>

                  <div className="mt-2.5 pt-2.5 border-t border-[var(--border-hairline)] flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenGallery(book.id)}
                      className="min-h-[36px] text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--accent)] transition-colors flex items-center gap-1 tabular-nums"
                    >
                      <ImageIcon className="w-3.5 h-3.5" />
                      <span>图库 {imgCount}</span>
                    </button>

                    {isDeleting ? (
                      <div className="flex items-center gap-2 text-xs">
                        <button
                          type="button"
                          onClick={() => {
                            onDeleteBook(book.id);
                            setConfirmDeleteId(null);
                          }}
                          className="min-h-[36px] font-medium text-[var(--danger)]"
                        >
                          确认删除
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="min-h-[36px] text-[var(--text-muted)]"
                        >
                          取消
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(book.id)}
                        aria-label={`删除 ${book.title}`}
                        className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-md text-[var(--text-muted)] hover:text-[var(--danger)] transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
