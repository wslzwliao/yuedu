import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import {
  DEFAULT_CHARACTERS,
  DEFAULT_ENDPOINTS,
  DEFAULT_OPENAI_CONFIG,
  DEFAULT_PRESETS,
  DEFAULT_READER_SETTINGS,
  DEFAULT_SCHEMES,
  SAMPLE_BOOKS,
  SAMPLE_CHAPTERS,
} from '../defaults';
import { normalizeCharacterMemoryStore, type CharacterMemoryStore } from './characterMemory';
import { appendChapterIllustrationMemory, removeChapterIllustrationMemory } from './chapterMemory';
import type {
  Book,
  BookAsset,
  Chapter,
  CharacterCard,
  Illustration,
  ImageEndpoint,
  ImageScheme,
  OpenAiConfig,
  PromptPreset,
  ReaderSettings,
  ChapterMemory,
} from '../types';

interface InkReaderDB extends DBSchema {
  books: {
    key: string;
    value: Book;
  };
  chapters: {
    key: string;
    value: Chapter;
    indexes: { 'by-book': string };
  };
  bookAssets: {
    key: string;
    value: BookAsset;
    indexes: { 'by-book': string };
  };
  illustrations: {
    key: string;
    value: Illustration;
    indexes: { 'by-book': string; 'by-chapter': string };
  };
  chapterMemories: {
    key: string;
    value: ChapterMemory;
    indexes: { 'by-book': string; 'by-chapter': string };
  };
  kv: {
    key: string;
    value: unknown;
  };
}

let dbPromise: Promise<IDBPDatabase<InkReaderDB>> | null = null;
let idbOpenDiagnostics = '尚未收到数据库打开事件';

function inspectExistingReaderDatabase(): Promise<string> {
  return new Promise((resolve) => {
    let settled = false;
    let timer: number | undefined;
    const finish = (message: string) => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) window.clearTimeout(timer);
      resolve(message);
    };
    try {
      // No version is supplied: this opens the existing database without requesting an upgrade.
      const request = indexedDB.open('inkframe-reader-v1');
      request.onsuccess = () => {
        const db = request.result;
        const stores = Array.from(db.objectStoreNames);
        const version = db.version;
        db.close();
        finish('目标数据库只读打开：成功（版本 ' + version + '；数据表：' + (stores.join(', ') || '无') + '；连接已关闭）');
      };
      request.onerror = () => finish('目标数据库只读打开：失败（' + (request.error?.name || '未知错误') + ': ' + (request.error?.message || '无错误详情') + '）');
      request.onblocked = () => finish('目标数据库只读打开：收到 blocked 事件');
      timer = window.setTimeout(() => finish('目标数据库只读打开：5 秒内没有响应'), 5000);
    } catch (error) {
      finish('目标数据库只读打开：调用异常（' + (error instanceof Error ? error.message : String(error)) + '）');
    }
  });
}

async function inspectReaderDatabase(): Promise<string> {
  try {
    if (typeof indexedDB.databases !== 'function') {
      return '目标数据库清单：当前浏览器不支持 indexedDB.databases()';
    }
    const databases = await indexedDB.databases();
    const target = databases.find((item) => item.name === 'inkframe-reader-v1');
    if (!target) return '目标数据库清单：未发现 inkframe-reader-v1';
    return '目标数据库清单：已存在 inkframe-reader-v1，版本 ' + String(target.version ?? '未知');
  } catch (error) {
    return '目标数据库清单：读取失败（' + (error instanceof Error ? error.message : String(error)) + '）';
  }
}

function reportHydrationStage(stage: string): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('yuedu:hydration-stage', { detail: stage }));
  }
}

/**
 * Test the browser's native IndexedDB implementation independently from the
 * application's database. Uses a disposable database name and removes it
 * after a successful open; it never touches the reader database or its data.
 */
function probeIndexedDbRuntime(): Promise<string> {
  return new Promise((resolve) => {
    const probeName = '__yuedu_idb_runtime_probe__';
    let settled = false;
    let timer: number | undefined;
    let request: IDBOpenDBRequest;
    const finish = (message: string) => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) window.clearTimeout(timer);
      resolve(message);
    };
    try {
      request = indexedDB.open(probeName, 1);
      request.onupgradeneeded = () => {
        // Intentionally empty: this is a disposable capability probe.
      };
      request.onsuccess = () => {
        const probeDb = request.result;
        const version = probeDb.version;
        probeDb.close();
        const deletion = indexedDB.deleteDatabase(probeName);
        deletion.onsuccess = () => finish('独立 IndexedDB 测试：成功（可打开，版本 ' + version + '，临时测试库已清理）');
        deletion.onerror = () => finish('独立 IndexedDB 测试：打开成功（版本 ' + version + '），但临时测试库清理失败');
        deletion.onblocked = () => finish('独立 IndexedDB 测试：打开成功（版本 ' + version + '），但临时测试库删除被阻塞');
      };
      request.onerror = () => finish('独立 IndexedDB 测试：失败（' + (request.error?.name || '未知错误') + ': ' + (request.error?.message || '无错误详情') + '）');
      request.onblocked = () => finish('独立 IndexedDB 测试：被其他连接阻塞（blocked）');
      timer = window.setTimeout(() => finish('独立 IndexedDB 测试：新建临时数据库也在 4 秒内没有响应'), 4000);
    } catch (error) {
      finish('独立 IndexedDB 测试：调用异常（' + (error instanceof Error ? error.message : String(error)) + '）');
    }
  });
}

