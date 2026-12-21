// The tongue command on the CPU backend, run as a user runs it: diagnosis, a malformed source that
// fails before anything is written, and recovery once the source is fixed.
import { afterAll, expect, test } from "bun:test";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = join(import.meta.dir, "../../..");
const bin = join(root, "packages/cli/src/bin.ts");
const scratch = mkdtempSync(join(tmpdir(), "tongue-cpu-cli-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

interface Run {
  readonly code: number;
  readonly out: unknown;
  readonly err: unknown;
}

const parse = (text: string): unknown => (text.trim() === "" ? null : JSON.parse(text));

function tongue(...args: ReadonlyArray<string>): Run {
  const r = Bun.spawnSync(["bun", bin, "--json", ...args], { cwd: scratch, stdout: "pipe", stderr: "pipe" });
  return { code: r.exitCode, out: parse(r.stdout.toString()), err: parse(r.stderr.toString()) };
}

test("native diagnosis, malformed media and recovery with the CPU provider", () => {
  const doctor = tongue("doctor", "--renderer", "cpu").out;
  expect(doctor).not.toHaveProperty("access");
  expect(doctor).toMatchObject({ ok: true, provider: "cpu-linux-sdr", native: true });
  const dir = mkdtempSync(join(scratch, "tiny-"));
  cpSync(join(root, "packages/sdk/test/fixtures/tiny"), dir, { recursive: true, filter: (src) => !/[/\\](\.tongue|out)$/.test(src) });
  const film = join(dir, "film.tsx");
  const video = join(dir, "media/pattern.mp4");
  const original = readFileSync(video);
  const out = join(scratch, "native.mp4");
  const args = ["render", film, "--renderer", "cpu", "--scale", "0.25", "--raster", "wasm", "--encoder", "x264", "--workers", "1", "--out", out];
  expect(tongue(...args, "--hardware-decode").err).toMatchObject({ error: { tag: "InvalidRequest" } });
  writeFileSync(video, new Uint8Array(2048).fill(1));
  const failed = tongue(...args);
  expect(failed.code).toBe(2);
  expect(failed.err).toMatchObject({ error: { tag: "AssetFailure" } });
  expect(existsSync(out)).toBe(false);
  writeFileSync(video, original);
  const recovered = tongue(...args);
  expect(recovered.out).toMatchObject({ ok: true, profile: { device: { provider: "cpu-linux-sdr" } } });
}, 60_000);
