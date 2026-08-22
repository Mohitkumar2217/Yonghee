import { randomBytes } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';

import { FilesystemError } from '../errors/index.js';
import type { FileSystem } from './FileSystem.js';

/**
 * Real, disk-backed implementation of {@link FileSystem}, wrapping
 * `node:fs/promises`. This is the only file in the codebase (besides its
 * own tests) that should ever import `node:fs` — see FileSystem.ts's doc
 * comment and the ESLint layering rule.
 */
export class NodeFileSystem implements FileSystem {
  public async exists(target: string): Promise<boolean> {
    try {
      await fs.access(target);
      return true;
    } catch {
      return false;
    }
  }

  public async readFile(target: string): Promise<Buffer> {
    try {
      return await fs.readFile(target);
    } catch (cause) {
      throw new FilesystemError('readFile', target, describeCause(cause));
    }
  }

  public async writeFile(target: string, data: Buffer | string): Promise<void> {
    try {
      await fs.writeFile(target, data);
    } catch (cause) {
      throw new FilesystemError('writeFile', target, describeCause(cause));
    }
  }

  public async mkdir(target: string, options?: { recursive?: boolean }): Promise<void> {
    try {
      await fs.mkdir(target, { recursive: options?.recursive ?? false });
    } catch (cause) {
      throw new FilesystemError('mkdir', target, describeCause(cause));
    }
  }

  public async remove(target: string, options?: { recursive?: boolean }): Promise<void> {
    try {
      await fs.rm(target, { recursive: options?.recursive ?? false, force: true });
    } catch (cause) {
      throw new FilesystemError('remove', target, describeCause(cause));
    }
  }

  public async rename(from: string, to: string): Promise<void> {
    try {
      await fs.rename(from, to);
    } catch (cause) {
      throw new FilesystemError('rename', `${from} -> ${to}`, describeCause(cause));
    }
  }

  public async copy(from: string, to: string): Promise<void> {
    try {
      await fs.cp(from, to, { recursive: true });
    } catch (cause) {
      throw new FilesystemError('copy', `${from} -> ${to}`, describeCause(cause));
    }
  }

  public async atomicWrite(target: string, data: Buffer | string): Promise<void> {
    const dir = path.dirname(target);
    const tempPath = path.join(
      dir,
      `.${path.basename(target)}.tmp-${randomBytes(6).toString('hex')}`,
    );

    try {
      // Write + fsync the temp file before renaming, so the data is durably
      // on disk before the rename makes it visible at the real path.
      const handle = await fs.open(tempPath, 'w');
      try {
        await handle.writeFile(data);
        await handle.sync();
      } finally {
        await handle.close();
      }

      await fs.rename(tempPath, target);
    } catch (cause) {
      // Best-effort cleanup of the temp file if something failed before rename.
      await fs.rm(tempPath, { force: true }).catch(() => undefined);
      throw new FilesystemError('atomicWrite', target, describeCause(cause));
    }
  }

  public async readdir(target: string): Promise<string[]> {
    try {
      return await fs.readdir(target);
    } catch (cause) {
      throw new FilesystemError('readdir', target, describeCause(cause));
    }
  }

  public async stat(
    target: string,
  ): Promise<{ size: number; mtimeMs: number; isDirectory: boolean } | null> {
    try {
      const result = await fs.stat(target);
      return {
        size: result.size,
        mtimeMs: result.mtimeMs,
        isDirectory: result.isDirectory(),
      };
    } catch (cause) {
      if (isNodeErrnoException(cause) && cause.code === 'ENOENT') {
        return null;
      }
      throw new FilesystemError('stat', target, describeCause(cause));
    }
  }
}

function isNodeErrnoException(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && 'code' in error;
}

function describeCause(cause: unknown): string {
  if (cause instanceof Error) return cause.message;
  return String(cause);
}