function getDb() {
  if (!dbPromise) {
    dbPromise = openDB<InkReaderDB>('inkframe-reader-v1', 3, {
      blocked() {
        idbOpenDiagnostics = '收到 blocked：数据库升级请求被其他连接阻塞';
        // Another tab may still hold an older connection and prevent an upgrade.
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new Event('yuedu:idb-blocked'));
        }
        console.warn('[yuedu] IndexedDB upgrade is blocked by another open page.');
      },
      blocking() {
        idbOpenDiagnostics = '收到 blocking：当前连接被要求关闭以允许其他页面升级';
        // Close this tab's connection when another tab needs to upgrade the schema.
        void dbPromise?.then((db) => db.close()).catch(() => undefined);
        dbPromise = null;
      },
      upgrade(db, oldVersion, newVersion) {
        idbOpenDiagnostics = '收到 upgrade：oldVersion=' + oldVersion + '，newVersion=' + String(newVersion ?? 'null');
        if (!db.objectStoreNames.contains('books')) {
          db.createObjectStore('books', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('chapters')) {
          const chStore = db.createObjectStore('chapters', { keyPath: 'id' });
          chStore.createIndex('by-book', 'bookId');
        }
        if (!db.objectStoreNames.contains('bookAssets')) {
          const assetStore = db.createObjectStore('bookAssets', { keyPath: 'id' });
          assetStore.createIndex('by-book', 'bookId');
        }
        if (!db.objectStoreNames.contains('illustrations')) {
          const illStore = db.createObjectStore('illustrations', { keyPath: 'id' });
          illStore.createIndex('by-book', 'bookId');
          illStore.createIndex('by-chapter', 'chapterId');
        }
        if (!db.objectStoreNames.contains('chapterMemories')) {
          const memoryStore = db.createObjectStore('chapterMemories', { keyPath: 'id' });
          memoryStore.createIndex('by-book', 'bookId');
          memoryStore.createIndex('by-chapter', 'chapterId', { unique: true });
        }
        if (!db.objectStoreNames.contains('kv')) {
          db.createObjectStore('kv');
        }
      },
    }).catch((error: unknown) => {
      idbOpenDiagnostics = '收到 open error：' + (error instanceof Error ? error.name + ': ' + error.message : String(error));
      // Do not cache a rejected open request; a later retry must be able to reopen it.
      dbPromise = null;
      throw error;
    });
  }
  return dbPromise;
}

const LS_OPENAI_BACKUP_KEY = 'inkframe-backup:openaiConfig';
const LS_ENDPOINTS_BACKUP_KEY = 'inkframe-backup:endpoints';
const LS_CHARACTER_MEMORY_BACKUP_KEY = 'inkframe-backup:characterMemory';

function writeLocalBackup(key: string, value: unknown): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    if (key === 'openaiConfig') {
      window.localStorage.setItem(LS_OPENAI_BACKUP_KEY, JSON.stringify(value));
    } else if (key === 'endpoints') {
      window.localStorage.setItem(LS_ENDPOINTS_BACKUP_KEY, JSON.stringify(value));
    } else if (key === 'characterMemory:v1') {
      window.localStorage.setItem(LS_CHARACTER_MEMORY_BACKUP_KEY, JSON.stringify(value));
    }
  } catch {
    // Ignore storage quota or private mode failures
  }
}

function readOpenAiBackup(): Partial<OpenAiConfig> | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(LS_OPENAI_BACKUP_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Partial<OpenAiConfig>) : null;
  } catch {
    return null;
  }
}

function readEndpointsBackup(): ImageEndpoint[] | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(LS_ENDPOINTS_BACKUP_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0 ? (parsed as ImageEndpoint[]) : null;
  } catch {
    return null;
  }
}

export async function requestPersistentStorage(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.storage) return false;
  try {
    if (typeof navigator.storage.persisted === 'function') {
      const already = await navigator.storage.persisted();
      if (already) return true;
    }
    if (typeof navigator.storage.persist === 'function') {
      return await navigator.storage.persist();
    }
  } catch {
    // Ignore unsupported browser errors
  }
  return false;
}

export interface HydratedState {
  books: Book[];
  illustrations: Illustration[];
  endpoints: ImageEndpoint[];
  openaiConfig: OpenAiConfig;
  presets: PromptPreset[];
  schemes: ImageScheme[];
  characters: CharacterCard[];
  readerSettings: ReaderSettings;
  activePresetId: string;
  activeSchemeId: string;
  activeEndpointId: string;
}

