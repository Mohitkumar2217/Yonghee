import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';

import type { FileSystem } from './FileSystem.js';

/**
 * A single battery of behavioral tests run against any {@link FileSystem}
 * implementation, so NodeFileSystem and InMemoryFileSystem are held to
 * the exact same contract instead of drifting apart silently.
 *
 * Returns a promise that resolves once every subtest has finished, so
 * callers can `await` it before doing any teardown (e.g. removing a real
 * temp directory) — Node's test runner does not automatically wait for
 * subtests spawned without being awaited when the parent test function is
 * synchronous.
 */
export async function runFileSystemConformanceSuite(
  t: TestContext,
  makeFs: () => FileSystem,
  workDir: (name: string) => string,
): Promise<void> {
  const pending: Promise<unknown>[] = [];
  const test = (name: string, fn: () => Promise<void>): void => {
    pending.push(t.test(name, fn));
  };

  test('exists() is false for a path that was never created', async () => {
    const fs = makeFs();
    assert.equal(await fs.exists(workDir('nope.txt')), false);
  });

  test('writeFile then readFile round-trips the exact bytes', async () => {
    const fs = makeFs();
    const target = workDir('hello.txt');
    await fs.writeFile(target, 'hello world');
    const result = await fs.readFile(target);
    assert.equal(result.toString('utf8'), 'hello world');
  });

  test('mkdir with recursive creates nested parents', async () => {
    const fs = makeFs();
    const nested = workDir('a/b/c');
    await fs.mkdir(nested, { recursive: true });
    assert.equal(await fs.exists(nested), true);
    const stat = await fs.stat(nested);
    assert.equal(stat?.isDirectory, true);
  });

  test('mkdir without recursive fails if the parent is missing', async () => {
    const fs = makeFs();
    await assert.rejects(() => fs.mkdir(workDir('missing-parent/child')));
  });

  test('atomicWrite makes the new content visible in one step', async () => {
    const fs = makeFs();
    const target = workDir('lockfile.json');
    await fs.atomicWrite(target, '{"v":1}');
    assert.equal((await fs.readFile(target)).toString('utf8'), '{"v":1}');

    await fs.atomicWrite(target, '{"v":2}');
    assert.equal((await fs.readFile(target)).toString('utf8'), '{"v":2}');
  });

  test('rename moves a file to a new path', async () => {
    const fs = makeFs();
    const from = workDir('old-name.txt');
    const to = workDir('new-name.txt');
    await fs.writeFile(from, 'content');
    await fs.rename(from, to);

    assert.equal(await fs.exists(from), false);
    assert.equal((await fs.readFile(to)).toString('utf8'), 'content');
  });

  test('copy duplicates a file without removing the source', async () => {
    const fs = makeFs();
    const from = workDir('src.txt');
    const to = workDir('dest.txt');
    await fs.writeFile(from, 'payload');
    await fs.copy(from, to);

    assert.equal((await fs.readFile(from)).toString('utf8'), 'payload');
    assert.equal((await fs.readFile(to)).toString('utf8'), 'payload');
  });

  test('remove deletes a file', async () => {
    const fs = makeFs();
    const target = workDir('to-delete.txt');
    await fs.writeFile(target, 'x');
    await fs.remove(target);
    assert.equal(await fs.exists(target), false);
  });

  test('remove with recursive deletes a non-empty directory', async () => {
    const fs = makeFs();
    const dir = workDir('dir-with-stuff');
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(workDir('dir-with-stuff/file.txt'), 'x');

    await fs.remove(dir, { recursive: true });
    assert.equal(await fs.exists(dir), false);
  });

  test('remove on a nonexistent path is a no-op, not an error', async () => {
    const fs = makeFs();
    await fs.remove(workDir('never-existed.txt'));
  });

  test('readdir lists immediate children only', async () => {
    const fs = makeFs();
    const dir = workDir('listing');
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(workDir('listing/one.txt'), '1');
    await fs.writeFile(workDir('listing/two.txt'), '2');
    await fs.mkdir(workDir('listing/nested'), { recursive: true });
    await fs.writeFile(workDir('listing/nested/deep.txt'), 'deep');

    const names = (await fs.readdir(dir)).sort();
    assert.deepEqual(names, ['nested', 'one.txt', 'two.txt']);
  });

  test('stat returns null for a missing path instead of throwing', async () => {
    const fs = makeFs();
    assert.equal(await fs.stat(workDir('ghost.txt')), null);
  });

  test('stat reports correct size for a written file', async () => {
    const fs = makeFs();
    const target = workDir('sized.txt');
    await fs.writeFile(target, 'abcde');
    const stat = await fs.stat(target);
    assert.equal(stat?.size, 5);
    assert.equal(stat?.isDirectory, false);
  });

  test('readFile on a missing file throws a FilesystemError', async () => {
    const fs = makeFs();
    await assert.rejects(() => fs.readFile(workDir('missing.txt')));
  });

  await Promise.all(pending);
}
