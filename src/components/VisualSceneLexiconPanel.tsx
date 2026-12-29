import { useEffect, useMemo, useState } from 'react';
import {
  CheckSquare,
  Copy,
  Download,
  Eye,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import {
  LEXICON_GENRE_PRESETS,
  MAX_GROUP_CAP,
  MAX_GROUP_WEIGHT,
  MIN_GROUP_CAP,
  MIN_GROUP_WEIGHT,
  PROHIBITED_TYPE_IDS,
  SCORING_PROFILE_IDS,
  applyLexiconGenrePreset,
  clampGroupCap,
  clampGroupWeight,
  createDefaultBuiltinGroups,
  createDefaultVisualSceneLexicon,
  getGroupRule,
  getProfileMinScore,
  loadVisualSceneLexicon,
  parseVisualSceneLexicon,
  saveVisualSceneLexicon,
  serializeVisualSceneLexicon,
  syncLexiconActiveMirrors,
  buildDefaultProhibitedTypeLists,
  type GroupScoringRule,
  type LexiconGenrePresetId,
  type ScoringProfileId,
  type VisualLexiconGroup,
  type VisualSceneLexicon,
} from '../lib/visualSceneLexicon';
import { loadAuditFilterConfig } from '../lib/auditFilterReaderAdapter';
import {
  buildDirectRawPrompt,
  cleanExcerptForImage,
  scoreFemaleSceneParagraph,
  type FemaleSceneScore,
} from '../lib/directRawPrompt';
import { matchCharactersInText } from '../lib/promptBuilder';
import { stripCustomXmlTags, transformNovelText } from '../lib/textEngine';
import { getChaptersByBook } from '../lib/db';
import { DEFAULT_STRIP_TAGS } from '../defaults';
import type {
  Book,
  Chapter,
  CharacterCard,
  ImageScheme,
  PromptMode,
  ReplaceRule,
} from '../types';

const INITIAL_CHIP_LIMIT = 180;

const PROFILE_META: Record<
  ScoringProfileId,
  { label: string; short: string; desc: string }
> = {
  sfw: {
    label: 'SFW 常规场景',
    short: 'SFW',
    desc: '默认清水/日常模式：对直白性描写与擦边词扣分',
  },
  nsfw: {
    label: 'NSFW 成人场景',
    short: 'NSFW',
    desc: '成人描写模式：直白与情欲词可转为加分，但未成年/校园/强迫/侮辱仍默认硬拦截',
  },
};

interface VisualSceneLexiconPanelProps {
  books?: Book[];
  activeBookId?: string | null;
  characters?: CharacterCard[];
  replaceRules?: ReplaceRule[];
  schemes?: ImageScheme[];
  activeSchemeId?: string;
  defaultPromptMode?: PromptMode;
  stripTags?: string;
}

interface ChapterPreviewItem {
  index: number;
  text: string;
  scored: FemaleSceneScore;
  matchedChars: CharacterCard[];
  promptPreview?: string;
  negativePreview?: string;
}

function formatWeight(weight: number): string {
  if (weight > 0) return `+${weight}`;
  return String(weight);
}

function parseCommaTerms(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(/[,，、;；\r\n]+/)
        .map((s) => s.trim())
        .filter(Boolean)
    )
  );
}

function formatCommaTerms(terms: string[]): string {
  return terms.join(', ');
}

