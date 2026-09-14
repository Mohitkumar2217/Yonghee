import assert from 'node:assert/strict';
import { test } from 'node:test';

import { FileSystemCache } from '../cache/index.js';
import { IntegrityError } from '../errors/index.js';
import { InMemoryFileSystem } from '../filesystem/index.js';
import { DependencyGraph, nodeKey } from '../graph/index.js';
import { makeNode } from '../graph/testHelpers.js';
import { FakeLogger } from '../logging/index.js';
import { FakeRegistry } from '../registry/FakeRegistry.js';
import { buildPackageMetadata } from '../registry/fixtures.js';
import type { PackageMetadata } from '../registry/index.js';
import { computeSha512Integrity } from '../security/index.js';
import { FakeTarExtractor } from './FakeTarExtractor.js';
import { Installer } from './Installer.js';

const PROJECT_ROOT = '/project';

/** The exact bytes FakeRegistry.downloadPackage writes by default for a package with no tarball override. */
function defaultFakeTarballBytes(name: string, version: string): Buffer {
  return Buffer.from(`fake-tarball-contents:${name}@${version}`, 'utf8');
}

/**
 * Sets up everything an Installer test needs: a FileSystem, a real
 * FileSystemCache over it, a FakeTarExtractor, a logger, and a
 * FakeRegistry — critically constructed WITH that same FileSystem, since
 * FakeRegistry.downloadPackage only actually writes bytes to disk when
 * given one (otherwise it silently no-ops the write while still
 * reporting success, which would make the Installer's later readFile
 * fail with ENOENT — a real mistake caught while first writing these
 * tests, not a hypothetical).
 */
function makeHarness(fixtures: Record<string, PackageMetadata>) {
  const fs = new InMemoryFileSystem([PROJECT_ROOT, '/cache']);
  const cache = new FileSystemCache(fs, { cacheDir: '/cache' });
  const extractor = new FakeTarExtractor();
  const logger = new FakeLogger();
  const registry = new FakeRegistry(fixtures, { fileSystem: fs });
  const installer = new Installer(fs, cache, registry, extractor, logger);
  return { fs, cache, extractor, logger, registry, installer };
}

/** Builds a one-node graph whose integrity correctly matches what FakeRegistry will actually produce. */
function makeSingleNodeSetup(name: string, version: string) {
  const integrity = computeSha512Integrity(defaultFakeTarballBytes(name, version));
  const node = makeNode(name, version, { integrity });
  const graph = new DependencyGraph();
  graph.addNode(node);
  graph.addEdge({
    parent: 'root',
    child: nodeKey(name, version),
    requestedRange: `^${version}`,
    dependencyType: 'prod',
  });
  return { graph, node, integrity };
}

test('a single package installs successfully: downloads, caches, extracts, and lands at the target path', async () => {
  const { graph, node } = makeSingleNodeSetup('alpha', '1.0.0');
  const { fs, extractor, installer } = makeHarness({
    alpha: buildPackageMetadata('alpha', { '1.0.0': {} }),
  });

  const plan = {
    entries: [
      {
        nodeKey: nodeKey(node.name, node.version),
        name: node.name,
        version: node.version,
        targetPath: 'node_modules/alpha',
        hoisted: true,
      },
    ],
  };

  const result = await installer.apply(graph, plan, { projectRoot: PROJECT_ROOT });

  assert.equal(result.installedCount, 1);
  assert.equal(result.failed.length, 0);
  assert.equal(await fs.exists(`${PROJECT_ROOT}/node_modules/alpha`), true);
  assert.equal(extractor.calls.length, 1);
  assert.equal(extractor.calls[0]?.packageSpec, 'alpha@1.0.0');
});

