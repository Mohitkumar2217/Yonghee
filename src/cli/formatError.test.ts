import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  ExtractionError,
  IntegrityError,
  LockfileError,
  NetworkError,
  PackageNotFoundError,
  VersionResolutionError,
} from '../errors/index.js';
import { formatError } from './formatError.js';

test('a known error becomes "error:" plus a hint, with exit code 1', () => {
  const result = formatError(new PackageNotFoundError('left-padd'));
  assert.equal(result.exitCode, 1);
  assert.match(result.lines[0] ?? '', /^error: Package "left-padd" was not found/);
  assert.match(result.lines[1] ?? '', /^hint: /);
});

test('every domain error class gets a hint', () => {
  const errors = [
    new PackageNotFoundError('x'),
    new VersionResolutionError('x', '^1', ['1.0.0']),
    new NetworkError('https://x', 'boom', 3),
    new IntegrityError('x@1', 'a', 'b'),
    new ExtractionError('x@1', 'bad'),
    new LockfileError('bad'),
  ];
  for (const error of errors) {
    const lines = formatError(error).lines;
    assert.ok(
      lines.some((line) => line.startsWith('hint: ')),
      `${error.code} should have a hint`,
    );
  }
});

test('verbose mode adds structured context for known errors; default mode does not', () => {
  const error = new PackageNotFoundError('x', '9.9.9');
  assert.equal(
    formatError(error).lines.some((l) => l.startsWith('context:')),
    false,
  );
  assert.equal(
    formatError(error, { verbose: true }).lines.some((l) => l.startsWith('context:')),
    true,
  );
});

test('an unexpected error hides its stack by default and shows it with verbose', () => {
  const error = new Error('kaboom');
  const quiet = formatError(error);
  assert.match(quiet.lines[0] ?? '', /unexpected failure: kaboom/);
  assert.equal(quiet.lines.join('\n').includes('at '), false);

  const loud = formatError(error, { verbose: true });
  assert.equal(loud.lines.join('\n').includes('at '), true);
});

test('non-Error throwables are still formatted', () => {
  assert.match(formatError('just a string').lines[0] ?? '', /just a string/);
});

test('a long list of available versions is summarized, not dumped', () => {
  const versions = Array.from({ length: 300 }, (_, i) => `1.${i}.0`);
  const message = new VersionResolutionError('big', '^9', versions.reverse()).message;
  assert.ok(message.length < 300, `message should be short, was ${message.length} chars`);
  assert.match(
    message,
    /300 versions exist; newest: 1\.299\.0, 1\.298\.0, 1\.297\.0, 1\.296\.0, 1\.295\.0/,
  );
});
