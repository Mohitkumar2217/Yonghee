import assert from 'node:assert/strict';
import * as path from 'node:path';
import { test } from 'node:test';

import { FileSystemCache } from '../cache/index.js';
import { PackageManager } from '../core/index.js';
import { makeRealTarballRegistry } from '../core/testHelpers.js';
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
          projectRoot: '/project',
        });
      },
    });

  return { fs, registry, stdout, stderr, contexts, exec };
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
  assert.equal(
    rig.stdout[0],
    `Created ${path.join('/project', 'package.json')} (name: cli-app)`,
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

  assert.deepEqual(rig.stdout, [
    '+ alpha@^1.0.0',
    'Installed 1 package(s) (1 location(s)). Lockfile created.',
  ]);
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
  assert.match(rig.stderr[0] ?? '', /^error: Invalid package\.json: not found in /);
  assert.match(rig.stderr[0] ?? '', /run "yonghee init" first/);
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
  assert.equal(await rig.fs.exists('/project/yonghee-lock.json'), false);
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
