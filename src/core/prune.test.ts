import assert from 'node:assert/strict';
import { test } from 'node:test';

import { InMemoryFileSystem } from '../filesystem/index.js';
import { pruneNodeModules } from './prune.js';

const ROOT = '/project';

async function makeProject(files: string[]): Promise<InMemoryFileSystem> {
  const fs = new InMemoryFileSystem([ROOT]);
  for (const file of files) {
    const absolute = `${ROOT}/${file}`;
    await fs.mkdir(absolute.slice(0, absolute.lastIndexOf('/')), { recursive: true });
    await fs.writeFile(absolute, 'x');
  }
  return fs;
}

test('removes packages not in the keep set and reports them', async () => {
  const fs = await makeProject([
    'node_modules/keep/package.json',
    'node_modules/stale/package.json',
  ]);

  const removed = await pruneNodeModules(fs, ROOT, new Set(['node_modules/keep']));

  assert.deepEqual(removed, ['node_modules/stale']);
  assert.equal(await fs.exists(`${ROOT}/node_modules/keep/package.json`), true);
  assert.equal(await fs.exists(`${ROOT}/node_modules/stale`), false);
});

test('descends into a kept package to prune stale nested copies, keeping nested ones that are wanted', async () => {
  const fs = await makeProject([
    'node_modules/b/package.json',
    'node_modules/b/node_modules/c/package.json',
    'node_modules/b/node_modules/old/package.json',
  ]);

  const removed = await pruneNodeModules(
    fs,
    ROOT,
    new Set(['node_modules/b', 'node_modules/b/node_modules/c']),
  );

  assert.deepEqual(removed, ['node_modules/b/node_modules/old']);
  assert.equal(await fs.exists(`${ROOT}/node_modules/b/node_modules/c/package.json`), true);
});

test('never looks inside a kept package other than its node_modules', async () => {
  const fs = await makeProject(['node_modules/a/lib/deep/file.js', 'node_modules/a/package.json']);

  const removed = await pruneNodeModules(fs, ROOT, new Set(['node_modules/a']));

  assert.deepEqual(removed, []);
  assert.equal(await fs.exists(`${ROOT}/node_modules/a/lib/deep/file.js`), true);
});

test('removes a scope directory once its last package is pruned, but keeps it while a sibling remains', async () => {
  const fs = await makeProject([
    'node_modules/@gone/only/package.json',
    'node_modules/@kept/stale/package.json',
    'node_modules/@kept/live/package.json',
  ]);

  const removed = await pruneNodeModules(fs, ROOT, new Set(['node_modules/@kept/live']));

  assert.deepEqual(removed.sort(), ['node_modules/@gone/only', 'node_modules/@kept/stale']);
  assert.equal(await fs.exists(`${ROOT}/node_modules/@gone`), false);
  assert.equal(await fs.exists(`${ROOT}/node_modules/@kept/live/package.json`), true);
});

test('leaves dot-entries and loose files alone', async () => {
  const fs = await makeProject([
    'node_modules/.bin/tool',
    'node_modules/.yonghee-tmp/scratch/file',
    'node_modules/.package-lock.json',
    'node_modules/README.txt',
    'node_modules/stale/package.json',
  ]);

  const removed = await pruneNodeModules(fs, ROOT, new Set());

  assert.deepEqual(removed, ['node_modules/stale']);
  assert.equal(await fs.exists(`${ROOT}/node_modules/.bin/tool`), true);
  assert.equal(await fs.exists(`${ROOT}/node_modules/.yonghee-tmp/scratch/file`), true);
  assert.equal(await fs.exists(`${ROOT}/node_modules/README.txt`), true);
});

test('a project with no node_modules is a no-op', async () => {
  const fs = await makeProject(['package.json']);
  assert.deepEqual(await pruneNodeModules(fs, ROOT, new Set()), []);
});

test('an empty keep set removes every package', async () => {
  const fs = await makeProject(['node_modules/a/package.json', 'node_modules/b/package.json']);
  const removed = await pruneNodeModules(fs, ROOT, new Set());
  assert.deepEqual(removed.sort(), ['node_modules/a', 'node_modules/b']);
});
