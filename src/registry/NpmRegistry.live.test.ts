import assert from 'node:assert/strict';
import { test } from 'node:test';

import { InMemoryFileSystem } from '../filesystem/index.js';
import { NodeNetworkClient } from '../network/index.js';
import { NpmRegistry } from './NpmRegistry.js';

/**
 * This file makes REAL network calls to the public npm registry. It is
 * skipped by default so `npm test` stays fast, deterministic, and
 * offline-safe (see ARCHITECTURE.md §21's fake-registry testing
 * philosophy — this is deliberately the one exception, kept separate
 * and opt-in).
 *
 * Run it explicitly with:
 *   YONGHEE_LIVE_TESTS=1 npm test
 */
const LIVE = process.env['YONGHEE_LIVE_TESTS'] === '1';

test(
  'live: fetches real metadata for "left-pad" from the public npm registry',
  { skip: !LIVE },
  async () => {
    const registry = new NpmRegistry(
      new NodeNetworkClient({ maxAttempts: 3 }),
      new InMemoryFileSystem(),
      {
        registryUrl: 'https://registry.npmjs.org',
      },
    );

    const metadata = await registry.getPackageMetadata('left-pad');

    assert.equal(metadata.name, 'left-pad');
    assert.ok(Object.keys(metadata.versions).length > 0, 'expected at least one published version');
    assert.ok(metadata.distTags['latest'], 'expected a "latest" dist-tag');
  },
);

test(
  'live: getPackageVersion resolves a specific real version with valid dist info',
  { skip: !LIVE },
  async () => {
    const registry = new NpmRegistry(
      new NodeNetworkClient({ maxAttempts: 3 }),
      new InMemoryFileSystem(),
      {
        registryUrl: 'https://registry.npmjs.org',
      },
    );

    const metadata = await registry.getPackageMetadata('left-pad');
    const latestTag = metadata.distTags['latest'];
    assert.ok(latestTag);

    const version = await registry.getPackageVersion('left-pad', latestTag);
    assert.equal(version.version, latestTag);
    assert.match(version.dist.tarball, /^https:\/\/registry\.npmjs\.org\/.+\.tgz$/);
  },
);
