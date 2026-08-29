import type { PackageMetadata, VersionMetadata } from './types.js';
 
export interface Registry {
  /** Fetches full metadata (all published versions + dist-tags) for a package name. */
  getPackageMetadata(name: string): Promise<PackageMetadata>;

  /** Fetches metadata for one specific published version. */
  getPackageVersion(name: string, version: string): Promise<VersionMetadata>;

  /** Resolves the tarball download URL for one specific published version. */
  getTarballURL(name: string, version: string): Promise<string>;
 
  downloadPackage(name: string, version: string, destPath: string): Promise<{ integrity: string }>;
}
