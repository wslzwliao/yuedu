import { execFile, spawn, type ChildProcess } from 'child_process';
import crypto from 'crypto';
import dotenv from 'dotenv';
import express from 'express';
import type { Request, Response } from 'express';
import fs from 'fs';
import JSZip from 'jszip';
import dns from 'dns/promises';
import net from 'net';
import os from 'os';
import path from 'path';
import { extractProviderResponse } from './src/lib/requestPipeline.ts';
import { validateNativeCharacterSlotCompatibility } from './src/lib/imageEndpointCompatibility.ts';
import { buildProviderRequest, type ProviderProtocol } from './src/lib/providerProtocols.ts';
import { prepareReaderRequest, finalizeReaderResponse, registerReaderRequestHook, prepareProviderRequestBody } from './src/lib/readerRequestAdapter.ts';
import { buildTwinTailStoryboardTool, extractTwinTailStoryboardToolOutput, extractTwinTailToolResponse, isTwinTailBaiBaiImageRequest, prepareTwinTailToolTransportMessages, twinTailIllustrationRequestHook } from './src/lib/twintailIllustrationAdapter.ts';
import { fileURLToPath } from 'url';

dotenv.config();

// Register the optional TwinTail-compatible illustration preset bridge.
registerReaderRequestHook(twinTailIllustrationRequestHook);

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

const responseTimeouts = new WeakMap<globalThis.Response, () => void>();

function clearResponseTimeout(res: globalThis.Response | null | undefined) {
  if (!res) return;
  const cleanup = responseTimeouts.get(res);
  if (cleanup) {
    cleanup();
    responseTimeouts.delete(res);
  }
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
    const clearTimer = () => clearTimeout(timer);
    let res: globalThis.Response;
    try {
      res = await fetch(normalized, {
        ...currentInit,
        redirect: 'manual',
        signal: controller.signal,
      });
    } catch (err) {
      clearTimer();
      throw err;
    }

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) {
        clearTimer();
        console.log(`[proxy] <- ${res.status} redirect without location`);
        return res;
      }
      clearTimer();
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
    // Keep timeout active until caller reads the full response body or clears it.
    responseTimeouts.set(res, clearTimer);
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
  try {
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
  } finally {
    clearResponseTimeout(res);
  }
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
    clearResponseTimeout(mediaRes);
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

type ServerApiLogOutcome = 'pending' | 'success' | 'refusal' | 'empty' | 'error' | 'timeout';
type ServerApiLogCategory = 'openai' | 'image' | 'plugin';
type ServerApiLogAction =
  | 'chat'
  | 'models'
  | 'generate'
  | 'test'
  | 'lifecycle'
  | 'prepare'
  | 'diagnostic';

interface ServerApiLogEntry {
  id: string;
  time: number;
  category: ServerApiLogCategory;
  action: ServerApiLogAction;
  method: string;
  target: string;
  status: number;
  durationMs: number;
  ok: boolean;
  outcome: ServerApiLogOutcome;
  source?: string;
  finishReason?: string;
  model?: string;
  summary: string;
  detail?: string;
  preview?: string;
}

const MAX_API_LOGS = 500;
const MAX_LOG_SUMMARY_CHARS = 2000;
const MAX_LOG_DETAIL_CHARS = 16000;
const MAX_LOG_PREVIEW_CHARS = 24000;
const apiLogs: ServerApiLogEntry[] = [];

function redactSecrets(text: string): string {
  return text
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, '$1***')
    .replace(/\b(sk-[A-Za-z0-9_-]{8,})/g, 'sk-***')
    .replace(/\b(lat_sk_[A-Za-z0-9_-]{8,})/g, 'lat_sk_***')
    .replace(/\b(AIza[0-9A-Za-z_-]{20,})/g, 'AIza***')
    .replace(/("?(?:api[_-]?key|authorization|x-api-key)"?\s*[:=]\s*["']?)[^"',\s}\]]{8,}/gi, '$1***');
}

const SERVER_REFUSAL_PATTERNS: RegExp[] = [
  /我无法(根据|按照|基于|为您|为你|处理|生成|提供|完成)/,
  /无法为您生成|无法为你生成|无法生成绘图提示词|无法生成.*提示词/,
  /(抱歉|对不起|很遗憾)[，,\s]*(我)?无法/,
  /不支持生成(包含)?(露骨|色情|成人|性行为|裸露)/,
  /\b(i cannot|i can't|i am unable to|i'm unable to)\b.{0,80}\b(generate|create|provide|assist|fulfill|comply|process|write)\b/i,
  /\b(i'm sorry|i apologize)\b.{0,80}\b(cannot|can't|unable to)\b/i,
  /\b(cannot fulfill this request|violates? (my|our) (content|safety) polic)/i,
];

function sanitizeLogSource(req: Request, fallback = ''): string | undefined {
  const raw = req.headers['x-log-source'];
  let value = Array.isArray(raw) ? raw[0] : typeof raw === 'string' ? raw : fallback;
  try {
    value = decodeURIComponent(value);
  } catch {
    // Keep raw value if not valid percent-encoding
  }
  const text = value
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, 48);
  return text || undefined;
}

function classifyOpenAiText(
  content: string,
  finishReason: string,
  refusalField: unknown
): { outcome: ServerApiLogOutcome; reason?: string } {
  if (typeof refusalField === 'string' && refusalField.trim()) {
    return {
      outcome: 'refusal',
      reason: `破限失败/模型拒答：${refusalField.trim().slice(0, 120)}`,
    };
  }
  if (finishReason === 'content_filter') {
    return {
      outcome: 'refusal',
      reason: '破限失败/触发内容过滤（finish_reason: content_filter）',
    };
  }
  const trimmed = content.trim();
  if (!trimmed) {
    return {
      outcome: 'empty',
      reason: finishReason ? `空回（finish_reason: ${finishReason}）` : '模型返回了空内容（空回）',
    };
  }
  // Check effective body after stripping <thinking>...</thinking> blocks
  let body = trimmed.replace(/<thinking>[\s\S]*?<\/thinking>/gi, '').trim();
  const unclosedIdx = body.toLowerCase().indexOf('<thinking>');
  if (unclosedIdx !== -1) {
    body = body.slice(0, unclosedIdx).trim();
  }
  const cleanedBody = body.replace(/```(?:json)?|```/gi, '').replace(/^\s*\{\s*\}\s*$/, '').trim();
  if (!cleanedBody) {
    return {
      outcome: 'empty',
      reason:
        finishReason === 'length'
          ? '空回：思考过程截断，未输出有效正文/JSON（finish_reason: length）'
          : '空回：仅返回思考标签或空对象，无有效提示词',
    };
  }
  for (const re of SERVER_REFUSAL_PATTERNS) {
    if (re.test(cleanedBody)) {
      return {
        outcome: 'refusal',
        reason: '破限失败/模型拒答：返回了拒绝语而非绘图提示词',
      };
    }
  }
  const reasoningHeadings = cleanedBody.match(
    /\*\*[A-Z][^*]{4,80}\*\*\s+(I am|I'm|I will|I need|Let me|Now I)/g
  );
  if (reasoningHeadings && reasoningHeadings.length >= 2) {
    return {
      outcome: 'refusal',
      reason: '模型输出了英文思考过程而非有效提示词',
    };
  }
  return { outcome: 'success' };
}

function safeTargetUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl.trim());
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return rawUrl.trim().split('?')[0].slice(0, 140) || '(未填写地址)';
  }
}

function trimApiLogs() {
  if (apiLogs.length > MAX_API_LOGS) {
    apiLogs.length = MAX_API_LOGS;
  }
}