export async function hydrateDatabase(): Promise<HydratedState> {
  // Ask the browser to keep IndexedDB/localStorage across updates and disk pressure
  void requestPersistentStorage();

  const openaiBackup = readOpenAiBackup();
  const endpointsBackup = readEndpointsBackup();

  reportHydrationStage('正在打开本地数据库…');
  if (typeof indexedDB === 'undefined') {
    throw new Error('当前浏览器环境不支持 IndexedDB，无法读取本地书库。请使用支持本地数据库的浏览器打开 yuedu。');
  }
  // Some Android browser/WebView combinations can leave an IndexedDB open
  // request pending without firing either success, error, or blocked.
  // Bound the wait so the UI can report this specific failure instead of
  // spinning forever. The underlying request is kept intact; no data is changed.
  const opening = getDb();
  let openTimeout: number | undefined;
  let db: IDBPDatabase<InkReaderDB>;
  try {
    db = await Promise.race([
      opening,
      new Promise<never>((_, reject) => {
        openTimeout = window.setTimeout(() => {
          void Promise.all([probeIndexedDbRuntime(), inspectReaderDatabase(), inspectExistingReaderDatabase()]).then(([probeResult, databaseResult, readonlyResult]) => {
            const browser = typeof navigator !== 'undefined' ? navigator.userAgent : 'unknown';
            const origin = typeof location !== 'undefined' ? location.origin : 'unknown';
            const secure = typeof window !== 'undefined' ? String(window.isSecureContext) : 'unknown';
            reject(new Error(
              [
                '打开本地数据库超过 15 秒仍未完成（IndexedDB open pending）。',
                probeResult,
                databaseResult,
                readonlyResult,
                '目标数据库打开事件：' + idbOpenDiagnostics,
                '当前连接：' + origin,
                '安全上下文：' + secure,
                '浏览器信息：' + browser,
                '请不要清除浏览器数据。请把完整诊断信息发给开发者。'
              ].join('\n')
            ));
          });
        }, 15000);
      }),
    ]);
  } catch (error) {
    // A timed-out open request cannot be cancelled by the IndexedDB API.
    // Release the cached promise so Retry can issue a fresh request, and close
    // the old connection if the browser eventually completes that request.
    if (dbPromise === opening) dbPromise = null;
    void opening.then((lateDb) => lateDb.close()).catch(() => undefined);
    throw error;
  } finally {
    if (openTimeout !== undefined) window.clearTimeout(openTimeout);
  }
  reportHydrationStage('数据库已打开，正在检查数据迁移…');
  const retiredCleanupDone = await db.get('kv', 'retiredHiddenModulesCleanupV1');
  if (!retiredCleanupDone) {
    reportHydrationStage('正在执行兼容性数据迁移…');
    const tx = db.transaction('kv', 'readwrite');
    await Promise.all([tx.store.delete('replaceRules'), tx.store.delete('localAiSettings'), tx.store.delete('customLocalModels')]);
    const savedTranslator = await tx.store.get('translatorSettings');
    if (savedTranslator && typeof savedTranslator === 'object' && (savedTranslator as { backend?: unknown }).backend === 'local-ai') {
      await tx.store.put({ ...(savedTranslator as Record<string, unknown>), backend: 'free-web' }, 'translatorSettings');
    }
    await tx.store.put(true, 'retiredHiddenModulesCleanupV1');
    await tx.done;
    try { window.localStorage?.removeItem('yuedu:audit-filter:v1'); window.localStorage?.removeItem('inkframe_text_cleaning_v1'); } catch { /* Ignore unavailable browser storage. */ }
  }
  reportHydrationStage('正在检查书库初始化状态…');
  const initialized = await db.get('kv', 'initialized');

  if (!initialized) {
    reportHydrationStage('首次初始化书库数据…');
    const initialEndpoints = endpointsBackup || DEFAULT_ENDPOINTS;
    const initialOpenAi: OpenAiConfig = {
      ...DEFAULT_OPENAI_CONFIG,
      ...(openaiBackup || {}),
    };
    const tx = db.transaction(['books', 'chapters', 'kv'], 'readwrite');
    for (const book of SAMPLE_BOOKS) {
      await tx.objectStore('books').put(book);
    }
    for (const ch of SAMPLE_CHAPTERS) {
      await tx.objectStore('chapters').put(ch);
    }
    await tx.objectStore('kv').put(initialEndpoints, 'endpoints');
    await tx.objectStore('kv').put(initialOpenAi, 'openaiConfig');
    await tx.objectStore('kv').put(DEFAULT_PRESETS, 'presets');
    await tx.objectStore('kv').put(DEFAULT_SCHEMES, 'schemes');
    await tx.objectStore('kv').put(DEFAULT_CHARACTERS, 'characters');
    await tx.objectStore('kv').put(DEFAULT_READER_SETTINGS, 'readerSettings');
    await tx.objectStore('kv').put(DEFAULT_PRESETS[0].id, 'activePresetId');
    await tx.objectStore('kv').put(DEFAULT_SCHEMES[0].id, 'activeSchemeId');
    await tx.objectStore('kv').put(initialEndpoints[0]?.id || DEFAULT_ENDPOINTS[0].id, 'activeEndpointId');
    await tx.objectStore('kv').put(true, 'initialized');
    await tx.done;
  }

  reportHydrationStage('正在读取书籍、图片和配置…');
  const [
    books,
    illustrations,
    endpoints,
    openaiConfig,
    presets,
    schemes,
    characters,
    readerSettings,
    activePresetId,
    activeSchemeId,
    activeEndpointId,
  ] = await Promise.all([
    db.getAll('books'),
    db.getAll('illustrations'),
    db.get('kv', 'endpoints'),
    db.get('kv', 'openaiConfig'),
    db.get('kv', 'presets'),
    db.get('kv', 'schemes'),
    db.get('kv', 'characters'),
    db.get('kv', 'readerSettings'),
    db.get('kv', 'activePresetId'),
    db.get('kv', 'activeSchemeId'),
    db.get('kv', 'activeEndpointId'),
  ]);

  reportHydrationStage('正在整理书库数据和恢复配置…');
  const sortedBooks = [...books].sort((a, b) => b.lastReadAt - a.lastReadAt);
  const sortedIllustrations = [...illustrations].sort((a, b) => b.createdAt - a.createdAt);
  let resolvedActivePresetId = typeof activePresetId === 'string' ? activePresetId : DEFAULT_PRESETS[0].id;

  // Merge OpenAI config with localStorage backup if IndexedDB lost a saved key
  const idbOpenAi = (openaiConfig as Partial<OpenAiConfig>) || {};
  const validEfforts = new Set(['', 'minimal', 'low', 'medium', 'high']);
  const rawEffort = typeof idbOpenAi.reasoningEffort === 'string' ? idbOpenAi.reasoningEffort : '';
  const mergedOpenAi: OpenAiConfig = {
    ...DEFAULT_OPENAI_CONFIG,
    ...idbOpenAi,
    customStripTags:
      typeof idbOpenAi.customStripTags === 'string'
        ? idbOpenAi.customStripTags
        : DEFAULT_OPENAI_CONFIG.customStripTags,
    reasoningEffort: validEfforts.has(rawEffort)
      ? (rawEffort as OpenAiConfig['reasoningEffort'])
      : '',
    jsonMode: Boolean(idbOpenAi.jsonMode),
    protocol: ['openai', 'responses', 'gemini', 'anthropic'].includes(String(idbOpenAi.protocol))
      ? idbOpenAi.protocol as OpenAiConfig['protocol']
      : 'openai',
  };
  let restoredOpenAi = false;
  if (!mergedOpenAi.apiKey && openaiBackup?.apiKey) {
    mergedOpenAi.apiKey = openaiBackup.apiKey;
    restoredOpenAi = true;
  }
  if (!idbOpenAi.baseUrl && openaiBackup?.baseUrl) {
    mergedOpenAi.baseUrl = openaiBackup.baseUrl;
    restoredOpenAi = true;
  }
  if (!idbOpenAi.model && openaiBackup?.model) {
    mergedOpenAi.model = openaiBackup.model;
    restoredOpenAi = true;
  }
  if (restoredOpenAi) {
    await db.put('kv', mergedOpenAi, 'openaiConfig');
  }
  writeLocalBackup('openaiConfig', mergedOpenAi);

  // Merge Image endpoints with localStorage backup if IndexedDB lost saved keys
  const baseEndpoints =
    Array.isArray(endpoints) && endpoints.length > 0
      ? (endpoints as ImageEndpoint[])
      : endpointsBackup || DEFAULT_ENDPOINTS;
  let restoredEndpoints = !Array.isArray(endpoints) || endpoints.length === 0;
  const rawEndpoints = baseEndpoints.map((ep) => {
    let nextEp = ep;
    if (!ep.apiKey && endpointsBackup) {
      const backupMatch =
        endpointsBackup.find((b) => b.id === ep.id && b.apiKey) ||
        endpointsBackup.find((b) => b.url === ep.url && b.apiKey);
      if (backupMatch) {
        nextEp = { ...nextEp, apiKey: backupMatch.apiKey };
        restoredEndpoints = true;
      }
    }
    try {
      const parsed = new URL(nextEp.url.trim());
      if (parsed.hostname === 'latent.moe' || parsed.hostname.endsWith('.latent.moe')) {
        const cleanPath = parsed.pathname.replace(/\/+$/, '');
        const nextUrl =
          cleanPath === '/api/novelai'
            ? `${parsed.origin}/api/novelai/ai/generate-image`
            : nextEp.payloadFormat === 'latent' && (!cleanPath || cleanPath === '/api')
              ? `${parsed.origin}/api/generate`
              : `${parsed.origin}${cleanPath}${parsed.search}`;
        return {
          ...nextEp,
          url: nextUrl,
          authHeaderMode: 'bearer' as const,
        };
      }
    } catch {
      // Leave invalid URLs untouched so user can edit them
    }
    return nextEp;
  });
  if (restoredEndpoints) {
    await db.put('kv', rawEndpoints, 'endpoints');
  }
  writeLocalBackup('endpoints', rawEndpoints);

  let mergedPresets: PromptPreset[] =
    (presets as PromptPreset[])?.length ? (presets as PromptPreset[]) : DEFAULT_PRESETS;
  const presetsSeeded = await db.get('kv', 'builtInPresetsV2Seeded');
  if (!presetsSeeded && Array.isArray(presets) && presets.length > 0) {
    const existingIds = new Set(mergedPresets.map((p) => p.id));
    const additions = DEFAULT_PRESETS.filter((p) => !existingIds.has(p.id));
    if (additions.length > 0) {
      mergedPresets = [...mergedPresets, ...additions];
      await db.put('kv', mergedPresets, 'presets');
    }
    await db.put('kv', true, 'builtInPresetsV2Seeded');
  } else if (!presetsSeeded) {
    await db.put('kv', true, 'builtInPresetsV2Seeded');
  }

  const presetsV3Seeded = await db.get('kv', 'builtInPresetsV3Seeded');
  if (!presetsV3Seeded && Array.isArray(mergedPresets) && mergedPresets.length > 0) {
    const existingIds = new Set(mergedPresets.map((p) => p.id));
    const additions = DEFAULT_PRESETS.filter((p) => !existingIds.has(p.id));
    if (additions.length > 0) {
      mergedPresets = [...mergedPresets, ...additions];
      await db.put('kv', mergedPresets, 'presets');
    }
    await db.put('kv', true, 'builtInPresetsV3Seeded');
  } else if (!presetsV3Seeded) {
    await db.put('kv', true, 'builtInPresetsV3Seeded');
  }

  const presetsV4Seeded = await db.get('kv', 'builtInPresetsV4Seeded');
  if (!presetsV4Seeded && Array.isArray(mergedPresets) && mergedPresets.length > 0) {
    const defaultById = new Map(DEFAULT_PRESETS.map((p) => [p.id, p]));
    let changed = false;
    const oldBuiltInIds = new Set([
      'blk-sys-role', 'blk-spec-tags', 'blk-spec-natural', 'blk-cot', 'blk-context', 'blk-output',
      'blk-dir-role', 'blk-dir-checklist', 'blk-dir-mode-tags', 'blk-dir-mode-natural', 'blk-dir-context', 'blk-dir-output',
      'blk-ten-role', 'blk-ten-checklist', 'blk-ten-mode-tags', 'blk-ten-mode-natural', 'blk-ten-context', 'blk-ten-output',
      'blk-sb-identity', 'blk-sb-confirm', 'blk-sb-prefill', 'blk-sb-adult', 'blk-sb-sys-role', 'blk-sb-spec-tags', 'blk-sb-spec-natural', 'blk-sb-cot', 'blk-sb-context', 'blk-sb-output',
    ]);
    mergedPresets = mergedPresets.map((preset) => {
      const replacement = defaultById.get(preset.id);
      if (!replacement) return preset;
      const alreadyHasV4Spec = preset.blocks.some((b) =>
        ['blk-spec-v45', 'blk-dir-spec', 'blk-ten-spec', 'blk-sb-spec'].includes(b.id)
      );
      if (alreadyHasV4Spec) return preset;
      const onlyOldBuiltInBlocks =
        preset.blocks.length > 0 && preset.blocks.every((b) => oldBuiltInIds.has(b.id));
      if (!onlyOldBuiltInBlocks) return preset;
      changed = true;
      return replacement;
    });
    const existingIds = new Set(mergedPresets.map((p) => p.id));
    const additions = DEFAULT_PRESETS.filter((p) => !existingIds.has(p.id));
    if (additions.length > 0) {
      mergedPresets = [...mergedPresets, ...additions];
      changed = true;
    }
    if (changed) {
      await db.put('kv', mergedPresets, 'presets');
    }
    await db.put('kv', true, 'builtInPresetsV4Seeded');
  } else if (!presetsV4Seeded) {
    await db.put('kv', true, 'builtInPresetsV4Seeded');
  }

  reportHydrationStage('正在检查内置预设兼容性…');
  // Consolidate built-in illustration presets: retain only the independent and TwinTail presets.
  // Imported/custom presets are preserved; removed built-in IDs are migrated to the independent preset.
  const presetsV6Seeded = await db.get('kv', 'builtInPresetsV6Seeded');
  if (!presetsV6Seeded) {
    const removedBuiltInIds = new Set([
      'preset-balanced',
      'preset-director-checklist',
      'preset-dramatic-tension',
      'preset-streamlined-bypass',
    ]);
    const canonicalPresetIds = new Set(DEFAULT_PRESETS.map((preset) => preset.id));
    const filteredPresets = mergedPresets.filter((preset) => !removedBuiltInIds.has(preset.id));
    const hasIndependent = filteredPresets.some((preset) => preset.id === 'preset-yuedu-independent');
    const hasTwinTail = filteredPresets.some((preset) => preset.id === 'preset-twintail-storyboard');
    if (!hasIndependent || !hasTwinTail) {
      for (const preset of DEFAULT_PRESETS) {
        if (!filteredPresets.some((existing) => existing.id === preset.id)) filteredPresets.push(preset);
      }
    }
    mergedPresets = filteredPresets;
    await db.put('kv', mergedPresets, 'presets');

    const nextActivePresetId = typeof activePresetId === 'string' &&
      !removedBuiltInIds.has(activePresetId) && canonicalPresetIds.has(activePresetId)
        ? activePresetId
        : (typeof activePresetId === 'string' && !removedBuiltInIds.has(activePresetId) && mergedPresets.some((p) => p.id === activePresetId)
          ? activePresetId
          : 'preset-yuedu-independent');
    if (nextActivePresetId !== activePresetId) await db.put('kv', nextActivePresetId, 'activePresetId');
    resolvedActivePresetId = nextActivePresetId;

    for (const book of sortedBooks) {
      if (book.defaultPresetId && removedBuiltInIds.has(book.defaultPresetId)) {
        const migratedBook = { ...book, defaultPresetId: 'preset-yuedu-independent' };
        await db.put('books', migratedBook);
      }
    }
    await db.put('kv', true, 'builtInPresetsV6Seeded');
  }

  // Seed the bundled TwinTail storyboard preset for existing reader databases.
  // This is additive: keep user presets and their current active selection intact.
  const presetsV5Seeded = await db.get('kv', 'builtInPresetsV5Seeded');
  if (!presetsV5Seeded) {
    const existingIds = new Set(mergedPresets.map((p) => p.id));
    const additions = DEFAULT_PRESETS.filter((p) => !existingIds.has(p.id));
    if (additions.length > 0) {
      mergedPresets = [...mergedPresets, ...additions];
      await db.put('kv', mergedPresets, 'presets');
    }
    await db.put('kv', true, 'builtInPresetsV5Seeded');
  }

  // Add the sensual preset to existing libraries without replacing user presets or active selection.
  const presetsV7Seeded = await db.get('kv', 'builtInPresetsV7Seeded');
  if (!presetsV7Seeded) {
    const existingIds = new Set(mergedPresets.map((preset) => preset.id));
    const additions = DEFAULT_PRESETS.filter((preset) => !existingIds.has(preset.id));
    if (additions.length > 0) {
      mergedPresets = [...mergedPresets, ...additions];
      await db.put('kv', mergedPresets, 'presets');
    }
    await db.put('kv', true, 'builtInPresetsV7Seeded');
  }

  // Keep only the two selected built-in illustration styles; preserve user-created schemes.
  // Re-seed the built-ins once so existing libraries receive the refreshed prompts and retired styles disappear.
  const builtInSchemesV3Seeded = await db.get('kv', 'builtInSchemesV3Seeded');
  const retiredBuiltInSchemeIds = new Set([
    'scheme-ln-portrait',
    'scheme-nai5-natural',
    'scheme-cinema-wide',
    'scheme-nai5-fast',
    'scheme-style-2d-cel',
    'scheme-style-3d-anime',
    'scheme-style-watercolor',
    'scheme-style-chinese-ink',
    'scheme-style-retro-90s',
  ]);
  const refreshedBuiltInSchemeIds = new Set(DEFAULT_SCHEMES.map((scheme) => scheme.id));
  let mergedSchemes = (schemes as ImageScheme[])?.length ? [...(schemes as ImageScheme[])] : [...DEFAULT_SCHEMES];
  let resolvedActiveSchemeId = typeof activeSchemeId === 'string' ? activeSchemeId : DEFAULT_SCHEMES[0].id;
  if (!builtInSchemesV3Seeded) {
    const customSchemes = mergedSchemes.filter((scheme) =>
      !retiredBuiltInSchemeIds.has(scheme.id) && !refreshedBuiltInSchemeIds.has(scheme.id)
    );
    const retainedActiveBuiltIn = DEFAULT_SCHEMES.find((scheme) => scheme.id === resolvedActiveSchemeId);
    mergedSchemes = [...customSchemes, ...DEFAULT_SCHEMES];
    if (retiredBuiltInSchemeIds.has(resolvedActiveSchemeId) || !resolvedActiveSchemeId) {
      resolvedActiveSchemeId = retainedActiveBuiltIn?.id || DEFAULT_SCHEMES[1].id;
    }
    await db.put('kv', mergedSchemes, 'schemes');
    await db.put('kv', resolvedActiveSchemeId, 'activeSchemeId');
    await db.put('kv', true, 'builtInSchemesV3Seeded');
  }
  // Refresh the two retained built-ins with the consolidated replacement prompt strings.
  const builtInSchemesV5Seeded = await db.get('kv', 'builtInSchemesV5Seeded');
  if (!builtInSchemesV5Seeded) {
    const customSchemes = mergedSchemes.filter((scheme) => !refreshedBuiltInSchemeIds.has(scheme.id));
    const retainedActiveSchemeId = resolvedActiveSchemeId;
    mergedSchemes = [...customSchemes, ...DEFAULT_SCHEMES];
    resolvedActiveSchemeId = retainedActiveSchemeId || DEFAULT_SCHEMES[1].id;
    await db.put('kv', mergedSchemes, 'schemes');
    await db.put('kv', resolvedActiveSchemeId, 'activeSchemeId');
    await db.put('kv', true, 'builtInSchemesV5Seeded');
  }

  reportHydrationStage('书库数据读取完成，正在显示书架…');
  return {
    books: sortedBooks,
    illustrations: sortedIllustrations,
    endpoints: rawEndpoints,
    openaiConfig: mergedOpenAi,
    presets: mergedPresets,
    schemes: mergedSchemes,
    characters: (characters as CharacterCard[]) || DEFAULT_CHARACTERS,
    readerSettings: (() => {
      const merged = { ...DEFAULT_READER_SETTINGS, ...((readerSettings as Partial<ReaderSettings>) || {}) };
      if ((merged.pageTurnMode as string) !== 'scroll' && (merged.pageTurnMode as string) !== 'slide') {
        merged.pageTurnMode = 'slide';
      }
      const lead = Number(merged.autoGenPageLead);
      merged.autoGenPageLead = Number.isFinite(lead) ? Math.min(12, Math.max(1, Math.round(lead))) : 2;
      const chCount = Number(merged.autoGenChapterCount);
      merged.autoGenChapterCount = Number.isFinite(chCount) ? Math.min(6, Math.max(1, Math.round(chCount))) : 1;
      const pageInterval = Number(merged.autoGenPageInterval);
      merged.autoGenPageInterval = Number.isFinite(pageInterval)
        ? Math.min(20, Math.max(1, Math.round(pageInterval)))
        : 5;
      return merged;
    })(),
    activePresetId: mergedPresets.some((preset) => preset.id === resolvedActivePresetId)
      ? resolvedActivePresetId
      : DEFAULT_PRESETS[0].id,
    activeSchemeId: resolvedActiveSchemeId,
    activeEndpointId: (activeEndpointId as string) || DEFAULT_ENDPOINTS[0].id,
  };
}

