import * as os from 'node:os';
import * as path from 'node:path';

import { Command as CommanderCommand, CommanderError, InvalidArgumentError } from 'commander';

import { ConfigResolver, parseEnvConfig } from '../config/index.js';
import type { ConfigValues, ResolvedConfig } from '../config/index.js';
import {
  CacheCleanCommand,
  CachePathCommand,
  CacheStatsCommand,
  InfoCommand,
  InitCommand,
  InstallCommand,
  ListCommand,
  RunCommand,
  UninstallCommand,
  UpdateCommand,
} from '../commands/index.js';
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
  env: NodeJS.ProcessEnv;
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

function parseDepth(value: string): number {
  const depth = Number(value);
  if (!Number.isInteger(depth) || depth < 0) {
    throw new InvalidArgumentError('must be a whole number, 0 or greater');
  }
  return depth;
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

  const build = (): { packageManager: PackageManager; context: PackageManagerContext } => {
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
    const context: PackageManagerContext = {
      options: { verbose, quiet: opts.quiet === true },
      config,
      cacheDir: path.resolve(deps.cwd, expandHome(config.cacheDir)),
      projectRoot: deps.cwd,
      env: deps.env,
    };
    return { packageManager: deps.createPackageManager(context), context };
  };
  const buildPackageManager = (): PackageManager => build().packageManager;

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

  program
    .command('uninstall')
    .aliases(['remove', 'rm'])
    .description('remove packages from package.json and node_modules')
    .argument('<packages...>', 'packages to remove')
    .action(async (packages: string[]) => {
      await runCommand(new UninstallCommand(buildPackageManager(), deps.output, packages));
    });

  program
    .command('update')
    .alias('up')
    .description('re-resolve dependencies to the newest versions allowed by package.json')
    .action(async () => {
      await runCommand(new UpdateCommand(buildPackageManager(), deps.output));
    });

  program
    .command('list')
    .alias('ls')
    .description('show the installed dependency tree')
    .option('--depth <n>', 'how many levels below direct dependencies to show', parseDepth, 0)
    .action(async (options: { depth: number }) => {
      await runCommand(
        new ListCommand(buildPackageManager(), deps.output, { depth: options.depth }),
      );
    });

  program
    .command('run')
    .description('run a script from package.json (pass extra arguments after --)')
    .argument('<script>', 'script name')
    .argument('[args...]', 'arguments appended to the script')
    .action(async (script: string, args: string[]) => {
      await runCommand(new RunCommand(buildPackageManager(), script, args));
    });

  program
    .command('info')
    .alias('view')
    .description('show registry details for a package, e.g. express or express@^4')
    .argument('<package>', 'package name, optionally with @range')
    .action(async (spec: string) => {
      await runCommand(new InfoCommand(buildPackageManager(), deps.output, spec));
    });

  const cache = program.command('cache').description('inspect or clear the package cache');
  cache
    .command('stats', { isDefault: true })
    .description('show how many packages are cached and their size')
    .action(async () => {
      await runCommand(new CacheStatsCommand(buildPackageManager(), deps.output));
    });
  cache
    .command('clean')
    .description('delete everything in the cache')
    .action(async () => {
      await runCommand(new CacheCleanCommand(buildPackageManager(), deps.output));
    });
  cache
    .command('path')
    .description('print the cache directory')
    .action(async () => {
      await runCommand(new CachePathCommand(deps.output, build().context.cacheDir));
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
