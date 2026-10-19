import assert from 'node:assert/strict';
import { test } from 'node:test';

import { LockfileError } from '../errors/index.js';
import { InMemoryFileSystem } from '../filesystem/index.js';
import { FakeLogger } from '../logging/index.js';
import { makeManifest } from '../manifest/testHelpers.js';
import { FakeRegistry } from '../registry/FakeRegistry.js';
import { buildConflictScenarioFixtures, buildPackageMetadata } from '../registry/fixtures.js';
import { Resolver } from '../resolver/index.js';
import { canonicalStringify, computeManifestHash } from './manifestHash.js';
import { generateLockfile, isLockfileStale, reconcileLockfile } from './generate.js';
import { LockfileReader } from './LockfileReader.js';
import { LockfileWriter } from './LockfileWriter.js';
import { CURRENT_LOCKFILE_VERSION } from './types.js';

async function resolveConflictScenario() {
  const manifest = makeManifest({ dependencies: { a: '^1.0.0' } });
  const registry = new FakeRegistry(buildConflictScenarioFixtures());
  const graph = await new Resolver(registry, new FakeLogger()).resolve(manifest);
  return { manifest, graph };
}

test('computeManifestHash is stable for the same manifest', () => {
  const m = makeManifest({ dependencies: { a: '^1.0.0' } });
  assert.equal(computeManifestHash(m), computeManifestHash(m));
});

test('computeManifestHash ignores dependency key order', () => {
  const a = makeManifest({ dependencies: { x: '^1.0.0', y: '^2.0.0' } });
  const b = makeManifest({ dependencies: { y: '^2.0.0', x: '^1.0.0' } });
  assert.equal(computeManifestHash(a), computeManifestHash(b));
});

test('computeManifestHash changes when a dependency range changes', () => {
  const a = makeManifest({ dependencies: { x: '^1.0.0' } });
  const b = makeManifest({ dependencies: { x: '^2.0.0' } });
  assert.notEqual(computeManifestHash(a), computeManifestHash(b));
});

test('computeManifestHash ignores scripts', () => {
  const a = makeManifest({ dependencies: { x: '^1.0.0' }, scripts: { build: 'tsc' } });
  const b = makeManifest({ dependencies: { x: '^1.0.0' }, scripts: { build: 'something else' } });
  assert.equal(computeManifestHash(a), computeManifestHash(b));
});

test('generateLockfile records every resolved package, including both conflicting c versions', async () => {
  const { manifest, graph } = await resolveConflictScenario();
  const lock = generateLockfile(graph, manifest);

  assert.equal(lock.lockfileVersion, CURRENT_LOCKFILE_VERSION);
  assert.equal(lock.rootManifestHash, computeManifestHash(manifest));
  assert.deepEqual(Object.keys(lock.packages).sort(), ['a@1.0.0', 'b@2.0.0', 'c@1.5.0', 'c@2.3.0']);
  assert.deepEqual(lock.dependencyTree, { a: 'a@1.0.0' });
});

test('generateLockfile records requested ranges as dependencies, keyed by dependency name', async () => {
  const { manifest, graph } = await resolveConflictScenario();
  const lock = generateLockfile(graph, manifest);

  assert.deepEqual(lock.packages['a@1.0.0']?.dependencies, { b: '^2.0.0', c: '^2.0.0' });
  assert.deepEqual(lock.packages['b@2.0.0']?.dependencies, { c: '^1.0.0' });
  assert.equal(lock.packages['c@2.3.0']?.dependencies, undefined);
});

test('generateLockfile marks devOnly packages with dev: true and omits the flag otherwise', async () => {
  const registry = new FakeRegistry({
    runner: buildPackageMetadata('runner', { '1.0.0': {} }),
    lib: buildPackageMetadata('lib', { '1.0.0': {} }),
  });
  const manifest = makeManifest({
    dependencies: { lib: '^1.0.0' },
    devDependencies: { runner: '^1.0.0' },
  });
  const graph = await new Resolver(registry, new FakeLogger()).resolve(manifest);
  const lock = generateLockfile(graph, manifest);

  assert.equal(lock.packages['runner@1.0.0']?.dev, true);
  assert.equal(lock.packages['lib@1.0.0']?.dev, undefined);
});

test('canonicalStringify sorts keys recursively and ends with a newline', () => {
  const out = canonicalStringify({ b: 1, a: { d: 2, c: 3 } });
  assert.equal(out, '{\n  "a": {\n    "c": 3,\n    "d": 2\n  },\n  "b": 1\n}\n');
});

test('canonicalStringify gives identical bytes for differently-ordered equal objects', () => {
  assert.equal(
    canonicalStringify({ a: 1, b: { x: 1, y: 2 } }),
    canonicalStringify({ b: { y: 2, x: 1 }, a: 1 }),
  );
});

test('reproducibility: resolving twice and serializing yields byte-identical lockfiles', async () => {
  const first = await resolveConflictScenario();
  const second = await resolveConflictScenario();
  assert.equal(
    canonicalStringify(generateLockfile(first.graph, first.manifest)),
    canonicalStringify(generateLockfile(second.graph, second.manifest)),
  );
});

