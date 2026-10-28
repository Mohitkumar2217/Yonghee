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

  for (const pkg of packages) {
    const versions: Record<string, VersionMetadata> = {};
    for (const { version, dependencies } of pkg.versions) {
      const tarball = buildUstarTarball([
        {
          path: 'package/index.js',
          content: `module.exports = ${JSON.stringify(`${pkg.name}@${version}`)};`,
        },
        {
          path: 'package/package.json',
          content: JSON.stringify({
            name: pkg.name,
            version,
            ...(dependencies ? { dependencies } : {}),
          }),
        },
      ]);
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

  return registry;
}
