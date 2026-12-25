import JSZip from 'jszip';
import type { Book, Chapter } from '../types';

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

function extractParagraphsFromXhtml(xmlText: string): { title: string; paragraphs: string[] } {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'text/html');

  // Remove script/style safely in detached document
  doc.querySelectorAll('script, style, nav').forEach((el) => el.remove());

  const heading = doc.querySelector('h1, h2, h3, title')?.textContent?.trim() || '';
  const blocks = doc.querySelectorAll('p, div.para, blockquote, li');
  const paragraphs: string[] = [];

  if (blocks.length > 0) {
    blocks.forEach((el) => {
      // Skip containers that wrap other paragraph tags
      if (el.querySelector('p')) return;
      const text = (el.textContent || '').replace(/\u00a0/g, ' ').replace(/^[\u3000\s]+/, '').trim();
      if (text.length > 0) paragraphs.push(text);
    });
  }

  if (paragraphs.length === 0) {
    const rawBody = (doc.body?.textContent || '').replace(/\u00a0/g, ' ');
    paragraphs.push(...splitIntoParagraphs(rawBody));
  }

  return { title: heading, paragraphs };
}

export async function parseEpubFile(file: File): Promise<{ book: Book; chapters: Chapter[] }> {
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

  // Manifest lookup
  const manifest = new Map<string, { href: string; mediaType: string; properties: string }>();
  opfDoc.querySelectorAll('manifest > item').forEach((item) => {
    const id = item.getAttribute('id') || '';
    const href = item.getAttribute('href') || '';
    const mediaType = item.getAttribute('media-type') || '';
    const properties = item.getAttribute('properties') || '';
    if (id && href) manifest.set(id, { href, mediaType, properties });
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
    const coverEntry = getZipEntry(zip, resolveZipPath(opfPath, coverItem.href));
    if (coverEntry) {
      const b64 = await coverEntry.async('base64');
      coverDataUrl = `data:${coverItem.mediaType || 'image/jpeg'};base64,${b64}`;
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

  // Parse spine items in reading order
  const bookId = makeId('book');
  const chapters: Chapter[] = [];
  const spineItems = Array.from(opfDoc.querySelectorAll('spine > itemref'));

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
    const parsed = extractParagraphsFromXhtml(xhtml);
    if (parsed.paragraphs.length === 0) continue;

    const tocTitle = tocLabels.get(fullPath.toLowerCase());
    const finalTitle =
      tocTitle ||
      (parsed.title && parsed.title.length <= 45 ? parsed.title : '') ||
      `第 ${chapters.length + 1} 章`;

    chapters.push({
      id: `${bookId}-ch-${chapters.length}`,
      bookId,
      index: chapters.length,
      title: finalTitle,
      paragraphs: parsed.paragraphs,
    });
  }

  if (chapters.length === 0) {
    throw new Error('未能从 EPUB 中解析出有效章节内容');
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
  };
}
