import type { PackageNode } from './types.js';

/** Builds a PackageNode with sensible test defaults, overridable per-field. */
export function makeNode(
  name: string,
  version: string,
  overrides: Partial<Omit<PackageNode, 'name' | 'version'>> = {},
): PackageNode {
  return {
    name,
    version,
    integrity: overrides.integrity ?? `sha512-fake-${name}-${version}`,
    resolvedURL:
      overrides.resolvedURL ?? `https://registry.npmjs.org/${name}/-/${name}-${version}.tgz`,
    devOnly: overrides.devOnly ?? false,
  };
}
