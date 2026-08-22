import { MyPmError } from './MyPmError.js';
 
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
 
export class VersionResolutionError extends MyPmError {
  public readonly code = 'VERSION_RESOLUTION_FAILED';

  public constructor(packageName: string, range: string, availableVersions: readonly string[]) {
    super(
      `No version of "${packageName}" satisfies range "${range}". ` +
        `Available versions: ${availableVersions.join(', ') || '(none)'}`,
      { packageName, range, availableVersions },
    );
  }
} 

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

export class LockfileError extends MyPmError {
  public readonly code = 'LOCKFILE_ERROR';

  public constructor(reason: string, lockfilePath?: string) {
    super(
      lockfilePath ? `Lockfile error in "${lockfilePath}": ${reason}` : `Lockfile error: ${reason}`,
      { reason, lockfilePath },
    );
  }
}
 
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
