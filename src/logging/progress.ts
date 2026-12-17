/**
 * Reports determinate progress (0% -> 100%) for long-running operations
 * such as package installation without coupling domain code to stdout/TTY.
 */
export interface ProgressReporter {
  start(total: number, label?: string): void;
  update(completed: number, label?: string): void;
  finish(message?: string): void;
}

/**
 * Default no-op implementation used in tests and `--quiet` mode.
 */
export class NoopProgressReporter implements ProgressReporter {
  public start(): void {}
  public update(): void {}
  public finish(): void {}
}
