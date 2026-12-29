import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  BookmarkCheck,
  Copy,
  Download,
  FileText,
  Languages,
  Loader2,
  RefreshCw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { CharacterCard, CharCaptionItem, Illustration, ImageScheme, OpenAiConfig } from '../types';
import { buildDirectRawPrompt } from '../lib/directRawPrompt';
import { joinPromptParts, splitFullPrompt } from '../lib/promptBuilder';
import { loadKV } from '../lib/db';
import type { LocalAiSettings } from '../lib/localAiPlugin';
import { hasChineseChars, translatePromptText, translateRawTextForPrompt } from '../lib/translator';
import {
  buildTwinTailCharacterChangeReview,
  type TwinTailCharacterChangeSelection,
} from '../lib/twinTailCharacterChanges';

export type LightboxRegenerateMode = 'direct' | 'thinking';

export interface LightboxRegeneratePayload {
  mode: LightboxRegenerateMode;
  positivePrompt: string;
  prefixPrompt?: string;
  bodyPrompt?: string;
  suffixPrompt?: string;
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
  openaiConfig?: OpenAiConfig;
  hasCloudAi?: boolean;
  onClose: () => void;
  onRegenerate: (ill: Illustration, edits: LightboxRegeneratePayload) => void;
  onJumpToParagraph: (ill: Illustration) => void;
  onSetAsCover: (ill: Illustration) => void;
  onDelete: (id: string) => void;
  lockedCharacterIds?: string[];
  characterLocksReady?: boolean;
  characterLocksLoadFailed?: boolean;
  onApplyTwinTailChanges?: (ill: Illustration, selections: TwinTailCharacterChangeSelection[]) => Promise<void>;
  onUndoTwinTailChanges?: (ill: Illustration) => Promise<void>;
}

