import JSZip from 'jszip';
import type { Book, BookAsset, Chapter, ChapterBlock, ChapterImage, InlineSegment } from '../types';

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function decodeTextBuffer(buffer: ArrayBuffer): { text: string; encoding: string } {
  const bytes = new Uint8Array(buffer);

  // Check BOM first
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return {
      text: new TextDecoder('utf-8').decode(bytes.subarray(3)),
      encoding: 'UTF-8 (BOM)',
    };
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return {
      text: new TextDecoder('utf-16le').decode(bytes.subarray(2)),
      encoding: 'UTF-16LE',
    };
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return {
      text: new TextDecoder('utf-16be').decode(bytes.subarray(2)),
      encoding: 'UTF-16BE',
    };
  }

  // Try strict UTF-8
  try {
    const utf8 = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return { text: utf8, encoding: 'UTF-8' };
  } catch {
    // Fallback to GB18030 (covers GBK / GB2312)
    try {
      const gb = new TextDecoder('gb18030', { fatal: false }).decode(bytes);
      // Heuristic: if very few replacement chars, it's likely GB18030/GBK
      const sample = gb.slice(0, 4000);
      const replacements = (sample.match(/\uFFFD/g) || []).length;
      if (replacements <= Math.max(2, sample.length * 0.005)) {
        return { text: gb, encoding: 'GB18030 / GBK' };
      }
    } catch {
      // ignore
    }
    try {
      const big5 = new TextDecoder('big5', { fatal: false }).decode(bytes);
      return { text: big5, encoding: 'Big5' };
    } catch {
      return { text: new TextDecoder('utf-8').decode(bytes), encoding: 'UTF-8' };
    }
  }
}

const CHAPTER_HEADING_RE =
  /^\s*(?:第[0-9零一二三四五六七八九十百千万两]+[章回卷节部集篇][^\n]{0,45}|(?:Chapter|CHAPTER)\s+\d+[^\n]{0,45}|(?:序章|楔子|尾声|番外|后记|引子|终章|Prologue|Epilogue)[^\n]{0,35})\s*$/;

function splitIntoParagraphs(text: string): string[] {
  return text
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((line) => line.replace(/^[\u3000\s]+/, '').trimEnd())
    .filter((line) => line.trim().length > 0);
}

function splitTxtIntoChapters(
  rawText: string,
  bookId: string
): Chapter[] {
  const lines = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const sections: Array<{ title: string; lines: string[] }> = [];
  let currentTitle = '';
  let currentLines: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.length > 0 && trimmed.length <= 50 && CHAPTER_HEADING_RE.test(trimmed)) {
      if (currentLines.some((l) => l.trim().length > 0)) {
        sections.push({
          title: currentTitle || '序言',
          lines: currentLines,
        });
      }
      currentTitle = trimmed;
      currentLines = [];
    } else {
      currentLines.push(line);
    }
  }
  if (currentLines.some((l) => l.trim().length > 0)) {
    sections.push({
      title: currentTitle || '正文',
      lines: currentLines,
    });
  }

  // If no headings found and book is very long, chunk by ~4000 chars so reading stays snappy
  if (sections.length === 1) {
    const paras = splitIntoParagraphs(sections[0].lines.join('\n'));
    const totalLen = paras.reduce((sum, p) => sum + p.length, 0);
    if (totalLen > 6000) {
      const chunked: Chapter[] = [];
      let bucket: string[] = [];
      let bucketLen = 0;
      for (const p of paras) {
        bucket.push(p);
        bucketLen += p.length;
        if (bucketLen >= 4000) {
          chunked.push({
            id: `${bookId}-ch-${chunked.length}`,
            bookId,
            index: chunked.length,
            title: `第 ${chunked.length + 1} 节`,
            paragraphs: bucket,
          });
          bucket = [];
          bucketLen = 0;
        }
      }
      if (bucket.length > 0) {
        chunked.push({
          id: `${bookId}-ch-${chunked.length}`,
          bookId,
          index: chunked.length,
          title: `第 ${chunked.length + 1} 节`,
          paragraphs: bucket,
        });
      }
      return chunked;
    }
  }

  return sections
    .map((sec, idx) => ({
      id: `${bookId}-ch-${idx}`,
      bookId,
      index: idx,
      title: sec.title,
      paragraphs: splitIntoParagraphs(sec.lines.join('\n')),
    }))
    .filter((ch) => ch.paragraphs.length > 0);
}