function downloadTextFile(filename: string, content: string, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function makeGroupDrafts(group: VisualLexiconGroup | undefined) {
  const sfw = group ? getGroupRule(group, 'sfw') : { weight: 0, cap: 4, enabled: true, hardBlock: false };
  const nsfw = group ? getGroupRule(group, 'nsfw') : { weight: 0, cap: 4, enabled: true, hardBlock: false };
  return {
    sfwWeight: String(sfw.weight),
    sfwCap: String(sfw.cap),
    nsfwWeight: String(nsfw.weight),
    nsfwCap: String(nsfw.cap),
  };
}

export function VisualSceneLexiconPanel(props: VisualSceneLexiconPanelProps) {
  const {
    books = [],
    activeBookId = null,
    characters = [],
    replaceRules = [],
    schemes = [],
    activeSchemeId = '',
    defaultPromptMode = 'natural',
    stripTags = DEFAULT_STRIP_TAGS,
  } = props;

  const [lexicon, setLexicon] = useState<VisualSceneLexicon>(() => loadVisualSceneLexicon());
  const [activeId, setActiveId] = useState<string>(
    () => lexicon.groups[1]?.id || lexicon.groups[0]?.id || ''
  );
  const [minScoreDrafts, setMinScoreDrafts] = useState<Record<ScoringProfileId, string>>(() => ({
    sfw: String(getProfileMinScore(lexicon, 'sfw')),
    nsfw: String(getProfileMinScore(lexicon, 'nsfw')),
  }));
  const [groupDrafts, setGroupDrafts] = useState(() =>
    makeGroupDrafts(lexicon.groups[1] || lexicon.groups[0])
  );
  const [addInput, setAddInput] = useState('');
  const [whitelistInput, setWhitelistInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [showAllChips, setShowAllChips] = useState(false);
  const [bulkMode, setBulkMode] = useState(false);
  const [bulkDraft, setBulkDraft] = useState('');
  const [selectMode, setSelectMode] = useState(false);
  const [selectedTerms, setSelectedTerms] = useState<Set<string>>(() => new Set());
  const [confirmClearGroup, setConfirmClearGroup] = useState(false);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [notice, setNotice] = useState<{ text: string; isError?: boolean } | null>(null);
  const [testText, setTestText] = useState(
    '她轻撩耳边垂落的银色青丝，天鹅颈与精致锁骨在月光下泛着莹白光泽。素白襦裙的广袖随晚风轻扬，她微微回眸，嘴角泛起一抹温柔浅笑。'
  );

  // Chapter dry-run preview state
  const [previewBookId, setPreviewBookId] = useState<string>(
    () => activeBookId || books[0]?.id || ''
  );
  const [previewChapters, setPreviewChapters] = useState<Chapter[]>([]);
  const [previewChapterIndex, setPreviewChapterIndex] = useState<number>(0);
  const [previewProfile, setPreviewProfile] = useState<ScoringProfileId>(lexicon.activeProfile);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewDone, setPreviewDone] = useState(false);
  const [previewFilter, setPreviewFilter] = useState<'eligible' | 'blocked' | 'all'>('eligible');
  const [expandedPromptIdx, setExpandedPromptIdx] = useState<number | null>(null);

  useEffect(() => {
    if (!previewBookId && books.length > 0) {
      setPreviewBookId(activeBookId || books[0].id);
    }
  }, [activeBookId, books, previewBookId]);

  useEffect(() => {
    if (!previewBookId) {
      setPreviewChapters([]);
      return;
    }
    let cancelled = false;
    setPreviewLoading(true);
    setPreviewDone(false);
    void getChaptersByBook(previewBookId)
      .then((list) => {
        if (cancelled) return;
        setPreviewChapters(list);
        const book = books.find((b) => b.id === previewBookId);
        const defaultIdx = book
          ? Math.min(Math.max(0, book.progress.chapterIndex || 0), Math.max(0, list.length - 1))
          : 0;
        setPreviewChapterIndex(defaultIdx);
      })
      .catch(() => {
        if (!cancelled) setPreviewChapters([]);
      })
      .finally(() => {
        if (!cancelled) setPreviewLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [previewBookId, books]);

  const showNotice = (text: string, isError = false) => {
    setNotice({ text, isError });
    window.setTimeout(() => {
      setNotice((curr) => (curr?.text === text ? null : curr));
    }, 3400);
  };

  const syncAllDrafts = (next: VisualSceneLexicon, targetGroupId?: string) => {
    setMinScoreDrafts({
      sfw: String(getProfileMinScore(next, 'sfw')),
      nsfw: String(getProfileMinScore(next, 'nsfw')),
    });
    const gid = targetGroupId ?? activeId;
    const grp = next.groups.find((g) => g.id === gid) || next.groups[0];
    setGroupDrafts(makeGroupDrafts(grp));
  };

  const commit = (next: VisualSceneLexicon) => {
    const synced = syncLexiconActiveMirrors(next);
    setLexicon(synced);
    saveVisualSceneLexicon(synced);
    setMinScoreDrafts({
      sfw: String(getProfileMinScore(synced, 'sfw')),
      nsfw: String(getProfileMinScore(synced, 'nsfw')),
    });
  };

  const activeGroup = useMemo(
    () => lexicon.groups.find((g) => g.id === activeId) || lexicon.groups[0] || null,
    [lexicon.groups, activeId]
  );

  const handleSwitchActiveProfile = (profile: ScoringProfileId) => {
    commit({ ...lexicon, activeProfile: profile });
    setPreviewProfile(profile);
    showNotice(`已切换当前生效评分分组为「${PROFILE_META[profile].label}」`);
  };

  const updateProfileMinScore = (profile: ScoringProfileId, value: number) => {
    const clamped = Math.max(-500, Math.min(1000, Math.round(value)));
    commit({
      ...lexicon,
      profileMinScores: {
        ...lexicon.profileMinScores,
        [profile]: clamped,
      },
    });
  };

  const commitMinScoreDraft = (profile: ScoringProfileId) => {
    const trimmed = minScoreDrafts[profile].trim();
    const current = getProfileMinScore(lexicon, profile);
    if (!trimmed || trimmed === '-') {
      setMinScoreDrafts((prev) => ({ ...prev, [profile]: String(current) }));
      return;
    }
    const v = Number(trimmed);
    if (!Number.isFinite(v)) {
      setMinScoreDrafts((prev) => ({ ...prev, [profile]: String(current) }));
      return;
    }
    updateProfileMinScore(profile, v);
  };

  const updateGroupMeta = (id: string, patch: Partial<VisualLexiconGroup>) => {
    const nextGroups = lexicon.groups.map((g) => (g.id === id ? { ...g, ...patch } : g));
    commit({ ...lexicon, groups: nextGroups });
  };

  const updateGroupRule = (
    id: string,
    profile: ScoringProfileId,
    patch: Partial<GroupScoringRule>
  ) => {
    const nextGroups = lexicon.groups.map((g) => {
      if (g.id !== id) return g;
      const nextRule: GroupScoringRule = {
        ...getGroupRule(g, profile),
        ...patch,
      };
      return {
        ...g,
        scoring: {
          sfw: profile === 'sfw' ? nextRule : getGroupRule(g, 'sfw'),
          nsfw: profile === 'nsfw' ? nextRule : getGroupRule(g, 'nsfw'),
        },
      };
    });
    commit({ ...lexicon, groups: nextGroups });
    if (id === activeGroup?.id) {
      setGroupDrafts((prev) => ({
        ...prev,
        ...(typeof patch.weight === 'number'
          ? profile === 'sfw'
            ? { sfwWeight: String(patch.weight) }
            : { nsfwWeight: String(patch.weight) }
          : {}),
        ...(typeof patch.cap === 'number'
          ? profile === 'sfw'
            ? { sfwCap: String(patch.cap) }
            : { nsfwCap: String(patch.cap) }
          : {}),
      }));
    }
  };

  const commitWeightDraft = (profile: ScoringProfileId) => {
    if (!activeGroup) return;
    const rule = getGroupRule(activeGroup, profile);
    const key = profile === 'sfw' ? 'sfwWeight' : 'nsfwWeight';
    const trimmed = groupDrafts[key].trim();
    if (!trimmed || trimmed === '-') {
      setGroupDrafts((prev) => ({ ...prev, [key]: String(rule.weight) }));
      return;
    }
    const v = Number(trimmed);
    if (!Number.isFinite(v)) {
      setGroupDrafts((prev) => ({ ...prev, [key]: String(rule.weight) }));
      return;
    }
    const clamped = clampGroupWeight(v, rule.weight);
    updateGroupRule(activeGroup.id, profile, { weight: clamped });
  };

  const commitCapDraft = (profile: ScoringProfileId) => {
    if (!activeGroup) return;
    const rule = getGroupRule(activeGroup, profile);
    const key = profile === 'sfw' ? 'sfwCap' : 'nsfwCap';
    const trimmed = groupDrafts[key].trim();
    if (!trimmed) {
      setGroupDrafts((prev) => ({ ...prev, [key]: String(rule.cap) }));
      return;
    }
    const v = Number(trimmed);
    if (!Number.isFinite(v)) {
      setGroupDrafts((prev) => ({ ...prev, [key]: String(rule.cap) }));
      return;
    }
    const clamped = clampGroupCap(v, rule.cap);
    updateGroupRule(activeGroup.id, profile, { cap: clamped });
  };

  const switchGroup = (id: string) => {
    setActiveId(id);
    setBulkMode(false);
    setSelectMode(false);
    setSelectedTerms(new Set());
    setConfirmClearGroup(false);
    setSearchQuery('');
    setShowAllChips(false);
    setGroupDrafts(makeGroupDrafts(lexicon.groups.find((g) => g.id === id)));
  };

  const handleApplyPreset = (presetId: LexiconGenrePresetId) => {
    const next = applyLexiconGenrePreset(lexicon, presetId, lexicon.activeProfile);
    commit(next);
    syncAllDrafts(next, activeGroup?.id);
    const presetLabel = LEXICON_GENRE_PRESETS.find((p) => p.id === presetId)?.label || presetId;
    showNotice(
      `已将「${presetLabel}」应用到当前 ${PROFILE_META[lexicon.activeProfile].short} 评分分组（另一分组不受影响）`
    );
  };

  const handleAddWhitelist = (termInput?: string) => {
    const source = termInput ?? whitelistInput;
    const parts = source
      .split(/[\n,，、;；\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length === 0) return;
    const existing = new Set(lexicon.whitelistTerms);
    const added: string[] = [];
    for (const p of parts) {
      if (!existing.has(p)) {
        existing.add(p);
        added.push(p);
      }
    }
    if (added.length === 0) {
      showNotice('该例外词已在白名单中');
      return;
    }
    commit({ ...lexicon, whitelistTerms: [...added, ...lexicon.whitelistTerms] });
    if (termInput === undefined) setWhitelistInput('');
    showNotice(`已加入白名单例外词：${added.join('、')}`);
  };

  const handleRemoveWhitelist = (term: string) => {
    commit({
      ...lexicon,
      whitelistTerms: lexicon.whitelistTerms.filter((t) => t !== term),
    });
  };

  const handleAddGroup = () => {
    const newId = `custom_${Date.now()}`;
    const defaultRule: GroupScoringRule = { weight: 100, cap: 4, enabled: true, hardBlock: false };
    const newGroup: VisualLexiconGroup = {
      id: newId,
      label: `自定义分类 ${lexicon.groups.length + 1}`,
      desc: '可分别为 SFW 和 NSFW 修改分值（-500 到 +500）、计分上限与启停状态',
      weight: 100,
      cap: 4,
      enabled: true,
      hardBlock: false,
      scoring: { sfw: { ...defaultRule }, nsfw: { ...defaultRule } },
      isBuiltin: false,
      placeholder: '输入词条后回车添加',
      terms: [],
    };
    const next = { ...lexicon, groups: [...lexicon.groups, newGroup] };
    commit(next);
    switchGroup(newId);
    setGroupDrafts(makeGroupDrafts(newGroup));
    showNotice('已新增自定义分类，可在下方分别修改 SFW / NSFW 分值与词条');
  };

  const handleDeleteGroup = (group: VisualLexiconGroup) => {
    if (lexicon.groups.length <= 1) {
      showNotice('至少保留 1 个词库分类', true);
      return;
    }
    const remaining = lexicon.groups.filter((g) => g.id !== group.id);
    commit({ ...lexicon, groups: remaining });
    if (activeGroup?.id === group.id) {
      switchGroup(remaining[0].id);
      setGroupDrafts(makeGroupDrafts(remaining[0]));
    }
    showNotice(`已删除分类「${group.label}」`);
  };

  const handleResetGroup = (group: VisualLexiconGroup) => {
    const builtin = createDefaultBuiltinGroups().find((g) => g.id === group.id);
    if (!builtin) {
      showNotice('自定义分类没有默认词表，可直接编辑或删除', true);
      return;
    }
    const nextGroups = lexicon.groups.map((g) =>
      g.id === group.id
        ? {
            ...builtin,
            scoring: {
              sfw: { ...builtin.scoring.sfw },
              nsfw: { ...builtin.scoring.nsfw },
            },
          }
        : g
    );
    const next = { ...lexicon, groups: nextGroups };
    commit(next);
    syncAllDrafts(next, group.id);
    if (bulkMode) setBulkDraft(formatCommaTerms(builtin.terms));
    setSelectedTerms(new Set());
    setConfirmClearGroup(false);
    showNotice(`已恢复「${builtin.label}」默认词表及 SFW / NSFW 分值`);
  };

  const handleResetAll = () => {
    const fresh = createDefaultVisualSceneLexicon();
    commit(fresh);
    const nextActive = fresh.groups[1] || fresh.groups[0];
    setActiveId(nextActive?.id || '');
    setPreviewProfile(fresh.activeProfile);
    syncAllDrafts(fresh, nextActive?.id);
    setBulkMode(false);
    setSelectMode(false);
    setSelectedTerms(new Set());
    setConfirmClearGroup(false);
    showNotice('已恢复全部默认分类、词表及 SFW / NSFW 评分');
  };

  const filteredTerms = useMemo(() => {
    if (!activeGroup) return [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return activeGroup.terms;
    return activeGroup.terms.filter((t) => t.toLowerCase().includes(q));
  }, [activeGroup, searchQuery]);

  const visibleTerms = useMemo(() => {
    if (showAllChips || searchQuery.trim()) return filteredTerms;
    return filteredTerms.slice(0, INITIAL_CHIP_LIMIT);
  }, [filteredTerms, searchQuery, showAllChips]);

  const handleAddTerms = () => {
    if (!activeGroup) return;
    const parts = addInput
      .split(/[\n,，、;；\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length === 0) return;

    const existing = new Set(activeGroup.terms);
    const added: string[] = [];
    for (const p of parts) {
      if (!existing.has(p)) {
        existing.add(p);
        added.push(p);
      }
    }
    if (added.length === 0) {
      showNotice('这些词条已存在，无需重复添加');
      return;
    }
    updateGroupMeta(activeGroup.id, { terms: [...added, ...activeGroup.terms] });
    setAddInput('');
    showNotice(`已向「${activeGroup.label}」添加 ${added.length} 个词条`);
  };

  const handleRemoveTerm = (term: string) => {
    if (!activeGroup) return;
    updateGroupMeta(activeGroup.id, {
      terms: activeGroup.terms.filter((t) => t !== term),
    });
  };

  const handleSyncAuditAndProxy = () => {
    const auditConfig = loadAuditFilterConfig();
    const byType = buildDefaultProhibitedTypeLists({
      age: auditConfig.lexicon.age.terms,
      school: auditConfig.lexicon.school.terms,
      sensitive: auditConfig.lexicon.sensitive.terms,
    });
    const defaultsById = new Map(createDefaultBuiltinGroups().map((g) => [g.id, g]));
    const existingIds = new Set(lexicon.groups.map((g) => g.id));
    const nextGroups = lexicon.groups
      .filter((g) => g.id !== 'banViolence' && g.id !== 'banSelfHarm')
      .map((g) =>
        (PROHIBITED_TYPE_IDS as readonly string[]).includes(g.id)
          ? { ...g, terms: byType[g.id as keyof typeof byType] }
          : g
      );
    for (const id of PROHIBITED_TYPE_IDS) {
      if (!existingIds.has(id)) {
        const def = defaultsById.get(id);
        if (def) nextGroups.push({ ...def, terms: byType[id] });
      }
    }
    commit({ ...lexicon, groups: nextGroups });
    if (
      bulkMode &&
      activeGroup &&
      (PROHIBITED_TYPE_IDS as readonly string[]).includes(activeGroup.id)
    ) {
      setBulkDraft(formatCommaTerms(byType[activeGroup.id as keyof typeof byType]));
    }
    setSelectedTerms(new Set());
    const sum = PROHIBITED_TYPE_IDS.reduce((acc, id) => acc + byType[id].length, 0);
    showNotice(`已同步纯简体性违禁词库（共 ${sum} 词，${PROHIBITED_TYPE_IDS.length} 类）`);
  };

  const toggleBulkMode = () => {
    if (!activeGroup) return;
    if (!bulkMode) {
      setBulkDraft(formatCommaTerms(activeGroup.terms));
      setSelectMode(false);
      setSelectedTerms(new Set());
      setConfirmClearGroup(false);
      setBulkMode(true);
    } else {
      const parsed = parseCommaTerms(bulkDraft);
      updateGroupMeta(activeGroup.id, { terms: parsed });
      setBulkMode(false);
      setConfirmClearGroup(false);
      showNotice(`已保存「${activeGroup.label}」批量修改（共 ${parsed.length} 词）`);
    }
  };

  const toggleSelectMode = () => {
    setBulkMode(false);
    setConfirmClearGroup(false);
    setSelectMode((prev) => {
      if (prev) setSelectedTerms(new Set());
      return !prev;
    });
  };

  const toggleSelectTerm = (term: string) => {
    setSelectedTerms((prev) => {
      const next = new Set(prev);
      if (next.has(term)) next.delete(term);
      else next.add(term);
      return next;
    });
  };

  const handleSelectAllFiltered = () => {
    setSelectedTerms(new Set(filteredTerms));
  };

  const handleInvertSelected = () => {
    setSelectedTerms((prev) => {
      const next = new Set<string>();
      for (const term of filteredTerms) {
        if (!prev.has(term)) next.add(term);
      }
      return next;
    });
  };

  const handleDeleteSelected = () => {
    if (!activeGroup || selectedTerms.size === 0) return;
    const count = selectedTerms.size;
    updateGroupMeta(activeGroup.id, {
      terms: activeGroup.terms.filter((t) => !selectedTerms.has(t)),
    });
    setSelectedTerms(new Set());
    showNotice(`已从「${activeGroup.label}」批量删除 ${count} 个词条`);
  };

  const handleCopyTerms = (terms: string[], label: string) => {
    if (terms.length === 0) {
      showNotice('当前没有可复制的词条', true);
      return;
    }
    void navigator.clipboard
      ?.writeText(formatCommaTerms(terms))
      .then(() => showNotice(`已复制 ${label}（${terms.length} 词，逗号隔开）`))
      .catch(() => showNotice('复制失败，请检查剪贴板权限', true));
  };

  const handleExportTerms = (terms: string[], filename: string, label: string) => {
    if (terms.length === 0) {
      showNotice('当前没有可导出的词条', true);
      return;
    }
    downloadTextFile(filename, formatCommaTerms(terms));
    showNotice(`已导出 ${label}（${terms.length} 词，逗号隔开）`);
  };

  const handleClearActiveGroup = () => {
    if (!activeGroup) return;
    if (!confirmClearGroup) {
      setConfirmClearGroup(true);
      return;
    }
    updateGroupMeta(activeGroup.id, { terms: [] });
    setBulkDraft('');
    setSelectedTerms(new Set());
    setConfirmClearGroup(false);
    showNotice(`已清空「${activeGroup.label}」全部词条`);
  };

  const allUniqueTerms = useMemo(() => {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const g of lexicon.groups) {
      for (const t of g.terms) {
        if (!seen.has(t)) {
          seen.add(t);
          out.push(t);
        }
      }
    }
    return out;
  }, [lexicon.groups]);

  const handleCopyJson = () => {
    void navigator.clipboard
      ?.writeText(serializeVisualSceneLexicon(lexicon))
      .then(() => showNotice('视觉词库 JSON 已复制到剪贴板'))
      .catch(() => showNotice('复制失败，请检查剪贴板权限', true));
  };

  const handleExportJson = () => {
    downloadTextFile(
      'visual-scene-lexicon.json',
      serializeVisualSceneLexicon(lexicon),
      'application/json'
    );
    showNotice('已导出 visual-scene-lexicon.json');
  };

  const handleImportPaste = () => {
    try {
      const next = parseVisualSceneLexicon(pasteText.trim());
      commit(next);
      setPasteOpen(false);
      setPasteText('');
      setActiveId(next.groups[0]?.id || '');
      setPreviewProfile(next.activeProfile);
      syncAllDrafts(next, next.groups[0]?.id);
      setBulkMode(false);
      setSelectMode(false);
      setSelectedTerms(new Set());
      setConfirmClearGroup(false);
      showNotice('视觉词库导入成功');
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'JSON 解析失败', true);
    }
  };

  const testSfwResult = useMemo(
    () => scoreFemaleSceneParagraph(testText, [], [], lexicon, 'sfw'),
    [testText, lexicon]
  );
  const testNsfwResult = useMemo(
    () => scoreFemaleSceneParagraph(testText, [], [], lexicon, 'nsfw'),
    [testText, lexicon]
  );
  const activeTestResult = lexicon.activeProfile === 'nsfw' ? testNsfwResult : testSfwResult;

  const totalTerms = useMemo(
    () => lexicon.groups.reduce((sum, g) => sum + g.terms.length, 0),
    [lexicon.groups]
  );

  const previewBook = useMemo(
    () => books.find((b) => b.id === previewBookId) || null,
    [books, previewBookId]
  );
  const previewChapter = previewChapters[previewChapterIndex] || null;
  const previewScheme = useMemo(
    () =>
      schemes.find((s) => s.id === activeSchemeId) ||
      schemes[0] || {
        id: 'preview-default',
        name: '预览默认',
        model: '',
        sampler: '',
        steps: 28,
        scale: 5,
        noiseSchedule: 'karras',
        aspect: 'portrait' as const,
        width: 832,
        height: 1216,
        prefixPrompt: '',
        suffixPrompt: '',
        negativePrompt: '',
      },
    [schemes, activeSchemeId]
  );

  const previewResults = useMemo<ChapterPreviewItem[]>(() => {
    if (!previewDone || !previewBook || !previewChapter) return [];
    const cleaned = previewChapter.paragraphs.map((p) =>
      cleanExcerptForImage(
        stripCustomXmlTags(
          transformNovelText(p, replaceRules, previewBook.conversionMode, previewBook.id, true),
          stripTags
        )
      )
    );
    const items: ChapterPreviewItem[] = [];
    for (let i = 0; i < cleaned.length; i += 1) {
      const text = cleaned[i];
      if (text.length < 16) continue;
      const directChars = matchCharactersInText(text, characters, previewBook.id);
      const neighbor = [cleaned[i - 1] || '', cleaned[i + 1] || ''].filter(Boolean).join('\n');
      const neighborChars = neighbor
        ? matchCharactersInText(neighbor, characters, previewBook.id).filter(
            (nc) => !directChars.some((dc) => dc.id === nc.id)
          )
        : [];
      const scored = scoreFemaleSceneParagraph(
        text,
        directChars,
        neighborChars,
        lexicon,
        previewProfile
      );
      let promptPreview: string | undefined;
      let negativePreview: string | undefined;
      if (scored.eligible) {
        const promptMode: PromptMode = previewScheme.preferredPromptMode || defaultPromptMode;
        const built = buildDirectRawPrompt({
          rawText: text,
          matchedChars: directChars,
          scheme: previewScheme,
          promptMode,
          femaleFocus: true,
          lexicon,
          profile: previewProfile,
        });
        promptPreview = built.positivePrompt;
        negativePreview = built.negativePrompt;
      }
      items.push({ index: i, text, scored, matchedChars: directChars, promptPreview, negativePreview });
    }
    return items;
  }, [
    previewDone,
    previewBook,
    previewChapter,
    characters,
    replaceRules,
    stripTags,
    lexicon,
    previewScheme,
    defaultPromptMode,
    previewProfile,
  ]);

  const previewStats = useMemo(() => {
    let eligible = 0;
    let blocked = 0;
    for (const it of previewResults) {
      if (it.scored.eligible) eligible += 1;
      else if (it.scored.negativeScore < 0 || it.scored.groupHits.some((h) => h.hardBlocked))
        blocked += 1;
    }
    return { total: previewResults.length, eligible, blocked };
  }, [previewResults]);

  const filteredPreviewItems = useMemo(() => {
    if (previewFilter === 'eligible') {
      return [...previewResults]
        .filter((it) => it.scored.eligible)
        .sort((a, b) => b.scored.score - a.scored.score);
    }
    if (previewFilter === 'blocked') {
      return previewResults.filter(
        (it) =>
          !it.scored.eligible &&
          (it.scored.negativeScore < 0 || it.scored.groupHits.some((h) => h.hardBlocked))
      );
    }
    return previewResults;
  }, [previewResults, previewFilter]);

  const renderRuleEditorCard = (group: VisualLexiconGroup, profile: ScoringProfileId) => {
    const rule = getGroupRule(group, profile);
    const isActiveProfile = lexicon.activeProfile === profile;
    const weightKey = profile === 'sfw' ? 'sfwWeight' : 'nsfwWeight';
    const capKey = profile === 'sfw' ? 'sfwCap' : 'nsfwCap';
    const isNsfw = profile === 'nsfw';

    return (
      <div
        key={profile}
        className={`p-3.5 rounded-xl border space-y-2.5 ${
          isActiveProfile
            ? isNsfw
              ? 'border-[var(--danger)]/55 bg-[var(--danger)]/5'
              : 'border-[var(--accent)]/60 bg-[var(--accent-soft)]/50'
            : 'border-[var(--border-hairline)] bg-[var(--bg-canvas)]'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            <span
              className={`font-semibold ${
                isNsfw ? 'text-[var(--danger)]' : 'text-[var(--accent)]'
              }`}
            >
              {PROFILE_META[profile].label}
            </span>
            {isActiveProfile && (
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-[var(--text-secondary)]">
                当前生效
              </span>
            )}
          </div>
          <div className="flex items-center gap-3">
            <label className="flex items-center gap-1 cursor-pointer">
              <input
                type="checkbox"
                checked={rule.enabled}
                onChange={(e) =>
                  updateGroupRule(group.id, profile, { enabled: e.target.checked })
                }
                className="w-3.5 h-3.5 accent-[var(--accent)]"
              />
              <span className="text-[var(--text-secondary)]">启用</span>
            </label>
            <label className="flex items-center gap-1 cursor-pointer">
              <input
                type="checkbox"
                checked={rule.hardBlock}
                onChange={(e) =>
                  updateGroupRule(group.id, profile, { hardBlock: e.target.checked })
                }
                className="w-3.5 h-3.5 accent-[var(--danger)]"
              />
              <span className="text-[var(--text-secondary)]">命中跳过</span>
            </label>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-[var(--text-muted)]">分值</span>
          <input
            type="range"
            min={MIN_GROUP_WEIGHT}
            max={MAX_GROUP_WEIGHT}
            step={5}
            value={rule.weight}
            onChange={(e) =>
              updateGroupRule(group.id, profile, {
                weight: clampGroupWeight(e.target.value, rule.weight),
              })
            }
            className={`flex-1 min-w-[100px] ${
              rule.weight < 0 ? 'accent-[var(--danger)]' : 'accent-[var(--accent)]'
            }`}
          />
          <input
            type="text"
            inputMode="numeric"
            value={groupDrafts[weightKey]}
            onChange={(e) => {
              const val = e.target.value;
              if (/^-?\d*$/.test(val)) {
                setGroupDrafts((prev) => ({ ...prev, [weightKey]: val }));
              }
            }}
            onBlur={() => commitWeightDraft(profile)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                commitWeightDraft(profile);
                e.currentTarget.blur();
              }
            }}
            aria-label={`${PROFILE_META[profile].short} 单个命中分值`}
            className={`w-16 h-8 px-2 text-right rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] font-mono-tabular font-semibold focus:outline-none ${
              rule.weight < 0
                ? 'text-[var(--danger)] focus:border-[var(--danger)]'
                : rule.weight > 0
                  ? 'text-[var(--accent)] focus:border-[var(--accent)]'
                  : 'text-[var(--text-muted)]'
            }`}
          />

          <div className="flex items-center gap-1 ml-auto">
            <span className="text-[var(--text-muted)]">上限</span>
            <button
              type="button"
              onClick={() =>
                updateGroupRule(group.id, profile, {
                  cap: clampGroupCap(rule.cap - 1, rule.cap),
                })
              }
              disabled={rule.cap <= MIN_GROUP_CAP}
              aria-label={`减少 ${PROFILE_META[profile].short} 计分上限`}
              className="w-7 h-7 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] flex items-center justify-center text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-40"
            >
              <Minus className="w-3 h-3" />
            </button>
            <input
              type="text"
              inputMode="numeric"
              value={groupDrafts[capKey]}
              onChange={(e) => {
                const val = e.target.value;
                if (/^\d*$/.test(val)) {
                  setGroupDrafts((prev) => ({ ...prev, [capKey]: val }));
                }
              }}
              onBlur={() => commitCapDraft(profile)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  commitCapDraft(profile);
                  e.currentTarget.blur();
                }
              }}
              aria-label={`${PROFILE_META[profile].short} 计分上限`}
              className="w-10 h-7 px-1 text-center rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] font-mono-tabular focus:outline-none focus:border-[var(--accent)]"
            />
            <button
              type="button"
              onClick={() =>
                updateGroupRule(group.id, profile, {
                  cap: clampGroupCap(rule.cap + 1, rule.cap),
                })
              }
              disabled={rule.cap >= MAX_GROUP_CAP}
              aria-label={`增加 ${PROFILE_META[profile].short} 计分上限`}
              className="w-7 h-7 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] flex items-center justify-center text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-40"
            >
              <Plus className="w-3 h-3" />
            </button>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-6 pt-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-[var(--accent)]" />
            <span>视觉画面词库（SFW / NSFW 双分组评分）</span>
            <span className="text-xs font-normal text-[var(--text-muted)] tabular-nums">
              {lexicon.groups.length} 组 · 共 {totalTerms} 词
            </span>
          </h2>
          <p className="text-xs text-[var(--text-secondary)] mt-1 leading-relaxed">
            词表共享一份，但每个分类和阈值都支持按 SFW（常规）与 NSFW（成人）独立设置 -500 ~ +500 分值、计分上限、启停与命中跳过。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleSyncAuditAndProxy}
            className="h-9 px-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs font-medium flex items-center gap-1.5 hover:border-[var(--accent)] hover:text-[var(--accent)]"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>同步纯简体性违禁词</span>
          </button>
          <button
            type="button"
            onClick={() => setPasteOpen((prev) => !prev)}
            className="h-9 px-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs font-medium hover:bg-[var(--bg-subtle)]"
          >
            导入 JSON
          </button>
          <button
            type="button"
            onClick={() => handleCopyTerms(allUniqueTerms, '全部去重词条')}
            className="h-9 px-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs font-medium flex items-center gap-1.5 hover:bg-[var(--bg-subtle)]"
          >
            <Copy className="w-3.5 h-3.5" />
            <span>复制全部词（逗号）</span>
          </button>
          <button
            type="button"
            onClick={() =>
              handleExportTerms(allUniqueTerms, 'visual-scene-terms.txt', '全部去重词条')
            }
            className="h-9 px-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs font-medium flex items-center gap-1.5 hover:bg-[var(--bg-subtle)]"
          >
            <Download className="w-3.5 h-3.5" />
            <span>导出词表（逗号）</span>
          </button>
          <button
            type="button"
            onClick={handleCopyJson}
            className="h-9 px-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs font-medium flex items-center gap-1.5 hover:bg-[var(--bg-subtle)]"
          >
            <Copy className="w-3.5 h-3.5" />
            <span>复制 JSON</span>
          </button>
          <button
            type="button"
            onClick={handleExportJson}
            className="h-9 px-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs font-medium flex items-center gap-1.5 hover:bg-[var(--bg-subtle)]"
          >
            <Download className="w-3.5 h-3.5" />
            <span>导出 JSON</span>
          </button>
          <button
            type="button"
            onClick={handleResetAll}
            className="h-9 px-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs font-medium text-[var(--text-secondary)] flex items-center gap-1.5 hover:text-[var(--danger)]"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>全部默认</span>
          </button>
        </div>
      </div>

      {notice && (
        <p
          className={`text-xs px-3 py-2 rounded-lg border ${
            notice.isError
              ? 'border-[var(--danger)]/40 bg-[var(--danger)]/10 text-[var(--danger)]'
              : 'border-[var(--accent)]/40 bg-[var(--accent-soft)] text-[var(--accent)]'
          }`}
        >
          {notice.text}
        </p>
      )}

      {pasteOpen && (
        <div className="p-4 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] space-y-3">
          <p className="text-xs font-medium">粘贴视觉词库 JSON 配置（兼容旧版格式）</p>
          <textarea
            rows={4}
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            placeholder='{"version": 6, "activeProfile": "sfw", "profileMinScores": {"sfw": 140, "nsfw": 120}, "groups": [...]}'
            className="w-full p-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-mono-tabular focus:outline-none focus:border-[var(--accent)]"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setPasteOpen(false);
                setPasteText('');
              }}
              className="h-9 px-3 rounded-lg border border-[var(--border-hairline)] text-xs text-[var(--text-secondary)]"
            >
              取消
            </button>
            <button
              type="button"
              onClick={handleImportPaste}
              className="h-9 px-3.5 rounded-lg bg-[var(--accent)] text-white text-xs font-medium"
            >
              确认导入
            </button>
          </div>
        </div>
      )}

      {/* SFW / NSFW Scoring Profile Switcher + Independent Thresholds */}
      <section className="p-4 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="text-sm font-semibold block">当前生效评分分组（自动插画按此分组打分）</span>
            <span className="text-xs text-[var(--text-muted)]">
              两个分组可分别设置最低入选阈值及每个分类的分数；未成年、强迫侵害、女性侮辱在两个分组均默认硬拦截。
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {SCORING_PROFILE_IDS.map((pid) => {
            const active = lexicon.activeProfile === pid;
            const isNsfw = pid === 'nsfw';
            const minVal = getProfileMinScore(lexicon, pid);
            return (
              <div
                key={pid}
                className={`p-3.5 rounded-xl border space-y-2.5 transition-colors ${
                  active
                    ? isNsfw
                      ? 'border-[var(--danger)]/70 bg-[var(--danger)]/10'
                      : 'border-[var(--accent)] bg-[var(--accent-soft)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-canvas)]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-sm font-semibold flex items-center gap-1.5">
                      <span
                        className={
                          isNsfw ? 'text-[var(--danger)]' : 'text-[var(--accent)]'
                        }
                      >
                        {PROFILE_META[pid].label}
                      </span>
                    </div>
                    <p className="text-[11px] text-[var(--text-muted)] mt-0.5 leading-relaxed">
                      {PROFILE_META[pid].desc}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleSwitchActiveProfile(pid)}
                    disabled={active}
                    className={`h-7 px-2.5 rounded-lg text-[11px] font-medium shrink-0 border ${
                      active
                        ? 'border-transparent bg-[var(--bg-surface)] text-[var(--text-secondary)] cursor-default'
                        : isNsfw
                          ? 'border-[var(--danger)]/50 bg-[var(--bg-surface)] text-[var(--danger)] hover:bg-[var(--danger)]/10'
                          : 'border-[var(--accent)]/60 bg-[var(--bg-surface)] text-[var(--accent)] hover:bg-[var(--accent-soft)]'
                    }`}
                  >
                    {active ? '生效中' : '设为生效'}
                  </button>
                </div>

                <label className="flex items-center gap-2 text-xs">
                  <span className="text-[var(--text-secondary)] shrink-0">最低入选分</span>
                  <input
                    type="range"
                    min={-200}
                    max={500}
                    step={10}
                    value={Math.max(-200, Math.min(500, minVal))}
                    onChange={(e) => updateProfileMinScore(pid, Number(e.target.value))}
                    className={`flex-1 ${
                      isNsfw ? 'accent-[var(--danger)]' : 'accent-[var(--accent)]'
                    }`}
                  />
                  <input
                    type="text"
                    inputMode="numeric"
                    value={minScoreDrafts[pid]}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (/^-?\d*$/.test(val)) {
                        setMinScoreDrafts((prev) => ({ ...prev, [pid]: val }));
                      }
                    }}
                    onBlur={() => commitMinScoreDraft(pid)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        commitMinScoreDraft(pid);
                        e.currentTarget.blur();
                      }
                    }}
                    aria-label={`${PROFILE_META[pid].short} 最低入选分`}
                    className="w-16 h-8 px-2 text-right rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] font-mono-tabular font-semibold focus:outline-none focus:border-[var(--accent)]"
                  />
                  <span className="text-[var(--text-muted)]">分</span>
                </label>
              </div>
            );
          })}
        </div>

        <div className="pt-2 border-t border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[var(--text-muted)]">
              题材预设（作用于当前 {PROFILE_META[lexicon.activeProfile].short}）：
            </span>
            {LEXICON_GENRE_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                title={preset.desc}
                onClick={() => handleApplyPreset(preset.id)}
                className="h-7 px-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] hover:border-[var(--accent)] hover:text-[var(--accent)] font-medium transition-colors"
              >
                {preset.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={lexicon.stripDialogueInPrompt}
                onChange={(e) =>
                  commit({ ...lexicon, stripDialogueInPrompt: e.target.checked })
                }
                className="w-4 h-4 accent-[var(--accent)]"
              />
              <span className="text-[var(--text-secondary)]">精简提示词对白噪音</span>
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={lexicon.enableTagHints}
                onChange={(e) => commit({ ...lexicon, enableTagHints: e.target.checked })}
                className="w-4 h-4 accent-[var(--accent)]"
              />
              <span className="text-[var(--text-secondary)]">tags 模式补充英文视觉标签</span>
            </label>
          </div>
        </div>
      </section>

      {/* Whitelist exceptions bar */}
      <div className="p-3.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold flex items-center gap-1.5 text-[var(--text-secondary)]">
            <ShieldCheck className="w-3.5 h-3.5 text-[var(--accent)]" />
            <span>白名单例外词（避免特定书名/常用词误触发负分或拦截）</span>
            <span className="font-normal text-[var(--text-muted)] tabular-nums">
              {lexicon.whitelistTerms.length} 词
            </span>
          </span>
          <div className="flex items-center gap-1.5 w-full sm:w-auto">
            <input
              type="text"
              value={whitelistInput}
              onChange={(e) => setWhitelistInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleAddWhitelist();
                }
              }}
              placeholder="输入例外词后回车..."
              className="flex-1 sm:w-48 h-8 px-2.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs focus:outline-none focus:border-[var(--accent)]"
            />
            <button
              type="button"
              onClick={() => handleAddWhitelist()}
              className="h-8 px-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs font-medium hover:border-[var(--accent)] hover:text-[var(--accent)] shrink-0"
            >
              添加例外
            </button>
          </div>
        </div>
        {lexicon.whitelistTerms.length > 0 && (
          <div className="flex flex-wrap gap-1.5 pt-1">
            {lexicon.whitelistTerms.map((term) => (
              <span
                key={term}
                className="inline-flex items-center gap-1 h-6 pl-2 pr-1 rounded-md border border-[var(--accent)]/35 bg-[var(--accent-soft)] text-[11px] text-[var(--accent)]"
              >
                <span>{term}</span>
                <button
                  type="button"
                  onClick={() => handleRemoveWhitelist(term)}
                  aria-label={`移除例外词 ${term}`}
                  className="w-4 h-4 rounded flex items-center justify-center hover:text-[var(--danger)]"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Unified category cards showing BOTH SFW & NSFW scores */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
        {lexicon.groups.map((group) => {
          const active = activeGroup?.id === group.id;
          const sfwRule = getGroupRule(group, 'sfw');
          const nsfwRule = getGroupRule(group, 'nsfw');
          const currentRule = getGroupRule(group, lexicon.activeProfile);
          const isNeg = currentRule.weight < 0;
          const fmt = (r: GroupScoringRule) =>
            !r.enabled ? '关' : r.hardBlock ? '跳' : formatWeight(r.weight);
          return (
            <button
              key={group.id}
              type="button"
              onClick={() => switchGroup(group.id)}
              className={`p-2.5 rounded-xl border text-left transition-colors ${
                active
                  ? isNeg
                    ? 'border-[var(--danger)]/70 bg-[var(--danger)]/10'
                    : 'border-[var(--accent)] bg-[var(--accent-soft)]'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)]'
              } ${!currentRule.enabled ? 'opacity-60' : ''}`}
            >
              <div className="flex items-center justify-between gap-1">
                <span
                  className={`text-xs font-semibold truncate ${
                    active
                      ? isNeg
                        ? 'text-[var(--danger)]'
                        : 'text-[var(--accent)]'
                      : 'text-[var(--text-primary)]'
                  }`}
                >
                  {group.label}
                </span>
                <span className="text-[11px] font-mono-tabular text-[var(--text-muted)] shrink-0">
                  {group.terms.length}
                </span>
              </div>
              <div className="flex items-center gap-2 text-[10px] font-mono-tabular mt-1">
                <span
                  className={
                    !sfwRule.enabled
                      ? 'text-[var(--text-muted)]'
                      : sfwRule.weight < 0 || sfwRule.hardBlock
                        ? 'text-[var(--danger)]'
                        : 'text-[var(--accent)]'
                  }
                >
                  S:{fmt(sfwRule)}
                </span>
                <span
                  className={
                    !nsfwRule.enabled
                      ? 'text-[var(--text-muted)]'
                      : nsfwRule.weight < 0 || nsfwRule.hardBlock
                        ? 'text-[var(--danger)]'
                        : 'text-[var(--accent)]'
                  }
                >
                  N:{fmt(nsfwRule)}
                </span>
              </div>
            </button>
          );
        })}

        <button
          type="button"
          onClick={handleAddGroup}
          className="p-2.5 rounded-xl border border-dashed border-[var(--border-hairline)] bg-[var(--bg-canvas)] hover:border-[var(--accent)] hover:text-[var(--accent)] text-[var(--text-secondary)] flex items-center justify-center gap-1.5 text-xs font-medium min-h-[58px] transition-colors"
        >
          <Plus className="w-4 h-4" />
          <span>新增分类</span>
        </button>
      </div>

      {/* Active group editor with side-by-side SFW & NSFW scoring */}
      {activeGroup && (
        <section className="p-5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex-1 min-w-[240px] space-y-2">
              <div className="flex flex-wrap items-center gap-3">
                <input
                  type="text"
                  value={activeGroup.label}
                  onChange={(e) => updateGroupMeta(activeGroup.id, { label: e.target.value })}
                  maxLength={40}
                  aria-label="分类名称"
                  className="h-9 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm font-semibold focus:outline-none focus:border-[var(--accent)] w-48"
                />
                <span className="text-xs text-[var(--text-muted)] tabular-nums">
                  {activeGroup.terms.length} 词
                </span>
                <label className="flex items-center gap-1.5 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(activeGroup.isFemaleGate)}
                    onChange={(e) =>
                      updateGroupMeta(activeGroup.id, { isFemaleGate: e.target.checked })
                    }
                    className="w-3.5 h-3.5 accent-[var(--accent)]"
                  />
                  <span className="text-[var(--text-secondary)]">作为主体门槛（共享）</span>
                </label>
              </div>
              <input
                type="text"
                value={activeGroup.desc}
                onChange={(e) => updateGroupMeta(activeGroup.id, { desc: e.target.value })}
                maxLength={200}
                placeholder="输入分类说明..."
                aria-label="分类说明"
                className="w-full h-8 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs text-[var(--text-secondary)] focus:outline-none focus:border-[var(--accent)]"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={toggleBulkMode}
                className={`h-8 px-3 rounded-lg border text-xs font-medium transition-colors ${
                  bulkMode
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-canvas)] hover:border-[var(--accent)] hover:text-[var(--accent)]'
                }`}
              >
                {bulkMode ? '保存批量编辑' : '批量编辑（逗号）'}
              </button>
              <button
                type="button"
                onClick={toggleSelectMode}
                className={`h-8 px-3 rounded-lg border text-xs font-medium flex items-center gap-1 transition-colors ${
                  selectMode
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-canvas)] hover:border-[var(--accent)] hover:text-[var(--accent)]'
                }`}
              >
                <CheckSquare className="w-3.5 h-3.5" />
                <span>{selectMode ? '退出多选' : '批量管理'}</span>
              </button>
              <button
                type="button"
                onClick={() => handleCopyTerms(activeGroup.terms, `「${activeGroup.label}」`)}
                className="h-8 px-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-secondary)] flex items-center gap-1 hover:text-[var(--accent)]"
              >
                <Copy className="w-3 h-3" />
                <span>复制本类</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  handleExportTerms(
                    activeGroup.terms,
                    `lexicon-${activeGroup.id}.txt`,
                    `「${activeGroup.label}」`
                  )
                }
                className="h-8 px-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-secondary)] flex items-center gap-1 hover:text-[var(--accent)]"
              >
                <Download className="w-3 h-3" />
                <span>导出本类</span>
              </button>
              {activeGroup.isBuiltin && (
                <button
                  type="button"
                  onClick={() => handleResetGroup(activeGroup)}
                  className="h-8 px-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-secondary)] hover:text-[var(--accent)]"
                >
                  恢复默认
                </button>
              )}
              <button
                type="button"
                onClick={() => handleDeleteGroup(activeGroup)}
                className="h-8 px-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-secondary)] flex items-center gap-1 hover:border-[var(--danger)]/60 hover:text-[var(--danger)]"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>删除分类</span>
              </button>
            </div>
          </div>

          {/* Dual editable SFW / NSFW scoring cards */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {renderRuleEditorCard(activeGroup, 'sfw')}
            {renderRuleEditorCard(activeGroup, 'nsfw')}
          </div>

          {bulkMode ? (
            <div className="space-y-2">
              <textarea
                rows={8}
                value={bulkDraft}
                onChange={(e) => setBulkDraft(e.target.value)}
                placeholder="词条用逗号隔开，例如：锁骨, 肩颈, 手腕（保存时自动去重；粘贴换行内容也会自动识别）"
                className="w-full p-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-mono-tabular leading-relaxed focus:outline-none focus:border-[var(--accent)]"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      handleCopyTerms(parseCommaTerms(bulkDraft), `「${activeGroup.label}」草稿`)
                    }
                    className="h-8 px-2.5 rounded-lg border border-[var(--border-hairline)] text-xs text-[var(--text-secondary)] hover:text-[var(--accent)] flex items-center gap-1"
                  >
                    <Copy className="w-3 h-3" />
                    <span>复制（逗号）</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      handleExportTerms(
                        parseCommaTerms(bulkDraft),
                        `lexicon-${activeGroup.id}.txt`,
                        `「${activeGroup.label}」草稿`
                      )
                    }
                    className="h-8 px-2.5 rounded-lg border border-[var(--border-hairline)] text-xs text-[var(--text-secondary)] hover:text-[var(--accent)] flex items-center gap-1"
                  >
                    <Download className="w-3 h-3" />
                    <span>导出（逗号）</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleClearActiveGroup}
                    className={`h-8 px-2.5 rounded-lg border text-xs flex items-center gap-1 ${
                      confirmClearGroup
                        ? 'border-[var(--danger)] bg-[var(--danger)]/10 text-[var(--danger)] font-medium'
                        : 'border-[var(--border-hairline)] text-[var(--text-secondary)] hover:text-[var(--danger)]'
                    }`}
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>{confirmClearGroup ? '再次点击确认清空' : '清空本类'}</span>
                  </button>
                  {confirmClearGroup && (
                    <button
                      type="button"
                      onClick={() => setConfirmClearGroup(false)}
                      className="h-8 px-2 text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    >
                      取消清空
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setBulkMode(false);
                      setConfirmClearGroup(false);
                    }}
                    className="h-8 px-3 rounded-lg border border-[var(--border-hairline)] text-xs text-[var(--text-secondary)]"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    onClick={toggleBulkMode}
                    className="h-8 px-3.5 rounded-lg bg-[var(--accent)] text-white text-xs font-medium"
                  >
                    保存本类词表
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap gap-2">
                <div className="flex-1 min-w-[200px] flex gap-2">
                  <input
                    type="text"
                    value={addInput}
                    onChange={(e) => setAddInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddTerms();
                      }
                    }}
                    placeholder={`添加词条（逗号/空格批量添加）：${activeGroup.placeholder || '输入词条'}`}
                    className="flex-1 h-9 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs focus:outline-none focus:border-[var(--accent)]"
                  />
                  <button
                    type="button"
                    onClick={handleAddTerms}
                    className="h-9 px-3 rounded-lg bg-[var(--accent)] text-white text-xs font-medium flex items-center gap-1 shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>添加</span>
                  </button>
                </div>
                <div className="relative w-full sm:w-52">
                  <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="搜索本类全部词条..."
                    className="w-full h-9 pl-8 pr-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs focus:outline-none focus:border-[var(--accent)]"
                  />
                </div>
              </div>

              {selectMode && (
                <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--accent)]/40 text-xs">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-medium text-[var(--text-primary)] tabular-nums mr-1">
                      已选 {selectedTerms.size} / {filteredTerms.length}
                    </span>
                    <button
                      type="button"
                      onClick={handleSelectAllFiltered}
                      className="h-7 px-2 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                    >
                      全选当前
                    </button>
                    <button
                      type="button"
                      onClick={handleInvertSelected}
                      className="h-7 px-2 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                    >
                      反选
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedTerms(new Set())}
                      className="h-7 px-2 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:text-[var(--text-primary)] text-[var(--text-secondary)]"
                    >
                      清空选择
                    </button>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={selectedTerms.size === 0}
                      onClick={() =>
                        handleCopyTerms(
                          activeGroup.terms.filter((t) => selectedTerms.has(t)),
                          '已选词条'
                        )
                      }
                      className="h-7 px-2.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-40 flex items-center gap-1"
                    >
                      <Copy className="w-3 h-3" />
                      <span>复制选中</span>
                    </button>
                    <button
                      type="button"
                      disabled={selectedTerms.size === 0}
                      onClick={() =>
                        handleExportTerms(
                          activeGroup.terms.filter((t) => selectedTerms.has(t)),
                          `lexicon-${activeGroup.id}-selected.txt`,
                          '已选词条'
                        )
                      }
                      className="h-7 px-2.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-40 flex items-center gap-1"
                    >
                      <Download className="w-3 h-3" />
                      <span>导出选中</span>
                    </button>
                    <button
                      type="button"
                      disabled={selectedTerms.size === 0}
                      onClick={handleDeleteSelected}
                      className="h-7 px-2.5 rounded-md border border-[var(--danger)]/50 bg-[var(--danger)]/10 text-[var(--danger)] font-medium disabled:opacity-40 flex items-center gap-1"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>删除选中（{selectedTerms.size}）</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleClearActiveGroup}
                      className={`h-7 px-2.5 rounded-md border flex items-center gap-1 ${
                        confirmClearGroup
                          ? 'border-[var(--danger)] bg-[var(--danger)] text-white font-medium'
                          : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--danger)]'
                      }`}
                    >
                      <span>{confirmClearGroup ? '确认清空本类' : '清空本类'}</span>
                    </button>
                  </div>
                </div>
              )}

              {filteredTerms.length === 0 ? (
                <p className="text-xs text-[var(--text-muted)] py-6 text-center border border-dashed border-[var(--border-hairline)] rounded-xl">
                  {searchQuery ? '未搜索到匹配词条' : '本类暂无词条，在上方输入框添加即可'}
                </p>
              ) : (
                <div className="space-y-2">
                  <div className="flex flex-wrap gap-1.5 max-h-72 overflow-y-auto p-1">
                    {visibleTerms.map((term) => {
                      if (selectMode) {
                        const checked = selectedTerms.has(term);
                        return (
                          <button
                            key={term}
                            type="button"
                            onClick={() => toggleSelectTerm(term)}
                            className={`inline-flex items-center gap-1 h-7 px-2 rounded-md border text-xs transition-colors ${
                              checked
                                ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)] font-medium'
                                : 'border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-primary)] hover:border-[var(--accent)]/50'
                            }`}
                          >
                            {checked ? (
                              <CheckSquare className="w-3 h-3 shrink-0" />
                            ) : (
                              <Square className="w-3 h-3 shrink-0 text-[var(--text-muted)]" />
                            )}
                            <span>{term}</span>
                          </button>
                        );
                      }
                      return (
                        <span
                          key={term}
                          className="inline-flex items-center gap-1 h-7 pl-2.5 pr-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
                        >
                          <span>{term}</span>
                          <button
                            type="button"
                            onClick={() => handleRemoveTerm(term)}
                            aria-label={`删除 ${term}`}
                            className="w-5 h-5 rounded flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--danger)] hover:bg-[var(--bg-subtle)]"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </span>
                      );
                    })}
                  </div>
                  {!searchQuery.trim() && filteredTerms.length > INITIAL_CHIP_LIMIT && (
                    <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)] pt-1">
                      <span>
                        当前展示 {visibleTerms.length} / {filteredTerms.length} 词（可用搜索栏快速定位）
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowAllChips((prev) => !prev)}
                        className="text-[var(--accent)] hover:underline"
                      >
                        {showAllChips ? '收起部分词条' : `展开全部（${filteredTerms.length} 词）`}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </section>
      )}

      {/* Single paragraph live test bench comparing SFW vs NSFW */}
      <section className="p-4 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold text-[var(--text-secondary)]">
            单段打分对比测试（SFW / NSFW 同步显示）
          </span>
          <div className="flex flex-wrap items-center gap-3 text-xs font-medium tabular-nums">
            <span className={testSfwResult.eligible ? 'text-[var(--accent)]' : 'text-[var(--danger)]'}>
              SFW：{testSfwResult.eligible ? '入选' : '跳过'} {testSfwResult.score} 分
            </span>
            <span className={testNsfwResult.eligible ? 'text-[var(--accent)]' : 'text-[var(--danger)]'}>
              NSFW：{testNsfwResult.eligible ? '入选' : '跳过'} {testNsfwResult.score} 分
            </span>
          </div>
        </div>
        <textarea
          rows={3}
          value={testText}
          onChange={(e) => setTestText(e.target.value)}
          placeholder="粘贴一段小说正文，实时对比 SFW 与 NSFW 两种分组的得分..."
          className="w-full p-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs leading-relaxed focus:outline-none focus:border-[var(--accent)]"
        />
        <p className="text-[11px] text-[var(--text-muted)]">
          当前生效（{PROFILE_META[lexicon.activeProfile].short}）判定：
          <span className={activeTestResult.eligible ? 'text-[var(--accent)]' : 'text-[var(--danger)]'}>
            {activeTestResult.reason}
          </span>
          {activeTestResult.comboBonus > 0 ? ` · 组合分 +${activeTestResult.comboBonus}` : ''}
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-[11px]">
          {activeTestResult.groupHits.map((gh) => {
            const isNeg = gh.delta < 0 || gh.hardBlocked;
            return (
              <div
                key={gh.id}
                className={`px-2.5 py-1.5 rounded-lg border ${
                  isNeg
                    ? 'bg-[var(--danger)]/10 border-[var(--danger)]/35'
                    : 'bg-[var(--bg-canvas)] border-[var(--border-hairline)]'
                }`}
              >
                <span
                  className={`font-semibold ${
                    isNeg ? 'text-[var(--danger)]' : 'text-[var(--text-secondary)]'
                  }`}
                >
                  {gh.label}（{gh.hardBlocked ? `直接跳过 / ${formatWeight(gh.delta)}` : `${formatWeight(gh.delta)} 分`}）：
                </span>
                <span className="text-[var(--text-primary)]">{gh.hits.join('、')}</span>
              </div>
            );
          })}
        </div>
      </section>

      {/* Full chapter dry-run preview */}
      {books.length > 0 && (
        <section className="p-4 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="text-xs font-semibold flex items-center gap-1.5">
                <Eye className="w-3.5 h-3.5 text-[var(--accent)]" />
                <span>整章预览选段（不调用生图接口）</span>
              </span>
              <span className="text-[11px] text-[var(--text-muted)]">
                可切换 SFW 或 NSFW 试跑一整章，查看入选/拦截原因与最终提示词。
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={previewProfile}
                onChange={(e) => setPreviewProfile(e.target.value as ScoringProfileId)}
                aria-label="选择预览评分分组"
                className="h-8 px-2.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-medium"
              >
                <option value="sfw">SFW 常规</option>
                <option value="nsfw">NSFW 成人</option>
              </select>
              <select
                value={previewBookId}
                onChange={(e) => {
                  setPreviewBookId(e.target.value);
                  setExpandedPromptIdx(null);
                }}
                aria-label="选择预览书籍"
                className="h-8 px-2.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs max-w-[160px]"
              >
                {books.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.title}
                  </option>
                ))}
              </select>
              <select
                value={previewChapterIndex}
                onChange={(e) => {
                  setPreviewChapterIndex(Number(e.target.value));
                  setExpandedPromptIdx(null);
                }}
                disabled={previewLoading || previewChapters.length === 0}
                aria-label="选择预览章节"
                className="h-8 px-2.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs max-w-[180px]"
              >
                {previewChapters.map((ch, idx) => (
                  <option key={ch.id} value={idx}>
                    {ch.title || `第 ${idx + 1} 章`}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => {
                  setPreviewDone(true);
                  setExpandedPromptIdx(null);
                }}
                disabled={previewLoading || !previewChapter}
                className="h-8 px-3 rounded-lg bg-[var(--accent)] text-white text-xs font-medium disabled:opacity-50"
              >
                {previewDone ? '刷新预览' : '预览本章选段'}
              </button>
            </div>
          </div>

          {previewDone && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--border-hairline)] text-xs">
                <span className="text-[var(--text-secondary)] tabular-nums">
                  {PROFILE_META[previewProfile].short} · 有效段落 {previewStats.total} 段 ·{' '}
                  <strong className="text-[var(--accent)]">入选 {previewStats.eligible} 段</strong> ·{' '}
                  <strong className="text-[var(--danger)]">负分/跳过 {previewStats.blocked} 段</strong>
                </span>
                <div className="flex items-center gap-1">
                  {(
                    [
                      ['eligible', `入选 (${previewStats.eligible})`],
                      ['blocked', `被拦截 (${previewStats.blocked})`],
                      ['all', `全部 (${previewStats.total})`],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setPreviewFilter(key)}
                      className={`h-7 px-2.5 rounded-lg border text-[11px] font-medium ${
                        previewFilter === key
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                          : 'border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {filteredPreviewItems.length === 0 ? (
                <p className="text-xs text-[var(--text-muted)] py-5 text-center border border-dashed border-[var(--border-hairline)] rounded-lg">
                  当前筛选下无匹配段落
                </p>
              ) : (
                <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
                  {filteredPreviewItems.slice(0, 60).map((item) => {
                    const negHits = item.scored.groupHits.filter((h) => h.delta < 0 || h.hardBlocked);
                    const isExpanded = expandedPromptIdx === item.index;
                    return (
                      <div
                        key={item.index}
                        className={`p-3 rounded-lg border text-xs space-y-1.5 ${
                          item.scored.eligible
                            ? 'bg-[var(--bg-canvas)] border-[var(--border-hairline)]'
                            : 'bg-[var(--danger)]/5 border-[var(--danger)]/25'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span
                            className={`font-semibold tabular-nums ${
                              item.scored.eligible ? 'text-[var(--accent)]' : 'text-[var(--danger)]'
                            }`}
                          >
                            第 {item.index + 1} 段 · {item.scored.eligible ? '入选' : '跳过'}（
                            {item.scored.score} 分）
                            {item.matchedChars.length > 0
                              ? ` · 角色：${item.matchedChars.map((c) => c.name).join('、')}`
                              : ''}
                          </span>
                          <span className="text-[11px] text-[var(--text-muted)]">
                            {item.scored.reason}
                          </span>
                        </div>

                        <p className="text-[var(--text-primary)] leading-relaxed line-clamp-2">
                          {item.text}
                        </p>

                        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                          {item.scored.groupHits.map((gh) => {
                            const isNeg = gh.delta < 0 || gh.hardBlocked;
                            return (
                              <span
                                key={gh.id}
                                className={`px-2 py-0.5 rounded border ${
                                  isNeg
                                    ? 'bg-[var(--danger)]/10 border-[var(--danger)]/35 text-[var(--danger)]'
                                    : 'bg-[var(--bg-surface)] border-[var(--border-hairline)] text-[var(--text-secondary)]'
                                }`}
                              >
                                {gh.label} {formatWeight(gh.delta)}：{gh.hits.slice(0, 4).join('、')}
                              </span>
                            );
                          })}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 pt-0.5">
                          {item.promptPreview && (
                            <button
                              type="button"
                              onClick={() => setExpandedPromptIdx(isExpanded ? null : item.index)}
                              className="text-[11px] text-[var(--accent)] hover:underline"
                            >
                              {isExpanded ? '收起最终提示词' : '查看最终提示词'}
                            </button>
                          )}
                          {!item.scored.eligible &&
                            negHits.slice(0, 1).flatMap((nh) =>
                              nh.hits.slice(0, 3).map((hitTerm) => (
                                <button
                                  key={`${nh.id}:${hitTerm}`}
                                  type="button"
                                  onClick={() => handleAddWhitelist(hitTerm)}
                                  className="text-[11px] px-2 py-0.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                                >
                                  放行「{hitTerm}」
                                </button>
                              ))
                            )}
                        </div>

                        {isExpanded && item.promptPreview && (
                          <div className="mt-1.5 p-2.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] space-y-1 text-[11px] font-mono-tabular break-all">
                            <div>
                              <span className="text-[var(--text-muted)]">正向：</span>
                              <span className="text-[var(--text-primary)]">{item.promptPreview}</span>
                            </div>
                            {item.negativePreview && (
                              <div>
                                <span className="text-[var(--text-muted)]">负向：</span>
                                <span className="text-[var(--text-secondary)]">
                                  {item.negativePreview}
                                </span>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </section>
      )}
    </div>
  );
}
