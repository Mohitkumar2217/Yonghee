import { FileSystemCache } from '../cache/index.js';
import { NodeScriptRunner, PackageManager } from '../core/index.js';
import { NodeFileSystem } from '../filesystem/index.js';
import { Installer, NodeTarExtractor } from '../installer/index.js';
import { ConsoleLogger, NoopProgressReporter } from '../logging/index.js';
import type { LogLevel } from '../logging/index.js';
import { TerminalProgressReporter } from './TerminalProgressReporter.js';
import { NodeNetworkClient } from '../network/index.js';
import { NpmRegistry } from '../registry/index.js';
import type { PackageManagerContext } from './run.js';

/**
 * The production composition root: the one place that picks concrete
 * implementations (real disk, real network, the real npm registry).
 * Everything else depends on interfaces.
 *
 * Config wired so far: `registry`, `cacheDir` and `timeout`. The
 * remaining keys (proxy, offline, concurrency, strictSSL, allowScripts)
 * resolve and validate but are not consumed yet.
 */
export function createProductionPackageManager(context: PackageManagerContext): PackageManager {
  const level: LogLevel = context.options.verbose
    ? 'debug'
    : context.options.quiet
      ? 'error'
      : 'info';
  const logger = new ConsoleLogger({ level });

  const fileSystem = new NodeFileSystem();
  const network = new NodeNetworkClient({ defaultTimeoutMs: context.config.timeout });
  const registry = new NpmRegistry(network, fileSystem, { registryUrl: context.config.registry });
  const cache = new FileSystemCache(fileSystem, { cacheDir: context.cacheDir });
  const progress = context.options.quiet
    ? new NoopProgressReporter()
    : new TerminalProgressReporter();
  const installer = new Installer(
    fileSystem,
    cache,
    registry,
    new NodeTarExtractor(),
    logger,
    progress,
  );

  return new PackageManager({
    fileSystem,
    registry,
    cache,
    installer,
    logger,
    scriptRunner: new NodeScriptRunner(),
    env: context.env,
    projectRoot: context.projectRoot,
  });
}
