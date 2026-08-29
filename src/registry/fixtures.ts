import type { PackageMetadata, VersionMetadata } from './types.js';
 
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
