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
    const summary = await this.packageManager.install(this.options);
    return this.render(summary);
  }

  private render(summary: InstallSummary): number {
    for (const pkg of summary.added) {
      this.output.out(`+ ${pkg.name}@${pkg.range}${pkg.dev ? ' (dev)' : ''}`);
    }

    if (renderFailures(summary, this.output)) return 1;

    this.output.out(
      `Installed ${summary.packageCount} package(s) (${summary.installedCount} location(s)).` +
        `${summary.pruned.length > 0 ? ` Removed ${summary.pruned.length} unneeded package(s).` : ''}` +
        ` Lockfile ${summary.lockfile}.`,
    );
    return 0;
  }
}
