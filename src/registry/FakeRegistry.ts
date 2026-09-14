import { PackageNotFoundError } from '../errors/index.js';
import type { FileSystem } from '../filesystem/index.js';
import { computeSha512Integrity } from '../security/index.js';
import type { Registry } from './Registry.js';
import type { PackageMetadata, VersionMetadata } from './types.js';

export interface FakeRegistryOptions {
  /**
   * Optional FileSystem to write fake tarball bytes into on
   * `downloadPackage` calls. Omit it if a test never calls
   * `downloadPackage` (e.g. resolver tests, which only ever call
   * `getPackageMetadata`).
   */
  fileSystem?: FileSystem;
}

/**
 * In-memory {@link Registry} implementation, seeded up front from a set
 * of {@link PackageMetadata} fixtures (see `fixtures.ts`). This is what
 * lets the resolver (Day 6+) be built and tested against realistic,
 * deterministic package data before a single real network request is
 * made — see ARCHITECTURE.md §21's fake-registry testing strategy.
 */
export class FakeRegistry implements Registry {
  private readonly packages = new Map<string, PackageMetadata>();
  private readonly fileSystem: FileSystem | undefined;
  private readonly tarballOverrides = new Map<string, Buffer>();

  /**
   * Every `getPackageMetadata` call, in order, recorded for tests that
   * want to assert on request *counts* — e.g. "the resolver should only
   * fetch each package's metadata once per resolve() call, even if
   * multiple dependents request it" (ARCHITECTURE.md §5.6).
   */
  public readonly metadataRequestLog: string[] = [];

  public constructor(
    seed: Readonly<Record<string, PackageMetadata>> = {},
    options: FakeRegistryOptions = {},
  ) {
    for (const [name, metadata] of Object.entries(seed)) {
      this.packages.set(name, metadata);
    }
    this.fileSystem = options.fileSystem;
  }

  /** Adds or replaces one package's metadata after construction — handy for building up a scenario incrementally in a test. */
  public seed(metadata: PackageMetadata): void {
    this.packages.set(metadata.name, metadata);
  }

  /**
   * Overrides the exact bytes `downloadPackage` writes for one specific
   * version — used by Installer tests that need a REAL gzipped tarball
   * (built via `installer/tar`'s hand-rolled writer) instead of the
   * generic placeholder string, so extraction can be exercised
   * end-to-end through the same Registry abstraction the real
   * Installer uses.
   */
  public setTarballContent(name: string, version: string, data: Buffer): void {
    this.tarballOverrides.set(`${name}@${version}`, data);
  }

  // This method MUST stay declared `async` even though its body is a
  // synchronous in-memory lookup with no `await` — because it can throw
  // (PackageNotFoundError). A non-async function that throws does so
  // synchronously, not as a Promise rejection, which breaks every real
  // caller doing `.catch(...)` on it (see the regression test in
  // filesystem/InMemoryFileSystem.specific.test.ts for the exact
  // failure mode this caused once already in this repo).
  // eslint-disable-next-line @typescript-eslint/require-await
  public async getPackageMetadata(name: string): Promise<PackageMetadata> {
    this.metadataRequestLog.push(name);
    const metadata = this.packages.get(name);
    if (!metadata) {
      throw new PackageNotFoundError(name);
    }
    return metadata;
  }

  public async getPackageVersion(name: string, version: string): Promise<VersionMetadata> {
    const metadata = await this.getPackageMetadata(name);
    const versionMetadata = metadata.versions[version];
    if (!versionMetadata) {
      throw new PackageNotFoundError(name, version);
    }
    return versionMetadata;
  }

  public async getTarballURL(name: string, version: string): Promise<string> {
    const versionMetadata = await this.getPackageVersion(name, version);
    return versionMetadata.dist.tarball;
  }

  public async downloadPackage(
    name: string,
    version: string,
    destPath: string,
    onProgress?: (receivedBytes: number, totalBytes: number | null) => void,
  ): Promise<{ integrity: string }> {
    // Validates the package/version actually exist in this fixture set
    // (throws PackageNotFoundError otherwise) — the returned metadata
    // itself isn't needed below.
    await this.getPackageVersion(name, version);

    // Not necessarily a real tarball — just enough fake content for
    // tests that exercise the download → cache → extract pipeline
    // without needing real gzip/tar bytes, UNLESS a test has provided
    // real bytes via setTarballContent (Installer tests do this).
    //
    // Critically, this computes the REAL SHA-512 of whatever bytes are
    // actually written — matching NpmRegistry's honest behavior — rather
    // than trusting the fixture's (possibly arbitrary) declared
    // dist.integrity. A fixture's placeholder integrity value has no
    // reason to match real content bytes, and returning it anyway would
    // make every downstream integrity check (Cache.put, in particular)
    // either silently wrong or spuriously throw.
    const override = this.tarballOverrides.get(`${name}@${version}`);
    const data = override ?? Buffer.from(`fake-tarball-contents:${name}@${version}`, 'utf8');
    const integrity = computeSha512Integrity(data);

    if (this.fileSystem) {
      await this.fileSystem.writeFile(destPath, data);
      onProgress?.(data.byteLength, data.byteLength);
    }

    return { integrity };
  }

  /** How many times a given package's metadata was actually requested. Test convenience over `metadataRequestLog`. */
  public requestCountFor(name: string): number {
    return this.metadataRequestLog.filter((entry) => entry === name).length;
  }
}
