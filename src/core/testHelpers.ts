import type { FileSystem } from '../filesystem/index.js';
import { buildUstarTarball } from '../installer/tarFixtures.js';
import { FakeRegistry } from '../registry/FakeRegistry.js';
import type { PackageMetadata, VersionMetadata } from '../registry/index.js';
import { computeSha512Integrity } from '../security/index.js';

export interface FixtureVersion {
  version: string;
  dependencies?: Record<string, string>;
}

export interface FixturePackage {
  name: string;
  versions: FixtureVersion[];
}

/**
 * A real, extractable archive for one fixture package version: an
 * index.js exporting "<name>@<version>" and a package.json. Shared by
 * the in-memory fake registry and the local HTTP registry used in
 * end-to-end tests, so both serve identical bytes.
 */
export function buildFixtureTarball(
  name: string,
  version: string,
  dependencies?: Record<string, string>,
): Buffer {
  return buildUstarTarball([
    {
      path: 'package/index.js',
      content: `module.exports = ${JSON.stringify(`${name}@${version}`)};`,
    },
    {
      path: 'package/package.json',
      content: JSON.stringify({ name, version, ...(dependencies ? { dependencies } : {}) }),
    },
  ]);
}

/**
 * Builds a FakeRegistry whose tarballs are REAL archives (extractable by
 * the real `tar` package), with `dist.integrity` set to the true SHA-512
 * of those exact bytes — so the whole pipeline (cache integrity checks,
 * extraction) runs for real. Each package's index.js exports
 * "<name>@<version>" so tests can read it back from disk and know which
 * version landed where.
 */
export function makeRealTarballRegistry(
  packages: FixturePackage[],
  fileSystem: FileSystem,
): FakeRegistry {
  const registry = new FakeRegistry({}, { fileSystem });
  seedRealPackages(registry, packages);
  return registry;
}

/**
 * Adds (or replaces, per package name) packages in an existing registry.
 * Tests use this to "publish a new version" between two installs.
 */
export function seedRealPackages(registry: FakeRegistry, packages: FixturePackage[]): void {
  for (const pkg of packages) {
    const versions: Record<string, VersionMetadata> = {};
    for (const { version, dependencies } of pkg.versions) {
      const tarball = buildFixtureTarball(pkg.name, version, dependencies);
      registry.setTarballContent(pkg.name, version, tarball);
      versions[version] = {
        name: pkg.name,
        version,
        ...(dependencies ? { dependencies } : {}),
        dist: {
          tarball: `https://registry.example/${pkg.name}/-/${pkg.name}-${version}.tgz`,
          integrity: computeSha512Integrity(tarball),
        },
      };
    }
    const latest = pkg.versions[pkg.versions.length - 1]?.version ?? '0.0.0';
    const metadata: PackageMetadata = { name: pkg.name, distTags: { latest }, versions };
    registry.seed(metadata);
  }
}
