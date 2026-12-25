import crypto from 'crypto';
import dotenv from 'dotenv';
import express from 'express';
import type { Request, Response } from 'express';
import fs from 'fs';
import JSZip from 'jszip';
import dns from 'dns/promises';
import net from 'net';
import path from 'path';
import { fileURLToPath } from 'url';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const ALLOW_LOCAL_PROXY = process.env.ALLOW_LOCAL_PROXY === 'true';
const MAX_RESPONSE_BYTES = 25 * 1024 * 1024;
const MAX_REDIRECTS = 5;

function isMetadataIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 169 && b === 254;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (lower.startsWith('::ffff:')) {
      const mapped = lower.slice(7);
      if (net.isIPv4(mapped)) return isMetadataIp(mapped);
    }
    return lower.startsWith('fe80:');
  }
  return false;
}

function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (lower === '::1' || lower === '::') return true;
    if (lower.startsWith('fc') || lower.startsWith('fd')) return true;
    if (lower.startsWith('fe8') || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb')) return true;
    if (lower.startsWith('::ffff:')) {
      const mapped = lower.slice(7);
      if (net.isIPv4(mapped)) return isPrivateIp(mapped);
    }
    return false;
  }
  return true;
}

async function validateExternalUrl(rawUrl: string): Promise<URL> {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw new Error('接口地址不能为空');
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('接口地址格式无效');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('仅支持 http 或 https 协议地址');
  }
  const hostname = parsed.hostname.toLowerCase();

  // Always allow loopback/private hosts only when explicitly opted into local mode (e.g. start.bat / Termux)
  if (!ALLOW_LOCAL_PROXY) {
    if (
      hostname === 'localhost' ||
      hostname === '0.0.0.0' ||
      hostname.endsWith('.local') ||
      hostname.endsWith('.internal') ||
      hostname.endsWith('.localhost')
    ) {
      throw new Error('不允许请求内网或本地地址（如在本地电脑或 Termux 使用本地反代，请设置 ALLOW_LOCAL_PROXY=true）');
    }
  }

  if (net.isIP(hostname)) {
    if (isMetadataIp(hostname)) {
      throw new Error('不允许请求元数据链路地址');
    }
    if (!ALLOW_LOCAL_PROXY && isPrivateIp(hostname)) {
      throw new Error('不允许请求内网或保留 IP 地址（如在本地使用反代，请设置 ALLOW_LOCAL_PROXY=true）');
    }
  } else if (!(ALLOW_LOCAL_PROXY && (hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local')))) {
    try {
      const records = await dns.lookup(hostname, { all: true });
      if (records.length === 0) {
        throw new Error('无法解析目标域名');
      }
      for (const rec of records) {
        if (isMetadataIp(rec.address)) {
          throw new Error('目标域名解析到了元数据地址，已拦截');
        }
        if (!ALLOW_LOCAL_PROXY && isPrivateIp(rec.address)) {
          throw new Error('目标域名解析到了内网或保留地址，已拦截');
        }
      }
    } catch (err) {
      if (err instanceof Error && err.message.includes('已拦截')) {
        throw err;
      }
      throw new Error('目标域名解析失败，请检查地址是否正确');
    }
  }
  return parsed;
}

async function safeFetch(
  targetUrl: string,
  init: RequestInit,
  timeoutMs: number
): Promise<globalThis.Response> {
  let currentUrl = targetUrl;
  let currentInit: RequestInit = { ...init };
  const visited = new Set<string>();
  const chain: string[] = [];

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const valid = await validateExternalUrl(currentUrl);
    const normalized = valid.toString();
    chain.push(normalized);

    const method = (currentInit.method || 'GET').toUpperCase();
    console.log(`[proxy] ${method} ${valid.origin}${valid.pathname}${hop > 0 ? ` (redirect #${hop})` : ''}`);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res: globalThis.Response;
    try {
      res = await fetch(normalized, {
        ...currentInit,
        redirect: 'manual',
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) {
        console.log(`[proxy] <- ${res.status} redirect without location`);
        return res;
      }
      const nextParsed = new URL(location, valid);
      const nextUrl = nextParsed.toString();
      console.log(`[proxy] <- ${res.status} redirect to ${nextParsed.origin}${nextParsed.pathname}`);

      // Detect immediate loop or revisited URL
      if (nextUrl === normalized || visited.has(nextUrl)) {
        throw new Error(
          `接口返回了循环重定向 (${res.status})：${valid.origin}${valid.pathname} → ${nextParsed.origin}${nextParsed.pathname}。请检查接口地址是否少/多了斜杠，或反代配置是否把请求又转回了自己。`
        );
      }
      visited.add(normalized);

      // Strip credentials when redirecting to a different origin
      const nextHeaders = new Headers(currentInit.headers);
      if (nextParsed.origin !== valid.origin) {
        nextHeaders.delete('authorization');
        nextHeaders.delete('x-api-key');
      }

      // Per HTTP semantics, 307/308 preserve method & body; 301/302/303 switch POST to GET
      if (
        (res.status === 303 || ((res.status === 301 || res.status === 302) && (currentInit.method || 'GET').toUpperCase() === 'POST'))
      ) {
        nextHeaders.delete('content-type');
        nextHeaders.delete('content-length');
        currentInit = {
          ...currentInit,
          method: 'GET',
          body: undefined,
          headers: nextHeaders,
        };
      } else {
        currentInit = {
          ...currentInit,
          headers: nextHeaders,
        };
      }

      currentUrl = nextUrl;
      continue;
    }
    console.log(`[proxy] <- ${res.status} ${res.headers.get('content-type') || ''}`);
    return res;
  }

  throw new Error(
    `重定向次数过多（超过 ${MAX_REDIRECTS} 次）：${chain.map((u) => {
      try {
        const p = new URL(u);
        return `${p.origin}${p.pathname}`;
      } catch {
        return u;
      }
    }).join(' → ')}`
  );
}

async function readBufferWithLimit(res: globalThis.Response): Promise<Buffer> {
  const declared = Number(res.headers.get('content-length') || '0');
  if (declared > MAX_RESPONSE_BYTES) {
    throw new Error('返回内容超过 25MB 大小限制');
  }
  const reader = res.body?.getReader();
  if (!reader) {
    const ab = await res.arrayBuffer();
    if (ab.byteLength > MAX_RESPONSE_BYTES) {
      throw new Error('返回内容超过 25MB 大小限制');
    }
    return Buffer.from(ab);
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > MAX_RESPONSE_BYTES) {
        await reader.cancel();
        throw new Error('返回内容超过 25MB 大小限制');
      }
      chunks.push(value);
    }
  }
  return Buffer.concat(chunks);
}

function normalizeOpenAiEndpoint(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, '');
  if (clean.endsWith('/chat/completions')) return clean;
  if (clean.endsWith('/v1')) return `${clean}/chat/completions`;
  return `${clean}/v1/chat/completions`;
}

