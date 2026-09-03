import type { Logger, LogLevel, LogMeta } from './Logger.js';
import { isLevelEnabled } from './Logger.js';

type ConsoleSink = {
  debug: (...args: unknown[]) => void;
  info: (...args: unknown[]) => void;
  warn: (...args: unknown[]) => void;
  error: (...args: unknown[]) => void;
};

interface ConsoleLoggerOptions { 
  level?: LogLevel; 
  sink?: ConsoleSink;
}
 
export class ConsoleLogger implements Logger {
  private readonly level: LogLevel;
  private readonly sink: ConsoleSink;
  private readonly baseMeta: LogMeta;

  public constructor(options: ConsoleLoggerOptions = {}) {
    this.level = options.level ?? 'info'; 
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
