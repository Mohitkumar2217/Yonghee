/* eslint-disable no-console -- this is the one module allowed to touch console.* directly */
import type { Logger, LogLevel, LogMeta } from './Logger.js';
import { isLevelEnabled } from './Logger.js';

type ConsoleSink = {
  debug: (...args: unknown[]) => void;
  info: (...args: unknown[]) => void;
  warn: (...args: unknown[]) => void;
  error: (...args: unknown[]) => void;
};

interface ConsoleLoggerOptions {
  /** Minimum level to emit. Defaults to "info". `--verbose` should pass "debug", `--quiet` should pass "error". */
  level?: LogLevel;
  /** Injectable for tests; defaults to the real console. */
  sink?: ConsoleSink;
}

/**
 * Default Logger implementation: writes human-readable lines to the console.
 *
 * warn/error go to stderr-equivalents (console.warn/console.error), so
 * piping stdout (e.g. `yonghee list | grep foo`) doesn't get polluted
 * with diagnostic noise.
 */
export class ConsoleLogger implements Logger {
  private readonly level: LogLevel;
  private readonly sink: ConsoleSink;
  private readonly baseMeta: LogMeta;

  public constructor(options: ConsoleLoggerOptions = {}) {
    this.level = options.level ?? 'info';
    // Access the runtime console through globalThis so this module does not
    // require the DOM library's global `console` declaration.
    this.sink = options.sink ?? (globalThis as typeof globalThis & { console: ConsoleSink }).console;
    this.baseMeta = {};
  }

  private static withBase(base: LogMeta, meta?: LogMeta): LogMeta | undefined {
    if (Object.keys(base).length === 0 && !meta) return undefined;
    return { ...base, ...meta };
  }

  private emit(level: LogLevel, consoleFn: keyof ConsoleSink, message: string, meta?: LogMeta): void {
    if (!isLevelEnabled(this.level, level)) return;

    const combinedMeta = ConsoleLogger.withBase(this.baseMeta, meta);
    const prefix = `[${level}]`;

    // eslint-disable-next-line @typescript-eslint/no-unsafe-call -- console methods are dynamically selected by key
    this.sink[consoleFn](
      prefix,
      message,
      ...(combinedMeta ? [combinedMeta] : []),
    );
  }

  public debug(message: string, meta?: LogMeta): void {
    this.emit('debug', 'debug', message, meta);
  }

  public info(message: string, meta?: LogMeta): void {
    this.emit('info', 'info', message, meta);
  }

  public warn(message: string, meta?: LogMeta): void {
    this.emit('warn', 'warn', message, meta);
  }

  public error(message: string, meta?: LogMeta): void {
    this.emit('error', 'error', message, meta);
  }

  public child(meta: LogMeta): Logger {
    const child = new ConsoleLogger({ level: this.level, sink: this.sink });
    // Merge parent's base meta with the new child meta.
    Object.assign(child.baseMeta, this.baseMeta, meta);
    return child;
  }
}