function normalizeOpenAiModelsEndpoint(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, '');
  if (clean.endsWith('/chat/completions')) {
    return clean.replace(/\/chat\/completions$/, '/models');
  }
  if (clean.endsWith('/models')) return clean;
  if (clean.endsWith('/v1')) return `${clean}/models`;
  return `${clean}/v1/models`;
}

function detectImageMime(buf: Buffer): string {
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return 'image/png';
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    buf.length >= 12 &&
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'image/webp';
  }
  return '';
}

function isZipBuffer(buf: Buffer): boolean {
  return buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && (buf[2] === 0x03 || buf[2] === 0x05);
}

async function extractImageFromResponse(
  buf: Buffer,
  contentType: string
): Promise<{ dataUrl: string; mime: string; extractedSeed?: number }> {
  // 1. ZIP binary (official NovelAI & many wrappers)
  if (isZipBuffer(buf) || contentType.includes('zip') || contentType.includes('octet-stream')) {
    if (isZipBuffer(buf)) {
      const zip = await JSZip.loadAsync(buf);
      const entry = Object.values(zip.files).find(
        (file) => !file.dir && /\.(png|jpe?g|webp)$/i.test(file.name)
      );
      if (!entry) {
        throw new Error('返回的 ZIP 压缩包中未找到图片文件');
      }
      const imgBuf = await entry.async('nodebuffer');
      const mime = detectImageMime(imgBuf) || 'image/png';
      return {
        dataUrl: `data:${mime};base64,${imgBuf.toString('base64')}`,
        mime,
      };
    }
  }

  // 2. Direct binary image
  const detectedMime = detectImageMime(buf);
  if (detectedMime || contentType.startsWith('image/')) {
    const mime = detectedMime || contentType.split(';')[0].trim() || 'image/png';
    return {
      dataUrl: `data:${mime};base64,${buf.toString('base64')}`,
      mime,
    };
  }

  // 3. JSON payload (common custom proxy formats)
  const text = buf.toString('utf8').trim();
  if (text.startsWith('{') || text.startsWith('[')) {
    let json: Record<string, unknown>;
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      throw new Error('接口返回的 JSON 无法解析');
    }
    if (typeof json.error === 'string') {
      throw new Error(json.error);
    }
    if (json.error && typeof json.error === 'object' && 'message' in json.error) {
      throw new Error(String((json.error as { message?: unknown }).message || '接口返回错误'));
    }

    const seed =
      typeof json.seed === 'number'
        ? json.seed
        : typeof json.parameters === 'object' &&
            json.parameters &&
            'seed' in json.parameters &&
            typeof (json.parameters as { seed?: unknown }).seed === 'number'
          ? (json.parameters as { seed: number }).seed
          : undefined;

    const candidates: unknown[] = [
      json.image,
      json.img,
      json.b64,
      json.base64,
      json.url,
      json.imageUrl,
      json.image_url,
      Array.isArray(json.images) ? json.images[0] : undefined,
      Array.isArray(json.data) && json.data[0] && typeof json.data[0] === 'object'
        ? (json.data[0] as { b64_json?: unknown; url?: unknown; image?: unknown }).b64_json ??
          (json.data[0] as { url?: unknown }).url ??
          (json.data[0] as { image?: unknown }).image
        : undefined,
    ];

    for (const candidate of candidates) {
      if (typeof candidate !== 'string' || !candidate.trim()) continue;
      const val = candidate.trim();
      if (val.startsWith('data:image/')) {
        const mimeMatch = val.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,/);
        return { dataUrl: val, mime: mimeMatch?.[1] || 'image/png', extractedSeed: seed };
      }
      if (val.startsWith('https://') || val.startsWith('http://')) {
        const imgRes = await safeFetch(val, { method: 'GET' }, 30000);
        if (!imgRes.ok) {
          throw new Error(`拉取返回的图片地址失败 (${imgRes.status})`);
        }
        const imgBuf = await readBufferWithLimit(imgRes);
        const mime = detectImageMime(imgBuf) || 'image/png';
        return {
          dataUrl: `data:${mime};base64,${imgBuf.toString('base64')}`,
          mime,
          extractedSeed: seed,
        };
      }
      // Raw base64 string
      const cleaned = val.replace(/\s+/g, '');
      if (cleaned.length > 100 && /^[A-Za-z0-9+/=]+$/.test(cleaned)) {
        const decoded = Buffer.from(cleaned, 'base64');
        const mime = detectImageMime(decoded) || 'image/png';
        return {
          dataUrl: `data:${mime};base64,${cleaned}`,
          mime,
          extractedSeed: seed,
        };
      }
    }

    throw new Error('接口返回了 JSON，但未找到可识别的图片字段');
  }

  throw new Error('接口返回内容不是图片、ZIP 或受支持的 JSON 格式');
}