function recordApiLog(
  entry: Omit<ServerApiLogEntry, 'id' | 'time' | 'outcome'> & { outcome?: ServerApiLogOutcome }
): ServerApiLogEntry {
  const created: ServerApiLogEntry = {
    ...entry,
    id: `log-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    time: Date.now(),
    outcome: entry.outcome ?? (entry.ok ? 'success' : 'error'),
    summary: redactSecrets(entry.summary).slice(0, MAX_LOG_SUMMARY_CHARS),
    detail: entry.detail ? redactSecrets(entry.detail).slice(0, MAX_LOG_DETAIL_CHARS) : undefined,
    preview: entry.preview ? redactSecrets(entry.preview).slice(0, MAX_LOG_PREVIEW_CHARS) : undefined,
  };
  apiLogs.unshift(created);
  trimApiLogs();
  return created;
}

function startPendingApiLog(entry: {
  category: ServerApiLogCategory;
  action: ServerApiLogAction;
  method: string;
  target: string;
  source?: string;
  model?: string;
  summary: string;
  detail?: string;
}): ServerApiLogEntry {
  return recordApiLog({
    ...entry,
    status: 0,
    durationMs: 0,
    ok: false,
    outcome: 'pending',
  });
}

function finishApiLog(
  logRef: ServerApiLogEntry | null,
  patch: Partial<Omit<ServerApiLogEntry, 'id' | 'time'>>
) {
  if (!logRef) return;
  if (typeof patch.target === 'string') logRef.target = patch.target;
  if (typeof patch.status === 'number') logRef.status = patch.status;
  if (typeof patch.durationMs === 'number') logRef.durationMs = patch.durationMs;
  if (typeof patch.ok === 'boolean') logRef.ok = patch.ok;
  if (patch.outcome) logRef.outcome = patch.outcome;
  if (typeof patch.finishReason === 'string') logRef.finishReason = patch.finishReason;
  if (typeof patch.model === 'string') logRef.model = patch.model;
  if (typeof patch.source === 'string') logRef.source = patch.source;
  if (typeof patch.summary === 'string') logRef.summary = redactSecrets(patch.summary).slice(0, MAX_LOG_SUMMARY_CHARS);
  if (typeof patch.detail === 'string') logRef.detail = redactSecrets(patch.detail).slice(0, MAX_LOG_DETAIL_CHARS);
  if (typeof patch.preview === 'string') logRef.preview = redactSecrets(patch.preview).slice(0, MAX_LOG_PREVIEW_CHARS);
}

const app = express();
app.use(express.json({ limit: '15mb' }));

const LOGS_API_TOKEN = (process.env.LOGS_API_TOKEN || '').trim();
const LOGS_INCLUDE_PREVIEW = process.env.LOGS_INCLUDE_PREVIEW === 'true';

function isLogsAuthorized(req: Request): boolean {
  if (!LOGS_API_TOKEN) return true;
  const auth = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
  const a = Buffer.from(auth);
  const b = Buffer.from(LOGS_API_TOKEN);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

app.get('/api/proxy/logs', (req: Request, res: Response) => {
  if (!isLogsAuthorized(req)) {
    res.status(401).json({ error: '未授权访问日志接口' });
    return;
  }
  const category = typeof req.query.category === 'string' ? req.query.category : 'all';
  const outcome = typeof req.query.outcome === 'string' ? req.query.outcome : 'all';
  const now = Date.now();
  const secFetchSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
  const includePreview =
    LOGS_INCLUDE_PREVIEW ||
    ALLOW_LOCAL_PROXY ||
    isLoopbackRequest(req) ||
    secFetchSite === 'same-origin' ||
    hasSameOrigin(req) ||
    Boolean(LOGS_API_TOKEN && isLogsAuthorized(req));
  const baseLogs =
    category === 'openai' || category === 'image' || category === 'plugin'
      ? apiLogs.filter((entry) => entry.category === category)
      : apiLogs;

  const counts = {
    all: baseLogs.length,
    pending: 0,
    success: 0,
    refusal: 0,
    empty: 0,
    error: 0,
    timeout: 0,
  };
  for (const item of baseLogs) {
    counts[item.outcome] += 1;
  }

  const validOutcomes = new Set(['pending', 'success', 'refusal', 'empty', 'error', 'timeout']);
  const filtered = validOutcomes.has(outcome)
    ? baseLogs.filter((entry) => entry.outcome === outcome)
    : baseLogs;

  const enriched = filtered.map((entry) => {
    const durationMs = entry.outcome === 'pending' ? Math.max(0, now - entry.time) : entry.durationMs;
    if (includePreview) {
      return entry.outcome === 'pending' ? { ...entry, durationMs } : entry;
    }
    const { preview: _preview, ...safeEntry } = entry;
    return { ...safeEntry, durationMs };
  });
  res.json({ logs: enriched, counts });
});

app.post('/api/proxy/logs/client', (req: Request, res: Response) => {
  if (!hasSameOrigin(req)) {
    res.status(403).json({ error: '请求来源校验未通过' });
    return;
  }
  if (!isLogsAuthorized(req)) {
    res.status(401).json({ error: '未授权写入日志接口' });
    return;
  }
  const body = req.body ?? {};
  const category: ServerApiLogCategory =
    body.category === 'image' || body.category === 'plugin' ? body.category : 'openai';
  const validActions = new Set<ServerApiLogAction>([
    'chat',
    'models',
    'generate',
    'test',
    'lifecycle',
    'prepare',
    'diagnostic',
  ]);
  const action: ServerApiLogAction = validActions.has(body.action)
    ? body.action
    : category === 'plugin'
      ? 'diagnostic'
      : 'chat';
  const validOutcomes = new Set<ServerApiLogOutcome>([
    'pending',
    'success',
    'refusal',
    'empty',
    'error',
    'timeout',
  ]);
  const outcome: ServerApiLogOutcome = validOutcomes.has(body.outcome) ? body.outcome : 'error';
  const summary =
    typeof body.summary === 'string' && body.summary.trim()
      ? body.summary.trim()
      : '客户端记录了未分类事件';
  const rawTarget = typeof body.target === 'string' ? body.target.trim() : '';
  const target = !rawTarget
    ? '(客户端本地)'
    : /^https?:\/\//i.test(rawTarget)
      ? safeTargetUrl(rawTarget)
      : rawTarget.slice(0, 200);
  const created = recordApiLog({
    category,
    action,
    method: typeof body.method === 'string' ? body.method.slice(0, 12) : 'CLIENT',
    target,
    status: Number.isFinite(Number(body.status)) ? Number(body.status) : 0,
    durationMs: Number.isFinite(Number(body.durationMs)) ? Math.max(0, Math.round(Number(body.durationMs))) : 0,
    ok: outcome === 'success',
    outcome,
    source: typeof body.source === 'string' ? body.source.trim().slice(0, 48) : '客户端',
    model: typeof body.model === 'string' ? body.model.trim().slice(0, 160) : undefined,
    finishReason: typeof body.finishReason === 'string' ? body.finishReason.trim().slice(0, 80) : undefined,
    summary,
    detail: typeof body.detail === 'string' ? body.detail.trim() : undefined,
    preview: typeof body.preview === 'string' ? body.preview.trim() : undefined,
  });
  res.json({ ok: true, id: created.id });
});

app.delete('/api/proxy/logs', (req: Request, res: Response) => {
  if (!hasSameOrigin(req)) {
    res.status(403).json({ error: '请求来源校验未通过' });
    return;
  }
  if (!isLogsAuthorized(req)) {
    res.status(401).json({ error: '未授权清空日志接口' });
    return;
  }
  const category = typeof req.query.category === 'string' ? req.query.category : 'all';
  const outcome = typeof req.query.outcome === 'string' ? req.query.outcome : 'all';
  const validOutcomes = new Set(['pending', 'success', 'refusal', 'empty', 'error', 'timeout']);
  if (category === 'all' && outcome === 'all') {
    apiLogs.length = 0;
  } else {
    for (let i = apiLogs.length - 1; i >= 0; i -= 1) {
      const item = apiLogs[i];
      const matchCat = category === 'all' || item.category === category;
      const matchOut = !validOutcomes.has(outcome) || item.outcome === outcome;
      if (matchCat && matchOut) apiLogs.splice(i, 1);
    }
  }
  res.json({ ok: true });
});

app.post('/api/proxy/openai', async (req: Request, res: Response) => {
  const startedAt = Date.now();
  const logSource = sanitizeLogSource(req, 'AI模型调用');
  let logTarget = '(未填写地址)';
  let logModel = '';
  let pendingLog: ServerApiLogEntry | null = null;
  try {
    const {
      baseUrl,
      apiKey = '',
      protocol = 'openai',
      model,
      messages,
      temperature = 0.7,
      maxTokens = 1200,
      reasoningEffort = '',
      jsonMode = false,
      twinTailToolTransportEnabled = false,
      twinTailStoryboardRequest = false,
      twinTailPreparedBody,
      twinTailRequestId: rawTwinTailRequestId = '',
    } = req.body ?? {};
    const twinTailRequestId = typeof rawTwinTailRequestId === 'string'
      ? rawTwinTailRequestId.trim().slice(0, 80)
      : '';

    if (typeof baseUrl !== 'string' || !baseUrl.trim()) {
      recordApiLog({
        category: 'openai',
        action: 'chat',
        method: 'POST',
        target: logTarget,
        status: 400,
        durationMs: Date.now() - startedAt,
        ok: false,
        outcome: 'error',
        source: logSource,
        summary: '参数校验失败：请先填写 AI 接口 Base URL',
      });
      res.status(400).json({ error: '请先填写 AI 接口 Base URL' });
      return;
    }
    if (typeof model !== 'string' || !model.trim()) {
      recordApiLog({
        category: 'openai',
        action: 'chat',
        method: 'POST',
        target: safeTargetUrl(baseUrl),
        status: 400,
        durationMs: Date.now() - startedAt,
        ok: false,
        outcome: 'error',
        source: logSource,
        summary: '参数校验失败：请先填写模型名称',
      });
      res.status(400).json({ error: '请先填写模型名称' });
      return;
    }
    if (!Array.isArray(messages) || messages.length === 0) {
      recordApiLog({
        category: 'openai',
        action: 'chat',
        method: 'POST',
        target: safeTargetUrl(baseUrl),
        status: 400,
        durationMs: Date.now() - startedAt,
        ok: false,
        outcome: 'error',
        source: logSource,
        model: model.trim(),
        summary: '参数校验失败：消息列表不能为空',
      });
      res.status(400).json({ error: '消息列表不能为空' });
      return;
    }

    const providerProtocol: ProviderProtocol = ['openai', 'responses', 'gemini', 'anthropic'].includes(String(protocol))
      ? protocol as ProviderProtocol
      : 'openai';
    let endpoint = baseUrl.trim();
    logTarget = safeTargetUrl(endpoint);
    logModel = model.trim();

    const ALLOWED_ROLES = new Set(['system', 'developer', 'user', 'assistant', 'tool', 'function']);

    const sanitizeMessageContent = (raw: unknown): string | Array<Record<string, unknown>> | null => {
      if (typeof raw === 'string') return raw;
      if (Array.isArray(raw)) {
        const parts: Array<Record<string, unknown>> = [];
        for (const item of raw) {
          if (!item || typeof item !== 'object') continue;
          const part = item as Record<string, unknown>;
          if (part.type === 'text' && typeof part.text === 'string') {
            parts.push({ type: 'text', text: part.text });
          } else if (part.type === 'image_url' && part.image_url && typeof part.image_url === 'object') {
            const img = part.image_url as Record<string, unknown>;
            const url = typeof img.url === 'string' ? img.url.trim() : '';
            if (url.startsWith('https://') || url.startsWith('http://') || url.startsWith('data:image/')) {
              parts.push({
                type: 'image_url',
                image_url: {
                  url,
                  ...(typeof img.detail === 'string' ? { detail: img.detail } : {}),
                },
              });
            }
          } else if (typeof part.type === 'string' && typeof part.text === 'string') {
            parts.push({ type: part.type, text: part.text });
          }
        }
        return parts.length > 0 ? parts : null;
      }
      return null;
    };

    const safeMessages = messages
      .map((m): Record<string, unknown> | null => {
        if (!m || typeof m !== 'object' || typeof m.role !== 'string') return null;
        const normalizedRole = m.role.toLowerCase();
        const role = ALLOWED_ROLES.has(normalizedRole) ? normalizedRole : 'user';
        const content = sanitizeMessageContent(m.content);
        const hasAssistantCall = role === 'assistant' &&
          (Array.isArray((m as { tool_calls?: unknown }).tool_calls) ||
           Boolean((m as { function_call?: unknown }).function_call));
        if (content === null && !hasAssistantCall) return null;
        const out: Record<string, unknown> = { role, content: content ?? '' };
        if (typeof (m as { name?: unknown }).name === 'string' && (m as { name: string }).name.trim()) {
          out.name = (m as { name: string }).name.trim().slice(0, 64);
        }
        if (
          (role === 'tool' || role === 'function') &&
          typeof (m as { tool_call_id?: unknown }).tool_call_id === 'string' &&
          (m as { tool_call_id: string }).tool_call_id.trim()
        ) {
          out.tool_call_id = (m as { tool_call_id: string }).tool_call_id.trim().slice(0, 128);
        }
        // Preserve assistant tool/function calls instead of silently dropping them.
        if (role === 'assistant' && Array.isArray((m as { tool_calls?: unknown }).tool_calls)) {
          const calls = ((m as { tool_calls: unknown[] }).tool_calls).slice(0, 32).flatMap((rawCall) => {
            if (!rawCall || typeof rawCall !== 'object') return [];
            const call = rawCall as Record<string, unknown>;
            const fn = call.function as Record<string, unknown> | undefined;
            if (typeof call.id !== 'string' || !fn || typeof fn.name !== 'string' || typeof fn.arguments !== 'string') return [];
            return [{
              id: call.id.slice(0, 128),
              type: 'function',
              function: { name: fn.name.slice(0, 128), arguments: fn.arguments.slice(0, 200000) },
            }];
          });
          if (calls.length) out.tool_calls = calls;
        }
        if (role === 'assistant' && (m as { function_call?: unknown }).function_call &&
            typeof (m as { function_call: unknown }).function_call === 'object') {
          const fn = (m as { function_call: Record<string, unknown> }).function_call;
          if (typeof fn.name === 'string' && typeof fn.arguments === 'string') {
            out.function_call = { name: fn.name.slice(0, 128), arguments: fn.arguments.slice(0, 200000) };
          }
        }
        return out;
      })
      .filter((m): m is Record<string, unknown> => m !== null);

    if (safeMessages.length === 0) {
      res.status(400).json({ error: '没有有效的对话消息' });
      return;
    }

    const preparedRequest = prepareReaderRequest(safeMessages, {
      protocol: providerProtocol,
      model: logModel,
      attempt: 0,
    });
    let requestMessages = preparedRequest.messages;
    const isTwinTailStoryboardRequest = twinTailStoryboardRequest === true ||
      (preparedRequest.taskKind === 'illustration-prompt' &&
        isTwinTailBaiBaiImageRequest(requestMessages as unknown as Parameters<typeof isTwinTailBaiBaiImageRequest>[0], logModel));
    const useTwinTailToolTransport = twinTailToolTransportEnabled === true && isTwinTailStoryboardRequest;
    const twinTailTools = useTwinTailToolTransport ? [buildTwinTailStoryboardTool()] : undefined;
    if (useTwinTailToolTransport) {
      requestMessages = prepareTwinTailToolTransportMessages(requestMessages as unknown as import('./src/lib/requestPipeline.ts').PipelineMessage[]) as unknown as Record<string, unknown>[];
    }

    const baseMaxTokens = Number.isFinite(Number(maxTokens))
      ? Math.min(Math.max(64, Number(maxTokens)), 8192)
      : 1600;
    const reqTemperature = Number.isFinite(Number(temperature)) ? Number(temperature) : 0.7;

    const extractMessageText = (msg?: {
      content?: unknown;
      reasoning_content?: unknown;
      reasoning?: unknown;
      refusal?: unknown;
    }): string => {
      if (!msg) return '';
      if (typeof msg.content === 'string' && msg.content.trim()) {
        return msg.content.trim();
      }
      if (Array.isArray(msg.content)) {
        const joined = msg.content
          .map((part: unknown) => {
            if (typeof part === 'string') return part;
            if (part && typeof part === 'object') {
              const p = part as { text?: unknown; content?: unknown };
              if (typeof p.text === 'string') return p.text;
              if (typeof p.content === 'string') return p.content;
            }
            return '';
          })
          .join('')
          .trim();
        if (joined) return joined;
      }
      if (typeof msg.reasoning_content === 'string' && msg.reasoning_content.trim()) {
        return msg.reasoning_content.trim();
      }
      if (typeof msg.reasoning === 'string' && msg.reasoning.trim()) {
        return msg.reasoning.trim();
      }
      return '';
    };

    const allowedEfforts = new Set(['minimal', 'low', 'medium', 'high']);
    const normalizedEffort =
      typeof reasoningEffort === 'string' && allowedEfforts.has(reasoningEffort.trim().toLowerCase())
        ? reasoningEffort.trim().toLowerCase()
        : '';
    const extraParamNote = [
      normalizedEffort ? ` · 思考: ${normalizedEffort}` : '',
      jsonMode === true ? ' · JSON模式' : '',
    ].join('');

    pendingLog = startPendingApiLog({
      category: 'openai',
      action: 'chat',
      method: 'POST',
      target: logTarget,
      source: logSource,
      model: logModel,
      summary: `正在请求模型接口（${safeMessages.length} 条消息）...`,
      detail: `消息数: ${safeMessages.length} · maxTokens: ${baseMaxTokens} · 温度: ${reqTemperature}${extraParamNote}${twinTailRequestId ? ` · TwinTail requestId: ${twinTailRequestId}` : ''}`,
    });

    const MAX_EMPTY_RETRIES = 2;
    let finalStatus = 200;
    let finalContent = '';
    let finalUsage: Record<string, unknown> | undefined;
    let lastFinishReason = '';
    let lastRefusal: unknown = undefined;
    let lastToolCalls: unknown[] = [];
    let lastAttempts = 0;
    let usedTwinTailPreparedSubmitTool = false;

    for (let attempt = 0; attempt <= MAX_EMPTY_RETRIES; attempt += 1) {
      lastAttempts = attempt + 1;
      if (attempt > 0) {
        const attemptPreparation = prepareReaderRequest(safeMessages, {
          protocol: providerProtocol,
          model: logModel,
          attempt,
        });
        requestMessages = attemptPreparation.messages;
        if (useTwinTailToolTransport) {
          requestMessages = prepareTwinTailToolTransportMessages(requestMessages as unknown as import('./src/lib/requestPipeline.ts').PipelineMessage[]) as unknown as Record<string, unknown>[];
        }
      }

      const attemptMaxTokens =
        attempt === 0
          ? baseMaxTokens
          : Math.min(8192, Math.max(baseMaxTokens + attempt * 1024, 2400));

      if (attempt > 0) {
        finishApiLog(pendingLog, {
          summary: `响应重试中（空回/截断 · 第 ${attempt + 1}/${MAX_EMPTY_RETRIES + 1} 次 · maxTokens ${attemptMaxTokens}）...`,
          durationMs: Date.now() - startedAt,
        });
      }

      const providerRequest = buildProviderRequest({
        protocol: providerProtocol,
        baseUrl,
        apiKey: String(apiKey || ''),
        model: logModel,
        messages: requestMessages as unknown as import('./src/lib/requestPipeline.ts').PipelineMessage[],
        temperature: reqTemperature,
        maxTokens: attemptMaxTokens,
        reasoningEffort: normalizedEffort,
        jsonMode: jsonMode === true && !twinTailTools,
        ...(twinTailTools ? { tools: twinTailTools, toolChoice: 'auto' } : {}),
      });
      endpoint = providerRequest.endpoint;
      logTarget = safeTargetUrl(endpoint);
      const suppliedPreparedBody = twinTailPreparedBody && typeof twinTailPreparedBody === 'object'
        && !Array.isArray(twinTailPreparedBody)
        ? twinTailPreparedBody as Record<string, unknown>
        : null;
      const outgoingProviderBody: Record<string, unknown> = suppliedPreparedBody
        ? { ...suppliedPreparedBody }
        : providerRequest.body;
      if (
        suppliedPreparedBody &&
        Array.isArray(suppliedPreparedBody.tools) &&
        suppliedPreparedBody.tools.some((rawTool) => {
          if (!rawTool || typeof rawTool !== 'object') return false;
          const tool = rawTool as Record<string, unknown>;
          const fn = tool.function as Record<string, unknown> | undefined;
          return tool.name === 'submit_story_output' || fn?.name === 'submit_story_output';
        })
      ) {
        usedTwinTailPreparedSubmitTool = true;
      }
      // If the upstream response is empty/truncated, retain TwinTail's prepared
      // instructions but raise only the protocol's token budget for this retry.
      if (suppliedPreparedBody && attempt > 0) {
        if (typeof outgoingProviderBody.max_tokens === 'number') outgoingProviderBody.max_tokens = attemptMaxTokens;
        if (typeof outgoingProviderBody.max_output_tokens === 'number') outgoingProviderBody.max_output_tokens = attemptMaxTokens;
        if (outgoingProviderBody.generationConfig && typeof outgoingProviderBody.generationConfig === 'object') {
          const generationConfig = outgoingProviderBody.generationConfig as Record<string, unknown>;
          if (typeof generationConfig.maxOutputTokens === 'number') generationConfig.maxOutputTokens = attemptMaxTokens;
        }
      }
      const hostPreparedRequest = prepareProviderRequestBody(outgoingProviderBody, {
        protocol: providerProtocol,
        model: logModel,
        targetUrl: endpoint,
        attempt,
        taskKind: preparedRequest.taskKind,
        stream: outgoingProviderBody.stream === true,
        caller: 'yuedu-reader-proxy',
      });
      const upstream = await safeFetch(
        endpoint,
        {
          method: 'POST',
          headers: providerRequest.headers,
          body: JSON.stringify(hostPreparedRequest.body),
        },
        60000
      );

      finalStatus = upstream.status;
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
        const errMsg = `AI 接口报错 (${upstream.status}): ${detail}`;
        finishApiLog(pendingLog, {
          status: upstream.status,
          durationMs: Date.now() - startedAt,
          ok: false,
          outcome: upstream.status === 504 ? 'timeout' : 'error',
          summary: errMsg,
          detail: `协议: ${providerProtocol} · 消息数: ${safeMessages.length} · 尝试: ${lastAttempts} 次 · TwinTail预设: ${isTwinTailStoryboardRequest ? '是' : '否'} · TwinTail请求体: ${suppliedPreparedBody ? '已应用' : '未应用'} · 工具传输: ${useTwinTailToolTransport ? '服务端' : usedTwinTailPreparedSubmitTool ? 'TwinTail' : '关'}${extraParamNote} · 返回: ${detail}`,
          preview: text.slice(0, MAX_LOG_PREVIEW_CHARS),
        });
        res.status(upstream.status).json({ error: errMsg });
        return;
      }

      let data: {
        choices?: Array<{
          finish_reason?: string;
          message?: {
            content?: unknown;
            reasoning_content?: unknown;
            reasoning?: unknown;
            refusal?: unknown;
            tool_calls?: unknown[];
            function_call?: unknown;
          };
        }>;
        candidates?: Array<{ finishReason?: string; content?: { parts?: unknown[] } }>;
        content?: unknown;
        stop_reason?: string;
        output?: unknown[];
        output_text?: string;
        status?: string;
        refusal?: string;
        usage?: Record<string, unknown>;
      };
      try {
        data = JSON.parse(text);
      } catch {
        if (attempt < MAX_EMPTY_RETRIES) continue;
        finishApiLog(pendingLog, {
          status: 502,
          durationMs: Date.now() - startedAt,
          ok: false,
          outcome: 'error',
          summary: 'AI 接口返回的不是有效 JSON',
          detail: `消息数: ${safeMessages.length} · 尝试: ${lastAttempts} 次${extraParamNote}`,
          preview: text.slice(0, 500),
        });
        res.status(502).json({ error: 'AI 接口返回的不是有效 JSON' });
        return;
      }

      const choice = data.choices?.[0];
      const normalizedResponse = extractProviderResponse(data);
      lastFinishReason = normalizedResponse.finishReason || (typeof choice?.finish_reason === 'string' ? choice.finish_reason : '');
      lastRefusal = normalizedResponse.refusal || choice?.message?.refusal;
      lastToolCalls = normalizedResponse.toolCalls;
      const extracted = normalizedResponse.text || extractMessageText(choice?.message);
      finalUsage = data.usage;

      if (lastToolCalls.length > 0 || choice?.message?.function_call) {
        finalContent = extracted;
        break;
      }
      if (extracted) {
        finalContent = extracted;
        // A length/max-token finish is retried with a larger budget before returning
        // a potentially incomplete chapter/prompt result.
        if (lastFinishReason === 'length' && attempt < MAX_EMPTY_RETRIES) continue;
        break;
      }
      if (typeof lastRefusal === 'string' && lastRefusal.trim()) {
        break;
      }
      if (lastFinishReason === 'content_filter') {
        break;
      }
      // Retry when upstream returned HTTP 200 with empty content (空回 / token truncation)
    }

    finalContent = finalizeReaderResponse(finalContent, {
      protocol: providerProtocol,
      model: logModel,
      taskKind: preparedRequest.taskKind,
      attempt: lastAttempts - 1,
      finishReason: lastFinishReason,
    });

    const totalTokens =
      finalUsage && typeof finalUsage.total_tokens === 'number'
        ? ` · Tokens ${finalUsage.total_tokens}`
        : '';
    const finishNote = lastFinishReason
      ? lastFinishReason === 'length'
        ? ' · finish_reason: length（可能已截断）'
        : ` · finish_reason: ${lastFinishReason}`
      : '';
    const baseDetail = `消息数: ${safeMessages.length} · 模型: ${logModel} · 尝试: ${lastAttempts} 次${totalTokens}${finishNote}${extraParamNote}${twinTailRequestId ? ` · TwinTail requestId: ${twinTailRequestId}` : ''}`;

    if (lastToolCalls.length > 0) {
      // TwinTail v5.6.31's BaiBai-Image preset may wrap the complete JSON
      // response in submit_story_output({ response: "..." }). Expose that
      // payload as content for yuedu's existing storyboard queue; never
      // unwrap tool calls for unrelated reader tasks or other plugins.
      const twinTailStoryboardOutput =
        isTwinTailStoryboardRequest
          ? extractTwinTailStoryboardToolOutput(lastToolCalls)
          : null;
      const twinTailPreparedOutput =
        !twinTailStoryboardOutput && usedTwinTailPreparedSubmitTool && !finalContent
          ? extractTwinTailToolResponse(lastToolCalls)
          : null;
      if (twinTailStoryboardOutput) {
        finalContent = twinTailStoryboardOutput;
      } else if (twinTailPreparedOutput) {
        finalContent = finalizeReaderResponse(twinTailPreparedOutput, {
          protocol: providerProtocol,
          model: logModel,
          taskKind: preparedRequest.taskKind,
          attempt: lastAttempts - 1,
          finishReason: lastFinishReason,
        });
      }
      const toolNames = lastToolCalls.map((rawCall) => {
        if (!rawCall || typeof rawCall !== 'object') return 'unknown';
        const fn = (rawCall as Record<string, unknown>).function as Record<string, unknown> | undefined;
        return typeof fn?.name === 'string' ? fn.name : 'unknown';
      });
      const unwrapMode = twinTailStoryboardOutput
        ? '已按柏宝绘分镜解包'
        : twinTailPreparedOutput
          ? '已按 TwinTail 工具返回解包'
          : finalContent
            ? '保留正文内容'
            : '未解包（工具返回为空或格式不匹配）';
      finishApiLog(pendingLog, {
        status: finalStatus,
        durationMs: Date.now() - startedAt,
        ok: Boolean(finalContent),
        outcome: finalContent ? 'success' : 'empty',
        finishReason: lastFinishReason || undefined,
        summary: `模型返回工具调用（${lastToolCalls.length} 项 · ${toolNames.join(', ')} · ${unwrapMode}）`,
        detail: `${baseDetail} · 协议: ${providerProtocol} · TwinTail预设: ${isTwinTailStoryboardRequest ? '是' : '否'} · TwinTail工具解包: ${unwrapMode}`,
        preview: (finalContent || JSON.stringify(lastToolCalls, null, 2)).slice(0, MAX_LOG_PREVIEW_CHARS),
      });
      res.json({
        content: finalContent,
        toolCalls: lastToolCalls,
        usage: finalUsage,
        endpoint,
        logOutcome: 'tool-call',
        finishReason: lastFinishReason || undefined,
      });
      return;
    }

    const classification = classifyOpenAiText(finalContent, lastFinishReason, lastRefusal);

    if (classification.outcome === 'refusal') {
      const msg = classification.reason || '破限失败/模型拒答';
      finishApiLog(pendingLog, {
        status: finalStatus,
        durationMs: Date.now() - startedAt,
        ok: false,
        outcome: 'refusal',
        finishReason: lastFinishReason || undefined,
        summary: msg,
        detail: `${baseDetail} · 协议: ${providerProtocol}`,
        preview: (typeof lastRefusal === 'string' && lastRefusal.trim() ? lastRefusal : finalContent).slice(0, MAX_LOG_PREVIEW_CHARS),
      });
      res.json({
        content: finalContent,
        usage: finalUsage,
        endpoint,
        logOutcome: 'refusal',
        finishReason: lastFinishReason || undefined,
      });
      return;
    }

    if (classification.outcome === 'empty') {
      const errMsg = classification.reason || `AI 接口连续返回空内容（空回），请稍后重试或切换模型`;
      finishApiLog(pendingLog, {
        status: finalContent ? finalStatus : 502,
        durationMs: Date.now() - startedAt,
        ok: false,
        outcome: 'empty',
        finishReason: lastFinishReason || undefined,
        summary: errMsg,
        detail: `${baseDetail} · 协议: ${providerProtocol}`,
        preview: finalContent ? finalContent.slice(0, MAX_LOG_PREVIEW_CHARS) : '(上游返回体无有效文本)',
      });
      if (!finalContent) {
        res.status(502).json({ error: errMsg });
        return;
      }
      res.json({
        content: finalContent,
        usage: finalUsage,
        endpoint,
        logOutcome: 'empty',
        finishReason: lastFinishReason || undefined,
      });
      return;
    }

    finishApiLog(pendingLog, {
      status: finalStatus,
      durationMs: Date.now() - startedAt,
      ok: true,
      outcome: 'success',
      finishReason: lastFinishReason || undefined,
      summary: `提炼成功（输出 ${finalContent.length} 字${totalTokens}${lastFinishReason === 'length' ? ' · 长度截断' : ''}）`,
      detail: `${baseDetail} · 协议: ${providerProtocol} · TwinTail预设: ${isTwinTailStoryboardRequest ? '是' : '否'}`,
      preview: finalContent.slice(0, MAX_LOG_PREVIEW_CHARS),
    });

    res.json({
      content: finalContent,
      usage: finalUsage,
      endpoint,
      logOutcome: 'success',
      finishReason: lastFinishReason || undefined,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : '请求失败';
    const isAbort = err instanceof Error && err.name === 'AbortError';
    const status = isAbort ? 504 : 500;
    const summary = isAbort ? 'AI 接口请求超时（60秒）' : message;
    if (pendingLog) {
      finishApiLog(pendingLog, {
        status,
        durationMs: Date.now() - startedAt,
        ok: false,
        outcome: isAbort ? 'timeout' : 'error',
        summary,
      });
    } else {
      recordApiLog({
        category: 'openai',
        action: 'chat',
        method: 'POST',
        target: logTarget,
        status,
        durationMs: Date.now() - startedAt,
        ok: false,
        outcome: isAbort ? 'timeout' : 'error',
        source: logSource,
        model: logModel || undefined,
        summary,
      });
    }
    res.status(status).json({ error: summary });
  }
});

app.post('/api/proxy/openai-models', async (req: Request, res: Response) => {
  const startedAt = Date.now();
  let logTarget = '(未填写地址)';
  try {
    const { baseUrl, apiKey = '', protocol = 'openai' } = req.body ?? {};
    if (typeof baseUrl !== 'string' || !baseUrl.trim()) {
      res.status(400).json({ error: '请先填写 Base URL' });
      return;
    }
    const provider = ['openai','responses','gemini','anthropic'].includes(String(protocol))
      ? String(protocol) : 'openai';
    const base = baseUrl.trim().replace(/\/+$/,'');
    const endpoint = provider === 'gemini'
      ? (base.endsWith('/models') ? base : base.endsWith('/v1beta') ? base + '/models' : base + '/v1beta/models')
      : provider === 'anthropic'
        ? (base.endsWith('/models') ? base : base.endsWith('/v1') ? base + '/models' : base + '/v1/models')
        : normalizeOpenAiModelsEndpoint(base);
    logTarget = safeTargetUrl(endpoint);
    const key = String(apiKey || '').trim();
    const headers: Record<string,string> = provider === 'gemini'
      ? (key ? { 'x-goog-api-key': key } : {})
      : provider === 'anthropic'
        ? { ...(key ? { 'x-api-key': key } : {}), 'anthropic-version': '2023-06-01' }
        : createAuthHeaders(key, 'bearer');
    const upstream = await safeFetch(endpoint, { method:'GET', headers }, 15000);
    const buf = await readBufferWithLimit(upstream);
    const responseText = buf.toString('utf8');
    if (!upstream.ok) {
      const errMsg = `拉取模型列表失败 (${upstream.status}): ${responseText.slice(0, 200)}`;
      recordApiLog({ category:'openai', action:'models', method:'GET', target:logTarget,
        status:upstream.status, durationMs:Date.now()-startedAt, ok:false, summary:errMsg });
      res.status(upstream.status).json({ error:errMsg });
      return;
    }
    const parsed = JSON.parse(responseText) as {
      data?: Array<{ id?: string }>;
      models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
    };
    const models = provider === 'gemini'
      ? (Array.isArray(parsed.models) ? parsed.models
          .filter((item) => !Array.isArray(item.supportedGenerationMethods) || item.supportedGenerationMethods.includes('generateContent'))
          .map((item) => typeof item.name === 'string' ? item.name.replace(/^models\//,'') : '')
          .filter(Boolean) : [])
      : (Array.isArray(parsed.data) ? parsed.data
          .map((item) => typeof item?.id === 'string' ? item.id : '')
          .filter(Boolean) : []);
    recordApiLog({ category:'openai', action:'models', method:'GET', target:logTarget,
      status:upstream.status, durationMs:Date.now()-startedAt, ok:true, summary:`已拉取 ${models.length} 个模型` });
    res.json({ models, endpoint, protocol:provider });
  } catch (err) {
    const message = err instanceof Error ? err.message : '拉取模型列表失败';
    recordApiLog({ category:'openai', action:'models', method:'GET', target:logTarget,
      status:500, durationMs:Date.now()-startedAt, ok:false, summary:message });
    res.status(500).json({ error:message });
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
        } else {
          clearResponseTimeout(statusRes);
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
          clearResponseTimeout(authRes);
          const hint = 'API 密钥无效或已撤销（请在 Latent 密钥页面重新创建 lat_sk_...）';
          recordApiLog({
            category: 'image',
            action: 'test',
            method: 'GET',
            target: `${origin}/api/v1/artworks`,
            status: authRes.status,
            durationMs: latencyMs,
            ok: false,
            summary: hint,
          });
          res.json({
            ok: false,
            status: authRes.status,
            probeMethod: 'GET',
            latencyMs,
            hint,
          });
          return;
        }
        if (!authRes.ok) {
          const errBuf = await readBufferWithLimit(authRes);
          const hint = formatUpstreamError(authRes.status, errBuf, authRes.headers.get('retry-after'), 'latent');
          recordApiLog({
            category: 'image',
            action: 'test',
            method: 'GET',
            target: `${origin}/api/v1/artworks`,
            status: authRes.status,
            durationMs: latencyMs,
            ok: false,
            summary: hint,
          });
          res.json({
            ok: false,
            status: authRes.status,
            probeMethod: 'GET',
            latencyMs,
            hint,
          });
          return;
        }

        clearResponseTimeout(authRes);
        const extra = statusParts.length > 0 ? ` · ${statusParts.join(' · ')}` : '';
        const noWorkerWarn = workerOnline === 0 ? '（注意：当前无在线工作节点，提交后会排队等待）' : '';
        const hint = `Bearer 密钥验证通过${extra}${noWorkerWarn}`;
        recordApiLog({
          category: 'image',
          action: 'test',
          method: 'GET',
          target: `${origin}/api/v1/artworks`,
          status: authRes.status,
          durationMs: latencyMs,
          ok: true,
          summary: hint,
        });
        res.json({
          ok: true,
          status: authRes.status,
          probeMethod: 'GET',
          latencyMs,
          hint,
        });
        return;
      } catch (err) {
        const msg = err instanceof Error ? err.message : '连接失败';
        const latencyMs = Date.now() - startedAt;
        recordApiLog({
          category: 'image',
          action: 'test',
          method: 'GET',
          target: `${origin}/api/v1/artworks`,
          status: 0,
          durationMs: latencyMs,
          ok: false,
          summary: msg,
        });
        res.status(200).json({
          ok: false,
          latencyMs,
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
        clearResponseTimeout(upstream);
        probeMethod = 'HEAD';
        upstream = await safeFetch(probeUrl, { method: 'HEAD', headers }, 12000);
      }
    } catch (firstErr) {
      // Surface redirect loop or network failure directly
      const msg = firstErr instanceof Error ? firstErr.message : '连接失败';
      const latencyMs = Date.now() - startedAt;
      recordApiLog({
        category: 'image',
        action: 'test',
        method: probeMethod,
        target: safeTargetUrl(probeUrl),
        status: 0,
        durationMs: latencyMs,
        ok: false,
        summary: msg,
      });
      res.status(200).json({
        ok: false,
        latencyMs,
        error: msg,
      });
      return;
    }

    clearResponseTimeout(upstream);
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

    const ok = status !== 401 && status !== 403 && status !== 404 && !(status >= 500);
    recordApiLog({
      category: 'image',
      action: 'test',
      method: probeMethod,
      target: safeTargetUrl(probeUrl),
      status,
      durationMs: latencyMs,
      ok,
      summary: hint,
    });

    res.json({
      ok,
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
  const startedAt = Date.now();
  const logSource = sanitizeLogSource(req, '生图调用');
  let logTarget = '(未填写地址)';
  let logModel = '';
  let logDetail = '';
  let pendingLog: ServerApiLogEntry | null = null;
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
      charCaptions,
    } = req.body ?? {};

    const slotCompatibilityError = validateNativeCharacterSlotCompatibility(
      String(payloadFormat),
      String(model),
      charCaptions,
    );
    if (slotCompatibilityError) {
      res.status(400).json({ error: slotCompatibilityError });
      return;
    }

    if (typeof endpointUrl !== 'string' || !endpointUrl.trim()) {
      recordApiLog({
        category: 'image',
        action: 'generate',
        method: 'POST',
        target: logTarget,
        status: 400,
        durationMs: Date.now() - startedAt,
        ok: false,
        outcome: 'error',
        source: logSource,
        summary: '参数校验失败：请先配置生图接入点 URL',
      });
      res.status(400).json({ error: '请先配置生图接入点 URL' });
      return;
    }
    if (typeof prompt !== 'string' || !prompt.trim()) {
      recordApiLog({
        category: 'image',
        action: 'generate',
        method: 'POST',
        target: safeTargetUrl(endpointUrl),
        status: 400,
        durationMs: Date.now() - startedAt,
        ok: false,
        outcome: 'error',
        source: logSource,
        model: String(model),
        summary: '参数校验失败：正面提示词不能为空',
      });
      res.status(400).json({ error: '正面提示词不能为空' });
      return;
    }

    logModel = String(model);
    logTarget = safeTargetUrl(endpointUrl);

    const safeWidth = Math.min(Math.max(256, Math.round(Number(width) || 832)), 2048);
    const safeHeight = Math.min(Math.max(256, Math.round(Number(height) || 1216)), 2048);
    const safeSteps = Math.min(Math.max(1, Math.round(Number(steps) || 28)), 50);
    const safeScale = Math.min(Math.max(0, Number(scale) || 5.5), 20);
    const finalSeed =
      typeof seed === 'number' && Number.isFinite(seed) && seed >= 0
        ? Math.floor(seed)
        : Math.floor(Math.random() * 4294967295);

    logDetail = `格式: ${payloadFormat} · 尺寸: ${safeWidth}×${safeHeight} · 步数: ${safeSteps}`;
    const promptPreview = prompt.trim().slice(0, 260);

    // Native Latent async queue mode: POST /api/generate -> poll -> GET /api/media/{id}
    if (payloadFormat === 'latent') {
      logTarget = `${normalizeLatentOrigin(endpointUrl)}/api/generate`;
      pendingLog = startPendingApiLog({
        category: 'image',
        action: 'generate',
        method: 'POST',
        target: logTarget,
        source: logSource,
        model: logModel,
        summary: `正在生成图片（${safeWidth}×${safeHeight} · Latent 队列）...`,
        detail: `${logDetail} · 提示词预览: ${promptPreview}`,
      });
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
      finishApiLog(pendingLog, {
        status: 200,
        durationMs: Date.now() - startedAt,
        ok: true,
        outcome: 'success',
        summary: `生图成功（${result.mime} · seed ${result.seed}）`,
        detail: `${logDetail} · 任务: ${result.jobId} · 作品: ${result.artworkId}`,
        preview: promptPreview,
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
    logTarget = safeTargetUrl(targetUrl);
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

      // Sanitize optional NovelAI V4/V4.5/V5 native multi-character slots (up to 6)
      const safeCharSlots: Array<{ caption: string; negative: string; center?: { x: number; y: number } }> = [];
      if (isV4Plus && Array.isArray(charCaptions)) {
        for (const rawItem of charCaptions.slice(0, 6)) {
          if (!rawItem || typeof rawItem !== 'object') continue;
          const rec = rawItem as {
            caption?: unknown;
            tag?: unknown;
            negative?: unknown;
            center?: unknown;
          };
          const caption =
            typeof rec.caption === 'string'
              ? rec.caption.trim().slice(0, 2000)
              : typeof rec.tag === 'string'
                ? rec.tag.trim().slice(0, 2000)
                : '';
          if (!caption) continue;
          const negative = typeof rec.negative === 'string' ? rec.negative.trim().slice(0, 1000) : '';
          let center: { x: number; y: number } | undefined;
          if (rec.center && typeof rec.center === 'object') {
            const c = rec.center as { x?: unknown; y?: unknown };
            const cx = Number(c.x);
            const cy = Number(c.y);
            if (Number.isFinite(cx) && Number.isFinite(cy)) {
              center = {
                x: Math.min(1, Math.max(0, cx)),
                y: Math.min(1, Math.max(0, cy)),
              };
            }
          }
          safeCharSlots.push({ caption, negative, center });
        }
      }

      const charLogNote = safeCharSlots.length > 0 ? ` · 角色槽位: ${safeCharSlots.length}` : '';
      logDetail = `格式: ${payloadFormat} · 尺寸: ${safeWidth}×${safeHeight} · 步数: ${effectiveSteps}${charLogNote}`;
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
        const hasCustomCoords = safeCharSlots.some((s) => s.center !== undefined);
        const posCharCaptions = safeCharSlots.map((slot, idx) => {
          const defaultX =
            safeCharSlots.length === 1
              ? 0.5
              : Number(((idx + 1) / (safeCharSlots.length + 1)).toFixed(3));
          const center = slot.center || { x: defaultX, y: 0.5 };
          return {
            char_caption: slot.caption,
            centers: [center],
          };
        });
        const negCharCaptions = safeCharSlots.map((slot, idx) => {
          const defaultX =
            safeCharSlots.length === 1
              ? 0.5
              : Number(((idx + 1) / (safeCharSlots.length + 1)).toFixed(3));
          const center = slot.center || { x: defaultX, y: 0.5 };
          return {
            char_caption: slot.negative,
            centers: [center],
          };
        });
        parameters.v4_prompt = {
          caption: {
            base_caption: prompt.trim(),
            char_captions: posCharCaptions,
          },
          use_coords: hasCustomCoords,
          use_order: true,
        };
        parameters.v4_negative_prompt = {
          caption: {
            base_caption: String(negativePrompt || ''),
            char_captions: negCharCaptions,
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

    pendingLog = startPendingApiLog({
      category: 'image',
      action: 'generate',
      method: 'POST',
      target: logTarget,
      source: logSource,
      model: logModel,
      summary: `正在生成图片（${safeWidth}×${safeHeight}）...`,
      detail: logDetail,
    });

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
      const errMsg = formatUpstreamError(
        upstream.status,
        buf,
        upstream.headers.get('retry-after'),
        isLatentTarget ? 'latent' : 'novelai'
      );
      const upstreamBodyText = buf.toString('utf8').trim();
      finishApiLog(pendingLog, {
        status: upstream.status,
        durationMs: Date.now() - startedAt,
        ok: false,
        outcome: upstream.status === 504 ? 'timeout' : 'error',
        summary: errMsg,
        detail: logDetail,
        preview: [
          upstreamBodyText ? `【上游错误返回】\n${upstreamBodyText}` : '',
          promptPreview ? `【提交提示词】\n${promptPreview}` : '',
        ].filter(Boolean).join('\n\n').slice(0, MAX_LOG_PREVIEW_CHARS),
      });
      res.status(upstream.status).json({ error: errMsg });
      return;
    }

    const extracted = await extractImageFromResponse(buf, contentType);
    const outSeed = extracted.extractedSeed ?? finalSeed;
    finishApiLog(pendingLog, {
      status: upstream.status,
      durationMs: Date.now() - startedAt,
      ok: true,
      outcome: 'success',
      summary: `生图成功（${extracted.mime} · seed ${outSeed}）`,
      detail: logDetail,
      preview: promptPreview,
    });
    res.json({
      imageDataUrl: extracted.dataUrl,
      mime: extracted.mime,
      seed: outSeed,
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
    const summary = isAbort ? '生图接口请求超时（150秒）' : message;
    if (pendingLog) {
      finishApiLog(pendingLog, {
        status: statusCode,
        durationMs: Date.now() - startedAt,
        ok: false,
        outcome: isAbort ? 'timeout' : 'error',
        summary,
        detail: logDetail || undefined,
      });
    } else {
      recordApiLog({
        category: 'image',
        action: 'generate',
        method: 'POST',
        target: logTarget,
        status: statusCode,
        durationMs: Date.now() - startedAt,
        ok: false,
        outcome: isAbort ? 'timeout' : 'error',
        source: logSource,
        model: logModel || undefined,
        summary,
        detail: logDetail || undefined,
      });
    }
    res.status(statusCode).json({ error: summary });
  }
});

// Local-only manual Git update endpoints (strict execFile, no shell, fixed args)
let updateBusy = false;

function runFixedCommand(
  cmd: string,
  args: string[],
  timeoutMs = 60000
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      cmd,
      args,
      {
        cwd: __dirname,
        timeout: timeoutMs,
        maxBuffer: 2 * 1024 * 1024,
        windowsHide: true,
        env: {
          ...process.env,
          GIT_TERMINAL_PROMPT: '0',
        },
      },
      (error, stdout, stderr) => {
        if (error) {
          const detail = String(stderr || stdout || error.message || '命令执行失败').trim();
          reject(new Error(detail.slice(0, 600)));
          return;
        }
        resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
      }
    );
  });
}

function isLoopbackRequest(req: Request): boolean {
  const remote = (req.socket?.remoteAddress || '').toLowerCase();
  const host = String(req.headers.host || '').split(':')[0].toLowerCase();
  const remoteIsLocal =
    remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
  const hostIsLocal = host === '127.0.0.1' || host === 'localhost' || host === '::1';
  return remoteIsLocal && hostIsLocal;
}

function hasSameOrigin(req: Request): boolean {
  const origin = req.headers.origin;
  if (!origin || typeof origin !== 'string') return true;
  try {
    const parsed = new URL(origin);
    return parsed.host.toLowerCase() === String(req.headers.host || '').toLowerCase();
  } catch {
    return false;
  }
}

function redactGitUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    parsed.username = '';
    parsed.password = '';
    return parsed.toString();
  } catch {
    return trimmed.replace(/\/\/[^@/]+@/, '//');
  }
}

function checkGitUpdateAvailability(req: Request): { allowed: boolean; reason?: string } {
  const gitDir = path.join(__dirname, '.git');
  if (!fs.existsSync(gitDir)) {
    return {
      allowed: false,
      reason: '当前环境不是 Git 仓库（例如预览沙盒），无法在线拉取更新。',
    };
  }
  if (!ALLOW_LOCAL_PROXY && !isLoopbackRequest(req)) {
    return {
      allowed: false,
      reason: '当前为非本地访问模式；如需在本地或 Termux 使用在线更新，请在启动环境中设置 ALLOW_LOCAL_PROXY=true。',
    };
  }
  return { allowed: true };
}

function getBlockingDirtyLines(statusStdout: string): string[] {
  return statusStdout
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter(Boolean)
    .filter((line) => {
      // Ignore known generated artifacts; keep all other local changes protected.
      const normalized = line.trim();
      return normalized !== '?? package-lock.json'
        && normalized !== '?? public/vendor/twintail/twintail-v5.6.31.embedded.js';
    });
}

app.get('/api/system/update/status', async (req: Request, res: Response) => {
  const availability = checkGitUpdateAvailability(req);
  if (!availability.allowed) {
    res.json({ available: false, reason: availability.reason });
    return;
  }

  const doCheck = req.query.check === '1';
  try {
    const [branchOut, hashOut, subjectOut, statusOut, remoteOut] = await Promise.all([
      runFixedCommand('git', ['rev-parse', '--abbrev-ref', 'HEAD'], 10000),
      runFixedCommand('git', ['rev-parse', '--short', 'HEAD'], 10000),
      runFixedCommand('git', ['log', '-1', '--pretty=%s'], 10000),
      runFixedCommand('git', ['status', '--porcelain'], 10000),
      runFixedCommand('git', ['remote', 'get-url', 'origin'], 10000).catch(() => ({ stdout: '', stderr: '' })),
    ]);

    const branch = branchOut.stdout.trim();
    const commit = hashOut.stdout.trim();
    const commitMessage = subjectOut.stdout.trim();
    const dirty = getBlockingDirtyLines(statusOut.stdout).length > 0;
    const remoteUrl = redactGitUrl(remoteOut.stdout);

    let behindCount = 0;
    let aheadCount = 0;
    let incomingCommits: string[] = [];
    let checkedRemote = false;
    let checkError: string | undefined;

    if (doCheck) {
      try {
        await runFixedCommand('git', ['fetch', '--quiet'], 30000);
        checkedRemote = true;
        const countOut = await runFixedCommand(
          'git',
          ['rev-list', '--left-right', '--count', 'HEAD...@{u}'],
          10000
        );
        const [aheadStr, behindStr] = countOut.stdout.trim().split(/\s+/);
        aheadCount = Number(aheadStr) || 0;
        behindCount = Number(behindStr) || 0;
        if (behindCount > 0) {
          const logOut = await runFixedCommand(
            'git',
            ['log', '-n', '6', '--oneline', 'HEAD..@{u}'],
            10000
          );
          incomingCommits = logOut.stdout
            .split('\n')
            .map((line) => line.trim())
            .filter(Boolean);
        }
      } catch (err) {
        checkError = err instanceof Error ? err.message : '检查远程仓库失败';
      }
    }

    res.json({
      available: true,
      branch,
      commit,
      commitMessage,
      remoteUrl,
      dirty,
      checkedRemote,
      behindCount,
      aheadCount,
      incomingCommits,
      checkError,
    });
  } catch (err) {
    res.status(500).json({
      available: false,
      reason: err instanceof Error ? err.message : '读取 Git 状态失败',
    });
  }
});

app.post('/api/system/update/pull', async (req: Request, res: Response) => {
  if (!hasSameOrigin(req)) {
    res.status(403).json({ ok: false, error: '请求来源校验未通过' });
    return;
  }
  const availability = checkGitUpdateAvailability(req);
  if (!availability.allowed) {
    res.status(403).json({ ok: false, error: availability.reason });
    return;
  }
  if (updateBusy) {
    res.status(409).json({ ok: false, error: '已有更新任务正在执行，请稍候' });
    return;
  }

  const shouldRebuild = Boolean(req.body?.rebuild);
  updateBusy = true;
  try {
    const statusOut = await runFixedCommand('git', ['status', '--porcelain'], 10000);
    if (getBlockingDirtyLines(statusOut.stdout).length > 0) {
      res.status(409).json({
        ok: false,
        error: '检测到本地有未提交的修改，为避免覆盖你的更改，请先在终端处理后再拉取更新。',
      });
      return;
    }

    const beforeHash = (await runFixedCommand('git', ['rev-parse', '--short', 'HEAD'], 10000)).stdout.trim();
    const pullOut = await runFixedCommand('git', ['pull', '--ff-only'], 60000);
    const afterHash = (await runFixedCommand('git', ['rev-parse', '--short', 'HEAD'], 10000)).stdout.trim();
    const updated = beforeHash !== afterHash;

    let built = false;
    let buildLog = '';
    if (shouldRebuild && updated) {
      const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';
      const buildOut = await runFixedCommand(npmBin, ['run', 'build'], 180000);
      built = true;
      buildLog = (buildOut.stdout || buildOut.stderr || '').trim().slice(-500);
    }

    res.json({
      ok: true,
      updated,
      beforeHash,
      afterHash,
      pullOutput: (pullOut.stdout || pullOut.stderr || '').trim().slice(0, 600),
      built,
      buildLog,
      restartRequired: updated,
    });
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : '拉取更新失败',
    });
  } finally {
    updateBusy = false;
  }
});

// Local-only llama-server lifecycle endpoints (gated by ALLOW_LOCAL_PROXY=true + loopback + same-origin)
type ManagedLocalAiState = 'stopped' | 'starting' | 'running' | 'error';
let managedLocalAiProc: ChildProcess | null = null;
let managedLocalAiState: ManagedLocalAiState = 'stopped';
const getManagedLocalAiState = (): ManagedLocalAiState => managedLocalAiState;
let managedLocalAiModelPath = '';
let managedLocalAiPort = 8080;
let managedLocalAiThreads = 0;
let managedLocalAiContextSize = 2048;
let managedLocalAiLastError = '';

function getLocalAiModelDir(): string {
  const configured = (process.env.LOCAL_AI_MODEL_DIR || '').trim();
  if (configured) return path.resolve(configured);
  return path.resolve(os.homedir(), 'models');
}

function isPathInsideDir(filePath: string, baseDir: string): boolean {
  const resolvedBase = path.resolve(baseDir);
  const resolvedFile = path.resolve(filePath);
  return resolvedFile.startsWith(resolvedBase + path.sep);
}

function sanitizeGgufFilename(raw: string): string {
  // Strip mobile browser Content-Disposition artifacts like "; filename=_..._;.bin"
  let cleaned = raw.trim().split(';')[0].trim();
  cleaned = path.basename(cleaned.replace(/\\/g, '/'));
  // If browser appended ".bin" after ".gguf", drop the extra ".bin"
  if (/\.gguf\.bin$/i.test(cleaned)) {
    cleaned = cleaned.slice(0, -4);
  }
  cleaned = cleaned.replace(/[^A-Za-z0-9._-]/g, '_').replace(/_+/g, '_').replace(/^[._-]+/, '');
  if (!cleaned) cleaned = 'imported-model.gguf';
  if (!/\.gguf$/i.test(cleaned)) {
    cleaned = `${cleaned.replace(/\.bin$/i, '')}.gguf`;
  }
  if (cleaned.length > 120) {
    const ext = '.gguf';
    cleaned = `${cleaned.slice(0, 120 - ext.length)}${ext}`;
  }
  return cleaned;
}

const MAX_LOCAL_MODEL_UPLOAD_BYTES = 16 * 1024 * 1024 * 1024; // 16 GB
const GGUF_MAGIC = Buffer.from('GGUF', 'ascii');

function checkLocalAiControlAvailability(req: Request): { allowed: boolean; reason?: string } {
  if (!ALLOW_LOCAL_PROXY) {
    return {
      allowed: false,
      reason: '当前环境未开启本地进程托管（如在本地电脑或 Termux 使用，请设置 ALLOW_LOCAL_PROXY=true）。',
    };
  }
  if (!isLoopbackRequest(req)) {
    return {
      allowed: false,
      reason: '出于安全考虑，仅允许本机回环地址（127.0.0.1 / localhost）自动启停本地模型服务。',
    };
  }
  return { allowed: true };
}

async function resolveLlamaServerBinary(): Promise<string> {
  const candidates: string[] = [];
  const configured = (process.env.LLAMA_SERVER_BIN || '').trim();
  if (configured) candidates.push(path.resolve(configured));
  candidates.push(path.resolve(os.homedir(), 'llama.cpp', 'build', 'bin', process.platform === 'win32' ? 'llama-server.exe' : 'llama-server'));
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return candidate;
      }
    } catch {
      // ignore inaccessible candidates
    }
  }
  try {
    const finder = process.platform === 'win32' ? 'where' : 'which';
    const { stdout } = await runFixedCommand(finder, ['llama-server'], 3000);
    const first = stdout.split(/\r?\n/).map((line) => line.trim()).find(Boolean);
    if (first && fs.existsSync(first)) return first;
  } catch {
    // not installed on PATH
  }
  return '';
}

function listLocalGgufModels(modelDir: string): Array<{ name: string; path: string; sizeBytes: number }> {
  try {
    if (!fs.existsSync(modelDir) || !fs.statSync(modelDir).isDirectory()) return [];
    const entries = fs.readdirSync(modelDir, { withFileTypes: true });
    const models: Array<{ name: string; path: string; sizeBytes: number }> = [];
    for (const entry of entries) {
      if (!entry.isFile() || !/\.gguf$/i.test(entry.name)) continue;
      const fullPath = path.resolve(modelDir, entry.name);
      if (!isPathInsideDir(fullPath, modelDir)) continue;
      const stat = fs.statSync(fullPath);
      models.push({ name: entry.name, path: fullPath, sizeBytes: stat.size });
    }
    return models.sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    return [];
  }
}

async function probeLocalAiHealth(port: number): Promise<boolean> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    try {
      const res = await fetch(`http://127.0.0.1:${port}/v1/models`, { signal: controller.signal });
      return res.ok;
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return false;
  }
}

