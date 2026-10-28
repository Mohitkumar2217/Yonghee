/** Where commands write user-facing output. Injected so tests can capture it. */
export interface CliOutput {
  out(line: string): void;
  err(line: string): void;
}

/** A runnable CLI command. Returns the process exit code. */
export interface Command {
  execute(): Promise<number>;
}
