import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { InstalledNode, InstalledTree } from '../core/index.js';
import { renderInstalledTree } from './moreCommands.js';
import { formatBytes } from './render.js';

const node = (
  name: string,
  version: string | undefined,
  overrides: Partial<InstalledNode> = {},
): InstalledNode => ({
  name,
  version,
  requestedRange: '^1.0.0',
  dependencyType: 'prod',
  status: 'ok',
  children: [],
  ...overrides,
});

test('formatBytes scales through B, KB, MB, GB', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(1023), '1023 B');
  assert.equal(formatBytes(1024), '1.0 KB');
  assert.equal(formatBytes(1536), '1.5 KB');
  assert.equal(formatBytes(5 * 1024 * 1024), '5.0 MB');
  assert.equal(formatBytes(3 * 1024 ** 3), '3.0 GB');
});

test('renderInstalledTree draws branches, last-child corners and nested indentation', () => {
  const tree: InstalledTree = {
    name: 'app',
    version: '1.0.0',
    children: [
      node('a', '1.0.0', { children: [node('b', '2.0.0'), node('c', '3.0.0')] }),
      node('z', '9.0.0'),
    ],
  };

  assert.deepEqual(renderInstalledTree(tree), [
    'app@1.0.0',
    '├── a@1.0.0',
    '│   ├── b@2.0.0',
    '│   └── c@3.0.0',
    '└── z@9.0.0',
  ]);
});

test('renderInstalledTree annotates dev, optional, circular and missing packages', () => {
  const tree: InstalledTree = {
    name: 'app',
    version: '1.0.0',
    children: [
      node('d', '1.0.0', { dependencyType: 'dev' }),
      node('o', '1.0.0', { dependencyType: 'optional' }),
      node('x', '1.0.0', { status: 'circular' }),
      node('m', undefined, { status: 'missing', requestedRange: '^4.0.0' }),
    ],
  };

  assert.deepEqual(renderInstalledTree(tree).slice(1), [
    '├── d@1.0.0 (dev)',
    '├── o@1.0.0 (optional)',
    '├── x@1.0.0 (circular)',
    '└── m (MISSING, wanted ^4.0.0)',
  ]);
});

test('renderInstalledTree says so when there are no dependencies', () => {
  assert.deepEqual(renderInstalledTree({ name: 'app', version: '1.0.0', children: [] }), [
    'app@1.0.0',
    '(no dependencies)',
  ]);
});
