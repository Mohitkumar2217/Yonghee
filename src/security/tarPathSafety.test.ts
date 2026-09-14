import assert from 'node:assert/strict';
import { test } from 'node:test';

import { isSafeTarEntryPath } from './tarPathSafety.js';

test('accepts a normal relative file path', () => {
  assert.equal(isSafeTarEntryPath('package/index.js'), true);
  assert.equal(isSafeTarEntryPath('package/lib/utils.js'), true);
  assert.equal(isSafeTarEntryPath('README.md'), true);
});

test('accepts a deeply nested but still-contained relative path', () => {
  assert.equal(isSafeTarEntryPath('a/b/c/d/e/f/g/h.js'), true);
});

test('rejects a direct parent-directory traversal', () => {
  assert.equal(isSafeTarEntryPath('../evil.txt'), false);
  assert.equal(isSafeTarEntryPath('../../evil.txt'), false);
  assert.equal(isSafeTarEntryPath('../../../etc/passwd'), false);
});

test('rejects traversal buried inside an otherwise-normal-looking path', () => {
  assert.equal(isSafeTarEntryPath('package/../../evil.txt'), false);
  assert.equal(isSafeTarEntryPath('package/lib/../../../escape.js'), false);
});

test('a path that traverses up and then back down but still stays inside is safe', () => {
  // "package/lib/../index.js" normalizes to "package/index.js" — still contained.
  assert.equal(isSafeTarEntryPath('package/lib/../index.js'), true);
});

test('rejects an absolute path', () => {
  assert.equal(isSafeTarEntryPath('/etc/passwd'), false);
  assert.equal(isSafeTarEntryPath('/tmp/evil.sh'), false);
});

test('rejects a bare ".."', () => {
  assert.equal(isSafeTarEntryPath('..'), false);
});

test('rejects an empty path', () => {
  assert.equal(isSafeTarEntryPath(''), false);
});

test('rejects a path containing a null byte', () => {
  assert.equal(isSafeTarEntryPath('package/index.js\0.evil'), false);
});

test('accepts a path that is exactly the sandbox root itself (edge case: entry named ".")', () => {
  assert.equal(isSafeTarEntryPath('.'), true);
});

test('rejects Windows-style absolute paths', () => {
  assert.equal(isSafeTarEntryPath('C:\\Windows\\System32\\evil.dll'), false);
});
