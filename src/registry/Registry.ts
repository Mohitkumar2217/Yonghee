import type { PackageMetadata, VersionMetadata } from './types.js';

/**
 * The registry abstraction. See ARCHITECTURE.md §2 — the resolver and
 * installer depend only on this interface, never on a concrete registry
 * implementation, so the npm public registry, a private registry, a
 * local mirror, etc. are all interchangeable behind it.
 */
export interface Registry {
  /** Fetches full metadata (all published versions + dist-tags) for a package name. */
  getPackageMetadata(name: string): Promise<PackageMetadata>;

  /** Fetches metadata for one specific published version. */
  getPackageVersion(name: string, version: string): Promise<VersionMetadata>;

  /** Resolves the tarball download URL for one specific published version. */
  getTarballURL(name: string, version: string): Promise<string>;

  /**
   * Downloads a package's tarball to `destPath` and returns its verified
   * integrity hash. Real implementations delegate to the network layer
   * (§9); this exists on the Registry interface (rather than only inside
   * Installer/Cache) because *how* to fetch bytes for a given package
   * version is registry-specific — a local/mirror registry might read
   * from disk instead of making an HTTP request at all.
   */
  downloadPackage(name: string, version: string, destPath: string): Promise<{ integrity: string }>;
}