export function ImageLightbox({
  illustration,
  characters,
  schemes,
  bookTitle,
  openaiConfig,
  hasCloudAi = false,
  onClose,
  onRegenerate,
  onJumpToParagraph,
  onSetAsCover,
  onDelete,
  lockedCharacterIds = [],
  characterLocksReady = true,
  characterLocksLoadFailed = false,
  onApplyTwinTailChanges,
  onUndoTwinTailChanges,
}: ImageLightboxProps) {
  const [copied, setCopied] = useState(false);
  const [coverSaved, setCoverSaved] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [rawSelection, setRawSelection] = useState('');
  const [userWish, setUserWish] = useState('');
  const [prefixPrompt, setPrefixPrompt] = useState('');
  const [bodyPrompt, setBodyPrompt] = useState('');
  const [suffixPrompt, setSuffixPrompt] = useState('');
  const [negativePrompt, setNegativePrompt] = useState('');
  const [charCaptions, setCharCaptions] = useState<CharCaptionItem[]>([]);
  const [inlineNotice, setInlineNotice] = useState('');
  const [localAiEnabled, setLocalAiEnabled] = useState(false);
  const [translatingField, setTranslatingField] = useState<'positive' | 'negative' | null>(null);
  const [fillingRaw, setFillingRaw] = useState(false);
  const [twinTailSelections, setTwinTailSelections] = useState<
    Record<number, { selected: boolean; targetId: string; createNew: boolean }>
  >({});
  const [applyingTwinTailChanges, setApplyingTwinTailChanges] = useState(false);

  useEffect(() => {
    setCopied(false);
    setCoverSaved(false);
    setConfirmDelete(false);
    setInlineNotice('');
    setTwinTailSelections({});
    if (!illustration) return;
    const matchedScheme =
      schemes.find((s) => s.name === illustration.recipe.schemeName) || schemes[0];
    const hasSplit =
      illustration.recipe.prefixPrompt !== undefined ||
      illustration.recipe.bodyPrompt !== undefined ||
      illustration.recipe.suffixPrompt !== undefined;
    const split = hasSplit
      ? {
          prefixPrompt: illustration.recipe.prefixPrompt || '',
          bodyPrompt: illustration.recipe.bodyPrompt || '',
          suffixPrompt: illustration.recipe.suffixPrompt || '',
        }
      : splitFullPrompt(illustration.recipe.positivePrompt || '', matchedScheme);
    setRawSelection(illustration.recipe.rawSelection || '');
    setUserWish(illustration.recipe.userWish || '');
    setPrefixPrompt(split.prefixPrompt);
    setBodyPrompt(split.bodyPrompt);
    setSuffixPrompt(split.suffixPrompt);
    setNegativePrompt(illustration.recipe.negativePrompt || '');
    setCharCaptions(
      illustration.recipe.charCaptions
        ? illustration.recipe.charCaptions.map((slot) => ({ ...slot }))
        : []
    );
    let alive = true;
    void loadKV<LocalAiSettings>('localAiSettings').then((settings) => {
      if (alive) setLocalAiEnabled(Boolean(settings?.enabled));
    });
    return () => {
      alive = false;
    };
  }, [illustration, schemes]);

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
  const storyboardChangesText =
    recipe.storyboardChanges === undefined
      ? ''
      : JSON.stringify(recipe.storyboardChanges, null, 2) || String(recipe.storyboardChanges);
  const characterChangeReview = buildTwinTailCharacterChangeReview(
    recipe.storyboardChanges,
    characters,
    illustration.bookId
  );
  const characterChangeUndoToken = recipe.twinTailCharacterChangeUndo;
  const handleApplyTwinTailChanges = async () => {
    if (!onApplyTwinTailChanges) return;
    const selections: TwinTailCharacterChangeSelection[] = characterChangeReview.flatMap(
      (item, itemIndex) => {
        const selection = twinTailSelections[itemIndex];
        if (!selection?.selected) return [];
        return [
          {
            itemIndex,
            confirmed: true,
            ...(item.matchStatus === 'matched' && item.matchedExistingId
              ? { targetCharacterId: item.matchedExistingId }
              : item.matchStatus === 'ambiguous' && selection.targetId
                ? { targetCharacterId: selection.targetId }
                : {}),
            ...(item.matchStatus === 'new'
              ? {
                  createNew: selection.createNew,
                  ...(selection.createNew
                    ? { newCharacterId: `twin-tail-${Date.now().toString(36)}-${itemIndex}` }
                    : {}),
                }
              : {}),
          },
        ];
      }
    );
    if (!selections.length) {
      setInlineNotice('请先勾选需要应用的角色变更');
      return;
    }
    setApplyingTwinTailChanges(true);
    try {
      await onApplyTwinTailChanges(illustration, selections);
    } finally {
      setApplyingTwinTailChanges(false);
    }
  };
  const handleUndoTwinTailChanges = async () => {
    if (!onUndoTwinTailChanges) return;
    setApplyingTwinTailChanges(true);
    try {
      await onUndoTwinTailChanges(illustration);
    } finally {
      setApplyingTwinTailChanges(false);
    }
  };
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
      const fullPrompt = joinPromptParts(prefixPrompt, bodyPrompt, suffixPrompt);
      await navigator.clipboard.writeText(fullPrompt);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleFillFromRaw = async () => {
    const text = rawSelection.trim();
    if (!text) {
      setInlineNotice('原文为空，无法填入');
      return;
    }
    setFillingRaw(true);
    setInlineNotice('');
    try {
      if (!activeScheme) {
        const translated = await translateRawTextForPrompt(text, openaiConfig);
        setBodyPrompt(translated.text);
        setCharCaptions([]);
        setInlineNotice(
          translated.translated
            ? '已将原文自动译成英文并填入中间正面词框'
            : '已将原文填入中间正面词框'
        );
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
      const translated = await translateRawTextForPrompt(direct.bodyPrompt, openaiConfig);
      setPrefixPrompt(activeScheme.prefixPrompt.trim());
      setBodyPrompt(translated.text);
      setSuffixPrompt(activeScheme.suffixPrompt.trim());
      if (!negativePrompt.trim() && direct.negativePrompt) {
        setNegativePrompt(direct.negativePrompt);
      }
      setCharCaptions([]);
      setInlineNotice(
        translated.translated
          ? direct.truncated
            ? '已将原文自动译成英文填入中间框（前置/后置词已保留独立），可直接修改后原词重绘'
            : '已将原文自动译成英文填入中间框并保留画师串/后置词，可直接原词重绘'
          : direct.truncated
            ? '已填入原文（已智能截断至完整句），可直接修改后重绘'
            : '已填入原文与关联角色外貌，可直接修改后重绘'
      );
    } finally {
      setFillingRaw(false);
    }
  };

  const getCleanSlots = () =>
    charCaptions
      .map((slot) => ({
        ...slot,
        caption: slot.caption.trim(),
        ...(slot.negative?.trim() ? { negative: slot.negative.trim() } : { negative: undefined }),
        ...(slot.name?.trim() ? { name: slot.name.trim() } : { name: undefined }),
      }))
      .filter((slot) => slot.caption.length > 0);

  const handleSubmitDirectRegenerate = () => {
    const cleanPrefix = prefixPrompt.trim();
    const cleanBody = bodyPrompt.trim();
    const cleanSuffix = suffixPrompt.trim();
    const cleanPos = joinPromptParts(cleanPrefix, cleanBody, cleanSuffix);
    if (!cleanPos) {
      setInlineNotice('请先填写正面提示词或点“填入正面词”');
      return;
    }
    const cleanSlots = getCleanSlots();
    onClose();
    onRegenerate(illustration, {
      mode: 'direct',
      positivePrompt: cleanPos,
      prefixPrompt: cleanPrefix,
      bodyPrompt: cleanBody,
      suffixPrompt: cleanSuffix,
      negativePrompt: negativePrompt.trim(),
      rawSelection: rawSelection.trim(),
      userWish: userWish.trim() || undefined,
      ...(cleanSlots.length > 0 ? { charCaptions: cleanSlots } : {}),
    });
  };

  const handleTranslateField = async (field: 'positive' | 'negative') => {
    const sourceText = (field === 'positive' ? bodyPrompt : negativePrompt).trim();
    if (!sourceText) {
      setInlineNotice(field === 'positive' ? '中间正面提示词为空，无法翻译' : '负面提示词为空，无法翻译');
      return;
    }
    const targetLang: 'zh' | 'en' = hasChineseChars(sourceText) ? 'en' : 'zh';
    setTranslatingField(field);
    setInlineNotice('');
    try {
      const result = await translatePromptText(sourceText, targetLang, openaiConfig);
      if (field === 'positive') setBodyPrompt(result.text);
      else setNegativePrompt(result.text);
      const via =
        result.backend === 'free-web'
          ? '免模型翻译'
          : result.backend === 'offline-dict'
            ? '离线词典'
            : result.backend === 'libretranslate'
              ? '独立翻译服务'
              : result.backend === 'local-ai'
                ? '本地模型'
                : '云端 AI';
      setInlineNotice(
        field === 'positive'
          ? `已通过${via}仅翻译中间提示词为${targetLang === 'en' ? '英文' : '中文'}（前后置词未改动）`
          : `已通过${via}译成${targetLang === 'en' ? '英文' : '中文'}`
      );
    } catch (err) {
      setInlineNotice(err instanceof Error ? err.message : '翻译失败，请检查配置里的翻译接口');
    } finally {
      setTranslatingField(null);
    }
  };

  const handleSubmitThinkingRegenerate = () => {
    if (!hasCloudAi && !localAiEnabled) {
      setInlineNotice('尚未配置 AI 接口或启用本地模型，请先前往配置，或使用“原词重绘”');
      return;
    }
    const cleanPrefix = prefixPrompt.trim();
    const cleanBody = bodyPrompt.trim();
    const cleanSuffix = suffixPrompt.trim();
    if (!rawSelection.trim() && !userWish.trim() && !cleanBody) {
      setInlineNotice('请先填写原文或画面要求后再使用智能重绘');
      return;
    }
    const cleanSlots = getCleanSlots();
    onClose();
    onRegenerate(illustration, {
      mode: 'thinking',
      positivePrompt: joinPromptParts(cleanPrefix, cleanBody, cleanSuffix),
      prefixPrompt: cleanPrefix,
      bodyPrompt: cleanBody,
      suffixPrompt: cleanSuffix,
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
                  disabled={fillingRaw}
                  onClick={() => void handleFillFromRaw()}
                  className="text-xs text-[var(--accent)] hover:underline flex items-center gap-1 min-h-[28px] disabled:opacity-50"
                >
                  {fillingRaw ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <FileText className="w-3.5 h-3.5" />
                  )}
                  <span>{fillingRaw ? '翻译填入中…' : '填入正面词'}</span>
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
              {Boolean(
                recipe.fallbackReason ||
                  (recipe.presetName &&
                    /原文直发|提炼兜底|提炼失败|未配LLM/.test(recipe.presetName))
              ) && (
                <div className="flex items-start gap-2 p-2.5 rounded-lg border border-amber-500/40 bg-amber-500/10 text-xs text-amber-800 dark:text-amber-200 leading-relaxed">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                  <div className="min-w-0 space-y-0.5">
                    <p className="font-medium">
                      本次返回异常，已回退使用原文（未采用 AI 提炼提示词）
                    </p>
                    <p className="text-[11px] opacity-90 break-words">
                      原因：{recipe.fallbackReason || recipe.presetName}
                    </p>
                  </div>
                </div>
              )}

              <label className="block space-y-1">
                <span className="text-xs font-medium text-[var(--text-muted)]">
                  前置词 / 画师串（翻译不改动）
                </span>
                <textarea
                  rows={2}
                  value={prefixPrompt}
                  onChange={(e) => {
                    setPrefixPrompt(e.target.value);
                    if (inlineNotice) setInlineNotice('');
                  }}
                  placeholder="可选：画师串、风格前缀..."
                  className="w-full text-xs font-mono-tabular leading-relaxed text-[var(--text-secondary)] bg-[var(--bg-canvas)]/70 p-2 rounded-lg border border-[var(--border-hairline)] resize-y focus:outline-none focus:border-[var(--accent)]"
                />
              </label>

              <label className="block space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[var(--text-secondary)]">
                    正面提示词（主体 · 仅翻译此框）
                  </span>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      disabled={translatingField !== null}
                      onClick={() => void handleTranslateField('positive')}
                      className="text-xs text-[var(--text-secondary)] hover:text-[var(--accent)] flex items-center gap-1 min-h-[28px] disabled:opacity-50"
                    >
                      {translatingField === 'positive' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Languages className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {translatingField === 'positive'
                          ? '翻译中'
                          : hasChineseChars(bodyPrompt)
                            ? '译成英文'
                            : '译成中文'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={handleCopyPrompt}
                      className="text-xs text-[var(--accent)] hover:underline flex items-center gap-1 min-h-[28px]"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>{copied ? '已复制' : '复制全部'}</span>
                    </button>
                  </div>
                </div>
                <textarea
                  rows={4}
                  value={bodyPrompt}
                  onChange={(e) => {
                    setBodyPrompt(e.target.value);
                    if (inlineNotice) setInlineNotice('');
                  }}
                  placeholder="直接在此修改主体画面提示词..."
                  className="w-full text-xs font-mono-tabular leading-relaxed text-[var(--text-primary)] bg-[var(--bg-canvas)] p-2.5 rounded-lg border border-[var(--border-hairline)] resize-y focus:outline-none focus:border-[var(--accent)]"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-medium text-[var(--text-muted)]">
                  后置提示词 / 质量词（翻译不改动）
                </span>
                <textarea
                  rows={2}
                  value={suffixPrompt}
                  onChange={(e) => {
                    setSuffixPrompt(e.target.value);
                    if (inlineNotice) setInlineNotice('');
                  }}
                  placeholder="可选：质量词、后置收尾词..."
                  className="w-full text-xs font-mono-tabular leading-relaxed text-[var(--text-secondary)] bg-[var(--bg-canvas)]/70 p-2 rounded-lg border border-[var(--border-hairline)] resize-y focus:outline-none focus:border-[var(--accent)]"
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
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[var(--text-secondary)]">
                    负面提示词
                  </span>
                  <button
                    type="button"
                    disabled={translatingField !== null}
                    onClick={() => void handleTranslateField('negative')}
                    className="text-xs text-[var(--text-secondary)] hover:text-[var(--accent)] flex items-center gap-1 min-h-[28px] disabled:opacity-50"
                  >
                    {translatingField === 'negative' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Languages className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {translatingField === 'negative'
                        ? '翻译中'
                        : hasChineseChars(negativePrompt)
                          ? '译成英文'
                          : '译成中文'}
                    </span>
                  </button>
                </div>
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

            {recipe.storyboardBatchId && (
              <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[var(--text-secondary)]">双马尾分镜</span>
                  <span className="text-xs font-mono-tabular text-[var(--accent)]">
                    {recipe.storyboardFrameLabel || `P${(recipe.storyboardFrameIndex ?? 0) + 1}`}
                    {typeof recipe.storyboardFrameCount === 'number'
                      ? ` / ${recipe.storyboardFrameCount}`
                      : ''}
                  </span>
                </div>
                {storyboardChangesText && (
                  <details className="pt-1">
                    <summary className="cursor-pointer text-xs text-[var(--text-secondary)]">
                      查看本组 changes 审核与原始数据
                    </summary>
                    <p className="mt-2 text-[11px] leading-relaxed text-[var(--text-muted)]">
                      以下为待审核预览，不会自动修改角色卡。只有唯一精确匹配才标记为已有角色；有歧义的匹配必须人工处理。
                    </p>
                    {characterChangeReview.length > 0 && (
                      <div className="mt-2 space-y-2">
                        <div className="text-[11px] font-medium text-[var(--text-secondary)]">
                          角色资料变更预览（{characterChangeReview.length}）
                        </div>
                        {characterChangeReview.map((item, index) => {
                          const selection = twinTailSelections[index] || {
                            selected: false,
                            targetId: item.matchCandidates[0]?.id || '',
                            createNew: false,
                          };
                          const targetId =
                            item.matchStatus === 'matched'
                              ? item.matchedExistingId
                              : item.matchStatus === 'ambiguous'
                                ? selection.targetId
                                : '';
                          const locked = Boolean(targetId && lockedCharacterIds.includes(targetId));
                          return (
                            <div
                              key={`${item.name}-${index}`}
                              className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-2 space-y-1.5"
                            >
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-xs font-medium">{item.name}</span>
                                <span className="text-[10px] text-[var(--text-muted)]">
                                  {item.matchStatus === 'matched'
                                    ? `精确匹配：${item.matchCandidates[0]?.name || '已有角色'}`
                                    : item.matchStatus === 'ambiguous'
                                      ? '需要手动选择已有角色'
                                      : '新角色候选'}
                                </span>
                              </div>
                              {item.matchStatus === 'ambiguous' && (
                                <select
                                  value={selection.targetId}
                                  onChange={(event) =>
                                    setTwinTailSelections((prev) => ({
                                      ...prev,
                                      [index]: { ...selection, targetId: event.target.value },
                                    }))
                                  }
                                  className="w-full h-9 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-xs"
                                >
                                  <option value="">选择要匹配的角色</option>
                                  {item.matchCandidates.map((candidate) => (
                                    <option key={candidate.id} value={candidate.id}>
                                      {candidate.name}
                                    </option>
                                  ))}
                                </select>
                              )}
                              {item.matchStatus === 'new' ? (
                                <label className="flex items-center gap-2 text-[11px]">
                                  <input
                                    type="checkbox"
                                    checked={selection.createNew}
                                    disabled={!characterLocksReady}
                                    onChange={(event) =>
                                      setTwinTailSelections((prev) => ({
                                        ...prev,
                                        [index]: {
                                          ...selection,
                                          selected: event.target.checked,
                                          createNew: event.target.checked,
                                        },
                                      }))
                                    }
                                  />
                                  明确确认新建这个角色
                                </label>
                              ) : (
                                <label className="flex items-center gap-2 text-[11px]">
                                  <input
                                    type="checkbox"
                                    checked={selection.selected}
                                    disabled={
                                      !characterLocksReady ||
                                      locked ||
                                      (item.matchStatus === 'ambiguous' && !selection.targetId)
                                    }
                                    onChange={(event) =>
                                      setTwinTailSelections((prev) => ({
                                        ...prev,
                                        [index]: { ...selection, selected: event.target.checked },
                                      }))
                                    }
                                  />
                                  确认将变更应用到此角色
                                </label>
                              )}
                              {!characterLocksReady && (
                                <p className="text-[11px] text-[var(--text-muted)]">
                                  {characterLocksLoadFailed
                                    ? '读取角色记忆锁定状态失败，请关闭并重新打开图片详情后重试。'
                                    : '正在读取角色记忆锁定状态，读取完成前不能应用变更。'}
                                </p>
                              )}
                              {locked && (
                                <p className="text-[11px] text-amber-600">
                                  连续性记忆已锁定，请先到「配置 → 角色卡 → 当前小说 → 连续性记忆」解锁。
                                </p>
                              )}
                              {item.aliases.length > 0 && (
                                <p className="text-[11px] text-[var(--text-secondary)]">
                                  别名：{item.aliases.join('、')}
                                </p>
                              )}
                              {item.appearanceTags && (
                                <p className="text-[11px] break-words">外貌：{item.appearanceTags}</p>
                              )}
                              {item.gender && <p className="text-[11px]">性别：{item.gender}</p>}
                              {item.personality && (
                                <p className="text-[11px] break-words">性格：{item.personality}</p>
                              )}
                              {item.history && (
                                <p className="text-[11px] break-words">经历：{item.history}</p>
                              )}
                              {item.status && (
                                <p className="text-[11px] break-words">状态：{item.status}</p>
                              )}
                              {item.note && (
                                <p className="text-[11px] break-words">备注：{item.note}</p>
                              )}
                            </div>
                          );
                        })}
                        {onApplyTwinTailChanges && !characterChangeUndoToken && (
                          <button
                            type="button"
                            disabled={applyingTwinTailChanges || !characterLocksReady}
                            onClick={() => void handleApplyTwinTailChanges()}
                            className="w-full h-9 rounded-md bg-[var(--accent)] text-white text-xs font-medium disabled:opacity-50"
                          >
                            {applyingTwinTailChanges ? '正在应用…' : '应用已确认的角色变更'}
                          </button>
                        )}
                        {Boolean(characterChangeUndoToken) && (
                          <p className="text-[11px] text-[var(--text-secondary)]">
                            本组分镜的角色变更已统一应用，避免在其他分镜重复写入。
                          </p>
                        )}
                        {Boolean(characterChangeUndoToken) && onUndoTwinTailChanges && (
                          <button
                            type="button"
                            disabled={applyingTwinTailChanges}
                            onClick={() => void handleUndoTwinTailChanges()}
                            className="w-full h-9 rounded-md border border-[var(--border-hairline)] text-xs disabled:opacity-50"
                          >
                            撤销本次角色资料应用
                          </button>
                        )}
                      </div>
                    )}
                    <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-md bg-[var(--bg-canvas)] p-2 text-[10px] leading-relaxed">
                      {storyboardChangesText}
                    </pre>
                  </details>
                )}
              </div>
            )}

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
                <span>{recipe.promptMode === 'tags' ? '仅 Tag' : 'Tag + 自然语言'}</span>
              </div>
            </div>
          </div>

          <div className="p-4 pb-safe border-t border-[var(--border-hairline)] bg-[var(--bg-canvas)] space-y-2">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={handleSubmitDirectRegenerate}
                title="沿用下方正负面提示词直接重绘，不调用 AI 重写"
                className="h-11 px-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:border-[var(--accent)] hover:text-[var(--accent)] text-[var(--text-primary)] text-sm font-medium flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors"
              >
                <RefreshCw className="w-4 h-4 shrink-0" />
                <span>原词重绘</span>
              </button>
              <button
                type="button"
                onClick={handleSubmitThinkingRegenerate}
                title="根据原文与画面要求重新生成提示词后再重绘"
                className="h-11 px-3 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-sm font-medium flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors"
              >
                <Sparkles className="w-4 h-4 shrink-0" />
                <span>智能重绘</span>
              </button>
            </div>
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
