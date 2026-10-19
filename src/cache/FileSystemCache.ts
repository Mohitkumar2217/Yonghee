import * as path from 'node:path';

import { IntegrityError } from '../errors/index.js';
import type { FileSystem } from '../filesystem/index.js';
import { computeSha512Integrity, integrityToHex } from '../security/index.js';
import type { Cache, CacheStats } from './Cache.js';

export interface FileSystemCacheOptions {
  /** Cache root directory, e.g. resolved from config's `cacheDir` (ARCHITECTURE.md §23). */
  cacheDir: string;
}

/**
 * Real, disk-backed {@link Cache}, sharded by integrity hash. See
 * ARCHITECTURE.md §8:
 *
 *   <cacheDir>/store/sha512/<first 2 hex chars>/<remaining hex chars>
 *
 * Sharding by hash prefix avoids one giant flat directory (the same
 * trick pnpm and git use for their own content-addressable stores).
 *
 * Every read re-verifies the stored bytes against their claimed
 * integrity (§8's corruption-detection requirement) — a mismatch
 * evicts the corrupt entry and reports it as a cache miss rather than
 * handing back bad data. This is a deliberate simplification: full
 * re-verification on every read costs some CPU that a "trust normally,
 * verify periodically" strategy would save, but it's the simplest
 * correct behavior for now and is exactly what the architecture doc
 * calls for; a `--trust-cache` fast path is a reasonable future addition.
 */
export class FileSystemCache implements Cache {
  private readonly storeRoot: string;

  public constructor(
    private readonly fileSystem: FileSystem,
    options: FileSystemCacheOptions,
  ) {
    // Use a canonical POSIX-style root for the content-addressable cache layout.
    // The cache is logically a sharded store defined in terms of URL-safe path
    // segments, and tests assert on `split('/')` semantics regardless of the OS.
    this.storeRoot = path.posix.join(
      normalizeToPosixPath(options.cacheDir),
      'store',
      'sha512',
    );
  }

  private storagePathFor(integrity: string): string {
    const hex = integrityToHex(integrity);
    const shard = hex.slice(0, 2);
    const rest = hex.slice(2);
    return path.posix.join(this.storeRoot, shard, rest);
  }

  public async getPath(integrity: string): Promise<string | null> {
    const storagePath = this.storagePathFor(integrity);
    if (!(await this.fileSystem.exists(storagePath))) return null;

    const data = await this.fileSystem.readFile(storagePath);
    const actualIntegrity = computeSha512Integrity(data);
    if (actualIntegrity !== integrity) {
      // Corrupted entry: evict it and report a miss rather than ever
      // handing back bytes that don't match what was asked for.
      await this.fileSystem.remove(storagePath);
      return null;
    }

    return storagePath;
  }

  public async get(integrity: string): Promise<Buffer | null> {
    const storagePath = await this.getPath(integrity);
    if (!storagePath) return null;
    return this.fileSystem.readFile(storagePath);
  }

  public async put(integrity: string, data: Buffer): Promise<string> {
    const actualIntegrity = computeSha512Integrity(data);
    if (actualIntegrity !== integrity) {
      throw new IntegrityError('cache.put', integrity, actualIntegrity);
    }

    const storagePath = this.storagePathFor(integrity);
    await this.fileSystem.mkdir(path.posix.dirname(storagePath), { recursive: true });
    await this.fileSystem.atomicWrite(storagePath, data);
    return storagePath;
  }

  public async stats(): Promise<CacheStats> {
    let shardDirs: string[];
    try {
      shardDirs = await this.fileSystem.readdir(this.storeRoot);
    } catch {
      return { entryCount: 0, totalBytes: 0 }; // store doesn't exist yet — an empty cache, not an error
    }

    let entryCount = 0;
    let totalBytes = 0;

    for (const shard of shardDirs) {
      const shardPath = path.posix.join(this.storeRoot, shard);
      let files: string[];
      try {
        files = await this.fileSystem.readdir(shardPath);
      } catch {
        continue;
      }

      for (const file of files) {
        const stat = await this.fileSystem.stat(path.posix.join(shardPath, file));
        if (stat && !stat.isDirectory) {
          entryCount += 1;
          totalBytes += stat.size;
        }
      }
    }

    return { entryCount, totalBytes };
  }

  public async clear(): Promise<void> {
    await this.fileSystem.remove(this.storeRoot, { recursive: true });
  }
}

function normalizeToPosixPath(input: string): string {
  const normalized = input.replace(/\\/g, '/');
  return normalized === '/' ? '/' : normalized.replace(/\/+/g, '/').replace(/\/$/, '');
}
