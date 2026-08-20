/**
 * Logging levels, ordered from most to least verbose.
 * A logger configured at level X emits X and everything below it in severity
 * (debug < info < warn < error), matching common logging-library conventions.
 */
export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

/**
 * Structured metadata attached to a log line. Kept as a plain object
 * (not a string) so a future JSON-output mode (`--json`) can serialize
 * it directly without re-parsing formatted text.
 */
export type LogMeta = Record<string, unknown>;

/**
 * The logging interface every layer of yonghee depends on.
 *
 * Domain code (resolver, installer, cache, etc.) should receive a Logger
 * via constructor/parameter injection and never import a concrete
 * implementation or call `console.*` directly — see ARCHITECTURE.md §19.
 */
export interface Logger {
  debug(message: string, meta?: LogMeta): void;
  info(message: string, meta?: LogMeta): void;
  warn(message: string, meta?: LogMeta): void;
  error(message: string, meta?: LogMeta): void;

  /**
   * Returns a child logger that automatically merges `meta` into every
   * call, useful for tagging a whole operation (e.g. { packageName }).
   */
  child(meta: LogMeta): Logger;
}

const LEVEL_ORDER: Record<LogLevel, number> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
};

export function isLevelEnabled(configured: LogLevel, candidate: LogLevel): boolean {
  return LEVEL_ORDER[candidate] >= LEVEL_ORDER[configured];
}
