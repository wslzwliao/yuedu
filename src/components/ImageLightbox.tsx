import { useEffect, useState } from 'react';
import {
  ArrowUpRight,
  BookmarkCheck,
  Copy,
  Download,
  FileText,
  RefreshCw,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import type { CharacterCard, Illustration } from '../types';

interface ImageLightboxProps {
  illustration: Illustration | null;
  characters: CharacterCard[];
  bookTitle?: string;
  onClose: () => void;
  onRegenerateSame: (ill: Illustration) => void;
  onRewritePrompt: (ill: Illustration) => void;
  onUseDirectRaw?: (ill: Illustration) => void;
  onJumpToParagraph: (ill: Illustration) => void;
  onSetAsCover: (ill: Illustration) => void;
  onDelete: (id: string) => void;
}

export function ImageLightbox({
  illustration,
  characters,
  bookTitle,
  onClose,
  onRegenerateSame,
  onRewritePrompt,
  onUseDirectRaw,
  onJumpToParagraph,
  onSetAsCover,
  onDelete,
}: ImageLightboxProps) {
  const [copied, setCopied] = useState(false);
  const [coverSaved, setCoverSaved] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    setCopied(false);
    setCoverSaved(false);
    setConfirmDelete(false);
  }, [illustration?.id]);

  useEffect(() => {
    if (!illustration) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [illustration, onClose]);

  if (!illustration) return null;

  const { recipe } = illustration;
  const charNames = illustration.characterIds
    .map((id) => characters.find((c) => c.id === id)?.name)
    .filter(Boolean);

  const handleDownload = () => {
    const mimeMatch = illustration.imageDataUrl.match(/^data:image\/([a-zA-Z0-9.+-]+)/);
    const ext = mimeMatch?.[1] === 'jpeg' ? 'jpg' : mimeMatch?.[1] || 'png';
    const a = document.createElement('a');
    a.href = illustration.imageDataUrl;
    a.download = `${bookTitle || 'illustration'}-ch${illustration.chapterIndex + 1}-p${illustration.paragraphIndex + 1}.${ext}`;
    a.click();
  };

  const handleCopyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(recipe.positivePrompt);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-0 lg:p-6"
      onClick={onClose}
    >
      <div
        className="w-full h-full lg:h-[90vh] lg:max-w-5xl lg:rounded-2xl bg-[var(--bg-surface)] text-[var(--text-primary)] overflow-hidden flex flex-col lg:flex-row border border-[var(--border-hairline)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Artwork stage */}
        <div className="relative bg-[#0e0e10] flex-1 min-h-[42vh] lg:min-h-0 flex items-center justify-center overflow-hidden">
          <img
            src={illustration.imageDataUrl}
            alt={recipe.rawSelection.slice(0, 60) || '小说插画'}
            referrerPolicy="no-referrer"
            className="max-w-full max-h-full object-contain"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭预览"
            className="absolute top-3 right-3 min-w-[44px] min-h-[44px] rounded-full bg-black/60 text-white flex items-center justify-center hover:bg-black/80 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Recipe sidebar */}
        <div className="w-full lg:w-[380px] flex flex-col max-h-[58vh] lg:max-h-full border-t lg:border-t-0 lg:border-l border-[var(--border-hairline)]">
          <div className="flex-1 overflow-y-auto p-5 space-y-5">
            <div>
              <p className="text-xs text-[var(--text-muted)]">
                {bookTitle ? `${bookTitle} · ` : ''}
                {illustration.chapterTitle} · 第 {illustration.paragraphIndex + 1} 段
              </p>
              {charNames.length > 0 && (
                <p className="text-xs text-[var(--accent)] mt-1">
                  关联角色：{charNames.join(' / ')}
                </p>
              )}
              {recipe.userWish && (
                <p className="mt-2 text-xs leading-relaxed text-[var(--accent)] bg-[var(--accent-soft)] px-2.5 py-1.5 rounded-lg">
                  画面要求：{recipe.userWish}
                </p>
              )}
              <blockquote className="mt-2.5 text-sm font-serif-editorial leading-relaxed text-[var(--text-secondary)]">
                {recipe.rawSelection}
              </blockquote>
            </div>

            <div className="pt-4 border-t border-[var(--border-hairline)]">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-xs font-medium text-[var(--text-secondary)]">正面提示词</span>
                <button
                  type="button"
                  onClick={handleCopyPrompt}
                  className="text-xs text-[var(--accent)] hover:underline flex items-center gap-1 min-h-[32px]"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>{copied ? '已复制' : '复制'}</span>
                </button>
              </div>
              <p className="text-xs font-mono-tabular leading-relaxed text-[var(--text-primary)] break-words bg-[var(--bg-canvas)] p-3 rounded-lg border border-[var(--border-hairline)]">
                {recipe.positivePrompt}
              </p>
            </div>

            {recipe.charCaptions && recipe.charCaptions.length > 0 && (
              <details className="text-xs bg-[var(--bg-canvas)] rounded-lg border border-[var(--border-hairline)] p-3">
                <summary className="cursor-pointer font-medium text-[var(--text-secondary)]">
                  多角色独立槽位（{recipe.charCaptions.length} 人）
                </summary>
                <div className="mt-2.5 space-y-2">
                  {recipe.charCaptions.map((slot, idx) => (
                    <div key={idx} className="pt-2 first:pt-0 border-t first:border-t-0 border-[var(--border-hairline)] space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-[var(--text-primary)]">
                          {slot.name || `角色 ${idx + 1}`}
                        </span>
                        {slot.center && (
                          <span className="font-mono-tabular text-[11px] text-[var(--text-muted)]">
                            ({slot.center.x.toFixed(2)}, {slot.center.y.toFixed(2)})
                          </span>
                        )}
                      </div>
                      <p className="font-mono-tabular text-[11px] leading-relaxed text-[var(--text-secondary)] break-words">
                        {slot.caption}
                      </p>
                      {slot.negative && (
                        <p className="font-mono-tabular text-[11px] text-[var(--text-muted)] break-words">
                          负面：{slot.negative}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              </details>
            )}

            {recipe.negativePrompt && (
              <div>
                <span className="text-xs font-medium text-[var(--text-secondary)] block mb-1.5">
                  负面提示词
                </span>
                <p className="text-xs font-mono-tabular leading-relaxed text-[var(--text-secondary)] break-words bg-[var(--bg-canvas)] p-3 rounded-lg border border-[var(--border-hairline)]">
                  {recipe.negativePrompt}
                </p>
              </div>
            )}

            <div className="pt-4 border-t border-[var(--border-hairline)] grid grid-cols-2 gap-x-4 gap-y-2 text-xs tabular-nums">
              <div>
                <span className="text-[var(--text-muted)] block">模型</span>
                <span className="font-mono-tabular break-all">{recipe.model}</span>
              </div>
              <div>
                <span className="text-[var(--text-muted)] block">方案</span>
                <span>{recipe.schemeName}</span>
              </div>
              <div>
                <span className="text-[var(--text-muted)] block">采样 / 步数 / CFG</span>
                <span className="font-mono-tabular">
                  {recipe.sampler} · {recipe.steps} · {recipe.scale}
                </span>
              </div>
              <div>
                <span className="text-[var(--text-muted)] block">尺寸 / Seed</span>
                <span className="font-mono-tabular">
                  {recipe.width}×{recipe.height} · {recipe.seed}
                </span>
              </div>
              <div>
                <span className="text-[var(--text-muted)] block">接入点</span>
                <span>{recipe.endpointName}</span>
              </div>
              <div>
                <span className="text-[var(--text-muted)] block">提示词模式</span>
                <span>{recipe.promptMode === 'tags' ? 'Danbooru 标签' : '自然语言'}</span>
              </div>
            </div>
          </div>

          <div className="p-4 pb-safe border-t border-[var(--border-hairline)] bg-[var(--bg-canvas)] space-y-2">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onRegenerateSame(illustration);
                }}
                className="h-11 px-3 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-xs font-medium flex items-center justify-center gap-1.5 transition-colors"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>同词重绘</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onRewritePrompt(illustration);
                }}
                className="h-11 px-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] text-xs font-medium flex items-center justify-center gap-1.5 hover:bg-[var(--bg-subtle)] transition-colors"
              >
                <Wand2 className="w-3.5 h-3.5" />
                <span>改词 / 重写</span>
              </button>
            </div>
            {onUseDirectRaw && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onUseDirectRaw(illustration);
                }}
                className="w-full h-10 px-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] text-xs font-medium flex items-center justify-center gap-1.5 hover:border-[var(--accent)] hover:text-[var(--accent)] transition-colors"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>用原文填入并修改重绘</span>
              </button>
            )}
            <div className="flex items-center justify-between gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onJumpToParagraph(illustration);
                }}
                className="min-h-[40px] px-2 text-xs text-[var(--text-secondary)] hover:text-[var(--accent)] flex items-center gap-1"
              >
                <ArrowUpRight className="w-3.5 h-3.5" />
                <span>回跳段落</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onSetAsCover(illustration);
                  setCoverSaved(true);
                  setTimeout(() => setCoverSaved(false), 1800);
                }}
                className="min-h-[40px] px-2 text-xs text-[var(--text-secondary)] hover:text-[var(--accent)] flex items-center gap-1"
              >
                <BookmarkCheck className="w-3.5 h-3.5" />
                <span>{coverSaved ? '已设为封面' : '设为封面'}</span>
              </button>
              <button
                type="button"
                onClick={handleDownload}
                className="min-h-[40px] px-2 text-xs text-[var(--text-secondary)] hover:text-[var(--accent)] flex items-center gap-1"
              >
                <Download className="w-3.5 h-3.5" />
                <span>下载</span>
              </button>
              {confirmDelete ? (
                <button
                  type="button"
                  onClick={() => {
                    onDelete(illustration.id);
                    onClose();
                  }}
                  className="min-h-[40px] px-2 text-xs font-medium text-[var(--danger)]"
                >
                  确认删除
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  aria-label="删除插画"
                  className="min-w-[40px] min-h-[40px] flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--danger)]"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
