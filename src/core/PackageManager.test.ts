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
import { makeRealTarballRegistry, seedRealPackages } from './testHelpers.js';
import { FakeScriptRunner } from './FakeScriptRunner.js';
import { PackageManager, diffLockfiles } from './PackageManager.js';

interface Harness {
  pm: PackageManager;
  scriptRunner: FakeScriptRunner;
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
    const scriptRunner = new FakeScriptRunner();
    const pm = new PackageManager({
      fileSystem,
      registry,
      cache,
      installer,
      logger,
      scriptRunner,
      env: { PATH: '/usr/bin' },
      projectRoot,
    });

    await fn({
      pm,
      scriptRunner,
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

// ---- uninstall -------------------------------------------------------------

test('uninstall removes the dependency from package.json, prunes it and its orphans from disk, and updates the lockfile', async () => {
  await withHarness(SIMPLE, async ({ pm, writeManifest, readJson, projectRoot }) => {
    await writeManifest({ name: 'app', version: '1.0.0', dependencies: { beta: '^2.0.0' } });
    await pm.install();
    // beta pulls in alpha transitively: both are on disk.
    assert.equal(
      await readFile(path.join(projectRoot, 'node_modules/alpha/index.js'), 'utf8').then(
        () => true,
      ),
      true,
    );

    const summary = await pm.uninstall(['beta']);

    assert.deepEqual(summary.removed, ['beta']);
    assert.deepEqual([...summary.pruned].sort(), ['node_modules/alpha', 'node_modules/beta']);
    assert.equal(summary.lockfile, 'updated');
    assert.deepEqual((await readJson('package.json'))['dependencies'], {});
    await assert.rejects(() => readFile(path.join(projectRoot, 'node_modules/beta/index.js')));
    await assert.rejects(() => readFile(path.join(projectRoot, 'node_modules/alpha/index.js')));
    assert.deepEqual((await readJson('yonghee-lock.json'))['packages'], {});
  });
});

test('uninstall keeps a package that another remaining dependency still needs', async () => {
  await withHarness(SIMPLE, async ({ pm, writeManifest, read }) => {
    // alpha is both a direct dependency and a transitive one (via beta).
    await writeManifest({
      name: 'app',
      version: '1.0.0',
      dependencies: { alpha: '^1.0.0', beta: '^2.0.0' },
    });
    await pm.install();

    const summary = await pm.uninstall(['alpha']);

    assert.deepEqual(summary.pruned, []);
    assert.equal(await read('node_modules/alpha/index.js'), 'module.exports = "alpha@1.2.0";');
  });
});

test('uninstall handles devDependencies and preserves unrelated package.json fields', async () => {
  await withHarness(SIMPLE, async ({ pm, writeManifest, readJson }) => {
    await writeManifest({
      name: 'app',
      version: '1.0.0',
      description: 'keep me',
      scripts: { go: 'echo go' },
      devDependencies: { alpha: '^1.0.0' },
    });
    await pm.install();

    await pm.uninstall(['alpha']);

    const manifest = await readJson('package.json');
    assert.deepEqual(manifest['devDependencies'], {});
    assert.equal(manifest['description'], 'keep me');
    assert.deepEqual(manifest['scripts'], { go: 'echo go' });
  });
});

test('uninstalling something that is not a dependency fails and changes nothing', async () => {
  await withHarness(SIMPLE, async ({ pm, writeManifest, read }) => {
    await writeManifest({ name: 'app', version: '1.0.0', dependencies: { alpha: '^1.0.0' } });
    await pm.install();
    const manifestBefore = await read('package.json');
    const lockBefore = await read('yonghee-lock.json');

    await assert.rejects(() => pm.uninstall(['alpha', 'not-installed']), ManifestError);

    assert.equal(await read('package.json'), manifestBefore);
    assert.equal(await read('yonghee-lock.json'), lockBefore);
    assert.equal(await read('node_modules/alpha/index.js'), 'module.exports = "alpha@1.2.0";');
  });
});

test('uninstall can remove several packages at once', async () => {
  await withHarness(SIMPLE, async ({ pm, writeManifest, readJson }) => {
    await writeManifest({
      name: 'app',
      version: '1.0.0',
      dependencies: { alpha: '^1.0.0', beta: '^2.0.0' },
    });
    await pm.install();

    const summary = await pm.uninstall(['alpha', 'beta']);

    assert.deepEqual(summary.removed, ['alpha', 'beta']);
    assert.deepEqual((await readJson('package.json'))['dependencies'], {});
  });
});

// ---- update ----------------------------------------------------------------

test('update reports "no changes" when nothing newer exists', async () => {
  await withHarness(SIMPLE, async ({ pm, writeManifest }) => {
    await writeManifest({ name: 'app', version: '1.0.0', dependencies: { alpha: '^1.0.0' } });
    await pm.install();

    const summary = await pm.update();

    assert.deepEqual(summary.changes, []);
    assert.equal(summary.lockfile, 'unchanged');
  });
});

test('update picks up a newly published in-range version and reports the change', async () => {
  await withHarness(SIMPLE, async ({ pm, registry, writeManifest, read }) => {
    await writeManifest({ name: 'app', version: '1.0.0', dependencies: { alpha: '^1.0.0' } });
    await pm.install();
    assert.equal(await read('node_modules/alpha/index.js'), 'module.exports = "alpha@1.2.0";');
    const manifestBefore = await read('package.json');

    // The registry publishes alpha@1.3.0.
    seedRealPackages(registry, [
      {
        name: 'alpha',
        versions: [{ version: '1.0.0' }, { version: '1.2.0' }, { version: '1.3.0' }],
      },
    ]);
    const summary = await pm.update();

    assert.deepEqual(summary.changes, [{ name: 'alpha', from: ['1.2.0'], to: ['1.3.0'] }]);
    assert.equal(summary.lockfile, 'updated');
    assert.equal(await read('node_modules/alpha/index.js'), 'module.exports = "alpha@1.3.0";');
    // package.json is never rewritten by update (byte-identical)
    assert.equal(await read('package.json'), manifestBefore);
  });
});

test('update does not cross a major version boundary', async () => {
  await withHarness(SIMPLE, async ({ pm, registry, writeManifest, read }) => {
    await writeManifest({ name: 'app', version: '1.0.0', dependencies: { alpha: '^1.0.0' } });
    await pm.install();

    seedRealPackages(registry, [
      { name: 'alpha', versions: [{ version: '1.2.0' }, { version: '2.0.0' }] },
    ]);
    const summary = await pm.update();

    assert.deepEqual(summary.changes, []);
    assert.equal(await read('node_modules/alpha/index.js'), 'module.exports = "alpha@1.2.0";');
  });
});

test('update without a package.json fails with a ManifestError', async () => {
  await withHarness([], async ({ pm }) => {
    await assert.rejects(() => pm.update(), ManifestError);
  });
});

// ---- list ------------------------------------------------------------------

test('list reflects what is really on disk, including a transitive dependency at depth 1', async () => {
  await withHarness(SIMPLE, async ({ pm, writeManifest }) => {
    await writeManifest({ name: 'app', version: '1.0.0', dependencies: { beta: '^2.0.0' } });
    await pm.install();

    const shallow = await pm.list();
    const deep = await pm.list({ depth: 1 });

    assert.deepEqual(
      shallow.children.map((n) => `${n.name}@${n.version}`),
      ['beta@2.0.0'],
    );
    assert.deepEqual(shallow.children[0]?.children, []);
    assert.deepEqual(
      deep.children[0]?.children.map((n) => `${n.name}@${n.version}`),
      ['alpha@1.2.0'],
    );
  });
});

test('list reports a package deleted from disk as missing', async () => {
  await withHarness(SIMPLE, async ({ pm, writeManifest, projectRoot }) => {
    await writeManifest({ name: 'app', version: '1.0.0', dependencies: { alpha: '^1.0.0' } });
    await pm.install();
    await rm(path.join(projectRoot, 'node_modules', 'alpha'), { recursive: true });

    const tree = await pm.list();

    assert.equal(tree.children[0]?.status, 'missing');
  });
});

// ---- run -------------------------------------------------------------------

test('runScript runs the script in the project root with node_modules/.bin first on PATH', async () => {
  await withHarness([], async ({ pm, scriptRunner, writeManifest, projectRoot }) => {
    await writeManifest({ name: 'app', version: '1.0.0', scripts: { build: 'tsc -p .' } });

    const code = await pm.runScript('build');

    assert.equal(code, 0);
    assert.equal(scriptRunner.calls.length, 1);
    const call = scriptRunner.calls[0];
    assert.equal(call?.command, 'tsc -p .');
    assert.equal(call?.options.cwd, projectRoot);
    const binDir = path.join(projectRoot, 'node_modules', '.bin');
    assert.equal(call?.options.env['PATH'], `${binDir}${path.delimiter}/usr/bin`);
  });
});

test('runScript appends extra arguments, quoting the ones that need it', async () => {
  await withHarness([], async ({ pm, scriptRunner, writeManifest }) => {
    await writeManifest({ name: 'app', version: '1.0.0', scripts: { test: 'node --test' } });

    await pm.runScript('test', ['--grep', 'two words']);

    assert.equal(scriptRunner.calls[0]?.command, 'node --test --grep "two words"');
  });
});

test("runScript returns the script's own exit code", async () => {
  await withHarness([], async ({ pm, scriptRunner, writeManifest }) => {
    await writeManifest({ name: 'app', version: '1.0.0', scripts: { fail: 'exit 3' } });
    scriptRunner.setExitCode(3);

    assert.equal(await pm.runScript('fail'), 3);
  });
});

test('runScript for an unknown script lists the available ones', async () => {
  await withHarness([], async ({ pm, writeManifest }) => {
    await writeManifest({ name: 'app', version: '1.0.0', scripts: { build: 'x', test: 'y' } });

    await assert.rejects(
      () => pm.runScript('deploy'),
      (error: unknown) => {
        assert.ok(error instanceof ManifestError);
        assert.match(error.message, /script "deploy" not found \(available: build, test\)/);
        return true;
      },
    );
  });
});

test('runScript with no scripts defined says so', async () => {
  await withHarness([], async ({ pm, writeManifest }) => {
    await writeManifest({ name: 'app', version: '1.0.0' });
    await assert.rejects(() => pm.runScript('build'), /defines no scripts/);
  });
});

test('runScript honors a differently-cased PATH key (Windows style)', async () => {
  await withHarness([], async ({ writeManifest, projectRoot }) => {
    await writeManifest({ name: 'app', version: '1.0.0', scripts: { go: 'echo' } });
    const { FakeScriptRunner: Runner } = await import('./FakeScriptRunner.js');
    const runner = new Runner();
    const fileSystem = new NodeFileSystem();
    const registry = makeRealTarballRegistry([], fileSystem);
    const cache = new FileSystemCache(fileSystem, {
      cacheDir: path.join(projectRoot, '..', 'cache'),
    });
    const logger = new FakeLogger();
    const pm = new PackageManager({
      fileSystem,
      registry,
      cache,
      installer: new Installer(fileSystem, cache, registry, new NodeTarExtractor(), logger),
      logger,
      scriptRunner: runner,
      env: { Path: 'C:\\Windows' },
      projectRoot,
    });

    await pm.runScript('go');

    const env = runner.calls[0]?.options.env ?? {};
    assert.equal(Object.keys(env).filter((k) => k.toLowerCase() === 'path').length, 1);
    assert.match(env['Path'] ?? '', /node_modules/);
  });
});

// ---- info ------------------------------------------------------------------

test('info returns details for the latest version by default', async () => {
  await withHarness(SIMPLE, async ({ pm }) => {
    const info = await pm.info('beta');

    assert.equal(info.name, 'beta');
    assert.equal(info.version, '2.0.0');
    assert.deepEqual(info.dependencies, { alpha: '^1.0.0' });
    assert.equal(info.versionCount, 1);
    assert.deepEqual(info.distTags, { latest: '2.0.0' });
    assert.match(info.tarball, /beta-2\.0\.0\.tgz$/);
    assert.match(info.integrity, /^sha512-/);
  });
});

test('info name@range picks the highest matching version, and lists recent versions oldest-first', async () => {
  await withHarness(SIMPLE, async ({ pm }) => {
    const info = await pm.info('alpha@1.0.x');

    assert.equal(info.version, '1.0.0');
    assert.deepEqual(info.recentVersions, ['1.0.0', '1.2.0']);
  });
});

test('info for an unknown package or unsatisfiable range throws the matching domain error', async () => {
  await withHarness(SIMPLE, async ({ pm }) => {
    await assert.rejects(() => pm.info('ghost'), PackageNotFoundError);
    await assert.rejects(() => pm.info('alpha@^9'), VersionResolutionError);
  });
});

test('info works without a package.json (it only talks to the registry)', async () => {
  await withHarness(SIMPLE, async ({ pm }) => {
    assert.equal((await pm.info('alpha')).version, '1.2.0');
  });
});

// ---- cache -----------------------------------------------------------------

test('cacheStats counts what installs stored, and cacheClear empties it and reports the previous contents', async () => {
  await withHarness(SIMPLE, async ({ pm, writeManifest }) => {
    await writeManifest({ name: 'app', version: '1.0.0', dependencies: { beta: '^2.0.0' } });
    await pm.install();

    const stats = await pm.cacheStats();
    assert.equal(stats.entryCount, 2);
    assert.ok(stats.totalBytes > 0);

    const cleared = await pm.cacheClear();
    assert.deepEqual(cleared, stats);
    assert.deepEqual(await pm.cacheStats(), { entryCount: 0, totalBytes: 0 });
  });
});

// ---- diffLockfiles ---------------------------------------------------------

test('diffLockfiles reports added, removed and changed names, sorted, and ignores identical ones', () => {
  const lock = (versions: Record<string, string>): Parameters<typeof diffLockfiles>[1] => ({
    lockfileVersion: 1,
    rootManifestHash: 'h',
    dependencyTree: {},
    packages: Object.fromEntries(
      Object.entries(versions).map(([key, version]) => [
        key,
        { version, resolved: 'u', integrity: 'i' },
      ]),
    ),
  });

  const previous = lock({ 'same@1.0.0': '1.0.0', 'bumped@1.0.0': '1.0.0', 'gone@1.0.0': '1.0.0' });
  const current = lock({
    'same@1.0.0': '1.0.0',
    'bumped@1.1.0': '1.1.0',
    '@scope/new@2.0.0': '2.0.0',
  });

  assert.deepEqual(diffLockfiles(previous, current), [
    { name: '@scope/new', from: [], to: ['2.0.0'] },
    { name: 'bumped', from: ['1.0.0'], to: ['1.1.0'] },
    { name: 'gone', from: ['1.0.0'], to: [] },
  ]);
});

test('diffLockfiles against no previous lockfile treats everything as added', () => {
  const current = {
    lockfileVersion: 1,
    rootManifestHash: 'h',
    dependencyTree: {},
    packages: { 'a@1.0.0': { version: '1.0.0', resolved: 'u', integrity: 'i' } },
  };
  assert.deepEqual(diffLockfiles(null, current), [{ name: 'a', from: [], to: ['1.0.0'] }]);
});
