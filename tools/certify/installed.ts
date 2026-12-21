// Copy next to the local install. Only the installed dependencies are available in this container.
import { BunServices } from "@effect/platform-bun";
import { Console, Effect, FileSystem, Schedule, Schema, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

const bin = "node_modules/.bin/tongue";
const root = ".bench/gpu";
const project = root + "/promo";
const apple = process.platform === "darwin" && process.arch === "arm64";
const nvidia = process.env["TONGUE_TEST_NVIDIA"] === "1";
const gpu = apple || nvidia || Boolean(process.env["AMD_RENDER_NODE"]);
const backend = apple ? "apple" : nvidia ? "nvidia" : gpu ? "amd" : "cpu";
const provider = apple ? "apple-macos-sdr" : backend + "-linux-sdr";
const pin = nvidia ? ["--renderer", "nvidia"] : [];
const program = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const command = Effect.fn("installed.cli")(function* (args: string[], status = 0, env: Record<string, string> = {}) {
    const child = yield* spawner.spawn(ChildProcess.make(process.execPath, [bin, "--json", ...args], { env, extendEnv: true }));
    const [out, err, code] = yield* Effect.all([
      child.stdout.pipe(Stream.decodeText(), Stream.mkString),
      child.stderr.pipe(Stream.decodeText(), Stream.mkString), child.exitCode,
    ], { concurrency: 3 });
    if (code !== status) return yield* Effect.fail(new Error(args.join(" ") + " exited " + code + " · " + (err || out).slice(-1400)));
    yield* Console.log(args.join(" "), code);
    return status ? err : out;
  }, Effect.scoped);
  if (!apple) {
    const helper = "node_modules/@tongue-core/renderer/bin/tongue-render-access";
    const mode = (yield* fs.stat(helper)).mode;
    if (!(mode & 0o111) || !(yield* fs.readFileString(helper)).includes("group=tongue-render"))
      return yield* Effect.fail(new Error("Missing Tongue Renderer access helper"));
  }
  const expected = "@tongue-core/renderer-" + backend;
  const backendPackage = Schema.Struct({
    name: Schema.String, version: Schema.NonEmptyString, api: Schema.Literal(1),
    source: Schema.String, directory: Schema.String, sha256: Schema.String,
  });
  const installation = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Struct({ backendPackage })));
  const first = yield* installation(yield* command(["renderer", "install", ...pin]));
  if (first.backendPackage.name !== expected || first.backendPackage.source !== "installed" ||
      (yield* fs.exists(root + "/renderers/" + (gpu ? "cpu" : "amd"))))
    return yield* Effect.fail(new Error("Unexpected cold installation " + JSON.stringify(first)));
  const doctor = yield* Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Struct({
    backendPackage, native: Schema.Literal(true), qualification: Schema.Literal("fresh"),
    access: apple || !gpu ? Schema.optional(Schema.Undefined) : nvidia ? Schema.Struct({ name: Schema.Literal("NVIDIA") }) : Schema.Struct({ name: Schema.Literal("Tongue Renderer"), group: Schema.Literal("tongue-render") }),
    provider: Schema.String, fallbackReason: Schema.optional(Schema.String),
  })))(yield* command(["doctor", ...pin]));
  if (doctor.backendPackage.source !== "cache" || doctor.backendPackage.sha256 !== first.backendPackage.sha256)
    return yield* Effect.fail(new Error("Warm installation mismatch"));
  if (doctor.provider !== provider || (!gpu && !doctor.fallbackReason))
    return yield* Effect.fail(new Error("Unexpected selection " + JSON.stringify(doctor)));
  if (apple || nvidia) {
    if (!first.backendPackage.directory.startsWith(process.cwd() + "/.bench/gpu/renderers/"))
      return yield* Effect.fail(new Error("Expected a private test cache"));
    yield* fs.writeFileString(first.backendPackage.directory + (apple ? "/audio" : "/libtongue_nvidia.so"), "damaged");
    const repaired = yield* installation(yield* command(["doctor", "--renderer", backend]));
    if (repaired.backendPackage.source !== "installed") return yield* Effect.fail(new Error("Cache not repaired"));
  }
  // Repack the same native libraries as a synthetic newer version. Qualify
  // them through the installed CLI, then switch back to the original bundle.
  const entry = Schema.Struct({
    name: Schema.String, version: Schema.String, file: Schema.String, manifest: Schema.String,
    tongue: Schema.Struct({ backend: Schema.String, api: Schema.Int, output: Schema.optional(Schema.Int), capabilities: Schema.optional(Schema.Int), media: Schema.Int, render: Schema.Int }),
    os: Schema.Array(Schema.String), cpu: Schema.Array(Schema.String), sha256: Schema.String,
  });
  const catalog = yield* Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Struct({
    packages: Schema.Array(entry),
  })))(yield* fs.readFileString("renderers.json"));
  const current = catalog.packages.find(p => p.name === expected);
  if (!current) return yield* Effect.fail(new Error("Missing " + expected));
  const files = yield* Effect.tryPromise(async () => new Bun.Archive(await Bun.file("tarballs/" + current.file).bytes()).files());
  const version = "90.0.0";
  const bytes = yield* Effect.tryPromise(() => new Bun.Archive({
    ...Object.fromEntries(files), "package/package.json": JSON.stringify({ ...current, version }),
  }, { compress: "gzip" }).bytes());
  const sha = (value: string | Uint8Array) => new Bun.CryptoHasher("sha256").update(value).digest("hex");
  const upgrade = { ...current, version, file: "next.tgz", sha256: sha(bytes) };
  const incompatible = { ...current, version: "91.0.0", tongue: { ...current.tongue, api: 2 } };
  const source = JSON.stringify({ format: 1, packages: [incompatible, current, upgrade] });
  const path = root + "/renderers.json";
  const env = { TONGUE_RENDERER_CATALOG: path, TONGUE_RENDERER_SHA256: sha(source) };
  const pinned = ["renderer", "install", "--renderer", current.tongue.backend];
  yield* fs.writeFileString(path, source);
  yield* fs.makeDirectory(root + "/tarballs");
  yield* fs.writeFileString(root + "/tarballs/next.tgz", "corrupt");
  if (!(yield* command(pinned, 3, env)).includes("Archive checksum mismatch"))
    return yield* Effect.fail(new Error("Did not detect a corrupt upgrade"));
  yield* fs.writeFile(root + "/tarballs/next.tgz", bytes);
  const upgraded = yield* installation(yield* command(pinned, 0, env));
  const original = yield* installation(yield* command(pinned));
  if (upgraded.backendPackage.version !== version || upgraded.backendPackage.sha256 !== upgrade.sha256 ||
      original.backendPackage.directory !== first.backendPackage.directory || original.backendPackage.source !== "cache")
    return yield* Effect.fail(new Error("Incompatible upgrade or original backend lost"));
  yield* command(["doctor", "--device", "/dev/dri/missing"], 3);
  if (!gpu) yield* command(["doctor", "--renderer", "amd"], 3);
  yield* command(["init", project, "--template", "promo"]);
  yield* command(["build", project, ...pin]);
  yield* command(["info", project, ...pin]);
  yield* command(["check", project, ...pin]);
  yield* command(["stills", project, "aurora+8", "aurora+14", "--sheet", "--scale", "0.25", "--out", root + "/stills", ...pin]);
  if (!(yield* fs.exists(root + "/stills/sheet.png"))) return yield* Effect.fail(new Error("Missing sheet"));
  const movie = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Struct({
    frames: Schema.Int, profile: Schema.Struct({ device: Schema.Struct({
      provider: Schema.String, fallbackReason: Schema.optional(Schema.String),
      backendPackage: Schema.Struct({ name: Schema.String, version: Schema.NonEmptyString, sha256: Schema.String }),
      workers: Schema.Array(Schema.Struct({ hostFrames: Schema.Int, decoded: Schema.Int, encoded: Schema.Int })),
    }) }),
  })));
  const render = ["render", project + "/dist", "--from", "aurora", "--to", "aurora+30", "--workers", "2", "--out"];
  const scenarios = nvidia ? { h264: pin, hevc: ["--encoder", "nvenc-hevc"] } :
    apple ? { auto: [], pinned: ["--renderer", "apple", "--encoder", "videotoolbox-hevc"] } : { auto: [], small: ["--scale", "0.1"], cpu: ["--renderer", "cpu", "--encoder", "x265"] };
  for (const [name, flags] of Object.entries(scenarios)) {
    const json = yield* command([...render, root + "/" + name + ".mp4", ...flags]);
    yield* fs.writeFileString(root + "/" + name + ".json", json);
    const { frames, profile: { device } } = yield* movie(json);
    const hardware = apple || nvidia || gpu && name === "auto";
    if (device.backendPackage.name !== (hardware ? expected : "@tongue-core/renderer-cpu") ||
        !/^[a-f0-9]{64}$/.test(device.backendPackage.sha256))
      return yield* Effect.fail(new Error("Missing backend identity " + json));
    if (frames !== 30 || device.workers.length !== 2 || device.provider !== (hardware ? provider : "cpu-linux-sdr") ||
        (name === "small" && !device.fallbackReason) ||
        device.workers.some(w => !w.decoded || w.encoded !== 15 || w.hostFrames !== (hardware ? 0 : 15)))
      return yield* Effect.fail(new Error("Incorrect export " + json));
  }
  yield* command([...render, root + "/strict.mp4", "--renderer", gpu ? backend : "amd", "--scale", "0.1"], gpu ? 2 : 3);
  if (yield* fs.exists(root + "/strict.mp4")) return yield* Effect.fail(new Error("Unexpected GPU substitution"));
  const server = yield* spawner.spawn(ChildProcess.make(process.execPath, [bin, "studio", project, "--no-watch", ...pin], { stderr: "inherit" }));
  const page = yield* Effect.tryPromise(async () => {
    const response = await fetch("http://127.0.0.1:4420/build/build.json");
    if (!response.ok) throw new Error("Studio status " + response.status);
    return response.text();
  }).pipe(Effect.retry({ times: 80, schedule: Schedule.spaced("250 millis") }));
  if (!page.includes("tongue.build")) return yield* Effect.fail(new Error("Studio did not serve the build"));
  yield* server.kill();
  yield* Console.log("Installed CLI and Studio passed", doctor.provider);
});
await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(BunServices.layer)));