function stopManagedLocalAi(): boolean {
  if (!managedLocalAiProc) {
    managedLocalAiState = 'stopped';
    return false;
  }
  const proc = managedLocalAiProc;
  managedLocalAiProc = null;
  managedLocalAiState = 'stopped';
  managedLocalAiLastError = '';
  try {
    proc.kill('SIGTERM');
    const killTimer = setTimeout(() => {
      if (proc.exitCode === null && proc.signalCode === null) {
        try {
          proc.kill('SIGKILL');
        } catch {
          // already exited
        }
      }
    }, 1500);
    killTimer.unref?.();
  } catch {
    // process may already have exited
  }
  return true;
}

process.on('exit', () => {
  stopManagedLocalAi();
});
process.on('SIGINT', () => {
  stopManagedLocalAi();
  process.exit(0);
});
process.on('SIGTERM', () => {
  stopManagedLocalAi();
  process.exit(0);
});

app.get('/api/system/local-ai/status', async (req: Request, res: Response) => {
  const availability = checkLocalAiControlAvailability(req);
  if (!availability.allowed) {
    res.json({ available: false, reason: availability.reason });
    return;
  }
  const modelDir = getLocalAiModelDir();
  const binaryPath = await resolveLlamaServerBinary();
  const models = listLocalGgufModels(modelDir);
  if (managedLocalAiProc && managedLocalAiState === 'starting') {
    const healthy = await probeLocalAiHealth(managedLocalAiPort);
    if (healthy) managedLocalAiState = 'running';
  }
  res.json({
    available: true,
    binaryFound: Boolean(binaryPath),
    binaryPath: binaryPath || undefined,
    modelDir,
    models,
    running: Boolean(managedLocalAiProc) && (managedLocalAiState === 'running' || managedLocalAiState === 'starting'),
    state: managedLocalAiState,
    activeModel: managedLocalAiModelPath ? path.basename(managedLocalAiModelPath) : undefined,
    activePort: managedLocalAiProc ? managedLocalAiPort : undefined,
    activeThreads: managedLocalAiProc ? managedLocalAiThreads : undefined,
    activeContextSize: managedLocalAiProc ? managedLocalAiContextSize : undefined,
    lastError: managedLocalAiLastError || undefined,
  });
});

