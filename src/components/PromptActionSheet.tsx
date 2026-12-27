import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Loader2, Plus, Replace, Sparkles, Trash2, X } from 'lucide-react';
import {
  combineFullPrompt,
  compilePresetMessages,
  isV4PlusModel,
  matchCharactersInText,
  parseLlmPromptOutput,
  resolveDimensions,
} from '../lib/promptBuilder';
import type {
  AspectPreset,
  Book,
  Chapter,
  CharacterCard,
  CharCaptionItem,
  ImageEndpoint,
  ImageScheme,
  OpenAiConfig,
  PromptMode,
  PromptPreset,
  ReplaceRule,
} from '../types';
import { applyOutputReplaceRules, stripCustomXmlTags, transformNovelText } from '../lib/textEngine';
import { DEFAULT_STRIP_TAGS, isNaturalLanguageModel } from '../defaults';
import { type AuditFilterConfig, type AuditRuleAction, type ContentFilterMode } from '../lib/auditFilter';
import { loadAuditFilterConfig, saveAuditFilterConfig, prepareReaderPromptMessages, parseAuditFilterConfig, serializeAuditFilterConfig } from '../lib/auditFilterReaderAdapter';
import { buildDirectRawPrompt } from '../lib/directRawPrompt';
import { createRunRecord, finishRunRecord, loadRunHistory, saveRunHistory } from '../lib/runHistory';

export interface ParagraphTarget {
  book: Book;
  chapter: Chapter;
  paragraphIndex: number;
  initialSelectedText?: string;
  autoExtract?: boolean;
  initialPositivePrompt?: string;
  initialNegativePrompt?: string;
  initialCharCaptions?: CharCaptionItem[];
  initialUserWish?: string;
  initialCharacterIds?: string[];
  initialSeed?: number;
  initialUseDirectRaw?: boolean;
}

interface PromptActionSheetProps {
  target: ParagraphTarget | null;
  endpoints: ImageEndpoint[];
  openaiConfig: OpenAiConfig;
  presets: PromptPreset[];
  schemes: ImageScheme[];
  characters: CharacterCard[];
  replaceRules: ReplaceRule[];
  defaultPresetId: string;
  defaultSchemeId: string;
  defaultEndpointId: string;
  onClose: () => void;
  onEnqueueImage: (payload: {
    bookId: string;
    chapterId: string;
    chapterIndex: number;
    chapterTitle: string;
    paragraphIndex: number;
    endpointId: string;
    endpointName: string;
    characterIds: string[];
    positivePrompt: string;
    negativePrompt: string;
    charCaptions?: CharCaptionItem[];
    schemeName: string;
    model: string;
    sampler: string;
    steps: number;
    scale: number;
    width: number;
    height: number;
    noiseSchedule: string;
    seed?: number;
    rawSelection: string;
    contextSnippet: string;
    promptMode: PromptMode;
    presetName?: string;
    userWish?: string;
  }) => void;
  onQuickAddReplaceRule: (pattern: string, bookId: string) => void;
  onJumpToConfig: () => void;
}

