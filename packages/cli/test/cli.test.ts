import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
    expect(json(run.out)).toMatchObject({ ok: true, out, frames: 40, raster: "wasm", sound: [] });
    // --json prints nothing but the result.
    expect(run.err).toEqual([]);
  }, 60_000);

  test("render without --out writes out/<film>.mp4 beside the film; --clip renders one clip's frames", async () => {
    const run = await tongue("--json", "render", tiny, "--clip", "pattern", "--scale", "0.25", "--raster", "wasm", "--encoder", "x264", "--workers", "1");
    expect(run.code).toBe(0);
    const out = join(fixtures, "tiny/out/film.mp4");
    expect(json(run.out)).toMatchObject({ ok: true, out, frames: 30 });
    expect(existsSync(out)).toBe(true);
  }, 60_000);
});

describe("progress, for people", () => {
  test("render says what it renders and how far it has got, on stderr", async () => {
    const run = await tongue("render", tiny, "--to", "20", "--scale", "0.25", "--raster", "wasm", "--encoder", "x264", "--workers", "1", "--out", join(scratch, "progress.mp4"));
    expect(run.code).toBe(0);
    expect(run.err[0]).toBe("Rendering 20 frames of film…");
    expect(run.err.at(-1)).toStartWith("  20/20 frames · ");
    expect(run.out[0]).toStartWith(`${join(scratch, "progress.mp4")}\n  80×46 · 20 frames · 0.67 s\n`);
  }, 60_000);
});

/** A copy of the tiny fixture, to break its footage in. */
const tinyCopy = (): { readonly film: string; readonly video: string } => {
  const dir = mkdtempSync(join(scratch, "tiny-"));
  cpSync(join(fixtures, "tiny"), dir, { recursive: true, filter: (src) => !/[/\\](\.tongue|out)$/.test(src) });
  return { film: join(dir, "film.tsx"), video: join(dir, "media/pattern.mp4") };
};
const wasm = ["--scale", "0.25", "--raster", "wasm", "--encoder", "x264", "--workers", "1"];

const softwareBuilt = existsSync(join(import.meta.dir, "../../renderer-cpu/target/bin/cpu.sha256"));

describe("native CLI", () => {
  test("conflicting settings and missing pinned devices cannot change the backend", async () => {
    const invalid = await tongue("--json", "render", tiny, "--renderer", "cpu", "--raster", "gpu");
    expect(invalid.code).toBe(2);
    expect(json(invalid.err)).toMatchObject({ error: { tag: "InvalidRequest" } });
    const missing = await tongue("--json", "doctor", "--device", "/dev/dri/missing");
    expect(missing.code).toBe(3);
    expect(json(missing.err)).toMatchObject({ error: { tag: "BackendUnavailable" } });
  });

  test.skipIf(!softwareBuilt)("native diagnosis, malformed media and recovery with the CPU provider", async () => {
    const doctor = await tongue("--json", "doctor", "--renderer", "cpu");
    expect(json(doctor.out)).toMatchObject({ ok: true, provider: "cpu-linux-sdr", native: true });
    const { film, video } = tinyCopy();
    const original = readFileSync(video);
    const out = join(scratch, "native.mp4");
    const args = ["--json", "render", film, "--renderer", "cpu", ...wasm, "--out", out];
    writeFileSync(video, new Uint8Array(2048).fill(1));
    const failed = await tongue(...args);
    expect(failed.code).toBe(2);
    expect(json(failed.err)).toMatchObject({ error: { tag: "AssetFailure" } });
    expect(existsSync(out)).toBe(false);
    writeFileSync(video, original);
    const recovered = await tongue(...args);
    expect(json(recovered.out)).toMatchObject({ ok: true, profile: { device: { provider: "cpu-linux-sdr" } } });
  }, 30000);
});

describe("footage", () => {
  // Each command opens the film again, and opening imports what changed: a film's footage that is
  // gone or broken is caught there, before anything renders. (A build's isn't imported again: see
  // "builds" for what its renders check.)
  test("a film whose video is gone or unreadable fails as it opens, never as a frozen render", async () => {
    const { film, video } = tinyCopy();
    await tongue("--json", "info", film);
    const original = readFileSync(video);
    rmSync(video);
    const gone = await tongue("--json", "render", film, ...wasm, "--out", join(scratch, "gone.mp4"));
    expect(gone.code).toBe(2);
    expect(json(gone.err)).toMatchObject({ error: { tag: "AssetFailure" } });
    expect(String(field(field(json(gone.err), "error"), "message"))).toContain('video "tiny-pattern": no file at media/pattern.mp4');
    writeFileSync(video, new Uint8Array(2048).fill(1));
    const broken = await tongue("--json", "render", film, "--renderer", "ffmpeg", ...wasm, "--out", join(scratch, "garbage.mp4"));
    expect(broken.code).toBe(3);
    expect(String(field(field(json(broken.err), "error"), "message"))).toContain("Invalid data found when processing input");
    writeFileSync(video, original);
    expect((await tongue("--json", "render", film, ...wasm, "--out", join(scratch, "restored.mp4"))).code).toBe(0);
  }, 60_000);
});