function isLatentHost(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    const host = parsed.hostname.toLowerCase();
    return host === 'latent.moe' || host.endsWith('.latent.moe');
  } catch {
    return false;
  }
}

function normalizeNovelAiImageUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return trimmed;
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  const host = parsed.hostname.toLowerCase();
  const isLatent = host === 'latent.moe' || host.endsWith('.latent.moe');

  if (isLatent) {
    if (!cleanPath || cleanPath === '/api' || cleanPath === '/api/novelai') {
      parsed.pathname = '/api/novelai/ai/generate-image';
      return parsed.toString();
    }
    parsed.pathname = cleanPath;
    return parsed.toString();
  }

  if (cleanPath.endsWith('/api/novelai')) {
    parsed.pathname = `${cleanPath}/ai/generate-image`;
    return parsed.toString();
  }

  parsed.pathname = cleanPath || '/';
  return parsed.toString();
}

function normalizeLatentOrigin(rawUrl: string): string {
  const parsed = new URL(rawUrl.trim());
  return parsed.origin;
}

function mapLatentResolution(width: number, height: number): 'square' | 'portrait' | 'landscape' {
  if (!width || !height) return 'portrait';
  const ratio = width / height;
  if (ratio > 1.15) return 'landscape';
  if (ratio < 0.87) return 'portrait';
  return 'square';
}

function clampLatentSteps(steps: number): number {
  const rounded = Math.round(Number(steps) || 4);
  if (rounded >= 4 && rounded <= 8) return rounded;
  return 4;
}

