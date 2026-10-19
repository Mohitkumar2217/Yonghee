import type { FileSystem } from '../filesystem/index.js';
import { canonicalStringify } from './manifestHash.js';
import type { LockfileData } from './types.js';

/**
 * Writes the lockfile atomically (temp file + rename), so a crash
 * mid-write can never leave a half-written lockfile behind
 * (ARCHITECTURE.md §7/§11). Output uses canonical JSON, so identical
 * data is always byte-identical on disk.
 */
export class LockfileWriter {
  public constructor(private readonly fileSystem: FileSystem) {}

  public async write(path: string, data: LockfileData): Promise<void> {
    await this.fileSystem.atomicWrite(path, canonicalStringify(data));
  }
}
