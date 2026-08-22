import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ConfigError } from '../errors/index.js';
import { parseEnvConfig } from './env.js';

test('returns an empty object when no YONGHEE_* vars are set', () => {
  const result = parseEnvConfig({});
  assert.deepEqual(result, {});
});

test('parses string fields directly', () => {
  const result = parseEnvConfig({
    YONGHEE_REGISTRY: 'https://example.com',
    YONGHEE_CACHE_DIR: '/tmp/cache',
    YONGHEE_PROXY: 'http://proxy.local:8080',
  });

  assert.equal(result.registry, 'https://example.com');
  assert.equal(result.cacheDir, '/tmp/cache');
  assert.equal(result.proxy, 'http://proxy.local:8080');
});

test('parses integer fields and rejects non-integers', () => {
  assert.equal(parseEnvConfig({ YONGHEE_CONCURRENCY: '4' }).concurrency, 4);
  assert.throws(() => parseEnvConfig({ YONGHEE_CONCURRENCY: 'abc' }), ConfigError);
  assert.throws(() => parseEnvConfig({ YONGHEE_TIMEOUT: '12.5' }), ConfigError);
});

test('parses boolean fields from true/false and 1/0', () => {
  assert.equal(parseEnvConfig({ YONGHEE_OFFLINE: 'true' }).offline, true);
  assert.equal(parseEnvConfig({ YONGHEE_OFFLINE: '1' }).offline, true);
  assert.equal(parseEnvConfig({ YONGHEE_OFFLINE: 'false' }).offline, false);
  assert.equal(parseEnvConfig({ YONGHEE_OFFLINE: '0' }).offline, false);
});

test('rejects an unrecognized boolean value', () => {
  assert.throws(() => parseEnvConfig({ YONGHEE_STRICT_SSL: 'yes' }), ConfigError);
});

test('ignores unrelated environment variables', () => {
  const result = parseEnvConfig({ PATH: '/usr/bin', HOME: '/home/user' });
  assert.deepEqual(result, {});
});
