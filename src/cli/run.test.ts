import assert from 'node:assert/strict';
import * as path from 'node:path';
import { test } from 'node:test';

import { FileSystemCache } from '../cache/index.js';
import { FakeScriptRunner, PackageManager } from '../core/index.js';
import { makeRealTarballRegistry, seedRealPackages } from '../core/testHelpers.js';
import type { FixturePackage } from '../core/testHelpers.js';
import { InMemoryFileSystem } from '../filesystem/index.js';
import { FakeTarExtractor, Installer } from '../installer/index.js';
import { FakeLogger } from '../logging/index.js';
import type { FakeRegistry } from '../registry/FakeRegistry.js';
import { run } from './run.js';
import type { PackageManagerContext } from './run.js';

const PACKAGES: FixturePackage[] = [{ name: 'alpha', versions: [{ version: '1.0.0' }] }];

interface Rig {
  fs: InMemoryFileSystem;
  registry: FakeRegistry;
  scriptRunner: FakeScriptRunner;
  stdout: string[];
  stderr: string[];
  contexts: PackageManagerContext[];
  exec: (argv: string[], env?: NodeJS.ProcessEnv) => Promise<number>;
}

function makeRig(options: { createThrows?: Error } = {}): Rig {
  const fs = new InMemoryFileSystem(['/project', '/cache']);
  const registry = makeRealTarballRegistry(PACKAGES, fs);
  const stdout: string[] = [];
  const stderr: string[] = [];
  const contexts: PackageManagerContext[] = [];
  const scriptRunner = new FakeScriptRunner();

  const exec = (argv: string[], env: NodeJS.ProcessEnv = {}): Promise<number> =>
    run(argv, {
      output: { out: (line) => stdout.push(line), err: (line) => stderr.push(line) },
      env,
      cwd: '/project',
      version: '9.8.7',
      createPackageManager: (context) => {
        contexts.push(context);
        if (options.createThrows) throw options.createThrows;
        const logger = new FakeLogger();
        const cache = new FileSystemCache(fs, { cacheDir: '/cache' });
        const installer = new Installer(fs, cache, registry, new FakeTarExtractor(), logger);
        return new PackageManager({
          fileSystem: fs,
          registry,
          cache,
          installer,
          logger,
          scriptRunner,
          env: context.env,
          projectRoot: '/project',
        });
      },
    });

  return { fs, registry, scriptRunner, stdout, stderr, contexts, exec };
}

test('--version prints the version and exits 0', async () => {
  const rig = makeRig();
  assert.equal(await rig.exec(['--version']), 0);
  assert.deepEqual(rig.stdout, ['9.8.7']);
});

test('--help exits 0 and lists the commands', async () => {
  const rig = makeRig();
  assert.equal(await rig.exec(['--help']), 0);
  const text = rig.stdout.join('\n');
  assert.match(text, /init/);
  assert.match(text, /install/);
});

test('an unknown command exits non-zero without running anything', async () => {
  const rig = makeRig();
  assert.notEqual(await rig.exec(['frobnicate']), 0);
  assert.equal(rig.contexts.length, 0);
});

test('init creates package.json and reports it', async () => {
  const rig = makeRig();
  assert.equal(await rig.exec(['init', '--name', 'cli-app']), 0);
  assert.ok(
    rig.stdout.join('\n').includes(`Created ${path.join('/project', 'package.json')} (name: cli-app)`),
  );
  const written = JSON.parse((await rig.fs.readFile('/project/package.json')).toString('utf8')) as {
    name: string;
  };
  assert.equal(written.name, 'cli-app');
});

test('install <pkg> prints what was added and a summary, exit 0', async () => {
  const rig = makeRig();
  await rig.exec(['init', '--name', 'cli-app']);
  rig.stdout.length = 0;

  assert.equal(await rig.exec(['install', 'alpha']), 0);

  assert.equal(rig.stdout.length, 2);
  assert.equal(rig.stdout[0], '+ alpha@^1.0.0');
  assert.match(
    rig.stdout[1]!,
    /^added 1 package\(s\) \(1 location\(s\)\) in \d+\.\ds \(lockfile created\)\.$/,
  );
  assert.equal(rig.stderr.length, 0);
  assert.equal(await rig.fs.exists('/project/node_modules/alpha'), true);
});

