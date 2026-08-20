// 1. MUST BE AT THE TOP LEVEL OF THE FILE
declare global {
  interface ErrorConstructor {
    captureStackTrace?(
      targetObject: object,
      constructorOpt?: (...args: unknown[]) => unknown,
    ): void;
  }
}

export type ErrorCode =
  | 'PACKAGE_NOT_FOUND'
  | 'VERSION_RESOLUTION_ERROR'
  | 'INTEGRITY_MISMATCH'
  | 'MANIFEST_PARSE_ERROR'
  | 'LOCKFILE_CORRUPTED'
  | 'NETWORK_ERROR'
  | 'FILE_SYSTEM_ERROR';

export class MyPmError extends Error {
  public readonly code: ErrorCode;
  public readonly details?: Record<string, unknown>;

  constructor(message: string, code: ErrorCode, details?: Record<string, unknown>) {
    super(message);
    this.name = this.constructor.name;
    this.code = code;
    if (details !== undefined) {
      this.details = details;
    }
     
    Error.captureStackTrace?.(this, this.constructor as (...args: unknown[]) => unknown);
  }
}

export class PackageNotFoundError extends MyPmError {
  constructor(packageName: string, registryUrl?: string) {
    super(
      `Package "${packageName}" not found${registryUrl ? ` in registry "${registryUrl}"` : ''}.`,
      'PACKAGE_NOT_FOUND',
      { packageName, registryUrl },
    );
  }
}

export class VersionResolutionError extends MyPmError {
  constructor(packageName: string, semverRange: string, availableVersions: string[] = []) {
    super(
      `Could not satisfy range "${semverRange}" for package "${packageName}".`,
      'VERSION_RESOLUTION_ERROR',
      { packageName, semverRange, availableVersions },
    );
  }
}

export class IntegrityMismatchError extends MyPmError {
  constructor(packageName: string, expected: string, actual: string) {
    super(
      `Integrity check failed for "${packageName}". Expected: ${expected}, Got: ${actual}`,
      'INTEGRITY_MISMATCH',
      { packageName, expected, actual },
    );
  }
}

export class ManifestParseError extends MyPmError {
  constructor(filePath: string, cause?: unknown) {
    super(
      `Failed to parse package manifest at "${filePath}".`,
      'MANIFEST_PARSE_ERROR',
      { filePath, cause: cause instanceof Error ? cause.message : String(cause) },
    );
  }
}