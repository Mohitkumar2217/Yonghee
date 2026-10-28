import { isMyPmError } from '../errors/index.js';

export interface FormattedError {
  /** Lines to print to stderr. */
  lines: string[];
  exitCode: number;
}

/** A short next-step suggestion per error code (ARCHITECTURE.md §16). */
const HINTS: Record<string, string> = {
  PACKAGE_NOT_FOUND:
    'Check the package name for typos, or confirm the registry URL with --registry.',
  VERSION_RESOLUTION_FAILED:
    'No published version matches that range. Try a different range or "latest".',
  NETWORK_ERROR: 'Check your internet connection and the registry URL, then try again.',
  INTEGRITY_MISMATCH:
    'A download did not match its expected checksum. Nothing was written. Try again; if it persists, the registry data may be corrupt.',
  EXTRACTION_FAILED:
    'The package archive was rejected or could not be unpacked. Nothing was written for it.',
  LOCKFILE_ERROR: 'Delete yonghee-lock.json and run install again to regenerate it.',
  MANIFEST_ERROR: 'Check package.json, or run "yonghee init" to create one.',
  CONFIG_ERROR: 'Check your --registry / --cache-dir flags and YONGHEE_* environment variables.',
  FILESYSTEM_ERROR: 'Check file permissions and available disk space.',
  DEPENDENCY_CONFLICT: 'Two packages need incompatible versions of a shared peer dependency.',
};

/**
 * Converts any thrown value into something printable. Known errors get
 * their message plus a hint; anything unexpected gets a generic message
 * and, only in verbose mode, the stack trace — never a raw stack by default.
 */
export function formatError(error: unknown, options: { verbose?: boolean } = {}): FormattedError {
  if (isMyPmError(error)) {
    const lines = [`error: ${error.message}`];
    const hint = HINTS[error.code];
    if (hint) lines.push(`hint: ${hint}`);
    if (options.verbose && error.context) lines.push(`context: ${JSON.stringify(error.context)}`);
    return { lines, exitCode: 1 };
  }

  const message = error instanceof Error ? error.message : String(error);
  const lines = [`error: unexpected failure: ${message}`];
  if (options.verbose && error instanceof Error && error.stack) {
    lines.push(error.stack);
  } else {
    lines.push(
      'hint: re-run with --verbose for details, and please report this if it keeps happening.',
    );
  }
  return { lines, exitCode: 1 };
}
