import assert from 'node:assert/strict';
import { test } from 'node:test';

import { InMemoryFileSystem } from '../filesystem/index.js';
import { makeManifest } from '../manifest/testHelpers.js';
import type { PackageManifest } from '../manifest/index.js';
import { buildInstalledTree } from './installedTree.js';

const ROOT = '/project';

interface Installed {
  location: string;
  version: string;
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
}

async function makeProject(installed: Installed[]): Promise<InMemoryFileSystem> {
  const fs = new InMemoryFileSystem([ROOT]);
  for (const { location, ...rest } of installed) {
    const dir = `${ROOT}/${location}`;
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(
      `${dir}/package.json`,
      JSON.stringify({ name: location.split('node_modules/').pop(), ...rest }),
    );
  }
  return fs;
}

const manifest = (overrides: Partial<PackageManifest>): PackageManifest => makeManifest(overrides);

test('depth 0 lists only direct dependencies with their installed versions', async () => {
  const fs = await makeProject([
    { location: 'node_modules/a', version: '1.0.0', dependencies: { b: '^1.0.0' } },
    { location: 'node_modules/b', version: '1.4.0' },
  ]);

  const tree = await buildInstalledTree(fs, ROOT, manifest({ dependencies: { a: '^1.0.0' } }), 0);

  assert.equal(tree.children.length, 1);
  assert.equal(tree.children[0]?.name, 'a');
  assert.equal(tree.children[0]?.version, '1.0.0');
  assert.deepEqual(tree.children[0]?.children, []);
});

test('depth 1 expands one more level', async () => {
  const fs = await makeProject([
    { location: 'node_modules/a', version: '1.0.0', dependencies: { b: '^1.0.0' } },
    { location: 'node_modules/b', version: '1.4.0', dependencies: { c: '^1.0.0' } },
    { location: 'node_modules/c', version: '1.0.0' },
  ]);

  const tree = await buildInstalledTree(fs, ROOT, manifest({ dependencies: { a: '^1.0.0' } }), 1);

  const b = tree.children[0]?.children[0];
  assert.equal(b?.name, 'b');
  assert.equal(b?.version, '1.4.0');
  assert.deepEqual(b?.children, []); // c is one level too deep
});

test('a nested (non-hoisted) copy is shown under the package that actually uses it', async () => {
  // Mirrors the flattener's conflict layout: c@2 hoisted, c@1 nested under b.
  const fs = await makeProject([
    { location: 'node_modules/a', version: '1.0.0', dependencies: { b: '^2.0.0', c: '^2.0.0' } },
    { location: 'node_modules/b', version: '2.0.0', dependencies: { c: '^1.0.0' } },
    { location: 'node_modules/c', version: '2.3.0' },
    { location: 'node_modules/b/node_modules/c', version: '1.5.0' },
  ]);

  const tree = await buildInstalledTree(fs, ROOT, manifest({ dependencies: { a: '^1.0.0' } }), 2);

  const a = tree.children[0];
  const bUnderA = a?.children.find((n) => n.name === 'b');
  const cUnderA = a?.children.find((n) => n.name === 'c');
  const cUnderB = bUnderA?.children.find((n) => n.name === 'c');
  assert.equal(cUnderA?.version, '2.3.0');
  assert.equal(cUnderB?.version, '1.5.0');
});

test('a dependency missing from disk is reported as missing, not thrown', async () => {
  const fs = await makeProject([]);
  const tree = await buildInstalledTree(
    fs,
    ROOT,
    manifest({ dependencies: { ghost: '^1.0.0' } }),
    0,
  );

  assert.equal(tree.children[0]?.status, 'missing');
  assert.equal(tree.children[0]?.version, undefined);
  assert.equal(tree.children[0]?.requestedRange, '^1.0.0');
});

test('a missing OPTIONAL dependency is silently skipped', async () => {
  const fs = await makeProject([
    { location: 'node_modules/a', version: '1.0.0', optionalDependencies: { fsevents: '^2.0.0' } },
  ]);

  const tree = await buildInstalledTree(fs, ROOT, manifest({ dependencies: { a: '^1.0.0' } }), 1);

  assert.deepEqual(tree.children[0]?.children, []);
});

test('devDependencies are listed and tagged as dev', async () => {
  const fs = await makeProject([{ location: 'node_modules/tool', version: '3.0.0' }]);
  const tree = await buildInstalledTree(
    fs,
    ROOT,
    manifest({ devDependencies: { tool: '^3.0.0' } }),
    0,
  );

  assert.equal(tree.children[0]?.dependencyType, 'dev');
});

test('a circular dependency is marked circular and not expanded forever', async () => {
  const fs = await makeProject([
    { location: 'node_modules/x', version: '1.0.0', dependencies: { y: '^1.0.0' } },
    { location: 'node_modules/y', version: '1.0.0', dependencies: { x: '^1.0.0' } },
  ]);

  const tree = await buildInstalledTree(fs, ROOT, manifest({ dependencies: { x: '^1.0.0' } }), 10);

  const y = tree.children[0]?.children[0];
  const xAgain = y?.children[0];
  assert.equal(y?.name, 'y');
  assert.equal(xAgain?.name, 'x');
  assert.equal(xAgain?.status, 'circular');
  assert.deepEqual(xAgain?.children, []);
});

test('scoped packages resolve correctly', async () => {
  const fs = await makeProject([{ location: 'node_modules/@types/node', version: '20.1.0' }]);
  const tree = await buildInstalledTree(
    fs,
    ROOT,
    manifest({ dependencies: { '@types/node': '^20' } }),
    0,
  );

  assert.equal(tree.children[0]?.version, '20.1.0');
});

test('children are sorted by name for stable output', async () => {
  const fs = await makeProject([
    { location: 'node_modules/zeta', version: '1.0.0' },
    { location: 'node_modules/alpha', version: '1.0.0' },
  ]);
  const tree = await buildInstalledTree(
    fs,
    ROOT,
    manifest({ dependencies: { zeta: '^1.0.0', alpha: '^1.0.0' } }),
    0,
  );

  assert.deepEqual(
    tree.children.map((n) => n.name),
    ['alpha', 'zeta'],
  );
});

test('an installed package with an unreadable package.json counts as missing', async () => {
  const fs = new InMemoryFileSystem([ROOT]);
  await fs.mkdir(`${ROOT}/node_modules/broken`, { recursive: true });
  await fs.writeFile(`${ROOT}/node_modules/broken/package.json`, '{ nope');

  const tree = await buildInstalledTree(
    fs,
    ROOT,
    manifest({ dependencies: { broken: '^1.0.0' } }),
    0,
  );

  assert.equal(tree.children[0]?.status, 'missing');
});

test('the root entry carries the project name and version', async () => {
  const fs = await makeProject([]);
  const tree = await buildInstalledTree(
    fs,
    ROOT,
    manifest({ name: 'my-app', version: '4.5.6' }),
    0,
  );
  assert.equal(tree.name, 'my-app');
  assert.equal(tree.version, '4.5.6');
  assert.deepEqual(tree.children, []);
});
