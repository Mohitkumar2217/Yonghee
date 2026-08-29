import assert from 'node:assert/strict';
import { test } from 'node:test';

import { isValidPackageName } from './packageName.js';

test('accepts a plain lowercase name', () => {
  assert.equal(isValidPackageName('express'), true);
  assert.equal(isValidPackageName('lodash'), true);
});

test('accepts names with hyphens, underscores, and dots', () => {
  assert.equal(isValidPackageName('left-pad'), true);
  assert.equal(isValidPackageName('foo_bar'), true);
  assert.equal(isValidPackageName('foo.bar'), true);
});

test('accepts scoped names', () => {
  assert.equal(isValidPackageName('@types/node'), true);
  assert.equal(isValidPackageName('@babel/core'), true);
});

test('rejects uppercase characters', () => {
  assert.equal(isValidPackageName('Express'), false);
  assert.equal(isValidPackageName('lodASH'), false);
});

test('rejects names starting with a dot or underscore', () => {
  assert.equal(isValidPackageName('.hidden'), false);
  assert.equal(isValidPackageName('_private'), false);
});

test('rejects empty string and overly long names', () => {
  assert.equal(isValidPackageName(''), false);
  assert.equal(isValidPackageName('a'.repeat(215)), false);
  assert.equal(isValidPackageName('a'.repeat(214)), true);
});

test('rejects names with spaces or path-traversal-relevant characters', () => {
  assert.equal(isValidPackageName('has space'), false);
  assert.equal(isValidPackageName('../evil'), false);
  assert.equal(isValidPackageName('../../etc/passwd'), false);
});

test('rejects a scope with no name after the slash', () => {
  assert.equal(isValidPackageName('@scope/'), false);
});

test('rejects a bare scope with no slash at all', () => {
  assert.equal(isValidPackageName('@scope'), false);
});

test('rejects leading/trailing whitespace', () => {
  assert.equal(isValidPackageName(' express'), false);
  assert.equal(isValidPackageName('express '), false);
});