app.post('/api/system/local-ai/start', async (req: Request, res: Response) => {
  if (!hasSameOrigin(req)) {
    res.status(403).json({ ok: false, error: '请求来源校验未通过' });
    return;
  }
  const availability = checkLocalAiControlAvailability(req);
  if (!availability.allowed) {
    res.status(403).json({ ok: false, error: availability.reason });
    return;
  }
  const binaryPath = await resolveLlamaServerBinary();
  if (!binaryPath) {
    res.status(404).json({
      ok: false,
      error: '未找到 llama-server 可执行文件，请先安装或通过 LLAMA_SERVER_BIN 指定路径。',
    });
    return;
  }

  const rawModelPath = typeof req.body?.modelPath === 'string' ? req.body.modelPath.trim() : '';
  const modelDir = getLocalAiModelDir();
  const resolvedModelPath = rawModelPath ? path.resolve(rawModelPath) : '';
  if (!resolvedModelPath || !isPathInsideDir(resolvedModelPath, modelDir) || !/\.gguf$/i.test(resolvedModelPath)) {
    res.status(400).json({ ok: false, error: `模型文件必须位于允许目录（${modelDir}）内且为 .gguf 格式` });
    return;
  }
  if (!fs.existsSync(resolvedModelPath) || !fs.statSync(resolvedModelPath).isFile()) {
    res.status(404).json({ ok: false, error: '指定的 .gguf 模型文件不存在' });
    return;
  }

  const portNum = Number(req.body?.port ?? 8080);
  const port = Number.isInteger(portNum) && portNum >= 1024 && portNum <= 65535 ? portNum : 8080;
  const ctxNum = Number(req.body?.contextSize ?? 2048);
  const contextSize = Number.isInteger(ctxNum) && ctxNum >= 512 && ctxNum <= 32768 ? ctxNum : 2048;
  const rawThreads = Number(req.body?.threads ?? 0);
  const threads = Number.isFinite(rawThreads)
    ? Math.max(0, Math.min(32, Math.trunc(rawThreads)))
    : 0;

  if (managedLocalAiProc) {
    if (
      managedLocalAiModelPath === resolvedModelPath &&
      managedLocalAiPort === port &&
      managedLocalAiThreads === threads &&
      managedLocalAiContextSize === contextSize
    ) {
      const healthy = await probeLocalAiHealth(port);
      if (healthy) managedLocalAiState = 'running';
      res.json({
        ok: true,
        state: managedLocalAiState,
        activeModel: path.basename(resolvedModelPath),
        activePort: port,
        activeThreads: managedLocalAiThreads,
        activeContextSize: managedLocalAiContextSize,
        baseUrl: `http://127.0.0.1:${port}/v1`,
      });
      return;
    }
    stopManagedLocalAi();
  }

  managedLocalAiState = 'starting';
  managedLocalAiModelPath = resolvedModelPath;
  managedLocalAiPort = port;
  managedLocalAiThreads = threads;
  managedLocalAiContextSize = contextSize;
  managedLocalAiLastError = '';

  const llamaArgs = [
    '-m', resolvedModelPath,
    '--host', '127.0.0.1',
    '--port', String(port),
    '-c', String(contextSize),
    '-ngl', '0',
    '--device', 'none',
  ];
  if (threads > 0) llamaArgs.push('-t', String(threads));

  const proc = spawn(binaryPath, llamaArgs, {
    shell: false,
    stdio: ['ignore', 'ignore', 'pipe'],
    windowsHide: true,
  });
  managedLocalAiProc = proc;

  let stderrTail = '';
  proc.stderr?.on('data', (chunk: Buffer) => {
    stderrTail = `${stderrTail}${chunk.toString('utf8')}`.slice(-4000);
  });
  proc.on('error', (err) => {
    if (managedLocalAiProc === proc) {
      managedLocalAiProc = null;
      managedLocalAiState = 'error';
      managedLocalAiLastError = err.message.slice(0, 300);
    }
  });
  proc.on('exit', (code, signal) => {
    if (managedLocalAiProc === proc) {
      managedLocalAiProc = null;
      if (code === 0 || signal === 'SIGTERM') {
        managedLocalAiState = 'stopped';
      } else {
        managedLocalAiState = 'error';
        const lines = stderrTail
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);
        const keyLines = lines.filter((l) =>
          /ggml_vulkan|createComputePipeline|pipeline|terminating|uncaught|error|failed|exception|vulkan/i.test(l)
          && !/^\d+:\s*0x[0-9a-f]+/i.test(l)
        );
        const summary = keyLines.length > 0
          ? keyLines.slice(-8).join(' | ')
          : stderrTail.trim();
        managedLocalAiLastError = (summary || `进程退出（code=${code ?? 'null'}）`).slice(-600);
      }
    }
  });

  // Brief readiness check so small models report running right away
  for (let i = 0; i < 6; i += 1) {
    await sleep(500);
    if (managedLocalAiProc !== proc) break;
    if (await probeLocalAiHealth(port)) {
      managedLocalAiState = 'running';
      break;
    }
  }

  const finalState = getManagedLocalAiState();
  if (finalState === 'error') {
    res.status(500).json({ ok: false, error: managedLocalAiLastError || '启动 llama-server 失败' });
    return;
  }

  res.json({
    ok: true,
    state: finalState,
    activeModel: path.basename(resolvedModelPath),
    activePort: port,
    activeThreads: managedLocalAiThreads,
    activeContextSize: managedLocalAiContextSize,
    baseUrl: `http://127.0.0.1:${port}/v1`,
  });
});

