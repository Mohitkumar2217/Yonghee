import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ExtractionError } from '../errors/index.js';
import { FakeTarExtractor } from './FakeTarExtractor.js';

test('extract() records the call without throwing by default', async () => {
  const extractor = new FakeTarExtractor();
  await extractor.extract('/cache/x.tgz', '/tmp/dest', 'x@1.0.0');

  assert.equal(extractor.calls.length, 1);
  assert.deepEqual(extractor.calls[0], {
    tarballPath: '/cache/x.tgz',
    destDir: '/tmp/dest',
    packageSpec: 'x@1.0.0',
  });
});

test('records multiple calls in order', async () => {
  const extractor = new FakeTarExtractor();
  await extractor.extract('/cache/a.tgz', '/tmp/a', 'a@1.0.0');
  await extractor.extract('/cache/b.tgz', '/tmp/b', 'b@1.0.0');

  assert.equal(extractor.calls.length, 2);
  assert.equal(extractor.calls[0]?.packageSpec, 'a@1.0.0');
  assert.equal(extractor.calls[1]?.packageSpec, 'b@1.0.0');
});

test('failNextExtractFor makes subsequent extract() calls for that tarball path throw', async () => {
  const extractor = new FakeTarExtractor();
  extractor.failNextExtractFor('/cache/bad.tgz');

  await assert.rejects(
    () => extractor.extract('/cache/bad.tgz', '/tmp/dest', 'bad@1.0.0'),
    ExtractionError,
  );
});

test('failNextExtractFor only affects the specified tarball path, not others', async () => {
  const extractor = new FakeTarExtractor();
  extractor.failNextExtractFor('/cache/bad.tgz');

  await extractor.extract('/cache/good.tgz', '/tmp/dest', 'good@1.0.0'); // should not throw
  assert.equal(extractor.calls.length, 1);
});

test('a failing extract() still records the call before throwing', async () => {
  const extractor = new FakeTarExtractor();
  extractor.failNextExtractFor('/cache/bad.tgz');

  await assert.rejects(() => extractor.extract('/cache/bad.tgz', '/tmp/dest', 'bad@1.0.0'));
  assert.equal(extractor.calls.length, 1);
});

test('failNextExtractFor causes EVERY subsequent call for that path to fail, not just the next one', async () => {
  const extractor = new FakeTarExtractor();
  extractor.failNextExtractFor('/cache/bad.tgz');

  await assert.rejects(() => extractor.extract('/cache/bad.tgz', '/tmp/1', 'bad@1.0.0'));
  await assert.rejects(() => extractor.extract('/cache/bad.tgz', '/tmp/2', 'bad@1.0.0'));
});
