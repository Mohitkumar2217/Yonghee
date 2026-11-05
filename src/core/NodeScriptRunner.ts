import { spawn } from 'node:child_process';

import type { ScriptRunOptions, ScriptRunner } from './ScriptRunner.js';

/**
 * Real runner: executes the command through the platform shell with
 * stdio inherited, so the script's output goes straight to the terminal
 * and Ctrl-C reaches it.
 */
export class NodeScriptRunner implements ScriptRunner {
  public run(command: string, options: ScriptRunOptions): Promise<number> {
    return new Promise((resolve, reject) => {
      const child = spawn(command, {
        shell: true,
        stdio: 'inherit',
        cwd: options.cwd,
        env: options.env as NodeJS.ProcessEnv,
      });
      child.on('error', reject);
      child.on('close', (code, signal) => {
        // A signal-terminated child has no exit code; report the
        // conventional 128 + signal-number style failure as plain 1.
        resolve(code ?? (signal ? 1 : 0));
      });
    });
  }
}
