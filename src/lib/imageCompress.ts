/**
 * Client-side image compression helpers.
 * Converts large generated PNGs into smaller WebP (with JPEG fallback),
 * and scales uploaded background photos so IndexedDB stays fast and light.
 */

export interface CompressedImageResult {
  dataUrl: string;
  mime: string;
  bytes: number;
  originalBytes: number;
}

function estimateDataUrlBytes(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return dataUrl.length;
  const header = dataUrl.slice(0, commaIdx);
  const body = dataUrl.slice(commaIdx + 1);
  if (header.includes(';base64')) {
    const padding = body.endsWith('==') ? 2 : body.endsWith('=') ? 1 : 0;
    return Math.max(0, Math.floor((body.length * 3) / 4) - padding);
  }
  return body.length;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    if (!src.startsWith('data:') && !src.startsWith('blob:')) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('无法加载图片进行格式转换'));
    img.src = src;
  });
}

function encodeCanvas(
  canvas: HTMLCanvasElement,
  format: 'webp' | 'jpeg',
  quality: number
): { dataUrl: string; mime: string } {
  if (format === 'webp') {
    const webp = canvas.toDataURL('image/webp', quality);
    if (webp.startsWith('data:image/webp')) {
      return { dataUrl: webp, mime: 'image/webp' };
    }
  }
  return {
    dataUrl: canvas.toDataURL('image/jpeg', quality),
    mime: 'image/jpeg',
  };
}

export async function compressImageDataUrl(
  sourceUrl: string,
  options: {
    format?: 'webp' | 'jpeg';
    quality?: number;
    maxDimension?: number;
    keepSmallerOnly?: boolean;
  } = {}
): Promise<CompressedImageResult> {
  const originalBytes = sourceUrl.startsWith('data:') ? estimateDataUrlBytes(sourceUrl) : 0;
  const format = options.format ?? 'webp';
  const quality = options.quality ?? 0.84;
  const keepSmallerOnly = options.keepSmallerOnly ?? true;

  try {
    const img = await loadImage(sourceUrl);
    const naturalW = img.naturalWidth || img.width;
    const naturalH = img.naturalHeight || img.height;
    if (naturalW <= 0 || naturalH <= 0) {
      return { dataUrl: sourceUrl, mime: 'image/png', bytes: originalBytes, originalBytes };
    }

    let targetW = naturalW;
    let targetH = naturalH;
    const maxDim = options.maxDimension;
    if (maxDim && maxDim > 0 && Math.max(naturalW, naturalH) > maxDim) {
      const scale = maxDim / Math.max(naturalW, naturalH);
      targetW = Math.max(1, Math.round(naturalW * scale));
      targetH = Math.max(1, Math.round(naturalH * scale));
    }

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return { dataUrl: sourceUrl, mime: 'image/png', bytes: originalBytes, originalBytes };
    }
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const encoded = encodeCanvas(canvas, format, quality);
    const newBytes = estimateDataUrlBytes(encoded.dataUrl);

    if (keepSmallerOnly && originalBytes > 0 && newBytes >= originalBytes) {
      return {
        dataUrl: sourceUrl,
        mime: sourceUrl.match(/^data:([^;]+)/)?.[1] || 'image/png',
        bytes: originalBytes,
        originalBytes,
      };
    }

    return {
      dataUrl: encoded.dataUrl,
      mime: encoded.mime,
      bytes: newBytes,
      originalBytes,
    };
  } catch {
    return {
      dataUrl: sourceUrl,
      mime: sourceUrl.match(/^data:([^;]+)/)?.[1] || 'image/png',
      bytes: originalBytes,
      originalBytes,
    };
  }
}

export async function compressBackgroundImageFile(file: File): Promise<string> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const result = await compressImageDataUrl(objectUrl, {
      format: 'webp',
      quality: 0.82,
      maxDimension: 1600,
      keepSmallerOnly: false,
    });
    if (!result.dataUrl.startsWith('data:')) {
      throw new Error('图片转换失败，请换一张图片重试');
    }
    return result.dataUrl;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
