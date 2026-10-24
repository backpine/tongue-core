import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { TestConsole } from "effect/testing";
import { cli } from "../src/main.ts";

// The command line end to end, on the SDK's fixture films: what agents see with --json, and the
// exit codes.

const fixtures = join(import.meta.dir, "../../sdk/test/fixtures");
const tiny = join(fixtures, "tiny/film.tsx");
const broken = join(fixtures, "broken/film.tsx");
const scratch = mkdtempSync(join(tmpdir(), "tongue-cli-"));

interface Run {
  readonly code: number;
  readonly out: ReadonlyArray<string>;
  readonly err: ReadonlyArray<string>;
}

const tongue = (...args: ReadonlyArray<string>): Promise<Run> =>
  Effect.runPromise(Effect.gen(function* () {
    const code = yield* cli(args, "test");
    return { code, out: (yield* TestConsole.logLines).map(String), err: (yield* TestConsole.errorLines).map(String) };
  }).pipe(Effect.provide(TestConsole.layer)));

/** The one JSON object a --json run prints. */
const json = (lines: ReadonlyArray<string>): unknown => JSON.parse(lines.join("\n"));
const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> => typeof v === "object" && v !== null;
const field = (v: unknown, key: string): unknown => (isRecord(v) ? v[key] : undefined);

const clean = () => {
  for (const dir of ["tiny", "broken"]) for (const sub of [".tongue", "out"]) rmSync(join(fixtures, dir, sub), { recursive: true, force: true });
};
beforeAll(clean);
afterAll(() => {
  clean();
  rmSync(scratch, { recursive: true, force: true });
});
afterEach(() => {
  process.exitCode = 0;
});

describe("--json", () => {
  test("info prints the plan", async () => {
    const run = await tongue("--json", "info", tiny);
    expect(run.code).toBe(0);
    const out = json(run.out);
    expect(field(out, "ok")).toBe(true);
    expect(field(field(out, "summary"), "length")).toBe(50);
  });

  test("check reports problems as data and exits 2", async () => {
    const run = await tongue("--json", "check", broken);
    expect(process.exitCode).toBe(2);
    const out = json(run.out);
    expect(field(out, "ok")).toBe(false);
    expect(JSON.stringify(field(out, "problems"))).toContain("ends with a transition");
  });

  test("stills writes the frames asked for, once each", async () => {
    const run = await tongue("--json", "stills", tiny, "5", "1s", "30", "--scale", "0.25", "--out", join(scratch, "stills"));
    expect(run.code).toBe(0);
    const stills = field(json(run.out), "stills");
    expect(Array.isArray(stills) ? stills.map((s) => field(s, "frame")) : null).toEqual([5, 30]);
  });

  test("render writes an MP4 of the range", async () => {
    const out = join(scratch, "part.mp4");
    const run = await tongue("--json", "render", tiny, "--from", "10", "--to", "end", "--raster", "wasm", "--encoder", "x264", "--workers", "1", "--out", out);
    expect(run.code).toBe(0);
    expect(json(run.out)).toMatchObject({ ok: true, out, frames: 40, raster: "wasm" });
  }, 60_000);
});

describe("failures", () => {
  test("a film that isn't there exits 2 with a JSON error on stderr", async () => {
    const run = await tongue("--json", "info", join(scratch, "nope.tsx"));
    expect(run.code).toBe(2);
    expect(json(run.err)).toMatchObject({ ok: false, error: { tag: "FilmFailure" } });
  });

  test("a bad flag value is a usage error, exit 64", async () => {
    const run = await tongue("--json", "render", tiny, "--raster", "metal");
    expect(run.code).toBe(64);
    expect(JSON.stringify(json(run.err))).toContain("--raster");
  });

  test("a bad point is the input's fault, exit 2", async () => {
    const run = await tongue("--json", "stills", tiny, "soon");
    expect(run.code).toBe(2);
    expect(json(run.err)).toMatchObject({ error: { tag: "InvalidRequest" } });
  });
});

describe("init", () => {
  test("writes what is missing, and never overwrites", async () => {
    const dir = join(scratch, "fresh");
    const first = json((await tongue("--json", "init", dir)).out);
    expect(field(first, "written")).toEqual(["package.json", "tsconfig.json", "film.tsx", ".gitignore"]);
    expect(readFileSync(join(dir, "tsconfig.json"), "utf8")).toContain('"jsxImportSource": "@tongue/film"');
    const second = json((await tongue("--json", "init", dir)).out);
    expect(field(second, "written")).toEqual([]);
  });

  test("the starter film checks and renders stills", async () => {
    // Inside the repo, so the starter resolves @tongue/film.
    const dir = join(import.meta.dir, ".starter");
    try {
      await tongue("init", dir);
      const run = await tongue("--json", "check", join(dir, "film.tsx"));
      expect(json(run.out)).toMatchObject({ ok: true, problems: [] });
      expect((await tongue("--json", "stills", join(dir, "film.tsx"), "50%", "--scale", "0.1")).code).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("says what to change in a tsconfig that compiles JSX for React", async () => {
    const dir = join(scratch, "react");
    await tongue("init", dir);
    writeFileSync(join(dir, "tsconfig.json"), '{ "compilerOptions": { "jsx": "react-jsx" } }');
    const out = json((await tongue("--json", "init", dir)).out);
    expect(JSON.stringify(field(out, "todo"))).toContain("jsxImportSource");
  });
});
