import { FileSystemCache } from '../cache/index.js';
import { PackageManager } from '../core/index.js';
import { NodeFileSystem } from '../filesystem/index.js';
import { Installer, NodeTarExtractor } from '../installer/index.js';
import { ConsoleLogger } from '../logging/index.js';
import type { LogLevel } from '../logging/index.js';
import { NodeNetworkClient } from '../network/index.js';
import { NpmRegistry } from '../registry/index.js';
import type { PackageManagerContext } from './run.js';

/**
 * The production composition root: the one place that picks concrete
 * implementations (real disk, real network, the real npm registry).
 * Everything else depends on interfaces.
 *
 * Config wired so far: `registry` and `cacheDir`. The remaining config
 * keys (timeout, proxy, offline, concurrency, strictSSL, allowScripts)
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
  const network = new NodeNetworkClient();
  const registry = new NpmRegistry(network, fileSystem, { registryUrl: context.config.registry });
  const cache = new FileSystemCache(fileSystem, { cacheDir: context.cacheDir });
  const installer = new Installer(fileSystem, cache, registry, new NodeTarExtractor(), logger);

  return new PackageManager({
    fileSystem,
    registry,
    cache,
    installer,
    logger,
    projectRoot: context.projectRoot,
  });
}