test('the "i" alias and -D flag work', async () => {
  const rig = makeRig();
  await rig.exec(['init']);
  rig.stdout.length = 0;

  assert.equal(await rig.exec(['i', '-D', 'alpha']), 0);
  assert.equal(rig.stdout[0], '+ alpha@^1.0.0 (dev)');
});

test('install with no package.json prints an error and a hint, exit 1', async () => {
  const rig = makeRig();
  assert.equal(await rig.exec(['install']), 1);
  assert.match(rig.stderr[0] ?? '', /^error: package\.json: not found in \/project/);
  assert.match(rig.stderr[1] ?? '', /^hint: /);
  assert.equal(rig.stdout.length, 0);
});

test('installing an unknown package prints a friendly error, exit 1', async () => {
  const rig = makeRig();
  await rig.exec(['init']);
  rig.stderr.length = 0;

  assert.equal(await rig.exec(['install', 'no-such-package']), 1);
  assert.match(rig.stderr[0] ?? '', /Package "no-such-package" was not found/);
});

test('a package that fails to install makes the command exit 1 and report the failure', async () => {
  const rig = makeRig();
  await rig.exec(['init']);
  rig.registry.setTarballContent('alpha', '1.0.0', Buffer.from('tampered bytes'));
  rig.stdout.length = 0;
  rig.stderr.length = 0;

  assert.equal(await rig.exec(['install', 'alpha']), 1);
  assert.match(rig.stderr.join('\n'), /failed: alpha@1\.0\.0/);
  assert.match(rig.stderr.join('\n'), /lockfile was not updated/);
  assert.equal(await rig.fs.exists('/project/yonghee-lock.yh'), false);
});

test('an unexpected (non-domain) error is reported generically with exit 1', async () => {
  const rig = makeRig({ createThrows: new Error('wiring exploded') });
  assert.equal(await rig.exec(['install']), 1);
  assert.match(rig.stderr[0] ?? '', /unexpected failure: wiring exploded/);
});

test('--verbose is passed through to the composition root', async () => {
  const rig = makeRig({ createThrows: new Error('wiring exploded') });
  await rig.exec(['--verbose', 'install']);
  assert.equal(rig.contexts[0]?.options.verbose, true);
});

test('--quiet is passed through', async () => {
  const rig = makeRig();
  await rig.exec(['--quiet', 'init']);
  assert.equal(rig.contexts[0]?.options.quiet, true);
});

test('config layering: flags beat env, env beats defaults', async () => {
  const rig = makeRig();
  await rig.exec(['init'], { YONGHEE_REGISTRY: 'https://env.example.com' });
  assert.equal(rig.contexts[0]?.config.registry, 'https://env.example.com');

  await rig.exec(['--registry', 'https://flag.example.com', 'install'], {
    YONGHEE_REGISTRY: 'https://env.example.com',
  });
  assert.equal(rig.contexts[1]?.config.registry, 'https://flag.example.com');

  await rig.exec(['install'], {});
  assert.equal(rig.contexts[2]?.config.registry, 'https://registry.npmjs.org');
});

test('--cache-dir is resolved to an absolute path', async () => {
  const rig = makeRig();
  await rig.exec(['--cache-dir', 'relative-cache', 'init']);
  assert.equal(rig.contexts[0]?.cacheDir, path.resolve('/project', 'relative-cache'));
});

test('"~" in the cache dir expands to the home directory', async () => {
  const rig = makeRig();
  await rig.exec(['init']); // default cacheDir is "~/.yonghee"
  const dir = rig.contexts[0]?.cacheDir ?? '';
  assert.equal(dir.includes('~'), false);
  assert.ok(dir.endsWith('.yonghee'));
});

test('an invalid config value fails with a clear config error', async () => {
  const rig = makeRig();
  assert.equal(await rig.exec(['init'], { YONGHEE_CONCURRENCY: 'abc' }), 1);
  assert.match(rig.stderr[0] ?? '', /YONGHEE_CONCURRENCY/);
});

