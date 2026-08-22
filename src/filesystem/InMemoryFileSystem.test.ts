import { test } from 'node:test';

import { InMemoryFileSystem } from './InMemoryFileSystem.js';
import { runFileSystemConformanceSuite } from './conformance.test-suite.js';

test('InMemoryFileSystem conformance', async (t) => {
  await runFileSystemConformanceSuite(
    t,
    () => new InMemoryFileSystem(['/work']),
    (name) => `/work/${name}`,
  );
});
