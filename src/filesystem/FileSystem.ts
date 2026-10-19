/**
 * Filesystem abstraction that all domain code (installer, lockfile, cache,
 * manifest) depends on instead of `node:fs` directly.
 *
 * See ARCHITECTURE.md §11. Only `NodeFileSystem` (this module) is allowed
 * to import `node:fs` — enforced by the `no-restricted-imports` ESLint rule
 * scoped to `src/filesystem/**`.
 *
 * All paths are expected to be absolute; callers are responsible for
 * resolving relative paths before calling into this interface, so this
 * layer never has to guess a cwd.
 */
export interface FileSystem {
  exists(path: string): Promise<boolean>;

  readFile(path: string): Promise<Buffer>;

  writeFile(path: string, data: Buffer | string): Promise<void>;

  mkdir(path: string, options?: { recursive?: boolean }): Promise<void>;

  remove(path: string, options?: { recursive?: boolean }): Promise<void>;

  rename(from: string, to: string): Promise<void>;

  copy(from: string, to: string): Promise<void>;

  /**
   * Writes `data` to `path` such that any observer either sees the fully
   * old content or the fully new content — never a partial write.
   *
   * Implemented as: write to a sibling temp file in the same directory
   * (so the following rename stays on the same filesystem/volume, which
   * is what makes rename atomic), then rename it over `path`.
   */
  atomicWrite(path: string, data: Buffer | string): Promise<void>;

  /**
   * Lists the immediate entries of a directory (not recursive).
   * Needed by cache eviction, `mypm doctor`-style diagnostics, etc.
   */
  readdir(path: string): Promise<string[]>;

  /** Returns file size in bytes and mtime, or null if the path doesn't exist. */
  stat(path: string): Promise<{ size: number; mtimeMs: number; isDirectory: boolean } | null>;
}