export async function loadKV<T>(key: string): Promise<T | undefined> {
  const db = await getDb();
  return (await db.get('kv', key)) as T | undefined;
}

export async function saveKV<T>(key: string, value: T): Promise<void> {
  // Synchronously mirror API configs to localStorage before async IndexedDB put
  writeLocalBackup(key, value);
  const db = await getDb();
  await db.put('kv', value, key);
}

export async function saveBookWithChapters(
  book: Book,
  chapters: Chapter[],
  assets: BookAsset[] = []
): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['books', 'chapters', 'bookAssets'], 'readwrite');
  await tx.objectStore('books').put(book);
  for (const ch of chapters) {
    await tx.objectStore('chapters').put(ch);
  }
  for (const asset of assets) {
    await tx.objectStore('bookAssets').put(asset);
  }
  await tx.done;
}

export async function updateBook(book: Book): Promise<void> {
  const db = await getDb();
  await db.put('books', book);
}

export async function getChaptersByBook(bookId: string): Promise<Chapter[]> {
  const db = await getDb();
  const rows = await db.getAllFromIndex('chapters', 'by-book', bookId);
  return rows.sort((a, b) => a.index - b.index);
}

export async function getBookAssets(bookId: string): Promise<BookAsset[]> {
  const db = await getDb();
  return db.getAllFromIndex('bookAssets', 'by-book', bookId);
}

