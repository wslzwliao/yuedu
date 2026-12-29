import assert from 'node:assert/strict';
import {
  isExplicitNonGeminiModelName,
  matchModelProfileFromName,
  stripZeroWidthChars,
} from '../src/lib/twintail/corePrimitives.ts';

// Golden cases transcribed from TwinTail v5.6.31 matcher behavior.
const profiles: Array<[string, string]> = [
  ['Gemini 4 Hydrogen', '4h'],
  ['gemini-4-he', 'he'],
  ['Google/gHE', 'he'],
  ['4 Carbon', '4c'],
  ['gemini-4.0-neon', '4n'],
  ['Gemini 3.8 Flash', '38f'],
  ['Argon', '4a'],
  ['g4a-preview', '4a'],
  ['gpt-4o', ''],
  ['Qwen3', ''],
  ['claude-sonnet-4', ''],
  ['', ''],
];
for (const [input, expected] of profiles) {
  assert.equal(matchModelProfileFromName(input), expected, `profile: ${input}`);
}
assert.equal(isExplicitNonGeminiModelName('Qwen3'), true);
assert.equal(isExplicitNonGeminiModelName('Gemini 4 Helium'), false);
assert.equal(stripZeroWidthChars('a\u200Bb\u200Cc\u200Dd\u2060e\uFEFF'), 'abcde');
assert.equal(stripZeroWidthChars(42), 42);
assert.equal(stripZeroWidthChars(''), '');

console.log(`TwinTail primitive tests passed (${profiles.length + 5} assertions).`);
