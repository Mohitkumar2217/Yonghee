import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ManifestError } from '../errors/index.js';
import { parsePackageSpec } from './packageSpec.js';

test('a bare name has no range', () => {
  assert.deepEqual(parsePackageSpec('express'), { name: 'express', range: undefined });
});

test('name@range splits on the separating @', () => {
  assert.deepEqual(parsePackageSpec('lodash@^4.17.0'), { name: 'lodash', range: '^4.17.0' });
  assert.deepEqual(parsePackageSpec('left-pad@1.3.0'), { name: 'left-pad', range: '1.3.0' });
});

test('scoped names keep their leading @', () => {
  assert.deepEqual(parsePackageSpec('@types/node'), { name: '@types/node', range: undefined });
  assert.deepEqual(parsePackageSpec('@types/node@^20'), { name: '@types/node', range: '^20' });
});

test('rejects invalid names, empty ranges, and garbage ranges', () => {
  assert.throws(() => parsePackageSpec('Express'), ManifestError);
  assert.throws(() => parsePackageSpec('../evil'), ManifestError);
  assert.throws(() => parsePackageSpec('express@'), ManifestError);
  assert.throws(() => parsePackageSpec('express@not-a-range!'), ManifestError);
  assert.throws(() => parsePackageSpec(''), ManifestError);
});