export async function deleteBookAndData(bookId: string): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['books', 'chapters', 'bookAssets', 'illustrations', 'chapterMemories', 'kv'], 'readwrite');
  await tx.objectStore('books').delete(bookId);
  const chKeys = await tx.objectStore('chapters').index('by-book').getAllKeys(bookId);
  for (const k of chKeys) {
    await tx.objectStore('chapters').delete(k);
    await tx.objectStore('kv').delete(`image-chapter-generated:${bookId}:${String(k)}`);
  }
  const assetKeys = await tx.objectStore('bookAssets').index('by-book').getAllKeys(bookId);
  for (const k of assetKeys) await tx.objectStore('bookAssets').delete(k);
  const illKeys = await tx.objectStore('illustrations').index('by-book').getAllKeys(bookId);
  for (const k of illKeys) await tx.objectStore('illustrations').delete(k);
  const memoryKeys = await tx.objectStore('chapterMemories').index('by-book').getAllKeys(bookId);
  for (const k of memoryKeys) await tx.objectStore('chapterMemories').delete(k);
  await tx.done;
  await deleteCharacterMemoriesForBook(bookId);
  await deleteShushanMemoriesForBook(bookId);
}

export async function getChapterMemoriesByBook(bookId: string): Promise<ChapterMemory[]> {
  const db = await getDb();
  return db.getAllFromIndex('chapterMemories', 'by-book', bookId);
}

