/* eslint-disable @typescript-eslint/require-await --
   This fake implements the async FileSystem interface, but several
   methods (exists, readFile, writeFile, readdir, stat) have no real I/O
   to await — everything is synchronous Map access. Keeping them `async`
   matches the interface's Promise-returning contract exactly, which is
   what lets tests swap this in for NodeFileSystem without special-casing. */
import * as path from 'node:path';

import { FilesystemError } from '../errors/index.js';
import type { FileSystem } from './FileSystem.js';

interface FileEntry {
  type: 'file';
  data: Buffer;
  mtimeMs: number;
}

interface DirEntry {
  type: 'dir';
  mtimeMs: number;
}

type Entry = FileEntry | DirEntry;

/**
 * In-memory implementation of {@link FileSystem}, for unit/integration
 * tests that need real filesystem *semantics* (atomicity, missing-parent
 * errors, etc.) without touching disk.
 *
 * Paths are normalized (via node:path.normalize) but otherwise treated as
 * opaque strings — this fake does not simulate a real directory tree with
 * separate inode-like objects, it's a flat map keyed by normalized path,
 * which is sufficient for everything yonghee's domain logic needs to
 * exercise (existence, atomic replace, directory listing).
 */
export class InMemoryFileSystem implements FileSystem {
  private readonly entries = new Map<string, Entry>();

  /**
   * @param seedDirs Additional directories (and their ancestors) to
   *   pre-create, e.g. `['/work']` for tests that want a ready-to-use
   *   working directory without an extra `await mkdir(...)` per test.
   */
  public constructor(seedDirs: readonly string[] = []) {
    // The root always "exists" as a directory.
    this.entries.set(path.normalize('/'), { type: 'dir', mtimeMs: Date.now() });

    for (const dir of seedDirs) {
      let current = path.normalize('/');
      for (const segment of path.normalize(dir).split(path.sep).filter(Boolean)) {
        current = path.join(current, segment);
        if (!this.entries.has(current)) {
          this.entries.set(current, { type: 'dir', mtimeMs: Date.now() });
        }
      }
    }
  }

  private norm(target: string): string {
    return path.normalize(target);
  }

  public async exists(target: string): Promise<boolean> {
    return this.entries.has(this.norm(target));
  }

  public async readFile(target: string): Promise<Buffer> {
    const entry = this.entries.get(this.norm(target));
    if (!entry || entry.type !== 'file') {
      throw new FilesystemError('readFile', target, 'ENOENT: no such file');
    }
    return Buffer.from(entry.data);
  }

  public async writeFile(target: string, data: Buffer | string): Promise<void> {
    const key = this.norm(target);
    this.assertParentIsDir(key, 'writeFile');
    this.entries.set(key, {
      type: 'file',
      data: Buffer.isBuffer(data) ? Buffer.from(data) : Buffer.from(data, 'utf8'),
      mtimeMs: Date.now(),
    });
  }

  public async mkdir(target: string, options?: { recursive?: boolean }): Promise<void> {
    const key = this.norm(target);
    if (this.entries.has(key)) {
      const existing = this.entries.get(key);
      if (existing?.type === 'dir') return; // idempotent, like fs.mkdir(recursive: true)
      throw new FilesystemError('mkdir', target, 'EEXIST: a file already exists at this path');
    }

    const parent = path.dirname(key);
    const parentExists = this.entries.get(parent);
    if (!parentExists || parentExists.type !== 'dir') {
      if (options?.recursive) {
        await this.mkdir(parent, options);
      } else {
        throw new FilesystemError('mkdir', target, 'ENOENT: parent directory does not exist');
      }
    }

    this.entries.set(key, { type: 'dir', mtimeMs: Date.now() });
  }

  public async remove(target: string, options?: { recursive?: boolean }): Promise<void> {
    const key = this.norm(target);
    const entry = this.entries.get(key);
    if (!entry) return; // force: true semantics — removing a nonexistent path is a no-op

    if (entry.type === 'dir') {
      const children = this.childrenOf(key);
      if (children.length > 0 && !options?.recursive) {
        throw new FilesystemError('remove', target, 'ENOTEMPTY: directory not empty');
      }
      for (const child of children) {
        await this.remove(child, { recursive: true });
      }
    }

    this.entries.delete(key);
  }

  public async rename(from: string, to: string): Promise<void> {
    const fromKey = this.norm(from);
    const toKey = this.norm(to);
    const entry = this.entries.get(fromKey);
    if (!entry) {
      throw new FilesystemError('rename', `${from} -> ${to}`, 'ENOENT: source does not exist');
    }
    this.assertParentIsDir(toKey, 'rename');

    // If renaming a directory, move all descendants too.
    if (entry.type === 'dir') {
      for (const child of this.childrenOf(fromKey)) {
        const rel = path.relative(fromKey, child);
        await this.rename(child, path.join(toKey, rel));
      }
    }

    this.entries.delete(fromKey);
    this.entries.set(toKey, { ...entry, mtimeMs: Date.now() });
  }

  public async copy(from: string, to: string): Promise<void> {
    const fromKey = this.norm(from);
    const entry = this.entries.get(fromKey);
    if (!entry) {
      throw new FilesystemError('copy', `${from} -> ${to}`, 'ENOENT: source does not exist');
    }
    const toKey = this.norm(to);
    this.assertParentIsDir(toKey, 'copy');
    this.entries.set(
      toKey,
      entry.type === 'file' ? { ...entry, data: Buffer.from(entry.data) } : { ...entry },
    );

    if (entry.type === 'dir') {
      for (const child of this.childrenOf(fromKey)) {
        const rel = path.relative(fromKey, child);
        await this.copy(child, path.join(toKey, rel));
      }
    }
  }

  public async atomicWrite(target: string, data: Buffer | string): Promise<void> {
    // In-memory Map.set is already atomic from the perspective of any
    // caller of this fake (no concurrent readers can observe a torn
    // write), so this can just delegate to writeFile — the real,
    // disk-backed NodeFileSystem is where the temp-file+rename dance
    // actually matters.
    await this.writeFile(target, data);
  }

  public async readdir(target: string): Promise<string[]> {
    const key = this.norm(target);
    const entry = this.entries.get(key);
    if (!entry || entry.type !== 'dir') {
      throw new FilesystemError('readdir', target, 'ENOENT: not a directory');
    }
    return this.childrenOf(key).map((child) => path.basename(child));
  }

  public async stat(
    target: string,
  ): Promise<{ size: number; mtimeMs: number; isDirectory: boolean } | null> {
    const entry = this.entries.get(this.norm(target));
    if (!entry) return null;
    return {
      size: entry.type === 'file' ? entry.data.byteLength : 0,
      mtimeMs: entry.mtimeMs,
      isDirectory: entry.type === 'dir',
    };
  }

  /** Direct (non-recursive) children of a directory key. */
  private childrenOf(dirKey: string): string[] {
    const children: string[] = [];
    for (const key of this.entries.keys()) {
      if (key === dirKey) continue;
      if (path.dirname(key) === dirKey) children.push(key);
    }
    return children;
  }

  private assertParentIsDir(key: string, operation: string): void {
    const parent = path.dirname(key);
    if (parent === key) return; // filesystem root
    const parentEntry = this.entries.get(parent);
    if (!parentEntry || parentEntry.type !== 'dir') {
      throw new FilesystemError(operation, key, 'ENOENT: parent directory does not exist');
    }
  }
}