describe("builds", () => {
  const promo = join(scratch, "promo");
  const standalone = join(scratch, "promo-build");
  const aurora = join(promo, "assets/video/aurora.mp4");
  beforeAll(async () => {
    await tongue("init", promo, "--template", "promo");
    await tongue("build", promo);
    cpSync(join(promo, "dist"), standalone, { recursive: true });
  }, 120_000);

  test("info and check take a build folder", async () => {
    expect(json((await tongue("--json", "info", standalone)).out)).toMatchObject({ ok: true, film: join(standalone, "build.json"), summary: { length: 375 } });
    expect(json((await tongue("--json", "check", standalone)).out)).toMatchObject({ ok: true, problems: [] });
  });

  test("a project's dist renders with the project's footage, to the project's out/", async () => {
    const run = await tongue("--json", "render", join(promo, "dist"), "--from", "aurora", "--to", "aurora+4", ...wasm);
    expect(run.code).toBe(0);
    expect(json(run.out)).toMatchObject({ ok: true, out: join(promo, "out/promo.mp4"), frames: 4 });
  }, 60_000);

  test("a build on its own needs --source for its footage", async () => {
    const missing = await tongue("--json", "stills", standalone, "aurora+10", "--scale", "0.1");
    expect(missing.code).toBe(2);
    expect(json(missing.err)).toMatchObject({ error: { tag: "AssetFailure" } });
    expect(String(field(field(json(missing.err), "error"), "message"))).toContain(`video "aurora" at ${join(standalone, "assets/video/aurora.mp4")} isn't there`);
    expect(String(field(field(json(missing.err), "error"), "message"))).toContain("--source aurora=/path/to/aurora.mp4 with the tongue command");
    const placed = await tongue("--json", "stills", standalone, "aurora+10", "aurora+20", "--scale", "0.1", "--source", `aurora=${aurora}`, "--out", join(scratch, "aurora"));
    expect(placed.code).toBe(0);
    const stills = field(json(placed.out), "stills");
    const paths = Array.isArray(stills) ? stills.map((s) => String(field(s, "path"))) : [];
    expect(paths).toHaveLength(2);
    // Footage, not a poster: the two frames differ.
    expect(Bun.hash(readFileSync(paths[0] ?? ""))).not.toBe(Bun.hash(readFileSync(paths[1] ?? "")));
    const rendered = await tongue("--json", "render", standalone, "--from", "aurora", "--to", "aurora+3", ...wasm, "--source", `aurora=${aurora}`);
    expect(json(rendered.out)).toMatchObject({ ok: true, out: join(standalone, "out/promo-build.mp4"), frames: 3 });
  }, 60_000);

  test("footage --source points at that ffmpeg can't decode fails the render (exit 3), naming the frame", async () => {
    const bad = join(scratch, "not-a-video.mp4");
    writeFileSync(bad, new Uint8Array(2048).fill(1));
    const run = await tongue("--json", "render", standalone, "--renderer", "ffmpeg", "--from", "aurora", "--to", "aurora+3", ...wasm, "--source", `aurora=${bad}`, "--out", join(scratch, "bad.mp4"));
    expect(run.code).toBe(3);
    expect(json(run.err)).toMatchObject({ error: { tag: "RenderFailure" } });
    expect(String(field(field(json(run.err), "error"), "message"))).toMatch(/^Frame \d+: Video "aurora": ffmpeg couldn't decode .*not-a-video\.mp4 \(exit \d+\): .*Invalid data found/);
  }, 60_000);

  test("--source is <video>=<path>, once per video, naming the film's videos", async () => {
    const malformed = await tongue("--json", "stills", standalone, "0", "--source", "aurora");
    expect(malformed.code).toBe(64);
    expect(JSON.stringify(json(malformed.err))).toContain("<video>=<path>");
    const unknown = await tongue("--json", "stills", standalone, "0", "--source", "screen=/x.mp4");
    expect(unknown.code).toBe(2);
    expect(json(unknown.err)).toMatchObject({ error: { tag: "InvalidRequest", message: 'sources names "screen", which isn\'t a video of this film (its videos: aurora).' } });
    const twice = await tongue("--json", "stills", standalone, "0", "--source", `aurora=${aurora}`, "--source", "aurora=/y.mp4");
    expect(twice.code).toBe(2);
    expect(json(twice.err)).toMatchObject({ error: { message: '--source names the video "aurora" twice.' } });
  });

  test("a build has no scenes to open on their own", async () => {
    const run = await tongue("--json", "stills", standalone, "--scene", "intro");
    expect(run.code).toBe(2);
    expect(json(run.err)).toMatchObject({ error: { tag: "InvalidRequest", message: "One scene on its own needs a film project (a folder with tongue.json); this is a build." } });
  });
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

  test("a bad point is the input's fault, exit 2, saying how to write one", async () => {
    const run = await tongue("--json", "stills", tiny, "soon");
    expect(run.code).toBe(2);
    expect(json(run.err)).toMatchObject({ error: { tag: "InvalidRequest", message: 'There is no clip "soon" in the film (clips: title, pattern, tone).' } });
    const range = await tongue("--json", "render", tiny, "--from", "1.5");
    expect(range.code).toBe(2);
    expect(json(range.err)).toMatchObject({ error: { tag: "InvalidRequest", message: '"1.5" isn\'t a whole frame; write seconds as "1.5s".' } });
    const past = await tongue("--json", "stills", tiny, "400");
    expect(json(past.err)).toMatchObject({ error: { message: "Frame 400 is past the film's last frame (49)." } });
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
