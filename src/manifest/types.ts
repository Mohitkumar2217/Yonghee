export interface PackageManifest {
  name: string;
  version: string;
  dependencies: Readonly<Record<string, string>>;
  devDependencies: Readonly<Record<string, string>>;
  optionalDependencies: Readonly<Record<string, string>>;
  peerDependencies: Readonly<Record<string, string>>;
  scripts: Readonly<Record<string, string>>;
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