function formatUpstreamError(
  status: number,
  buf: Buffer,
  retryAfter?: string | null,
  context: 'latent' | 'novelai' = 'novelai'
): string {
  const rawText = buf.toString('utf8').trim();
  let code = '';
  let message = '';

  if (rawText.startsWith('{')) {
    try {
      const parsed = JSON.parse(rawText) as {
        code?: unknown;
        error?: unknown;
        message?: unknown;
        statusCode?: unknown;
      };
      if (typeof parsed.code === 'string') code = parsed.code;
      if (typeof parsed.message === 'string') message = parsed.message;

      if (typeof parsed.error === 'string') {
        if (!code && /^[a-z0-9_]+$/i.test(parsed.error)) {
          code = parsed.error;
        } else if (!message) {
          message = parsed.error;
        }
      } else if (parsed.error && typeof parsed.error === 'object') {
        const nested = parsed.error as { code?: unknown; message?: unknown };
        if (typeof nested.code === 'string') code = nested.code;
        if (typeof nested.message === 'string') message = nested.message;
      }
    } catch {
      // Fallback to raw text snippet below
    }
  }

  const retryHint = retryAfter ? `（建议 ${retryAfter}s 后重试）` : '';
  const detail = message || rawText.slice(0, 260);

  if (code === 'invalid_api_key' || status === 401) {
    return `鉴权失败 (401)：API 密钥缺失、无效或已撤销。请确认填写的是 Latent 手动创建的 lat_sk_... 密钥，并使用 Bearer 认证。`;
  }
  if (code === 'quota_exhausted' || status === 402) {
    return `额度已用完 (${status})：本周生成额度已耗尽或存储空间已满。${detail ? `详情：${detail}` : ''}`;
  }
  if (code === 'too_many_active' || status === 409) {
    return `任务冲突 (${status})：当前账户已有正在运行/排队的生成任务（同时仅限 1 个），请等待完成后再试。`;
  }
  if (code === 'queue_full' || status === 503) {
    return `队列已满 (${status})：全站排队任务已达上限，请稍后再试${retryHint}。`;
  }
  if (code === 'storage_full' || status === 507) {
    return `存储空间已满 (${status})：Latent 账户存储空间不足，请先在网站删除部分旧作品。`;
  }
  if (status === 429) {
    return `请求受限 (429)：已有任务在运行或队列已满${retryHint}。${detail ? `详情：${detail}` : ''}`;
  }
  if (status === 422) {
    return `参数超出范围 (422)：${detail || '请检查提示词长度（1–2000）、步数（4–8）等参数'}`;
  }
  if (status === 504) {
    return context === 'latent'
      ? `生成超时 (504)：任务仍在 Latent 队列中继续执行，完成后可在 Latent 作品库查看。`
      : `生图超时 (504)：请求未能在时限内返回，若为 Latent 接口，任务会继续并在作品库生成。`;
  }

  return `生图接口返回错误 (${status})${code ? ` [${code}]` : ''}: ${detail || '未知错误'}`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractArtworkIdFromJob(job: Record<string, unknown>): string {
  const direct = [job.artworkId, job.artwork_id];
  for (const val of direct) {
    if (typeof val === 'string' && val.trim()) return val.trim();
  }
  if (job.artwork && typeof job.artwork === 'object' && 'id' in job.artwork) {
    const id = (job.artwork as { id?: unknown }).id;
    if (typeof id === 'string' && id.trim()) return id.trim();
  }
  if (job.result && typeof job.result === 'object') {
    const resObj = job.result as Record<string, unknown>;
    const nested = resObj.artworkId ?? resObj.artwork_id ?? resObj.id;
    if (typeof nested === 'string' && nested.trim()) return nested.trim();
  }
  return '';
}

function createAuthHeaders(
  apiKey: string,
  authHeaderMode: string,
  forceBearer = false
): Record<string, string> {
  const headers: Record<string, string> = {};
  let trimmed = apiKey.trim().replace(/^["']+|["']+$/g, '');
  if (!trimmed) return headers;

  const useBearer = forceBearer || trimmed.startsWith('lat_sk_') || authHeaderMode === 'bearer';
  if (useBearer) {
    if (/^bearer\s+/i.test(trimmed)) {
      trimmed = trimmed.replace(/^bearer\s+/i, '').trim();
    }
    headers['Authorization'] = `Bearer ${trimmed}`;
  } else if (authHeaderMode === 'x-api-key') {
    headers['x-api-key'] = trimmed;
  } else if (authHeaderMode === 'raw') {
    headers['Authorization'] = trimmed;
  } else {
    headers['Authorization'] = `Bearer ${trimmed}`;
  }
  return headers;
}

async function runLatentAsyncGeneration(params: {
  endpointUrl: string;
  apiKey: string;
  prompt: string;
  negativePrompt: string;
  width: number;
  height: number;
  steps: number;
  seed?: number;
}): Promise<{
  dataUrl: string;
  mime: string;
  seed: number;
  jobId: string;
  artworkId: string;
}> {
  const origin = normalizeLatentOrigin(params.endpointUrl);
  const authHeaders = createAuthHeaders(params.apiKey, 'bearer', true);
  if (!authHeaders['Authorization']) {
    throw new Error('请先填写 Latent API 密钥（以 lat_sk_ 开头）');
  }

  const trimmedPrompt = params.prompt.trim().slice(0, 2000);
  if (!trimmedPrompt) {
    throw new Error('正面提示词不能为空');
  }
  const trimmedNegative = String(params.negativePrompt || '').slice(0, 2000);
  const resolution = mapLatentResolution(params.width, params.height);
  const steps = clampLatentSteps(params.steps);
  const finalSeed =
    typeof params.seed === 'number' && Number.isFinite(params.seed) && params.seed >= 0
      ? Math.min(Math.floor(params.seed), Number.MAX_SAFE_INTEGER)
      : Math.floor(Math.random() * 4294967295);

  const submitUrl = `${origin}/api/generate`;
  const submitRes = await safeFetch(
    submitUrl,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': crypto.randomUUID(),
        ...authHeaders,
      },
      body: JSON.stringify({
        prompt: trimmedPrompt,
        negativePrompt: trimmedNegative,
        seed: finalSeed,
        resolution,
        steps,
        sampler: 'euler',
        scheduler: 'moss',
      }),
    },
    30000
  );

  const submitBuf = await readBufferWithLimit(submitRes);
  if (!submitRes.ok) {
    const errMsg = formatUpstreamError(
      submitRes.status,
      submitBuf,
      submitRes.headers.get('retry-after'),
      'latent'
    );
    const err = new Error(errMsg) as Error & { statusCode?: number };
    err.statusCode = submitRes.status;
    throw err;
  }

  let submitData: Record<string, unknown>;
  try {
    submitData = JSON.parse(submitBuf.toString('utf8')) as Record<string, unknown>;
  } catch {
    throw new Error('Latent /api/generate 返回了无效的 JSON');
  }

  const jobId = typeof submitData.id === 'string' ? submitData.id.trim() : '';
  if (!jobId) {
    throw new Error('Latent /api/generate 未返回任务 ID');
  }

  const deadline = Date.now() + 150000;
  let lastJob: Record<string, unknown> = submitData;
  const activeStatuses = new Set(['queued', 'leased', 'running']);

  while (Date.now() < deadline) {
    const status = typeof lastJob.status === 'string' ? lastJob.status.toLowerCase() : '';
    if (status && !activeStatuses.has(status)) {
      break;
    }

    await sleep(2500);
    const pollUrl = `${origin}/api/generate/${encodeURIComponent(jobId)}`;
    const pollRes = await safeFetch(
      pollUrl,
      {
        method: 'GET',
        headers: authHeaders,
      },
      20000
    );
    const pollBuf = await readBufferWithLimit(pollRes);
    if (!pollRes.ok) {
      const errMsg = formatUpstreamError(
        pollRes.status,
        pollBuf,
        pollRes.headers.get('retry-after'),
        'latent'
      );
      const err = new Error(errMsg) as Error & { statusCode?: number };
      err.statusCode = pollRes.status;
      throw err;
    }
    try {
      lastJob = JSON.parse(pollBuf.toString('utf8')) as Record<string, unknown>;
    } catch {
      throw new Error('Latent 任务状态接口返回了无效 JSON');
    }
  }

  const finalStatus = typeof lastJob.status === 'string' ? lastJob.status.toLowerCase() : '';
  if (activeStatuses.has(finalStatus)) {
    const err = new Error(
      `生成超时 (504)：任务 ${jobId} 仍在 Latent 队列中（状态：${finalStatus}），完成后可在作品库查看。`
    ) as Error & { statusCode?: number };
    err.statusCode = 504;
    throw err;
  }

  if (finalStatus === 'failed' || finalStatus === 'error' || finalStatus === 'cancelled' || finalStatus === 'canceled') {
    const reason =
      typeof lastJob.error === 'string'
        ? lastJob.error
        : typeof lastJob.message === 'string'
          ? lastJob.message
          : finalStatus;
    throw new Error(`Latent 生成未成功（${finalStatus}）：${reason}`);
  }

  const artworkId = extractArtworkIdFromJob(lastJob);
  if (!artworkId) {
    throw new Error('Latent 任务已完成，但未返回 artworkId，请到作品库确认');
  }

  let mediaRes = await safeFetch(
    `${origin}/api/media/${encodeURIComponent(artworkId)}?size=preview`,
    { method: 'GET', headers: authHeaders },
    45000
  );
  if (mediaRes.status === 404 || mediaRes.status === 400) {
    mediaRes = await safeFetch(
      `${origin}/api/media/${encodeURIComponent(artworkId)}?size=original`,
      { method: 'GET', headers: authHeaders },
      45000
    );
  }
  const mediaBuf = await readBufferWithLimit(mediaRes);
  if (!mediaRes.ok) {
    const errMsg = formatUpstreamError(mediaRes.status, mediaBuf, null, 'latent');
    throw new Error(`获取生成结果图片失败：${errMsg}`);
  }

  const mime =
    detectImageMime(mediaBuf) ||
    (mediaRes.headers.get('content-type') || '').split(';')[0].trim() ||
    'image/webp';
  const resultSeed =
    typeof lastJob.seed === 'number' && Number.isFinite(lastJob.seed) ? lastJob.seed : finalSeed;

  return {
    dataUrl: `data:${mime};base64,${mediaBuf.toString('base64')}`,
    mime,
    seed: resultSeed,
    jobId,
    artworkId,
  };
}

const app = express();
app.use(express.json({ limit: '15mb' }));

app.post('/api/proxy/openai', async (req: Request, res: Response) => {
  try {
    const {
      baseUrl,
      apiKey = '',
      model,
      messages,
      temperature = 0.7,
      maxTokens = 1200,
    } = req.body ?? {};

    if (typeof baseUrl !== 'string' || !baseUrl.trim()) {
      res.status(400).json({ error: '请先填写 OpenAI 接口 Base URL' });
      return;
    }
    if (typeof model !== 'string' || !model.trim()) {
      res.status(400).json({ error: '请先填写 OpenAI 模型名称' });
      return;
    }
    if (!Array.isArray(messages) || messages.length === 0) {
      res.status(400).json({ error: '消息列表不能为空' });
      return;
    }

    const endpoint = normalizeOpenAiEndpoint(baseUrl);
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...createAuthHeaders(String(apiKey || ''), 'bearer'),
    };

    const safeMessages = messages
      .filter((m): m is { role: string; content: string } => {
        return (
          m &&
          typeof m === 'object' &&
          typeof m.role === 'string' &&
          typeof m.content === 'string'
        );
      })
      .map((m) => ({
        role: m.role === 'system' || m.role === 'assistant' ? m.role : 'user',
        content: m.content,
      }));

    if (safeMessages.length === 0) {
      res.status(400).json({ error: '没有有效的对话消息' });
      return;
    }

    const upstream = await safeFetch(
      endpoint,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: model.trim(),
          messages: safeMessages,
          temperature: Number.isFinite(Number(temperature)) ? Number(temperature) : 0.7,
          max_tokens: Number.isFinite(Number(maxTokens)) ? Math.min(Math.max(64, Number(maxTokens)), 8192) : 1200,
          stream: false,
        }),
      },
      60000
    );

    const rawBuf = await readBufferWithLimit(upstream);
    const text = rawBuf.toString('utf8');

    if (!upstream.ok) {
      let detail = text.slice(0, 300);
      try {
        const parsedErr = JSON.parse(text) as { error?: { message?: string } | string; message?: string };
        if (typeof parsedErr.error === 'string') detail = parsedErr.error;
        else if (parsedErr.error && typeof parsedErr.error === 'object' && parsedErr.error.message) {
          detail = parsedErr.error.message;
        } else if (parsedErr.message) {
          detail = parsedErr.message;
        }
      } catch {
        // Keep truncated text
      }
      res.status(upstream.status).json({ error: `OpenAI 接口报错 (${upstream.status}): ${detail}` });
      return;
    }

    let data: {
      choices?: Array<{ message?: { content?: string | Array<{ text?: string }> } }>;
      usage?: Record<string, unknown>;
    };
    try {
      data = JSON.parse(text);
    } catch {
      res.status(502).json({ error: 'OpenAI 接口返回的不是有效 JSON' });
      return;
    }

    const rawContent = data.choices?.[0]?.message?.content;
    const content =
      typeof rawContent === 'string'
        ? rawContent
        : Array.isArray(rawContent)
          ? rawContent.map((part) => (typeof part.text === 'string' ? part.text : '')).join('')
          : '';

    res.json({
      content,
      usage: data.usage,
      endpoint,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : '请求失败';
    const isAbort = err instanceof Error && err.name === 'AbortError';
    res.status(isAbort ? 504 : 500).json({ error: isAbort ? 'OpenAI 接口请求超时' : message });
  }
});

