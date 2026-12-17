import type { ProgressReporter } from '../logging/index.js';

/**
 * Renders an inline 0% -> 100% progress bar on interactive TTYs.
 */
export class TerminalProgressReporter implements ProgressReporter {
  private total = 0;
  private startTime = 0;
  private readonly barWidth = 24;
  private readonly spinnerFrames = ['|', '/', '-', '\\'];
  private frameIndex = 0;

  public start(total: number, label = 'idealTree'): void {
    this.total = Math.max(1, total);
    this.startTime = Date.now();
    this.frameIndex = 0;
    this.render(0, label, false);
  }

  public update(completed: number, label = 'reify'): void {
    this.render(completed, label, false);
  }

  public finish(message = 'reify:done'): void {
    this.render(this.total, message, true);
    if (process.stdout.isTTY) {
      process.stdout.write('\n');
    }
  }

  private render(completed: number, label: string, done: boolean): void {
    if (!process.stdout.isTTY) return;

    const ratio = Math.min(1, Math.max(0, completed / this.total));
    const percent = Math.round(ratio * 100);
    const filled = Math.round(ratio * this.barWidth);
    const bar = '='.repeat(filled) + '-'.repeat(this.barWidth - filled);
    const elapsedSec = ((Date.now() - this.startTime) / 1000).toFixed(1);
    const spinner = done
      ? 'ok'
      : this.spinnerFrames[this.frameIndex++ % this.spinnerFrames.length];

    process.stdout.write(
      `\r\x1b[2K[${bar}] ${percent}% (${completed}/${this.total}) ${elapsedSec}s ${spinner} | ${label}`,
    );
  }
}
