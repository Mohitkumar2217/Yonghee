import * as path from 'node:path';

/**
 * A sandbox root used purely for path containment checks — never
 * touches the real filesystem. Resolving a tar entry's path against
 * this fixed anchor and checking it stays inside is what catches path
 * traversal (`../../evil`), platform-specific tricks, and absolute
 * paths, all in one uniform check rather than several ad-hoc string
 * comparisons.
 */
const SANDBOX_ROOT = path.resolve('/__yonghee_sandbox__');

/**
 * Whether a tar entry's path (or a symlink's link target) is safe to
 * extract — i.e. it cannot possibly resolve outside the extraction
 * directory. See ARCHITECTURE.md §10.
 *
 * Rejects:
 *  - empty paths
 *  - absolute paths (an entry shouldn't claim to know where on disk it belongs)
 *  - null-byte injection attempts
 *  - any path that normalizes to somewhere outside the sandbox root,
 *    which is exactly what `../../evil` (and deeper/obfuscated
 *    variants of it) resolve to
 */
export function isSafeTarEntryPath(entryPath: string): boolean {
  if (!entryPath || entryPath.length === 0) return false;
  if (entryPath.includes('\0')) return false;
  if (path.isAbsolute(entryPath)) return false;

  // Tar entry paths are always POSIX-style (forward slashes) per spec,
  // regardless of which OS produced or is extracting the archive — so a
  // backslash or a Windows drive-letter prefix is never legitimate, and
  // checking for them explicitly (rather than relying on the host OS's
  // `path` module, which only recognizes drive letters when actually
  // running on Windows) keeps this check's behavior identical no matter
  // which platform yonghee runs on.
  if (entryPath.includes('\\')) return false;
  if (/^[a-zA-Z]:/.test(entryPath)) return false;

  const resolved = path.resolve(SANDBOX_ROOT, entryPath);
  return resolved === SANDBOX_ROOT || resolved.startsWith(SANDBOX_ROOT + path.sep);
}
