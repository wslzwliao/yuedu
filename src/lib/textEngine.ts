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

export function applyReplaceRules(
  text: string,
  rules: ReplaceRule[],
  bookId: string,
  forPromptOrScope: boolean | ReplaceRuleScope = false
): string {
  const scope: ReplaceRuleScope =
    typeof forPromptOrScope === 'boolean'
      ? forPromptOrScope
        ? 'promptInput'
        : 'reader'
      : forPromptOrScope;

  let out = text;
  for (const rule of rules) {
    if (!rule.enabled) continue;
    if (rule.bookId && rule.bookId !== bookId) continue;
    if (scope === 'reader' && rule.applyToReader === false) continue;
    if (scope === 'promptInput' && !rule.applyToPrompt) continue;
    if (scope === 'promptOutput' && !rule.applyToOutput) continue;
    if (!rule.pattern) continue;

    if (rule.isRegex) {
      try {
        const regex = compileRuleRegex(rule.pattern);
        out = out.replace(regex, rule.replacement);
      } catch {
        // Ignore invalid user regex safely
      }
    } else {
      out = out.split(rule.pattern).join(rule.replacement);
    }
  }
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
