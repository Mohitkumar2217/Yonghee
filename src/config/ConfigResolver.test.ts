import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ConfigError } from '../errors/index.js';
import { ConfigResolver } from './ConfigResolver.js';
import { DEFAULT_CONFIG } from './types.js';

test('with no layers provided, every field falls back to default', () => {
  const { config, provenance } = new ConfigResolver().resolve({});

  assert.deepEqual(config, DEFAULT_CONFIG);
  for (const key of Object.keys(DEFAULT_CONFIG)) {
    assert.equal(provenance[key as keyof typeof provenance], 'default');
  }
});

test('a flag value wins over every other layer for that field', () => {
  const { config, provenance } = new ConfigResolver().resolve({
    flag: { concurrency: 2 },
    env: { concurrency: 4 },
    project: { concurrency: 6 },
    user: { concurrency: 8 },
  });

  assert.equal(config.concurrency, 2);
  assert.equal(provenance.concurrency, 'flag');
});

test('env wins over project and user, but not over flag', () => {
  const { config, provenance } = new ConfigResolver().resolve({
    env: { timeout: 5000 },
    project: { timeout: 10000 },
    user: { timeout: 15000 },
  });

  assert.equal(config.timeout, 5000);
  assert.equal(provenance.timeout, 'env');
});

test('project wins over user', () => {
  const { config, provenance } = new ConfigResolver().resolve({
    project: { registry: 'https://project-registry.example.com' },
    user: { registry: 'https://user-registry.example.com' },
  });

  assert.equal(config.registry, 'https://project-registry.example.com');
  assert.equal(provenance.registry, 'project');
});

test('user layer applies when nothing higher-precedence sets the field', () => {
  const { config, provenance } = new ConfigResolver().resolve({
    user: { offline: true },
  });

  assert.equal(config.offline, true);
  assert.equal(provenance.offline, 'user');
});

test('different fields can be sourced from different layers independently', () => {
  const { config, provenance } = new ConfigResolver().resolve({
    flag: { offline: true },
    env: { registry: 'https://env-registry.example.com' },
    user: { concurrency: 3 },
  });

  assert.equal(config.offline, true);
  assert.equal(provenance.offline, 'flag');

  assert.equal(config.registry, 'https://env-registry.example.com');
  assert.equal(provenance.registry, 'env');

  assert.equal(config.concurrency, 3);
  assert.equal(provenance.concurrency, 'user');

  // untouched fields still fall back to default
  assert.equal(config.timeout, DEFAULT_CONFIG.timeout);
  assert.equal(provenance.timeout, 'default');
});

test('rejects a non-positive concurrency value', () => {
  assert.throws(() => new ConfigResolver().resolve({ flag: { concurrency: 0 } }), ConfigError);
  assert.throws(() => new ConfigResolver().resolve({ flag: { concurrency: -3 } }), ConfigError);
});

test('rejects a non-integer concurrency value', () => {
  assert.throws(() => new ConfigResolver().resolve({ flag: { concurrency: 2.5 } }), ConfigError);
});

test('rejects a registry URL with an unsupported protocol', () => {
  assert.throws(
    () => new ConfigResolver().resolve({ flag: { registry: 'ftp://example.com' } }),
    ConfigError,
  );
});

test('rejects a malformed registry URL', () => {
  assert.throws(
    () => new ConfigResolver().resolve({ flag: { registry: 'not a url' } }),
    ConfigError,
  );
});

test('rejects a malformed proxy URL when proxy is non-empty', () => {
  assert.throws(() => new ConfigResolver().resolve({ flag: { proxy: 'not a url' } }), ConfigError);
});

test('an empty proxy string is valid (means "no proxy")', () => {
  const { config } = new ConfigResolver().resolve({ flag: { proxy: '' } });
  assert.equal(config.proxy, '');
});