async function translateChunkViaFreeWeb(
  chunk: string,
  source: string,
  target: string
): Promise<string> {
  const sl = source === 'auto' ? 'autodetect' : source === 'zh' ? 'zh-CN' : 'en';
  const tl = target === 'zh' ? 'zh-CN' : 'en';

  // 1) Try MyMemory free REST API (no API key required)
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const mmUrl = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(chunk)}&langpair=${encodeURIComponent(`${sl}|${tl}`)}`;
      const res = await fetch(mmUrl, { signal: controller.signal });
      if (res.ok) {
        const data = (await res.json().catch(() => ({}))) as {
          responseStatus?: number;
          responseData?: { translatedText?: string };
        };
        const out = typeof data.responseData?.translatedText === 'string'
          ? data.responseData.translatedText.trim()
          : '';
        if (
          out &&
          (!data.responseStatus || data.responseStatus === 200) &&
          !/MYMEMORY WARNING|QUERY LENGTH LIMIT/i.test(out)
        ) {
          return out;
        }
      }
    } finally {
      clearTimeout(timer);
    }
  } catch {
    // Fall through to Google web endpoint
  }

  // 2) Try Google Translate free web endpoint (no API key required)
  const gSl = source === 'auto' ? 'auto' : source === 'zh' ? 'zh-CN' : 'en';
  const gTl = target === 'zh' ? 'zh-CN' : 'en';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const gUrl = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(gSl)}&tl=${encodeURIComponent(gTl)}&dt=t&q=${encodeURIComponent(chunk)}`;
    const res = await fetch(gUrl, { signal: controller.signal });
    if (!res.ok) throw new Error(`免费翻译接口返回错误（HTTP ${res.status}）`);
    const data = (await res.json().catch(() => null)) as unknown;
    if (Array.isArray(data) && Array.isArray(data[0])) {
      const joined = (data[0] as unknown[])
        .map((part) => (Array.isArray(part) && typeof part[0] === 'string' ? part[0] : ''))
        .join('')
        .trim();
      if (joined) return joined;
    }
    throw new Error('免费翻译接口未返回有效译文');
  } finally {
    clearTimeout(timer);
  }
}

