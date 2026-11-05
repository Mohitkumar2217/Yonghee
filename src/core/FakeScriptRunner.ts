import type { ScriptRunOptions, ScriptRunner } from './ScriptRunner.js';

export interface ScriptCall {
  command: string;
  options: ScriptRunOptions;
}

/** Records invocations instead of spawning anything. */
export class FakeScriptRunner implements ScriptRunner {
  public readonly calls: ScriptCall[] = [];

  public constructor(private exitCode = 0) {}

  public setExitCode(code: number): void {
    this.exitCode = code;
  }

  // Stays async-shaped via Promise.resolve: a plain return of a Promise
  // from a non-async method can't throw synchronously here, so the
  // Day 3 "must be async if it can throw" rule doesn't apply.
  public run(command: string, options: ScriptRunOptions): Promise<number> {
    this.calls.push({ command, options });
    return Promise.resolve(this.exitCode);
  }
}
