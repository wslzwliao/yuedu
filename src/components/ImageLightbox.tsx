import { useEffect, useState } from 'react';
import {
  ArrowUpRight,
  BookmarkCheck,
  Copy,
  Download,
  FileText,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import type { CharacterCard, CharCaptionItem, Illustration, ImageScheme } from '../types';
import { buildDirectRawPrompt } from '../lib/directRawPrompt';

export interface LightboxRegeneratePayload {
  positivePrompt: string;
  negativePrompt: string;
  rawSelection: string;
  userWish?: string;
  charCaptions?: CharCaptionItem[];
}

interface ImageLightboxProps {
  illustration: Illustration | null;
  characters: CharacterCard[];
  schemes: ImageScheme[];
  bookTitle?: string;
  onClose: () => void;
  onRegenerate: (ill: Illustration, edits: LightboxRegeneratePayload) => void;
  onJumpToParagraph: (ill: Illustration) => void;
  onSetAsCover: (ill: Illustration) => void;
  onDelete: (id: string) => void;
}

export function ImageLightbox({
  illustration,
  characters,
  schemes,
  bookTitle,
  onClose,
  onRegenerate,
  onJumpToParagraph,
  onSetAsCover,
  onDelete,
}: ImageLightboxProps) {
  const [copied, setCopied] = useState(false);
  const [coverSaved, setCoverSaved] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [rawSelection, setRawSelection] = useState('');
  const [userWish, setUserWish] = useState('');
  const [positivePrompt, setPositivePrompt] = useState('');
  const [negativePrompt, setNegativePrompt] = useState('');
  const [charCaptions, setCharCaptions] = useState<CharCaptionItem[]>([]);
  const [inlineNotice, setInlineNotice] = useState('');

  useEffect(() => {
    setCopied(false);
    setCoverSaved(false);
    setConfirmDelete(false);
    setInlineNotice('');
    if (!illustration) return;
    setRawSelection(illustration.recipe.rawSelection || '');
    setUserWish(illustration.recipe.userWish || '');
    setPositivePrompt(illustration.recipe.positivePrompt || '');
    setNegativePrompt(illustration.recipe.negativePrompt || '');
    setCharCaptions(
      illustration.recipe.charCaptions
        ? illustration.recipe.charCaptions.map((slot) => ({ ...slot }))
        : []
    );
  }, [illustration]);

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
  const activeScheme = schemes.find((s) => s.name === recipe.schemeName) || schemes[0];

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
      await navigator.clipboard.writeText(positivePrompt);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleFillFromRaw = () => {
    const text = rawSelection.trim();
    if (!text) {
      setInlineNotice('原文为空，无法填入');
      return;
    }
    if (!activeScheme) {
      setPositivePrompt(text);
      setCharCaptions([]);
      setInlineNotice('已将原文填入正面提示词');
      return;
    }
    const matchedCards = characters.filter((c) => illustration.characterIds.includes(c.id));
    const direct = buildDirectRawPrompt({
      rawText: text,
      matchedChars: matchedCards,
      scheme: activeScheme,
      promptMode: recipe.promptMode,
      femaleFocus: false,
      userWish: userWish.trim(),
    });
    setPositivePrompt(direct.positivePrompt);
    if (!negativePrompt.trim() && direct.negativePrompt) {
      setNegativePrompt(direct.negativePrompt);
    }
    setCharCaptions([]);
    setInlineNotice(
      direct.truncated
        ? '已填入原文（已智能截断至完整句），可直接修改后重绘'
        : '已填入原文与关联角色外貌，可直接修改后重绘'
    );
  };

  const handleSubmitRegenerate = () => {
    const cleanPos = positivePrompt.trim();
    if (!cleanPos) {
      setInlineNotice('请先填写正面提示词或点“填入原文”');
      return;
    }
    const cleanSlots = charCaptions
      .map((slot) => ({
        ...slot,
        caption: slot.caption.trim(),
        ...(slot.negative?.trim() ? { negative: slot.negative.trim() } : { negative: undefined }),
        ...(slot.name?.trim() ? { name: slot.name.trim() } : { name: undefined }),
      }))
      .filter((slot) => slot.caption.length > 0);
    onClose();
    onRegenerate(illustration, {
      positivePrompt: cleanPos,
      negativePrompt: negativePrompt.trim(),
      rawSelection: rawSelection.trim(),
      userWish: userWish.trim() || undefined,
      ...(cleanSlots.length > 0 ? { charCaptions: cleanSlots } : {}),
    });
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
        <div className="relative bg-[#0e0e10] flex-1 min-h-[38vh] lg:min-h-0 flex items-center justify-center overflow-hidden">
          <img
            src={illustration.imageDataUrl}
            alt={rawSelection.slice(0, 60) || '小说插画'}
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

        {/* Inline prompt editor & recipe sidebar */}
        <div className="w-full lg:w-[400px] flex flex-col max-h-[62vh] lg:max-h-full border-t lg:border-t-0 lg:border-l border-[var(--border-hairline)]">
          <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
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
            </div>

            {/* Merged raw text + quick fill inline */}
            <label className="block space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[var(--text-secondary)]">原文</span>
                <button
                  type="button"
                  onClick={handleFillFromRaw}
                  className="text-xs text-[var(--accent)] hover:underline flex items-center gap-1 min-h-[28px]"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>填入正面词</span>
                </button>
              </div>
              <textarea
                rows={3}
                value={rawSelection}
                onChange={(e) => {
                  setRawSelection(e.target.value);
                  if (inlineNotice) setInlineNotice('');
                }}
                placeholder="对应小说段落原文..."
                className="w-full text-xs font-serif-editorial leading-relaxed text-[var(--text-primary)] bg-[var(--bg-canvas)] p-2.5 rounded-lg border border-[var(--border-hairline)] resize-y focus:outline-none focus:border-[var(--accent)]"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-[var(--text-secondary)]">画面要求（可选）</span>
              <textarea
                rows={2}
                value={userWish}
                onChange={(e) => setUserWish(e.target.value)}
                placeholder="例如：特写上半身、微风逆光..."
                className="w-full text-xs leading-relaxed text-[var(--text-primary)] bg-[var(--bg-canvas)] p-2.5 rounded-lg border border-[var(--border-hairline)] resize-y focus:outline-none focus:border-[var(--accent)]"
              />
            </label>

            <div className="pt-3 border-t border-[var(--border-hairline)] space-y-3">
              <label className="block space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[var(--text-secondary)]">正面提示词</span>
                  <button
                    type="button"
                    onClick={handleCopyPrompt}
                    className="text-xs text-[var(--accent)] hover:underline flex items-center gap-1 min-h-[28px]"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>{copied ? '已复制' : '复制'}</span>
                  </button>
                </div>
                <textarea
                  rows={5}
                  value={positivePrompt}
                  onChange={(e) => {
                    setPositivePrompt(e.target.value);
                    if (inlineNotice) setInlineNotice('');
                  }}
                  placeholder="直接在此修改正面提示词..."
                  className="w-full text-xs font-mono-tabular leading-relaxed text-[var(--text-primary)] bg-[var(--bg-canvas)] p-2.5 rounded-lg border border-[var(--border-hairline)] resize-y focus:outline-none focus:border-[var(--accent)]"
                />
              </label>

              {charCaptions.length > 0 && (
                <details className="text-xs bg-[var(--bg-canvas)] rounded-lg border border-[var(--border-hairline)] p-3" open>
                  <summary className="cursor-pointer font-medium text-[var(--text-secondary)]">
                    多角色独立槽位（{charCaptions.length} 人）
                  </summary>
                  <div className="mt-2.5 space-y-2.5">
                    {charCaptions.map((slot, idx) => (
                      <div key={idx} className="pt-2.5 first:pt-0 border-t first:border-t-0 border-[var(--border-hairline)] space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <input
                            type="text"
                            value={slot.name || ''}
                            onChange={(e) =>
                              setCharCaptions((prev) =>
                                prev.map((it, i) => (i === idx ? { ...it, name: e.target.value } : it))
                              )
                            }
                            placeholder={`角色 ${idx + 1}`}
                            className="flex-1 h-8 px-2 rounded-md bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-xs focus:outline-none focus:border-[var(--accent)]"
                          />
                          {slot.center && (
                            <span className="font-mono-tabular text-[11px] text-[var(--text-muted)] shrink-0">
                              ({slot.center.x.toFixed(2)}, {slot.center.y.toFixed(2)})
                            </span>
                          )}
                        </div>
                        <textarea
                          rows={2}
                          value={slot.caption}
                          onChange={(e) =>
                            setCharCaptions((prev) =>
                              prev.map((it, i) => (i === idx ? { ...it, caption: e.target.value } : it))
                            )
                          }
                          placeholder="该角色提示词..."
                          className="w-full font-mono-tabular text-[11px] leading-relaxed bg-[var(--bg-surface)] p-2 rounded-md border border-[var(--border-hairline)] resize-y focus:outline-none focus:border-[var(--accent)]"
                        />
                        <input
                          type="text"
                          value={slot.negative || ''}
                          onChange={(e) =>
                            setCharCaptions((prev) =>
                              prev.map((it, i) => (i === idx ? { ...it, negative: e.target.value } : it))
                            )
                          }
                          placeholder="可选：该角色负面词"
                          className="w-full h-8 px-2 rounded-md bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-[11px] font-mono-tabular focus:outline-none focus:border-[var(--accent)]"
                        />
                      </div>
                    ))}
                  </div>
                </details>
              )}

              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-[var(--text-secondary)] block">
                  负面提示词
                </span>
                <textarea
                  rows={2}
                  value={negativePrompt}
                  onChange={(e) => setNegativePrompt(e.target.value)}
                  placeholder="可选负面提示词..."
                  className="w-full text-xs font-mono-tabular leading-relaxed text-[var(--text-secondary)] bg-[var(--bg-canvas)] p-2.5 rounded-lg border border-[var(--border-hairline)] resize-y focus:outline-none focus:border-[var(--accent)]"
                />
              </label>

              {inlineNotice && (
                <p className="text-[11px] text-[var(--accent)] leading-relaxed">{inlineNotice}</p>
              )}
            </div>

            <div className="pt-3 border-t border-[var(--border-hairline)] grid grid-cols-2 gap-x-4 gap-y-2 text-xs tabular-nums">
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
            <button
              type="button"
              onClick={handleSubmitRegenerate}
              className="w-full h-11 px-4 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-sm font-medium flex items-center justify-center gap-1.5 transition-colors"
            >
              <RefreshCw className="w-4 h-4" />
              <span>重绘</span>
            </button>
            <div className="flex items-center justify-between gap-2 pt-0.5">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onJumpToParagraph(illustration);
                }}
                className="min-h-[38px] px-2 text-xs text-[var(--text-secondary)] hover:text-[var(--accent)] flex items-center gap-1"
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
                className="min-h-[38px] px-2 text-xs text-[var(--text-secondary)] hover:text-[var(--accent)] flex items-center gap-1"
              >
                <BookmarkCheck className="w-3.5 h-3.5" />
                <span>{coverSaved ? '已设为封面' : '设为封面'}</span>
              </button>
              <button
                type="button"
                onClick={handleDownload}
                className="min-h-[38px] px-2 text-xs text-[var(--text-secondary)] hover:text-[var(--accent)] flex items-center gap-1"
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
                  className="min-h-[38px] px-2 text-xs font-medium text-[var(--danger)]"
                >
                  确认删除
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  aria-label="删除插画"
                  className="min-w-[38px] min-h-[38px] flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--danger)]"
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
