import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import type { FixturePackage } from '../core/testHelpers.js';
import { startLocalRegistry } from './localRegistry.js';
import type { LocalRegistry } from './localRegistry.js';

/**
 * These tests run the REAL compiled CLI (dist/bin/yonghee.js) as a
 * child process against a local HTTP registry: real argument parsing,
 * real network client, real cache, real tar extraction, real disk.
 * They need the project built first, which `npm test` does.
 */
const BIN = fileURLToPath(new URL('../bin/yonghee.js', import.meta.url));
const PACKAGE_VERSION = (
  createRequire(import.meta.url)('../../package.json') as { version: string }
).version;

const SIMPLE: FixturePackage[] = [
  { name: 'alpha', versions: [{ version: '1.0.0' }, { version: '1.2.0' }] },
  { name: 'beta', versions: [{ version: '2.0.0', dependencies: { alpha: '^1.0.0' } }] },
];

// The architecture doc's conflict scenario, over real HTTP.
const CONFLICT: FixturePackage[] = [
  { name: 'a', versions: [{ version: '1.0.0', dependencies: { b: '^2.0.0', c: '^2.0.0' } }] },
  { name: 'b', versions: [{ version: '2.0.0', dependencies: { c: '^1.0.0' } }] },
  { name: 'c', versions: [{ version: '1.5.0' }, { version: '2.3.0' }] },
];

interface CliResult {
  code: number;
  stdout: string;
  stderr: string;
}

interface Env {
  registry: LocalRegistry;
  /** A fresh empty project directory. */
  project: string;
  cacheDir: string;
  /** Runs the CLI inside `project` (or another cwd) against the local registry. */
  yonghee: (args: string[], options?: { cwd?: string; registry?: string }) => Promise<CliResult>;
  read: (relative: string) => Promise<string>;
}

async function withEnv(packages: FixturePackage[], fn: (env: Env) => Promise<void>): Promise<void> {
  const registry = await startLocalRegistry(packages);
  const root = await mkdtemp(path.join(tmpdir(), 'yonghee-e2e-'));
  try {
    const project = path.join(root, 'project');
    const cacheDir = path.join(root, 'cache');
    await mkdir(project);

    const yonghee = (
      args: string[],
      options: { cwd?: string; registry?: string } = {},
    ): Promise<CliResult> =>
      new Promise((resolve, reject) => {
        const child = spawn(
          process.execPath,
          [BIN, '--cache-dir', cacheDir, '--registry', options.registry ?? registry.url, ...args],
          { cwd: options.cwd ?? project, env: { ...process.env } },
        );
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString()));
        child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
        child.on('error', reject);
        child.on('close', (code) => resolve({ code: code ?? -1, stdout, stderr }));
      });

    await fn({
      registry,
      project,
      cacheDir,
      yonghee,
      read: (relative) => readFile(path.join(project, relative), 'utf8'),
    });
  } finally {
    await registry.close();
    await rm(root, { recursive: true, force: true });
  }
}

test('--version prints the package version and --help lists the commands', async () => {
  await withEnv([], async ({ yonghee }) => {
    const version = await yonghee(['--version']);
    assert.equal(version.code, 0);
    assert.equal(version.stdout.trim(), PACKAGE_VERSION);

    const help = await yonghee(['--help']);
    assert.equal(help.code, 0);
    for (const command of [
      'init',
      'install',
      'uninstall',
      'update',
      'list',
      'run',
      'info',
      'cache',
    ]) {
      assert.match(help.stdout, new RegExp(command));
    }
  });
});

test('full lifecycle: init, install, list, update, uninstall', async () => {
  await withEnv(SIMPLE, async ({ yonghee, read, project }) => {
    const init = await yonghee(['init', '--name', 'e2e-app']);
    assert.equal(init.code, 0);

    const install = await yonghee(['install', 'beta']);
    assert.equal(install.code, 0, install.stderr);
    assert.match(install.stdout, /\+ beta@\^2\.0\.0/);
    assert.match(install.stdout, /Installed 2 package\(s\)/);
    assert.equal(await read('node_modules/beta/index.js'), 'module.exports = "beta@2.0.0";');
    assert.equal(await read('node_modules/alpha/index.js'), 'module.exports = "alpha@1.2.0";');
    const manifest = JSON.parse(await read('package.json')) as {
      dependencies: Record<string, string>;
    };
    assert.deepEqual(manifest.dependencies, { beta: '^2.0.0' });

    const list = await yonghee(['list', '--depth', '1']);
    assert.equal(list.code, 0);
    assert.equal(
      list.stdout.trim(),
      ['e2e-app@1.0.0', '└── beta@2.0.0', '    └── alpha@1.2.0'].join('\n'),
    );

    const update = await yonghee(['update']);
    assert.equal(update.code, 0);
    assert.match(
      update.stdout,
      /Everything is up to date \(2 package\(s\)\)\. Lockfile unchanged\./,
    );

    const uninstall = await yonghee(['uninstall', 'beta']);
    assert.equal(uninstall.code, 0, uninstall.stderr);
    assert.match(
      uninstall.stdout,
      /Removed 2 package\(s\) from node_modules\. 0 package\(s\) remain/,
    );
    await assert.rejects(() => readFile(path.join(project, 'node_modules', 'alpha', 'index.js')));
    await assert.rejects(() => readFile(path.join(project, 'node_modules', 'beta', 'index.js')));
  });
});

