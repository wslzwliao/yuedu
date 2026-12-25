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

export function applyReplaceRules(
  text: string,
  rules: ReplaceRule[],
  bookId: string,
  forPrompt = false
): string {
  let out = text;
  for (const rule of rules) {
    if (!rule.enabled) continue;
    if (rule.bookId && rule.bookId !== bookId) continue;
    if (forPrompt && !rule.applyToPrompt) continue;
    if (!rule.pattern) continue;

    if (rule.isRegex) {
      try {
        const regex = new RegExp(rule.pattern, 'g');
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

export function transformNovelText(
  text: string,
  rules: ReplaceRule[],
  conversionMode: ConversionMode,
  bookId: string,
  forPrompt = false
): string {
  const replaced = applyReplaceRules(text, rules, bookId, forPrompt);
  return applyConversion(replaced, conversionMode);
}

export const CONVERSION_LABELS: Record<ConversionMode, string> = {
  none: '保持原文',
  t2s: '繁转简（通用）',
  tw2sp: '繁转简（台版词汇）',
  s2t: '简转繁（通用）',
  s2twp: '简转繁（台湾词汇）',
};
