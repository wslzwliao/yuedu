export type AppTab = 'shelf' | 'gallery' | 'logs' | 'config';
export type ConfigSection = 'endpoints' | 'presets' | 'schemes' | 'characters' | 'visual-lexicon' | 'translation' | 'twintail' | 'shushan' | 'system';
export type ReaderTheme =
  | 'paper'
  | 'parchment'
  | 'linen'
  | 'sage'
  | 'sky'
  | 'blush'
  | 'charcoal'
  | 'night'
  | 'oled';
export type PageTurnMode = 'scroll' | 'slide';
export type ReaderFontFamily = 'serif' | 'sans' | 'kai';
export type ConversionMode = 'none' | 't2s' | 'tw2sp' | 's2t' | 's2twp';
export type PromptMode = 'tags' | 'natural';
export type AspectPreset = 'portrait' | 'landscape' | 'square' | 'auto';
export type AuthHeaderMode = 'bearer' | 'x-api-key' | 'raw';
export type PayloadFormat = 'novelai' | 'latent' | 'simple' | 'openai-images';
export type ImageRoutingMode = 'single' | 'round-robin' | 'random' | 'priority';
export type PromptRole = 'system' | 'user' | 'assistant';

export interface Book {
  id: string;
  title: string;
  author: string;
  format: 'txt' | 'epub';
  coverDataUrl?: string;
  chapterCount: number;
  totalChars: number;
  createdAt: number;
  lastReadAt: number;
  progress: {
    chapterIndex: number;
    paragraphIndex: number;
  };
  conversionMode: ConversionMode;
  defaultSchemeId?: string;
  defaultPresetId?: string;
  encoding?: string;
}

export interface InlineSegment {
  type: 'text' | 'link';
  text: string;
  href?: string;
  targetChapterIndex?: number;
  targetParagraphIndex?: number;
}

export interface ChapterImage {
  assetId: string;
  alt?: string;
}

export interface ChapterBlock {
  segments?: InlineSegment[];
  images?: ChapterImage[];
  anchorIds?: string[];
  isHeading?: boolean;
}

export interface BookAsset {
  id: string;
  bookId: string;
  mime: string;
  dataUrl: string;
}

export interface Chapter {
  id: string;
  bookId: string;
  index: number;
  title: string;
  paragraphs: string[];
  blocks?: ChapterBlock[];
}

/** Compact, per-chapter narrative memory. Novel text remains in the chapters store. */
export interface ChapterMemory {
  id: string;
  bookId: string;
  chapterId: string;
  chapterIndex: number;
  chapterTitle: string;
  version: 1;
  status: 'ready' | 'stale' | 'empty';
  summary: string;
  keyEvents: string[];
  characters: Array<{ name: string; aliases?: string[]; appearanceTags?: string; appearanceDescriptionZh?: string; state?: string; relationship?: string }>;
  scenes: Array<{ location: string; description?: string; mood?: string }>;
  visualMoments: Array<{ paragraphIndex: number; summary: string; reason?: string; sceneKey?: string }>;
  /** Ordered chapter-local outfit changes; never copied into permanent character cards. */
  outfitTimeline?: Array<{ paragraphIndex: number; characterName: string; outfit: string; change: string; evidence?: string }>;
  /** Chapter-specific magic, illusion, supernatural and fantastical visual phenomena. */
  fantasyElements?: string[];
  illustrationHistory: Array<{ illustrationId: string; paragraphIndex: number; summary: string; sceneKey?: string; createdAt: number }>;
  sourceContentHash?: string;
  generatedAt?: number;
  updatedAt: number;
}

export interface CharCaptionItem {
  caption: string;
  negative?: string;
  center?: { x: number; y: number };
  name?: string;
}

export interface IllustrationRecipe {
  positivePrompt: string;
  prefixPrompt?: string;
  bodyPrompt?: string;
  suffixPrompt?: string;
  negativePrompt: string;
  charCaptions?: CharCaptionItem[];
  rawSelection: string;
  contextSnippet?: string;
  model: string;
  endpointName: string;
  endpointId?: string;
  schemeName: string;
  sampler: string;
  steps: number;
  scale: number;
  width: number;
  height: number;
  seed: number;
  promptMode: PromptMode;
  presetName?: string;
  fallbackReason?: string;
  userWish?: string;
  /** Original TwinTail storyboard-level character/state changes, retained for traceability. */
  storyboardChanges?: unknown;
  /** Stable storyboard ordering retained with the saved image after the queue is cleared. */
  storyboardBatchId?: string;
  storyboardFrameIndex?: number;
  storyboardFrameCount?: number;
  storyboardFrameLabel?: string;
  /** Persisted rollback token for an explicitly applied TwinTail character review. */
  twinTailCharacterChangeUndo?: unknown;
}