app.post('/api/proxy/openai-models', async (req: Request, res: Response) => {
  try {
    const { baseUrl, apiKey = '' } = req.body ?? {};
    if (typeof baseUrl !== 'string' || !baseUrl.trim()) {
      res.status(400).json({ error: '请先填写 Base URL' });
      return;
    }
    const endpoint = normalizeOpenAiModelsEndpoint(baseUrl);
    const upstream = await safeFetch(
      endpoint,
      {
        method: 'GET',
        headers: createAuthHeaders(String(apiKey || ''), 'bearer'),
      },
      15000
    );
    const buf = await readBufferWithLimit(upstream);
    const text = buf.toString('utf8');
    if (!upstream.ok) {
      res.status(upstream.status).json({ error: `拉取模型列表失败 (${upstream.status}): ${text.slice(0, 200)}` });
      return;
    }
    const parsed = JSON.parse(text) as { data?: Array<{ id?: string }> };
    const models = Array.isArray(parsed.data)
      ? parsed.data
          .map((item) => (typeof item?.id === 'string' ? item.id : ''))
          .filter(Boolean)
      : [];
    res.json({ models, endpoint });
  } catch (err) {
    const message = err instanceof Error ? err.message : '拉取模型列表失败';
    res.status(500).json({ error: message });
  }
});

