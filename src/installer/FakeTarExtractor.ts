import { ExtractionError } from '../errors/index.js';
import type { TarExtractor } from './TarExtractor.js';

export interface ExtractCall {
  tarballPath: string;
  destDir: string;
  packageSpec: string;
}

/**
 * In-memory {@link TarExtractor} for Installer orchestration tests
 * (cache-hit/miss behavior, atomic rename, failure handling) that don't
 * need to exercise real tar parsing — those are covered separately by
 * {@link NodeTarExtractor}'s own tests against real archives.
 *
 * Does not write any real files — Installer tests using this pair it
 * with `InMemoryFileSystem`, and since Installer itself creates the
 * temp extraction directory before calling `extract`, an empty
 * "extracted" directory is enough to exercise the rename/atomicity logic.
 */
export class FakeTarExtractor implements TarExtractor {
  public readonly calls: ExtractCall[] = [];
  private readonly failFor = new Set<string>();

  /** Makes the next (and all subsequent) extract() calls for this tarball path throw. */
  public failNextExtractFor(tarballPath: string): void {
    this.failFor.add(tarballPath);
  }

  // Must stay `async` even without an internal `await` — it can throw,
  // and a non-async function that throws does so synchronously rather
  // than as a Promise rejection, which would break real callers doing
  // `.catch(...)` on it. See the Day 3 regression test in
  // filesystem/InMemoryFileSystem.specific.test.ts for the exact
  // failure mode this class of bug caused once already in this repo.
  // eslint-disable-next-line @typescript-eslint/require-await
  public async extract(tarballPath: string, destDir: string, packageSpec: string): Promise<void> {
    this.calls.push({ tarballPath, destDir, packageSpec });
    if (this.failFor.has(tarballPath)) {
      throw new ExtractionError(packageSpec, 'simulated extraction failure (FakeTarExtractor)');
    }
  }
}
