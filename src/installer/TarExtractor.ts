/**
 * Validates and extracts a tarball into a destination directory.
 *
 * Deliberately NOT built on the `FileSystem` abstraction: the `tar`
 * library (like any real tar implementation) reads and writes real
 * files on real disk directly — it can't be redirected through our
 * in-memory `FileSystem` fake. Isolating that reality behind this small
 * interface is what keeps the rest of the Installer's logic (which
 * DOES use the injected `FileSystem` for mkdir/rename/remove) testable
 * with `InMemoryFileSystem`, while only the actual tar-reading code
 * needs a real temp directory on disk.
 */
export interface TarExtractor {
  /**
   * @param tarballPath Real disk path to the source tarball (typically a cache entry).
   * @param destDir Real disk path to extract into. Must already exist.
   * @param packageSpec A human-readable label (e.g. "express@5.1.0") used in error messages.
   *
   * Must validate every entry's path BEFORE writing anything — a
   * tarball containing an unsafe entry (path traversal, absolute path,
   * unsafe symlink target) throws `ExtractionError` with nothing having
   * been written to `destDir` at all (ARCHITECTURE.md §10).
   */
  extract(tarballPath: string, destDir: string, packageSpec: string): Promise<void>;
}
