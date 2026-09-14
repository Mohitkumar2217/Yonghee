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
   *
   * `onProgress`, if provided, is called as bytes arrive (see
   * `NetworkClient.downloadStream`) — useful for CLI progress bars on
   * large downloads. Implementations that can't report progress
   * meaningfully (e.g. a local mirror doing a synchronous file copy)
   * may simply ignore it.
   */
  downloadPackage(
    name: string,
    version: string,
    destPath: string,
    onProgress?: (receivedBytes: number, totalBytes: number | null) => void,
  ): Promise<{ integrity: string }>;
}