export interface Illustration {
  id: string;
  bookId: string;
  chapterId: string;
  chapterIndex: number;
  chapterTitle: string;
  paragraphIndex: number;
  characterIds: string[];
  imageDataUrl: string;
  createdAt: number;
  recipe: IllustrationRecipe;
}

export interface ImageEndpoint {
  id: string;
  name: string;
  url: string;
  apiKey: string;
  authHeaderMode: AuthHeaderMode;
  payloadFormat: PayloadFormat;
  concurrency: number;
  enabled: boolean;
  rotationEnabled?: boolean;
  supportedModels?: string[];
  priority?: number;
}

export type ReasoningEffort = '' | 'minimal' | 'low' | 'medium' | 'high';

export type AiProtocol = 'openai' | 'responses' | 'gemini' | 'anthropic';

export interface AiProtocolProfile {
  baseUrl: string;
  apiKey: string;
  model: string;
}

export interface AiFallbackEndpoint {
  id: string;
  name: string;
  protocol: AiProtocol;
  baseUrl: string;
  apiKey: string;
  model: string;
  enabled: boolean;
  rotationEnabled?: boolean;
  priority: number;
}

export interface OpenAiConfig {
  protocol?: AiProtocol;
  /** Last-used endpoint credentials/model, remembered independently per protocol. */
  protocolProfiles?: Partial<Record<AiProtocol, AiProtocolProfile>>;
  /** Optional AI prompt-extraction endpoints used for rotation/failover. */
  aiFallbackEndpoints?: AiFallbackEndpoint[];
  aiRoutingMode?: ImageRoutingMode;
  aiPriority?: number;
  baseUrl: string;
  apiKey: string;
  model: string;
  temperature: number;
  maxTokens: number;
  contextBefore: number;
  contextAfter: number;
  promptMode: PromptMode;
  customStripTags?: string;
  reasoningEffort?: ReasoningEffort;
  jsonMode?: boolean;
  /** Use submit_story_output only for detected TwinTail BaiBai-Image requests. */
  twinTailToolTransportEnabled?: boolean;
  /** Minimum output-token budget for detected BaiBai-Image Tag requests on Gemini 4 profiles; defaults to the original 2400-token request budget. */
  twinTailBaiBaiImageMaxTokens?: number;
}

export interface PromptBlock {
  id: string;
  title: string;
  role: PromptRole;
  content: string;
  enabled: boolean;
  modeFilter: 'all' | PromptMode;
  isSystemNote?: boolean;
  source?: 'native' | 'sillytavern';
}

export interface PromptPreset {
  id: string;
  name: string;
  description: string;
  blocks: PromptBlock[];
  stPlacement?: 'before' | 'after';
}

export interface ImageScheme {
  id: string;
  name: string;
  model: string;
  sampler: string;
  steps: number;
  scale: number;
  noiseSchedule: string;
  aspect: AspectPreset;
  width: number;
  height: number;
  prefixPrompt: string;
  suffixPrompt: string;
  negativePrompt: string;
  endpointId?: string;
  preferredPromptMode?: PromptMode;
  seed?: number;
  previewText?: string;
}

export interface CharacterOutfit {
  id: string;
  name: string;
  description: string;
}

export interface CharacterVisualMark {
  type?: string;
  location?: string;
  silhouette?: string;
  internalStructure?: string;
  extensions?: string;
  colors?: string;
  activationState?: string;
  originalDescription?: string;
}

export interface CharacterCard {
  id: string;
  name: string;
  aliases: string[];
  /** English Danbooru tags / image prompt; retained as the canonical legacy field. */
  appearanceTags: string;
  /** User-editable Chinese source description for the English appearance prompt. */
  appearanceDescriptionZh?: string;
  /** Per-character preference used only when the story and outfit records leave clothing details unspecified. */
  clothingStylePreference?: 'conservative' | 'moderate' | 'open';
  /** Persistent visible lettering, tattoos, runes or marks; exact wording may be Chinese or English. */
  visualTextDetails?: string;
  /** Structured, backward-compatible detail fields for a single persistent visual mark. */
  visualMark?: CharacterVisualMark;
  /** Reusable outfit templates; current wear state remains in characterMemory.currentOutfit. */
  outfits?: CharacterOutfit[];
  bookId?: string; // undefined = global
  note?: string;
}

