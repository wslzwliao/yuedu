import assert from 'node:assert/strict';
import {
  filterPlainText,
  restorePlainText,
  maskSensitiveTerms,
} from '../src/lib/auditFilter/plainTextProxy.js';

const ordinary = '今天天气晴朗，街道上很安静。';
const ordinaryResult = filterPlainText(ordinary);
assert.equal(ordinaryResult.text, ordinary);
assert.equal(ordinaryResult.changed, false);

const source = '角色年龄：17岁，职业是学生。她走进学校。';
const filtered = filterPlainText(source);
assert.notEqual(filtered.text, source);
assert.match(filtered.text, /19岁/);
assert.match(filtered.text, /研修生/);
assert.match(filtered.text, /研习学府/);
assert.equal(restorePlainText(filtered.text, filtered), source);

const nsfwSource = '她的肉棒很长。';
const nsfwMasked = maskSensitiveTerms(nsfwSource);
assert.notEqual(nsfwMasked, nsfwSource);
assert.equal(restorePlainText(nsfwMasked), nsfwSource);

assert.equal(filterPlainText(null).text, null);
console.log('普通文本代理过滤、NSFW 映射及还原测试通过。');
