import assert from 'node:assert/strict';
import { test } from 'node:test';

import { IntegrityError } from '../errors/index.js';
import { InMemoryFileSystem } from '../filesystem/index.js';
import { computeSha512Integrity } from '../security/index.js';
import { FileSystemCache } from './FileSystemCache.js';

const CACHE_DIR = '/cache';

function makeCache(): { cache: FileSystemCache; fs: InMemoryFileSystem } {
  const fs = new InMemoryFileSystem([CACHE_DIR]);
  const cache = new FileSystemCache(fs, { cacheDir: CACHE_DIR });
  return { cache, fs };
}

test('get() on a never-cached integrity returns null', async () => {
  const { cache } = makeCache();
  const result = await cache.get('sha512-does-not-exist');
  assert.equal(result, null);
});

test('getPath() on a never-cached integrity returns null', async () => {
  const { cache } = makeCache();
  const result = await cache.getPath('sha512-does-not-exist');
  assert.equal(result, null);
});

test('put() then get() round-trips the exact bytes', async () => {
  const { cache } = makeCache();
  const data = Buffer.from('tarball contents here', 'utf8');
  const integrity = computeSha512Integrity(data);

  await cache.put(integrity, data);
  const result = await cache.get(integrity);

  assert.ok(result);
  assert.equal(result.toString('utf8'), 'tarball contents here');
});

test('put() then getPath() returns a real path that actually contains the data', async () => {
  const { cache, fs } = makeCache();
  const data = Buffer.from('path lookup test', 'utf8');
  const integrity = computeSha512Integrity(data);

  const storedPath = await cache.put(integrity, data);
  const retrievedPath = await cache.getPath(integrity);

  assert.equal(retrievedPath, storedPath);
  assert.equal((await fs.readFile(storedPath)).toString('utf8'), 'path lookup test');
});

test('put() throws IntegrityError when the data does not actually match the claimed integrity', async () => {
  const { cache } = makeCache();
  const data = Buffer.from('real content', 'utf8');
  const wrongIntegrity = 'sha512-thisIsNotTheRealHashAtAll';

  await assert.rejects(() => cache.put(wrongIntegrity, data), IntegrityError);
});

test('put() with mismatched integrity does not leave a corrupt entry behind', async () => {
  const { cache } = makeCache();
  const data = Buffer.from('real content', 'utf8');
  const wrongIntegrity = 'sha512-thisIsNotTheRealHashAtAll';

  await assert.rejects(() => cache.put(wrongIntegrity, data));
  // Since put() validates BEFORE writing, nothing should be retrievable
  // under either the correct or the claimed-but-wrong key.
  assert.equal(await cache.get(wrongIntegrity), null);
  assert.equal(await cache.get(computeSha512Integrity(data)), null);
});

test('put() is idempotent: storing the same content twice succeeds and both calls return the same path', async () => {
  const { cache } = makeCache();
  const data = Buffer.from('same content twice', 'utf8');
  const integrity = computeSha512Integrity(data);

  const firstPath = await cache.put(integrity, data);
  const secondPath = await cache.put(integrity, data);

  assert.equal(firstPath, secondPath);
  assert.equal((await cache.get(integrity))?.toString('utf8'), 'same content twice');
});

test('corruption detection: a tampered cache entry is evicted and reported as a miss', async () => {
  const { cache, fs } = makeCache();
  const data = Buffer.from('original, trustworthy content', 'utf8');
  const integrity = computeSha512Integrity(data);

  const storedPath = await cache.put(integrity, data);

  // Simulate corruption by writing different bytes directly to the
  // stored path, bypassing the Cache API entirely (as disk corruption
  // or a bad actor might).
  await fs.writeFile(storedPath, 'tampered bytes that do not match the hash');

  const result = await cache.get(integrity);
  assert.equal(result, null, 'corrupted entry should be reported as a cache miss');

  // The corrupt file should actually be gone, not just ignored.
  assert.equal(await fs.exists(storedPath), false);
});

