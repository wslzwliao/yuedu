import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import {
  DEFAULT_CHARACTERS,
  DEFAULT_ENDPOINTS,
  DEFAULT_OPENAI_CONFIG,
  DEFAULT_PRESETS,
  DEFAULT_READER_SETTINGS,
  DEFAULT_RULES,
  DEFAULT_SCHEMES,
  SAMPLE_BOOKS,
  SAMPLE_CHAPTERS,
} from '../defaults';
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
  ReplaceRule,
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
  kv: {
    key: string;
    value: unknown;
  };
}

let dbPromise: Promise<IDBPDatabase<InkReaderDB>> | null = null;

function getDb() {
  if (!dbPromise) {
    dbPromise = openDB<InkReaderDB>('inkframe-reader-v1', 2, {
      upgrade(db) {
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
        if (!db.objectStoreNames.contains('kv')) {
          db.createObjectStore('kv');
        }
      },
    });
  }
  return dbPromise;
}

export interface HydratedState {
  books: Book[];
  illustrations: Illustration[];
  endpoints: ImageEndpoint[];
  openaiConfig: OpenAiConfig;
  presets: PromptPreset[];
  schemes: ImageScheme[];
  characters: CharacterCard[];
  replaceRules: ReplaceRule[];
  readerSettings: ReaderSettings;
  activePresetId: string;
  activeSchemeId: string;
  activeEndpointId: string;
}

export async function hydrateDatabase(): Promise<HydratedState> {
  const db = await getDb();
  const initialized = await db.get('kv', 'initialized');

  if (!initialized) {
    const tx = db.transaction(['books', 'chapters', 'kv'], 'readwrite');
    for (const book of SAMPLE_BOOKS) {
      await tx.objectStore('books').put(book);
    }
    for (const ch of SAMPLE_CHAPTERS) {
      await tx.objectStore('chapters').put(ch);
    }
    await tx.objectStore('kv').put(DEFAULT_ENDPOINTS, 'endpoints');
    await tx.objectStore('kv').put(DEFAULT_OPENAI_CONFIG, 'openaiConfig');
    await tx.objectStore('kv').put(DEFAULT_PRESETS, 'presets');
    await tx.objectStore('kv').put(DEFAULT_SCHEMES, 'schemes');
    await tx.objectStore('kv').put(DEFAULT_CHARACTERS, 'characters');
    await tx.objectStore('kv').put(DEFAULT_RULES, 'replaceRules');
    await tx.objectStore('kv').put(DEFAULT_READER_SETTINGS, 'readerSettings');
    await tx.objectStore('kv').put(DEFAULT_PRESETS[0].id, 'activePresetId');
    await tx.objectStore('kv').put(DEFAULT_SCHEMES[0].id, 'activeSchemeId');
    await tx.objectStore('kv').put(DEFAULT_ENDPOINTS[0].id, 'activeEndpointId');
    await tx.objectStore('kv').put(true, 'initialized');
    await tx.done;
  }

  const [
    books,
    illustrations,
    endpoints,
    openaiConfig,
    presets,
    schemes,
    characters,
    replaceRules,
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
    db.get('kv', 'replaceRules'),
    db.get('kv', 'readerSettings'),
    db.get('kv', 'activePresetId'),
    db.get('kv', 'activeSchemeId'),
    db.get('kv', 'activeEndpointId'),
  ]);

  const sortedBooks = [...books].sort((a, b) => b.lastReadAt - a.lastReadAt);
  const sortedIllustrations = [...illustrations].sort((a, b) => b.createdAt - a.createdAt);

  const rawEndpoints = ((endpoints as ImageEndpoint[]) || DEFAULT_ENDPOINTS).map((ep) => {
    try {
      const parsed = new URL(ep.url.trim());
      if (parsed.hostname === 'latent.moe' || parsed.hostname.endsWith('.latent.moe')) {
        const cleanPath = parsed.pathname.replace(/\/+$/, '');
        const nextUrl =
          cleanPath === '/api/novelai'
            ? `${parsed.origin}/api/novelai/ai/generate-image`
            : ep.payloadFormat === 'latent' && (!cleanPath || cleanPath === '/api')
              ? `${parsed.origin}/api/generate`
              : `${parsed.origin}${cleanPath}${parsed.search}`;
        return {
          ...ep,
          url: nextUrl,
          authHeaderMode: 'bearer' as const,
        };
      }
    } catch {
      // Leave invalid URLs untouched so user can edit them
    }
    return ep;
  });

  return {
    books: sortedBooks,
    illustrations: sortedIllustrations,
    endpoints: rawEndpoints,
    openaiConfig: { ...DEFAULT_OPENAI_CONFIG, ...((openaiConfig as OpenAiConfig) || {}) },
    presets: (presets as PromptPreset[])?.length ? (presets as PromptPreset[]) : DEFAULT_PRESETS,
    schemes: (schemes as ImageScheme[])?.length ? (schemes as ImageScheme[]) : DEFAULT_SCHEMES,
    characters: (characters as CharacterCard[]) || DEFAULT_CHARACTERS,
    replaceRules: (replaceRules as ReplaceRule[]) || DEFAULT_RULES,
    readerSettings: (() => {
      const merged = { ...DEFAULT_READER_SETTINGS, ...((readerSettings as Partial<ReaderSettings>) || {}) };
      if ((merged.pageTurnMode as string) !== 'scroll' && (merged.pageTurnMode as string) !== 'slide') {
        merged.pageTurnMode = 'slide';
      }
      return merged;
    })(),
    activePresetId: (activePresetId as string) || DEFAULT_PRESETS[0].id,
    activeSchemeId: (activeSchemeId as string) || DEFAULT_SCHEMES[0].id,
    activeEndpointId: (activeEndpointId as string) || DEFAULT_ENDPOINTS[0].id,
  };
}

export async function saveKV<T>(key: string, value: T): Promise<void> {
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
  const tx = db.transaction(['books', 'chapters', 'bookAssets', 'illustrations'], 'readwrite');
  await tx.objectStore('books').delete(bookId);
  const chKeys = await tx.objectStore('chapters').index('by-book').getAllKeys(bookId);
  for (const k of chKeys) await tx.objectStore('chapters').delete(k);
  const assetKeys = await tx.objectStore('bookAssets').index('by-book').getAllKeys(bookId);
  for (const k of assetKeys) await tx.objectStore('bookAssets').delete(k);
  const illKeys = await tx.objectStore('illustrations').index('by-book').getAllKeys(bookId);
  for (const k of illKeys) await tx.objectStore('illustrations').delete(k);
  await tx.done;
}

export async function saveIllustration(illustration: Illustration): Promise<void> {
  const db = await getDb();
  await db.put('illustrations', illustration);
}

export async function deleteIllustration(id: string): Promise<void> {
  const db = await getDb();
  await db.delete('illustrations', id);
}

export async function deleteIllustrations(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const db = await getDb();
  const tx = db.transaction('illustrations', 'readwrite');
  for (const id of ids) {
    await tx.store.delete(id);
  }
  await tx.done;
}