// ---- uninstall / update ----------------------------------------------------

async function installAlpha(rig: Rig): Promise<void> {
  await rig.exec(['init', '--name', 'cli-app']);
  assert.equal(await rig.exec(['install', 'alpha']), 0);
  rig.stdout.length = 0;
  rig.stderr.length = 0;
}

test('uninstall prints what was removed and what remains', async () => {
  const rig = makeRig();
  await installAlpha(rig);

  assert.equal(await rig.exec(['uninstall', 'alpha']), 0);

  assert.deepEqual(rig.stdout, [
    '- alpha',
    'Removed 1 package(s) from node_modules. 0 package(s) remain. Lockfile updated.',
  ]);
  assert.equal(await rig.fs.exists('/project/node_modules/alpha'), false);
});

test('"rm" and "remove" are aliases of uninstall', async () => {
  for (const alias of ['rm', 'remove']) {
    const rig = makeRig();
    await installAlpha(rig);
    assert.equal(await rig.exec([alias, 'alpha']), 0);
    assert.equal(rig.stdout[0], '- alpha');
  }
});

test('uninstalling something that is not a dependency exits 1 with a clear message', async () => {
  const rig = makeRig();
  await installAlpha(rig);

  assert.equal(await rig.exec(['uninstall', 'nope']), 1);
  assert.match(rig.stderr[0] ?? '', /"nope" is not listed in dependencies/);
  assert.equal(await rig.fs.exists('/project/node_modules/alpha'), true);
});

test('uninstall requires at least one package name', async () => {
  const rig = makeRig();
  await installAlpha(rig);
  assert.notEqual(await rig.exec(['uninstall']), 0);
});

test('update with nothing newer says everything is up to date', async () => {
  const rig = makeRig();
  await installAlpha(rig);

  assert.equal(await rig.exec(['update']), 0);
  assert.deepEqual(rig.stdout, ['Everything is up to date (1 package(s)). Lockfile unchanged.']);
});

test('update lists version changes after a new in-range release', async () => {
  const rig = makeRig();
  await installAlpha(rig);
  seedRealPackages(rig.registry, [
    { name: 'alpha', versions: [{ version: '1.0.0' }, { version: '1.1.0' }] },
  ]);

  assert.equal(await rig.exec(['up']), 0);

  assert.deepEqual(rig.stdout, [
    '~ alpha: 1.0.0 -> 1.1.0',
    '1 package(s) changed (1 total). Lockfile updated.',
  ]);
});

// ---- list ------------------------------------------------------------------

test('list prints the installed tree and exits 0', async () => {
  const rig = makeRig();
  await installAlpha(rig);
  // FakeTarExtractor does not write package contents, so add the file the real extractor would.
  await rig.fs.writeFile(
    '/project/node_modules/alpha/package.json',
    JSON.stringify({ name: 'alpha', version: '1.0.0' }),
  );

  assert.equal(await rig.exec(['list']), 0);
  assert.deepEqual(rig.stdout, ['cli-app@1.0.0', '└── alpha@1.0.0']);
});

test('"ls" is an alias, and a package missing from disk makes list exit 1', async () => {
  const rig = makeRig();
  await installAlpha(rig); // alpha dir exists but has no package.json => counts as missing

  assert.equal(await rig.exec(['ls']), 1);
  assert.match(rig.stdout.join('\n'), /alpha \(MISSING, wanted \^1\.0\.0\)/);
  assert.match(rig.stderr.join('\n'), /1 package\(s\) missing from node_modules/);
});

test('list --depth rejects a non-numeric or negative value', async () => {
  const rig = makeRig();
  await installAlpha(rig);
  assert.notEqual(await rig.exec(['list', '--depth', 'abc']), 0);
  assert.notEqual(await rig.exec(['list', '--depth', '-1']), 0);
  assert.match(rig.stderr.join('\n'), /whole number/);
});

// ---- run -------------------------------------------------------------------