export interface ReaderSettings {
  theme: ReaderTheme;
  fontSize: number;
  lineHeight: number;
  paragraphGap: number;
  maxWidth: number;
  uiDark: boolean;
  collapseImages: boolean;
  pageTurnMode: PageTurnMode;
  fontFamily: ReaderFontFamily;
  horizontalPadding: number;
  autoGenEnabled: boolean;
  autoGenChapter: boolean;
  autoGenChapterCount: number;
  autoGenPageIntervalEnabled: boolean;
  autoGenPageInterval: number;
  autoGenPageLead: number;
  autoGenCustomFocus: string;
  /** Automatic illustration preference: legacy 'male' prefers women, 'female' prefers men; 'neutral' has no gender weighting. */
  autoGenAudience?: 'male' | 'female' | 'neutral';
  autoGenUseAiPrompt?: boolean;
  /** Automatic scene selection strategy; visual preserves the legacy lexicon selector. */
  autoGenSelectionMode?: 'visual' | 'ai' | 'hybrid';
  /** Whether compact per-chapter narrative memories may be read/updated. */
  chapterMemoryEnabled?: boolean;
  /** Whether to run the optional post-generation age/body consistency audit. */
  ageBodyConsistencyEnabled?: boolean;
  /** Whether to add prompt guidance for character poses, spatial relations and relative body proportions. */
  spatialRelationGuidanceEnabled?: boolean;
  /** Long chapters are only scanned up to this many source characters in automatic mode. */
  autoGenMaxSearchChars?: number;
  /** Page-turn selection scans a much smaller local window for a single illustration. */
  autoGenPageMaxSearchChars?: number;
  /** Per-book/per-chapter page-turn watermark and unspent interval count. */
  autoGenPageProgress?: Record<string, { furthestPage: number; forwardCount: number }>;
  /** Minimum paragraph distance between generated illustrations; 0 disables spacing enforcement. */
  autoGenMinImageGap?: number;
  bgImageDataUrl?: string;
  bgImageOpacity?: number;
  bgImageTextTone?: 'auto' | 'dark' | 'light';
  manualGenPreference?: string;
  /** Novel-scoped default clothing style; individual character cards may override it. */
  bookClothingStylePreferences?: Record<string, 'conservative' | 'moderate' | 'open'>;
  inlineIllustrationWidth?: number;
  inlineIllustrationMaxHeight?: number;
  imageRoutingMode?: ImageRoutingMode;
  /** TwinTail v5.6.31 Shushan controls; defaults mirror the original plugin. */
  shushanSpecEnabled?: boolean;
  shushanSpecMode?: 'map';
  shushanAutoStatureAnchor?: boolean;
  shushanStatureAnchorEnabled?: boolean;
  shushanExperienceAnchorEnabled?: boolean;
  shushanMindAnchorEnabled?: boolean;
  shushanAnchorForceEnabled?: boolean;
  shushanAnchorForcePersist?: boolean;
  shushanMindAnchorEscapeEnabled?: boolean;
  shushanMindAnchorTemplate?: string;
  shushanPersonaAnchorEnabled?: boolean;
  shushanPersonaAllAgesEnabled?: boolean;
  shushanPersonaForceEnabled?: boolean;
  shushanPersonaForcePersist?: boolean;
  shushanNpcMemoEnabled?: boolean;
  shushanNpcMemoAutoCreateEnabled?: boolean;
}

export interface QueueTask {
  id: string;
  status: 'preparing' | 'queued' | 'running' | 'done' | 'error';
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
  contextSnippet?: string;
  promptMode: PromptMode;
  presetName?: string;
  fallbackReason?: string;
  userWish?: string;
  error?: string;
  createdAt: number;
  resultId?: string;
  attemptedEndpointIds?: string[];
  /** Preview tasks are not saved to the gallery/database. */
  previewOnly?: boolean;
  /** Image scheme that owns this preview result; keeps cards isolated. */
  previewSchemeId?: string;
  /** TwinTail storyboard grouping; absent for ordinary single-image tasks. */
  storyboardBatchId?: string;
  storyboardFrameIndex?: number;
  storyboardFrameCount?: number;
  storyboardFrameLabel?: string;
  /** Original batch-level changes returned by TwinTail BaiBai-Image. */
  storyboardChanges?: unknown;
}

export interface ExportPresetBundle {
  version: 1;
  presets: PromptPreset[];
}

export type ApiLogCategory = 'openai' | 'image' | 'plugin';
export type ApiLogAction =
  | 'chat'
  | 'models'
  | 'generate'
  | 'test'
  | 'lifecycle'
  | 'prepare'
  | 'diagnostic';
export type ApiLogOutcome = 'pending' | 'success' | 'refusal' | 'empty' | 'error' | 'timeout';

export interface ApiLogEntry {
  id: string;
  time: number;
  category: ApiLogCategory;
  action: ApiLogAction;
  method: string;
  target: string;
  status: number;
  durationMs: number;
  ok: boolean;
  outcome: ApiLogOutcome;
  source?: string;
  finishReason?: string;
  model?: string;
  summary: string;
  detail?: string;
  preview?: string;
}

export interface ApiLogCounts {
  all: number;
  pending: number;
  success: number;
  refusal: number;
  empty: number;
  error: number;
  timeout: number;
}
