export interface ScriptRunOptions {
  cwd: string;
  env: Readonly<Record<string, string | undefined>>;
}

/**
 * Runs a shell command on behalf of `yonghee run`. An interface so the
 * domain logic never spawns processes directly (ARCHITECTURE.md §23).
 * Resolves with the command's exit code.
 */
export interface ScriptRunner {
  run(command: string, options: ScriptRunOptions): Promise<number>;
}