async function writeScripts(rig: Rig): Promise<void> {
  await rig.fs.writeFile(
    '/project/package.json',
    JSON.stringify({
      name: 'cli-app',
      version: '1.0.0',
      scripts: { build: 'tsc', test: 'node --test' },
    }),
  );
}

test('run executes the named script and exits 0', async () => {
  const rig = makeRig();
  await writeScripts(rig);

  assert.equal(await rig.exec(['run', 'build']), 0);
  assert.equal(rig.scriptRunner.calls[0]?.command, 'tsc');
});

test('arguments after "--" are appended to the script', async () => {
  const rig = makeRig();
  await writeScripts(rig);

  assert.equal(await rig.exec(['run', 'build', '--', '--watch', 'two words']), 0);
  assert.equal(rig.scriptRunner.calls[0]?.command, 'tsc --watch "two words"');
});

test("run exits with the script's own exit code", async () => {
  const rig = makeRig();
  await writeScripts(rig);
  rig.scriptRunner.setExitCode(5);

  assert.equal(await rig.exec(['run', 'test']), 5);
});

test('running an unknown script exits 1 and lists the available ones', async () => {
  const rig = makeRig();
  await writeScripts(rig);

  assert.equal(await rig.exec(['run', 'deploy']), 1);
  assert.match(rig.stderr[0] ?? '', /script "deploy" not found \(available: build, test\)/);
  assert.equal(rig.scriptRunner.calls.length, 0);
});

// ---- info ------------------------------------------------------------------

test('info prints registry details and works without a package.json', async () => {
  const rig = makeRig();

  assert.equal(await rig.exec(['info', 'alpha']), 0);

  const out = rig.stdout.join('\n');
  assert.match(out, /^alpha@1\.0\.0 \| 1 version\(s\) published/);
  assert.match(out, /dist-tags: latest: 1\.0\.0/);
  assert.match(out, /tarball: .*alpha-1\.0\.0\.tgz/);
  assert.match(out, /recent versions: 1\.0\.0/);
});

test('info shows dependencies and accepts the "view" alias and a range', async () => {
  const rig = makeRig();
  seedRealPackages(rig.registry, [
    { name: 'parent', versions: [{ version: '2.0.0', dependencies: { alpha: '^1.0.0' } }] },
  ]);

  assert.equal(await rig.exec(['view', 'parent@^2']), 0);
  assert.match(rig.stdout.join('\n'), /dependencies \(1\):\n {2}alpha \^1\.0\.0/);
});

test('info for an unknown package exits 1', async () => {
  const rig = makeRig();
  assert.equal(await rig.exec(['info', 'ghost']), 1);
  assert.match(rig.stderr[0] ?? '', /Package "ghost" was not found/);
});

// ---- cache -----------------------------------------------------------------

test('"cache" (no subcommand) and "cache stats" print the same summary', async () => {
  const rig = makeRig();
  await installAlpha(rig);

  assert.equal(await rig.exec(['cache']), 0);
  assert.equal(await rig.exec(['cache', 'stats']), 0);

  assert.equal(rig.stdout.length, 2);
  assert.match(rig.stdout[0] ?? '', /^Cache: 1 package\(s\), \d+(\.\d+)? (B|KB|MB)$/);
  assert.equal(rig.stdout[0], rig.stdout[1]);
});

test('cache clean empties the cache and reports what it freed', async () => {
  const rig = makeRig();
  await installAlpha(rig);

  assert.equal(await rig.exec(['cache', 'clean']), 0);
  assert.match(
    rig.stdout[0] ?? '',
    /^Cleared 1 cached package\(s\), freed \d+(\.\d+)? (B|KB|MB)\.$/,
  );

  rig.stdout.length = 0;
  await rig.exec(['cache', 'stats']);
  assert.deepEqual(rig.stdout, ['Cache: 0 package(s), 0 B']);
});

test('cache path prints the resolved cache directory', async () => {
  const rig = makeRig();
  assert.equal(await rig.exec(['--cache-dir', '/custom/cache', 'cache', 'path']), 0);
  assert.deepEqual(rig.stdout, [path.resolve('/custom/cache')]);
});