test('cache hit: a pre-cached package is installed WITHOUT any registry network call', async () => {
  const { graph, node, integrity } = makeSingleNodeSetup('beta', '1.0.0');
  const { cache, extractor, registry, installer } = makeHarness({
    beta: buildPackageMetadata('beta', { '1.0.0': {} }),
  });

  // Pre-populate the cache exactly as a prior install would have.
  await cache.put(integrity, defaultFakeTarballBytes('beta', '1.0.0'));

  const plan = {
    entries: [
      {
        nodeKey: nodeKey(node.name, node.version),
        name: node.name,
        version: node.version,
        targetPath: 'node_modules/beta',
        hoisted: true,
      },
    ],
  };

  const result = await installer.apply(graph, plan, { projectRoot: PROJECT_ROOT });

  assert.equal(result.installedCount, 1);
  assert.equal(
    registry.metadataRequestLog.length,
    0,
    'a cache hit must skip the registry entirely',
  );
  assert.equal(extractor.calls.length, 1); // still extracts — caching skips the DOWNLOAD, not the extraction
});

test('a package appearing at multiple physical locations is downloaded/cached ONCE but extracted at each location', async () => {
  const { graph, node } = makeSingleNodeSetup('gamma', '1.0.0');
  const { fs, extractor, registry, installer } = makeHarness({
    gamma: buildPackageMetadata('gamma', { '1.0.0': {} }),
  });

  const key = nodeKey(node.name, node.version);
  const plan = {
    entries: [
      {
        nodeKey: key,
        name: node.name,
        version: node.version,
        targetPath: 'node_modules/p1/node_modules/gamma',
        hoisted: false,
      },
      {
        nodeKey: key,
        name: node.name,
        version: node.version,
        targetPath: 'node_modules/p2/node_modules/gamma',
        hoisted: false,
      },
    ],
  };

  const result = await installer.apply(graph, plan, { projectRoot: PROJECT_ROOT });

  assert.equal(result.installedCount, 2);
  assert.equal(
    registry.requestCountFor('gamma'),
    1,
    'metadata/download should only happen once for the shared package',
  );
  assert.equal(
    extractor.calls.length,
    2,
    'but it must be extracted separately at each physical location',
  );
  assert.equal(await fs.exists(`${PROJECT_ROOT}/node_modules/p1/node_modules/gamma`), true);
  assert.equal(await fs.exists(`${PROJECT_ROOT}/node_modules/p2/node_modules/gamma`), true);
});

test('failure isolation: one package failing (integrity mismatch) does not prevent others from installing', async () => {
  const { graph, node: goodNode } = makeSingleNodeSetup('good-pkg', '1.0.0');
  // "bad-pkg" is set up with a DELIBERATELY WRONG integrity in the graph
  // — simulating a compromised or corrupted registry response — which
  // will cause Cache.put() to throw IntegrityError during ensureCached().
  const badNode = makeNode('bad-pkg', '1.0.0', {
    integrity: 'sha512-this-will-never-match-anything',
  });
  graph.addNode(badNode);
  graph.addEdge({
    parent: 'root',
    child: nodeKey('bad-pkg', '1.0.0'),
    requestedRange: '^1.0.0',
    dependencyType: 'prod',
  });

  const { fs, logger, installer } = makeHarness({
    'good-pkg': buildPackageMetadata('good-pkg', { '1.0.0': {} }),
    'bad-pkg': buildPackageMetadata('bad-pkg', { '1.0.0': {} }),
  });

  const plan = {
    entries: [
      {
        nodeKey: nodeKey(goodNode.name, goodNode.version),
        name: goodNode.name,
        version: goodNode.version,
        targetPath: 'node_modules/good-pkg',
        hoisted: true,
      },
      {
        nodeKey: nodeKey(badNode.name, badNode.version),
        name: badNode.name,
        version: badNode.version,
        targetPath: 'node_modules/bad-pkg',
        hoisted: true,
      },
    ],
  };

  const result = await installer.apply(graph, plan, { projectRoot: PROJECT_ROOT });

  assert.equal(result.installedCount, 1);
  assert.equal(result.failed.length, 1);
  assert.equal(result.failed[0]?.nodeKey, 'bad-pkg@1.0.0');
  assert.ok(result.failed[0]?.error instanceof IntegrityError);
  assert.equal(
    await fs.exists(`${PROJECT_ROOT}/node_modules/good-pkg`),
    true,
    'the good package must still succeed',
  );
  assert.equal(logger.hasEntry('error', 'failed to install'), true);
});

