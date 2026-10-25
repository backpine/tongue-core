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

describe("film projects", () => {
  test("templates lists what init starts from", async () => {
    const run = await tongue("--json", "templates");
    const list = field(json(run.out), "templates");
    expect(Array.isArray(list) ? list.map((t) => field(t, "name")) : null).toEqual(["blank", "promo", "social-post"]);
  });

  test("init, build, check and a scene on its own, with nothing installed in the project", async () => {
    const dir = join(scratch, "social");
    const made = json((await tongue("--json", "init", dir, "--template", "social-post")).out);
    expect(field(made, "files")).toContain("scenes/hook.tsx");
    const built = json((await tongue("--json", "build", dir)).out);
    expect(field(built, "dir")).toBe(join(dir, "dist"));
    expect(field(field(built, "film"), "scenes")).toBe(3);
    expect(JSON.parse(readFileSync(join(dir, "dist/build.json"), "utf8"))).toMatchObject({ format: "tongue.build", project: "social" });
    expect(json((await tongue("--json", "check", dir)).out)).toMatchObject({ ok: true, problems: [] });
    const stills = await tongue("--json", "stills", dir, "0", "60", "--scene", "cta", "--props", '{"action":"Try it","detail":"Today"}', "--scale", "0.1", "--out", join(scratch, "cta"));
    expect(stills.code).toBe(0);
    expect(field(json(stills.out), "stills")).toHaveLength(2);
  });

  test("render a scene on its own: the workers open the build", async () => {
    const dir = join(scratch, "blank");
    await tongue("init", dir);
    const out = join(scratch, "outro.mp4");
    const run = await tongue("--json", "render", dir, "--scene", "outro", "--scale", "0.1", "--raster", "wasm", "--encoder", "x264", "--workers", "1", "--out", out);
    expect(run.code).toBe(0);
    expect(json(run.out)).toMatchObject({ ok: true, out, frames: 60 });
  }, 60_000);

  test("a project's problems come back as data with their files, and exit 2", async () => {
    const dir = join(scratch, "broken-project");
    await tongue("init", dir);
    writeFileSync(join(dir, "scenes/title.tsx"), 'import x from "left-pad";\nexport default x;\n');
    const run = await tongue("--json", "check", dir);
    expect(process.exitCode).toBe(2);
    expect(json(run.out)).toMatchObject({ ok: false, problems: [{ kind: "layout", file: "scenes/title.tsx" }] });
  });

  test("--props without --scene is a mistake", async () => {
    const run = await tongue("--json", "stills", tiny, "--props", "{}");
    expect(run.code).toBe(2);
    expect(json(run.err)).toMatchObject({ error: { tag: "InvalidRequest" } });
  });

  test("init won't write into a folder that has something in it", async () => {
    const run = await tongue("--json", "init", join(fixtures, "tiny"));
    expect(run.code).toBe(2);
    expect(JSON.stringify(json(run.err))).toContain("isn't empty");
  });
});
