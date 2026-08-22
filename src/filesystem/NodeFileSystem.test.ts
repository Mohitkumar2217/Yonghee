import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { test } from 'node:test';

import { NodeFileSystem } from './NodeFileSystem.js';
import { runFileSystemConformanceSuite } from './conformance.test-suite.js';

test('NodeFileSystem conformance', async (t) => {
  const tempRoot = await mkdtemp(path.join(tmpdir(), 'yonghee-fs-test-'));

  try {
    await runFileSystemConformanceSuite(
      t,
      () => new NodeFileSystem(),
      (name) => path.join(tempRoot, name),
    );
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});
