import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ManifestError } from '../errors/index.js';
import { ManifestReader } from './ManifestReader.js';

const VALID_MANIFEST = JSON.stringify({
  name: 'my-app',
  version: '1.0.0',
  dependencies: {
    express: '^5.0.0',
    lodash: '^4.17.21',
  },
});

test('parses a minimal valid manifest', () => {
  const manifest = new ManifestReader().parse(VALID_MANIFEST);

  assert.equal(manifest.name, 'my-app');
  assert.equal(manifest.version, '1.0.0');
  assert.deepEqual(manifest.dependencies, { express: '^5.0.0', lodash: '^4.17.21' });
  assert.deepEqual(manifest.devDependencies, {});
  assert.deepEqual(manifest.optionalDependencies, {});
  assert.deepEqual(manifest.peerDependencies, {});
  assert.deepEqual(manifest.scripts, {});
});

test('parses all four dependency fields plus scripts', () => {
  const manifest = new ManifestReader().parse(
    JSON.stringify({
      name: 'full-app',
      version: '2.1.0',
      dependencies: { express: '^5.0.0' },
      devDependencies: { typescript: '^5.5.0' },
      optionalDependencies: { fsevents: '^2.3.0' },
      peerDependencies: { react: '^18.0.0' },
      scripts: { build: 'tsc', test: 'node --test' },
    }),
  );

  assert.deepEqual(manifest.dependencies, { express: '^5.0.0' });
  assert.deepEqual(manifest.devDependencies, { typescript: '^5.5.0' });
  assert.deepEqual(manifest.optionalDependencies, { fsevents: '^2.3.0' });
  assert.deepEqual(manifest.peerDependencies, { react: '^18.0.0' });
  assert.deepEqual(manifest.scripts, { build: 'tsc', test: 'node --test' });
});

test('preserves unknown fields in `raw`', () => {
  const manifest = new ManifestReader().parse(
    JSON.stringify({
      name: 'my-app',
      version: '1.0.0',
      browserslist: ['> 1%', 'last 2 versions'],
      engines: { node: '>=18' },
    }),
  );

  assert.deepEqual(manifest.raw['browserslist'], ['> 1%', 'last 2 versions']);
  assert.deepEqual(manifest.raw['engines'], { node: '>=18' });
});

test('throws ManifestError on invalid JSON', () => {
  assert.throws(() => new ManifestReader().parse('{ not valid json'), ManifestError);
});

test('throws ManifestError when the top-level value is not an object', () => {
  assert.throws(() => new ManifestReader().parse('[1,2,3]'), ManifestError);
  assert.throws(() => new ManifestReader().parse('"just a string"'), ManifestError);
});

test('throws ManifestError when "name" is missing', () => {
  assert.throws(
    () => new ManifestReader().parse(JSON.stringify({ version: '1.0.0' })),
    ManifestError,
  );
});

test('throws ManifestError when "name" is invalid', () => {
  assert.throws(
    () => new ManifestReader().parse(JSON.stringify({ name: 'Not Valid', version: '1.0.0' })),
    ManifestError,
  );
});

test('throws ManifestError when "version" is missing', () => {
  assert.throws(
    () => new ManifestReader().parse(JSON.stringify({ name: 'my-app' })),
    ManifestError,
  );
});

test('throws ManifestError when "version" is not valid semver', () => {
  assert.throws(
    () => new ManifestReader().parse(JSON.stringify({ name: 'my-app', version: 'not-a-version' })),
    ManifestError,
  );
});

test('throws ManifestError when a dependency has an invalid range', () => {
  assert.throws(
    () =>
      new ManifestReader().parse(
        JSON.stringify({
          name: 'my-app',
          version: '1.0.0',
          dependencies: { express: 'not a real range' },
        }),
      ),
    ManifestError,
  );
});

test('throws ManifestError when a dependency name is invalid', () => {
  assert.throws(
    () =>
      new ManifestReader().parse(
        JSON.stringify({
          name: 'my-app',
          version: '1.0.0',
          dependencies: { 'Not Valid': '^1.0.0' },
        }),
      ),
    ManifestError,
  );
});

test('throws ManifestError when a dependency field is not an object', () => {
  assert.throws(
    () =>
      new ManifestReader().parse(
        JSON.stringify({ name: 'my-app', version: '1.0.0', dependencies: 'nope' }),
      ),
    ManifestError,
  );
});

test('throws ManifestError when a script value is not a string', () => {
  assert.throws(
    () =>
      new ManifestReader().parse(
        JSON.stringify({ name: 'my-app', version: '1.0.0', scripts: { build: 123 } }),
      ),
    ManifestError,
  );
});

test('accepts scoped package names in dependencies', () => {
  const manifest = new ManifestReader().parse(
    JSON.stringify({
      name: 'my-app',
      version: '1.0.0',
      dependencies: { '@types/node': '^20.0.0' },
    }),
  );
  assert.deepEqual(manifest.dependencies, { '@types/node': '^20.0.0' });
});

test('validate() works directly on an already-parsed object', () => {
  const manifest = new ManifestReader().validate({ name: 'my-app', version: '1.0.0' });
  assert.equal(manifest.name, 'my-app');
});
