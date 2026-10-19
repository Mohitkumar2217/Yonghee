import { ConfigError } from '../errors/index.js';
import type { ConfigValues } from './types.js';

const PREFIX = 'YONGHEE_';

/**
 * Reads `YONGHEE_*` environment variables and converts them into a typed
 * {@link ConfigValues} partial. Kept separate from ConfigResolver so the
 * resolver itself never touches `process.env` directly — this is the one
 * function that does, making it easy to test with a fake env object.
 */
export function parseEnvConfig(env: NodeJS.ProcessEnv): ConfigValues {
  const result: ConfigValues = {};

  const registry = env[`${PREFIX}REGISTRY`];
  if (registry !== undefined) result.registry = registry;

  const cacheDir = env[`${PREFIX}CACHE_DIR`];
  if (cacheDir !== undefined) result.cacheDir = cacheDir;

  const concurrency = env[`${PREFIX}CONCURRENCY`];
  if (concurrency !== undefined)
    result.concurrency = parseIntStrict(concurrency, 'YONGHEE_CONCURRENCY');

  const timeout = env[`${PREFIX}TIMEOUT`];
  if (timeout !== undefined) result.timeout = parseIntStrict(timeout, 'YONGHEE_TIMEOUT');

  const proxy = env[`${PREFIX}PROXY`];
  if (proxy !== undefined) result.proxy = proxy;

  const strictSSL = env[`${PREFIX}STRICT_SSL`];
  if (strictSSL !== undefined) result.strictSSL = parseBoolStrict(strictSSL, 'YONGHEE_STRICT_SSL');

  const offline = env[`${PREFIX}OFFLINE`];
  if (offline !== undefined) result.offline = parseBoolStrict(offline, 'YONGHEE_OFFLINE');

  const allowScripts = env[`${PREFIX}ALLOW_SCRIPTS`];
  if (allowScripts !== undefined) {
    result.allowScripts = parseBoolStrict(allowScripts, 'YONGHEE_ALLOW_SCRIPTS');
  }

  return result;
}

function parseIntStrict(raw: string, varName: string): number {
  const parsed = Number(raw);
  if (!Number.isInteger(parsed)) {
    throw new ConfigError(`expected an integer, got "${raw}"`, varName);
  }
  return parsed;
}

function parseBoolStrict(raw: string, varName: string): boolean {
  if (raw === 'true' || raw === '1') return true;
  if (raw === 'false' || raw === '0') return false;
  throw new ConfigError(`expected "true"/"false"/"1"/"0", got "${raw}"`, varName);
}
