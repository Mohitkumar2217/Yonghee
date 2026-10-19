import { createHash } from 'node:crypto';

import type { PackageManifest } from '../manifest/index.js';

function sortRecord(record: Readonly<Record<string, string>>): Record<string, string> {
  const sorted: Record<string, string> = {};
  for (const key of Object.keys(record).sort()) {
    const value = record[key];
    if (value !== undefined) sorted[key] = value;
  }
  return sorted;
}

/**
 * Stable hash of the manifest fields that affect resolution. Key order
 * inside each dependency map is normalized, so reordering entries in
 * package.json does not make a lockfile look stale. Scripts and unknown
 * fields are deliberately excluded: changing them cannot change what
 * gets resolved.
 */
export function computeManifestHash(manifest: PackageManifest): string {
  const relevant = {
    name: manifest.name,
    version: manifest.version,
    dependencies: sortRecord(manifest.dependencies),
    devDependencies: sortRecord(manifest.devDependencies),
    optionalDependencies: sortRecord(manifest.optionalDependencies),
    peerDependencies: sortRecord(manifest.peerDependencies),
  };
  return createHash('sha256').update(JSON.stringify(relevant)).digest('hex');
}

function sortKeysDeep(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeysDeep);
  if (value !== null && typeof value === 'object') {
    const source = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(source).sort()) {
      sorted[key] = sortKeysDeep(source[key]);
    }
    return sorted;
  }
  return value;
}

/**
 * Deterministic JSON: keys sorted recursively, 2-space indent, trailing
 * newline. Two structurally equal objects always serialize to identical
 * bytes, which is what makes lockfile output reproducible regardless of
 * graph iteration order.
 */
export function canonicalStringify(value: unknown): string {
  return `${JSON.stringify(sortKeysDeep(value), null, 2)}\n`;
}
