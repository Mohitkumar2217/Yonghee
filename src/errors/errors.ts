import { rcompare } from 'semver';

import { MyPmError } from './MyPmError.js';

/**
 * A requested package (or version) does not exist in the registry.
 */
export class PackageNotFoundError extends MyPmError {
  public readonly code = 'PACKAGE_NOT_FOUND';

  public constructor(packageName: string, version?: string) {
    super(
      version
        ? `Package "${packageName}@${version}" was not found in the registry.`
        : `Package "${packageName}" was not found in the registry.`,
      { packageName, version },
    );
  }
}

/**
 * No published version of a package satisfies the requested semver range.
 */
export class VersionResolutionError extends MyPmError {
  public readonly code = 'VERSION_RESOLUTION_FAILED';

  public constructor(packageName: string, range: string, availableVersions: readonly string[]) {
    const availableVersionsDescription =
      availableVersions.length > 5
        ? `${availableVersions.length} versions exist; newest: ${[...availableVersions]
            .sort(rcompare)
            .slice(0, 5)
            .join(', ')}`
        : availableVersions.join(', ') || '(none)';
    super(
      `No version of "${packageName}" satisfies range "${range}". ` +
        `Available versions: ${availableVersionsDescription}`,
      { packageName, range, availableVersions },
    );
  }
}

/**
 * A peer dependency range could not be satisfied by anything in scope.
 * (Regular transitive conflicts are NOT errors — they're resolved via
 * hoist/nest, per ARCHITECTURE.md §5.4. This is specifically for the
 * peer-dependency case, which is not silently duplicated.)
 */
export class DependencyConflictError extends MyPmError {
  public readonly code = 'DEPENDENCY_CONFLICT';

  public constructor(
    packageName: string,
    requestedRange: string,
    conflictingVersion: string,
    requestedBy: string,
  ) {
    super(
      `Peer dependency conflict: "${requestedBy}" requires "${packageName}@${requestedRange}", ` +
        `but "${conflictingVersion}" is already installed and cannot be shared.`,
      { packageName, requestedRange, conflictingVersion, requestedBy },
    );
  }
}

/**
 * Any network-layer failure that isn't more specifically classified
 * (timeout, connection reset, non-2xx after retries exhausted, etc).
 */
export class NetworkError extends MyPmError {
  public readonly code = 'NETWORK_ERROR';

  public constructor(url: string, cause: string, attempts: number) {
    super(`Network request to "${url}" failed after ${attempts} attempt(s): ${cause}`, {
      url,
      cause,
      attempts,
    });
  }
}

/**
 * Downloaded bytes do not match the expected integrity hash
 * (from registry metadata or from the lockfile).
 */
export class IntegrityError extends MyPmError {
  public readonly code = 'INTEGRITY_MISMATCH';

  public constructor(target: string, expected: string, actual: string) {
    super(`Integrity check failed for "${target}". Expected ${expected}, got ${actual}.`, {
      target,
      expected,
      actual,
    });
  }
}

/**
 * Tarball extraction was aborted — e.g. a path-traversal attempt,
 * an unsafe symlink, or a corrupt archive.
 */
export class ExtractionError extends MyPmError {
  public readonly code = 'EXTRACTION_FAILED';

  public constructor(packageSpec: string, reason: string, entryPath?: string) {
    super(
      entryPath
        ? `Failed to extract "${packageSpec}": ${reason} (entry: "${entryPath}")`
        : `Failed to extract "${packageSpec}": ${reason}`,
      { packageSpec, reason, entryPath },
    );
  }
}

/**
 * The lockfile is malformed, has an unsupported version, or fails
 * validation against the current manifest in a way that can't be
 * auto-reconciled.
 */
export class LockfileError extends MyPmError {
  public readonly code = 'LOCKFILE_ERROR';

  public constructor(reason: string, lockfilePath?: string) {
    super(
      lockfilePath ? `Lockfile error in "${lockfilePath}": ${reason}` : `Lockfile error: ${reason}`,
      { reason, lockfilePath },
    );
  }
}

/**
 * An unexpected filesystem failure. Domain code should only throw this
 * at a boundary where a raw fs error was caught and needs to become a
 * MyPmError — it should not be the primary error type used internally.
 */
export class FilesystemError extends MyPmError {
  public readonly code = 'FILESYSTEM_ERROR';

  public constructor(operation: string, path: string, cause: string) {
    super(`Filesystem operation "${operation}" failed for "${path}": ${cause}`, {
      operation,
      path,
      cause,
    });
  }
}

/**
 * package.json is missing, malformed, or fails validation
 * (bad name, invalid version, unparsable dependency range, etc).
 */
export class ManifestError extends MyPmError {
  public readonly code = 'MANIFEST_ERROR';

  public constructor(reason: string, field?: string) {
    super(
      field
        ? `Invalid package.json: ${reason} (field: "${field}")`
        : `Invalid package.json: ${reason}`,
      {
        reason,
        field,
      },
    );
  }
}

/**
 * Configuration is invalid — e.g. an unknown registry URL scheme,
 * a negative concurrency limit, or a malformed .yongheerc.
 */
export class ConfigError extends MyPmError {
  public readonly code = 'CONFIG_ERROR';

  public constructor(reason: string, source?: string) {
    super(
      source
        ? `Invalid configuration from ${source}: ${reason}`
        : `Invalid configuration: ${reason}`,
      {
        reason,
        source,
      },
    );
  }
}

/** Type guard — useful in CLI error formatting and in tests. */
export function isMyPmError(error: unknown): error is MyPmError {
  return error instanceof MyPmError;
}
