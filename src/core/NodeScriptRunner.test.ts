import assert from 'node:assert/strict';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { test } from 'node:test';

import { NodeScriptRunner } from './NodeScriptRunner.js';

// These spawn a real shell and the real `node` binary the tests run under.
const baseEnv = { ...process.env };

test('resolves with the exit code of a successful command', async () => {
  const code = await new NodeScriptRunner().run('node -e "process.exit(0)"', {
    cwd: process.cwd(),
    env: baseEnv,
  });
  assert.equal(code, 0);
});

test('propagates a non-zero exit code', async () => {
  const code = await new NodeScriptRunner().run('node -e "process.exit(7)"', {
    cwd: process.cwd(),
    env: baseEnv,
  });
  assert.equal(code, 7);
});

test('runs in the requested working directory', async () => {
  const dir = await realpath(await mkdtemp(path.join(tmpdir(), 'yonghee-runner-')));
  try {
    // Exit code 0 only if cwd matches; 1 otherwise. Avoids capturing stdout.
    const expected = JSON.stringify(dir);
    const code = await new NodeScriptRunner().run(
      `node -e "process.exit(require('fs').realpathSync(process.cwd()) === ${expected.replace(/"/g, '\\"')} ? 0 : 1)"`,
      { cwd: dir, env: baseEnv },
    );
    assert.equal(code, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('passes the provided environment to the command', async () => {
  const code = await new NodeScriptRunner().run(
    `node -e "process.exit(process.env.YONGHEE_TEST_VALUE === 'expected' ? 0 : 1)"`,
    { cwd: process.cwd(), env: { ...baseEnv, YONGHEE_TEST_VALUE: 'expected' } },
  );
  assert.equal(code, 0);
});

test('a command the shell cannot find yields a non-zero exit code', async () => {
  const code = await new NodeScriptRunner().run('yonghee-definitely-not-a-command-xyz', {
    cwd: process.cwd(),
    env: baseEnv,
  });
  assert.notEqual(code, 0);
});
