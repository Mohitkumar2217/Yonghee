import { createHash } from 'node:crypto';

import { IntegrityError, NetworkError, PackageNotFoundError } from '../errors/index.js';
import type { FileSystem } from '../filesystem/index.js';
import type { NetworkClient } from '../network/index.js';
import { mapNpmResponseToPackageMetadata, packageMetadataUrl } from './npmResponseMapper.js';
import type { Registry } from './Registry.js';
import type { PackageMetadata, VersionMetadata } from './types.js';
 
function computeSha512Integrity(data: Buffer): string {
  return `sha512-${createHash('sha512').update(data).digest('base64')}`;
}

export interface NpmRegistryOptions {
  /** Base registry URL, e.g. "https://registry.npmjs.org". No trailing slash required. */
  registryUrl: string;
}
 
export class NpmRegistry implements Registry {
  private readonly registryUrl: string;

  public constructor(
    private readonly networkClient: NetworkClient,
    private readonly fileSystem: FileSystem,
    options: NpmRegistryOptions,
  ) {
    this.registryUrl = options.registryUrl;
  }

  public async getPackageMetadata(name: string): Promise<PackageMetadata> {
    const url = packageMetadataUrl(this.registryUrl, name);
    const response = await this.networkClient.get(url);

    if (response.status === 404) {
      throw new PackageNotFoundError(name);
    }
    if (response.status < 200 || response.status >= 300) {
      throw new NetworkError(url, `unexpected HTTP status ${response.status}`, 1);
    }

    let raw: unknown;
    try {
      raw = JSON.parse(response.body.toString('utf8'));
    } catch (cause) {
      throw new NetworkError(
        url,
        `invalid JSON response: ${cause instanceof Error ? cause.message : String(cause)}`,
        1,
      );
    }

    return mapNpmResponseToPackageMetadata(raw, name, url);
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
    const tarballUrl = versionMetadata.dist.tarball;

    const response = await this.networkClient.get(tarballUrl);
    if (response.status < 200 || response.status >= 300) {
      throw new NetworkError(tarballUrl, `unexpected HTTP status ${response.status}`, 1);
    }

    const computedIntegrity = computeSha512Integrity(response.body);
 
    if (versionMetadata.dist.integrity && computedIntegrity !== versionMetadata.dist.integrity) {
      throw new IntegrityError(
        `${name}@${version}`,
        versionMetadata.dist.integrity,
        computedIntegrity,
      );
    }

    await this.fileSystem.writeFile(destPath, response.body);

    return { integrity: versionMetadata.dist.integrity || computedIntegrity };
  }
}
