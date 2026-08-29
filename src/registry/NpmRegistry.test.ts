import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';

import { IntegrityError, PackageNotFoundError } from '../errors/index.js';
import { InMemoryFileSystem } from '../filesystem/index.js';
import { FakeNetworkClient } from '../network/index.js';
import { NpmRegistry } from './NpmRegistry.js';

const REGISTRY_URL = 'https://registry.npmjs.org';

/** A realistic (trimmed) real-npm-shaped metadata response for "left-pad". */
const LEFT_PAD_RESPONSE = JSON.stringify({
  name: 'left-pad',
  'dist-tags': { latest: '1.3.0' },
  versions: {
    '1.3.0': {
      name: 'left-pad',
      version: '1.3.0',
      dist: {
        tarball: 'https://registry.npmjs.org/left-pad/-/left-pad-1.3.0.tgz',
        integrity: 'sha512-fake-integrity-value',
        shasum: 'aaaa',
      },
    },
    '1.2.0': {
      name: 'left-pad',
      version: '1.2.0',
      dist: {
        tarball: 'https://registry.npmjs.org/left-pad/-/left-pad-1.2.0.tgz',
        integrity: 'sha512-fake-integrity-old',
      },
    },
  },
});

/** A response shaped like a package with real dependencies, for mapping coverage. */
const EXPRESS_LIKE_RESPONSE = JSON.stringify({
  name: 'express-like',
  'dist-tags': { latest: '5.0.0' },
  versions: {
    '5.0.0': {
      name: 'express-like',
      version: '5.0.0',
      dependencies: { 'body-parser-like': '^2.0.0' },
      devDependencies: { mocha: '^10.0.0' },
      optionalDependencies: {},
      peerDependencies: {},
      dist: {
        tarball: 'https://registry.npmjs.org/express-like/-/express-like-5.0.0.tgz',
        integrity: 'sha512-fake-express',
      },
    },
  },
});

function jsonResponse(
  status: number,
  body: string,
): { status: number; headers: Record<string, string>; body: Buffer } {
  return {
    status,
    headers: { 'content-type': 'application/json' },
    body: Buffer.from(body, 'utf8'),
  };
}

test('getPackageMetadata parses a real-shaped npm registry response', async () => {
  const network = new FakeNetworkClient();
  network.respondWith(`${REGISTRY_URL}/left-pad`, jsonResponse(200, LEFT_PAD_RESPONSE));
  const registry = new NpmRegistry(network, new InMemoryFileSystem(), {
    registryUrl: REGISTRY_URL,
  });

  const metadata = await registry.getPackageMetadata('left-pad');

  assert.equal(metadata.name, 'left-pad');
  assert.equal(metadata.distTags['latest'], '1.3.0');
  assert.ok('1.3.0' in metadata.versions);
  assert.ok('1.2.0' in metadata.versions);
});

test('getPackageMetadata maps dependencies, devDependencies, etc. correctly', async () => {
  const network = new FakeNetworkClient();
  network.respondWith(`${REGISTRY_URL}/express-like`, jsonResponse(200, EXPRESS_LIKE_RESPONSE));
  const registry = new NpmRegistry(network, new InMemoryFileSystem(), {
    registryUrl: REGISTRY_URL,
  });

  const metadata = await registry.getPackageMetadata('express-like');
  const version = metadata.versions['5.0.0'];

  assert.deepEqual(version?.dependencies, { 'body-parser-like': '^2.0.0' });
  assert.deepEqual(version?.devDependencies, { mocha: '^10.0.0' });
});

test('getPackageMetadata throws PackageNotFoundError on a 404', async () => {
  const network = new FakeNetworkClient();
  network.respondWith(`${REGISTRY_URL}/does-not-exist`, {
    status: 404,
    headers: {},
    body: Buffer.alloc(0),
  });
  const registry = new NpmRegistry(network, new InMemoryFileSystem(), {
    registryUrl: REGISTRY_URL,
  });

  await assert.rejects(() => registry.getPackageMetadata('does-not-exist'), PackageNotFoundError);
});

