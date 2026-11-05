import * as path from 'node:path';

import type { FileSystem } from '../filesystem/index.js';

/**
 * Removes packages from `node_modules` that are not in `keep` (the set
 * of `targetPath`s from the current LayoutPlan, forward-slash relative
 * to the project root). Returns the relative paths that were removed.
 *
 * Walks package directories only: for a kept package it descends into
 * that package's own `node_modules` (nested copies) but never into its
 * other contents. Entries starting with "." (`.bin`, `.yonghee-tmp`,
 * hidden bookkeeping) are never touched, and neither are loose files.
 * Scope directories (`@scope`) are removed once they end up empty.
 *
 * Only call this after a fully successful install: pruning against a
 * plan that partly failed could delete a package that was already on
 * disk from an earlier install.
 */
export async function pruneNodeModules(
  fileSystem: FileSystem,
  projectRoot: string,
  keep: ReadonlySet<string>,
): Promise<string[]> {
  const removed: string[] = [];
  const absolute = (relative: string): string => path.join(projectRoot, ...relative.split('/'));

  const isDirectory = async (relative: string): Promise<boolean> =>
    (await fileSystem.stat(absolute(relative)))?.isDirectory === true;

  const handlePackage = async (relative: string): Promise<void> => {
    if (!(await isDirectory(relative))) return;
    if (keep.has(relative)) {
      const nested = `${relative}/node_modules`;
      if (await isDirectory(nested)) await pruneDirectory(nested);
      return;
    }
    await fileSystem.remove(absolute(relative), { recursive: true });
    removed.push(relative);
  };

  const pruneDirectory = async (relative: string): Promise<void> => {
    for (const name of await fileSystem.readdir(absolute(relative))) {
      if (name.startsWith('.')) continue;

      if (name.startsWith('@')) {
        const scopeRelative = `${relative}/${name}`;
        if (!(await isDirectory(scopeRelative))) continue;
        for (const child of await fileSystem.readdir(absolute(scopeRelative))) {
          if (!child.startsWith('.')) await handlePackage(`${scopeRelative}/${child}`);
        }
        if ((await fileSystem.readdir(absolute(scopeRelative))).length === 0) {
          await fileSystem.remove(absolute(scopeRelative), { recursive: true });
        }
      } else {
        await handlePackage(`${relative}/${name}`);
      }
    }
  };

  if (await isDirectory('node_modules')) await pruneDirectory('node_modules');
  return removed;
}
