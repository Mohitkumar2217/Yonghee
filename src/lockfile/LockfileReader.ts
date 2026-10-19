import { LockfileError } from '../errors/index.js';
import type { FileSystem } from '../filesystem/index.js';
import type { LockfileData, LockfilePackageEntry } from './types.js';
import { CURRENT_LOCKFILE_VERSION } from './types.js';

/**
 * Migration chain, keyed by the version being migrated FROM. Empty
 * today because version 1 is the only version that has ever existed;
 * the mechanism is here so a future v2 only has to register `1: ...`
 * (ARCHITECTURE.md §7). Each migration returns the next version's raw shape.
 */
const MIGRATIONS: Record<number, (old: Record<string, unknown>) => Record<string, unknown>> = {};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requireStringRecord(value: unknown, field: string, path: string): Record<string, string> {
  if (!isRecord(value)) throw new LockfileError(`"${field}" must be an object`, path);
  const result: Record<string, string> = {};
  for (const [key, val] of Object.entries(value)) {
    if (typeof val !== 'string')
      throw new LockfileError(`"${field}.${key}" must be a string`, path);
    result[key] = val;
  }
  return result;
}

function validatePackageEntry(key: string, raw: unknown, path: string): LockfilePackageEntry {
  if (!isRecord(raw)) throw new LockfileError(`package entry "${key}" must be an object`, path);
  const { version, resolved, integrity } = raw;
  if (typeof version !== 'string')
    throw new LockfileError(`package "${key}" is missing "version"`, path);
  if (typeof resolved !== 'string')
    throw new LockfileError(`package "${key}" is missing "resolved"`, path);
  if (typeof integrity !== 'string')
    throw new LockfileError(`package "${key}" is missing "integrity"`, path);

  const entry: LockfilePackageEntry = { version, resolved, integrity };
  if (raw['dependencies'] !== undefined) {
    entry.dependencies = requireStringRecord(raw['dependencies'], `${key}.dependencies`, path);
  }
  if (raw['optionalDependencies'] !== undefined) {
    entry.optionalDependencies = requireStringRecord(
      raw['optionalDependencies'],
      `${key}.optionalDependencies`,
      path,
    );
  }
  if (raw['peerDependencies'] !== undefined) {
    entry.peerDependencies = requireStringRecord(
      raw['peerDependencies'],
      `${key}.peerDependencies`,
      path,
    );
  }
  if (raw['dev'] === true) entry.dev = true;
  return entry;
}

/** Validates parsed JSON into a LockfileData, migrating older versions and rejecting newer ones. */
export function validateLockfile(parsed: unknown, path: string): LockfileData {
  if (!isRecord(parsed)) throw new LockfileError('lockfile must be a JSON object', path);

  let current: Record<string, unknown> = parsed;
  const declaredVersion = current['lockfileVersion'];
  if (typeof declaredVersion !== 'number' || !Number.isInteger(declaredVersion)) {
    throw new LockfileError('missing or invalid "lockfileVersion"', path);
  }
  let version: number = declaredVersion;

  if (version > CURRENT_LOCKFILE_VERSION) {
    throw new LockfileError(
      `lockfile version ${version} was created by a newer version of yonghee (this one supports up to ${CURRENT_LOCKFILE_VERSION})`,
      path,
    );
  }

  while (version < CURRENT_LOCKFILE_VERSION) {
    const migrate = MIGRATIONS[version];
    if (!migrate) {
      throw new LockfileError(`no migration available from lockfile version ${version}`, path);
    }
    current = migrate(current);
    const next = current['lockfileVersion'];
    if (typeof next !== 'number' || next <= version) {
      throw new LockfileError(
        `migration from version ${version} did not advance the version`,
        path,
      );
    }
    version = next;
  }

  const rootManifestHash = current['rootManifestHash'];
  if (typeof rootManifestHash !== 'string') {
    throw new LockfileError('missing "rootManifestHash"', path);
  }

  const rawPackages = current['packages'];
  if (!isRecord(rawPackages)) throw new LockfileError('missing "packages" object', path);
  const packages: Record<string, LockfilePackageEntry> = {};
  for (const [key, raw] of Object.entries(rawPackages)) {
    packages[key] = validatePackageEntry(key, raw, path);
  }

  const dependencyTree = requireStringRecord(current['dependencyTree'], 'dependencyTree', path);
  for (const [name, key] of Object.entries(dependencyTree)) {
    if (!(key in packages)) {
      throw new LockfileError(
        `dependencyTree entry "${name}" points to unknown package "${key}"`,
        path,
      );
    }
  }

  return { lockfileVersion: CURRENT_LOCKFILE_VERSION, rootManifestHash, packages, dependencyTree };
}

/** Reads and validates a lockfile through the FileSystem abstraction. */
export class LockfileReader {
  public constructor(private readonly fileSystem: FileSystem) {}

  /** Returns `null` when no lockfile exists; throws LockfileError if one exists but is invalid. */
  public async read(path: string): Promise<LockfileData | null> {
    if (!(await this.fileSystem.exists(path))) return null;

    const raw = await this.fileSystem.readFile(path);
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw.toString('utf8'));
    } catch (cause) {
      throw new LockfileError(
        `could not parse as JSON: ${cause instanceof Error ? cause.message : String(cause)}`,
        path,
      );
    }
    return validateLockfile(parsed, path);
  }
}