export async function getChapterMemory(chapterId: string): Promise<ChapterMemory | undefined> {
  const db = await getDb();
  return db.getFromIndex('chapterMemories', 'by-chapter', chapterId);
}

export async function saveChapterMemory(memory: ChapterMemory): Promise<void> {
  const db = await getDb();
  const tx = db.transaction('chapterMemories', 'readwrite');
  const existing = await tx.store.index('by-chapter').get(memory.chapterId);
  // AI refreshes and manual edits must never erase illustration history recorded
  // while the model request was in flight.
  await tx.store.put({
    ...memory,
    illustrationHistory: existing?.illustrationHistory ?? memory.illustrationHistory,
  });
  await tx.done;
}

export async function appendSavedIllustrationToChapterMemory(
  chapter: Chapter,
  image: { id: string; paragraphIndex: number; summary: string; sceneKey?: string; createdAt: number }
): Promise<void> {
  const db = await getDb();
  const tx = db.transaction('chapterMemories', 'readwrite');
  const existing = await tx.store.index('by-chapter').get(chapter.id);
  const updated = appendChapterIllustrationMemory(existing, chapter, image);
  await tx.store.put(updated);
  await tx.done;
}

export async function deleteChapterMemory(chapterId: string): Promise<void> {
  const db = await getDb();
  const existing = await db.getFromIndex('chapterMemories', 'by-chapter', chapterId);
  if (existing) await db.delete('chapterMemories', existing.id);
}