export async function parseTxtFile(file: File): Promise<{ book: Book; chapters: Chapter[] }> {
  const buf = await file.arrayBuffer();
  const { text, encoding } = decodeTextBuffer(buf);
  const bookId = makeId('book');
  const title = file.name.replace(/\.txt$/i, '').trim() || '未命名小说';
  const chapters = splitTxtIntoChapters(text, bookId);
  if (chapters.length === 0) {
    throw new Error('TXT 文件内容为空，未能解析出正文段落');
  }
  const totalChars = chapters.reduce(
    (sum, ch) => sum + ch.paragraphs.reduce((pSum, p) => pSum + p.length, 0),
    0
  );
  const now = Date.now();
  return {
    book: {
      id: bookId,
      title,
      author: '本地导入',
      format: 'txt',
      chapterCount: chapters.length,
      totalChars,
      createdAt: now,
      lastReadAt: now,
      progress: { chapterIndex: 0, paragraphIndex: 0 },
      conversionMode: 'none',
      encoding,
    },
    chapters,
  };
}

export function parsePastedText(
  title: string,
  author: string,
  rawText: string
): { book: Book; chapters: Chapter[] } {
  const bookId = makeId('book');
  const chapters = splitTxtIntoChapters(rawText, bookId);
  if (chapters.length === 0) {
    throw new Error('请粘贴有效的正文内容');
  }
  const totalChars = chapters.reduce(
    (sum, ch) => sum + ch.paragraphs.reduce((pSum, p) => pSum + p.length, 0),
    0
  );
  const now = Date.now();
  return {
    book: {
      id: bookId,
      title: title.trim() || '未命名小说',
      author: author.trim() || '手动粘贴',
      format: 'txt',
      chapterCount: chapters.length,
      totalChars,
      createdAt: now,
      lastReadAt: now,
      progress: { chapterIndex: 0, paragraphIndex: 0 },
      conversionMode: 'none',
      encoding: 'UTF-8',
    },
    chapters,
  };
}

function resolveZipPath(baseFile: string, relativePath: string): string {
  const cleanRel = relativePath.split('#')[0];
  if (cleanRel.startsWith('/')) return cleanRel.slice(1);
  const baseParts = baseFile.split('/').slice(0, -1);
  for (const seg of cleanRel.split('/')) {
    if (seg === '.' || seg === '') continue;
    if (seg === '..') baseParts.pop();
    else baseParts.push(seg);
  }
  return baseParts.join('/');
}

function getZipEntry(zip: JSZip, targetPath: string): JSZip.JSZipObject | null {
  const normalized = targetPath.replace(/^\/+/, '');
  const exact = zip.file(normalized);
  if (exact) return exact;
  let decoded = normalized;
  try {
    decoded = decodeURIComponent(normalized);
  } catch {
    // ignore
  }
  return (
    zip.file(decoded) ||
    Object.values(zip.files).find((f) => f.name.toLowerCase() === decoded.toLowerCase()) ||
    null
  );
}

const MAX_EPUB_IMAGE_BYTES = 10 * 1024 * 1024;
const ALLOWED_EPUB_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'image/avif',
]);

function guessImageMime(pathName: string, manifestMime?: string): string | null {
  const cleanManifest = (manifestMime || '').toLowerCase().trim();
  if (ALLOWED_EPUB_IMAGE_MIMES.has(cleanManifest)) {
    return cleanManifest === 'image/jpg' ? 'image/jpeg' : cleanManifest;
  }
  const lower = pathName.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.avif')) return 'image/avif';
  return null;
}

