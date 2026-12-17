import type { InstallSummary, PackageManager } from '../core/index.js';
import type { CliOutput, Command } from './Command.js';
import { renderFailures } from './render.js';

export class InitCommand implements Command {
  public constructor(
    private readonly packageManager: PackageManager,
    private readonly output: CliOutput,
    private readonly options: { name?: string } = {},
  ) {}

  public async execute(): Promise<number> {
    const result = await this.packageManager.init(this.options);
    this.output.out(`Created ${result.path} (name: ${result.name})`);
    return 0;
  }
}

export class InstallCommand implements Command {
  public constructor(
    private readonly packageManager: PackageManager,
    private readonly output: CliOutput,
    private readonly options: { packages: readonly string[]; saveDev: boolean },
  ) {}

  public async execute(): Promise<number> {
    const startTime = Date.now();
    const summary = await this.packageManager.install(this.options);
    const elapsedSec = ((Date.now() - startTime) / 1000).toFixed(1);
    return this.render(summary, elapsedSec);
  }

  private render(summary: InstallSummary, elapsedSec: string): number {
    for (const pkg of summary.added) {
      this.output.out(`+ ${pkg.name}@${pkg.range}${pkg.dev ? ' (dev)' : ''}`);
    }

    if (renderFailures(summary, this.output)) return 1;

    const parts = [`added ${summary.packageCount} package(s) (${summary.installedCount} location(s))`];
    if (summary.pruned.length > 0) {
      parts.push(`removed ${summary.pruned.length} package(s)`);
    }
    this.output.out(`${parts.join(', ')} in ${elapsedSec}s (lockfile ${summary.lockfile}).`);
    return 0;
  }
}
