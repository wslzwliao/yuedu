import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Languages, Loader2, Plus, Replace, Sparkles, Trash2, X } from 'lucide-react';
import {
  buildCharCaptionsInstruction,
  compilePresetMessages,
  ensureSelectionInMessages,
  joinPromptParts,
  parseLlmPromptOutput,
  resolveDimensions,
  splitFullPrompt,
  splitMatchedCharacters,
  STRICT_SCENE_BOUNDARY_INSTRUCTION,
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
import { applyTextCleaning, loadTextCleaningConfig } from '../lib/textCleaner';
import { DEFAULT_STRIP_TAGS, isNaturalLanguageModel } from '../defaults';
import { loadAuditFilterConfig, prepareReaderPromptMessages } from '../lib/auditFilterReaderAdapter';
import {
  buildCharacterSyncInstruction,
  parseCharacterUpdatesFromRaw,
  type ExtractedCharacterDraft,
} from '../lib/characterExtractor';
import { loadCharacterMemory, loadKV, saveCharacterMemory } from '../lib/db';
import {
  formatChapterCastHint,
  upsertCharacterMemory,
  type CharacterMemoryRecord,
} from '../lib/characterMemory';
import { buildDirectRawPrompt } from '../lib/directRawPrompt';
import { hasChineseChars, translatePromptText, translateRawTextForPrompt } from '../lib/translator';
import { localAiPlugin, type LocalAiSettings } from '../lib/localAiPlugin';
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
    prefixPrompt?: string;
    bodyPrompt?: string;
    suffixPrompt?: string;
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
  onApplyCharacterUpdates?: (bookId: string, drafts: ExtractedCharacterDraft[]) => string[];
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
  onApplyCharacterUpdates,
  onJumpToConfig,
}: PromptActionSheetProps) {
  const [presetId, setPresetId] = useState(defaultPresetId);
  const [schemeId, setSchemeId] = useState(defaultSchemeId);
  const [endpointId, setEndpointId] = useState(defaultEndpointId);
  const [promptMode, setPromptMode] = useState<PromptMode>(openaiConfig.promptMode);
  const [selectedCharIds, setSelectedCharIds] = useState<string[]>([]);
  const [prefixPrompt, setPrefixPrompt] = useState('');
  const [positivePrompt, setPositivePrompt] = useState('');
  const [suffixPrompt, setSuffixPrompt] = useState('');
  const [negativePrompt, setNegativePrompt] = useState('');
  const [translatingField, setTranslatingField] = useState<'positive' | 'negative' | null>(null);
  const [charCaptions, setCharCaptions] = useState<CharCaptionItem[]>([]);
  const [aspectOverride, setAspectOverride] = useState<AspectPreset | 'scheme'>('scheme');
  const [seedInput, setSeedInput] = useState('');
  const [thinking, setThinking] = useState('');
  const [showMessagesPreview, setShowMessagesPreview] = useState(false);
  const [cleaningEnabled, setCleaningEnabled] = useState<boolean>(() => loadTextCleaningConfig().enabled);
  const [showCleaningDiff, setShowCleaningDiff] = useState(false);
  const [selectionText, setSelectionText] = useState('');
  const [userWish, setUserWish] = useState('');
  const [lastExtractedSignature, setLastExtractedSignature] = useState('');
  const [readyTargetKey, setReadyTargetKey] = useState<string | null>(null);
  const [llmLoading, setLlmLoading] = useState(false);
  const [error, setError] = useState('');
  const [memoryRecords, setMemoryRecords] = useState<CharacterMemoryRecord[]>([]);
  const autoExtractKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!target) {
      setMemoryRecords([]);
      return;
    }
    let alive = true;
    void loadCharacterMemory().then((store) => {
      if (!alive) return;
      setMemoryRecords(store.records.filter((r) => r.bookId === target.book.id));
    });
    return () => {
      alive = false;
    };
  }, [target?.book.id, target?.chapter.id]);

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
    if (target.initialPositivePrompt) {
      const split = splitFullPrompt(target.initialPositivePrompt, matchedScheme);
      setPrefixPrompt(split.prefixPrompt);
      setPositivePrompt(split.bodyPrompt);
      setSuffixPrompt(split.suffixPrompt);
    } else {
      setPrefixPrompt(matchedScheme?.prefixPrompt?.trim() || '');
      setPositivePrompt('');
      setSuffixPrompt(matchedScheme?.suffixPrompt?.trim() || '');
    }
    setNegativePrompt(target.initialNegativePrompt || matchedScheme?.negativePrompt || '');
    setCharCaptions(
      target.initialCharCaptions ? target.initialCharCaptions.map((s) => ({ ...s })) : []
    );
    setAspectOverride('scheme');
    setSeedInput(typeof target.initialSeed === 'number' ? String(target.initialSeed) : '');
    setThinking('');
    setError('');
    setShowMessagesPreview(false);
    setCleaningEnabled(loadTextCleaningConfig().enabled);
    setShowCleaningDiff(false);

    let resolvedCharIds: string[];
    if (target.initialCharacterIds) {
      resolvedCharIds = target.initialCharacterIds;
      setSelectedCharIds(resolvedCharIds);
    } else {
      const { direct, contextCandidates: ctxCandidates } = splitMatchedCharacters(
        nextSelection,
        contextSnippet,
        characters,
        target.book.id
      );
      const initialMatched =
        direct.length > 0 ? direct : /[她他]/.test(nextSelection) ? ctxCandidates : [];
      resolvedCharIds = initialMatched.map((c) => c.id);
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
      setError('已按选中段原文填入，正在尝试自动译成英文…');
      void translateRawTextForPrompt(direct.bodyPrompt, openaiConfig).then((translated) => {
        if (translated.translated) {
          setPositivePrompt((prev) => (prev === direct.bodyPrompt ? translated.text : prev));
          setError('已按选中段原文自动译成英文并填入，可直接修改后加入队列生图。');
        } else {
          setError('已按选中段原文填入，可直接修改后加入队列生图。');
        }
      });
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

  const contextCandidateCharacters = useMemo(() => {
    if (!target || !contextSnippet.trim()) return [];
    const selectedSet = new Set(selectedCharIds);
    return splitMatchedCharacters(rawSelection, contextSnippet, characters, target.book.id)
      .contextCandidates.filter((c) => !selectedSet.has(c.id));
  }, [target, contextSnippet, rawSelection, characters, selectedCharIds]);

  const currentSourceSignature = `${rawSelection.trim()}\n__WISH__\n${userWish.trim()}`;
  const sourceDirty = Boolean(positivePrompt.trim()) && currentSourceSignature !== lastExtractedSignature;

  const chapterCastHint = useMemo(() => {
    if (!target) return '';
    return formatChapterCastHint(memoryRecords, target.chapter.index);
  }, [memoryRecords, target]);

  const protectedCharTerms = useMemo(
    () => availableCharacters.flatMap((c) => [c.name, ...(c.aliases || [])]),
    [availableCharacters]
  );

  const cleaningConfig = useMemo(
    () => loadTextCleaningConfig(),
    [targetKey, cleaningEnabled]
  );

  const cleaningPreview = useMemo(
    () =>
      applyTextCleaning(
        rawSelection,
        { ...cleaningConfig, enabled: cleaningEnabled },
        { protectedTerms: protectedCharTerms }
      ),
    [rawSelection, cleaningConfig, cleaningEnabled, protectedCharTerms]
  );

  const cleanedSelection = cleaningPreview.text || rawSelection;

  const cleanedContext = useMemo(
    () =>
      cleaningEnabled
        ? applyTextCleaning(
            contextSnippet,
            { ...cleaningConfig, enabled: true },
            { protectedTerms: protectedCharTerms }
          ).text
        : contextSnippet,
    [contextSnippet, cleaningConfig, cleaningEnabled, protectedCharTerms]
  );

  const compiledMessages = useMemo(() => {
    if (!activePreset || !activeScheme || !target) return [];
    const base = ensureSelectionInMessages(
      compilePresetMessages({
        preset: activePreset,
        promptMode,
        selection: cleanedSelection,
        context: cleanedContext,
        matchedCharacters: chosenCharacters,
        contextCandidates: contextCandidateCharacters,
        chapterCastHint,
        scheme: activeScheme,
      }),
      cleanedSelection,
      {
        contextSnippet: cleanedContext,
        userWish,
        matchedCharacters: chosenCharacters,
        contextCandidates: contextCandidateCharacters,
        chapterCastHint,
      }
    );
    const wish = userWish.trim();
    const charSlotGuide = buildCharCaptionsInstruction(activeScheme.model, promptMode);
    const syncGuide = buildCharacterSyncInstruction(availableCharacters, promptMode, {
      priorityIds: [...chosenCharacters, ...contextCandidateCharacters].map((c) => c.id),
      memoryRecords,
      chapterIndex: target.chapter.index,
    });
    return [
      ...base,
      {
        role: 'system' as const,
        content: [
          STRICT_SCENE_BOUNDARY_INSTRUCTION,
          ...(wish
            ? [
                '【最高优先级画面指令｜用户明确指定】',
                wish,
              ]
            : []),
          ...(charSlotGuide ? [charSlotGuide] : []),
          ...(syncGuide ? [syncGuide] : []),
        ].join('\n'),
      },
    ];
  }, [activePreset, activeScheme, target, promptMode, cleanedSelection, cleanedContext, chosenCharacters, contextCandidateCharacters, chapterCastHint, availableCharacters, memoryRecords, userWish]);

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
      const cleanPrefix = prefixPrompt.trim();
      const basePrompt = posText.trim();
      const cleanSuffix = suffixPrompt.trim();
      const finalPositive = joinPromptParts(cleanPrefix, basePrompt, cleanSuffix);
      if (!finalPositive) {
        setError('请先提炼或填写正面提示词');
        return;
      }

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
        prefixPrompt: cleanPrefix,
        bodyPrompt: basePrompt,
        suffixPrompt: cleanSuffix,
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
      prefixPrompt,
      suffixPrompt,
      onClose,
    ]
  );

  const handleExtractPrompt = useCallback(async (autoEnqueueAfter = false) => {
    setError('');
    const localAiSettings = await loadKV<LocalAiSettings>('localAiSettings');
    const localAiEnabled = Boolean(localAiSettings?.enabled);
    if (!localAiEnabled && (!openaiConfig.baseUrl.trim() || !openaiConfig.model.trim() || compiledMessages.length === 0)) {
      if (activeScheme && rawSelection.trim()) {
        const direct = buildDirectRawPrompt({
          rawText: rawSelection,
          matchedChars: chosenCharacters,
          scheme: activeScheme,
          promptMode,
          femaleFocus: false,
          userWish: userWish.trim(),
        });
        const translated = await translateRawTextForPrompt(direct.bodyPrompt, openaiConfig);
        setPositivePrompt(translated.text);
        const fallbackNeg = negativePrompt.trim() || direct.negativePrompt;
        setNegativePrompt(fallbackNeg);
        setCharCaptions([]);
        setLastExtractedSignature(currentSourceSignature);
        setError(
          !openaiConfig.baseUrl.trim() || !openaiConfig.model.trim()
            ? translated.translated
              ? '未配置 AI 提炼接口，已将选中段原文自动译成英文并填入提示词框，可修改后直接生图'
              : '未配置 AI 提炼接口，已自动填入选中段原文，可修改后直接生图'
            : translated.translated
              ? '当前无可用提示词预设，已将选中段原文自动译成英文并填入提示词框，可修改后直接生图'
              : '当前无可用提示词预设，已自动填入选中段原文，可修改后直接生图'
        );
        if (autoEnqueueAfter) {
          enqueueNow(translated.text, fallbackNeg, undefined, []);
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
    const filteredRequest = localAiEnabled
      ? null
      : prepareReaderPromptMessages(compiledMessages, loadAuditFilterConfig());
    const runStart = createRunRecord(loadRunHistory(), {
      kind: 'illustration-prompt',
      bookId: target?.book.id,
      chapterId: target?.chapter.id,
      model: localAiEnabled ? (localAiSettings?.model || 'local-model') : openaiConfig.model,
      endpoint: localAiEnabled ? (localAiSettings?.baseUrl || '') : openaiConfig.baseUrl,
      inputPreview: rawSelection,
    });
    saveRunHistory(runStart.history);
    let attemptsUsed = 0;
    try {
      let rawOutput = '';
      let parsed = parseLlmPromptOutput('', stripTags);
      let lastErr = '';
      if (localAiEnabled && localAiSettings) {
        attemptsUsed = 1;
        const localPresetMessages = activePreset && activeScheme
          ? [
              ...ensureSelectionInMessages(
                compilePresetMessages({
                  preset: activePreset,
                  promptMode,
                  selection: cleanedSelection,
                  context: cleanedContext,
                  matchedCharacters: chosenCharacters,
                  contextCandidates: contextCandidateCharacters,
                  chapterCastHint,
                  scheme: activeScheme,
                }),
                cleanedSelection,
                {
                  contextSnippet: cleanedContext,
                  userWish,
                  matchedCharacters: chosenCharacters,
                  contextCandidates: contextCandidateCharacters,
                  chapterCastHint,
                }
              ),
              {
                role: 'system' as const,
                content: [
                  STRICT_SCENE_BOUNDARY_INSTRUCTION,
                  ...(userWish.trim() ? [`【最高优先级画面指令｜用户明确指定】\n${userWish.trim()}`] : []),
                  '请直接输出有效的英文绘图提示词或符合要求的 JSON，不要输出拒绝语或多余解释。',
                ].join('\n'),
              },
            ]
          : undefined;
        const localCharLines = [
          ...(chosenCharacters.length > 0
            ? [
                '【本段直接出场角色】',
                ...chosenCharacters.map((c) => (c.note?.trim() ? `${c.name}（${c.note.trim()}）: ${c.appearanceTags}` : `${c.name}: ${c.appearanceTags}`)),
              ]
            : []),
          ...(contextCandidateCharacters.length > 0
            ? [
                '【前后文候选角色（仅用于确认代词/称呼，未在本段出场禁止画入）】',
                ...contextCandidateCharacters.map((c) => (c.note?.trim() ? `${c.name}（${c.note.trim()}）: ${c.appearanceTags}` : `${c.name}: ${c.appearanceTags}`)),
              ]
            : []),
        ].join('\n');
        const localResult = await localAiPlugin.generatePrompt(localAiSettings, {
          selection: cleanedSelection,
          context: cleanedContext,
          characters: localCharLines,
          style: activeScheme?.name || '',
          userWish: userWish.trim(),
          promptMode,
          ...(localPresetMessages && localPresetMessages.length > 1 ? { messages: localPresetMessages } : {}),
        });
        rawOutput = localResult.text;
        parsed = parseLlmPromptOutput(rawOutput, stripTags, promptMode === 'natural');
        if (parsed.rejectedReason) {
          throw new Error(parsed.rejectedReason);
        }
        if (!parsed.positive) {
          throw new Error('本地模型没有生成有效的英文绘图提示词');
        }
      } else if (filteredRequest) {
        for (let attempt = 0; attempt < 2; attempt += 1) {
          attemptsUsed = attempt + 1;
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
          rawOutput = filteredRequest.restoreText(data.content || '');
          parsed = parseLlmPromptOutput(rawOutput, stripTags, promptMode === 'natural');
          if (parsed.rejectedReason) {
            throw new Error(parsed.rejectedReason);
          }
          if (parsed.positive) break;
          lastErr = '模型返回了空内容（空回），正在重试或请切换模型';
        }
      }
      if (!parsed.positive) {
        throw new Error(lastErr || '模型返回为空（空回），请重试或切换模型');
      }

      // Sync character appearance cards & continuity memory when LLM returns character updates
      if (target && rawOutput) {
        const charDrafts = parseCharacterUpdatesFromRaw(rawOutput, availableCharacters);
        if (charDrafts.length > 0) {
          const syncedCharIds = onApplyCharacterUpdates
            ? onApplyCharacterUpdates(target.book.id, charDrafts)
            : [];
          if (syncedCharIds.length > 0) {
            setSelectedCharIds((prev) => Array.from(new Set([...prev, ...syncedCharIds])));
          }
          let nextMemory = await loadCharacterMemory();
          charDrafts.forEach((draft, index) => {
            const name = draft.name.trim().toLowerCase();
            const matched = availableCharacters.find(
              (c) =>
                c.id === draft.matchedExistingId ||
                c.name.trim().toLowerCase() === name ||
                c.aliases.some((alias) => alias.trim().toLowerCase() === name)
            );
            const character: CharacterCard = matched || {
              id:
                draft.matchedExistingId ||
                syncedCharIds[index] ||
                `memory-character-${target.book.id}-${index}`,
              name: draft.name,
              aliases: draft.aliases,
              appearanceTags: draft.appearanceTags,
              bookId: target.book.id,
              note: draft.note,
            };
            nextMemory = upsertCharacterMemory(nextMemory, {
              bookId: target.book.id,
              character,
              chapterId: target.chapter.id,
              chapterIndex: target.chapter.index,
              source: 'extraction',
              changes: {
                appearance: draft.appearanceTags,
                ...(draft.gender ? { gender: draft.gender } : {}),
                ...(draft.personality ? { personality: draft.personality } : {}),
                ...(draft.history
                  ? { history: draft.history }
                  : draft.note
                    ? { history: draft.note }
                    : {}),
                ...(draft.status ? { status: draft.status } : {}),
              },
              summary: '从改词/重写提取更新角色设定',
            });
          });
          await saveCharacterMemory(nextMemory);
        }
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
        status: 'success', outputPreview: cleanedPositive, attempts: Math.max(1, attemptsUsed),
      }));
    } catch (err) {
      const message = err instanceof Error ? err.message : '提炼提示词失败';
      saveRunHistory(finishRunRecord(loadRunHistory(), runStart.record.id, {
        status: 'error', error: message, attempts: Math.max(1, attemptsUsed),
      }));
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
        const translated = await translateRawTextForPrompt(direct.bodyPrompt, openaiConfig);
        setPositivePrompt(translated.text);
        const fallbackNeg = negativePrompt.trim() || direct.negativePrompt;
        setNegativePrompt(fallbackNeg);
        setCharCaptions([]);
        setLastExtractedSignature(currentSourceSignature);
        setError(
          translated.translated
            ? `AI 提炼失败（${message}），已自动将原文译成英文并填入提示词框，可修改后直接生图`
            : `AI 提炼失败（${message}），已自动填入选中段原文，可修改后直接生图`
        );
        if (autoEnqueueAfter) {
          enqueueNow(translated.text, fallbackNeg, undefined, []);
        }
      } else {
        setError(message);
      }
    } finally {
      filteredRequest?.dispose();
      setLlmLoading(false);
    }
  }, [
    openaiConfig.baseUrl,
    openaiConfig.protocol,
    openaiConfig.apiKey,
    openaiConfig.model,
    openaiConfig.temperature,
    openaiConfig.maxTokens,
    openaiConfig.reasoningEffort,
    openaiConfig.jsonMode,
    compiledMessages,
    activeScheme,
    aspectOverride,
    replaceRules,
    stripTags,
    target,
    availableCharacters,
    onApplyCharacterUpdates,
    rawSelection,
    contextSnippet,
    chosenCharacters,
    promptMode,
    userWish,
    negativePrompt,
    currentSourceSignature,
    enqueueNow,
  ]);

  const handleFillDirectRaw = useCallback(
    async (autoEnqueueAfter = false) => {
      if (!activeScheme) {
        setError('请先在配置中添加画风方案');
        return;
      }
      if (!rawSelection.trim()) {
        setError('当前选中的正文为空');
        return;
      }
      setLlmLoading(true);
      try {
        const direct = buildDirectRawPrompt({
          rawText: rawSelection,
          matchedChars: chosenCharacters,
          scheme: activeScheme,
          promptMode,
          femaleFocus: false,
          userWish: userWish.trim(),
        });
        const translated = await translateRawTextForPrompt(direct.bodyPrompt, openaiConfig);
        setPositivePrompt(translated.text);
        const nextNeg = negativePrompt.trim() || direct.negativePrompt;
        setNegativePrompt(nextNeg);
        setCharCaptions([]);
        setLastExtractedSignature(currentSourceSignature);
        setThinking('');
        setError(
          translated.translated
            ? direct.truncated
              ? '已将原文自动译成英文填入（已按上限截断至完整句），可自由修改后生成。'
              : '已将选中段原文自动译成英文并填入，可自由修改后生成。'
            : direct.truncated
              ? '已填入原文（已按接口上限智能截断至完整句），可自由修改后生成。'
              : '已填入选中段原文与角色卡外貌，可自由修改后生成。'
        );
        if (autoEnqueueAfter) {
          enqueueNow(translated.text, nextNeg, undefined, []);
        }
      } finally {
        setLlmLoading(false);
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
      openaiConfig,
    ]
  );

  const handleTranslateField = async (field: 'positive' | 'negative') => {
    const sourceText = (field === 'positive' ? positivePrompt : negativePrompt).trim();
    if (!sourceText) {
      setError(field === 'positive' ? '中间正面提示词为空，无法翻译' : '负面提示词为空，无法翻译');
      return;
    }
    const targetLang: 'zh' | 'en' = hasChineseChars(sourceText) ? 'en' : 'zh';
    setTranslatingField(field);
    setError('');
    try {
      const result = await translatePromptText(sourceText, targetLang, openaiConfig);
      if (field === 'positive') setPositivePrompt(result.text);
      else setNegativePrompt(result.text);
    } catch (err) {
      setError(err instanceof Error ? err.message : '翻译失败，请检查配置里的翻译接口');
    } finally {
      setTranslatingField(null);
    }
  };

  // Automatically extract prompt immediately when opened from Reader's "生成配图" button
  useEffect(() => {
    if (!target || !targetKey || readyTargetKey !== targetKey) return;
    if (!target.autoExtract || target.initialPositivePrompt || target.initialUseDirectRaw) return;
    if (autoExtractKeyRef.current === targetKey) return;
    autoExtractKeyRef.current = targetKey;
    void handleExtractPrompt();
  }, [target, targetKey, readyTargetKey, handleExtractPrompt]);

  if (!target) return null;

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

          {/* Preset selector only — keep rewrite/raw-redraw focused on source text and prompt editing */}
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

          {/* Compact raw-text cleaning toggle */}
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs">
              <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={cleaningEnabled}
                  onChange={(e) => {
                    setCleaningEnabled(e.target.checked);
                    if (!e.target.checked) setShowCleaningDiff(false);
                  }}
                  className="w-4 h-4 accent-[var(--accent)]"
                />
                <span className="font-medium text-[var(--text-primary)]">发送前启用原文清洗</span>
              </label>
              <div className="flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
                {cleaningEnabled ? (
                  <>
                    <span>
                      {cleaningPreview.changed
                        ? `已清洗 ${cleaningPreview.hits.reduce((sum, h) => sum + h.count, 0)} 处`
                        : '原文无需清洗'}
                    </span>
                    {(cleaningPreview.checks.expansionWarning ||
                      cleaningPreview.checks.duplicateWarnings.length > 0) && (
                      <span className="text-amber-600 dark:text-amber-400 font-medium">
                        注意检查
                      </span>
                    )}
                    {cleaningPreview.changed && (
                      <button
                        type="button"
                        onClick={() => setShowCleaningDiff((v) => !v)}
                        className="text-[var(--accent)] hover:underline"
                      >
                        {showCleaningDiff ? '收起对比' : '查看对比'}
                      </button>
                    )}
                  </>
                ) : (
                  <span>已关闭（按原文发送）</span>
                )}
              </div>
            </div>

            {cleaningEnabled && showCleaningDiff && cleaningPreview.changed && (
              <div className="p-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] space-y-2 text-[11px]">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <div className="text-[var(--text-muted)] mb-1">清洗前（保留原文）</div>
                    <div className="max-h-28 overflow-y-auto p-2 rounded bg-[var(--bg-surface)] border border-[var(--border-hairline)] whitespace-pre-wrap break-words text-[var(--text-secondary)]">
                      {cleaningPreview.originalText}
                    </div>
                  </div>
                  <div>
                    <div className="text-[var(--text-muted)] mb-1">清洗后（发送给 AI）</div>
                    <div className="max-h-28 overflow-y-auto p-2 rounded bg-[var(--bg-surface)] border border-[var(--border-hairline)] whitespace-pre-wrap break-words text-[var(--text-primary)]">
                      {cleaningPreview.text}
                    </div>
                  </div>
                </div>
                {cleaningPreview.checks.expansionWarning && (
                  <div className="text-amber-600 dark:text-amber-400">
                    {cleaningPreview.checks.expansionWarning}
                  </div>
                )}
                {cleaningPreview.traces.length > 0 && (
                  <div className="text-[var(--text-muted)]">
                    追溯：
                    {cleaningPreview.traces
                      .slice(0, 6)
                      .map((t) => `「${t.ruleName}」${t.original}→${t.replacement || '删除'}`)
                      .join('；')}
                    {cleaningPreview.traces.length > 6 ? ` 等 ${cleaningPreview.traces.length} 处` : ''}
                  </div>
                )}
              </div>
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
                onClick={() => void handleFillDirectRaw(false)}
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

          {/* Prefix / Body / Suffix & Negative prompt editors */}
          <div className="space-y-3">
            <label className="block">
              <span className="text-xs text-[var(--text-muted)] block mb-1">
                前置词 / 画师串（翻译不改动）
              </span>
              <textarea
                rows={2}
                value={prefixPrompt}
                onChange={(e) => setPrefixPrompt(e.target.value)}
                placeholder="可选：画师串、风格前缀..."
                className="w-full p-2.5 rounded-lg bg-[var(--bg-canvas)]/70 border border-[var(--border-hairline)] text-xs font-mono-tabular leading-relaxed text-[var(--text-secondary)] focus:outline-none focus:border-[var(--accent)]"
              />
            </label>

            <label className="block">
              <div className="flex items-center justify-between gap-2 mb-1">
                <span className="text-xs text-[var(--text-muted)]">
                  正面提示词（主体 · 仅翻译此框）
                </span>
                <button
                  type="button"
                  disabled={translatingField !== null}
                  onClick={() => void handleTranslateField('positive')}
                  className="text-xs text-[var(--text-secondary)] hover:text-[var(--accent)] flex items-center gap-1 min-h-[26px] disabled:opacity-50"
                >
                  {translatingField === 'positive' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Languages className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {translatingField === 'positive'
                      ? '翻译中'
                      : hasChineseChars(positivePrompt)
                        ? '译成英文'
                        : '译成中文'}
                  </span>
                </button>
              </div>
              <textarea
                rows={4}
                value={positivePrompt}
                onChange={(e) => setPositivePrompt(e.target.value)}
                placeholder="点“AI 提炼提示词”，或直接输入主体画面提示词..."
                className="w-full p-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-mono-tabular leading-relaxed focus:outline-none focus:border-[var(--accent)]"
              />
            </label>

            <label className="block">
              <span className="text-xs text-[var(--text-muted)] block mb-1">
                后置提示词 / 质量词（翻译不改动）
              </span>
              <textarea
                rows={2}
                value={suffixPrompt}
                onChange={(e) => setSuffixPrompt(e.target.value)}
                placeholder="可选：质量词、后置收尾词..."
                className="w-full p-2.5 rounded-lg bg-[var(--bg-canvas)]/70 border border-[var(--border-hairline)] text-xs font-mono-tabular leading-relaxed text-[var(--text-secondary)] focus:outline-none focus:border-[var(--accent)]"
              />
            </label>

            <label className="block">
              <div className="flex items-center justify-between gap-2 mb-1">
                <span className="text-xs text-[var(--text-muted)]">负面提示词</span>
                <button
                  type="button"
                  disabled={translatingField !== null}
                  onClick={() => void handleTranslateField('negative')}
                  className="text-xs text-[var(--text-secondary)] hover:text-[var(--accent)] flex items-center gap-1 min-h-[26px] disabled:opacity-50"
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
                placeholder="可选负面词..."
                className="w-full p-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-mono-tabular leading-relaxed focus:outline-none focus:border-[var(--accent)]"
              />
            </label>

            {charCaptions.length > 0 && (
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
              onClick={() => void handleFillDirectRaw(true)}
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