function isSafeExternalHref(rawHref: string): string | null {
  const trimmed = rawHref.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

interface DraftSegment {
  type: 'text' | 'link';
  text: string;
  rawHref?: string;
}

interface DraftBlock {
  text: string;
  segments: DraftSegment[];
  imageRefs: Array<{ zipPath: string; alt: string }>;
  anchorIds: string[];
  isHeading?: boolean;
}

function collectAnchors(el: Element): string[] {
  const ids = new Set<string>();
  const addId = (val: string | null) => {
    const trimmed = val?.trim();
    if (trimmed) ids.add(trimmed);
  };
  addId(el.getAttribute('id'));
  addId(el.getAttribute('name'));
  el.querySelectorAll('[id], [name]').forEach((node) => {
    addId(node.getAttribute('id'));
    addId(node.getAttribute('name'));
  });
  return Array.from(ids);
}

function getSvgImageHref(imgEl: Element): string {
  return (
    imgEl.getAttribute('xlink:href') ||
    imgEl.getAttribute('href') ||
    imgEl.getAttributeNS('http://www.w3.org/1999/xlink', 'href') ||
    ''
  ).trim();
}

function extractInlineFromNode(
  node: Node,
  currentFilePath: string,
  segments: DraftSegment[],
  imageRefs: Array<{ zipPath: string; alt: string }>
) {
  if (node.nodeType === Node.TEXT_NODE) {
    const txt = (node.textContent || '').replace(/\u00a0/g, ' ');
    if (txt) {
      const last = segments[segments.length - 1];
      if (last && last.type === 'text') last.text += txt;
      else segments.push({ type: 'text', text: txt });
    }
    return;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return;
  const el = node as Element;
  const tag = el.tagName.toLowerCase();

  if (tag === 'script' || tag === 'style' || tag === 'nav') return;

  if (tag === 'br') {
    const last = segments[segments.length - 1];
    if (last && last.type === 'text') last.text += ' ';
    else segments.push({ type: 'text', text: ' ' });
    return;
  }

  if (tag === 'img') {
    const src = (el.getAttribute('src') || '').trim();
    if (src && !src.startsWith('data:') && !/^https?:/i.test(src)) {
      const zipPath = resolveZipPath(currentFilePath, src);
      imageRefs.push({ zipPath, alt: (el.getAttribute('alt') || '').trim() });
    }
    return;
  }

  if (tag === 'image') {
    const href = getSvgImageHref(el);
    if (href && !href.startsWith('data:') && !/^https?:/i.test(href)) {
      const zipPath = resolveZipPath(currentFilePath, href);
      imageRefs.push({ zipPath, alt: '' });
    }
    return;
  }

  if (tag === 'a') {
    const rawHref = (el.getAttribute('href') || '').trim();
    const linkText = (el.textContent || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
    // Collect any images nested inside <a>
    el.querySelectorAll('img, image').forEach((img) => {
      const src = img.tagName.toLowerCase() === 'img'
        ? (img.getAttribute('src') || '').trim()
        : getSvgImageHref(img);
      if (src && !src.startsWith('data:') && !/^https?:/i.test(src)) {
        imageRefs.push({
          zipPath: resolveZipPath(currentFilePath, src),
          alt: (img.getAttribute('alt') || '').trim(),
        });
      }
    });
    if (linkText) {
      segments.push({ type: 'link', text: linkText, rawHref: rawHref || undefined });
    }
    return;
  }

  el.childNodes.forEach((child) => extractInlineFromNode(child, currentFilePath, segments, imageRefs));
}

function normalizeDraftSegments(segments: DraftSegment[]): { text: string; segments: DraftSegment[] } {
  const cleaned: DraftSegment[] = [];
  for (const seg of segments) {
    if (!seg.text) continue;
    const normalized = seg.text.replace(/[\r\n\t]+/g, ' ');
    if (cleaned.length === 0) {
      const trimmedStart = normalized.replace(/^[\u3000\s]+/, '');
      if (trimmedStart) cleaned.push({ ...seg, text: trimmedStart });
    } else {
      cleaned.push({ ...seg, text: normalized });
    }
  }
  while (cleaned.length > 0) {
    const last = cleaned[cleaned.length - 1];
    const trimmedEnd = last.text.replace(/\s+$/, '');
    if (trimmedEnd) {
      last.text = trimmedEnd;
      break;
    }
    cleaned.pop();
  }
  const text = cleaned.map((s) => s.text).join('').trim();
  return { text, segments: cleaned };
}

function extractDraftBlocksFromXhtml(
  xmlText: string,
  currentFilePath: string
): { title: string; blocks: DraftBlock[]; bodyAnchorIds: string[] } {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'text/html');

  doc.querySelectorAll('script, style, nav').forEach((el) => el.remove());

  const heading = doc.querySelector('h1, h2, h3, title')?.textContent?.trim() || '';
  const bodyAnchorIds: string[] = [];
  if (doc.body?.id) bodyAnchorIds.push(doc.body.id.trim());

  const blockSelector = 'h1, h2, h3, h4, p, div.para, blockquote, li, figure, svg';
  const nodes = Array.from(doc.body?.querySelectorAll(blockSelector) || []);
  const blocks: DraftBlock[] = [];
  const seenImgPaths = new Set<string>();

  const pushElement = (el: Element) => {
    const tag = el.tagName.toLowerCase();
    // Skip container elements that wrap other block nodes
    if (el.querySelector('p, h1, h2, h3, h4, blockquote, li, figure')) return;
    if (tag === 'svg' && !el.querySelector('image')) return;
    if (tag === 'svg' && el.closest('figure, p')) return;

    const rawSegments: DraftSegment[] = [];
    const rawImageRefs: Array<{ zipPath: string; alt: string }> = [];
    extractInlineFromNode(el, currentFilePath, rawSegments, rawImageRefs);

    const uniqueImgRefs = rawImageRefs.filter((ref) => {
      const key = `${el.tagName}:${ref.zipPath.toLowerCase()}`;
      if (seenImgPaths.has(key) && tag === 'figure') return false;
      seenImgPaths.add(key);
      return true;
    });

    const { text, segments } = normalizeDraftSegments(rawSegments);
    if (!text && uniqueImgRefs.length === 0) return;

    const anchorIds = collectAnchors(el);
    blocks.push({
      text,
      segments,
      imageRefs: uniqueImgRefs,
      anchorIds,
      isHeading: /^h[1-4]$/.test(tag),
    });
  };

  if (nodes.length > 0) {
    for (const el of nodes) pushElement(el);
  }

  // Fallback for books that wrap images or text directly in <div> or <body>
  if (blocks.length === 0 && doc.body) {
    const rawSegments: DraftSegment[] = [];
    const rawImageRefs: Array<{ zipPath: string; alt: string }> = [];
    extractInlineFromNode(doc.body, currentFilePath, rawSegments, rawImageRefs);

    if (rawImageRefs.length > 0) {
      blocks.push({
        text: '',
        segments: [],
        imageRefs: rawImageRefs,
        anchorIds: bodyAnchorIds,
      });
    }
    const rawBody = (doc.body.textContent || '').replace(/\u00a0/g, ' ');
    for (const para of splitIntoParagraphs(rawBody)) {
      blocks.push({
        text: para,
        segments: [{ type: 'text', text: para }],
        imageRefs: [],
        anchorIds: [],
      });
    }
  } else if (blocks.length > 0 && bodyAnchorIds.length > 0) {
    blocks[0].anchorIds = Array.from(new Set([...bodyAnchorIds, ...blocks[0].anchorIds]));
  }

  return { title: heading, blocks, bodyAnchorIds };
}

export async function parseEpubFile(
  file: File
): Promise<{ book: Book; chapters: Chapter[]; assets: BookAsset[] }> {
  const buf = await file.arrayBuffer();
  const zip = await JSZip.loadAsync(buf);

  const containerEntry = getZipEntry(zip, 'META-INF/container.xml');
  if (!containerEntry) {
    throw new Error('无效的 EPUB 文件：缺少 META-INF/container.xml');
  }
  const containerXml = await containerEntry.async('text');
  const parser = new DOMParser();
  const containerDoc = parser.parseFromString(containerXml, 'application/xml');
  const opfPath = containerDoc.querySelector('rootfile')?.getAttribute('full-path');
  if (!opfPath) {
    throw new Error('无效的 EPUB 文件：未找到 OPF 目录文件');
  }

  const opfEntry = getZipEntry(zip, opfPath);
  if (!opfEntry) {
    throw new Error(`无效的 EPUB 文件：无法读取 ${opfPath}`);
  }
  const opfXml = await opfEntry.async('text');
  const opfDoc = parser.parseFromString(opfXml, 'application/xml');

  const rawTitle =
    opfDoc.querySelector('metadata > title, dc\\:title, title')?.textContent?.trim() ||
    file.name.replace(/\.epub$/i, '').trim() ||
    '未命名 EPUB';
  const rawAuthor =
    opfDoc.querySelector('metadata > creator, dc\\:creator, creator')?.textContent?.trim() ||
    '未知作者';

  // Manifest lookup by id and by lowercased full zip path
  const manifest = new Map<string, { href: string; mediaType: string; properties: string }>();
  const manifestMimeByPath = new Map<string, string>();
  opfDoc.querySelectorAll('manifest > item').forEach((item) => {
    const id = item.getAttribute('id') || '';
    const href = item.getAttribute('href') || '';
    const mediaType = item.getAttribute('media-type') || '';
    const properties = item.getAttribute('properties') || '';
    if (id && href) {
      manifest.set(id, { href, mediaType, properties });
      const resolved = resolveZipPath(opfPath, href).toLowerCase();
      manifestMimeByPath.set(resolved, mediaType);
    }
  });

  // Extract cover image if available
  let coverDataUrl: string | undefined;
  let coverId = '';
  opfDoc.querySelectorAll('metadata > meta').forEach((meta) => {
    if (meta.getAttribute('name') === 'cover') {
      coverId = meta.getAttribute('content') || '';
    }
  });
  let coverItem = coverId ? manifest.get(coverId) : undefined;
  if (!coverItem) {
    for (const item of manifest.values()) {
      if (item.properties.includes('cover-image') && item.mediaType.startsWith('image/')) {
        coverItem = item;
        break;
      }
    }
  }
  if (!coverItem) {
    for (const [id, item] of manifest.entries()) {
      if (id.toLowerCase().includes('cover') && item.mediaType.startsWith('image/')) {
        coverItem = item;
        break;
      }
    }
  }
  if (coverItem) {
    const coverPath = resolveZipPath(opfPath, coverItem.href);
    const coverEntry = getZipEntry(zip, coverPath);
    const coverMime = guessImageMime(coverPath, coverItem.mediaType);
    if (coverEntry && coverMime) {
      const b64 = await coverEntry.async('base64');
      coverDataUrl = `data:${coverMime};base64,${b64}`;
    }
  }

  // Build toc label map from NCX or NAV if present
  const tocLabels = new Map<string, string>();
  for (const item of manifest.values()) {
    if (item.mediaType === 'application/x-dtbncx+xml' || item.href.endsWith('.ncx')) {
      const ncxEntry = getZipEntry(zip, resolveZipPath(opfPath, item.href));
      if (ncxEntry) {
        const ncxDoc = parser.parseFromString(await ncxEntry.async('text'), 'application/xml');
        ncxDoc.querySelectorAll('navPoint').forEach((np) => {
          const label = np.querySelector('navLabel > text')?.textContent?.trim();
          const src = np.querySelector('content')?.getAttribute('src')?.split('#')[0];
          if (label && src) {
            const fullSrc = resolveZipPath(resolveZipPath(opfPath, item.href), src);
            tocLabels.set(fullSrc.toLowerCase(), label);
          }
        });
      }
    } else if (item.properties.includes('nav')) {
      const navEntry = getZipEntry(zip, resolveZipPath(opfPath, item.href));
      if (navEntry) {
        const navDoc = parser.parseFromString(await navEntry.async('text'), 'text/html');
        navDoc.querySelectorAll('a[href]').forEach((a) => {
          const label = a.textContent?.trim();
          const href = a.getAttribute('href')?.split('#')[0];
          if (label && href) {
            const fullSrc = resolveZipPath(resolveZipPath(opfPath, item.href), href);
            tocLabels.set(fullSrc.toLowerCase(), label);
          }
        });
      }
    }
  }

  // Pass 1: parse spine items into draft chapters and index file paths & anchor IDs
  const bookId = makeId('book');
  const spineItems = Array.from(opfDoc.querySelectorAll('spine > itemref'));

  interface DraftChapter {
    filePath: string;
    title: string;
    blocks: DraftBlock[];
  }

  const draftChapters: DraftChapter[] = [];
  const pathToChapterIndex = new Map<string, number>();
  const anchorToTarget = new Map<string, { chapterIndex: number; paragraphIndex: number }>();

  for (const itemref of spineItems) {
    const idref = itemref.getAttribute('idref') || '';
    const item = manifest.get(idref);
    if (!item) continue;
    const isHtml =
      item.mediaType.includes('html') ||
      item.mediaType.includes('xml') ||
      /\.(x?html?|xml)$/i.test(item.href);
    if (!isHtml) continue;

    const fullPath = resolveZipPath(opfPath, item.href);
    const entry = getZipEntry(zip, fullPath);
    if (!entry) continue;

    const xhtml = await entry.async('text');
    const parsed = extractDraftBlocksFromXhtml(xhtml, fullPath);
    if (parsed.blocks.length === 0) continue;

    const chIdx = draftChapters.length;
    const lowerPath = fullPath.toLowerCase();
    pathToChapterIndex.set(lowerPath, chIdx);

    parsed.blocks.forEach((blk, pIdx) => {
      for (const anchorId of blk.anchorIds) {
        anchorToTarget.set(`${lowerPath}#${anchorId.toLowerCase()}`, {
          chapterIndex: chIdx,
          paragraphIndex: pIdx,
        });
      }
    });

    const tocTitle = tocLabels.get(lowerPath);
    const finalTitle =
      tocTitle ||
      (parsed.title && parsed.title.length <= 45 ? parsed.title : '') ||
      `第 ${chIdx + 1} 章`;

    draftChapters.push({
      filePath: fullPath,
      title: finalTitle,
      blocks: parsed.blocks,
    });
  }

  if (draftChapters.length === 0) {
    throw new Error('未能从 EPUB 中解析出有效章节内容');
  }

  // Pass 2: extract deduplicated raster images into BookAsset[] and resolve safe hyperlinks
  const assetByZipPath = new Map<string, string>();
  const assets: BookAsset[] = [];

  const ensureAsset = async (zipPath: string): Promise<string | null> => {
    const key = zipPath.toLowerCase();
    if (assetByZipPath.has(key)) return assetByZipPath.get(key) || null;

    const entry = getZipEntry(zip, zipPath);
    if (!entry) {
      assetByZipPath.set(key, '');
      return null;
    }
    const mime = guessImageMime(zipPath, manifestMimeByPath.get(key));
    if (!mime) {
      assetByZipPath.set(key, '');
      return null;
    }
    const bytes = await entry.async('uint8array');
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_EPUB_IMAGE_BYTES) {
      assetByZipPath.set(key, '');
      return null;
    }
    const b64 = await entry.async('base64');
    const assetId = `${bookId}-img-${assets.length}`;
    assets.push({
      id: assetId,
      bookId,
      mime,
      dataUrl: `data:${mime};base64,${b64}`,
    });
    assetByZipPath.set(key, assetId);
    return assetId;
  };

  const chapters: Chapter[] = [];
  for (let chIdx = 0; chIdx < draftChapters.length; chIdx += 1) {
    const draft = draftChapters[chIdx];
    const paragraphs: string[] = [];
    const blocks: ChapterBlock[] = [];
    let hasRichBlocks = false;

    for (const blk of draft.blocks) {
      const resolvedImages: ChapterImage[] = [];
      for (const ref of blk.imageRefs) {
        const assetId = await ensureAsset(ref.zipPath);
        if (assetId) {
          resolvedImages.push({ assetId, alt: ref.alt || undefined });
        }
      }

      const resolvedSegments: InlineSegment[] = [];
      let blockHasLinks = false;
      for (const seg of blk.segments) {
        if (seg.type !== 'link' || !seg.rawHref) {
          resolvedSegments.push({ type: 'text', text: seg.text });
          continue;
        }
        const rawHref = seg.rawHref.trim();
        const ext = isSafeExternalHref(rawHref);
        if (ext) {
          blockHasLinks = true;
          resolvedSegments.push({ type: 'link', text: seg.text, href: ext });
          continue;
        }
        // Reject unsafe schemes (javascript:, data:, vbscript:, file:, mailto:, etc.)
        if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(rawHref)) {
          resolvedSegments.push({ type: 'text', text: seg.text });
          continue;
        }
        const [rawPathPart, rawHashPart] = rawHref.split('#');
        const targetPath = rawPathPart
          ? resolveZipPath(draft.filePath, rawPathPart).toLowerCase()
          : draft.filePath.toLowerCase();
        const targetHash = rawHashPart ? decodeURIComponent(rawHashPart).trim().toLowerCase() : '';

        const anchorHit = targetHash ? anchorToTarget.get(`${targetPath}#${targetHash}`) : undefined;
        if (anchorHit) {
          blockHasLinks = true;
          resolvedSegments.push({
            type: 'link',
            text: seg.text,
            targetChapterIndex: anchorHit.chapterIndex,
            targetParagraphIndex: anchorHit.paragraphIndex,
          });
          continue;
        }
        const chapterHit = pathToChapterIndex.get(targetPath);
        if (typeof chapterHit === 'number') {
          blockHasLinks = true;
          resolvedSegments.push({
            type: 'link',
            text: seg.text,
            targetChapterIndex: chapterHit,
            targetParagraphIndex: 0,
          });
          continue;
        }
        // Unresolved local href renders safely as plain text
        resolvedSegments.push({ type: 'text', text: seg.text });
      }

      if (resolvedImages.length > 0 || blockHasLinks || blk.isHeading || blk.anchorIds.length > 0) {
        hasRichBlocks = true;
      }

      paragraphs.push(blk.text);
      blocks.push({
        segments: blockHasLinks ? resolvedSegments : undefined,
        images: resolvedImages.length > 0 ? resolvedImages : undefined,
        anchorIds: blk.anchorIds.length > 0 ? blk.anchorIds : undefined,
        isHeading: blk.isHeading || undefined,
      });
    }

    chapters.push({
      id: `${bookId}-ch-${chIdx}`,
      bookId,
      index: chIdx,
      title: draft.title,
      paragraphs,
      blocks: hasRichBlocks ? blocks : undefined,
    });
  }

  const totalChars = chapters.reduce(
    (sum, ch) => sum + ch.paragraphs.reduce((pSum, p) => pSum + p.length, 0),
    0
  );
  const now = Date.now();

  return {
    book: {
      id: bookId,
      title: rawTitle,
      author: rawAuthor,
      format: 'epub',
      coverDataUrl,
      chapterCount: chapters.length,
      totalChars,
      createdAt: now,
      lastReadAt: now,
      progress: { chapterIndex: 0, paragraphIndex: 0 },
      conversionMode: 'none',
      encoding: 'EPUB',
    },
    chapters,
    assets,
  };
}
