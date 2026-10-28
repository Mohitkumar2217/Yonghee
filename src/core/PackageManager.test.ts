import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { test } from 'node:test';

import { FileSystemCache } from '../cache/index.js';
import {
  LockfileError,
  ManifestError,
  PackageNotFoundError,
  VersionResolutionError,
} from '../errors/index.js';
import { NodeFileSystem } from '../filesystem/index.js';
import { Installer, NodeTarExtractor } from '../installer/index.js';
import { FakeLogger } from '../logging/index.js';
import type { FakeRegistry } from '../registry/FakeRegistry.js';
import type { FixturePackage } from './testHelpers.js';
import { makeRealTarballRegistry } from './testHelpers.js';
import { PackageManager } from './PackageManager.js';

interface Harness {
  pm: PackageManager;
  registry: FakeRegistry;
  projectRoot: string;
  logger: FakeLogger;
  read: (relative: string) => Promise<string>;
  readJson: (relative: string) => Promise<Record<string, unknown>>;
  writeManifest: (manifest: Record<string, unknown>) => Promise<void>;
}

async function withHarness(
  packages: FixturePackage[],
  fn: (h: Harness) => Promise<void>,
): Promise<void> {
  const root = await mkdtemp(path.join(tmpdir(), 'yonghee-pm-test-'));
  try {
    const projectRoot = path.join(root, 'my-project');
    const cacheDir = path.join(root, 'cache');
    await mkdir(projectRoot);
    await mkdir(cacheDir);

    const fileSystem = new NodeFileSystem();
    const registry = makeRealTarballRegistry(packages, fileSystem);
    const cache = new FileSystemCache(fileSystem, { cacheDir });
    const logger = new FakeLogger();
    const installer = new Installer(fileSystem, cache, registry, new NodeTarExtractor(), logger);
    const pm = new PackageManager({ fileSystem, registry, cache, installer, logger, projectRoot });

    await fn({
      pm,
      registry,
      projectRoot,
      logger,
      read: (relative) => readFile(path.join(projectRoot, relative), 'utf8'),
      readJson: async (relative) =>
        JSON.parse(await readFile(path.join(projectRoot, relative), 'utf8')) as Record<
          string,
          unknown
        >,
      writeManifest: (manifest) =>
        writeFile(path.join(projectRoot, 'package.json'), JSON.stringify(manifest)),
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

const SIMPLE: FixturePackage[] = [
  { name: 'alpha', versions: [{ version: '1.0.0' }, { version: '1.2.0' }] },
  { name: 'beta', versions: [{ version: '2.0.0', dependencies: { alpha: '^1.0.0' } }] },
];

// The architecture doc's golden conflict scenario, as real packages.
const CONFLICT: FixturePackage[] = [
  { name: 'a', versions: [{ version: '1.0.0', dependencies: { b: '^2.0.0', c: '^2.0.0' } }] },
  { name: 'b', versions: [{ version: '2.0.0', dependencies: { c: '^1.0.0' } }] },
  { name: 'c', versions: [{ version: '1.5.0' }, { version: '2.3.0' }] },
];

test('init creates a minimal package.json named after the directory', async () => {
  await withHarness([], async ({ pm, readJson }) => {
    const result = await pm.init();
    assert.equal(result.name, 'my-project');
    assert.deepEqual(await readJson('package.json'), {
      name: 'my-project',
      version: '1.0.0',
      dependencies: {},
    });
  });
});

test('init honors an explicit name and rejects an invalid one', async () => {
  await withHarness([], async ({ pm, readJson }) => {
    await assert.rejects(() => pm.init({ name: 'Not Valid!' }), ManifestError);
    await pm.init({ name: 'custom-name' });
    assert.equal((await readJson('package.json'))['name'], 'custom-name');
  });
});

test('init refuses to overwrite an existing package.json', async () => {
  await withHarness([], async ({ pm, writeManifest, readJson }) => {
    await writeManifest({ name: 'existing', version: '9.9.9' });
    await assert.rejects(() => pm.init(), ManifestError);
    assert.equal((await readJson('package.json'))['version'], '9.9.9');
  });
});

test('install without a package.json fails with a ManifestError', async () => {
  await withHarness([], async ({ pm }) => {
    await assert.rejects(() => pm.install(), ManifestError);
  });
});

test('install from package.json resolves, extracts real files, and creates a lockfile', async () => {
  await withHarness(SIMPLE, async ({ pm, writeManifest, read, readJson }) => {
    await writeManifest({ name: 'app', version: '1.0.0', dependencies: { beta: '^2.0.0' } });

    const summary = await pm.install();

    assert.equal(summary.failed.length, 0);
    assert.equal(summary.packageCount, 2);
    assert.equal(summary.lockfile, 'created');
    assert.equal(await read('node_modules/beta/index.js'), 'module.exports = "beta@2.0.0";');
    // alpha ^1.0.0 resolves to the highest match, 1.2.0
    assert.equal(await read('node_modules/alpha/index.js'), 'module.exports = "alpha@1.2.0";');

    const lock = await readJson('yonghee-lock.json');
    assert.deepEqual(Object.keys(lock['packages'] as object).sort(), ['alpha@1.2.0', 'beta@2.0.0']);
  });
});

test('the conflict scenario lands on disk exactly as the flattener planned: c@2.3.0 hoisted, c@1.5.0 nested under b', async () => {
  await withHarness(CONFLICT, async ({ pm, writeManifest, read }) => {
    await writeManifest({ name: 'app', version: '1.0.0', dependencies: { a: '^1.0.0' } });

    const summary = await pm.install();

    assert.equal(summary.failed.length, 0);
    assert.equal(summary.packageCount, 4);
    assert.equal(await read('node_modules/c/index.js'), 'module.exports = "c@2.3.0";');
    assert.equal(
      await read('node_modules/b/node_modules/c/index.js'),
      'module.exports = "c@1.5.0";',
    );
  });
});

test('install <pkg> adds ^latest to dependencies, installs it, and keeps other package.json fields', async () => {
  await withHarness(SIMPLE, async ({ pm, writeManifest, readJson, read }) => {
    await writeManifest({
      name: 'app',
      version: '1.0.0',
      description: 'keep me',
      dependencies: {},
    });

    const summary = await pm.install({ packages: ['alpha'] });

    assert.deepEqual(summary.added, [{ name: 'alpha', range: '^1.2.0', dev: false }]);
    const manifest = await readJson('package.json');
    assert.deepEqual(manifest['dependencies'], { alpha: '^1.2.0' });
    assert.equal(manifest['description'], 'keep me');
    assert.equal(await read('node_modules/alpha/index.js'), 'module.exports = "alpha@1.2.0";');
  });
});

test('install <pkg>@<range> saves the explicit range and resolves within it', async () => {
  await withHarness(SIMPLE, async ({ pm, writeManifest, readJson, read }) => {
    await writeManifest({ name: 'app', version: '1.0.0' });

    await pm.install({ packages: ['alpha@1.0.0'] });

    assert.deepEqual((await readJson('package.json'))['dependencies'], { alpha: '1.0.0' });
    assert.equal(await read('node_modules/alpha/index.js'), 'module.exports = "alpha@1.0.0";');
  });
});

test('install --save-dev writes to devDependencies and flags the lockfile entry dev', async () => {
  await withHarness(SIMPLE, async ({ pm, writeManifest, readJson }) => {
    await writeManifest({ name: 'app', version: '1.0.0' });

    const summary = await pm.install({ packages: ['alpha'], saveDev: true });

    assert.equal(summary.added[0]?.dev, true);
    const manifest = await readJson('package.json');
    assert.deepEqual(manifest['devDependencies'], { alpha: '^1.2.0' });
    assert.equal(manifest['dependencies'], undefined);
    const lock = await readJson('yonghee-lock.json');
    assert.equal(
      ((lock['packages'] as Record<string, { dev?: boolean }>)['alpha@1.2.0'] ?? {}).dev,
      true,
    );
  });
});

test('adding a package that does not exist fails and leaves package.json untouched', async () => {
  await withHarness(SIMPLE, async ({ pm, writeManifest, read }) => {
    await writeManifest({ name: 'app', version: '1.0.0', dependencies: {} });
    const before = await read('package.json');

    await assert.rejects(() => pm.install({ packages: ['ghost-package'] }), PackageNotFoundError);

    assert.equal(await read('package.json'), before);
  });
});

test('adding a package with an unsatisfiable range fails and leaves package.json untouched', async () => {
  await withHarness(SIMPLE, async ({ pm, writeManifest, read }) => {
    await writeManifest({ name: 'app', version: '1.0.0', dependencies: {} });
    const before = await read('package.json');

    await assert.rejects(() => pm.install({ packages: ['alpha@^9.0.0'] }), VersionResolutionError);

    assert.equal(await read('package.json'), before);
  });
});

test('a malformed package spec is rejected before touching the registry', async () => {
  await withHarness(SIMPLE, async ({ pm, writeManifest }) => {
    await writeManifest({ name: 'app', version: '1.0.0' });
    await assert.rejects(() => pm.install({ packages: ['alpha@not a range'] }), ManifestError);
    await assert.rejects(() => pm.install({ packages: ['UPPER'] }), ManifestError);
  });
});

test('re-running install is idempotent: lockfile "unchanged" the second time', async () => {
  await withHarness(SIMPLE, async ({ pm, writeManifest, read }) => {
    await writeManifest({ name: 'app', version: '1.0.0', dependencies: { beta: '^2.0.0' } });

    const first = await pm.install();
    const lockAfterFirst = await read('yonghee-lock.json');
    const second = await pm.install();

    assert.equal(first.lockfile, 'created');
    assert.equal(second.lockfile, 'unchanged');
    assert.equal(second.failed.length, 0);
    assert.equal(await read('yonghee-lock.json'), lockAfterFirst);
  });
});

test('changing package.json makes the next install report the lockfile as "updated"', async () => {
  await withHarness(SIMPLE, async ({ pm, writeManifest }) => {
    await writeManifest({ name: 'app', version: '1.0.0', dependencies: { alpha: '1.0.0' } });
    await pm.install();

    await writeManifest({ name: 'app', version: '1.0.0', dependencies: { alpha: '1.2.0' } });
    const second = await pm.install();

    assert.equal(second.lockfile, 'updated');
  });
});

test('a corrupt lockfile surfaces as a LockfileError rather than being silently overwritten', async () => {
  await withHarness(SIMPLE, async ({ pm, writeManifest, projectRoot }) => {
    await writeManifest({ name: 'app', version: '1.0.0', dependencies: { alpha: '^1.0.0' } });
    await writeFile(path.join(projectRoot, 'yonghee-lock.json'), '{ definitely not json');

    await assert.rejects(() => pm.install(), LockfileError);
  });
});

test('when a package fails to install, the failure is reported, the lockfile is NOT written, and good packages still install', async () => {
  await withHarness(SIMPLE, async ({ pm, registry, writeManifest, read, projectRoot }) => {
    await writeManifest({
      name: 'app',
      version: '1.0.0',
      dependencies: { alpha: '1.0.0', beta: '^2.0.0' },
    });
    // Serve different bytes than the metadata's advertised integrity
    // describes: a tampered/corrupted download for alpha@1.0.0 only.
    registry.setTarballContent('alpha', '1.0.0', Buffer.from('tampered bytes'));

    const summary = await pm.install();

    assert.equal(summary.lockfile, 'skipped');
    assert.equal(summary.failed.length, 1);
    assert.equal(summary.failed[0]?.nodeKey, 'alpha@1.0.0');
    // alpha ^1.0.0 (from beta) also resolves to 1.0.0 here since the exact
    // pin dedups it, so beta's tree is the other successful install.
    assert.equal(await read('node_modules/beta/index.js'), 'module.exports = "beta@2.0.0";');
    await assert.rejects(() => readFile(path.join(projectRoot, 'node_modules/alpha/index.js')));
    await assert.rejects(() => readFile(path.join(projectRoot, 'yonghee-lock.json')));
  });
});