test('corruption detection via getPath() also evicts before returning null', async () => {
  const { cache, fs } = makeCache();
  const data = Buffer.from('another trustworthy blob', 'utf8');
  const integrity = computeSha512Integrity(data);
  const storedPath = await cache.put(integrity, data);

  await fs.writeFile(storedPath, 'corrupted');

  assert.equal(await cache.getPath(integrity), null);
  assert.equal(await fs.exists(storedPath), false);
});

test('after eviction, the same integrity can be put() again successfully', async () => {
  const { cache, fs } = makeCache();
  const data = Buffer.from('resilient content', 'utf8');
  const integrity = computeSha512Integrity(data);
  const storedPath = await cache.put(integrity, data);

  await fs.writeFile(storedPath, 'corrupted');
  assert.equal(await cache.get(integrity), null); // evicted

  await cache.put(integrity, data); // re-store
  assert.equal((await cache.get(integrity))?.toString('utf8'), 'resilient content');
});

test('sharding: the storage path includes a 2-character shard directory derived from the hash', async () => {
  const { cache } = makeCache();
  const data = Buffer.from('sharding check', 'utf8');
  const integrity = computeSha512Integrity(data);

  const storedPath = await cache.put(integrity, data);

  // Path shape: <cacheDir>/store/sha512/<2 hex chars>/<126 hex chars>
  // Split on either '/' or '\' to be cross-platform compatible
  const parts = storedPath.split(/[/\\]/).filter(Boolean);
  const shaIndex = parts.indexOf('sha512');
  assert.ok(shaIndex >= 0);
  const shard = parts[shaIndex + 1];
  const rest = parts[shaIndex + 2];
  assert.equal(shard?.length, 2);
  assert.equal(rest?.length, 126); // 128 hex chars total for SHA-512, minus the 2-char shard
  assert.match(shard ?? '', /^[0-9a-f]{2}$/);
});

test('two different contents land in different storage paths', async () => {
  const { cache } = makeCache();
  const dataA = Buffer.from('content A', 'utf8');
  const dataB = Buffer.from('content B', 'utf8');

  const pathA = await cache.put(computeSha512Integrity(dataA), dataA);
  const pathB = await cache.put(computeSha512Integrity(dataB), dataB);

  assert.notEqual(pathA, pathB);
});

test('stats() on an empty/never-used cache returns zeros without throwing', async () => {
  const { cache } = makeCache();
  const stats = await cache.stats();
  assert.deepEqual(stats, { entryCount: 0, totalBytes: 0 });
});

test('stats() correctly counts entries and total bytes across multiple puts', async () => {
  const { cache } = makeCache();
  const entries = ['first entry', 'second, a bit longer', 'third'];
  let expectedBytes = 0;

  for (const content of entries) {
    const data = Buffer.from(content, 'utf8');
    expectedBytes += data.byteLength;
    await cache.put(computeSha512Integrity(data), data);
  }

  const stats = await cache.stats();
  assert.equal(stats.entryCount, 3);
  assert.equal(stats.totalBytes, expectedBytes);
});

test('stats() does not double-count when the same content is put() more than once', async () => {
  const { cache } = makeCache();
  const data = Buffer.from('duplicate content', 'utf8');
  const integrity = computeSha512Integrity(data);

  await cache.put(integrity, data);
  await cache.put(integrity, data);

  const stats = await cache.stats();
  assert.equal(stats.entryCount, 1);
});

test('clear() removes every entry and stats() reflects an empty cache afterward', async () => {
  const { cache } = makeCache();
  const data = Buffer.from('will be cleared', 'utf8');
  const integrity = computeSha512Integrity(data);
  await cache.put(integrity, data);

  assert.equal((await cache.stats()).entryCount, 1);

  await cache.clear();

  assert.deepEqual(await cache.stats(), { entryCount: 0, totalBytes: 0 });
  assert.equal(await cache.get(integrity), null);
});

test('clear() on an already-empty cache does not throw', async () => {
  const { cache } = makeCache();
  await cache.clear();
  await cache.clear();
});
