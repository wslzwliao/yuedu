/**
 * Small, host-independent primitives extracted from TwinTail v5.6.31.
 *
 * Keep these functions behavior-compatible with the source implementation.
 * Host-specific model discovery (SillyTavern settings / DOM) intentionally
 * remains outside this module.
 */

export type TwinTailModelProfile = '4h' | 'he' | '4c' | '4n' | '38f' | '4a' | '';

export function stripZeroWidthChars(text: unknown): unknown {
  if (typeof text !== 'string' || !text) return text;
  return text.replace(/[\u200B-\u200D\u2060\uFEFF]/g, '');
}

export function isExplicitNonGeminiModelName(modelName: unknown): boolean {
  const raw = String(modelName || '').trim();
  if (!raw) return false;
  if (/(?:gemini|argon|hydrogen|\bhelium\b|gemini[-_.\s]*(?:4[-_.\s]*)?he\b|(?:^|[-_/.:\s\[\]()])g?4[-_.\s]*he(?:$|[-_/.:\s\[\]()])|carbon|neon|g?4[ahcn]|3[._-]?8[-_.\s]*flash|38f)/i.test(raw)) {
    return false;
  }
  return /(?:^|\/|\b)(?:qwen|deepseek|gpt-|o[134](?:-|$)|chatgpt|claude|sonnet|opus|haiku|fable|glm-|kimi|moonshot|ernie|doubao|yi-|baichuan|mistral|llama|meta-llama|grok|minimax|step-|hunyuan|spark|abab|command-|sonar)|千问/i.test(raw);
}

/** TwinTail's v5.6.31 model-profile matcher, preserved in source order. */
export function matchModelProfileFromName(modelName: unknown): TwinTailModelProfile {
  const raw = String(modelName || '').trim();
  if (!raw) return '';
  if (/(?:hydrogen|4\s*hydrogen|gemini[-_.\s]*4[-_.\s]*h\b|(?:^|[-_/.:\s\[\]()])g?4h(?:$|[-_/.:\s\[\]()]))/i.test(raw)) {
    return '4h';
  }
  if (/(?:helium|4\s*helium|gemini[-_.\s]*(?:4[-_.\s]*)?he\b|(?:^|[-_/.:\s\[\]()])g?4[-_.\s]*he(?:$|[-_/.:\s\[\]()]))/i.test(raw)) {
    return 'he';
  }
  if ((/^(?:g?he)$/i.test(raw) || (/(?:gemini|google)/i.test(raw) && /(?:^|[-_/.:\s\[\]()])g?he(?:$|[-_/.:\s\[\]()])/i.test(raw))) && !isExplicitNonGeminiModelName(raw)) {
    return 'he';
  }
  if (/(?:carbon|4\s*carbon|gemini[-_.\s]*4[-_.\s]*c\b|(?:^|[-_/.:\s\[\]()])g?4c(?:$|[-_/.:\s\[\]()]))/i.test(raw)) {
    return '4c';
  }
  if (/(?:neon|4\s*neon|gemini[-_.\s]*4(?:[._-]0)?[-_.\s]*n\b|(?:^|[-_/.:\s\[\]()])g?4n(?:$|[-_/.:\s\[\]()]))/i.test(raw)) {
    return '4n';
  }
  if (/(?:3[._-]?8[-_.\s]*flash|flash[-_.\s]*3[._-]?8|(?:^|[-_/.:\s\[\]()])g?38f(?:$|[-_/.:\s\[\]()]))/i.test(raw)) {
    return '38f';
  }
  if (/(?:argon|4\s*argon|gemini[-_.\s]*4[-_.\s]*a\b|(?:^|[-_/.:\s\[\]()])g?4a(?:$|[-_/.:\s\[\]()]))/i.test(raw)) {
    return '4a';
  }
  return '';
}