const chapterIllustrationKey = (bookId: string, chapterId: string) =>
  `image-chapter-generated:${bookId}:${chapterId}`;

export async function hasChapterGeneratedImage(bookId: string, chapterId: string): Promise<boolean> {
  const db = await getDb();
  const key = chapterIllustrationKey(bookId, chapterId);
  const savedRecord = await db.get('kv', key);
  if (savedRecord) return true;

  // Backfill durable markers for illustrations created by older app versions.
  const existing = await db.getAllFromIndex('illustrations', 'by-chapter', chapterId);
  if (!existing.some((item) => item.bookId === bookId)) return false;
  await db.put('kv', { bookId, chapterId, generatedAt: Date.now() }, key);
  return true;
}


/** Persist the reviewed TwinTail character transaction and all affected storyboard images atomically. */
export async function saveTwinTailCharacterTransaction(
  characters: CharacterCard[],
  memory: CharacterMemoryStore,
  illustrations: Illustration[],
  expected: {
    characters: CharacterCard[];
    memory: CharacterMemoryStore;
    characterIds: string[];
    bookId: string;
  }
): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['kv', 'illustrations'], 'readwrite');
  const kv = tx.objectStore('kv');
  const [storedCharacters, storedMemory] = await Promise.all([
    kv.get('characters'),
    kv.get(CHARACTER_MEMORY_KEY),
  ]);
  const currentCharacters = Array.isArray(storedCharacters) ? storedCharacters as CharacterCard[] : [];
  const currentMemory = normalizeCharacterMemoryStore(storedMemory);
  const expectedMemory = normalizeCharacterMemoryStore(expected.memory);
  const abortWithError = async (message: string): Promise<never> => {
    tx.abort();
    try { await tx.done; } catch { /* Expected abort: no partial write is committed. */ }
    throw new Error(message);
  };
  for (const characterId of expected.characterIds) {
    const currentCharacter = currentCharacters.find((character) => character.id === characterId);
    const expectedCharacter = expected.characters.find((character) => character.id === characterId);
    const currentRecord = currentMemory.records.find((record) =>
      record.bookId === expected.bookId && record.characterId === characterId
    );
    const expectedRecord = expectedMemory.records.find((record) =>
      record.bookId === expected.bookId && record.characterId === characterId
    );
    if (JSON.stringify(currentCharacter ?? null) !== JSON.stringify(expectedCharacter ?? null) ||
        JSON.stringify(currentRecord ?? null) !== JSON.stringify(expectedRecord ?? null)) {
      await abortWithError('角色资料或连续性记忆已在其他操作中变化，请刷新后重新审核；本次没有写入。');
    }
    if (currentRecord?.locked) {
      await abortWithError(`角色“${currentRecord.name}”的连续性记忆已锁定，请先解锁；本次没有写入。`);
    }
  }
  await kv.put(characters, 'characters');
  await kv.put(memory, CHARACTER_MEMORY_KEY);
  for (const illustration of illustrations) await tx.objectStore('illustrations').put(illustration);
  await tx.done;
  writeLocalBackup(CHARACTER_MEMORY_KEY, memory);
}

