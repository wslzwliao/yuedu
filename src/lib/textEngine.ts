import * as OpenCC from 'opencc-js';
import type { ConversionMode } from '../types';

type ConverterFn = (text: string) => string;

const converterCache = new Map<ConversionMode, ConverterFn>();

function getOpenCcConverter(mode: ConversionMode): ConverterFn | null {
  if (mode === 'none') return null;
  const cached = converterCache.get(mode);
  if (cached) return cached;

  let fn: ConverterFn | null = null;
  if (mode === 't2s') {
    fn = OpenCC.Converter({ from: 't', to: 'cn' });
  } else if (mode === 'tw2sp') {
    fn = OpenCC.Converter({ from: 'twp', to: 'cn' });
  } else if (mode === 's2t') {
    fn = OpenCC.Converter({ from: 'cn', to: 't' });
  } else if (mode === 's2twp') {
    fn = OpenCC.Converter({ from: 'cn', to: 'twp' });
  }
  if (fn) converterCache.set(mode, fn);
  return fn;
}

export function applyConversion(text: string, mode: ConversionMode): string {
  if (mode === 'none' || !text) return text;
  const conv = getOpenCcConverter(mode);
  return conv ? conv(text) : text;
}

export const CONVERSION_LABELS: Record<ConversionMode, string> = {
  none: '保持原文',
  t2s: '繁转简（通用）',
  tw2sp: '繁转简（台版词汇）',
  s2t: '简转繁（通用）',
  s2twp: '简转繁（台湾词汇）',
};

const BUILTIN_THINK_TAGS = new Set(['thinking', 'think', 'thought', 'think_nya', 'cot']);

export function parseStripTagList(raw?: string): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const part of raw.split(/[,，\n\r;；\s]+/)) {
    const cleaned = part.trim().replace(/^<\/?|\s*\/?>$/g, '').trim();
    if (!cleaned || !/^[a-zA-Z0-9_:-]+$/.test(cleaned)) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    tags.push(cleaned);
  }
  return tags;
}

function escapeRegexLiteral(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Strip configured XML/HTML-like non-body tags (e.g. `<thinking>`, `<ta_plan>`, `<status>`)
 * from text before sending to an LLM or before extracting JSON from LLM output.
 */
export function stripCustomXmlTags(
  text: string,
  rawTags: string | undefined,
  options?: { stripUnclosed?: boolean }
): string {
  if (!text) return text;
  const tags = parseStripTagList(rawTags);
  if (tags.length === 0) return text;

  let out = text;
  for (const tag of tags) {
    const escaped = escapeRegexLiteral(tag);
    // Paired tags: <tag ...>...</tag>
    const pairedRe = new RegExp(`<${escaped}(?:\\s[^>]*)?>[\\s\\S]*?<\\/${escaped}\\s*>`, 'gi');
    out = out.replace(pairedRe, '');
    // Self-closing or stray tags: <tag .../>
    const selfClosingRe = new RegExp(`<${escaped}(?:\\s[^>]*)?\\/>`, 'gi');
    out = out.replace(selfClosingRe, '');

    // For LLM output parsing, optionally strip truncated unclosed reasoning/cot blocks
    if (options?.stripUnclosed && BUILTIN_THINK_TAGS.has(tag.toLowerCase())) {
      const openRe = new RegExp(`<${escaped}(?:\\s[^>]*)?>`, 'i');
      const openMatch = out.match(openRe);
      if (openMatch && openMatch.index !== undefined) {
        out = out.slice(0, openMatch.index);
      }
    }
  }

  return out.replace(/\n{3,}/g, '\n\n').trim();
}
