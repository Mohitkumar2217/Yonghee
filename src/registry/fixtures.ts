import type { PackageMetadata, VersionMetadata } from './types.js';

/**
 * Builds a minimal, valid {@link PackageMetadata} fixture. Callers only
 * specify what differs per version; dist info is auto-generated so tests
 * don't have to hand-write boilerplate tarball URLs/integrity hashes for
 * every single version.
 */
export function buildPackageMetadata(
  name: string,
  versions: Readonly<
    Record<
      string,
      Pick<
        VersionMetadata,
        'dependencies' | 'devDependencies' | 'optionalDependencies' | 'peerDependencies'
      >
    >
  >,
  options: { latest?: string } = {},
): PackageMetadata {
  const versionEntries: Record<string, VersionMetadata> = {};
  for (const [version, deps] of Object.entries(versions)) {
    versionEntries[version] = {
      name,
      version,
      ...deps,
      dist: {
        tarball: `https://registry.npmjs.org/${name}/-/${name}-${version}.tgz`,
        integrity: `sha512-fake-${name}-${version}`,
      },
    };
  }

  const versionList = Object.keys(versions);
  const latest = options.latest ?? versionList[versionList.length - 1] ?? '0.0.0';

  return {
    name,
    distTags: { latest },
    versions: versionEntries,
  };
}

/**
 * The conflict-resolution scenario used throughout ARCHITECTURE.md §5.4
 * and as the "golden test" for the resolver (§5.6):
 *
 *   A depends on: B ^2.0.0, C ^2.0.0
 *   B depends on: C ^1.0.0
 *
 * C is requested as both ^1.0.0 (by B) and ^2.0.0 (by A) — incompatible
 * ranges that can't hoist to one shared version. The correct resolution
 * hoists C@2.x (satisfies A, the direct dependent) and nests a private
 * C@1.x under B's own dependency scope (satisfies B).
 */
export function buildConflictScenarioFixtures(): Record<string, PackageMetadata> {
  return {
    a: buildPackageMetadata('a', {
      '1.0.0': { dependencies: { b: '^2.0.0', c: '^2.0.0' } },
    }),
    b: buildPackageMetadata('b', {
      '2.0.0': { dependencies: { c: '^1.0.0' } },
    }),
    c: buildPackageMetadata('c', {
      '1.0.0': {},
      '1.5.0': {},
      '2.0.0': {},
      '2.3.0': {},
    }),
  };
}

/**
 * A simple linear chain with no conflicts: root -> chain-a -> chain-b -> chain-c.
 * Useful as a baseline "happy path" fixture before exercising conflict logic.
 */
export function buildLinearChainFixtures(): Record<string, PackageMetadata> {
  return {
    'chain-a': buildPackageMetadata('chain-a', {
      '1.0.0': { dependencies: { 'chain-b': '^1.0.0' } },
    }),
    'chain-b': buildPackageMetadata('chain-b', {
      '1.0.0': { dependencies: { 'chain-c': '^1.0.0' } },
    }),
    'chain-c': buildPackageMetadata('chain-c', {
      '1.0.0': {},
    }),
  };
}

/**
 * A circular dependency: cycle-x depends on cycle-y, cycle-y depends
 * back on cycle-x. Legal in the real npm ecosystem (ARCHITECTURE.md
 * §5.5) — used to test that resolution terminates instead of looping
 * forever.
 */
export function buildCircularFixtures(): Record<string, PackageMetadata> {
  return {
    'cycle-x': buildPackageMetadata('cycle-x', {
      '1.0.0': { dependencies: { 'cycle-y': '^1.0.0' } },
    }),
    'cycle-y': buildPackageMetadata('cycle-y', {
      '1.0.0': { dependencies: { 'cycle-x': '^1.0.0' } },
    }),
  };
}

/** A package with a peer dependency, for testing peer-dependency handling (§5.4 — never silently duplicated). */
export function buildPeerDependencyFixtures(): Record<string, PackageMetadata> {
  return {
    'ui-library': buildPackageMetadata('ui-library', {
      '1.0.0': { peerDependencies: { react: '^18.0.0' } },
    }),
    react: buildPackageMetadata('react', {
      '17.0.0': {},
      '18.2.0': {},
    }),
  };
}
