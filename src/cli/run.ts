import * as os from 'node:os';
import * as path from 'node:path';

import { Command as CommanderCommand, CommanderError } from 'commander';

import { ConfigResolver, parseEnvConfig } from '../config/index.js';
import type { ConfigValues, ResolvedConfig } from '../config/index.js';
import { InitCommand, InstallCommand } from '../commands/index.js';
import type { CliOutput, Command } from '../commands/index.js';
import type { PackageManager } from '../core/index.js';
import { formatError } from './formatError.js';

export interface GlobalOptions {
  verbose: boolean;
  quiet: boolean;
}

export interface PackageManagerContext {
  options: GlobalOptions;
  config: ResolvedConfig;
  /** Config's cacheDir with "~" expanded to an absolute path. */
  cacheDir: string;
  projectRoot: string;
}

export interface RunDeps {
  output: CliOutput;
  env: NodeJS.ProcessEnv;
  cwd: string;
  version: string;
  /** Builds the PackageManager once flags/env are resolved. Real wiring in production, fakes in tests. */
  createPackageManager: (context: PackageManagerContext) => PackageManager;
}

function expandHome(p: string): string {
  if (p === '~') return os.homedir();
  if (p.startsWith('~/') || p.startsWith('~\\')) return path.join(os.homedir(), p.slice(2));
  return p;
}

/**
 * Parses argv (WITHOUT the leading node/script entries) and runs the
 * matching command. Returns the process exit code instead of calling
 * process.exit, so it's directly testable. All domain errors are
 * converted to user-facing messages here and nowhere else.
 */
export async function run(argv: readonly string[], deps: RunDeps): Promise<number> {
  const program = new CommanderCommand();
  let exitCode = 0;
  let verbose = false;

  program
    .name('yonghee')
    .description('An npm-compatible package manager')
    .version(deps.version, '--version', 'print the yonghee version')
    .option('--verbose', 'print debug output')
    .option('--quiet', 'only print errors')
    .option('--registry <url>', 'package registry URL')
    .option('--cache-dir <path>', 'cache directory')
    .exitOverride()
    .configureOutput({
      writeOut: (text) => deps.output.out(text.trimEnd()),
      writeErr: (text) => deps.output.err(text.trimEnd()),
    });

  const buildPackageManager = (): PackageManager => {
    const opts = program.opts<{
      verbose?: boolean;
      quiet?: boolean;
      registry?: string;
      cacheDir?: string;
    }>();
    verbose = opts.verbose === true;

    const flag: ConfigValues = {};
    if (opts.registry !== undefined) flag.registry = opts.registry;
    if (opts.cacheDir !== undefined) flag.cacheDir = opts.cacheDir;

    const { config } = new ConfigResolver().resolve({ flag, env: parseEnvConfig(deps.env) });
    return deps.createPackageManager({
      options: { verbose, quiet: opts.quiet === true },
      config,
      cacheDir: path.resolve(deps.cwd, expandHome(config.cacheDir)),
      projectRoot: deps.cwd,
    });
  };

  const runCommand = async (command: Command): Promise<void> => {
    exitCode = await command.execute();
  };

  program
    .command('init')
    .description('create a package.json in the current directory')
    .option('--name <name>', 'package name (defaults to the directory name)')
    .action(async (options: { name?: string }) => {
      const initOptions: { name?: string } =
        options.name !== undefined ? { name: options.name } : {};
      await runCommand(new InitCommand(buildPackageManager(), deps.output, initOptions));
    });

  program
    .command('install')
    .alias('i')
    .description('install dependencies, or add the given packages')
    .argument('[packages...]', 'packages to add, e.g. express or lodash@^4')
    .option('-D, --save-dev', 'save added packages to devDependencies')
    .action(async (packages: string[], options: { saveDev?: boolean }) => {
      await runCommand(
        new InstallCommand(buildPackageManager(), deps.output, {
          packages,
          saveDev: options.saveDev === true,
        }),
      );
    });

  try {
    await program.parseAsync([...argv], { from: 'user' });
    return exitCode;
  } catch (error) {
    // Commander already printed its own usage/help/version output.
    if (error instanceof CommanderError) return error.exitCode;

    const formatted = formatError(error, { verbose });
    for (const line of formatted.lines) deps.output.err(line);
    return formatted.exitCode;
  }
}
