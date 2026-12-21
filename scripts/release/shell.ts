import { ReleaseError } from "./workspace.ts";

// Running other programs: quietly with their output kept (`run`, `must`), or attached to this
// terminal so they can ask things (`attached`: npm asking for a one-time password).

export interface Ran {
  readonly code: number;
  readonly out: string;
}

export interface RunOptions {
  readonly cwd: string;
  readonly env?: Readonly<Record<string, string>>;
}

export function run(cmd: ReadonlyArray<string>, options: RunOptions): Ran {
  const r = Bun.spawnSync([...cmd], { cwd: options.cwd, env: { ...process.env, ...options.env }, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  return { code: r.exitCode, out: (new TextDecoder().decode(r.stdout) + new TextDecoder().decode(r.stderr)).trim() };
}

/** Runs it and returns its output; a failure is a ReleaseError with the end of the output. */
export function must(cmd: ReadonlyArray<string>, options: RunOptions): string {
  const r = run(cmd, options);
  if (r.code !== 0) throw new ReleaseError(`\`${cmd.join(" ")}\` failed (in ${options.cwd}):\n${r.out.slice(-4000)}`);
  return r.out;
}

/** Runs it in this terminal (it can prompt); resolves to its exit code. */
export async function attached(cmd: ReadonlyArray<string>, options: RunOptions): Promise<number> {
  const p = Bun.spawn([...cmd], { cwd: options.cwd, env: { ...process.env, ...options.env }, stdin: "inherit", stdout: "inherit", stderr: "inherit" });
  return await p.exited;
}

export const ms = (since: number): string => `${Math.round(performance.now() - since)} ms`;
