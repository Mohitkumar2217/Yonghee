import { IntegrityError, NetworkError, PackageNotFoundError } from '../errors/index.js';
import type { FileSystem } from '../filesystem/index.js';
import type { NetworkClient } from '../network/index.js';
import { mapNpmResponseToPackageMetadata, packageMetadataUrl } from './npmResponseMapper.js';
import type { Registry } from './Registry.js';
import type { PackageMetadata, VersionMetadata } from './types.js';

export interface NpmRegistryOptions {
  /** Base registry URL, e.g. "https://registry.npmjs.org". No trailing slash required. */
  registryUrl: string;
}

/**
 * Real {@link Registry} implementation, talking to the actual npm
 * registry HTTP API via an injected {@link NetworkClient}. See
 * ARCHITECTURE.md §2.
 *
 * Depends on both `NetworkClient` (to fetch bytes) and `FileSystem` (to
 * write downloaded tarballs to disk) — Registry implementations are
 * allowed to depend on FileSystem even though NetworkClient itself isn't
 * (see the doc comment on `Registry.downloadPackage`): a registry could
 * just as easily be reading from a local mirror on disk instead of
 * making an HTTP request at all.
 *
 * `downloadPackage` uses `NetworkClient.downloadStream` (§9's streamed
 * download + incremental hashing), so the SHA-512 integrity check is
 * computed as bytes arrive over the network rather than as a separate
 * pass over an already-buffered response.
 */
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
    onProgress?: (receivedBytes: number, totalBytes: number | null) => void,
  ): Promise<{ integrity: string }> {
    const versionMetadata = await this.getPackageVersion(name, version);
    const tarballUrl = versionMetadata.dist.tarball;

    const result = await this.networkClient.downloadStream(
      tarballUrl,
      onProgress ? { onProgress } : {},
    );
    if (result.status < 200 || result.status >= 300) {
      throw new NetworkError(tarballUrl, `unexpected HTTP status ${result.status}`, 1);
    }

    // Only compare against the registry's advertised integrity if it
    // actually published one (very old packages may only have a
    // legacy shasum) — see the `dist.integrity` fallback logic in
    // npmResponseMapper.ts.
    if (versionMetadata.dist.integrity && result.integrity !== versionMetadata.dist.integrity) {
      throw new IntegrityError(
        `${name}@${version}`,
        versionMetadata.dist.integrity,
        result.integrity,
      );
    }

    await this.fileSystem.writeFile(destPath, result.body);

    return { integrity: versionMetadata.dist.integrity || result.integrity };
  }
}