test('getPackageMetadata builds the correct URL for a scoped package name', async () => {
  const network = new FakeNetworkClient();
  network.respondWith(
    `${REGISTRY_URL}/@types%2Fnode`,
    jsonResponse(
      200,
      JSON.stringify({ name: '@types/node', 'dist-tags': { latest: '1.0.0' }, versions: {} }),
    ),
  );
  const registry = new NpmRegistry(network, new InMemoryFileSystem(), {
    registryUrl: REGISTRY_URL,
  });

  const metadata = await registry.getPackageMetadata('@types/node');
  assert.equal(metadata.name, '@types/node');
  assert.equal(network.requestCountFor(`${REGISTRY_URL}/@types%2Fnode`), 1);
});

test('getPackageVersion returns metadata for one specific version', async () => {
  const network = new FakeNetworkClient();
  network.respondWith(`${REGISTRY_URL}/left-pad`, jsonResponse(200, LEFT_PAD_RESPONSE));
  const registry = new NpmRegistry(network, new InMemoryFileSystem(), {
    registryUrl: REGISTRY_URL,
  });

  const version = await registry.getPackageVersion('left-pad', '1.2.0');
  assert.equal(version.version, '1.2.0');
});

test('getPackageVersion throws PackageNotFoundError for a version that was never published', async () => {
  const network = new FakeNetworkClient();
  network.respondWith(`${REGISTRY_URL}/left-pad`, jsonResponse(200, LEFT_PAD_RESPONSE));
  const registry = new NpmRegistry(network, new InMemoryFileSystem(), {
    registryUrl: REGISTRY_URL,
  });

  await assert.rejects(
    () => registry.getPackageVersion('left-pad', '99.0.0'),
    PackageNotFoundError,
  );
});

test('getTarballURL returns the dist.tarball URL', async () => {
  const network = new FakeNetworkClient();
  network.respondWith(`${REGISTRY_URL}/left-pad`, jsonResponse(200, LEFT_PAD_RESPONSE));
  const registry = new NpmRegistry(network, new InMemoryFileSystem(), {
    registryUrl: REGISTRY_URL,
  });

  const url = await registry.getTarballURL('left-pad', '1.3.0');
  assert.equal(url, 'https://registry.npmjs.org/left-pad/-/left-pad-1.3.0.tgz');
});

test('downloadPackage writes the tarball bytes and returns integrity when hashes match', async () => {
  const tarballBytes = Buffer.from('fake tarball content');
  const correctIntegrity = `sha512-${createHash('sha512').update(tarballBytes).digest('base64')}`;

  const metadataWithRealIntegrity = JSON.stringify({
    name: 'sample',
    'dist-tags': { latest: '1.0.0' },
    versions: {
      '1.0.0': {
        name: 'sample',
        version: '1.0.0',
        dist: { tarball: `${REGISTRY_URL}/sample/-/sample-1.0.0.tgz`, integrity: correctIntegrity },
      },
    },
  });

  const network = new FakeNetworkClient();
  network.respondWith(`${REGISTRY_URL}/sample`, jsonResponse(200, metadataWithRealIntegrity));
  network.respondWith(`${REGISTRY_URL}/sample/-/sample-1.0.0.tgz`, {
    status: 200,
    headers: {},
    body: tarballBytes,
  });

  const fs = new InMemoryFileSystem(['/tmp']);
  const registry = new NpmRegistry(network, fs, { registryUrl: REGISTRY_URL });

  const result = await registry.downloadPackage('sample', '1.0.0', '/tmp/sample-1.0.0.tgz');

  assert.equal(result.integrity, correctIntegrity);
  const written = await fs.readFile('/tmp/sample-1.0.0.tgz');
  assert.equal(written.toString('utf8'), 'fake tarball content');
});

