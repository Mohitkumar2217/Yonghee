export interface CacheStats {
  entryCount: number;
  totalBytes: number;
}

/**
 * Content-addressable package cache. See ARCHITECTURE.md §8.
 *
 * The cache key is always the package's `integrity` hash — not
 * `name@version` — which is what makes it content-addressable: byte-
 * identical tarballs published under different names/tags/versions are
 * only ever stored once.
 */
export interface Cache {
  /**
   * Returns the on-disk path to a cached entry, or `null` if it's
   * missing OR present-but-corrupted (a corrupted entry is evicted as a
   * side effect of this check — see ARCHITECTURE.md §8's "corruption
   * detection" requirement).
   */
  getPath(integrity: string): Promise<string | null>;

  /** Like {@link getPath}, but reads and returns the cached bytes directly. */
  get(integrity: string): Promise<Buffer | null>;

  /**
   * Stores `data` under the content-addressable path for `integrity`.
   * Verifies that `data` actually hashes to `integrity` first — a
   * mismatch throws rather than silently caching bytes under the wrong
   * key, which would poison future lookups.
   */
  put(integrity: string, data: Buffer): Promise<string>;

  /** Aggregate stats over everything currently in the cache. */
  stats(): Promise<CacheStats>;

  /** Removes every cached entry. Used by `mypm cache clean` and tests. */
  clear(): Promise<void>;
}
