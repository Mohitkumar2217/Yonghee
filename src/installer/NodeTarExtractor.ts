import * as tar from 'tar';

import { ExtractionError } from '../errors/index.js';
import { isSafeTarEntryPath } from '../security/index.js';
import type { TarExtractor } from './TarExtractor.js';

/**
 * Real {@link TarExtractor}, built on the `tar` npm package.
 *
 * Uses a **list-then-extract** approach rather than validating entries
 * during extraction: `validateEntries` first walks every entry in the
 * archive (via `tar.t`, which only reads — never writes) and collects
 * any unsafe path or symlink target. Only if that whole pass comes back
 * clean does `extract` actually call `tar.x` to write anything.
 *
 * This is stronger than "abort and clean up mid-extraction": a
 * malicious archive never gets ANY of its entries written to disk in
 * the first place, not even the ones before the unsafe entry in
 * archive order.
 */
export class NodeTarExtractor implements TarExtractor {
  public async extract(tarballPath: string, destDir: string, packageSpec: string): Promise<void> {
    await this.validateEntries(tarballPath, packageSpec);

    // npm-published tarballs wrap their contents in a single top-level
    // "package/" directory; strip:1 removes that wrapper so files land
    // directly in destDir, matching real npm/pnpm behavior.
    await tar.x({ file: tarballPath, cwd: destDir, strip: 1 });
  }

  private async validateEntries(tarballPath: string, packageSpec: string): Promise<void> {
    const unsafeEntries: string[] = [];

    await tar.t({
      file: tarballPath,
      onReadEntry: (entry) => {
        const entryIsSafe = isSafeTarEntryPath(entry.path);
        const linkTargetIsSafe =
          entry.type !== 'SymbolicLink' || !entry.linkpath || isSafeTarEntryPath(entry.linkpath);

        if (!entryIsSafe || !linkTargetIsSafe) {
          unsafeEntries.push(entry.path);
        }
      },
    });

    if (unsafeEntries.length > 0) {
      throw new ExtractionError(
        packageSpec,
        'archive contains unsafe entry path(s) — possible path traversal attempt',
        unsafeEntries.join(', '),
      );
    }
  }
}
