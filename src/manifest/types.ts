/**
 * Typed, validated representation of a package.json file.
 * See ARCHITECTURE.md §13/§14.
 */
export interface PackageManifest {
  name: string;
  version: string;
  dependencies: Readonly<Record<string, string>>;
  devDependencies: Readonly<Record<string, string>>;
  optionalDependencies: Readonly<Record<string, string>>;
  peerDependencies: Readonly<Record<string, string>>;
  scripts: Readonly<Record<string, string>>;

  /**
   * The full, originally-parsed JSON object, preserved verbatim so that
   * writing changes back to package.json (e.g. after `--save`) can patch
   * only the touched fields instead of re-serializing the whole file and
   * losing key ordering or fields yonghee doesn't understand (e.g.
   * "browserslist", "engines").
   */
  raw: Readonly<Record<string, unknown>>;
}

/** The subset of dependency fields a manifest may declare. */
export type DependencyFieldName =
  'dependencies' | 'devDependencies' | 'optionalDependencies' | 'peerDependencies';

export const DEPENDENCY_FIELD_NAMES: readonly DependencyFieldName[] = [
  'dependencies',
  'devDependencies',
  'optionalDependencies',
  'peerDependencies',
];