app.post('/api/proxy/test-image', async (req: Request, res: Response) => {
  const startedAt = Date.now();
  try {
    const {
      endpointUrl,
      apiKey = '',
      authHeaderMode = 'bearer',
      payloadFormat = 'novelai',
    } = req.body ?? {};

    if (typeof endpointUrl !== 'string' || !endpointUrl.trim()) {
      res.status(400).json({ ok: false, error: '请先填写生图接入点 URL' });
      return;
    }

    const rawUrl = endpointUrl.trim();
    const useLatentProbe = isLatentHost(rawUrl) || payloadFormat === 'latent';

    if (useLatentProbe) {
      let origin = '';
      try {
        origin = normalizeLatentOrigin(rawUrl);
      } catch {
        res.status(200).json({ ok: false, latencyMs: Date.now() - startedAt, error: '接口地址格式无效' });
        return;
      }

      const authHeaders = createAuthHeaders(String(apiKey || ''), 'bearer', true);
      const statusParts: string[] = [];
      let workerOnline: number | null = null;

      try {
        const statusRes = await safeFetch(`${origin}/api/generate/status`, { method: 'GET' }, 10000);
        if (statusRes.ok) {
          const statusBuf = await readBufferWithLimit(statusRes);
          const statusJson = JSON.parse(statusBuf.toString('utf8')) as Record<string, unknown>;
          const workers =
            typeof statusJson.workers === 'number'
              ? statusJson.workers
              : typeof statusJson.onlineWorkers === 'number'
                ? statusJson.onlineWorkers
                : typeof statusJson.activeWorkers === 'number'
                  ? statusJson.activeWorkers
                  : null;
          const queued =
            typeof statusJson.queued === 'number'
              ? statusJson.queued
              : typeof statusJson.queueLength === 'number'
                ? statusJson.queueLength
                : typeof statusJson.pending === 'number'
                  ? statusJson.pending
                  : null;
          workerOnline = workers;
          if (workers !== null) statusParts.push(`在线节点 ${workers}`);
          if (queued !== null) statusParts.push(`当前排队 ${queued}`);
        }
      } catch {
        // Non-fatal: still test API key below
      }

      if (!authHeaders['Authorization']) {
        const suffix = statusParts.length > 0 ? `（${statusParts.join(' · ')}）` : '';
        res.json({
          ok: false,
          status: 401,
          probeMethod: 'GET',
          latencyMs: Date.now() - startedAt,
          hint: `地址可达${suffix}，但尚未填写 Latent API 密钥（lat_sk_...）`,
        });
        return;
      }

      try {
        const authRes = await safeFetch(
          `${origin}/api/v1/artworks?mine=1&limit=1`,
          { method: 'GET', headers: authHeaders },
          12000
        );
        const latencyMs = Date.now() - startedAt;
        if (authRes.status === 401 || authRes.status === 403) {
          res.json({
            ok: false,
            status: authRes.status,
            probeMethod: 'GET',
            latencyMs,
            hint: 'API 密钥无效或已撤销（请在 Latent 密钥页面重新创建 lat_sk_...）',
          });
          return;
        }
        if (!authRes.ok) {
          const errBuf = await readBufferWithLimit(authRes);
          res.json({
            ok: false,
            status: authRes.status,
            probeMethod: 'GET',
            latencyMs,
            hint: formatUpstreamError(authRes.status, errBuf, authRes.headers.get('retry-after'), 'latent'),
          });
          return;
        }

        const extra = statusParts.length > 0 ? ` · ${statusParts.join(' · ')}` : '';
        const noWorkerWarn = workerOnline === 0 ? '（注意：当前无在线工作节点，提交后会排队等待）' : '';
        res.json({
          ok: true,
          status: authRes.status,
          probeMethod: 'GET',
          latencyMs,
          hint: `Bearer 密钥验证通过${extra}${noWorkerWarn}`,
        });
        return;
      } catch (err) {
        const msg = err instanceof Error ? err.message : '连接失败';
        res.status(200).json({
          ok: false,
          latencyMs: Date.now() - startedAt,
          error: msg,
        });
        return;
      }
    }

    const probeUrl =
      payloadFormat === 'novelai' ? normalizeNovelAiImageUrl(rawUrl) : rawUrl.replace(/\/+$/, '');
    const headers = createAuthHeaders(
      String(apiKey || ''),
      String(authHeaderMode || 'bearer'),
      String(apiKey || '').trim().startsWith('lat_sk_')
    );
    // Send a lightweight OPTIONS probe first so we do not spend image credits.
    let upstream: globalThis.Response;
    let probeMethod = 'OPTIONS';
    try {
      upstream = await safeFetch(probeUrl, { method: 'OPTIONS', headers }, 12000);
      if (upstream.status === 405 || upstream.status === 501) {
        probeMethod = 'HEAD';
        upstream = await safeFetch(probeUrl, { method: 'HEAD', headers }, 12000);
      }
    } catch (firstErr) {
      // Surface redirect loop or network failure directly
      const msg = firstErr instanceof Error ? firstErr.message : '连接失败';
      res.status(200).json({
        ok: false,
        latencyMs: Date.now() - startedAt,
        error: msg,
      });
      return;
    }

    const latencyMs = Date.now() - startedAt;
    const status = upstream.status;

    let hint = '';
    if (status === 401 || status === 403) {
      hint = '地址可达，但鉴权被拒（请检查 API Key 或鉴权头格式）';
    } else if (status === 404) {
      hint = '地址可达，但返回 404（请检查路径是否完整，例如 /ai/generate-image）';
    } else if (status === 405) {
      hint = '地址可达（接口仅接受 POST 生图请求，属正常现象）';
    } else if (status >= 200 && status < 300) {
      hint = '接口连通正常';
    } else if (status >= 300 && status < 400) {
      hint = `接口返回了重定向 (${status})，请检查 URL 末尾斜杠或路径`;
    } else {
      hint = `地址可达，返回 HTTP ${status}`;
    }

    res.json({
      ok: status !== 401 && status !== 403 && status !== 404 && !(status >= 500),
      status,
      probeMethod,
      latencyMs,
      hint,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : '连接测试失败';
    res.status(200).json({
      ok: false,
      latencyMs: Date.now() - startedAt,
      error: message,
    });
  }
});

app.post('/api/proxy/image', async (req: Request, res: Response) => {
  try {
    const {
      endpointUrl,
      apiKey = '',
      authHeaderMode = 'bearer',
      payloadFormat = 'novelai',
      prompt,
      negativePrompt = '',
      model = 'nai-diffusion-4-5-full',
      width = 832,
      height = 1216,
      steps = 28,
      scale = 5.5,
      sampler = 'k_euler_ancestral',
      seed,
      noiseSchedule = 'karras',
      customExtraFields,
    } = req.body ?? {};

    if (typeof endpointUrl !== 'string' || !endpointUrl.trim()) {
      res.status(400).json({ error: '请先配置生图接入点 URL' });
      return;
    }
    if (typeof prompt !== 'string' || !prompt.trim()) {
      res.status(400).json({ error: '正面提示词不能为空' });
      return;
    }

    const safeWidth = Math.min(Math.max(256, Math.round(Number(width) || 832)), 2048);
    const safeHeight = Math.min(Math.max(256, Math.round(Number(height) || 1216)), 2048);
    const safeSteps = Math.min(Math.max(1, Math.round(Number(steps) || 28)), 50);
    const safeScale = Math.min(Math.max(0, Number(scale) || 5.5), 20);
    const finalSeed =
      typeof seed === 'number' && Number.isFinite(seed) && seed >= 0
        ? Math.floor(seed)
        : Math.floor(Math.random() * 4294967295);

    // Native Latent async queue mode: POST /api/generate -> poll -> GET /api/media/{id}
    if (payloadFormat === 'latent') {
      const result = await runLatentAsyncGeneration({
        endpointUrl: endpointUrl.trim(),
        apiKey: String(apiKey || ''),
        prompt,
        negativePrompt: String(negativePrompt || ''),
        width: safeWidth,
        height: safeHeight,
        steps: safeSteps,
        seed: typeof seed === 'number' && Number.isFinite(seed) && seed >= 0 ? Math.floor(seed) : undefined,
      });
      res.json({
        imageDataUrl: result.dataUrl,
        mime: result.mime,
        seed: result.seed,
        jobId: result.jobId,
        artworkId: result.artworkId,
      });
      return;
    }

    const isLatentTarget = isLatentHost(endpointUrl);
    const targetUrl =
      payloadFormat === 'novelai' ? normalizeNovelAiImageUrl(endpointUrl) : endpointUrl.trim();
    const forceBearer = isLatentTarget || String(apiKey || '').trim().startsWith('lat_sk_');

    let requestBody: Record<string, unknown>;

    if (payloadFormat === 'simple') {
      requestBody = {
        prompt: prompt.trim(),
        negative_prompt: String(negativePrompt || ''),
        model: String(model),
        width: safeWidth,
        height: safeHeight,
        steps: safeSteps,
        scale: safeScale,
        sampler: String(sampler),
        seed: finalSeed,
      };
    } else if (payloadFormat === 'openai-images') {
      requestBody = {
        model: String(model),
        prompt: prompt.trim(),
        size: `${safeWidth}x${safeHeight}`,
        response_format: 'b64_json',
      };
    } else {
      // Standard NovelAI / v4 / v4.5 / Latent NovelAI-compatible payload
      const isV4Plus = String(model).includes('nai-diffusion-4') || String(model).includes('nai-diffusion-5');
      const effectiveSteps = isLatentTarget ? clampLatentSteps(safeSteps) : safeSteps;
      const parameters: Record<string, unknown> = {
        params_version: isV4Plus ? 3 : 1,
        width: safeWidth,
        height: safeHeight,
        scale: safeScale,
        sampler: String(sampler),
        steps: effectiveSteps,
        n_samples: 1,
        ucPreset: 0,
        qualityToggle: false,
        sm: false,
        sm_dyn: false,
        dynamic_thresholding: false,
        controlnet_strength: 1,
        legacy: false,
        add_original_image: true,
        cfg_rescale: 0,
        noise_schedule: String(noiseSchedule || 'karras'),
        seed: finalSeed,
        negative_prompt: String(negativePrompt || ''),
      };

      if (isV4Plus) {
        parameters.v4_prompt = {
          caption: {
            base_caption: prompt.trim(),
            char_captions: [],
          },
          use_coords: false,
          use_order: true,
        };
        parameters.v4_negative_prompt = {
          caption: {
            base_caption: String(negativePrompt || ''),
            char_captions: [],
          },
          legacy_uc: false,
        };
      }

      requestBody = {
        input: prompt.trim(),
        model: String(model),
        action: 'generate',
        parameters,
      };
    }

    if (customExtraFields && typeof customExtraFields === 'object' && !Array.isArray(customExtraFields)) {
      for (const [k, v] of Object.entries(customExtraFields)) {
        if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
        requestBody[k] = v;
      }
    }

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/x-zip-compressed, application/zip, image/png, image/webp, application/json, */*',
      ...createAuthHeaders(String(apiKey || ''), String(authHeaderMode || 'bearer'), forceBearer),
    };

    const upstream = await safeFetch(
      targetUrl,
      {
        method: 'POST',
        headers,
        body: JSON.stringify(requestBody),
      },
      isLatentTarget ? 150000 : 90000
    );

    const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
    const buf = await readBufferWithLimit(upstream);

    if (!upstream.ok) {
      res.status(upstream.status).json({
        error: formatUpstreamError(
          upstream.status,
          buf,
          upstream.headers.get('retry-after'),
          isLatentTarget ? 'latent' : 'novelai'
        ),
      });
      return;
    }

    const extracted = await extractImageFromResponse(buf, contentType);
    res.json({
      imageDataUrl: extracted.dataUrl,
      mime: extracted.mime,
      seed: extracted.extractedSeed ?? finalSeed,
    });
  } catch (err) {
    const errWithStatus = err as Error & { statusCode?: number };
    const message = err instanceof Error ? err.message : '生图请求失败';
    const isAbort = err instanceof Error && err.name === 'AbortError';
    const statusCode = isAbort
      ? 504
      : typeof errWithStatus.statusCode === 'number'
        ? errWithStatus.statusCode
        : 500;
    res.status(statusCode).json({ error: isAbort ? '生图接口请求超时（150秒）' : message });
  }
});

// Mount Vite in dev or serve dist in prod
async function start() {
  const isProd = process.env.NODE_ENV === 'production' || fs.existsSync(path.resolve(__dirname, 'dist', 'index.html')) && process.env.VITE_DEV !== 'true' && process.argv.includes('--prod');

  if (!isProd) {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.use((_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://localhost:${PORT}`);
  });
}

start().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
