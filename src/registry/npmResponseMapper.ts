import { NetworkError } from '../errors/index.js';
import type { PackageMetadata, VersionMetadata } from './types.js';
 
export function packageMetadataUrl(registryBaseUrl: string, name: string): string {
  const base = registryBaseUrl.replace(/\/$/, '');
  const encodedName = name.startsWith('@') ? name.replace('/', '%2F') : name;
  return `${base}/${encodedName}`;
}
 
export function mapNpmResponseToPackageMetadata(
  raw: unknown,
  requestedName: string,
  sourceUrl: string,
): PackageMetadata {
  if (typeof raw !== 'object' || raw === null) {
    throw new NetworkError(
      sourceUrl,
      `registry response for "${requestedName}" was not a JSON object`,
      1,
    );
  }

  const obj = raw as Record<string, unknown>;
  const name = typeof obj['name'] === 'string' ? obj['name'] : requestedName;

  const rawVersions = obj['versions'];
  if (typeof rawVersions !== 'object' || rawVersions === null) {
    throw new NetworkError(
      sourceUrl,
      `registry response for "${requestedName}" is missing a "versions" object`,
      1,
    );
  }

  const versions: Record<string, VersionMetadata> = {};
  for (const [version, entry] of Object.entries(rawVersions as Record<string, unknown>)) {
    const mapped = mapVersionEntry(entry, name, version);
    if (mapped) versions[version] = mapped;
  }

  const rawDistTags = obj['dist-tags'];
  const distTags: Record<string, string> =
    typeof rawDistTags === 'object' && rawDistTags !== null
      ? Object.fromEntries(
          Object.entries(rawDistTags as Record<string, unknown>).filter(
            (entry): entry is [string, string] => typeof entry[1] === 'string',
          ),
        )
      : {};

  return { name, distTags, versions };
}

function mapVersionEntry(
  entry: unknown,
  packageName: string,
  version: string,
): VersionMetadata | null {
  if (typeof entry !== 'object' || entry === null) return null;
  const obj = entry as Record<string, unknown>;

  const dist = obj['dist'];
  if (typeof dist !== 'object' || dist === null) return null;
  const distObj = dist as Record<string, unknown>;
  const tarball = distObj['tarball'];
  if (typeof tarball !== 'string') return null; // can't install a version with no download URL

  const integrity = typeof distObj['integrity'] === 'string' ? distObj['integrity'] : '';
  const shasum = typeof distObj['shasum'] === 'string' ? distObj['shasum'] : undefined;

  const dependencies = asStringRecord(obj['dependencies']);
  const devDependencies = asStringRecord(obj['devDependencies']);
  const optionalDependencies = asStringRecord(obj['optionalDependencies']);
  const peerDependencies = asStringRecord(obj['peerDependencies']);

  return {
    name: packageName,
    version,
    ...(dependencies !== undefined ? { dependencies } : {}),
    ...(devDependencies !== undefined ? { devDependencies } : {}),
    ...(optionalDependencies !== undefined ? { optionalDependencies } : {}),
    ...(peerDependencies !== undefined ? { peerDependencies } : {}),
    dist: { tarball, integrity, ...(shasum !== undefined ? { shasum } : {}) },
  };
}

function asStringRecord(value: unknown): Record<string, string> | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const result: Record<string, string> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (typeof val === 'string') result[key] = val;
  }
  return result;
}
