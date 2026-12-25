import { useRef, useState } from 'react';
import { FileText, Upload, X } from 'lucide-react';
import { parseEpubFile, parsePastedText, parseTxtFile } from '../lib/parsers';
import type { Book, BookAsset, Chapter } from '../types';

interface ImportModalProps {
  open: boolean;
  onClose: () => void;
  onImported: (book: Book, chapters: Chapter[], assets?: BookAsset[]) => void;
}

export function ImportModal({ open, onClose, onImported }: ImportModalProps) {
  const [mode, setMode] = useState<'file' | 'paste'>('file');
  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [pasteText, setPasteText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  if (!open) return null;

  const handleFile = async (file: File) => {
    setError('');
    const lower = file.name.toLowerCase();
    if (!lower.endsWith('.txt') && !lower.endsWith('.epub')) {
      setError('目前仅支持 .txt 和 .epub 格式的小说文件');
      return;
    }
    setBusy(true);
    try {
      if (lower.endsWith('.epub')) {
        const result = await parseEpubFile(file);
        onImported(result.book, result.chapters, result.assets);
      } else {
        const result = await parseTxtFile(file);
        onImported(result.book, result.chapters);
      }
      setTitle('');
      setAuthor('');
      setPasteText('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '文件解析失败');
    } finally {
      setBusy(false);
    }
  };

  const handlePasteSubmit = () => {
    setError('');
    try {
      const result = parsePastedText(title, author, pasteText);
      onImported(result.book, result.chapters);
      setTitle('');
      setAuthor('');
      setPasteText('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '正文解析失败');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-xs p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="animate-sheet-up w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl bg-[var(--bg-surface)] text-[var(--text-primary)] border border-[var(--border-hairline)] shadow-xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sm:hidden w-10 h-1 bg-[var(--text-muted)]/30 rounded-full mx-auto mt-3" />

        <div className="flex items-center justify-between px-5 pt-4 pb-3 border-b border-[var(--border-hairline)]">
          <h2 className="text-base font-semibold">导入小说</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-5 pt-4">
          <div className="inline-flex p-1 rounded-lg bg-[var(--bg-subtle)]">
            <button
              type="button"
              onClick={() => {
                setMode('file');
                setError('');
              }}
              className={`px-4 py-1.5 text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                mode === 'file'
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              TXT / EPUB 文件
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('paste');
                setError('');
              }}
              className={`px-4 py-1.5 text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                mode === 'paste'
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              粘贴正文
            </button>
          </div>
        </div>

        <div className="p-5 pb-safe space-y-4">
          {mode === 'file' ? (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                const file = e.dataTransfer.files?.[0];
                if (file) void handleFile(file);
              }}
              onClick={() => fileRef.current?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') fileRef.current?.click();
              }}
              className={`cursor-pointer rounded-xl border border-dashed p-8 text-center transition-colors ${
                isDragging
                  ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-canvas)] hover:border-[var(--accent)]'
              }`}
            >
              <Upload className="w-7 h-7 mx-auto mb-3 text-[var(--accent)]" />
              <p className="text-sm font-medium">
                {busy ? '正在解析文件...' : '点击选择或拖入 .txt / .epub 文件'}
              </p>
              <p className="text-xs text-[var(--text-muted)] mt-2">
                自动识别 UTF-8、UTF-16、GB18030/GBK、Big5 编码并切分章节；EPUB 自动提取封面、原书插图、目录与安全超链接
              </p>
              <input
                ref={fileRef}
                type="file"
                accept=".txt,.epub,application/epub+zip,text/plain"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleFile(file);
                  e.target.value = '';
                }}
              />
            </div>
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="书名"
                  className="w-full h-11 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm focus:outline-none focus:border-[var(--accent)]"
                />
                <input
                  type="text"
                  value={author}
                  onChange={(e) => setAuthor(e.target.value)}
                  placeholder="作者（可选）"
                  className="w-full h-11 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm focus:outline-none focus:border-[var(--accent)]"
                />
              </div>
              <textarea
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
                rows={7}
                placeholder="在此粘贴小说正文，含“第一章 / Chapter 1”等标题时会自动分章..."
                className="w-full p-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm leading-relaxed focus:outline-none focus:border-[var(--accent)] resize-none"
              />
              <button
                type="button"
                onClick={handlePasteSubmit}
                disabled={busy}
                className="w-full h-11 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-sm font-medium transition-colors flex items-center justify-center gap-2"
              >
                <FileText className="w-4 h-4" />
                <span>加入书架</span>
              </button>
            </div>
          )}

          {error && (
            <p className="text-xs text-[var(--danger)] pt-1">{error}</p>
          )}
        </div>
      </div>
    </div>
  );
}
