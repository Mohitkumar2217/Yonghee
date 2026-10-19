export const CURRENT_LOCKFILE_VERSION = 1;

/** One resolved package version as recorded in the lockfile. Keyed by "name@version" in `packages`. */
export interface LockfilePackageEntry {
  version: string;
  /** Tarball URL. */
  resolved: string;
  integrity: string;
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  /** True if reachable only through root devDependencies. */
  dev?: boolean;
}

/**
 * On-disk lockfile shape. See ARCHITECTURE.md §7.
 */
export interface LockfileData {
  lockfileVersion: number;
  /** Hash of the manifest's dependency-related fields, for cheap staleness detection. */
  rootManifestHash: string;
  packages: Record<string, LockfilePackageEntry>;
  /** Root dependency name -> resolved "name@version" key. */
  dependencyTree: Record<string, string>;
}
