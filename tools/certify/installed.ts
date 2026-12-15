// Copy next to the local install. Only the installed dependencies are available in this container.
import { BunServices } from "@effect/platform-bun";
import { Console, Effect, FileSystem, Schedule, Schema, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

const bin = "node_modules/.bin/tongue";
const root = ".bench/gpu";
const project = root + "/promo";
const gpu = Boolean(process.env["AMD_RENDER_NODE"]);
const program = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const command = Effect.fn("installed.cli")(function* (args: string[], status = 0) {
    const child = yield* spawner.spawn(ChildProcess.make(process.execPath, [bin, "--json", ...args]));
    const [out, err, code] = yield* Effect.all([
      child.stdout.pipe(Stream.decodeText(), Stream.mkString),
      child.stderr.pipe(Stream.decodeText(), Stream.mkString), child.exitCode,
    ], { concurrency: 3 });
    if (code !== status) return yield* Effect.fail(new Error(args.join(" ") + " exited " + code + " · " + (err || out).slice(-1400)));
    yield* Console.log(args.join(" "), code);
    return status ? err : out;
  }, Effect.scoped);
  const helper = "node_modules/@tongue-core/renderer/bin/tongue-render-access";
  const mode = (yield* fs.stat(helper)).mode;
  if (!(mode & 0o111) || !(yield* fs.readFileString(helper)).includes("group=tongue-render"))
    return yield* Effect.fail(new Error("Missing Tongue Renderer access helper"));
  const doctor = yield* Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Struct({
    native: Schema.Literal(true), qualification: Schema.Literal("fresh"),
    access: Schema.Struct({ name: Schema.Literal("Tongue Renderer"), group: Schema.Literal("tongue-render") }),
    provider: Schema.String, fallbackReason: Schema.optional(Schema.String),
  })))(yield* command(["doctor"]));
  if (doctor.provider !== (gpu ? "amd-linux-sdr30" : "cpu-linux-sdr") || (!gpu && !doctor.fallbackReason))
    return yield* Effect.fail(new Error("Unexpected selection " + JSON.stringify(doctor)));
  yield* command(["doctor", "--device", "/dev/dri/missing"], 3);
  if (!gpu) yield* command(["doctor", "--renderer", "amd"], 3);
  yield* command(["init", project, "--template", "promo"]);
  yield* command(["build", project]);
  yield* command(["info", project]);
  yield* command(["check", project]);
  yield* command(["stills", project, "aurora+8", "aurora+14", "--sheet", "--scale", "0.25", "--out", root + "/stills"]);
  if (!(yield* fs.exists(root + "/stills/sheet.png"))) return yield* Effect.fail(new Error("Missing sheet"));
  const movie = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Struct({
    frames: Schema.Int, profile: Schema.Struct({ device: Schema.Struct({
      provider: Schema.String, fallbackReason: Schema.optional(Schema.String),
      workers: Schema.Array(Schema.Struct({ hostFrames: Schema.Int, decoded: Schema.Int, encoded: Schema.Int })),
    }) }),
  })));
  const render = ["render", project + "/dist", "--from", "aurora", "--to", "aurora+30", "--workers", "2", "--out"];
  for (const [name, flags] of Object.entries({ auto: [], small: ["--scale", "0.1"], cpu: ["--renderer", "cpu", "--encoder", "x265"] })) {
    const json = yield* command([...render, root + "/" + name + ".mp4", ...flags]);
    yield* fs.writeFileString(root + "/" + name + ".json", json);
    const { frames, profile: { device } } = yield* movie(json);
    const hardware = gpu && name === "auto";
    if (frames !== 30 || device.workers.length !== 2 || device.provider !== (hardware ? "amd-linux-sdr30" : "cpu-linux-sdr") ||
        (name === "small" && !device.fallbackReason) ||
        device.workers.some(w => !w.decoded || w.encoded !== 15 || w.hostFrames !== (hardware ? 0 : 15)))
      return yield* Effect.fail(new Error("Incorrect export " + json));
  }
  yield* command([...render, root + "/strict.mp4", "--renderer", "amd", "--scale", "0.1"], gpu ? 2 : 3);
  if (yield* fs.exists(root + "/strict.mp4")) return yield* Effect.fail(new Error("Unexpected GPU substitution"));
  const server = yield* spawner.spawn(ChildProcess.make(process.execPath, [bin, "studio", project, "--no-watch"], { stderr: "inherit" }));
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
