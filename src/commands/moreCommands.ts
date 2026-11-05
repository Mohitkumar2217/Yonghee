import type { InstalledNode, InstalledTree, PackageManager, VersionChange } from '../core/index.js';
import type { CliOutput, Command } from './Command.js';
import { formatBytes, renderFailures } from './render.js';

export class UninstallCommand implements Command {
  public constructor(
    private readonly packageManager: PackageManager,
    private readonly output: CliOutput,
    private readonly packages: readonly string[],
  ) {}

  public async execute(): Promise<number> {
    const summary = await this.packageManager.uninstall(this.packages);
    for (const name of summary.removed) this.output.out(`- ${name}`);
    if (renderFailures(summary, this.output)) return 1;

    this.output.out(
      `Removed ${summary.pruned.length} package(s) from node_modules. ` +
        `${summary.packageCount} package(s) remain. Lockfile ${summary.lockfile}.`,
    );
    return 0;
  }
}

function describeChange(change: VersionChange): string {
  if (change.from.length === 0) return `+ ${change.name}@${change.to.join(', ')}`;
  if (change.to.length === 0) return `- ${change.name}@${change.from.join(', ')}`;
  return `~ ${change.name}: ${change.from.join(', ')} -> ${change.to.join(', ')}`;
}

export class UpdateCommand implements Command {
  public constructor(
    private readonly packageManager: PackageManager,
    private readonly output: CliOutput,
  ) {}

  public async execute(): Promise<number> {
    const summary = await this.packageManager.update();
    if (renderFailures(summary, this.output)) return 1;

    for (const change of summary.changes) this.output.out(describeChange(change));
    this.output.out(
      (summary.changes.length === 0
        ? `Everything is up to date (${summary.packageCount} package(s)).`
        : `${summary.changes.length} package(s) changed (${summary.packageCount} total).`) +
        ` Lockfile ${summary.lockfile}.`,
    );
    return 0;
  }
}

function describeNode(node: InstalledNode): string {
  const label = node.version !== undefined ? `${node.name}@${node.version}` : node.name;
  const notes: string[] = [];
  if (node.dependencyType === 'dev') notes.push('dev');
  if (node.dependencyType === 'optional') notes.push('optional');
  if (node.status === 'circular') notes.push('circular');
  if (node.status === 'missing') notes.push(`MISSING, wanted ${node.requestedRange}`);
  return notes.length > 0 ? `${label} (${notes.join(', ')})` : label;
}

function renderChildren(nodes: readonly InstalledNode[], prefix: string, lines: string[]): void {
  nodes.forEach((node, index) => {
    const last = index === nodes.length - 1;
    lines.push(`${prefix}${last ? '└── ' : '├── '}${describeNode(node)}`);
    renderChildren(node.children, `${prefix}${last ? '    ' : '│   '}`, lines);
  });
}

function countMissing(nodes: readonly InstalledNode[]): number {
  return nodes.reduce(
    (total, node) => total + (node.status === 'missing' ? 1 : 0) + countMissing(node.children),
    0,
  );
}

/** Renders an installed tree as text lines (exported for tests). */
export function renderInstalledTree(tree: InstalledTree): string[] {
  const lines = [`${tree.name}@${tree.version}`];
  if (tree.children.length === 0) lines.push('(no dependencies)');
  else renderChildren(tree.children, '', lines);
  return lines;
}

export class ListCommand implements Command {
  public constructor(
    private readonly packageManager: PackageManager,
    private readonly output: CliOutput,
    private readonly options: { depth: number },
  ) {}

  public async execute(): Promise<number> {
    const tree = await this.packageManager.list(this.options);
    for (const line of renderInstalledTree(tree)) this.output.out(line);

    const missing = countMissing(tree.children);
    if (missing > 0) {
      this.output.err(
        `${missing} package(s) missing from node_modules. Run "yonghee install" to fix.`,
      );
      return 1;
    }
    return 0;
  }
}

export class RunCommand implements Command {
  public constructor(
    private readonly packageManager: PackageManager,
    private readonly script: string,
    private readonly args: readonly string[],
  ) {}

  /** The script's own exit code becomes yonghee's exit code. */
  public execute(): Promise<number> {
    return this.packageManager.runScript(this.script, this.args);
  }
}

function printDependencyBlock(
  output: CliOutput,
  title: string,
  deps: Readonly<Record<string, string>>,
): void {
  const entries = Object.entries(deps);
  if (entries.length === 0) return;
  output.out('');
  output.out(`${title} (${entries.length}):`);
  for (const [name, range] of entries.sort(([a], [b]) => a.localeCompare(b))) {
    output.out(`  ${name} ${range}`);
  }
}

export class InfoCommand implements Command {
  public constructor(
    private readonly packageManager: PackageManager,
    private readonly output: CliOutput,
    private readonly spec: string,
  ) {}

  public async execute(): Promise<number> {
    const info = await this.packageManager.info(this.spec);
    const headline = [`${info.name}@${info.version}`];
    if (info.license) headline.push(info.license);
    headline.push(`${info.versionCount} version(s) published`);
    this.output.out(headline.join(' | '));
    if (info.description) this.output.out(info.description);

    this.output.out('');
    this.output.out(
      `dist-tags: ${
        Object.entries(info.distTags)
          .map(([tag, version]) => `${tag}: ${version}`)
          .join(', ') || '(none)'
      }`,
    );
    this.output.out(`tarball: ${info.tarball}`);
    if (info.integrity) this.output.out(`integrity: ${info.integrity}`);

    printDependencyBlock(this.output, 'dependencies', info.dependencies);
    printDependencyBlock(this.output, 'optionalDependencies', info.optionalDependencies);
    printDependencyBlock(this.output, 'peerDependencies', info.peerDependencies);

    this.output.out('');
    this.output.out(`recent versions: ${info.recentVersions.join(', ')}`);
    return 0;
  }
}

export class CacheStatsCommand implements Command {
  public constructor(
    private readonly packageManager: PackageManager,
    private readonly output: CliOutput,
  ) {}

  public async execute(): Promise<number> {
    const stats = await this.packageManager.cacheStats();
    this.output.out(`Cache: ${stats.entryCount} package(s), ${formatBytes(stats.totalBytes)}`);
    return 0;
  }
}

export class CacheCleanCommand implements Command {
  public constructor(
    private readonly packageManager: PackageManager,
    private readonly output: CliOutput,
  ) {}

  public async execute(): Promise<number> {
    const before = await this.packageManager.cacheClear();
    this.output.out(
      `Cleared ${before.entryCount} cached package(s), freed ${formatBytes(before.totalBytes)}.`,
    );
    return 0;
  }
}

export class CachePathCommand implements Command {
  public constructor(
    private readonly output: CliOutput,
    private readonly cacheDir: string,
  ) {}

  public execute(): Promise<number> {
    this.output.out(this.cacheDir);
    return Promise.resolve(0);
  }
}
