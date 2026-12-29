import * as OpenCC from 'opencc-js';
import type { ConversionMode, ReplaceRule } from '../types';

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

export type ReplaceRuleScope = 'reader' | 'promptInput' | 'promptOutput';

function compileRuleRegex(pattern: string): RegExp {
  // Support optional /pattern/flags literal syntax (e.g. /word/gi)
  const literalMatch = pattern.match(/^\/([\s\S]+)\/([dgimsuvy]*)$/);
  if (literalMatch) {
    const rawFlags = literalMatch[2];
    const flags = rawFlags.includes('g') ? rawFlags : `${rawFlags}g`;
    return new RegExp(literalMatch[1], flags);
  }
  return new RegExp(pattern, 'g');
}

function renderRuleReplacement(
  template: string,
  match: RegExpExecArray,
  source: string
): string {
  if (!template.includes('$')) return template;
  return template.replace(/\$([&`$']|\d{1,2})/g, (full, token: string) => {
    if (token === '$') return '$';
    if (token === '&') return match[0];
    if (token === '`') return source.slice(0, match.index);
    if (token === "'") return source.slice(match.index + match[0].length);
    const idx = Number(token);
    if (Number.isInteger(idx) && idx >= 1 && idx < match.length) {
      return match[idx] ?? '';
    }
    return full;
  });
}

interface ReplaceCandidateSpan {
  start: number;
  end: number;
  replacement: string;
  ruleIndex: number;
}

/**
 * True single-pass replacement against an immutable snapshot of `text`:
 * 1. Original text backup (`const source = text`)
 * 2. Every enabled rule matches strictly against `source`
 * 3. Collect all hit spans with rule order
 * 4. Sort by longest match first, then earlier rule order, then earlier start
 * 5. Drop any overlapping lower-priority span
 * 6. Splice replacement output in one forward pass (new text never re-enters matching)
 */
export function applyReplaceRules(
  text: string,
  rules: ReplaceRule[],
  bookId: string,
  forPromptOrScope: boolean | ReplaceRuleScope = false
): string {
  if (!text || rules.length === 0) return text;

  const scope: ReplaceRuleScope =
    typeof forPromptOrScope === 'boolean'
      ? forPromptOrScope
        ? 'promptInput'
        : 'reader'
      : forPromptOrScope;

  const source = text;
  const candidates: ReplaceCandidateSpan[] = [];

  rules.forEach((rule, ruleIndex) => {
    if (!rule.enabled) return;
    if (rule.bookId && rule.bookId !== bookId) return;
    if (scope === 'reader' && rule.applyToReader === false) return;
    if (scope === 'promptInput' && !rule.applyToPrompt) return;
    if (scope === 'promptOutput' && !rule.applyToOutput) return;
    if (!rule.pattern) return;

    if (rule.isRegex) {
      try {
        const regex = compileRuleRegex(rule.pattern);
        regex.lastIndex = 0;
        let match: RegExpExecArray | null;
        let guard = 0;
        while ((match = regex.exec(source)) !== null) {
          guard += 1;
          if (guard > 5000) break;
          if (match[0].length === 0) {
            regex.lastIndex += 1;
            continue;
          }
          candidates.push({
            start: match.index,
            end: match.index + match[0].length,
            replacement: renderRuleReplacement(rule.replacement, match, source),
            ruleIndex,
          });
        }
      } catch {
        // Ignore invalid user regex safely
      }
    } else {
      const pat = rule.pattern;
      let idx = 0;
      while ((idx = source.indexOf(pat, idx)) !== -1) {
        candidates.push({
          start: idx,
          end: idx + pat.length,
          replacement: rule.replacement,
          ruleIndex,
        });
        idx += Math.max(1, pat.length);
      }
    }
  });

  if (candidates.length === 0) return source;

  // Priority: longer match first → earlier rule order → earlier start offset
  candidates.sort((a, b) => {
    const lenDiff = b.end - b.start - (a.end - a.start);
    if (lenDiff !== 0) return lenDiff;
    if (a.ruleIndex !== b.ruleIndex) return a.ruleIndex - b.ruleIndex;
    return a.start - b.start;
  });

  // Conflict resolution: reject overlapping lower-priority spans
  const accepted: ReplaceCandidateSpan[] = [];
  for (const span of candidates) {
    const overlaps = accepted.some((a) => span.start < a.end && a.start < span.end);
    if (!overlaps) accepted.push(span);
  }

  // Single-pass unified splice from immutable source
  accepted.sort((a, b) => a.start - b.start);
  let out = '';
  let cursor = 0;
  for (const span of accepted) {
    out += source.slice(cursor, span.start);
    out += span.replacement;
    cursor = span.end;
  }
  out += source.slice(cursor);
  return out;
}

/**
 * Apply output-scoped replacement/deletion rules to AI-extracted image prompts,
 * tidying up leftover empty comma slots when a tag is deleted.
 */
export function applyOutputReplaceRules(
  text: string,
  rules: ReplaceRule[],
  bookId: string
): string {
  if (!text) return text;
  const replaced = applyReplaceRules(text, rules, bookId, 'promptOutput');
  if (replaced === text) return text;
  // Clean up dangling commas left behind after deleting tags
  return replaced
    .replace(/,\s*,+/g, ', ')
    .replace(/^\s*,\s*|\s*,\s*$/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

export function transformNovelText(
  text: string,
  rules: ReplaceRule[],
  conversionMode: ConversionMode,
  bookId: string,
  forPrompt = false
): string {
  const replaced = applyReplaceRules(text, rules, bookId, forPrompt ? 'promptInput' : 'reader');
  return applyConversion(replaced, conversionMode);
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
