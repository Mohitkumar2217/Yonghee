import type { InstallSummary, PackageManager } from '../core/index.js';
import type { CliOutput, Command } from './Command.js';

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

    if (summary.failed.length > 0) {
      for (const failure of summary.failed) {
        const reason =
          failure.error instanceof Error ? failure.error.message : String(failure.error);
        this.output.err(`failed: ${failure.nodeKey} -> ${failure.targetPath}: ${reason}`);
      }
      this.output.err(
        `${summary.failed.length} package(s) failed to install. The lockfile was not updated; fix the problem and run install again.`,
      );
      return 1;
    }

    this.output.out(
      `Installed ${summary.packageCount} package(s) (${summary.installedCount} location(s)). Lockfile ${summary.lockfile}.`,
    );
    return 0;
  }
}