function splitTextForTranslation(text: string, maxLen = 420): string[] {
  const clean = text.trim();
  if (!clean) return [];
  if (clean.length <= maxLen) return [clean];
  const chunks: string[] = [];
  let buf = '';
  for (const part of clean.split(/([。！？!?\n；;，,]+)/)) {
    if (!part) continue;
    if (buf.length + part.length <= maxLen) {
      buf += part;
      continue;
    }
    if (buf.trim()) chunks.push(buf.trim());
    if (part.length <= maxLen) {
      buf = part;
    } else {
      for (let i = 0; i < part.length; i += maxLen) {
        chunks.push(part.slice(i, i + maxLen));
      }
      buf = '';
    }
  }
  if (buf.trim()) chunks.push(buf.trim());
  return chunks;
}

app.post('/api/proxy/translate', async (req: Request, res: Response) => {
  const mode = typeof req.body?.mode === 'string' ? req.body.mode.trim() : 'libretranslate';
  const endpointUrl = typeof req.body?.endpointUrl === 'string' ? req.body.endpointUrl.trim() : '';
  const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
  const source = typeof req.body?.source === 'string' ? req.body.source.trim() : 'auto';
  const target = typeof req.body?.target === 'string' ? req.body.target.trim() : 'zh';
  const apiKey = typeof req.body?.apiKey === 'string' ? req.body.apiKey.trim() : '';

  if (!text) {
    res.status(400).json({ error: '缺少待翻译文本' });
    return;
  }

  if (mode === 'free-web') {
    try {
      const chunks = splitTextForTranslation(text, 420);
      const translatedParts: string[] = [];
      for (const chunk of chunks) {
        translatedParts.push(await translateChunkViaFreeWeb(chunk, source, target));
      }
      res.json({ translatedText: translatedParts.join(target === 'en' ? ', ' : ' ') });
    } catch (err) {
      const message = err instanceof Error ? err.message : '免模型在线翻译失败';
      res.status(502).json({ error: message });
    }
    return;
  }

  if (!endpointUrl) {
    res.status(400).json({ error: '缺少翻译服务地址' });
    return;
  }

  let parsedUrl: URL;
  try {
    parsedUrl = await validateExternalUrl(endpointUrl);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : '翻译服务地址不合法' });
    return;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const upstream = await fetch(parsedUrl.toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        q: text,
        source,
        target,
        format: 'text',
        ...(apiKey ? { api_key: apiKey } : {}),
      }),
      signal: controller.signal,
    });
    const raw = await upstream.text();
    let data: { translatedText?: string; error?: string } = {};
    try {
      data = raw ? (JSON.parse(raw) as { translatedText?: string; error?: string }) : {};
    } catch {
      res.status(502).json({ error: `翻译服务返回了无法解析的内容（HTTP ${upstream.status}）` });
      return;
    }
    if (!upstream.ok) {
      res.status(upstream.status).json({ error: data.error || `翻译服务错误（HTTP ${upstream.status}）` });
      return;
    }
    res.json({ translatedText: data.translatedText || '' });
  } catch (err) {
    const message = err instanceof Error ? err.message : '连接翻译服务失败';
    res.status(502).json({ error: message });
  } finally {
    clearTimeout(timer);
  }
});