test('the conflict scenario installs hoisted and nested copies over real HTTP', async () => {
  await withEnv(CONFLICT, async ({ yonghee, read }) => {
    await yonghee(['init']);

    const install = await yonghee(['install', 'a']);

    assert.equal(install.code, 0, install.stderr);
    assert.equal(await read('node_modules/c/index.js'), 'module.exports = "c@2.3.0";');
    assert.equal(
      await read('node_modules/b/node_modules/c/index.js'),
      'module.exports = "c@1.5.0";',
    );
    const lock = JSON.parse(await read('yonghee-lock.json')) as {
      packages: Record<string, unknown>;
    };
    assert.deepEqual(Object.keys(lock.packages).sort(), [
      'a@1.0.0',
      'b@2.0.0',
      'c@1.5.0',
      'c@2.3.0',
    ]);
  });
});

test('a second install of the same packages is served from the cache: no tarball is downloaded again', async () => {
  await withEnv(SIMPLE, async ({ yonghee, registry, project, read }) => {
    await yonghee(['init']);
    await yonghee(['install', 'beta']);
    const tarballsAfterFirst = registry.tarballRequests().length;
    assert.equal(tarballsAfterFirst, 2);

    // Wipe the installed tree but keep the cache.
    await rm(path.join(project, 'node_modules'), { recursive: true });
    const again = await yonghee(['install']);

    assert.equal(again.code, 0, again.stderr);
    assert.equal(registry.tarballRequests().length, tarballsAfterFirst, 'no new tarball downloads');
    assert.equal(await read('node_modules/beta/index.js'), 'module.exports = "beta@2.0.0";');
  });
});

test('two fresh projects installing the same thing get byte-identical lockfiles', async () => {
  await withEnv(CONFLICT, async ({ yonghee, read, project, cacheDir }) => {
    await yonghee(['init', '--name', 'same']);
    await yonghee(['install', 'a']);
    const first = await read('yonghee-lock.json');

    const other = path.join(path.dirname(project), 'other');
    await mkdir(other);
    await yonghee(['init', '--name', 'same'], { cwd: other });
    await yonghee(['install', 'a'], { cwd: other });
    const second = await readFile(path.join(other, 'yonghee-lock.json'), 'utf8');

    assert.equal(second, first);
    assert.ok(cacheDir.length > 0);
  });
});

test('a tarball that does not match its advertised checksum is rejected: exit 1, nothing installed, no lockfile', async () => {
  await withEnv(SIMPLE, async ({ yonghee, registry, project }) => {
    await yonghee(['init']);
    registry.tamper('alpha-1.2.0.tgz');

    const result = await yonghee(['install', 'alpha']);

    assert.equal(result.code, 1);
    assert.match(result.stderr, /failed: alpha@1\.2\.0/);
    assert.match(result.stderr, /Integrity check failed/);
    await assert.rejects(() => readFile(path.join(project, 'node_modules', 'alpha', 'index.js')));
    await assert.rejects(() => readFile(path.join(project, 'yonghee-lock.json')));
  });
});

test('installing a package the registry does not have fails cleanly and leaves package.json alone', async () => {
  await withEnv(SIMPLE, async ({ yonghee, read }) => {
    await yonghee(['init']);
    const before = await read('package.json');

    const result = await yonghee(['install', 'no-such-package']);

    assert.equal(result.code, 1);
    assert.match(result.stderr, /Package "no-such-package" was not found/);
    assert.match(result.stderr, /hint:/);
    assert.equal(await read('package.json'), before);
  });
});

test('an unreachable registry gives a network error and exit 1', async () => {
  await withEnv([], async ({ yonghee }) => {
    await yonghee(['init']);

    const result = await yonghee(['install', 'alpha'], { registry: 'http://127.0.0.1:1' });

    assert.equal(result.code, 1);
    assert.match(result.stderr, /Network request to .* failed/);
  });
});

test('info and cache commands work end to end', async () => {
  await withEnv(SIMPLE, async ({ yonghee, cacheDir }) => {
    const info = await yonghee(['info', 'alpha']);
    assert.equal(info.code, 0, info.stderr);
    assert.match(info.stdout, /^alpha@1\.2\.0 \| 2 version\(s\) published/);

    await yonghee(['init']);
    await yonghee(['install', 'alpha']);

    const stats = await yonghee(['cache']);
    assert.match(stats.stdout, /^Cache: 1 package\(s\), /);

    const where = await yonghee(['cache', 'path']);
    assert.equal(where.stdout.trim(), cacheDir);

    const clean = await yonghee(['cache', 'clean']);
    assert.match(clean.stdout, /^Cleared 1 cached package\(s\)/);
    assert.match((await yonghee(['cache'])).stdout, /^Cache: 0 package\(s\), 0 B/);
  });
});

test('run executes a package.json script and returns its exit code', async () => {
  await withEnv([], async ({ yonghee, project }) => {
    await writeFile(
      path.join(project, 'package.json'),
      JSON.stringify({
        name: 'runner',
        version: '1.0.0',
        scripts: { ok: 'node -e "process.exit(0)"', boom: 'node -e "process.exit(4)"' },
      }),
    );

    assert.equal((await yonghee(['run', 'ok'])).code, 0);
    assert.equal((await yonghee(['run', 'boom'])).code, 4);
    const missing = await yonghee(['run', 'nope']);
    assert.equal(missing.code, 1);
    assert.match(missing.stderr, /script "nope" not found \(available: ok, boom\)/);
  });
});