test('atomicity: a failed install never leaves anything at the final target path', async () => {
  const badNode = makeNode('doomed', '1.0.0', { integrity: 'sha512-wrong-on-purpose' });
  const graph = new DependencyGraph();
  graph.addNode(badNode);
  graph.addEdge({
    parent: 'root',
    child: nodeKey('doomed', '1.0.0'),
    requestedRange: '^1.0.0',
    dependencyType: 'prod',
  });

  const { fs, installer } = makeHarness({
    doomed: buildPackageMetadata('doomed', { '1.0.0': {} }),
  });

  const plan = {
    entries: [
      {
        nodeKey: 'doomed@1.0.0',
        name: 'doomed',
        version: '1.0.0',
        targetPath: 'node_modules/doomed',
        hoisted: true,
      },
    ],
  };
  const result = await installer.apply(graph, plan, { projectRoot: PROJECT_ROOT });

  assert.equal(result.failed.length, 1);
  assert.equal(
    await fs.exists(`${PROJECT_ROOT}/node_modules/doomed`),
    false,
    'a failed install must never leave anything at the real target path',
  );
});

test('extraction failure (not just download/cache failure) is also isolated per-entry and leaves no target path', async () => {
  const { graph, node } = makeSingleNodeSetup('flaky', '1.0.0');
  const { fs, cache, extractor, installer } = makeHarness({
    flaky: buildPackageMetadata('flaky', { '1.0.0': {} }),
  });

  // We don't know the exact cache path in advance, so pre-populate the
  // cache ourselves and mark THAT exact path to fail extraction.
  const bytes = defaultFakeTarballBytes('flaky', '1.0.0');
  const integrity = computeSha512Integrity(bytes);
  const cachedPath = await cache.put(integrity, bytes);
  extractor.failNextExtractFor(cachedPath);

  const plan = {
    entries: [
      {
        nodeKey: nodeKey(node.name, node.version),
        name: node.name,
        version: node.version,
        targetPath: 'node_modules/flaky',
        hoisted: true,
      },
    ],
  };
  const result = await installer.apply(graph, plan, { projectRoot: PROJECT_ROOT });

  assert.equal(result.installedCount, 0);
  assert.equal(result.failed.length, 1);
  assert.equal(await fs.exists(`${PROJECT_ROOT}/node_modules/flaky`), false);
});

test('the scratch directory is cleaned up after apply()', async () => {
  const { graph, node } = makeSingleNodeSetup('cleanup-check', '1.0.0');
  const { fs, installer } = makeHarness({
    'cleanup-check': buildPackageMetadata('cleanup-check', { '1.0.0': {} }),
  });

  const plan = {
    entries: [
      {
        nodeKey: nodeKey(node.name, node.version),
        name: node.name,
        version: node.version,
        targetPath: 'node_modules/cleanup-check',
        hoisted: true,
      },
    ],
  };
  await installer.apply(graph, plan, { projectRoot: PROJECT_ROOT });

  assert.equal(await fs.exists(`${PROJECT_ROOT}/node_modules/.yonghee-tmp`), false);
});

test('an empty layout plan installs nothing and reports no failures', async () => {
  const graph = new DependencyGraph();
  const { installer } = makeHarness({});

  const result = await installer.apply(graph, { entries: [] }, { projectRoot: PROJECT_ROOT });

  assert.equal(result.installedCount, 0);
  assert.equal(result.failed.length, 0);
});
