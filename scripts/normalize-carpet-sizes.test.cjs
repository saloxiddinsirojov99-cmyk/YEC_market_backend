const test = require('node:test');
const assert = require('node:assert/strict');
const { formatDimension, looksLikeCm, normalizeSize } = require('./normalize-carpet-sizes.cjs');

test('formatDimension converts READY cm to metres', () => {
  assert.equal(formatDimension('250x600'), '2.5x6');
  assert.equal(formatDimension('200 SM X 300 SM'), '2x3');
  assert.equal(formatDimension('2,5x3,5'), '2.5x3.5');
});

test('looksLikeCm only flags centimetre-like sizes', () => {
  assert.equal(looksLikeCm('250x600'), true);
  assert.equal(looksLikeCm('200 sm x 300 sm'), true);
  assert.equal(looksLikeCm('2.5x6'), false);
  assert.equal(looksLikeCm('2x3'), false);
  assert.equal(looksLikeCm('ROLL'), false);
  assert.equal(looksLikeCm('80'), false);
});

test('normalizeSize is idempotent', () => {
  assert.equal(normalizeSize('250x600'), '2.5x6');
  assert.equal(normalizeSize('2.5x6'), null);
  assert.equal(normalizeSize('2x3'), null);
});
