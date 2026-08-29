import { PackageNotFoundError } from '../errors/index.js';
import type { FileSystem } from '../filesystem/index.js';
import type { Registry } from './Registry.js';
import type { PackageMetadata, VersionMetadata } from './types.js';

export interface FakeRegistryOptions { 
  fileSystem?: FileSystem;
}
 
export class FakeRegistry implements Registry {
  private readonly packages = new Map<string, PackageMetadata>();
  private readonly fileSystem: FileSystem | undefined;
 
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
 
  public async getPackageMetadata(name: string): Promise<PackageMetadata> {
    await Promise.resolve();
    // eslint-disable-next-line @typescript-eslint/no-unsafe-call -- console methods are dynamically selected by key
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
  ): Promise<{ integrity: string }> {
    const versionMetadata = await this.getPackageVersion(name, version);

    if (this.fileSystem) { 
      await this.fileSystem.writeFile(destPath, `fake-tarball-contents:${name}@${version}`);
    }

    return { integrity: versionMetadata.dist.integrity };
  }

  /** How many times a given package's metadata was actually requested. Test convenience over `metadataRequestLog`. */
  public requestCountFor(name: string): number {
    return this.metadataRequestLog.filter((entry) => entry === name).length;
  }
}
