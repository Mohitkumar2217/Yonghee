export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
 
export type LogMeta = Record<string, unknown>;
 
export interface Logger {
  debug(message: string, meta?: LogMeta): void;
  info(message: string, meta?: LogMeta): void;
  warn(message: string, meta?: LogMeta): void;
  error(message: string, meta?: LogMeta): void;
 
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
