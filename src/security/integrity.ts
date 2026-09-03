import { createHash } from 'node:crypto';

/**
 * Computes an npm-style subresource-integrity hash: "sha512-<base64>".
 *
 * This lives here (rather than duplicated per-consumer) because more
 * than one place needs it: the Cache verifies data on `put`/`get`
 * (ARCHITECTURE.md §8), and it's the same format `NpmRegistry` compares
 * against the registry's advertised `dist.integrity`. Note that
 * `NodeNetworkClient.downloadStream` computes its own hash *incrementally*
 * chunk-by-chunk (§9) rather than calling this one-shot version — that's
 * a genuinely different computation (streaming vs. whole-buffer), not
 * duplicated logic.
 */
export function computeSha512Integrity(data: Buffer): string {
  return `sha512-${createHash('sha512').update(data).digest('base64')}`;
}

/**
 * Converts a "sha512-<base64>" integrity string into its raw hex digest
 * — used for filesystem-safe paths (e.g. the content-addressable
 * cache's sharded storage layout, ARCHITECTURE.md §8). Base64's `/` and
 * `+` characters aren't safe path segments; hex has no such problem.
 */
export function integrityToHex(integrity: string): string {
  const prefix = 'sha512-';
  if (!integrity.startsWith(prefix)) {
    throw new Error(`unsupported integrity format: "${integrity}" (expected "${prefix}...")`);
  }
  const base64 = integrity.slice(prefix.length);
  return Buffer.from(base64, 'base64').toString('hex');
}
