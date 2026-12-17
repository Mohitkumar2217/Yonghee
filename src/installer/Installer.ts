import { randomBytes } from 'node:crypto';
import * as path from 'node:path';

import type { Cache } from '../cache/index.js';
import type { FileSystem } from '../filesystem/index.js';
import type { LayoutPlan } from '../flattener/index.js';
import type { DependencyGraph, PackageNode } from '../graph/index.js';
import type { Logger, ProgressReporter } from '../logging/index.js';
import { NoopProgressReporter } from '../logging/index.js';
import type { Registry } from '../registry/index.js';
import type { TarExtractor } from './TarExtractor.js';

export interface InstallOptions {
  /** Absolute real path to the project root (where `node_modules` lives). */
  projectRoot: string;
}

export interface InstallFailure {
  nodeKey: string;
  targetPath: string;
  error: Error;
}

export interface InstallResult {
  installedCount: number;
  failed: readonly InstallFailure[];
}

const SCRATCH_DIR_NAME = '.yonghee-tmp';

/**
 * Materializes a resolved {@link DependencyGraph} + {@link LayoutPlan}
 * onto real disk. See ARCHITECTURE.md §11/§12.
 *
 * For each unique package version:
 *  1. Check the {@link Cache} first (by integrity hash — already known
 *     from the graph, since the resolver captured it from registry
 *     metadata). On a hit, skip the network entirely.
 *  2. On a miss, download via `Registry.downloadPackage` into a scratch
 *     temp file, read it into memory, hand it to `Cache.put` (which
 *     independently re-verifies integrity), then discard the scratch file.
 *  3. Extract into a temp directory adjacent to the final target
 *     (same parent, so the final `rename` is atomic — same reasoning
 *     as `FileSystem.atomicWrite`), then rename it into place.
 *
 * A package that appears at multiple physical locations in the layout
 * plan (non-hoisted, multiple requesters — see the Flattener) is only
 * ever downloaded/cached ONCE, but extracted once per location.
 *
 * Failures are per-entry: one package failing to install doesn't stop
 * the rest, and doesn't touch anything already successfully installed
 * (§12's "already-committed installs stay in place" model) — the
 * caller gets back exactly which entries failed and why. This project
 * doesn't write a lockfile from a partially-failed install (see the
 * lockfile module), which is what keeps a failed run safe to just retry.
 */
export class Installer {
  public constructor(
    private readonly fileSystem: FileSystem,
    private readonly cache: Cache,
    private readonly registry: Registry,
    private readonly tarExtractor: TarExtractor,
    private readonly logger: Logger,
    private readonly progress: ProgressReporter = new NoopProgressReporter(),
  ) {}

  public async apply(
    graph: DependencyGraph,
    plan: LayoutPlan,
    options: InstallOptions,
  ): Promise<InstallResult> {
    const scratchDir = path.join(options.projectRoot, 'node_modules', SCRATCH_DIR_NAME);
    await this.fileSystem.mkdir(scratchDir, { recursive: true });

    const cachedPathByNodeKey = new Map<string, string>();
    const failed: InstallFailure[] = [];
    let installedCount = 0;
    const totalEntries = plan.entries.length;

    if (totalEntries > 0) {
      this.progress.start(totalEntries, 'Installing');
    }

    for (let i = 0; i < plan.entries.length; i++) {
      const entry = plan.entries[i]!;
      try {
        let cachedTarballPath = cachedPathByNodeKey.get(entry.nodeKey);
        if (!cachedTarballPath) {
          const node = graph.getNode(entry.nodeKey);
          if (!node) {
            throw new Error(
              `internal invariant violated: layout entry references unknown node "${entry.nodeKey}"`,
            );
          }
          cachedTarballPath = await this.ensureCached(node, scratchDir);
          cachedPathByNodeKey.set(entry.nodeKey, cachedTarballPath);
        }

        const targetAbsolutePath = path.join(options.projectRoot, ...entry.targetPath.split('/'));
        await this.installOneLocation(cachedTarballPath, targetAbsolutePath, entry.nodeKey);
        installedCount += 1;
      } catch (error) {
        const normalizedError = error instanceof Error ? error : new Error(String(error));
        this.logger.error(`failed to install "${entry.nodeKey}" at "${entry.targetPath}"`, {
          nodeKey: entry.nodeKey,
          targetPath: entry.targetPath,
          reason: normalizedError.message,
        });
        failed.push({
          nodeKey: entry.nodeKey,
          targetPath: entry.targetPath,
          error: normalizedError,
        });
      } finally {
        if (totalEntries > 0) {
          this.progress.update(i + 1, entry.nodeKey);
        }
      }
    }

    if (totalEntries > 0) {
      this.progress.finish('Installed');
    }

    // Best-effort scratch cleanup; failing to remove it isn't itself an
    // install failure (leftover scratch files are harmless and get
    // cleaned up by the next install anyway).
    await this.fileSystem.remove(scratchDir, { recursive: true }).catch(() => undefined);

    return { installedCount, failed };
  }

  private async ensureCached(node: PackageNode, scratchDir: string): Promise<string> {
    const existing = await this.cache.getPath(node.integrity);
    if (existing) return existing;

    const scratchTarballPath = path.join(
      scratchDir,
      `download-${randomBytes(6).toString('hex')}.tgz`,
    );
    await this.registry.downloadPackage(node.name, node.version, scratchTarballPath);

    const bytes = await this.fileSystem.readFile(scratchTarballPath);
    const cachedPath = await this.cache.put(node.integrity, bytes);
    await this.fileSystem.remove(scratchTarballPath).catch(() => undefined);

    return cachedPath;
  }

  private async installOneLocation(
    cachedTarballPath: string,
    targetAbsolutePath: string,
    packageSpec: string,
  ): Promise<void> {
    const parentDir = path.dirname(targetAbsolutePath);
    await this.fileSystem.mkdir(parentDir, { recursive: true });

    const tempDir = path.join(parentDir, `.yonghee-tmp-${randomBytes(6).toString('hex')}`);
    await this.fileSystem.mkdir(tempDir, { recursive: true });

    try {
      await this.tarExtractor.extract(cachedTarballPath, tempDir, packageSpec);

      if (await this.fileSystem.exists(targetAbsolutePath)) {
        await this.fileSystem.remove(targetAbsolutePath, { recursive: true });
      }
      await this.fileSystem.rename(tempDir, targetAbsolutePath);
    } catch (error) {
      // The temp dir (whatever got extracted into it, or nothing at all
      // if extraction was rejected before writing anything) is
      // discarded — the real target path is never touched by a failed
      // install, which is the whole point of extracting into a sibling
      // temp dir first instead of extracting directly into place.
      await this.fileSystem.remove(tempDir, { recursive: true }).catch(() => undefined);
      throw error;
    }
  }
}
