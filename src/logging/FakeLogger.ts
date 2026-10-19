import type { Logger, LogLevel, LogMeta } from './Logger.js';

export interface CapturedLogEntry {
  level: LogLevel;
  message: string;
  meta?: LogMeta;
}

/**
 * A Logger that records every call instead of printing anything.
 * Used in unit/integration tests to assert on what was logged
 * without capturing stdout.
 */
export class FakeLogger implements Logger {
  public readonly entries: CapturedLogEntry[] = [];
  private readonly baseMeta: LogMeta;

  public constructor(baseMeta: LogMeta = {}) {
    this.baseMeta = baseMeta;
  }

  private record(level: LogLevel, message: string, meta?: LogMeta): void {
    const combined = { ...this.baseMeta, ...meta };
    this.entries.push({
      level,
      message,
      ...(Object.keys(combined).length > 0 ? { meta: combined } : {}),
    });
  }

  public debug(message: string, meta?: LogMeta): void {
    this.record('debug', message, meta);
  }

  public info(message: string, meta?: LogMeta): void {
    this.record('info', message, meta);
  }

  public warn(message: string, meta?: LogMeta): void {
    this.record('warn', message, meta);
  }

  public error(message: string, meta?: LogMeta): void {
    this.record('error', message, meta);
  }

  public child(meta: LogMeta): Logger {
    const child = new FakeLogger({ ...this.baseMeta, ...meta });
    // Share the same entries array so assertions against the root
    // FakeLogger also see everything logged by children.
    (child as { entries: CapturedLogEntry[] }).entries = this.entries;
    return child;
  }

  public hasEntry(level: LogLevel, messageSubstring: string): boolean {
    return this.entries.some((e) => e.level === level && e.message.includes(messageSubstring));
  }
}
