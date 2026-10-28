#!/usr/bin/env node
import { createRequire } from 'node:module';

import { createProductionPackageManager } from '../cli/createPackageManager.js';
import { run } from '../cli/run.js';

const require = createRequire(import.meta.url);
const { version } = require('../../package.json') as { version: string };

const exitCode = await run(process.argv.slice(2), {
  output: {
    // The CLI entry point is the one place allowed to write to the console.
    // eslint-disable-next-line no-console
    out: (line) => console.log(line),
    err: (line) => console.error(line),
  },
  env: process.env,
  cwd: process.cwd(),
  version,
  createPackageManager: createProductionPackageManager,
});

process.exitCode = exitCode;
