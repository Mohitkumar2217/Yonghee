import assert from 'node:assert/strict';
import { test } from 'node:test';

import { quoteShellArg } from './shellQuote.js';

test('plain tokens pass through unquoted', () => {
  for (const arg of ['build', '--watch', '--out=dist', './src/index.js', 'a@1.2.3', '50%', 'a,b']) {
    assert.equal(quoteShellArg(arg), arg);
  }
});

test('arguments with spaces are double-quoted', () => {
  assert.equal(quoteShellArg('two words'), '"two words"');
});

test('characters special inside double quotes are escaped', () => {
  assert.equal(quoteShellArg('say "hi"'), '"say \\"hi\\""');
  assert.equal(quoteShellArg('$HOME'), '"\\$HOME"');
  assert.equal(quoteShellArg('`whoami`'), '"\\`whoami\\`"');
  assert.equal(quoteShellArg('back\\slash'), '"back\\\\slash"');
});

test('an empty argument becomes an empty quoted string, not nothing', () => {
  assert.equal(quoteShellArg(''), '""');
});

test('shell metacharacters are neutralized by quoting', () => {
  assert.equal(quoteShellArg('a; rm -rf /'), '"a; rm -rf /"');
  assert.equal(quoteShellArg('a && b'), '"a && b"');
});
