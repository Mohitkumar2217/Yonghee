import type { InstallSummary } from '../core/index.js';
import type { CliOutput } from './Command.js';

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(1)} ${units[unit]}`;
}

/**
 * Prints per-package install failures. Returns true if there were any,
 * in which case the caller should exit non-zero (and the lockfile was
 * deliberately left untouched).
 */
export function renderFailures(summary: InstallSummary, output: CliOutput): boolean {
  if (summary.failed.length === 0) return false;
  for (const failure of summary.failed) {
    const reason = failure.error instanceof Error ? failure.error.message : String(failure.error);
    output.err(`failed: ${failure.nodeKey} -> ${failure.targetPath}: ${reason}`);
  }
  output.err(
    `${summary.failed.length} package(s) failed to install. The lockfile was not updated; fix the problem and run install again.`,
  );
  return true;
}
