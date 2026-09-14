import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';

import { PackageNotFoundError } from '../errors/index.js';
import { InMemoryFileSystem } from '../filesystem/index.js';
import { FakeRegistry } from './FakeRegistry.js';
import {
  buildConflictScenarioFixtures,
  buildPackageMetadata,
  buildLinearChainFixtures,
} from './fixtures.js';

test('getPackageMetadata returns seeded metadata for a known package', async () => {
  const registry = new FakeRegistry(buildConflictScenarioFixtures());
  const metadata = await registry.getPackageMetadata('a');

  assert.equal(metadata.name, 'a');
  assert.ok('1.0.0' in metadata.versions);
});

test('getPackageMetadata throws PackageNotFoundError for an unknown package', async () => {
  const registry = new FakeRegistry();
  await assert.rejects(
    () => registry.getPackageMetadata('does-not-exist'),
    (error: unknown) => {
      assert.ok(error instanceof PackageNotFoundError);
      assert.equal(error.code, 'PACKAGE_NOT_FOUND');
      return true;
    },
  );
});

test('getPackageVersion returns metadata for one specific version', async () => {
  const registry = new FakeRegistry(buildConflictScenarioFixtures());
  const version = await registry.getPackageVersion('b', '2.0.0');

  assert.equal(version.version, '2.0.0');
  assert.deepEqual(version.dependencies, { c: '^1.0.0' });
});

test('getPackageVersion throws PackageNotFoundError for a version that was never published', async () => {
  const registry = new FakeRegistry(buildConflictScenarioFixtures());
  await assert.rejects(() => registry.getPackageVersion('a', '99.0.0'), PackageNotFoundError);
});

test('getPackageVersion throws PackageNotFoundError (not a generic error) for an unknown package name', async () => {
  const registry = new FakeRegistry();
  await assert.rejects(() => registry.getPackageVersion('ghost', '1.0.0'), PackageNotFoundError);
});

test('getTarballURL returns the dist.tarball URL for a version', async () => {
  const registry = new FakeRegistry(buildConflictScenarioFixtures());
  const url = await registry.getTarballURL('c', '2.0.0');
  assert.match(url, /c-2\.0\.0\.tgz$/);
});

test('downloadPackage returns the REAL computed integrity of the written bytes, not the fixture placeholder', async () => {
  // This is a deliberate fix (see FakeRegistry.ts's downloadPackage doc
  // comment): the fixture's declared dist.integrity is an arbitrary
  // placeholder string with no relation to the actual fake tarball
  // bytes FakeRegistry writes, so returning it verbatim would make
  // every downstream integrity check either silently wrong or
  // spuriously throw. The real hash is what must come back.
  const registry = new FakeRegistry(buildConflictScenarioFixtures());
  const result = await registry.downloadPackage('c', '2.0.0', '/tmp/whatever.tgz');

  const expectedContent = Buffer.from('fake-tarball-contents:c@2.0.0', 'utf8');
  const expectedIntegrity = `sha512-${createHash('sha512').update(expectedContent).digest('base64')}`;
  assert.equal(result.integrity, expectedIntegrity);
  assert.notEqual(result.integrity, 'sha512-fake-c-2.0.0'); // NOT the arbitrary fixture placeholder
});

test('downloadPackage writes placeholder content via an injected FileSystem when provided', async () => {
  const fs = new InMemoryFileSystem(['/tmp']);
  const registry = new FakeRegistry(buildConflictScenarioFixtures(), { fileSystem: fs });

  await registry.downloadPackage('c', '2.0.0', '/tmp/c-2.0.0.tgz');

  assert.equal(await fs.exists('/tmp/c-2.0.0.tgz'), true);
  const content = (await fs.readFile('/tmp/c-2.0.0.tgz')).toString('utf8');
  assert.match(content, /c@2\.0\.0/);
});

test('downloadPackage does not throw when no FileSystem was injected', async () => {
  const registry = new FakeRegistry(buildConflictScenarioFixtures());
  const result = await registry.downloadPackage('c', '2.0.0', '/tmp/c-2.0.0.tgz');
  assert.ok(result.integrity.startsWith('sha512-'));
});

test('setTarballContent overrides the bytes written and the returned integrity matches them', async () => {
  const fs = new InMemoryFileSystem(['/tmp']);
  const registry = new FakeRegistry(buildConflictScenarioFixtures(), { fileSystem: fs });
  const realBytes = Buffer.from('a real gzipped tarball would go here', 'utf8');
  registry.setTarballContent('c', '2.0.0', realBytes);

  const result = await registry.downloadPackage('c', '2.0.0', '/tmp/c-2.0.0.tgz');

  const expectedIntegrity = `sha512-${createHash('sha512').update(realBytes).digest('base64')}`;
  assert.equal(result.integrity, expectedIntegrity);
  assert.equal(
    (await fs.readFile('/tmp/c-2.0.0.tgz')).toString('utf8'),
    realBytes.toString('utf8'),
  );
});

test('metadataRequestLog records every getPackageMetadata call in order', async () => {
  const registry = new FakeRegistry(buildLinearChainFixtures());

  await registry.getPackageMetadata('chain-a');
  await registry.getPackageMetadata('chain-b');
  await registry.getPackageMetadata('chain-a'); // requested again

  assert.deepEqual(registry.metadataRequestLog, ['chain-a', 'chain-b', 'chain-a']);
  assert.equal(registry.requestCountFor('chain-a'), 2);
  assert.equal(registry.requestCountFor('chain-b'), 1);
  assert.equal(registry.requestCountFor('chain-c'), 0);
});

test('getPackageVersion calls also count toward metadataRequestLog (it fetches metadata internally)', async () => {
  const registry = new FakeRegistry(buildLinearChainFixtures());
  await registry.getPackageVersion('chain-a', '1.0.0');
  assert.equal(registry.requestCountFor('chain-a'), 1);
});

test('seed() adds a package after construction', async () => {
  const registry = new FakeRegistry();
  registry.seed(buildPackageMetadata('late-arrival', { '1.0.0': {} }));

  const metadata = await registry.getPackageMetadata('late-arrival');
  assert.equal(metadata.name, 'late-arrival');
});

test('seed() can replace an already-seeded package', async () => {
  const registry = new FakeRegistry(buildLinearChainFixtures());
  registry.seed(buildPackageMetadata('chain-c', { '1.0.0': {}, '2.0.0': {} }));

  const metadata = await registry.getPackageMetadata('chain-c');
  assert.deepEqual(Object.keys(metadata.versions).sort(), ['1.0.0', '2.0.0']);
});

test('buildPackageMetadata auto-generates dist info and defaults "latest" to the last version key', () => {
  const metadata = buildPackageMetadata('foo', { '1.0.0': {}, '2.0.0': {} });
  assert.equal(metadata.distTags['latest'], '2.0.0');
  assert.equal(metadata.versions['1.0.0']?.dist.integrity, 'sha512-fake-foo-1.0.0');
});

test('buildPackageMetadata respects an explicit "latest" override', () => {
  const metadata = buildPackageMetadata(
    'foo',
    { '1.0.0': {}, '2.0.0-beta.1': {} },
    { latest: '1.0.0' },
  );
  assert.equal(metadata.distTags['latest'], '1.0.0');
});