test('write then read round-trips the lockfile exactly', async () => {
  const { manifest, graph } = await resolveConflictScenario();
  const lock = generateLockfile(graph, manifest);
  const fs = new InMemoryFileSystem(['/project']);

  await new LockfileWriter(fs).write('/project/yonghee-lock.json', lock);
  const read = await new LockfileReader(fs).read('/project/yonghee-lock.json');

  assert.deepEqual(read, lock);
});

test('read returns null when no lockfile exists', async () => {
  const fs = new InMemoryFileSystem(['/project']);
  assert.equal(await new LockfileReader(fs).read('/project/yonghee-lock.json'), null);
});

test('read throws LockfileError on malformed JSON', async () => {
  const fs = new InMemoryFileSystem(['/project']);
  await fs.writeFile('/project/yonghee-lock.json', '{ not json');
  await assert.rejects(
    () => new LockfileReader(fs).read('/project/yonghee-lock.json'),
    LockfileError,
  );
});

test('read throws LockfileError when lockfileVersion is missing', async () => {
  const fs = new InMemoryFileSystem(['/project']);
  await fs.writeFile('/project/yonghee-lock.json', JSON.stringify({ packages: {} }));
  await assert.rejects(
    () => new LockfileReader(fs).read('/project/yonghee-lock.json'),
    LockfileError,
  );
});

test('read rejects a lockfile from a newer version of yonghee', async () => {
  const fs = new InMemoryFileSystem(['/project']);
  await fs.writeFile(
    '/project/yonghee-lock.json',
    JSON.stringify({
      lockfileVersion: 999,
      rootManifestHash: 'x',
      packages: {},
      dependencyTree: {},
    }),
  );
  await assert.rejects(
    () => new LockfileReader(fs).read('/project/yonghee-lock.json'),
    (error: unknown) => {
      assert.ok(error instanceof LockfileError);
      assert.match(error.message, /newer version/);
      return true;
    },
  );
});

test('read rejects a package entry missing integrity', async () => {
  const fs = new InMemoryFileSystem(['/project']);
  await fs.writeFile(
    '/project/yonghee-lock.json',
    JSON.stringify({
      lockfileVersion: CURRENT_LOCKFILE_VERSION,
      rootManifestHash: 'x',
      packages: { 'a@1.0.0': { version: '1.0.0', resolved: 'https://x/a.tgz' } },
      dependencyTree: {},
    }),
  );
  await assert.rejects(
    () => new LockfileReader(fs).read('/project/yonghee-lock.json'),
    LockfileError,
  );
});

test('read rejects a dependencyTree entry pointing at an unknown package', async () => {
  const fs = new InMemoryFileSystem(['/project']);
  await fs.writeFile(
    '/project/yonghee-lock.json',
    JSON.stringify({
      lockfileVersion: CURRENT_LOCKFILE_VERSION,
      rootManifestHash: 'x',
      packages: {},
      dependencyTree: { ghost: 'ghost@1.0.0' },
    }),
  );
  await assert.rejects(
    () => new LockfileReader(fs).read('/project/yonghee-lock.json'),
    LockfileError,
  );
});

test('writer leaves no temp files behind after a successful write', async () => {
  const { manifest, graph } = await resolveConflictScenario();
  const fs = new InMemoryFileSystem(['/project']);
  await new LockfileWriter(fs).write(
    '/project/yonghee-lock.json',
    generateLockfile(graph, manifest),
  );
  assert.deepEqual(await fs.readdir('/project'), ['yonghee-lock.json']);
});

test('isLockfileStale is false for an unchanged manifest and true after a range change', async () => {
  const { manifest, graph } = await resolveConflictScenario();
  const lock = generateLockfile(graph, manifest);

  assert.equal(isLockfileStale(lock, manifest), false);
  assert.equal(isLockfileStale(lock, makeManifest({ dependencies: { a: '^2.0.0' } })), true);
});

test('reconcileLockfile reports isNew when there is no existing lockfile', async () => {
  const { manifest, graph } = await resolveConflictScenario();
  const result = reconcileLockfile(null, graph, manifest);
  assert.equal(result.isNew, true);
  assert.equal(result.isStale, false);
});

test('reconcileLockfile reports stale when the manifest changed, and always returns a fresh lockfile', async () => {
  const { manifest, graph } = await resolveConflictScenario();
  const old = generateLockfile(graph, makeManifest({ dependencies: { a: '^0.9.0' } }));

  const result = reconcileLockfile(old, graph, manifest);

  assert.equal(result.isNew, false);
  assert.equal(result.isStale, true);
  assert.equal(result.lockfile.rootManifestHash, computeManifestHash(manifest));
});

test('reconcileLockfile reports not stale when nothing changed', async () => {
  const { manifest, graph } = await resolveConflictScenario();
  const result = reconcileLockfile(generateLockfile(graph, manifest), graph, manifest);
  assert.equal(result.isStale, false);
});
