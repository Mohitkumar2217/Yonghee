import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { test } from 'node:test';

import { ExtractionError } from '../errors/index.js';
import { NodeTarExtractor } from './NodeTarExtractor.js';
import { buildUstarTarball } from './tarFixtures.js';

async function withTempDirs<T>(
  fn: (tarballDir: string, destDir: string) => Promise<T>,
): Promise<T> {
  const root = await mkdtemp(path.join(tmpdir(), 'yonghee-extractor-test-'));
  try {
    const tarballDir = path.join(root, 'tarball');
    const destDir = path.join(root, 'dest');
    await mkdir(tarballDir);
    await mkdir(destDir);
    return await fn(tarballDir, destDir);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

async function writeTarball(dir: string, filename: string, buffer: Buffer): Promise<string> {
  const tarballPath = path.join(dir, filename);
  await writeFile(tarballPath, buffer);
  return tarballPath;
}

test('extracts a valid tarball, stripping the "package/" wrapper directory', async () => {
  await withTempDirs(async (tarballDir, destDir) => {
    const tarball = buildUstarTarball([
      { path: 'package/index.js', content: 'module.exports = 42;' },
      { path: 'package/package.json', content: '{"name":"sample","version":"1.0.0"}' },
    ]);
    const tarballPath = await writeTarball(tarballDir, 'sample.tgz', tarball);

    const extractor = new NodeTarExtractor();
    await extractor.extract(tarballPath, destDir, 'sample@1.0.0');

    const indexContent = await readFile(path.join(destDir, 'index.js'), 'utf8');
    assert.equal(indexContent, 'module.exports = 42;');
    const pkgContent = await readFile(path.join(destDir, 'package.json'), 'utf8');
    assert.equal(pkgContent, '{"name":"sample","version":"1.0.0"}');
  });
});

test('extracts nested directories correctly', async () => {
  await withTempDirs(async (tarballDir, destDir) => {
    const tarball = buildUstarTarball([
      { path: 'package/lib/deep/util.js', content: 'exports.util = true;' },
    ]);
    const tarballPath = await writeTarball(tarballDir, 'nested.tgz', tarball);

    await new NodeTarExtractor().extract(tarballPath, destDir, 'nested@1.0.0');

    const content = await readFile(path.join(destDir, 'lib', 'deep', 'util.js'), 'utf8');
    assert.equal(content, 'exports.util = true;');
  });
});

test('rejects a tarball containing a "../../evil" path-traversal entry, writing NOTHING to destDir', async () => {
  await withTempDirs(async (tarballDir, destDir) => {
    const tarball = buildUstarTarball([{ path: '../../evil.txt', content: 'pwned' }]);
    const tarballPath = await writeTarball(tarballDir, 'malicious.tgz', tarball);

    await assert.rejects(
      () => new NodeTarExtractor().extract(tarballPath, destDir, 'malicious-package@1.0.0'),
      ExtractionError,
    );

    const destContents = await readdir(destDir);
    assert.deepEqual(
      destContents,
      [],
      'destDir must remain completely empty after a rejected extraction',
    );
  });
});

test('rejects extraction even when a SAFE entry appears before the malicious one in archive order', async () => {
  // This is the crux of "list-then-extract": a naive extract-as-you-go
  // approach might write the safe entry before reaching the malicious
  // one. Validating every entry FIRST means neither gets written.
  await withTempDirs(async (tarballDir, destDir) => {
    const tarball = buildUstarTarball([
      { path: 'package/innocent.txt', content: 'looks fine' },
      { path: '../../evil.txt', content: 'pwned' },
    ]);
    const tarballPath = await writeTarball(tarballDir, 'sneaky.tgz', tarball);

    await assert.rejects(() =>
      new NodeTarExtractor().extract(tarballPath, destDir, 'sneaky@1.0.0'),
    );

    const destContents = await readdir(destDir);
    assert.deepEqual(
      destContents,
      [],
      'the safe entry that appeared BEFORE the malicious one must not have been written either',
    );
  });
});

test('rejects a tarball containing an absolute path entry', async () => {
  await withTempDirs(async (tarballDir, destDir) => {
    const tarball = buildUstarTarball([{ path: '/etc/passwd', content: 'pwned' }]);
    const tarballPath = await writeTarball(tarballDir, 'absolute.tgz', tarball);

    await assert.rejects(
      () => new NodeTarExtractor().extract(tarballPath, destDir, 'absolute@1.0.0'),
      ExtractionError,
    );
    assert.deepEqual(await readdir(destDir), []);
  });
});

test('rejects a symlink entry whose target escapes the extraction root', async () => {
  await withTempDirs(async (tarballDir, destDir) => {
    const tarball = buildUstarTarball([
      { path: 'package/evil-link', type: 'symlink', linkpath: '../../../../etc/passwd' },
    ]);
    const tarballPath = await writeTarball(tarballDir, 'symlink-escape.tgz', tarball);

    await assert.rejects(
      () => new NodeTarExtractor().extract(tarballPath, destDir, 'symlink-escape@1.0.0'),
      ExtractionError,
    );
    assert.deepEqual(await readdir(destDir), []);
  });
});

test('accepts a symlink entry whose target stays within the package (does not throw)', async () => {
  await withTempDirs(async (tarballDir, destDir) => {
    const tarball = buildUstarTarball([
      { path: 'package/index.js', content: 'real file' },
      { path: 'package/alias.js', type: 'symlink', linkpath: './index.js' },
    ]);
    const tarballPath = await writeTarball(tarballDir, 'safe-symlink.tgz', tarball);

    // Should not throw — a same-package-relative symlink is legitimate.
    await new NodeTarExtractor().extract(tarballPath, destDir, 'safe-symlink@1.0.0');
  });
});

test('the error thrown for a malicious archive includes the package spec and identifies the bad path', async () => {
  await withTempDirs(async (tarballDir, destDir) => {
    const tarball = buildUstarTarball([{ path: '../escape.txt', content: 'x' }]);
    const tarballPath = await writeTarball(tarballDir, 'labeled.tgz', tarball);

    await assert.rejects(
      () => new NodeTarExtractor().extract(tarballPath, destDir, 'my-malicious-pkg@6.6.6'),
      (error: unknown) => {
        assert.ok(error instanceof ExtractionError);
        assert.equal(error.context?.['packageSpec'], 'my-malicious-pkg@6.6.6');
        assert.match(String(error.context?.['entryPath']), /escape\.txt/);
        return true;
      },
    );
  });
});
