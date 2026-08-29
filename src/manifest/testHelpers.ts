import type { PackageManifest } from './types.js';

/** Builds a PackageManifest with sensible test defaults, overridable per-field. */
export function makeManifest(overrides: Partial<PackageManifest> = {}): PackageManifest {
  return {
    name: overrides.name ?? 'test-project',
    version: overrides.version ?? '1.0.0',
    dependencies: overrides.dependencies ?? {},
    devDependencies: overrides.devDependencies ?? {},
    optionalDependencies: overrides.optionalDependencies ?? {},
    peerDependencies: overrides.peerDependencies ?? {},
    scripts: overrides.scripts ?? {},
    raw: overrides.raw ?? Object.freeze({}),
  };
}