app.post('/api/system/local-ai/stop', (req: Request, res: Response) => {
  if (!hasSameOrigin(req)) {
    res.status(403).json({ ok: false, error: '请求来源校验未通过' });
    return;
  }
  const availability = checkLocalAiControlAvailability(req);
  if (!availability.allowed) {
    res.status(403).json({ ok: false, error: availability.reason });
    return;
  }
  const stopped = stopManagedLocalAi();
  res.json({ ok: true, stopped, state: 'stopped' });
});

app.post('/api/system/local-ai/models/delete', (req: Request, res: Response) => {
  if (!hasSameOrigin(req)) {
    res.status(403).json({ ok: false, error: '请求来源校验未通过' });
    return;
  }
  const availability = checkLocalAiControlAvailability(req);
  if (!availability.allowed) {
    res.status(403).json({ ok: false, error: availability.reason });
    return;
  }
  const rawModelPath = typeof req.body?.modelPath === 'string' ? req.body.modelPath.trim() : '';
  const modelDir = path.resolve(getLocalAiModelDir());
  const resolvedPath = rawModelPath ? path.resolve(rawModelPath) : '';
  if (!resolvedPath || !isPathInsideDir(resolvedPath, modelDir) || !/\.gguf$/i.test(resolvedPath)) {
    res.status(400).json({ ok: false, error: `仅允许卸载模型目录（${modelDir}）内的 .gguf 文件` });
    return;
  }
  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(resolvedPath);
  } catch {
    res.status(404).json({ ok: false, error: '未找到要卸载的模型文件' });
    return;
  }
  if (stat.isSymbolicLink() || !stat.isFile()) {
    res.status(400).json({ ok: false, error: '目标不是普通模型文件，拒绝卸载' });
    return;
  }

  let stoppedRunning = false;
  if (managedLocalAiProc && path.resolve(managedLocalAiModelPath) === resolvedPath) {
    stoppedRunning = stopManagedLocalAi();
  }
  if (path.resolve(managedLocalAiModelPath) === resolvedPath) {
    managedLocalAiModelPath = '';
  }

  try {
    fs.unlinkSync(resolvedPath);
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: `卸载模型文件失败：${err instanceof Error ? err.message : '权限不足或文件被占用'}`,
    });
    return;
  }

  res.json({
    ok: true,
    deletedName: path.basename(resolvedPath),
    freedBytes: stat.size,
    stoppedRunning,
  });
});