test('downloadPackage throws IntegrityError when downloaded bytes do not match the advertised integrity', async () => {
  const metadataWithWrongIntegrity = JSON.stringify({
    name: 'tampered',
    'dist-tags': { latest: '1.0.0' },
    versions: {
      '1.0.0': {
        name: 'tampered',
        version: '1.0.0',
        dist: {
          tarball: `${REGISTRY_URL}/tampered/-/tampered-1.0.0.tgz`,
          integrity: 'sha512-this-does-not-match-anything',
        },
      },
    },
  });

  const network = new FakeNetworkClient();
  network.respondWith(`${REGISTRY_URL}/tampered`, jsonResponse(200, metadataWithWrongIntegrity));
  network.respondWith(`${REGISTRY_URL}/tampered/-/tampered-1.0.0.tgz`, {
    status: 200,
    headers: {},
    body: Buffer.from('actual bytes differ from what integrity promised'),
  });

  const fs = new InMemoryFileSystem(['/tmp']);
  const registry = new NpmRegistry(network, fs, { registryUrl: REGISTRY_URL });

  await assert.rejects(
    () => registry.downloadPackage('tampered', '1.0.0', '/tmp/tampered-1.0.0.tgz'),
    IntegrityError,
  );

  // Critically: the corrupted file must NOT be written to disk.
  assert.equal(await fs.exists('/tmp/tampered-1.0.0.tgz'), false);
});

test('downloadPackage computes and returns integrity when the registry provided none (legacy shasum-only package)', async () => {
  const bytes = Buffer.from('legacy package bytes');
  const metadataNoIntegrity = JSON.stringify({
    name: 'legacy-pkg',
    'dist-tags': { latest: '0.1.0' },
    versions: {
      '0.1.0': {
        name: 'legacy-pkg',
        version: '0.1.0',
        dist: { tarball: `${REGISTRY_URL}/legacy-pkg/-/legacy-pkg-0.1.0.tgz`, shasum: 'deadbeef' },
      },
    },
  });

  const network = new FakeNetworkClient();
  network.respondWith(`${REGISTRY_URL}/legacy-pkg`, jsonResponse(200, metadataNoIntegrity));
  network.respondWith(`${REGISTRY_URL}/legacy-pkg/-/legacy-pkg-0.1.0.tgz`, {
    status: 200,
    headers: {},
    body: bytes,
  });

  const fs = new InMemoryFileSystem(['/tmp']);
  const registry = new NpmRegistry(network, fs, { registryUrl: REGISTRY_URL });

  const result = await registry.downloadPackage('legacy-pkg', '0.1.0', '/tmp/legacy-pkg-0.1.0.tgz');
  const expected = `sha512-${createHash('sha512').update(bytes).digest('base64')}`;
  assert.equal(result.integrity, expected);
});

test('a version entry missing dist.tarball is skipped rather than crashing metadata parsing', async () => {
  const malformed = JSON.stringify({
    name: 'partially-broken',
    'dist-tags': { latest: '2.0.0' },
    versions: {
      '1.0.0': { name: 'partially-broken', version: '1.0.0' /* no dist at all */ },
      '2.0.0': {
        name: 'partially-broken',
        version: '2.0.0',
        dist: {
          tarball: `${REGISTRY_URL}/partially-broken/-/partially-broken-2.0.0.tgz`,
          integrity: 'sha512-x',
        },
      },
    },
  });

  const network = new FakeNetworkClient();
  network.respondWith(`${REGISTRY_URL}/partially-broken`, jsonResponse(200, malformed));
  const registry = new NpmRegistry(network, new InMemoryFileSystem(), {
    registryUrl: REGISTRY_URL,
  });

  const metadata = await registry.getPackageMetadata('partially-broken');
  assert.equal('1.0.0' in metadata.versions, false);
  assert.equal('2.0.0' in metadata.versions, true);
});