export async function saveIllustration(illustration: Illustration): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['illustrations', 'kv'], 'readwrite');
  await tx.objectStore('illustrations').put(illustration);
  await tx.objectStore('kv').put(
    { bookId: illustration.bookId, chapterId: illustration.chapterId, generatedAt: illustration.createdAt },
    chapterIllustrationKey(illustration.bookId, illustration.chapterId)
  );
  await tx.done;
}

export async function deleteIllustration(id: string): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['illustrations', 'chapterMemories'], 'readwrite');
  const illustration = await tx.objectStore('illustrations').get(id);
  await tx.objectStore('illustrations').delete(id);
  if (illustration?.chapterId) {
    const memory = await tx.objectStore('chapterMemories').index('by-chapter').get(illustration.chapterId);
    if (memory) await tx.objectStore('chapterMemories').put(removeChapterIllustrationMemory(memory, [id]));
  }
  await tx.done;
}

export async function deleteIllustrations(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const db = await getDb();
  const tx = db.transaction(['illustrations', 'chapterMemories'], 'readwrite');
  const removedByChapter = new Map<string, string[]>();
  for (const id of ids) {
    const illustration = await tx.objectStore('illustrations').get(id);
    await tx.objectStore('illustrations').delete(id);
    if (illustration?.chapterId) {
      const bucket = removedByChapter.get(illustration.chapterId) || [];
      bucket.push(id);
      removedByChapter.set(illustration.chapterId, bucket);
    }
  }
  for (const [chapterId, removedIds] of removedByChapter) {
    const memory = await tx.objectStore('chapterMemories').index('by-chapter').get(chapterId);
    if (memory) await tx.objectStore('chapterMemories').put(removeChapterIllustrationMemory(memory, removedIds));
  }
  await tx.done;
}

const SHUSHAN_MEMORY_KEY = 'shushanMemory:v1';

export async function loadShushanMemory() {
  const value = await loadKV(SHUSHAN_MEMORY_KEY);
  const { normalizeShushanMemory } = await import('./shushanAdapter');
  return normalizeShushanMemory(value);
}

export async function saveShushanMemory(value: unknown): Promise<void> {
  await saveKV(SHUSHAN_MEMORY_KEY, value);
}

export async function deleteShushanMemoriesForBook(bookId: string): Promise<void> {
  const current = await loadShushanMemory();
  await saveShushanMemory({
    version: 1,
    records: current.records.filter((record: { bookId: string }) => record.bookId !== bookId),
  });
}

const CHARACTER_MEMORY_KEY = 'characterMemory:v1';

export async function loadCharacterMemory(): Promise<CharacterMemoryStore> {
  const db = await getDb();
  let value = await db.get('kv', CHARACTER_MEMORY_KEY);
  if (value == null && typeof window !== 'undefined' && window.localStorage) {
    try {
      const backup = window.localStorage.getItem(LS_CHARACTER_MEMORY_BACKUP_KEY);
      if (backup) {
        value = JSON.parse(backup);
        await db.put('kv', value, CHARACTER_MEMORY_KEY);
      }
    } catch {
      // Ignore corrupt or unavailable local backup; IndexedDB remains authoritative.
    }
  }
  const { normalizeCharacterMemoryStore } = await import('./characterMemory');
  return normalizeCharacterMemoryStore(value);
}

export async function saveCharacterMemory(value: CharacterMemoryStore): Promise<void> {
  await saveKV(CHARACTER_MEMORY_KEY, value);
}

export async function deleteCharacterMemoriesForBook(bookId: string): Promise<void> {
  const current = await loadCharacterMemory();
  const next = {
    version: 1 as const,
    records: current.records.filter((record) => record.bookId !== bookId),
  };
  await saveCharacterMemory(next);
}
