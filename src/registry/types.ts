/**
 * Types matching the shape of the real npm registry API (see
 * ARCHITECTURE.md §2), simplified to what yonghee actually needs.
 * A real `GET https://registry.npmjs.org/<pkg>` response has more
 * fields (maintainers, readme, time, etc.) — we intentionally don't
 * model those since nothing in yonghee reads them.
 */

export interface DistInfo {
  /** Tarball download URL. */
  tarball: string;
  /** Subresource-integrity-style hash, e.g. "sha512-...". Preferred over shasum. */
  integrity: string;
  /** Legacy SHA-1 hex digest, present on older published versions that predate `integrity`. */
  shasum?: string;
}

export interface VersionMetadata {
  name: string;
  version: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  /** Short human description, when the registry provides one (shown by `yonghee info`). */
  description?: string;
  license?: string;
  dist: DistInfo;
}

export interface PackageMetadata {
  name: string;
  /** e.g. { latest: "5.1.0", next: "6.0.0-beta.1" } */
  distTags: Readonly<Record<string, string>>;
  /** Every published version, keyed by version string. */
  versions: Readonly<Record<string, VersionMetadata>>;
}