app.post('/api/system/local-ai/models/upload', async (req: Request, res: Response) => {
  if (!hasSameOrigin(req)) {
    res.status(403).json({ ok: false, error: '请求来源校验未通过' });
    return;
  }
  const availability = checkLocalAiControlAvailability(req);
  if (!availability.allowed) {
    res.status(403).json({ ok: false, error: availability.reason });
    return;
  }
  const contentType = String(req.headers['content-type'] || '').toLowerCase();
  if (!contentType.startsWith('application/octet-stream')) {
    res.status(415).json({ ok: false, error: '仅支持二进制流（application/octet-stream）导入 GGUF 模型文件' });
    return;
  }
  const declaredLen = Number(req.headers['content-length'] || 0);
  if (Number.isFinite(declaredLen) && declaredLen > MAX_LOCAL_MODEL_UPLOAD_BYTES) {
    res.status(413).json({ ok: false, error: '模型文件超过最大允许大小（16 GB）' });
    return;
  }

  const rawName = typeof req.query.filename === 'string' ? req.query.filename : '';
  const modelDir = path.resolve(getLocalAiModelDir());
  try {
    fs.mkdirSync(modelDir, { recursive: true });
  } catch (err) {
    res.status(500).json({ ok: false, error: `无法创建模型目录（${modelDir}）：${err instanceof Error ? err.message : '权限不足'}` });
    return;
  }

  const finalName = sanitizeGgufFilename(rawName);
  const finalPath = path.resolve(modelDir, finalName);
  const tmpName = `.upload-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.tmp`;
  const tmpPath = path.resolve(modelDir, tmpName);
  if (!isPathInsideDir(finalPath, modelDir) || !isPathInsideDir(tmpPath, modelDir)) {
    res.status(400).json({ ok: false, error: '模型文件名非法' });
    return;
  }
  try {
    if (fs.existsSync(finalPath) && fs.lstatSync(finalPath).isSymbolicLink()) {
      res.status(400).json({ ok: false, error: '目标文件是符号链接，拒绝覆盖' });
      return;
    }
  } catch {
    // ignore stat error if file does not exist
  }

  const writeStream = fs.createWriteStream(tmpPath, { flags: 'wx' });
  let totalBytes = 0;
  let headerBytes = Buffer.alloc(0);
  let headerVerified = false;
  let settled = false;

  const cleanupTmp = () => {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore cleanup error
    }
  };

  const fail = (status: number, message: string) => {
    if (settled) return;
    settled = true;
    writeStream.destroy();
    cleanupTmp();
    if (!res.headersSent) {
      res.status(status).json({ ok: false, error: message });
    }
  };

  writeStream.on('error', (err) => {
    fail(500, `写入模型文件失败：${err.message}`);
  });

  req.on('aborted', () => {
    fail(499, '上传已中断');
  });
  req.on('close', () => {
    if (!settled && !req.complete) {
      fail(499, '上传已中断');
    }
  });
  req.on('error', (err) => {
    fail(500, `读取上传流失败：${err.message}`);
  });

  req.on('data', (chunk: Buffer) => {
    if (settled) return;
    totalBytes += chunk.length;
    if (totalBytes > MAX_LOCAL_MODEL_UPLOAD_BYTES) {
      fail(413, '模型文件超过最大允许大小（16 GB）');
      req.destroy();
      return;
    }
    if (!headerVerified) {
      const needed = 4 - headerBytes.length;
      headerBytes = Buffer.concat([headerBytes, chunk.subarray(0, needed)]);
      if (headerBytes.length >= 4) {
        if (!headerBytes.subarray(0, 4).equals(GGUF_MAGIC)) {
          fail(400, '该文件不是有效的 GGUF 模型文件（文件头校验未通过），请确认下载完整且为 GGUF 格式。');
          req.destroy();
          return;
        }
        headerVerified = true;
      }
    }
    if (!writeStream.write(chunk)) {
      req.pause();
      writeStream.once('drain', () => {
        if (!settled) req.resume();
      });
    }
  });

  req.on('end', () => {
    if (settled) return;
    if (!headerVerified || totalBytes < 16) {
      fail(400, '上传的文件过小或不是有效的 GGUF 模型文件');
      return;
    }
    writeStream.end(async () => {
      if (settled) return;
      try {
        await fs.promises.rename(tmpPath, finalPath);
        settled = true;
        res.json({
          ok: true,
          model: {
            name: finalName,
            path: finalPath,
            sizeBytes: totalBytes,
          },
          modelDir,
        });
      } catch (err) {
        fail(500, `保存模型文件失败：${err instanceof Error ? err.message : '重命名出错'}`);
      }
    });
  });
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
