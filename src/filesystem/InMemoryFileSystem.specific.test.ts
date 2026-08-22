import assert from 'node:assert/strict';
import { test } from 'node:test';

import { InMemoryFileSystem } from './InMemoryFileSystem.js';

test('seedDirs pre-creates a directory and its ancestors', async () => {
  const fs = new InMemoryFileSystem(['/a/b/c']);

  assert.equal(await fs.exists('/a'), true);
  assert.equal(await fs.exists('/a/b'), true);
  assert.equal(await fs.exists('/a/b/c'), true);
  assert.equal((await fs.stat('/a/b/c'))?.isDirectory, true);
});

test('writing to a path whose parent was never created fails, like a real filesystem', async () => {
  const fs = new InMemoryFileSystem(); // no seed dirs — only "/" exists

  let thrown: unknown;
  try {
    await fs.writeFile('/nowhere/file.txt', 'x');
  } catch (error) {
    thrown = error;
  }

  assert.ok(thrown instanceof Error, 'expected writeFile to reject, but it resolved successfully');
});

test('two independent instances do not share state', async () => {
  const a = new InMemoryFileSystem(['/work']);
  const b = new InMemoryFileSystem(['/work']);

  await a.writeFile('/work/only-in-a.txt', 'x');
  assert.equal(await a.exists('/work/only-in-a.txt'), true);
  assert.equal(await b.exists('/work/only-in-a.txt'), false);
});

test('a synchronous throw inside writeFile surfaces as a Promise rejection, not a thrown exception', () => { 
  const fs = new InMemoryFileSystem();
  const result = fs.writeFile('/nowhere/file.txt', 'x');

  assert.ok(
    result instanceof Promise,
    'writeFile() must always return a Promise, even on its error path — check it is declared `async`',
  );
 
  result.catch(() => undefined);
});