export function PromptActionSheet({
  target,
  endpoints,
  openaiConfig,
  presets,
  schemes,
  characters,
  replaceRules,
  defaultPresetId,
  defaultSchemeId,
  defaultEndpointId,
  onClose,
  onEnqueueImage,
  onQuickAddReplaceRule,
  onJumpToConfig,
}: PromptActionSheetProps) {
  const [presetId, setPresetId] = useState(defaultPresetId);
  const [schemeId, setSchemeId] = useState(defaultSchemeId);
  const [endpointId, setEndpointId] = useState(defaultEndpointId);
  const [promptMode, setPromptMode] = useState<PromptMode>(openaiConfig.promptMode);
  const [selectedCharIds, setSelectedCharIds] = useState<string[]>([]);
  const [positivePrompt, setPositivePrompt] = useState('');
  const [negativePrompt, setNegativePrompt] = useState('');
  const [charCaptions, setCharCaptions] = useState<CharCaptionItem[]>([]);
  const [aspectOverride, setAspectOverride] = useState<AspectPreset | 'scheme'>('scheme');
  const [seedInput, setSeedInput] = useState('');
  const [thinking, setThinking] = useState('');
  const [showMessagesPreview, setShowMessagesPreview] = useState(false);
  const [selectionText, setSelectionText] = useState('');
  const [userWish, setUserWish] = useState('');
  const [lastExtractedSignature, setLastExtractedSignature] = useState('');
  const [readyTargetKey, setReadyTargetKey] = useState<string | null>(null);
  const [llmLoading, setLlmLoading] = useState(false);
  const [error, setError] = useState('');
  const [auditConfig, setAuditConfig] = useState<AuditFilterConfig>(() => loadAuditFilterConfig());
  const [auditSummary, setAuditSummary] = useState('');
  const [auditPreview, setAuditPreview] = useState('');
  const [auditRuleAction, setAuditRuleAction] = useState<AuditRuleAction>(() => loadAuditFilterConfig().rules[0]?.action || 'block');
  const [auditRulesText, setAuditRulesText] = useState(() => loadAuditFilterConfig().rules.map((rule) => rule.pattern).join('\n'));
  const [auditPasteOpen, setAuditPasteOpen] = useState(false);
  const [auditPasteText, setAuditPasteText] = useState('');
  const autoExtractKeyRef = useRef<string | null>(null);

  const updateAuditLexicon = (
    key: keyof AuditFilterConfig['lexicon'],
    patch: { enabled?: boolean; action?: AuditRuleAction; terms?: string[] }
  ) => {
    const current = auditConfig.lexicon;
    const lexicon = {
      age: key === 'age' ? { ...current.age, ...patch } : current.age,
      school: key === 'school' ? { ...current.school, ...patch } : current.school,
      occupation: key === 'occupation' ? { ...current.occupation, ...patch } : current.occupation,
      sensitive: key === 'sensitive' ? { ...current.sensitive, ...patch } : current.sensitive,
    };
    const next = { ...auditConfig, lexicon };
    setAuditConfig(next);
    saveAuditFilterConfig(next);
  };

  const applyAuditLexiconPreset = (preset: 'light' | 'standard' | 'strict') => {
    const current = auditConfig.lexicon;
    const next = {
      ...auditConfig,
      lexicon: {
        age: { ...current.age, enabled: true, action: 'block' as const },
        school: { ...current.school, enabled: true, action: preset === 'strict' ? 'block' as const : 'flag' as const },
        occupation: { ...current.occupation, enabled: true, action: 'flag' as const },
        sensitive: { ...current.sensitive, enabled: true, action: preset === 'light' ? 'flag' as const : 'block' as const },
      },
    };
    setAuditConfig(next);
    saveAuditFilterConfig(next);
  };

  useEffect(() => {
    if (!target) return;
    const latest = loadAuditFilterConfig();
    setAuditConfig(latest);
    setAuditRulesText(latest.rules.map((rule) => rule.pattern).join('\n'));
    setAuditRuleAction(latest.rules[0]?.action || 'block');
  }, [target]);

  const hasAdvancedAuditRules = useMemo(() => {
    if (auditConfig.rules.length === 0) return false;
    const firstAction = auditConfig.rules[0].action;
    return auditConfig.rules.some(
      (r) => r.kind === 'regex' || !r.enabled || r.action !== firstAction || (r.name && r.name !== r.pattern)
    );
  }, [auditConfig.rules]);

  const availableCharacters = useMemo(() => {
    if (!target) return [];
    return characters.filter((c) => !c.bookId || c.bookId === target.book.id);
  }, [characters, target]);

  const stripTags = openaiConfig.customStripTags ?? DEFAULT_STRIP_TAGS;

  const fullParagraphText = target
    ? stripCustomXmlTags(
        transformNovelText(
          target.chapter.paragraphs[target.paragraphIndex] || '',
          replaceRules,
          target.book.conversionMode,
          target.book.id,
          true
        ),
        stripTags
      )
    : '';

  const rawSelection = selectionText.trim() || fullParagraphText;

  const targetKey = target
    ? `${target.book.id}:${target.chapter.id}:${target.paragraphIndex}:${target.initialSelectedText || ''}:${target.initialPositivePrompt || ''}:${target.initialUserWish || ''}:${target.initialCharCaptions?.length || 0}:${target.autoExtract ? '1' : '0'}:${target.initialUseDirectRaw ? '1' : '0'}`
    : null;

  const contextSnippet = useMemo(() => {
    if (!target) return '';
    const start = Math.max(0, target.paragraphIndex - openaiConfig.contextBefore);
    const end = Math.min(
      target.chapter.paragraphs.length - 1,
      target.paragraphIndex + openaiConfig.contextAfter
    );
    const lines: string[] = [];
    for (let i = start; i <= end; i += 1) {
      if (i === target.paragraphIndex) continue;
      const t = stripCustomXmlTags(
        transformNovelText(
          target.chapter.paragraphs[i],
          replaceRules,
          target.book.conversionMode,
          target.book.id,
          true
        ),
        stripTags
      );
      if (t) lines.push(t);
    }
    return lines.join('\n');
  }, [target, openaiConfig.contextBefore, openaiConfig.contextAfter, replaceRules, stripTags]);

  useEffect(() => {
    if (!target || !targetKey) {
      setReadyTargetKey(null);
      autoExtractKeyRef.current = null;
      return;
    }
    const nextPresetId = target.book.defaultPresetId || defaultPresetId || presets[0]?.id || '';
    const initialSchemeId = target.book.defaultSchemeId || defaultSchemeId || schemes[0]?.id || '';
    const matchedScheme = schemes.find((s) => s.id === initialSchemeId);
    const nextSelection = (target.initialSelectedText || '').trim() || fullParagraphText;

    setPresetId(nextPresetId);
    setSchemeId(initialSchemeId);
    setEndpointId(
      matchedScheme?.endpointId || defaultEndpointId || endpoints[0]?.id || ''
    );
    setPromptMode(
      matchedScheme?.preferredPromptMode ||
        (matchedScheme && isNaturalLanguageModel(matchedScheme.model)
          ? 'natural'
          : openaiConfig.promptMode)
    );
    const nextWish = (target.initialUserWish || '').trim();
    setSelectionText(nextSelection);
    setUserWish(nextWish);
    setLastExtractedSignature(`${nextSelection.trim()}\n__WISH__\n${nextWish}`);
    setPositivePrompt(target.initialPositivePrompt || '');
    setNegativePrompt(target.initialNegativePrompt || matchedScheme?.negativePrompt || '');
    setCharCaptions(
      target.initialCharCaptions ? target.initialCharCaptions.map((s) => ({ ...s })) : []
    );
    setAspectOverride('scheme');
    setSeedInput(typeof target.initialSeed === 'number' ? String(target.initialSeed) : '');
    setThinking('');
    setError('');
    setShowMessagesPreview(false);

    let resolvedCharIds: string[];
    if (target.initialCharacterIds) {
      resolvedCharIds = target.initialCharacterIds;
      setSelectedCharIds(resolvedCharIds);
    } else {
      const matched = matchCharactersInText(
        `${nextSelection}\n${contextSnippet}`,
        characters,
        target.book.id
      );
      resolvedCharIds = matched.map((c) => c.id);
      setSelectedCharIds(resolvedCharIds);
    }
    if (target.initialUseDirectRaw && matchedScheme) {
      const modeForDirect: PromptMode =
        matchedScheme.preferredPromptMode ||
        (isNaturalLanguageModel(matchedScheme.model) ? 'natural' : openaiConfig.promptMode);
      const matchedCards = characters.filter(
        (c) => (!c.bookId || c.bookId === target.book.id) && resolvedCharIds.includes(c.id)
      );
      const direct = buildDirectRawPrompt({
        rawText: nextSelection,
        matchedChars: matchedCards,
        scheme: matchedScheme,
        promptMode: modeForDirect,
        femaleFocus: false,
        userWish: nextWish,
      });
      setPositivePrompt(direct.bodyPrompt);
      setNegativePrompt(direct.negativePrompt || matchedScheme.negativePrompt || '');
      setCharCaptions([]);
      setError('已按选中段原文填入，可直接修改内容后加入队列生图。');
    }
    setReadyTargetKey(targetKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetKey]);

  const activePreset = presets.find((p) => p.id === presetId) || presets[0];
  const activeScheme = schemes.find((s) => s.id === schemeId) || schemes[0];
  const activeEndpoint =
    endpoints.find((e) => e.id === endpointId && e.enabled) ||
    endpoints.find((e) => e.enabled) ||
    endpoints[0];

  const chosenCharacters = useMemo(
    () => availableCharacters.filter((c) => selectedCharIds.includes(c.id)),
    [availableCharacters, selectedCharIds]
  );

  const currentSourceSignature = `${rawSelection.trim()}\n__WISH__\n${userWish.trim()}`;
  const sourceDirty = Boolean(positivePrompt.trim()) && currentSourceSignature !== lastExtractedSignature;

  const compiledMessages = useMemo(() => {
    if (!activePreset || !activeScheme || !target) return [];
    const base = compilePresetMessages({
      preset: activePreset,
      promptMode,
      selection: rawSelection,
      context: contextSnippet,
      matchedCharacters: chosenCharacters,
      scheme: activeScheme,
    });
    const wish = userWish.trim();
    if (!wish) return base;
    return [
      ...base,
      {
        role: 'system' as const,
        content: [
          '【最高优先级画面指令｜用户明确指定】',
          '用户希望本张画面重点呈现以下内容，其权重高于前文预设的默认选景、构图与氛围倾向；请在不偏离既定 JSON 输出结构的前提下，优先围绕用户要求安排镜头、景别、站位、动作、表情与光影细节：',
          wish,
        ].join('\n'),
      },
    ];
  }, [activePreset, activeScheme, target, promptMode, rawSelection, contextSnippet, chosenCharacters, userWish]);

  const enqueueNow = useCallback(
    (
      posText: string,
      negText: string,
      suggestedAspect?: AspectPreset,
      overrideSlots?: CharCaptionItem[]
    ) => {
      if (!target) return;
      if (!activeScheme || !activeEndpoint) {
        setError('请先在配置中设置生图接入点和画风方案');
        return;
      }
      const basePrompt = posText.trim();
      if (!basePrompt) {
        setError('请先提炼或填写正面提示词');
        return;
      }

      // If user didn't already include the scheme suffix (e.g. rewriting an existing full prompt), combine cleanly
      const finalPositive =
        target.initialPositivePrompt && posText === target.initialPositivePrompt
          ? basePrompt
          : combineFullPrompt(basePrompt, activeScheme);

      const finalNegative = negText.trim() || activeScheme.negativePrompt;
      const effectiveScheme =
        aspectOverride !== 'scheme'
          ? { ...activeScheme, aspect: aspectOverride }
          : activeScheme;
      const dims = resolveDimensions(effectiveScheme, suggestedAspect);
      const parsedSeed = seedInput.trim() === '' ? undefined : Number(seedInput.trim());

      const sourceSlots = overrideSlots ?? charCaptions;
      const cleanSlots = sourceSlots
        .map((s) => ({
          ...s,
          caption: s.caption.trim(),
          ...(s.negative?.trim() ? { negative: s.negative.trim() } : { negative: undefined }),
          ...(s.name?.trim() ? { name: s.name.trim() } : { name: undefined }),
        }))
        .filter((s) => s.caption.length > 0);

      onEnqueueImage({
        bookId: target.book.id,
        chapterId: target.chapter.id,
        chapterIndex: target.chapter.index,
        chapterTitle: target.chapter.title,
        paragraphIndex: target.paragraphIndex,
        endpointId: activeEndpoint.id,
        endpointName: activeEndpoint.name,
        characterIds: selectedCharIds,
        positivePrompt: finalPositive,
        negativePrompt: finalNegative,
        ...(cleanSlots.length > 0 ? { charCaptions: cleanSlots } : {}),
        schemeName: activeScheme.name,
        model: activeScheme.model,
        sampler: activeScheme.sampler,
        steps: activeScheme.steps,
        scale: activeScheme.scale,
        width: dims.width,
        height: dims.height,
        noiseSchedule: activeScheme.noiseSchedule,
        seed: parsedSeed !== undefined && Number.isFinite(parsedSeed) ? parsedSeed : undefined,
        rawSelection,
        contextSnippet,
        promptMode,
        presetName: activePreset?.name,
        ...(userWish.trim() ? { userWish: userWish.trim() } : {}),
      });
      onClose();
    },
    [
      target,
      activeScheme,
      activeEndpoint,
      aspectOverride,
      seedInput,
      charCaptions,
      onEnqueueImage,
      selectedCharIds,
      rawSelection,
      contextSnippet,
      promptMode,
      activePreset?.name,
      userWish,
      onClose,
    ]
  );

  const handleExtractPrompt = useCallback(async (autoEnqueueAfter = false) => {
    setError('');
    if (!openaiConfig.baseUrl.trim() || !openaiConfig.model.trim() || compiledMessages.length === 0) {
      if (activeScheme && rawSelection.trim()) {
        const direct = buildDirectRawPrompt({
          rawText: rawSelection,
          matchedChars: chosenCharacters,
          scheme: activeScheme,
          promptMode,
          femaleFocus: false,
          userWish: userWish.trim(),
        });
        setPositivePrompt(direct.bodyPrompt);
        const fallbackNeg = negativePrompt.trim() || direct.negativePrompt;
        setNegativePrompt(fallbackNeg);
        setCharCaptions([]);
        setLastExtractedSignature(currentSourceSignature);
        setError(
          !openaiConfig.baseUrl.trim() || !openaiConfig.model.trim()
            ? '未配置 AI 提炼接口，已自动填入选中段原文，可修改后直接生图'
            : '当前无可用提示词预设，已自动填入选中段原文，可修改后直接生图'
        );
        if (autoEnqueueAfter) {
          enqueueNow(direct.bodyPrompt, fallbackNeg, undefined, []);
        }
        return;
      }
      setError(
        !openaiConfig.baseUrl.trim() || !openaiConfig.model.trim()
          ? '请先在“配置”中填写 AI 接口 Base URL 和模型名称'
          : '请先在配置中添加提示词预设和画风方案'
      );
      return;
    }
    setLlmLoading(true);
    const filteredRequest = prepareReaderPromptMessages(compiledMessages, auditConfig);
    const runStart = createRunRecord(loadRunHistory(), {
      kind: 'illustration-prompt', bookId: target?.book.id, chapterId: target?.chapter.id,
      model: openaiConfig.model, endpoint: openaiConfig.baseUrl, inputPreview: rawSelection,
    });
    saveRunHistory(runStart.history);
    try {
      setAuditSummary(filteredRequest.summary);
      let parsed = parseLlmPromptOutput('', stripTags);
      let lastErr = '';
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const res = await fetch('/api/proxy/openai', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            baseUrl: openaiConfig.baseUrl,
            protocol: openaiConfig.protocol || 'openai',
            apiKey: openaiConfig.apiKey,
            model: openaiConfig.model,
            messages: filteredRequest.messages,
            temperature: openaiConfig.temperature,
            maxTokens: Math.max(openaiConfig.maxTokens || 1600, 1800 + attempt * 600),
            reasoningEffort: openaiConfig.reasoningEffort || '',
            jsonMode: Boolean(openaiConfig.jsonMode),
          }),
        });
        const data = (await res.json()) as { content?: string; error?: string };
        if (!res.ok) {
          lastErr = data.error || `提炼失败 (${res.status})`;
          if (attempt === 0 && (res.status >= 500 || lastErr.includes('空'))) continue;
          throw new Error(lastErr);
        }
        parsed = parseLlmPromptOutput(filteredRequest.restoreText(data.content || ''), stripTags);
        if (parsed.rejectedReason) {
          throw new Error(parsed.rejectedReason);
        }
        if (parsed.positive) break;
        lastErr = '模型返回了空内容（空回），正在重试或请切换模型';
      }
      if (!parsed.positive) {
        throw new Error(lastErr || '模型返回为空（空回），请重试或切换模型');
      }
      const bookId = target?.book.id || '__global__';
      const cleanedPositive = applyOutputReplaceRules(parsed.positive, replaceRules, bookId);
      const cleanedNegative = applyOutputReplaceRules(parsed.negative, replaceRules, bookId);
      const cleanedSlots = (parsed.charCaptions || [])
        .map((slot) => ({
          ...slot,
          caption: applyOutputReplaceRules(slot.caption, replaceRules, bookId),
          ...(slot.negative
            ? { negative: applyOutputReplaceRules(slot.negative, replaceRules, bookId) }
            : {}),
        }))
        .filter((slot) => slot.caption.trim().length > 0);
      setPositivePrompt(cleanedPositive);
      const mergedNeg = [activeScheme?.negativePrompt || '', cleanedNegative]
        .map((s) => s.trim())
        .filter(Boolean)
        .join(', ');
      setNegativePrompt(mergedNeg);
      setCharCaptions(cleanedSlots);
      setLastExtractedSignature(currentSourceSignature);
      setThinking(parsed.thinking || '');
      if (parsed.aspect && aspectOverride === 'scheme' && activeScheme?.aspect === 'auto') {
        setAspectOverride(parsed.aspect);
      }
      if (autoEnqueueAfter) {
        enqueueNow(cleanedPositive, mergedNeg, parsed.aspect, cleanedSlots);
      }
      saveRunHistory(finishRunRecord(loadRunHistory(), runStart.record.id, {
        status: 'success', outputPreview: cleanedPositive, attempts: 1,
      }));
    } catch (err) {
      const message = err instanceof Error ? err.message : '提炼提示词失败';
      saveRunHistory(finishRunRecord(loadRunHistory(), runStart.record.id, { status: 'error', error: message, attempts: 2 }));
      // Auto-fallback to selected paragraph direct-raw prompt so errors/empty responses still yield editable image prompts
      if (activeScheme && rawSelection.trim()) {
        const direct = buildDirectRawPrompt({
          rawText: rawSelection,
          matchedChars: chosenCharacters,
          scheme: activeScheme,
          promptMode,
          femaleFocus: false,
          userWish: userWish.trim(),
        });
        setPositivePrompt(direct.bodyPrompt);
        const fallbackNeg = negativePrompt.trim() || direct.negativePrompt;
        setNegativePrompt(fallbackNeg);
        setCharCaptions([]);
        setLastExtractedSignature(currentSourceSignature);
        setError(`AI 提炼失败（${message}），已自动填入选中段原文，可修改后直接生图`);
        if (autoEnqueueAfter) {
          enqueueNow(direct.bodyPrompt, fallbackNeg, undefined, []);
        }
      } else {
        setError(message);
      }
    } finally {
      filteredRequest.dispose();
      setLlmLoading(false);
    }
  }, [
    openaiConfig.baseUrl,
    openaiConfig.apiKey,
    openaiConfig.model,
    openaiConfig.temperature,
    openaiConfig.maxTokens,
    openaiConfig.reasoningEffort,
    openaiConfig.jsonMode,
    compiledMessages,
    auditConfig,
    activeScheme,
    aspectOverride,
    replaceRules,
    stripTags,
    target?.book.id,
    target?.chapter.id,
    rawSelection,
    chosenCharacters,
    promptMode,
    userWish,
    negativePrompt,
    currentSourceSignature,
    enqueueNow,
  ]);

  const handleFillDirectRaw = useCallback(
    (autoEnqueueAfter = false) => {
      if (!activeScheme) {
        setError('请先在配置中添加画风方案');
        return;
      }
      if (!rawSelection.trim()) {
        setError('当前选中的正文为空');
        return;
      }
      const direct = buildDirectRawPrompt({
        rawText: rawSelection,
        matchedChars: chosenCharacters,
        scheme: activeScheme,
        promptMode,
        femaleFocus: false,
        userWish: userWish.trim(),
      });
      setPositivePrompt(direct.bodyPrompt);
      const nextNeg = negativePrompt.trim() || direct.negativePrompt;
      setNegativePrompt(nextNeg);
      setCharCaptions([]);
      setLastExtractedSignature(currentSourceSignature);
      setThinking('');
      setError(
        direct.truncated
          ? '已填入原文（已按接口上限智能截断至完整句），可自由修改后生成。'
          : '已填入选中段原文与角色卡外貌，可自由修改后生成。'
      );
      if (autoEnqueueAfter) {
        enqueueNow(direct.bodyPrompt, nextNeg, undefined, []);
      }
    },
    [
      activeScheme,
      rawSelection,
      chosenCharacters,
      promptMode,
      userWish,
      negativePrompt,
      currentSourceSignature,
      enqueueNow,
    ]
  );

  // Automatically extract prompt immediately when opened from Reader's "生成配图" button
  useEffect(() => {
    if (!target || !targetKey || readyTargetKey !== targetKey) return;
    if (!target.autoExtract || target.initialPositivePrompt || target.initialUseDirectRaw) return;
    if (autoExtractKeyRef.current === targetKey) return;
    autoExtractKeyRef.current = targetKey;
    void handleExtractPrompt();
  }, [target, targetKey, readyTargetKey, handleExtractPrompt]);

  if (!target) return null;

  const toggleCharacter = (id: string) => {
    setSelectedCharIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end lg:items-center justify-center bg-black/55 backdrop-blur-xs p-0 lg:p-4"
      onClick={onClose}
    >
      <div
        className="animate-sheet-up w-full lg:max-w-2xl max-h-[92vh] rounded-t-3xl lg:rounded-2xl bg-[var(--bg-surface)] text-[var(--text-primary)] border border-[var(--border-hairline)] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="lg:hidden w-10 h-1 bg-[var(--text-muted)]/30 rounded-full mx-auto mt-3 shrink-0" />

        <div className="flex items-center justify-between px-5 pt-3 pb-3 border-b border-[var(--border-hairline)] shrink-0">
          <div className="min-w-0">
            <h2 className="text-base font-semibold truncate">段落配图</h2>
            <p className="text-xs text-[var(--text-muted)] truncate mt-0.5">
              {target.chapter.title} · 第 {target.paragraphIndex + 1} 段
            </p>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => {
                onQuickAddReplaceRule(rawSelection, target.book.id);
                onClose();
              }}
              className="min-h-[40px] px-2.5 rounded-lg text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] flex items-center gap-1 whitespace-nowrap"
            >
              <Replace className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">替换净化</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭"
              className="min-w-[40px] min-h-[40px] rounded-lg flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Editable & resizable source excerpt */}
          <label className="block">
            <div className="flex items-center justify-between gap-2 mb-1">
              <span className="text-xs text-[var(--text-muted)]">
                目标正文（可自由调整选区，拖动右下角可拉高）
              </span>
              {selectionText !== fullParagraphText && (
                <button
                  type="button"
                  onClick={() => setSelectionText(fullParagraphText)}
                  className="text-[11px] text-[var(--accent)] hover:underline shrink-0"
                >
                  恢复整段
                </button>
              )}
            </div>
            <textarea
              rows={3}
              value={selectionText}
              onChange={(e) => setSelectionText(e.target.value)}
              className="w-full text-sm font-serif-editorial leading-relaxed text-[var(--text-primary)] bg-[var(--bg-canvas)] p-3 rounded-xl border border-[var(--border-hairline)] resize-y focus:outline-none focus:border-[var(--accent)]"
            />
          </label>

          {/* High-weight user wish input */}
          <label className="block">
            <div className="flex items-center justify-between gap-2 mb-1">
              <span className="text-xs font-medium text-[var(--text-primary)]">
                想看什么（高权重画面指令，可选）
              </span>
              {userWish && (
                <button
                  type="button"
                  onClick={() => setUserWish('')}
                  className="text-[11px] text-[var(--text-muted)] hover:text-[var(--accent)] shrink-0"
                >
                  清空
                </button>
              )}
            </div>
            <textarea
              rows={2}
              value={userWish}
              onChange={(e) => setUserWish(e.target.value)}
              placeholder="例如：特写上半身，逆光微风，两人相视而笑，突出眼神与服饰层次（提炼时权重高于预设默认偏好）"
              className="w-full text-sm leading-relaxed text-[var(--text-primary)] bg-[var(--bg-canvas)] p-3 rounded-xl border-2 border-[var(--accent)]/40 resize-y focus:outline-none focus:border-[var(--accent)]"
            />
          </label>

          {sourceDirty && (
            <p className="text-xs text-[var(--accent)] bg-[var(--accent-soft)] px-3 py-2 rounded-lg leading-relaxed">
              目标正文或画面指令已修改：直接点「加入队列生图」仍会沿用下方旧提示词；请先点「重新提炼提示词」或下方「重新提炼并生图」。
            </p>
          )}

          {/* Selectors grid */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="block">
              <span className="text-xs text-[var(--text-muted)] block mb-1">LLM 提示词预设</span>
              <select
                value={presetId}
                onChange={(e) => setPresetId(e.target.value)}
                className="w-full h-11 px-2.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm focus:outline-none focus:border-[var(--accent)]"
              >
                {presets.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="block">
              <span className="text-xs text-[var(--text-muted)] block mb-1">画风方案</span>
              <select
                value={schemeId}
                onChange={(e) => {
                  setSchemeId(e.target.value);
                  const found = schemes.find((s) => s.id === e.target.value);
                  if (found?.endpointId) setEndpointId(found.endpointId);
                  if (found) {
                    setNegativePrompt(found.negativePrompt);
                    setPromptMode(
                      found.preferredPromptMode ||
                        (isNaturalLanguageModel(found.model) ? 'natural' : openaiConfig.promptMode)
                    );
                  }
                }}
                className="w-full h-11 px-2.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm focus:outline-none focus:border-[var(--accent)]"
              >
                {schemes.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="block">
              <span className="text-xs text-[var(--text-muted)] block mb-1">生图接入点</span>
              <select
                value={endpointId}
                onChange={(e) => setEndpointId(e.target.value)}
                className="w-full h-11 px-2.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm focus:outline-none focus:border-[var(--accent)]"
              >
                {endpoints.map((ep) => (
                  <option key={ep.id} value={ep.id}>
                    {ep.name} (并发 {ep.concurrency})
                  </option>
                ))}
              </select>
            </label>
          </div>

          {/* Prompt mode & aspect */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex p-1 rounded-lg bg-[var(--bg-subtle)]">
              <button
                type="button"
                onClick={() => setPromptMode('tags')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  promptMode === 'tags'
                    ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                    : 'text-[var(--text-secondary)]'
                }`}
              >
                Tag 标签模式
              </button>
              <button
                type="button"
                onClick={() => setPromptMode('natural')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  promptMode === 'natural'
                    ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                    : 'text-[var(--text-secondary)]'
                }`}
              >
                自然语言模式
              </button>
            </div>

            <div className="inline-flex items-center gap-2">
              <select
                value={aspectOverride}
                onChange={(e) => setAspectOverride(e.target.value as AspectPreset | 'scheme')}
                className="h-9 px-2.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs"
              >
                <option value="scheme">跟随方案画幅</option>
                <option value="portrait">竖屏 832×1216</option>
                <option value="landscape">横屏 1216×832</option>
                <option value="square">方图 1024×1024</option>
              </select>
              <input
                type="text"
                inputMode="numeric"
                value={seedInput}
                onChange={(e) => setSeedInput(e.target.value.replace(/[^0-9]/g, ''))}
                placeholder="随机 Seed"
                className="w-28 h-9 px-2.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-mono-tabular"
              />
              {seedInput && (
                <button
                  type="button"
                  onClick={() => setSeedInput('')}
                  className="h-9 px-2 rounded-lg border border-[var(--border-hairline)] text-[11px] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)] whitespace-nowrap"
                >
                  随机
                </button>
              )}
            </div>
          </div>

          {/* Character matching toggles */}
          {availableCharacters.length > 0 && (
            <div>
              <span className="text-xs text-[var(--text-muted)] block mb-1.5">
                注入角色外观卡（自动匹配本段提到的角色）
              </span>
              <div className="flex flex-wrap gap-2">
                {availableCharacters.map((char) => {
                  const active = selectedCharIds.includes(char.id);
                  return (
                    <button
                      key={char.id}
                      type="button"
                      onClick={() => toggleCharacter(char.id)}
                      className={`min-h-[36px] px-3 text-xs font-medium rounded-lg border transition-colors ${
                        active
                          ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)]'
                          : 'bg-[var(--bg-canvas)] border-[var(--border-hairline)] text-[var(--text-secondary)]'
                      }`}
                    >
                      {char.name}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3 space-y-2">
            <div className="flex items-center justify-between gap-3">
              <label className="flex items-center gap-2 text-xs font-medium">
                <input
                  type="checkbox"
                  checked={auditConfig.enabled}
                  onChange={(e) => {
                    const next = { ...auditConfig, enabled: e.target.checked };
                    setAuditConfig(next);
                    saveAuditFilterConfig(next);
                  }}
                />
                提示词审核与隐私过滤器
              </label>
              <span className="text-[10px] text-[var(--text-muted)]">仅处理发给提炼模型的消息副本</span>
            </div>
            <div className="flex flex-wrap gap-3 text-xs text-[var(--text-secondary)]">
              {([
                ['email', '邮箱'],
                ['phone', '电话号码'],
                ['apiKey', 'API Key'],
              ] as const).map(([key, label]) => (
                <label key={key} className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={auditConfig.privacy[key]}
                    disabled={!auditConfig.enabled}
                    onChange={(e) => {
                      const next = { ...auditConfig, privacy: { ...auditConfig.privacy, [key]: e.target.checked } };
                      setAuditConfig(next);
                      saveAuditFilterConfig(next);
                    }}
                  />
                  {label}
                </label>
              ))}
            </div>
            <div className="flex flex-wrap gap-3 text-xs text-[var(--text-secondary)]">
              {([
                ['json', 'JSON'], ['xml', 'XML'], ['yaml', 'YAML'], ['keyValue', 'KV'],
              ] as const).map(([key, label]) => (
                <label key={key} className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={auditConfig.structure[key]}
                    disabled={!auditConfig.enabled}
                    onChange={(e) => {
                      const next = { ...auditConfig, structure: { ...auditConfig.structure, [key]: e.target.checked } };
                      setAuditConfig(next);
                      saveAuditFilterConfig(next);
                    }}
                  />
                  {label} 结构过滤
                </label>
              ))}
            </div>
            <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-medium">内容词库与年龄代理</div>
                <div className="flex flex-wrap gap-1">
                  {([
                    ['lexicon', '分类词库'],
                    ['proxy', '双向代理'],
                    ['both', '叠加'],
                  ] as Array<[ContentFilterMode, string]>).map(([modeId, label]) => (
                    <button
                      key={modeId}
                      type="button"
                      disabled={!auditConfig.enabled}
                      onClick={() => {
                        const next = { ...auditConfig, contentFilterMode: modeId };
                        setAuditConfig(next);
                        saveAuditFilterConfig(next);
                      }}
                      className={`rounded-md border px-2 py-0.5 text-[10px] font-medium disabled:opacity-50 ${
                        auditConfig.contentFilterMode === modeId
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                          : 'border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
                      }`}
                    >{label}</button>
                  ))}
                </div>
              </div>
              <p className="text-[10px] leading-relaxed text-[var(--text-muted)]">
                {auditConfig.contentFilterMode === 'lexicon'
                  ? '仅使用下方 4 类词表与年龄阈值（标记不改写，屏蔽/替换/删除仅作用于消息副本），适合英文绘图提示词。'
                  : auditConfig.contentFilterMode === 'proxy'
                    ? '仅使用原版双向代理（17岁→19岁等代称，收到回复后尝试还原中文）；下方分类词库暂不重复执行。'
                    : '先执行双向代理替换，再执行下方分类词库。'}
              </p>
              <div className={`space-y-2 ${auditConfig.contentFilterMode === 'proxy' ? 'opacity-55' : ''}`}>
              <div className="flex flex-wrap gap-1.5">
                <button type="button" disabled={!auditConfig.enabled || auditConfig.contentFilterMode === 'proxy'} onClick={() => applyAuditLexiconPreset('light')} className="rounded-md border border-[var(--border-hairline)] px-2 py-1 text-[10px] disabled:opacity-50">轻度</button>
                <button type="button" disabled={!auditConfig.enabled || auditConfig.contentFilterMode === 'proxy'} onClick={() => applyAuditLexiconPreset('standard')} className="rounded-md border border-[var(--border-hairline)] px-2 py-1 text-[10px] disabled:opacity-50">标准</button>
                <button type="button" disabled={!auditConfig.enabled || auditConfig.contentFilterMode === 'proxy'} onClick={() => applyAuditLexiconPreset('strict')} className="rounded-md border border-[var(--border-hairline)] px-2 py-1 text-[10px] disabled:opacity-50">严格</button>
              </div>
              {([
                ['age', '年龄', auditConfig.lexicon.age],
                ['school', '校园', auditConfig.lexicon.school],
                ['occupation', '职业', auditConfig.lexicon.occupation],
                ['sensitive', '敏感词', auditConfig.lexicon.sensitive],
              ] as const).map(([key, label, setting]) => (
                <div key={key} className="flex flex-wrap items-center gap-2 text-xs">
                  <label className="flex min-w-16 items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={setting.enabled}
                      disabled={!auditConfig.enabled}
                      onChange={(e) => {
                        updateAuditLexicon(key, { enabled: e.target.checked });
                      }}
                    />
                    {label}
                  </label>
                  <select
                    value={setting.action}
                    disabled={!auditConfig.enabled || !setting.enabled}
                    onChange={(e) => {
                      updateAuditLexicon(key, { action: e.target.value as AuditRuleAction });
                    }}
                    className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2 py-1"
                  >
                    <option value="flag">仅标记</option>
                    <option value="block">屏蔽命中词</option>
                    <option value="mask">替换命中词</option>
                    <option value="remove">删除命中词</option>
                  </select>
                  {key === 'age' && (
                    <label className="flex items-center gap-1 text-[var(--text-secondary)]">
                      年龄阈值
                      <input
                        type="number"
                        min={1}
                        max={99}
                        value={auditConfig.lexicon.age.threshold}
                        disabled={!auditConfig.enabled || !setting.enabled}
                        onChange={(e) => {
                          const threshold = Math.max(1, Math.min(99, Number(e.target.value) || 18));
                          const next = {
                            ...auditConfig,
                            lexicon: {
                              ...auditConfig.lexicon,
                              age: { ...auditConfig.lexicon.age, threshold },
                            },
                          };
                          setAuditConfig(next);
                          saveAuditFilterConfig(next);
                        }}
                        className="w-14 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-1.5 py-1"
                      />
                    </label>
                  )}
                  <textarea
                    rows={2}
                    value={setting.terms.join('\n')}
                    disabled={!auditConfig.enabled || !setting.enabled}
                    onChange={(e) => {
                      updateAuditLexicon(
                        key,
                        { terms: e.target.value.split('\n').map((term) => term.trim()).filter(Boolean) }
                      );
                    }}
                    placeholder={`每行一个${label}词条，可直接编辑词表`}
                    className="w-full rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-2 text-[11px]"
                  />
                </div>
              ))}
              </div>
            </div>
            {hasAdvancedAuditRules ? (
              <p className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-2 text-[11px] text-[var(--text-secondary)] leading-relaxed">
                当前含 {auditConfig.rules.length} 条逐条/正则规则，为避免覆盖单条设置，请前往「配置 → 审核过滤」进行细项管理。
              </p>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="text-[var(--text-secondary)]">规则动作</span>
                  <select
                    value={auditRuleAction}
                    disabled={!auditConfig.enabled}
                    onChange={(e) => {
                      const action = e.target.value as AuditRuleAction;
                      setAuditRuleAction(action);
                      const rules = auditRulesText.split('\n').map((pattern) => pattern.trim()).filter(Boolean).map((pattern, index) => ({
                        id: `custom-${index}-${pattern}`, name: pattern, pattern,
                        kind: 'literal' as const, action, enabled: true, category: 'custom',
                      }));
                      const next = { ...auditConfig, rules };
                      setAuditConfig(next);
                      saveAuditFilterConfig(next);
                    }}
                    className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1"
                  >
                    <option value="flag">仅标记</option>
                    <option value="block">屏蔽</option>
                    <option value="mask">替换</option>
                    <option value="remove">删除</option>
                  </select>
                </div>
                <label className="block space-y-1">
                  <span className="text-xs text-[var(--text-secondary)]">自定义屏蔽词（每行一条，按普通文本匹配）</span>
                  <textarea
                    rows={3}
                    value={auditRulesText}
                    disabled={!auditConfig.enabled}
                    onChange={(e) => {
                      const value = e.target.value;
                      setAuditRulesText(value);
                      const rules = value.split('\n').map((pattern) => pattern.trim()).filter(Boolean).map((pattern, index) => ({
                        id: `custom-${index}-${pattern}`,
                        name: pattern,
                        pattern,
                        kind: 'literal' as const,
                        action: auditRuleAction,
                        enabled: true,
                      }));
                      const next = { ...auditConfig, rules };
                      setAuditConfig(next);
                      saveAuditFilterConfig(next);
                    }}
                    placeholder={'每行一个词或短语\n例如：私人邮箱地址'}
                    className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2 text-xs"
                  />
                </label>
              </>
            )}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={!auditConfig.enabled}
                onClick={() => {
                  const preview = prepareReaderPromptMessages(compiledMessages, auditConfig, { preview: true });
                  setAuditSummary(preview.summary);
                  setAuditPreview(preview.messages.map((message) => {
                    const body = typeof message.content === 'string'
                      ? message.content
                      : JSON.stringify(message.content, null, 2);
                    return `[${message.role}]\n${body || ''}`;
                  }).join('\n\n'));
                }}
                className="rounded-md border border-[var(--border-hairline)] px-2 py-1 text-xs"
              >预览过滤结果</button>
              <button
                type="button"
                disabled={!auditConfig.enabled}
                onClick={() => setAuditPasteOpen((prev) => !prev)}
                className="rounded-md border border-[var(--border-hairline)] px-2 py-1 text-xs"
              >导入配置 JSON</button>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(serializeAuditFilterConfig(auditConfig))
                    .then(() => setAuditSummary('配置 JSON 已复制'))
                    .catch(() => setAuditSummary('复制失败，请检查浏览器剪贴板权限'));
                }}
                className="rounded-md border border-[var(--border-hairline)] px-2 py-1 text-xs"
              >复制配置 JSON</button>
            </div>
            {auditPasteOpen && (
              <div className="space-y-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2.5">
                <textarea
                  rows={3}
                  value={auditPasteText}
                  onChange={(e) => setAuditPasteText(e.target.value)}
                  placeholder="粘贴审核过滤器 JSON 配置..."
                  className="w-full rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-2 text-xs font-mono-tabular"
                />
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setAuditPasteOpen(false);
                      setAuditPasteText('');
                    }}
                    className="rounded-md border border-[var(--border-hairline)] px-2 py-1 text-xs text-[var(--text-secondary)]"
                  >取消</button>
                  <button
                    type="button"
                    onClick={() => {
                      try {
                        const next = parseAuditFilterConfig(auditPasteText);
                        setAuditConfig(next);
                        setAuditRulesText(next.rules.map((rule) => rule.pattern).join('\n'));
                        setAuditRuleAction(next.rules[0]?.action || 'block');
                        saveAuditFilterConfig(next);
                        setAuditPasteOpen(false);
                        setAuditPasteText('');
                        setAuditSummary('配置导入成功');
                      } catch (err) {
                        setAuditSummary(err instanceof Error ? err.message : '配置导入失败');
                      }
                    }}
                    className="rounded-md bg-[var(--accent)] px-2.5 py-1 text-xs font-medium text-white"
                  >确认导入</button>
                </div>
              </div>
            )}
            <p className="text-[10px] leading-relaxed text-[var(--text-muted)]">
              完整逐条规则、正则、占位符与测试台可在「配置 → 审核过滤」中管理。仅处理消息副本，不改动书籍原文；隐私值不会自动恢复到模型输出。
            </p>
            {auditSummary && <p className="text-[10px] text-[var(--text-secondary)]">{auditSummary}</p>}
            {auditPreview && (
              <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-2 text-[10px] leading-relaxed">{auditPreview}</pre>
            )}
          </div>

          {/* LLM Extract / Direct-Raw buttons + Preview toggle */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleExtractPrompt()}
                disabled={llmLoading}
                className="h-11 px-4 rounded-lg border border-[var(--accent)] text-[var(--accent)] hover:bg-[var(--accent-soft)] text-sm font-medium flex items-center gap-2 transition-colors whitespace-nowrap disabled:opacity-60"
              >
                {llmLoading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Sparkles className="w-4 h-4" />
                )}
                <span>
                  {llmLoading
                    ? '正在自动提炼提示词...'
                    : positivePrompt
                      ? '重新提炼提示词'
                      : 'AI 提炼提示词'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => handleFillDirectRaw(false)}
                disabled={llmLoading}
                className="h-11 px-3.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-primary)] hover:border-[var(--accent)] hover:text-[var(--accent)] text-sm font-medium transition-colors whitespace-nowrap disabled:opacity-60"
              >
                用原文填充
              </button>
            </div>

            <button
              type="button"
              onClick={() => setShowMessagesPreview((v) => !v)}
              className="min-h-[40px] px-2 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center gap-1 whitespace-nowrap"
            >
              <span>预览预设消息 ({compiledMessages.length})</span>
              {showMessagesPreview ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>
          </div>

          {showMessagesPreview && (
            <div className="space-y-2 p-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] max-h-52 overflow-y-auto">
              {compiledMessages.map((msg, i) => (
                <div key={i} className="text-xs border-b last:border-b-0 border-[var(--border-hairline)] pb-2 last:pb-0">
                  <span className="font-mono-tabular font-medium text-[var(--accent)]">
                    {msg.role}
                  </span>
                  <p className="text-[var(--text-secondary)] whitespace-pre-wrap mt-1 leading-relaxed">
                    {msg.content}
                  </p>
                </div>
              ))}
            </div>
          )}

          {thinking && (
            <details className="text-xs bg-[var(--bg-canvas)] rounded-lg border border-[var(--border-hairline)] p-3">
              <summary className="cursor-pointer text-[var(--text-secondary)] font-medium">
                查看思维链分析
              </summary>
              <p className="mt-2 whitespace-pre-wrap text-[var(--text-secondary)] leading-relaxed">
                {thinking}
              </p>
            </details>
          )}

          {/* Positive & Negative prompt editors */}
          <div className="space-y-3">
            <label className="block">
              <span className="text-xs text-[var(--text-muted)] block mb-1">
                正面提示词（可手动修改；提交时自动拼接画风方案前后缀）
              </span>
              <textarea
                rows={4}
                value={positivePrompt}
                onChange={(e) => setPositivePrompt(e.target.value)}
                placeholder="点“AI 提炼提示词”，或直接输入英文提示词 / Danbooru 标签..."
                className="w-full p-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-mono-tabular leading-relaxed focus:outline-none focus:border-[var(--accent)]"
              />
            </label>

            <label className="block">
              <span className="text-xs text-[var(--text-muted)] block mb-1">负面提示词</span>
              <textarea
                rows={2}
                value={negativePrompt}
                onChange={(e) => setNegativePrompt(e.target.value)}
                placeholder="可选负面词..."
                className="w-full p-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-mono-tabular leading-relaxed focus:outline-none focus:border-[var(--accent)]"
              />
            </label>

            {(charCaptions.length > 0 || (activeScheme && isV4PlusModel(activeScheme.model))) && (
              <div className="p-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="text-xs font-medium text-[var(--text-secondary)]">
                      多角色独立槽位（NovelAI V4/V5）
                    </span>
                    <span className="text-[11px] text-[var(--text-muted)] ml-1.5 tabular-nums">
                      {charCaptions.length}/6
                    </span>
                  </div>
                  {charCaptions.length < 6 && (
                    <button
                      type="button"
                      onClick={() =>
                        setCharCaptions((prev) => [
                          ...prev,
                          { name: `角色 ${prev.length + 1}`, caption: '' },
                        ])
                      }
                      className="h-7 px-2.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[11px] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)] flex items-center gap-1"
                    >
                      <Plus className="w-3 h-3" />
                      <span>添加角色槽位</span>
                    </button>
                  )}
                </div>

                {charCaptions.length === 0 ? (
                  <p className="text-[11px] text-[var(--text-muted)]">
                    支持将双人/多人特征拆进独立 <span className="font-mono-tabular">char_captions</span> 槽位，避免串色并支持 <span className="font-mono-tabular">source# / target# / mutual#</span>。留空则仅使用上方统一提示词。
                  </p>
                ) : (
                  <div className="space-y-2">
                    {charCaptions.map((slot, idx) => (
                      <div
                        key={idx}
                        className="p-2.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] space-y-2"
                      >
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            value={slot.name || ''}
                            onChange={(e) =>
                              setCharCaptions((prev) =>
                                prev.map((it, i) => (i === idx ? { ...it, name: e.target.value } : it))
                              )
                            }
                            placeholder={`角色 ${idx + 1} 名称（仅标注）`}
                            className="flex-1 h-8 px-2 rounded-md bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setCharCaptions((prev) => prev.filter((_, i) => i !== idx))
                            }
                            aria-label="删除角色槽位"
                            className="w-7 h-7 flex items-center justify-center rounded-md text-[var(--text-muted)] hover:text-[var(--danger)]"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <textarea
                          rows={2}
                          value={slot.caption}
                          onChange={(e) =>
                            setCharCaptions((prev) =>
                              prev.map((it, i) => (i === idx ? { ...it, caption: e.target.value } : it))
                            )
                          }
                          placeholder="girl/boy, 外观, 服装, 表情, 视线, 动作, source#/target#/mutual#..."
                          className="w-full p-2 rounded-md bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-mono-tabular leading-relaxed focus:outline-none focus:border-[var(--accent)]"
                        />
                        <input
                          type="text"
                          value={slot.negative || ''}
                          onChange={(e) =>
                            setCharCaptions((prev) =>
                              prev.map((it, i) => (i === idx ? { ...it, negative: e.target.value } : it))
                            )
                          }
                          placeholder="可选：该角色独立负面词"
                          className="w-full h-8 px-2 rounded-md bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-[11px] font-mono-tabular"
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {error && (
            <div
              className={`flex items-start justify-between gap-2 text-xs ${
                error.startsWith('已按选中段原文') ||
                error.startsWith('已填入原文') ||
                error.startsWith('已填入选中段原文') ||
                error.includes('已自动填入选中段原文')
                  ? 'text-[var(--accent)]'
                  : 'text-[var(--danger)]'
              }`}
            >
              <span>{error}</span>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onJumpToConfig();
                }}
                className="underline whitespace-nowrap shrink-0"
              >
                去配置
              </button>
            </div>
          )}
        </div>

        <div className="p-4 pb-safe border-t border-[var(--border-hairline)] bg-[var(--bg-canvas)] flex items-center gap-3 shrink-0">
          {sourceDirty ? (
            <button
              type="button"
              disabled={llmLoading}
              onClick={() => void handleExtractPrompt(true)}
              className="flex-1 h-12 rounded-xl border border-[var(--accent)] text-[var(--accent)] hover:bg-[var(--accent-soft)] text-sm font-medium transition-colors disabled:opacity-60"
            >
              {llmLoading ? '正在提炼...' : '重新提炼并生图'}
            </button>
          ) : !positivePrompt.trim() ? (
            <button
              type="button"
              disabled={llmLoading}
              onClick={() => handleFillDirectRaw(true)}
              className="flex-1 h-12 rounded-xl bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-sm font-medium transition-colors disabled:opacity-60"
            >
              直发原文并生图
            </button>
          ) : null}
          <button
            type="button"
            disabled={llmLoading}
            onClick={() => enqueueNow(positivePrompt, negativePrompt)}
            className={`flex-1 h-12 rounded-xl text-sm font-medium transition-colors disabled:opacity-60 ${
              sourceDirty || !positivePrompt.trim()
                ? 'border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
                : 'bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white'
            }`}
          >
            {sourceDirty ? '仍用旧词生图' : '加入队列生图'}
          </button>
        </div>
      </div>
    </div>
  );
}
